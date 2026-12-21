---
level: advanced
minutes: 6
summary: Instruction value deltas, cache-friendly ordering, compaction epochs, and revert rollback.
tags: [Instructions, delta, epoch, cache]
questions:
  - When can the model see changes to AGENTS.md?
  - Why do instruction update notices disappear after compaction?
  - Why are instruction sources ordered that way?
  - What impact do Undo / Redo have on context and cache?
source: OpenCode v2.6.7 (adc7011828)
---
# Instruction System: Value Deltas, Hash Blobs, and Epochs

:::card Core of the instruction system
- Instructions are all environmental context beyond history, tools, and the base prompt.
- Each instruction source is a keyed value stored by content hash; each step compares hashes only.
- Initial values are replayed in the system baseline; changes append an update message.
:::

:::detail Scope and source
> Corresponding source: `packages/core/src/instructions/index.ts`, `instructions/builtins.ts`, `instructions/agent.ts`, `session/instruction-state.ts`, `session/instruction-entry.ts`, `session/context.ts`, `session/projector.ts`, `session/message-updater.ts`, `packages/core/src/instruction-discovery.ts`, `packages/core/src/config/plugin/instruction.ts`

"Instructions" are all the **environmental context** the model needs to keep seeing besides the conversation history, tool definitions, and the `system[0]` base prompt: the system date, the runtime environment (directory, git, platform), AGENTS.md / CLAUDE.md, MCP usage guidance, the skill catalog, reference sources, machine descriptions, environment secret guidance, Code Mode guidance, the current agent's dedicated instructions, and session-level dynamic entries (`api/<key>`). For the default harness prompt in `system[0]`, model specialisation, and the loading mechanism, see [System Prompt](open:06-system-prompt).

OpenCode 2.x does not concatenate these into one big string and resend it every step. Instead, it models them as **a set of keyed instruction sources (Sources)**, where each source's value is canonical JSON stored by content hash; each step only compares hashes, and when something changes it appends a piece of "update text" to the history as a system message — while the initial values are replayed each step in the request's system section as a stable baseline.
:::

## 1. Data Model

:::card Instruction source
- Each source has a key and read, initial, changed, and removed callbacks.
- A read result is a value, unavailable, or removed.
:::

:::card Hashes and state row
- Values are content-addressed with SHA-256 and stored once in the blob table.
- `instruction_state` stores the epoch start, folded sequence, and initial/current hashes.
:::

:::detail Data model and content addressing
```ts
interface Source {
  key: Key                       // e.g. "core/date", "core/cwd-instructions", "core/instructions", "api/todo"
  read: Effect<Json | Unavailable | Removed>
  initial(value: Json): string | undefined
  changed(previous: Json, current: Json): string | undefined
  removed(previous: Json): string | undefined
}
```

- **`Unavailable`**: reading temporarily failed (for example, a remote environment is offline). When a baseline already exists, the old value is kept; during **initial sync**, if any unavailable source exists, it blocks with `InitializationBlocked`, keeping delivered input pending so that runs do not start while missing critical instructions.
- **`Removed`**: the source exists but its value is gone (file deleted, agent instructions removed, etc.). If it previously had a value, it produces `delta[key] = "removed"` and renders a removal notice.

`Instructions.make(definition)` wraps a typed definition into a single-element `Instructions.List`: the value is first encoded by the `codec` into canonical JSON before participating in hashing and storage. For **historical** values that fail decoding: `removed` returns `undefined` directly; `changed` degrades to `initial(current)` when the old value fails to decode but the new one decodes, and only returns `undefined` when the new value also fails to decode.

### 1.1 Content Addressing and Delta

