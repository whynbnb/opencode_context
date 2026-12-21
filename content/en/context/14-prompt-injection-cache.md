---
level: deep
minutes: 12
summary: From AGENTS.md discovery, watching, and hot updates to date/environment injection and the Provider breakpoint/cache contract, tracing the whole prompt-injection pipeline.
tags: [prompt, AGENTS.md, injection, caching, watcher]
questions:
  - When and in what form does the model see changes to AGENTS.md?
  - In what order are the date, environment, and other instruction sources injected, and why don't they rewrite the prefix every step?
  - Besides the instruction baseline and system[0], what else is injected into system or history?
  - How do Provider cache breakpoints, TTL, and affinity keys work together to keep hits?
  - Which operations deliberately rebuild the prefix, and which invariants does the cache contract test guard?
source: OpenCode v2.6.7 (adc7011828)
---
# Prompt Injection and Cache Preservation: AGENTS.md Hot Reload, Date Injection, and the Cache Contract

:::card Four main threads
- A prompt is not one string: it is the `system` array, tool definitions, and history messages together.
- Environmental content (AGENTS.md, date, environment, etc.) travels through instruction sources: initial values enter the baseline, changes only append update messages.
- Local AGENTS.md discovery is driven by file watching, goes through debounce and an in-memory snapshot, and is hash-diffed before the next physical attempt.
- Caching is maintained by prefix ordering, a frozen baseline, Provider breakpoint budgets, TTL/affinity keys, and an explicit cache contract.
:::

:::detail Scope and source
> Corresponding source: `packages/core/src/config/plugin/instruction.ts`, `instruction-discovery.ts`, `session/instructions.ts`, `session/cwd-instructions.ts`, `instructions/index.ts`, `instructions/builtins.ts`, `instructions/agent.ts`, `session/instruction-state.ts`, `session/instruction-entry.ts`, `session/context.ts`, `session/history.ts`, `session/model-request.ts`, `session/message-updater.ts`, `session/projector.ts`, `session/usage.ts`, `session/compaction.ts`, `packages/ai/src/cache-policy.ts`, `packages/ai/src/schema/options.ts`, `packages/ai/src/protocols/*`, `plugin/warming.ts`, `test/instructions/cache/README.md`

Earlier chapters covered the two-stage assembly in [Request Anatomy](open:02-request-assembly), value deltas and epochs in the [Instruction System](open:05-instructions), `system[0]` loading in [System Prompt](open:06-system-prompt), and compaction/window strategies in [Caching and Provider Adaptation](open:11-caching-providers). This chapter connects those pieces into one line, focusing on two questions: **how file and environment changes enter the prompt**, and **why those changes do not break the cache prefix already written**.
:::

## 1. The Full Prompt-Injection Chain

:::card Three injection surfaces
- The first layer is `system[0]`, rebuilt each step from the current agent, model, and tool snapshot (plus identity and worktree parts when present).
- The second layer is the instruction baseline in `system[2]`: initial values of date, environment, AGENTS.md, skills/MCP, and so on.
- The third layer is appended history: instruction update notices, synthetic messages from read-tool discovery, skill text, and background results.
:::

:::card Re-read and commit every step
- Every physical attempt runs `prepareContext`: `select` instruction sources again, read them concurrently, and hash-diff.
- Only the initial sync or hash changes commit `session.instructions.updated`; no change means no event or notice.
- Update text is frozen into the event on commit, then projected into a `system` message in history; the baseline itself is not rewritten.
:::

:::card Final system array
- `baseTranscript` first produces two parts, the base prompt and the instruction baseline; hooks turn them into base prompt, model identity, instruction baseline, and optional worktree notice.
- `IdentityPlugin` inserts the identity part at index 1; the instruction baseline usually sits at `system[2]`.
- The default cache policy marks `system[0]` and the last system part; with three initial system parts, the middle `system[1]` is not an automatic breakpoint.
:::

:::detail From state sources to the Provider request
### 1.1 Sequence of one prepareContext

```text
Before each physical attempt (runner/llm.ts):
  plugins.awaitActivation                              // plugins may hot-reload
  selected = SessionContext.select(sessionID)
     ├─ session / agent / policy / tool snapshot
     └─ concurrently load 9 instruction-source groups → Instructions.combine(fixed order)
  InstructionState.prepare(db, bus, selected.instructions, sessionID)
     ├─ Instructions.read(sources)                     // all sources read concurrently
     ├─ diff(observed, instruction_state.current_values)
     ├─ commit only when initial or delta is non-empty
     └─ renderUpdateText → bus.publish(session.instructions.updated)
  loaded = SessionContext.load(selected)
     ├─ entriesForRunner: message entries + InstructionState.initial
     └─ baseTranscript:
          system = [agent.system ?? SessionSystemPrompt.make(toolNames),
                    Instructions.join(initial)]
  primary(input) → hooks (Optimize / Identity / OpenCodeTools, etc.)
     → ai.request (affinity, cache, system, messages, tools)
     → route/client.ts prepareRequest → applyCachePolicy → protocol body
```

### 1.2 Writers of the system array