```ts
hash(value) = SHA-256(canonicalJson(value))         // canonical-json: sorted keys, no extra whitespace

Admission = { delta: { [key]: hash | "removed" }, blobs: { [hash]: value } }

diff(observed, previous?):
  if previous == undefined && an Unavailable source exists:
      fail InitializationBlocked(keys)              // only blocks when establishing the initial baseline
  for entry in observed:
      entry is Unavailable → skip (keep old value)
      entry is Removed    → if previous has that key, delta[key] = "removed"
      else next = hash(value)
            if previous?.[key] === next → skip
            delta[key] = next; blobs[next] = value
```

Every referenced value is stored once in `instruction_blob(hash, value)` (`insertBlobs` writes with `onConflictDoNothing` when the event commits).

### 1.2 The `instruction_state` Row

| Column | Meaning |
| --- | --- |
| `epoch_start` | Start message sequence number of the current epoch; `instructions` update notices earlier than it are filtered when reading history (already merged into the baseline) |
| `through_seq` | Sequence number of the latest `instructions.updated` event folded into `current_values` |
| `initial_values` | The baseline for this epoch: `{ key → hash }`, rendered into the second system section of the request |
| `current_values` | Latest known values: `{ key → hash }`, used for the next step's diff |
:::

## 2. The Complete Flow of One Sync

:::card Observe and commit
- Before each physical attempt, read all sources concurrently and diff against current values.
- Empty delta skips commit; initial sync produces no update text.
:::

:::card Initial sync and later changes
- Initial sync only establishes the baseline and produces no history message.
- Later changes render update text and project it as one system message in history.
:::

:::card Unavailable sources and unknown keys
- Unavailable sources are skipped and keep their old hash.
- Delta keys absent from the current source list are not rendered.
:::

:::detail Sync flow, projection, and update text
```text
Before each physical attempt (prepareContext):
  InstructionState.prepare(db, bus, instructions, sessionID)
    ├─ observe:
    │     observed = Instructions.read(instructions)          // read all sources once concurrently
    │     stored   = SELECT * FROM instruction_state WHERE session_id = ?
    │     diff     = observeAgainst(observed, stored?.current_values)
    │     return { sessionID, initial: !stored, previous, current, delta, blobs }
    │
    └─ commit:
          if !initial && delta is empty: return
          text = initial ? "" : renderUpdateText(db, instructions, observation)
          bus.publish(SessionEvent.InstructionsUpdated,
                      { sessionID, delta, text? },
                      { metadata: initial ? { instructions: { initial: true } } : undefined,
                        commit: () => insertBlobs(db, blobs) })
```

After the event is published, `projector.ts` handles `SessionEvent.InstructionsUpdated`:

```ts
run(db, event)                                      // the projection side generates the system message (see below)
InstructionState.apply(db, sessionID, event.durable.seq, event.data.delta)
  current = applyHashDelta(stored?.current_values ?? {}, delta)
  if no stored: initialize(db, sessionID, seq, current)     // epoch_start = seq, through_seq = seq
  else: UPDATE instruction_state SET through_seq = seq, current_values = current
```

`message-updater.ts` handles the same event:

```ts
case "session.instructions.updated":
  if event.data.text === undefined: return           // initial sync has no text, produces no message
  appendMessage(System({
    id, type: "system", text: event.data.text,
    description: `Instructions updated: ${Object.keys(delta).join(", ")}`,
    metadata: { ...event.metadata, notice: "instructions",
                instructionSources: keys, instructionDelta: delta },
    time: created
  }))
```

So:

- **Initial sync** (the session's first run): `initial = true`, `delta` is the hashes of all sources, `text = ""`, the event metadata carries `instructions: { initial: true }`, and no history message is produced; from this point on the request's system baseline can be rendered.
- **Every later change**: only the changed keys get `changed` / `removed` text rendered, frozen into `text`, written to the event, and projected into a `system` message (entering history in chronological order). The model thus receives a narrative like "such-and-such context changed, here are the new values", while the old values coexisting in the system baseline and history have been explicitly declared superseded.
- **Unavailable sources**: `diff` skips them and `current_values` keeps the original hash; no update is produced.
- **Sources with unknown keys**: `renderInitial` / `renderUpdate` output in the order of the `instructions` list; keys present in delta but not in the current source list are not rendered.

### 2.1 How the Update Text Is Generated

`renderUpdateText` first retrieves the **old values** of replaced keys from `instruction_blob`, then resolves the new hashes in delta into new values, and then calls:

```ts
Instructions.renderUpdate(instructions, previous, deltaOptionMap):
  for source in instructions (in fixed order):
      if source.key not in delta: continue
      current = delta[source.key]
      if current is None (removed):
          if key not in previous: skip
          text = source.removed(previous[key])
      else:
          text = key in previous ? source.changed(previous[key], current)
                                 : source.initial(current)
      if text != undefined: parts.push(text)
  return parts.join("\n\n")
```

`requireText` guarantees that any rendered result is non-empty, throwing otherwise (to prevent producing an "empty system update").
:::

## 3. Instruction Source List and Order

:::card Ordering principle
- More stable and more shared sources go earlier to reuse the cached prefix.
- Date and environment come late; the current agent's instructions come last.
:::

:::card The core/agent source
- Its value holds active, inactive, and changed text pieces.
- One key covers all agents, so switching agents produces a single update.
:::

:::card Date, environment, and cwd instructions
- Date, environment, and temp-dir each have initial and change texts.
- cwd instructions re-render in full on change and announce removal.
:::

:::card Session-level dynamic entries
- `api/<key>` lets plugins and automation write session-level context.
- Supports put and remove, errors when too large, and keeps a tombstone on removal.
:::

:::card Deep dive: file hot reload and the cache contract
- `ConfigInstructionPlugin` watches AGENTS/CLAUDE and configured sources, refreshing discovery after a 100 ms debounce.
- The next physical attempt after a save emits a diff/full-text notice by hash; date rollover works the same way.
- See [Prompt Injection and Cache Preservation](open:14-prompt-injection-cache) for the full pipeline.
:::

:::detail Source order and details of each source
The order of `Instructions.combine([...])` in `SessionContext.select` is the baseline rendering order (`combine` rejects duplicate keys):

```text
 1. core/codemode              Code Mode catalog (depends on codeModeCatalog in the tool snapshot)
 2. core/codemode-agents       agent()/llm() guidance when codeModeAgents is enabled/available
 3. core/mcp-guidance          MCP tool usage guidance (generated by the mcp service from snapshotted tools)
 4. core/reference-guidance    Reference source guidance
 5. core/skill-guidance        Available skill catalog and guidance (filtered by permission policy)
 6. core/machines/v2           Paired machine descriptions
 7. core/instructions          Project/user-level instruction discovery (InstructionDiscovery)
 8. core/date                  Today's date
 9. core/environment           <env> block: working directory/workspace/git/platform (or machine cwd)
10. core/temp-dir              Temporary-directory hint (removed when the cwd is on a remote machine)
11. core/cwd-instructions      AGENTS.md / CLAUDE.md of the session cwd itself (inactive when local default discovery covers it)
12. core/secrets               Environment secret usage guidance (env_secrets flag)
13. api/<key>                  Session-level dynamic entries InstructionEntry (in lexicographic key order)
14. core/agent                 The current agent's dedicated instructions (last, see below)
```

The source comments state the ordering intent explicitly:

> "Ordered from most to least shared across sessions so the baseline stays a reusable prompt-cache prefix: user-level catalog and guidance, then project instructions, then the date and environment, which vary by day and directory."
>
> "Last: it changes whenever the user switches agents, so the sources above stay cached."

In other words: **the more stable and the more shared across sessions a source is, the earlier it goes**; `core/agent` goes last, so switching agents only changes the tail of the baseline and the earlier bytes stay cache hits. Date and environment vary by day/directory, so they are also placed as late as possible.

### 3.1 The Special Design of the `core/agent` Source

The value of `AgentInstructions.make(agent)` is not raw text, but:

```ts
{ id, active, inactive, changed }
```

- `initial` → `active`
- `changed(prev, cur)`: if the agent id changed → `${prev.inactive}\n\n${cur.active}` (first declare that the old agent instructions no longer apply, then give the new ones); same id but text changed → `cur.changed`
- `removed`: if it is still the same agent at removal time (for example, removing a plugin from config causes the instructions to disappear), return `undefined` (the model did not leave this agent, so there is no need to tell it "you are no longer you"); otherwise return `prev.inactive`

Because the same key covers all agents, switching between two agents that both have instructions produces only **one** update.

### 3.2 Change Text for `core/date` / `core/environment` / `core/temp-dir`

- Date: reads `DateTime.nowAsDate` then calls `date.toDateString()` (server local timezone, shaped like `Mon Dec 21 2026`); `initial: "Today's date: <date>"`; `changed: "Today's date is now: <date>"`.
- Environment: `initial: "Here is some useful information about the environment you are running in:\n<env>…</env>"`; `changed: "The environment you are running in is now:\n<env>…</env>"`. The `<env>` contents depend on the session cwd: for the local default directory it takes the local machine's workspace/git/platform; for `machine:/path` it only declares machine and cwd; for other local paths it only declares cwd and platform. The temporary-directory hint has moved to `core/temp-dir` (since v2.6.3) and no longer appears inside `<env>`.
- Temporary directory: locally `Prefer <tmp> over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`, with `changed` rendering the current path the same way; when the cwd is on a paired machine (`cwd.machine`) it becomes `Instructions.removed` with the removal text `The server temporary directory <path> no longer applies while running on another machine.`, and it reappears after switching back to local.
- `core/cwd-instructions` changes: re-render the full text; on removal, `"The previous working directory instructions no longer apply."`. When local default discovery already covers the cwd it returns `Removed` to avoid duplicate injection; other local directories and paired machines only read that cwd itself, and a non-local Location workspace walks upward to the project directory within the same environment. On a temporary read failure (`discovered.unavailable`), if a stored value already exists it returns `Unavailable` to keep the old value; otherwise it still returns the ancestor files that were successfully read, and only returns `Removed` when none were read (similarly when environment `availability !== Ready`: with an old value `Unavailable`, without one `Removed`), avoiding blocking the first step while offline.
- The `read` tool also, after a successful read, **discovers AGENTS.md/CLAUDE.md along the ancestors of the target path** and injects them as persistable synthetic instructions (see `sessionInstructions.discover` in `tool/plugin/read.ts`); these messages carry `metadata.instruction.paths` and are categorized as `agents_local` / `agents_global` in context usage analysis.

### 3.3 Session-Level Dynamic Entries `InstructionEntry`

`api/<key>` comes from the `InstructionEntry` service (`session/instruction-entry.ts`), aimed at plugins/automation writing session-level context:

- `put({ sessionID, key, value })`: a `JSON` value; exceeding `MaxValueBytes` raises `ValueTooLargeError`; it updates and refreshes `time_updated` only when the value changed or was previously removed.
- `remove({ sessionID, key })`: marks `removed = true, value = null` (keeps a tombstone so that a "no longer applies" update can be generated).
- Rendering format:

```text
<context key="todo">
{... pretty JSON or raw string ...}
</context>
```

On change:

```text
The context under "<key>" changed and supersedes the previous value:
<context key="…">…</context>
```

On removal: `The context under "<key>" no longer applies. Disregard it.`
:::

## 4. Epoch: Connecting Compaction and Instructions

:::card Compaction advances the epoch
- After compaction the epoch start advances to the compaction event, and current values become the baseline.
- History reads filter instruction update notices from before the epoch.
:::

:::card Revert and baseline rebuild
- After a revert commit, instruction deltas are replayed to the boundary or state is cleared.
- When the epoch start and initial baseline survive, the cache stays reusable.
:::

:::card Undo / Redo stages
- stage only hides messages and restores files; clear resets the marker without touching history or cache.
- commit actually deletes messages and compaction checkpoints, so context may grow again.
:::

:::card Preview
- Reads current sources and diffs against stored values without committing.
- The returned update text is shown for preview; manual compaction reuses the epoch baseline.
:::

:::detail Epoch advance, rewind, Undo/Redo, and preview
Instruction updates are appended to history **in chronological order**. Once compaction happens, old history is replaced by a summary; keeping old update notices in history would both waste tokens and repeat the narrative. So compaction and instructions are connected through "epochs":

```text
session.compaction.ended projection (projector.ts):
  InstructionState.advanceEpoch(db, sessionID, event.durable.seq)
    UPDATE instruction_state
    SET epoch_start  = event.seq,
        through_seq  = event.seq,
        initial_values = current_values      -- current values become the new baseline directly, without re-reading sources or emitting instructions events
```

Effect:

1. On the next request after compaction, the second system section renders the **complete current instructions** directly from `initial_values`;
2. `messageEntries` in `history.ts` filters out `system` messages with `notice === "instructions"` and `seq < epoch_start`; old updates folded in before compaction are no longer sent;
3. If a native checkpoint (`native.messages`) still exists in history, all `system` messages before it are also filtered (the native window has replaced that segment of history);
4. A forked child session prefers reusing the parent session's instruction state at the copy boundary (`InstructionState.at(parentID, copiedSeq)`, keeping the prompt consistent with the parent and reusing its prompt cache); only when unavailable does it seed from the parent's latest values (with sequence `max(event seq, copiedSeq + 1)`). The new epoch's `epoch_start` filters out the earlier update notices copied from the parent session.

### 4.1 Revert and Instructions

`InstructionState.rewind(db, sessionID, boundary)` is called after the user **commits a revert**, which deletes messages from `boundary` onward:

```ts
rewind(db, sessionID, boundary):
  state = find(sessionID)
  if !state || state.through_seq < boundary: return
  kept = at(db, sessionID, boundary - 1)       // rebuild state up to boundary-1
  if !kept:
      delete instruction_state row                       // the next boundary re-establishes a fresh baseline
  else:
      UPDATE SET through_seq = kept.throughSeq,
                 current_values = kept.current     // keep epoch_start and initial_values → baseline unchanged, cache not invalidated
```

`at(db, sessionID, seq)` starts from the `epoch_start` baseline, applies in order the `metadata.instructionDelta` carried by all `instructions` notices between `epoch_start..seq`, and rebuilds the values at that moment. If a notice lacks a decodable delta, it returns `undefined`, triggering delete-and-restart.

If a revert clears the epoch start (`seq < epoch_start`), `at` returns `undefined`, the state is cleared, and the next step re-establishes the baseline in the manner of an "initial sync" (`initial_values` takes the values at that time), while continuing to preserve the correctness of the surviving updates (the comment notes: the new baseline covers all surviving updates).

Undo / Redo has three stages on this mechanism (`session/revert.ts`, `projector.ts`, and the TUI's `/undo`, `/redo` actions):

- **stage (/undo)**: requires the session to be idle (the TUI interrupts and waits first); restores files changed by the assistant to the snapshot before each step and records `revert.messageID` on the session. At this point **message rows have not been deleted yet**; the TUI only hides the revert point and later messages, and puts that prompt back into the input box.
- **clear (/redo)**: available only while staged; restores files, clears the `revert` marker, and takes back the restored text from the input box. Because messages were never deleted, **neither history nor the cache prefix is affected**.
- **commit (triggered automatically on sending new input or new work such as `/compact`)**: deletes the revert message (including that user message) and all later message rows — including the assistant/tool messages in between and the **compaction checkpoint** — deletes the corresponding inbox rows, frees blobs referenced only by them and Code Mode REPL bindings, and then calls `InstructionState.rewind` (see above). When a compaction checkpoint is deleted, history falls back to an earlier checkpoint or the original transcript, and **context may grow again**; when the epoch start is deleted, the instruction state is cleared and the baseline is rebuilt on the next step (**the prefix cache changes**); if the baseline survives, the prefix merely gets shorter and the cache remains reusable. After commit, Redo is no longer possible.

### 4.2 Preview `InstructionState.preview`

Manual compaction and context preview use `preview`: it reads the current sources and diffs them against stored `current_values`, but **does not commit**; the returned `update` text is "the update that would be rendered if committed now", used for preview display. The `initial` returned by `SessionHistory.preview` is used as the instruction baseline for manual compaction requests: when state exists it takes the current epoch's `initial_values` (consistent with normal requests); when no state exists yet (a session that has never run instruction sync) it takes the just-observed current values. Uncommitted pending updates appear only in the `instructionUpdate` preview; when there is no `instruction_state` row yet, `preview` renders `initial` directly from the just-observed values and `update` is empty. When manual compaction completes, epoch advancement copies `current_values` into the new `initial_values`.
:::

## 5. Pseudocode: One Instruction from File to Model

:::card Path from file to model
- After a file changes, it is read before the next attempt and compared with current values.
- A hash change publishes an instruction update event, projected into new values and a system message.
- When compaction completes, the epoch advances and the new baseline replaces old notices.
:::

:::detail Full-flow pseudocode
```text
AGENTS.md modified
   │
   ▼ (prepareContext before the next physical attempt)
Instructions.read  → observed["core/instructions"] = { path, content }
diff(observed, current_values)
   │  hash changed
   ▼
bus.publish(session.instructions.updated, { delta: { "core/instructions": newHash }, text })
   │
   ├─ projector: InstructionState.apply(seq, delta)         current_values ← newHash
   └─ message-updater: append System message(text, metadata.notice="instructions",
                                             instructionSources=["core/instructions"],
                                             instructionDelta={...})
   │
   ▼ (request assembly for this step)
baseTranscript:
   system[0] = harness prompt
   system[1] = renderInitial(initial_values)   ← still the old baseline (until the epoch advances due to compaction)
   messages  = [..., System("Instructions updated: core/instructions\n<new content>")]
   │
   ▼ (some future compaction completes)
Compaction.Ended → advanceEpoch(seq)
   epoch_start = seq; initial_values = current_values
   │
   ▼ (subsequent history reads)
messageEntries filters out instructions notices with seq < epoch_start; system[1] renders the new baseline
```
:::

## 6. Source Index for This Chapter

:::detail Source locations
| Content | Location |
| --- | --- |
| Source / make / combine / diff / render | `packages/core/src/instructions/index.ts` |
| Built-in date and environment sources | `packages/core/src/instructions/builtins.ts` |
| Agent instruction source | `packages/core/src/instructions/agent.ts` |
| Observe / commit / apply / epoch / rewind / preview | `packages/core/src/session/instruction-state.ts` |
| Dynamic entries | `packages/core/src/session/instruction-entry.ts` |
| Instruction file discovery, watching, and refresh | `packages/core/src/config/plugin/instruction.ts`, `packages/core/src/instruction-discovery.ts` |
| List-source diffing | `packages/core/src/instructions/index.ts` `listUpdate` |
| cwd instruction source | `packages/core/src/session/cwd-instructions.ts` |
| Instruction ordering | `packages/core/src/session/context.ts` L251–272 |
| Initial baseline rendering | `packages/core/src/session/history.ts` `entriesForRunner`, `instruction-state.ts` `initial` |
| Filtering update notices | `packages/core/src/session/history.ts` L279–292 |
| Event projection | `packages/core/src/session/projector.ts` `InstructionsUpdated` / `Compaction.Ended` branches |
| Update message projection | `packages/core/src/session/message-updater.ts` L151–170 |
| Contract | `specs/v2/session.md` "Instructions Are Value Deltas" |
:::