| Order | Writer | Action | Trigger |
| --- | --- | --- | --- |
| 1 | `baseTranscript` | `system[0] = agent.system ?? SessionSystemPrompt.make(toolNames)`; `system[1] = Instructions.join(initial)`; filter empty parts | `runner/llm.ts` primary, compaction, and generate |
| 2 | `OptimizePlugin` model rules | Rewrites `system[0]` per model; skipped when the agent has its own `system` | `session.context` / `compaction` / `generate` hooks |
| 3 | `IdentityPlugin` | Inserts `# Your Model` at index 1, moving the instruction baseline to `system[2]` | Same three hooks, after Optimize |
| 4 | `OpenCodeTools.Plugin` | Pushes the worktree notice to the end when local and tools include `execute` or `opencode_session_move` | `session.context` / `compaction` / `generate` |
| 5 | `SessionModelRequest.prepare` | Replaces the parallel-tool line in `system[0]` when `full_codemode` and `execute` exist; builds `ai.request` | Request preparation pipeline |
| 6 | `route/client.ts` | `prepareRequest` calls `applyCachePolicy` to attach `CacheHint`s to tools, system, and messages, then protocols lower them to Provider breakpoints | Every compiled request |

### 1.3 Comparison of injection channels

| Content | Entry point | How it changes or recomputes |
| --- | --- | --- |
| Base harness prompt, tool guidance, model specialization, `# Your Model`, worktree notice | `system[0]`, `system[1]`, `system[3+]` | Rebuilt each step from the agent / model / tool snapshot; tool-set changes are an allowed prefix rebuild |
| Instruction baseline (date, `<env>`, AGENTS.md, skill/MCP catalogs, `api/<key>`, `core/agent`, etc.) | Initial values in `system[2]` | Frozen from `instruction_state.initial_values` until compaction advances the epoch |
| Instruction-source change notices | Chronological `system` messages in history (`notice: "instructions"`) | Appended only on hash change; old-epoch notices are filtered after compaction |
| Ancestor AGENTS.md/CLAUDE.md discovered by reading a file | `synthetic` messages in history (user role in the LLM request) | Discovered and deduplicated after a successful read; can be re-injected after compaction or revert |
| Skill bodies and background job/subagent results | `skill` / `synthetic` history messages, or user-role `<background-result>` XML | Enter as ordinary history items; they do not modify `system[0]` or the instruction baseline |
| User input, assistant output, tool results | History messages | Appended at the tail as normal conversation growth |
:::

## 2. AGENTS.md / CLAUDE.md: Discovery Order and Precedence

:::card Three entries
- Global: `<global config>/AGENTS.md`; when missing, falls back to `~/.claude/CLAUDE.md` (controlled by the `claude` switch).
- Project: walks up from `location.directory` to home (when beneath it) or the project root, looking for `AGENTS.md` per directory and only then `CLAUDE.md`.
- Config: file paths, globs, `~/…`, and HTTP(S) URLs in the `instructions` array, deduplicated across all config documents.
:::

:::card Order and boundaries
- Render order is fixed: global files → nearest cwd → parent directories → configured sources (in config order, each source sorted by path).
- In one directory `AGENTS.md` beats `CLAUDE.md`; each directory contributes at most one file.
- Local discovery only covers the local environment; cwds on non-local Locations or paired machines go through `core/cwd-instructions`, read lazily per step.
:::

:::card Size and failure handling
- Instruction files are capped at 512 KiB and skipped above it; an empty file still counts as available content rendered as `Instructions from: <path>`.
- File read errors mark discovery `Unavailable`: an existing baseline keeps old values, while the initial sync blocks; a failed URL at most keeps the last successful copy.
- URLs are fetched only at config load or `config.updated` (5-second timeout, concurrency 4); ordinary file rescans reuse the fetched response without requesting again.
:::

:::card Supplementary discovery: cwd and the read tool
- `core/cwd-instructions` serves cwds not covered by local default discovery: lazily read per attempt, re-rendering the full text on change.
- After a successful read, the `read` tool discovers not-yet-injected AGENTS.md/CLAUDE.md upward from the target and writes them as durable synthetic history messages.
- Discovery failures never fail the read itself; an in-memory claim deduplicates concurrent same-step reads and is released after settle so compaction/revert can re-inject.
:::

:::detail Discovery rules and source details
### 2.1 Global and project candidates

`ConfigInstructionPlugin` fixes discovery scopes at startup (`project` / `global` / `claude` default on):

```text
home   = resolve(Global.home)
start  = resolve(location.directory)
root   = resolve(location.project.directory)
stop   = home exists and start is under home ? home : root
globals = [resolve(global.config / "AGENTS.md"),
           ...(claude on ? [resolve(home / ".claude" / "CLAUDE.md")] : [])]
names   = claude on ? ["AGENTS.md", "CLAUDE.md"] : ["AGENTS.md"]

candidates = [
  ...(global on ? globals : []),
  ...(project on and start is under root
      ? ancestors(start, stop).flatMap(dir => names.map(name => dir / name))
      : []),
]
```

- `project` is enabled only in the local environment, when `discovery.project` is on, and when `location.directory` lies inside the project directory; remote Locations skip eager project walking and host watchers.
- The global scan reads both candidates concurrently and takes the first non-`undefined` result: global `AGENTS.md` wins when present, otherwise `~/.claude/CLAUDE.md` is used.
- The project scan walks from `start` upward (including `stop`), and each directory uses `readFirst` over `names` in order. So `AGENTS.md` beats `CLAUDE.md` in the same directory, and cwd's file precedes the project root's.
- Every candidate path subscribes to file watching even when it does not exist yet, so creating or deleting `AGENTS.md` / `CLAUDE.md` triggers a refresh.
- Render order comes from `loaded.current.files`: `[...global, ...project(nearest→farthest), ...configured(sorted)]`; each file renders as `Instructions from: <path>\n<content>`, joined by blank lines.
- An empty file is not treated as missing: it is still a `File` with empty `content`; only when all candidates are absent or removed does the whole `core/instructions` source become `Removed`.

### 2.2 Configured `instructions`

`reconfigure()` collects `info.instructions` from all config documents (deduplicated) and refetches URLs when config changes; `refresh()` then evaluates the file-based sources:

```text
For each source:
  "~/..."        → expand under Global.home
  absolute path  → if the literal parent directory exists, scan(basename, cwd=parent)
                   otherwise treat the whole string as a glob (separators normalized to /)
  relative path  → with project discovery on, globUp(source, start, root)
                   with project off but global on, scan from global.config
  http(s)://     → use the cached response in configured.remote; fetched only by reconfigure

Results are toSorted() and deduplicated by resolved path → each local file gets its own watcher
```

- The glob match set is recomputed on every `refresh()`; currently matched files enter the watcher FiberMap, and no-longer-matching files are unsubscribed.
- A failed URL fetch logs a warning and keeps the previous `configured.remote` entry; missing files are skipped without marking the whole instruction source unavailable.
- Unreadable files, non-regular files, or files over 512 KiB are skipped; permission failures and missing-file failures are handled differently in `readFile` (the former may yield `Unavailable`).

### 2.3 `core/cwd-instructions`

When a session's cwd is not this Location's default directory, the session can own its own AGENTS.md/CLAUDE.md:

```text
load(cwd, sessionID):
  effective = cwd ?? (non-local environment ? location.directory : undefined)
  if no effective, project discovery off, local discovery already covers cwd, or environment unavailable:
      return a Removed source (no value produced)
  paired machine and Environments.availability != Ready:
      do not wake a cold/lazy sandbox; with a stored value return Unavailable, else Removed
  stop = non-local environment and same environment and cwd under project dir ? project.directory : cwd.absolute
  discoverUp(start=cwd.absolute, stop, names)       // readFirst per directory
  transient failure: with an old value return Unavailable, else return ancestor files already read,
                     and Removed only when none were read
```

- For a local Location, a cwd where `coveredByDiscovery` is true returns `Removed` directly; `core/instructions` handles it and there is no duplicate injection.
- For another local directory or a paired machine, `stop = cwd.absolute`, so only that cwd itself is read; a non-local Location's remote workspace can walk upward to the project directory within the same environment.
- The source value is a single `File` or `File[]`; `changed` re-renders the full text (no diff), and removal says `The previous working directory instructions no longer apply.`
- It does not use a watcher; it is read lazily in every `prepareContext`, so cwd moves or remote file changes surface on the next attempt.

### 2.4 Synthetic injection from the `read` tool

After a successful read, `tool/plugin/read.ts` calls `sessionInstructions.discover(...)`:

- The start is the target path's directory (the directory itself when reading a directory); it walks upward through the target environment's ancestors and stops before the active cwd and the Location root (a paired machine may walk up to its home).
- If the read file itself is the top-priority name in its directory (e.g. `AGENTS.md`), that directory is skipped so it is neither re-injected nor allowed to fall back to `CLAUDE.md` in the same directory.
- An in-memory `inFlight` claim keyed by `sessionID + directory` prevents duplicate injection from concurrent reads in one step; `previouslyInjected` consults `metadata.instruction.paths` on synthetic messages after the latest compaction boundary and skips already injected files, while still probing higher-priority names (e.g. a newly created `AGENTS.md` above an already injected `CLAUDE.md`).
- When content exists it publishes `SessionEvent.Synthetic` with text `InstructionDiscovery.render(readable)` and `metadata.instruction.paths`; that message appears as a user-role message in the LLM request and stays as a durable synthetic in history.
- `finally` releases the claim, so after compaction or revert drops old synthetics, a later read can inject them again.
:::

## 3. Hot Reload: From Saving a File to the Model Seeing a Change

:::card Watching and 100 ms debounce
- `ConfigInstructionPlugin` watches candidate AGENTS/CLAUDE paths and currently matched config files.
- Events enter a size-1 sliding queue and run `refresh()` plus `discovery.reload()` after a 100 ms debounce.
- `config.updated` takes a different path: refetch URLs, recompute configured sources, then refresh and reload discovery state.
:::

:::card In-memory snapshot and hash comparison
- Local discovery results live in `InstructionDiscovery`'s replayable State; mutation is asynchronous and never blocks a streaming request.
- The next `prepareContext` reads the snapshot and runs a SHA-256 diff; consecutive edits within one event-loop turn collapse to the last state.
- If a save happens mid-tool-call, the model sees it in the next Step or retry request; the stream already sent is never rewritten.
:::

:::card How update text is generated
- Added file: `New instructions apply from:` followed by the full `Instructions from: …` block.
- Modified file: choose the shorter of a unified diff (3 lines of context) and the full replacement text.
- Removed file: `The instructions from <path> no longer apply.`; when everything is cleared, a single `Previously loaded instructions no longer apply.` is sent.
- Multiple parts are joined in fixed order (removed → added → changed) and frozen as one text in the event.
:::

:::card Epochs, forks, and reverts
- Update notices append to history while the old baseline stays untouched; on compaction completion `advanceEpoch` folds `current_values` into the new baseline and advances `epoch_start`.
- A fork prefers reusing the parent's instruction state at the copy boundary (`InstructionState.at`), keeping the first-step prompt aligned with the parent.
- After a committed revert, `rewind` rebuilds state to before the boundary; if the baseline survives the cached prefix remains reusable, and if the epoch start was deleted the state is cleared and rebuilt on the next step.
:::

:::detail Watching, refreshing, and diff rendering
### 3.1 The ConfigInstructionPlugin refresh loop

```text
Initialization:
  candidates = global candidates + AGENTS/CLAUDE candidates in ancestor dirs
  for file in candidates:
      watcher.subscribe({ path: file, type: "file" })
      stream → publish(changes)                    // sliding(1) PubSub
  reconfigure()                                    // read config, fetch URLs (only here)
  refresh()
  discovery.transform(editor => add loaded.current.files)

Runtime:
  changes subscription → debounce 100ms → refresh(file) → discovery.reload()
  config.updated subscription → reconfigure() → refresh() → discovery.reload()

refresh(file):
  global     = isolate(globalSource())              // global AGENTS or ~/.claude/CLAUDE.md
  project    = isolate(projectSource())             // discoverUp ancestor directories
  configured = isolate(configuredSource())          // matched files + cached URLs
  all three arrays → loaded.current = available(files)
  any unavailable → loaded.current = unavailable
```

- `discovery.reload()` rebuilds State (clearing and reapplying registered transforms); the config plugin's transform writes `loaded.current.files` back into the in-memory Editor, and `notify` emits `instruction-discovery.updated`.
- If the watcher is disabled (e.g. by the `filewatcher` option), local candidates receive no change events; remote cwd sources are still read lazily every step.
- New files matching a configured glob can only be picked up on the next `refresh()` (for example after another watched file changes or config updates); project ancestor candidates are pre-subscribed for every possible filename.

### 3.2 How `renderUpdate` chooses its text

For `core/instructions`, the value is `File[]` (or `Unavailable` / `Removed`), and updates diff by `path`:

```text
previous, current: File[]
diff = diffByKey(previous, current, key = path,
                 changed = (a, b) => a.content !== b.content)

parts = [
  ...removed: `The instructions from ${file.path} no longer apply.`,
  ...added:   `New instructions apply from:\n${render([file])}`,
  ...changed: choose the shorter one:
       patch = createPatch(path, before, after, context=3)
       diffText = `The instructions from ${path} changed. Here's the diff:\n`
                  + "```diff\n" + patch.slice(patch.indexOf("@@")).trimEnd() + "\n```"
       fullText = `The instructions changed:\n${render([after])}`
       return diffText.length < fullText.length ? diffText : fullText
]
return parts.length ? parts.join("\n\n") : undefined
```

Example (a small content edit, so it goes through diff):

```diff
@@ -1,3 +1,3 @@
 Follow rule 1.
-Follow rule 2.
+Follow rule 2, with care.
```

When wrapped into an update message the block gets the leading sentence and a `diff` fence; if the rewrite is large enough that the full text is shorter, it sends `The instructions changed:` with the complete `Instructions from: <path>` content instead. `renderUpdate` returns text only when the list truly has additions, removals, or changes (returning `undefined` avoids triggering an empty-notice `requireText` error).

### 3.3 Events, projection, and history filtering

```text
InstructionState.prepare(...)
  observation = observe(...)                        // { sessionID, initial, previous, current, delta, blobs }
  if !initial && delta is empty: return
  text = initial ? "" : renderUpdateText(...)       // load old values from instruction_blob and render
  bus.publish(SessionEvent.InstructionsUpdated, { sessionID, delta, text? },
              { ...(initial ? { metadata: { instructions: { initial: true } } } : {}),
                commit: () => insertBlobs(db, blobs) })

projector.InstructionsUpdated:
  InstructionState.apply(seq, delta)                // first time initialize(epoch_start = seq)
  message-updater (only when text !== undefined):
    append System({
      text,
      description: `Instructions updated: ${keys.join(", ")}`,
      metadata: { ...event.metadata, notice: "instructions",
                  instructionSources: keys, instructionDelta: delta }
    })
```

- Initial sync has empty `text`, so it produces no history message and only establishes `instruction_state.initial_values` and `current_values`.
- `metadata.instructionDelta` lets `InstructionState.at(db, sessionID, seq)` replay from the epoch baseline to any message sequence, for forks and reverts.
- When reading history, `history.ts` filters two kinds of system messages: those before a native checkpoint, and `notice === "instructions"` messages whose `seq < epoch_start`. On compaction completion `advanceEpoch` sets `epoch_start = event.seq`, `initial_values = current_values`, and `through_seq = epoch_start`; old notices are no longer sent.
- The next request's `system[2]` renders directly from the new `initial_values`, so old update messages are not needed; subsequent changes start accumulating notices from the new epoch point again.

### 3.4 No-op silence and restart determinism

- Identical hashes write no event and produce no message; a flap that disconnects and reconnects between two steps (like `mcpFlap`) is observed as the same value at the next step, so no noisy notice is emitted.
- Plugin registration order changes produce no notice as long as the final source order/values are unchanged; unavailable sources keep their old hashes, and recovery with the same value emits nothing.
- All state lives in SQLite (`instruction_state`, `instruction_blob`, and message `metadata.instructionDelta`), so a restart rebuilds from the database; the cache contract test requires post-restart behavior to match no-restart behavior.
:::

## 4. Injection of the Date, Environment, and Other Sources

:::card Date `core/date`
- Reads `DateTime.nowAsDate` mapped to `date.toDateString()`: a human-readable date in the server process's local timezone (like `Mon Dec 21 2026`), not an ISO string.
- Initial text is `Today's date: <date>`; after a day rollover the change text is `Today's date is now: <date>`.
- It is read again on every physical attempt; the hash is unchanged on the same day, and only midnight produces one delta notice, so the baseline is not rewritten every day.
:::

:::card Environment `core/environment` and `core/temp-dir`
- The `<env>` block for the default local cwd has four lines: Working directory, Workspace root folder, Is directory a git repo, and Platform.
- A paired-machine cwd declares only Working directory, Machine, and that commands run on the remote machine; another local path declares only Working directory and Platform.
- `core/temp-dir` is a separate source: locally `Prefer <tmp> over generic system temporary directories…`, and on a paired-machine cwd it is removed with a notice that it no longer applies.
:::

:::card Other instruction sources
- MCP, skills, references, and paired machines each maintain structured lists and use keyed list diffs for added/changed/removed wording.
- `api/<key>` carries session-level context written by plugins or automation: strings or pretty JSON wrapped in `<context key="…">`, with a per-value cap of 256 KiB.
- Skill, MCP, reference, and machine lists are sorted by stable keys (id/name/server) so plugin or connection order changes cannot break the cached prefix.
:::

:::card Injections at the system and message levels
- `${OPENCODE_TOOL_GUIDANCE}` in `system[0]` expands only when `shell`/`write`/`edit` exist; Code Mode only replaces the parallel-tool line.
- Custom `agent.system` replaces `system[0]` entirely and skips Optimize, but identity and worktree notices are still appended; `agent.instructions` instead goes through `core/agent`.
- The Claude Agent provider supplies its own date and environment, so its instruction forwarding skips `core/date` and `core/environment` and passes only the agent role and remaining instruction texts.
:::

:::detail Values, change texts, and order of each source

### 4.1 Exact date and environment formats

```ts
// Date (builtins.ts)
read: DateTime.nowAsDate.pipe(Effect.map((date) => date.toDateString()))
initial: (date) => `Today's date: ${date}`
changed: (_previous, date) => `Today's date is now: ${date}`

// Environment (builtins.ts)
environment(cwd, local):
  no cwd, or cwd.path === local.directory && !cwd.machine:
      <env>
        Working directory: ${local.directory}
        Workspace root folder: ${local.projectDirectory}
        Is directory a git repo: ${local.git}        // "yes" / "no"
        Platform: ${local.platform}
      </env>
  cwd.machine:
      <env>
        Working directory: ${cwd.path}              // shaped like machine:/path
        Machine: ${cwd.machine}
        Commands and relative paths run on ${cwd.machine}, not on this server.
      </env>
  other local path:
      <env>
        Working directory: ${cwd.path}
        Platform: ${local.platform}
      </env>

initial: "Here is some useful information about the environment you are running in:\n" + env
changed: "The environment you are running in is now:\n" + env

// Temporary directory (builtins.ts)
initial/changed: `Prefer ${path} over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`
removed: `The server temporary directory ${path} no longer applies while running on another machine.`
```

The environment source holds only that string, so it changes only when the local directory, git state, platform, or cwd changes; git detection maps `Location`'s `vcs?.type === "git"` to `"yes"/"no"`.

### 4.2 Instruction source list and update semantics

`Instructions.combine` order in `SessionContext.select` (also the fixed order for baseline rendering and update text):

| # | key | Value/render highlights | Change or removal |
| --- | --- | --- | --- |
| 1 | `core/codemode` | Code Mode catalog (`## Tools` / `## Namespaces`) | Block diff or full replacement; removed when `execute` is unavailable |
| 2 | `core/codemode-agents` | `agent()` / `agent.start()` / `llm()` guide inside Code Mode | Degrades to llm-only text when agent spawning is disabled; removed when the feature is off |
| 3 | `core/mcp-guidance` | `<mcp_instructions>` blocks for MCP servers reachable in the tool snapshot | List diff by server name (added/changed/removed) |
| 4 | `core/reference-guidance` | `<available_references>` for described reference directories | List diff by name |
| 5 | `core/skill-guidance` | `<available_skills>` not denied and auto-invokable | List diff by id; empty list means removed |
| 6 | `core/machines/v2` | usable / needs-you paired machine names and path guidance | List diff by name; restates full list when the first usable machine appears |
| 7 | `core/instructions` | `File[]` from global + project ancestors + configured sources | File-level diff (diff or full text); see §3.2 |
| 8 | `core/date` | `Today's date: <toDateString()>` | Daily `Today's date is now: …` |
| 9 | `core/environment` | `<env>` block | Re-rendered after `The environment you are running in is now:` |
| 10 | `core/temp-dir` | Preferred temp-directory hint | Removed with a notice on a remote-machine cwd |
| 11 | `core/cwd-instructions` | cwd's own AGENTS.md / CLAUDE.md (when coverage conditions apply) | Full re-render; on removal `The previous working directory instructions no longer apply.` |
| 12 | `core/secrets` | `<env-secrets>` name/scope list when `env_secrets` is on | Full list re-render; removed when off or no secrets |
| 13 | `api/<key>` | Session-level `<context key="…">`, one source per key | `changed` says "supersedes the previous value"; `removed` says it no longer applies |
| 14 | `core/agent` | Current agent's `instructions` (string wrapper or selected/unselected object) | Text edits use `changed`; switching agent joins old.inactive + new.active under the same key |

- List sources share `listUpdate`: `added` / `changed` / `removed` wording; if the keyed diff has no differences (e.g. only order changed), it restates the full list (`replaced` text plus the full list), though sorting normally prevents that case.
- For `api/<key>`, `put` updates `time_updated` only when the value changes or recovers from removed; `remove` keeps a tombstone so dynamic entries other than `core/agent` can also generate "no longer applies" notices. Keys must match `^[a-z0-9][a-z0-9._-]*$`.
- MCP instructions only collect servers with at least one visible tool in the current tool snapshot; the skill catalog is filtered by the current permission policy and `autoinvoke !== false`; references list only entries with a `description`. Tool-snapshot or permission changes can therefore update `core/codemode` together with these list sources.

### 4.3 Non-instruction injections

- Tool guidance `${OPENCODE_TOOL_GUIDANCE}` expands entries in order when `shell` / `write` / `edit` appear in the tool snapshot; with none matching, the placeholder is replaced with an empty string (it never remains).
- Code Mode parallel-line replacement happens only when `full_codemode` is on and `execute` remains after hooks, and only edits `system[0]`.
- `IdentityPlugin` inserts `# Your Model` after `system[0]`, with the fixed lines `- Name` / `- Provider ID` / `- Model ID`; it is inserted even when the agent defines its own `system`.
- The worktree notice from `OpenCodeTools.Plugin` is appended to the end of `system` only in the local environment, using the `tools.opencode.session.move` wording when `execute` is present or the direct-call wording when `opencode_session_move` is present.
- `agent.system` replaces `system[0]` entirely and bypasses template placeholder rendering and model specialization; `agent.instructions` enters the instruction baseline as `core/agent`. They affect caching differently: the former may change the very front of the prefix, while the latter only changes the tail of the baseline.
- Synthetic messages from read-tool discovery, skill bodies, and background results enter history messages (user role in the LLM request), not the `system` array; they change tail history rather than the system prefix.
:::

## 5. How the Cache Is Preserved: Prefixes, Breakpoints, and the Contract

:::card Three safeguards on the session side
- The instruction baseline is ordered from stable to volatile by "cross-session shareability": Catalog/Guidance → project instructions → date and environment → dynamic entries → current agent.
- The baseline is frozen within one epoch; changes only append to history and are swapped in as a new baseline only at compaction.
- Compaction, background precomputation, and media trimming deliberately avoid early swaps or add hysteresis to reduce the frequency of prefix rewrites.
:::

:::card AI-layer cache policy `applyCachePolicy`
- The default `auto` places four breakpoints: the last tool definition, the first and last system parts, and the last message.
- Manual `CacheHint`s are preserved and count against the breakpoint budget; the default cap is 4, allocated in tools → system → messages order.
- Endpoints without explicit cache capability (`capabilities.cache.explicit` missing or false) get no inline markers and rely on Provider implicit prefix caching; `"none"` disables automatic placement while keeping manual hints.
:::

:::card Provider-specific lowering
- Explicit-breakpoint protocols such as Anthropic / Bedrock lower `CacheHint` to `cache_control` / `cachePoint`; breakpoints past the cap are dropped with a warning.
- OpenAI-style endpoints control cache routing and lifetime via request-level `prompt_cache_key` (from session affinity) and `prompt_cache_retention` / `prompt_cache_options.ttl`.
- TTL comes from `model.cache.ttl` (such as `"5m"`, `"1h"`, `"24h"`); when `warming` is configured, `WarmingPlugin` sends keep-alive requests and stops if cache reads fall below writes.
:::

:::card Operations that deliberately rebuild the prefix
- Compaction completing and advancing the epoch, or the tool-definition set changing (especially toggling Code Mode or the direct tool set).
- Media over budget moving the cut point, overflow compaction, or switching model/credential making native state unreplayable.
- Revert deleting the epoch start, or a deployment upgrade changing instruction render formats.
:::

:::detail Cache policy and cache contract details

### 5.1 Session side: order, baseline, and deltas

```text
request prefix:
  [system[0] base prompt / agent.system]              // byte-stable for the same model and tool set
  [system[1] # Your Model]                             // changes only with the model
  [system[2] instruction baseline initial_values]      // frozen within the epoch
  [system[3+] worktree notice (optional)]
  [tools     tool definitions]                          // stable under the same agent/policy/model
  [messages  history: old → new]                        // new input, tool results, instruction updates append at the tail
```

- The source comment on instruction ordering states the goal directly: the earlier a source, the more cross-session sharing; date and environment sit late; `core/agent` is always last so switching the agent only touches the tail.
- Runtime instruction changes do not rewrite `system[2]`; they enter history as `system` update messages. Even when the date rolls over, the baseline keeps the old date until compaction advances the epoch and copies `current_values` into the new `initial_values`.
- Keeping `InstructionState`'s `initial_values` and `current_values` separate is what satisfies both "the current request is cacheable" and "the model knows the latest values": the baseline plus notices folded in order equals the latest observed snapshot (the cache contract's `view-equals-truth`).
- A fork reuses the parent's instruction state at the copy boundary; a revert's `rewind` keeps `initial_values` when possible and only rolls `current_values` back before the boundary, so the prefix remains reusable.

### 5.2 Provider side: `applyCachePolicy`

`route/client.ts`'s `prepareRequest` calls `applyCachePolicy(request)` after sanitizing and planning tool updates:

```ts
AUTO = { tools: true, system: true, messages: { tail: 1 } }

resolve(auto, policy):
  policy === "none"            → {}
  non-object (undefined / "auto") → auto
  object                        → each set field overrides auto (omitted fields keep auto)
                                 // note { ttl: "1h" } does NOT turn off tools/system/messages

selectPolicy(explicit, policy):
  explicit is undefined → NONE                 // endpoints without explicit capability get no markers
  targets = explicit === true ? all : explicit.targets
  keep only targets allowed and enabled in resolve(auto, policy)

applyCachePolicy(request):
  hint = CacheHint({ type: "ephemeral", ttl: requestTTL(request) })   // request.cache.ttl
  cap = explicit === true ? undefined : explicit.maxBreakpoints ?? 4
  budget = max(0, cap - existing manual CacheHint count)
  tools: if policy.tools, mark the last tool (recurse into a namespace's last tool)
  system: if policy.system, mark index 0 and the last index (dedupe, skip existing hints, within budget)
  messages: if policy.messages, select by tail / latest-user-message / latest-assistant
            skip effortUpdate / toolsUpdate marker messages; mark the last text (or last cacheable part) of that message
```

- With the default three system parts, automatic breakpoints land on `system[0]` and `system[2]`; together with the last tool and last message that is 4, exactly Anthropic's 4-explicit-breakpoint budget per request.
- Manual `CacheHint`s (e.g. a plugin attaching `cache` to a system segment or tool) are counted first, and automatic placement only fills the remaining slots; tools take precedence over system over messages, so tail messages may get no breakpoint when slots run out.
- When a model configures `cache.ttl`, `model-request.ts` puts `cache: { ttl }` on `ai.request`: because the object only sets `ttl`, `resolve` keeps all three `AUTO` targets, while `requestTTL` gives inline hints a TTL or switches protocols to request-level TTL.

### 5.3 Breakpoint budget, TTL, and affinity

| Mechanism | Location/implementation | Purpose |
| --- | --- | --- |
| Explicit capability and targets | `model.capabilities.cache.explicit` (`true` or `{ targets, maxBreakpoints, ttl }`) | Decides whether to place inline markers, on which targets, with which cap (default 4) |
| Gateway/upstream detection | `gatewayCache(modelID)`: Anthropic upstream → `true`; Qwen upstream → only `system`+`messages`; others `undefined` | OpenRouter / Vercel AI Gateway etc. write markers only for upstreams that support them |
| Anthropic lowering | `cacheControl` + `Breakpoints` in `anthropic-messages.ts` (cap 4) | Turns `CacheHint` into `cache_control: { type: "ephemeral", ttl? }`; drops excess with a warning |
| Bedrock lowering | `cachePoint` in `bedrock-cache.ts` (cap 4) | Positional cache points; older Claude models without `1h` fall back to default 5m |
| OpenAI request-level TTL | `openAIRequestTTL(ttl)` | `"24h"` → `prompt_cache_retention`; other durations → `prompt_cache_options.ttl` |
| `prompt_cache_key` | `ProviderShared.promptCacheKey` / `PromptCacheKeyPlugin` | Takes session `affinity` (clamped to 64 chars); OpenAI Chat omits it unless `cache.affinity` is true; disabled by `cache:"none"` |
| Session affinity | `SessionAffinity.get(session)` | `parentID ?? fork.sessionID ?? session.id`; written to several HTTP affinity headers and `ai.request.affinity` so subagents/forks share a cache route |
| TTL inference | `SessionUsage.cacheTTL` | Infers the written cache lifetime from usage's `ephemeral_1h/5m_input_tokens` or `ttl_30m/12h_tokens`, for idle summary and cache margin checks |
| Keep-alive | `WarmingPlugin` | With `warming` on, sends keep-alive requests for `duration` (default 30 min); `auto` interval is 90% of `cache.ttl`, else 4 min; stops when reads fall below writes |

- Inferred cache TTL is not an absolute expiry: Providers report only the lifetime of new cache writes, and OpenCode uses it to schedule idle summary start (`start + ttl * 0.9`) and to check whether normal background precomputation still has at least `CACHE_MARGIN` (30 seconds) of cache lifetime.
- `WarmingPlugin` only acts on root sessions (`!session.parentID`), and model/provider `settings.cache.warming` overrides top-level `warming`; if a keep-alive request has `cache.read < cache.write`, the cache was rewritten rather than hit, and warming stops to avoid paying for it repeatedly.

### 5.4 Cache cooperation with compaction, media, retry, and warming

- **Summary requests**: send the unmodified full conversation plus a trailing user summary prompt to reuse the previous prefix; when it does not fit, first fall back to dropping the kept tail, then to plain-text transcript, preserving the longest reusable prefix possible.
- **Background precompute**: summarizes only the prefix before the anchor (the body of the previous request, which hits cache) and holds the result; it is applied only when auto compaction is due, on cold resume after expiry, or on manual/overflow compaction, avoiding early prefix rewrites.
- **Media budget**: images trigger at 25 MiB / target 15 MiB; audio/video trigger at 60 MiB·4 items / target 30 MiB·2 items; cut points have hysteresis and move only over budget, reducing prefix rewrites on every new image.
- **Overflow shrinking**: `0.85 → 0.7 → 0.5 → 0.35` shrinks stepwise, avoiding cutting too much at once and rewriting more history next round.
- **Retries and continuations**: generic retries do not modify completed messages; empty-response/length continuations only append a synthetic prompt and a new assistant message without rewriting the old prefix; `toLLMMessages` drops partial output to keep request content consistent.
- **Switching model/credential**: `native` state (encrypted reasoning, signatures, native windows) replays only for the same model and credential; otherwise it degrades to readable text or skips the native window, and the cache prefix may change.

### 5.5 Invariants guarded by the cache contract test

`packages/core/test/instructions/cache/README.md` and `prompt-cache.tear.ts` drive the real runner, instruction sources, and state against sequences such as editing AGENTS.md, adding/removing/describing Code Mode tools, MCP flapping, date rollover, switching agents, compaction, fork/revert, restart, and plugin reordering, checking request bytes:

1. **prefix-stable**: the next request must resend the previous request's messages byte for byte and append; appending to the last message already sent also counts as an extension (Providers cache a token prefix); a revert keeps the prefix before the reverted prompt, and a fork's first request keeps the parent's prefix up to the fork point.
2. **view-equals-truth**: the request's baseline plus update notices folded in order equals a fresh read of every instruction source (differences a source would render as nothing do not count).
3. **no-op-silence**: a notice may only name sources an action could have changed; a flap that returns to the same value between steps and plugin reordering emit no notice.
4. **no contradiction after revert / fork**: forked and reverted sessions satisfy the same rules as any other session.
5. **restart-determinism**: after a process restart rebuilt from the database, prefix stability and no-op silence still hold.

The only allowed `allowed-rebuild` events are **compaction** (history replaced by a summary and instruction baseline rendered fresh) and **tool-definition set changes** (toggling Code Mode or changing the direct tool set; tool definitions and the direct-tool guidance in `system` change, while the conversation after the system prompt must keep its prefix). Baseline rebuilds from deployment format changes or decoding a legacy-format catalog are outside the model simulation.
:::

## 6. Common Misconceptions and Troubleshooting

:::card Files and dates
- AGENTS.md changed but nothing happened: confirm the file is in a discovery scope, under 512 KiB, and the watcher is enabled; also check whether the next step or next user input has not happened yet.
- Seeing the old date baseline after midnight is normal: the model receives a `Today's date is now: …` update; the baseline only swaps at compaction.
- A file update sometimes shows a diff and sometimes the full text because the implementation picks the shorter of the two, not at random.
:::

:::card Distinguishing injection channels
- `agent.system` changes `system[0]` and rewrites the leading prompt; `agent.instructions` goes through `core/agent` and only produces delta notices.
- AGENTS.md lives in the instruction baseline/notices, not `system[0]`; tool-definition and tool-guidance changes rewrite the tool section and system prompt ahead of it, unlike AGENTS.md deltas.
- Skill catalogs, MCP instructions, etc. are also instruction sources, affected by the tool snapshot, permission policy, and ordering; an empty list usually removes the source instead of keeping an empty heading.
:::

:::detail Troubleshooting path and design trade-offs

1. **Check whether discovery hits**: inspect global `<config>/AGENTS.md`, `~/.claude/CLAUDE.md`, project ancestors, and config `instructions`; confirm the file is a regular file under 512 KiB and the local watcher is not disabled.
2. **Check whether a refresh happened**: file events need the 100 ms debounce, `refresh()`, and `discovery.reload()`; only `config.updated` refetches URLs. If you edited an AGENTS.md on a remote cwd, it is read lazily in each `prepareContext`.
3. **Check whether an update was committed**: look at `instruction_state.current_values` and `session.instructions.updated`; no change means no event. If a source is `Unavailable` with an old value, it keeps the old value.
4. **Check history filtering**: after compaction `epoch_start` advances and old instruction notices are filtered while the baseline has already switched to `current_values` at compaction time; if a date or file changed before compaction, the new baseline contains the new value directly with no separate notice.
5. **Check cache expectations**: AGENTS.md edits and day rollover should never rewrite an already-sent prefix; if cache hits drop, check tool-set/Code Mode changes, model or credential switches, compaction landing, media trimming, a revert deleting the epoch start, or plugins rewriting `system`/`tools`/`messages`.

The core design trade-off is **put stable, shared content first and volatile content later, and never overwrite old bytes on change**: instruction-source values are canonical JSON and hashes, initial values are frozen in the baseline, changes append replayable delta notices to history, compaction is the only folding point, and the Provider layer pushes prefix reuse as high as possible with breakpoint budgets, TTL, affinity keys, and keep-alive.
:::

## 7. Source Index

:::detail Source locations
| Content | Location |
| --- | --- |
| Instruction file discovery, watching, refresh, URL fetch | `packages/core/src/config/plugin/instruction.ts` |
| Discovery state, filename priority, `render` / `renderUpdate` | `packages/core/src/instruction-discovery.ts` |
| `File` reading, ancestor walk, read-tool injection and dedupe | `packages/core/src/session/instructions.ts`, `tool/plugin/read.ts` |
| cwd instruction source and remote/paired-machine paths | `packages/core/src/session/cwd-instructions.ts` |
| Date / environment / temp-dir sources | `packages/core/src/instructions/builtins.ts` |
| Instruction abstraction, hashes, diff, list updates, rendering | `packages/core/src/instructions/index.ts` |
| Agent instruction source | `packages/core/src/instructions/agent.ts` |
| Dynamic entries and size cap | `packages/core/src/session/instruction-entry.ts`, `packages/schema/src/instruction-entry.ts` |
| State row, prepare/commit/apply/advanceEpoch/at/rewind/preview | `packages/core/src/session/instruction-state.ts` |
| Instruction source order and `select` assembly | `packages/core/src/session/context.ts` L251–272 |
| History entry points and epoch filtering | `packages/core/src/session/history.ts` |
| `baseTranscript`, request preparation, and TTL injection | `packages/core/src/session/model-request.ts` |
| Update event projection and message creation | `packages/core/src/session/projector.ts`, `message-updater.ts` |
| Instruction update events and message metadata | `packages/schema/src/session-event.ts`, `session/sql.ts` |
| `system[0]` template, tool guidance, Optimize / Identity / worktree | `packages/core/src/session/system-prompt.ts`, `plugin/optimize.ts`, `plugin/identity.ts`, `tool/plugin/opencode.ts` |
| Provider cache policy and breakpoint lowering | `packages/ai/src/cache-policy.ts`, `packages/ai/src/schema/options.ts`, `packages/ai/src/protocols/utils/cache.ts`, `protocols/utils/bedrock-cache.ts`, `protocols/anthropic-messages.ts`, `protocols/openai-chat.ts`, `protocols/shared.ts` |
| Session affinity, TTL inference, keep-alive | `packages/core/src/session/affinity.ts`, `session/usage.ts`, `plugin/warming.ts` |
| Cache contract tests | `packages/core/test/instructions/cache/README.md`, `prompt-cache.tear.ts`, `harness.ts` |
| Related tests | `packages/core/test/instruction-discovery.test.ts`, `instruction-state.test.ts`, `config/config.test.ts`, `session-cwd-instructions.test.ts` |
:::
