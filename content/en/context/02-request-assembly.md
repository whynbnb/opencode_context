---
level: advanced
minutes: 7
summary: How select/load assembles the System, instructions, tools, and messages, plus the output budget.
tags: [System, Tools, assembly, output limit]
questions:
  - What exactly does the request sent to the model contain on each step?
  - In what order are AGENTS.md and the system prompt concatenated?
  - How is maxTokens computed?
source: OpenCode v2.6.7 (adc7011828)
---
# Request Anatomy: How System, Tools, and Messages Are Assembled

:::detail Scope and source
> Corresponding source: `packages/core/src/session/context.ts`, `session/model-request.ts`, `session/runner/to-llm-message.ts`, `session/system-prompt.ts`, `session/runner/prompt/system.txt`, `codemode/*`
:::

## 1. Two-Stage Assembly: `select` and `load`

:::card Two-stage assembly
- `select` (Location-level, cheaper) pins the agent, instruction sources and tool snapshot.
- `load` (more expensive) resolves the model and reads history plus the instruction baseline in one transaction.
- Auxiliary operations such as title generation and usage preview only resolve the capabilities they need.
:::

:::card Model and title selection
- The primary model tries `session.model`, the agent model, the last used model, then the resolver fallback.
- An explicitly set but unavailable model errors out instead of falling through to later candidates.
- Title generation avoids persistent reasoning and prefers lower tiers or the small model.
:::

:::card Stable attachment paths
- With `media_blob` enabled, pasted attachments get stable read-only paths.
- The same history maps to the same paths each step, so the runner, compaction and generate share cacheable prefixes.
:::

:::detail Full select and load flow
`SessionContext` splits "what a request needs" into two stages, so that "auxiliary operations" (title generation, context usage preview, manual compaction preview, etc.) only resolve the capabilities they need without fully loading history:

```ts
// Stage one (Location-level, cheaper): pin Session, agent, instruction source set, and tool snapshot
select(sessionID):
  session      = store.get(sessionID)
  mcpTools.flush()                                   // wait for the MCP tool list to stabilize
  agent        = agents.select(session.agent)
  policy       = Permission.Policy.fromRules(agent.permissions, session.permissions)

  selectedModel = models.select(session, catalog)
  mode          = { full: fullCodeMode && codeModeAvailable(policy),
                    agents: codemode_agents,
                    ...(full && replFlag ? { repl: true,
                          ...(session.parentID != undefined ? { subagent: true } : {}) } : {}) }

  available = modelTools({ model, websearch, fullCodeMode })   // hide tools by model/capability
  if isActionDenied(policy, "subagent") || SubagentDepth.reached(session, store, config) != undefined:
      available.hidden.add("subagent")               // no permission or subagent depth reached → no longer offer subagent
  tools = registry.snapshot(policy, { mode, services, api, agents, tools: available })

  cwd = sessionCwd.current(session.id)
  loaded = parallel-load(
    InstructionBuiltIns:  date + <env> block (incl. cwd, optional machine)
    SessionCwdInstructions: the working directory's own AGENTS.md / CLAUDE.md (search upward in non-local environments)
    EnvSecretInstructions:  environment secret usage instructions
    InstructionDiscovery:   project/user-level instruction discovery
    SkillInstructions:      skill catalog and guidance (filtered by policy)
    ReferenceInstructions:  reference source description
    McpInstructions:        MCP usage instructions
    MachineInstructions:    paired machine description
    InstructionEntry.load: session-level `api/<key>` dynamic instruction entry
  )

  initialSources = Instructions.combine([
     CodeMode catalog instructions, CodeMode Agents instructions, MCP instructions, References instructions, Skills instructions,
     Machines instructions, Discovery instructions, BuiltIns(date/env), Cwd instructions, Secrets instructions,
     InstructionEntry dynamic entry,
     AgentInstructions(agent)            // always last: switching agent changes only the tail, keeping the prefix cacheable
  ])
  return { session, agent, instructions: initialSources, tools, replModeKey? }

// Stage two (more expensive): resolve the model and read active history + instruction baseline
load(selection):
  model    = resolveModel(selection.session, { kind: "primary", agent })
             // = models.resolve(...) then patched via ThinkingSignature.apply
  history  = SessionHistory.entriesForRunner(db, session.id, selection.instructions, model)
             // in the same transaction: read message entries + render initial instruction baseline
  messages = history.entries.map(e => e.message)
  return { session, agent, model, initial: history.initial, messages, tools,
           attachmentPaths: SessionBlob.attachmentPaths(blobs, messages) }  // when media_blob is enabled
```

Additional details:

- **`select` validates the Location**: when `session.location.directory / workspaceID` does not match the current Location it aborts directly, indicating the Session has moved elsewhere.
- **Model candidates**: `SessionRunnerModel.select` tries in order `session.model`, the agent's `model`, the model used by the last run (`store.lastModel`), and finally the resolver's fallback. If `session.model` is explicitly set but the model is not in the catalog (for example, a provider with `experimental.identity` is not yet logged in), it tries to obtain an identity token; on failure it throws an authorization error (`Integration.AuthorizationError`), otherwise it throws `ModelUnavailableError`, and does not fall through to later candidates.
- The model selection for **title generation** (`selectTitle`) deliberately avoids persistent reasoning: if the session uses the `persistent` variant it degrades to the normal variant; it prefers the `title` agent's model, the provider's small model, or a lower reasoning tier (`none`/`minimal`/`low`, and `low` is used only when it ranks below the current choice).
- **`attachmentPaths`**, when `media_blob` is enabled and BlobStore supports it, gives each pasted attachment a stable read-only path; since the same history yields the same path mapping on every step, the runner, compaction requests, and generate share the same cacheable prefix.
:::

## 2. System Prompt

:::card Two system parts
- The first part is the agent's own `system`, otherwise rendered by the base harness template.
- The second part is the instruction baseline joined in a fixed order.
- The base prompt depends only on the set of tool names, so its bytes stay stable for caching.
:::

:::card Tool guidance and model specialisation
- `shell`, `write` and `edit` inject guidance for the current tool set; since v2.6.5 no dynamic `question` guidance is injected.
- With Code Mode and the `execute` tool, the parallel tool-call line is replaced.
- `session.context` hooks specialise per model and insert the model identity part.
:::

:::card Instruction baseline
- Rendered from `instruction_state.initial_values`, with sources concatenated in a fixed order.
- Stable until compaction (epoch advance); runtime changes are appended as update messages.
:::

:::detail System prompt and instruction baseline
### 2.1 Base Harness Prompt

`SessionModelRequest.baseTranscript` constructs two `SystemPart`s:

```ts
system = [
  SystemPart( agent.system ? agent.system
                           : SessionSystemPrompt.make(tools.definitions.map(t => t.name)) ),
  SystemPart( Instructions.join(initial), metadata: { experimental: { instructions: initial } } )
].filter(part => part.text.length > 0)
```

`SessionSystemPrompt.render` reads `runner/prompt/system.txt` and appends guidance to the `${OPENCODE_TOOL_GUIDANCE}` placeholder according to the **tools currently present**:

| Tool present | Appended guidance (key points) |
| --- | --- |
| `shell` | Prefer dedicated tools, fall back to shell; do not chain commands with separators like `echo "====";` |
| `write` | Use write to create/replace whole files, prefer edit for local modifications |
| `edit` | Explain `oldString`/`newString`, unique match, `replaceAll` |

Furthermore, when `full_codemode` is enabled and the `execute` tool exists in the toolset, `model-request.ts` replaces the "parallel tool calls" line in the system prompt with the Code Mode parallel hint (`CODEMODE_PARALLEL_LINE`), telling the model that each `execute` is a whole model turn and work should be batched in a single script.

The above is only the raw pair of parts produced by `baseTranscript`. When `SessionModelRequest.prepare` triggers the `session.context` hooks, `OptimizePlugin` replaces or appends `system[0]` with a model-specific prompt according to the model, `IdentityPlugin` inserts `# Your Model` right after `system[0]` (shifting the instruction baseline to `system[2]`), and a local environment may push a worktree hint at the end. v2.6.5 (`5f11fd99a1`) reverted dynamic `question` guidance, so `render()` keeps only `shell`, `write` and `edit`. See [System Prompt](open:06-system-prompt) for the section-by-section analysis of the default prompt, the model matching rules, and the full loading pipeline.

> Note: the base prompt depends only on the **set of tool names** (and the `full_codemode` flag); all sessions with the same tool set get exactly the same bytes, making it the most stable prompt-cache prefix.

### 2.2 Instruction Baseline (second system part)

`Instructions.join(initial)` renders each source in `instruction_state.initial_values` in the order used at `select` time and joins them with `\n\n`. Rendering rules (`Instructions.renderInitial`): a source is output only if it exists and has a value; sources whose `initial` renderer returns `undefined` are skipped. Each source's value is canonical JSON, content-addressed and stored in `instruction_blob`.

This part appears at the start of every step and **stays stable until a compaction (epoch advance)**; sources that change during a run do not modify this baseline, but are appended to history as "instruction update" system messages (see the "Instruction System" chapter).
:::

## 3. Tool Snapshot

:::card Factors affecting the snapshot
- Permission policy and model capabilities trim the tool set.
- Code Mode decides whether raw tools or only `execute` are exposed.
- Subagent depth, MCP state and the local `opencode://` API also matter.
:::

:::card Hooks and tool definitions
- Definitions are deep-copied for `session.*` hooks to rename or alter schemas.
- Hook-returned definitions map back to real tools by object identity, then by name.
- Invented definitions are discarded; provider definitions come from the hooked Map.
:::

:::detail Tool snapshot and hook details
`select` generates a `Tool.Snapshot` (containing `definitions` and `execute`) via `Tool.registry.snapshot(policy, options)`. Factors affecting the snapshot:

1. **Permission policy**: agent permissions + session-level permissions;
2. **Model tool policy** `modelTools({ model, websearch, fullCodeMode })`: trims by capabilities such as whether the model supports websearch;
3. **Code Mode**: `full_codemode`, `codemode_repl`, `codemode_agents` decide whether raw tools are exposed directly or only `execute` (REPL mode also carries `replModeKey`);
4. **Subagent depth**: hides `subagent` once `SubagentDepth.reached` hits the limit;
5. **MCP**: snapshot after `mcpTools.flush()`, MCP tools enter the toolset according to policy;
6. **`opencode://` API**: the Code Mode `opencode://` API service is enabled only in local environments with the `opencode_api` flag on; otherwise it is disabled/unavailable.

During request preparation, `SessionModelRequest.prepare` also:

- deep-copies definitions before handing them to hooks (`session.context` / `session.compaction` / `session.generate` / `session.title`), so hooks can rename by key or alter the schema;
- maps hook-returned definitions back to real tools by object identity (then by name); definitions "invented out of thin air" by hooks are discarded;
- tool definitions sent to the provider all come from this `hooked` Map.
:::

## 4. Message List

:::card Per-message conversion
- `baseTranscript` calls `toLLMMessages` one by one to keep each message's `metadata`.
- If the converted id is unchanged, original metadata is carried back for hooks only.
- `metadataKey` uses the model API or provider to attach native metadata.
:::

:::detail Per-message conversion details
`baseTranscript` passes `loaded.messages` one by one to `toLLMMessages` (converting individually so message `metadata` is preserved for hooks to read):

```ts
messages = input.messages.flatMap(message =>
  toLLMMessages([message], model.ref, metadataKey, attachmentPaths, credentialID)
    // if the converted item's id still equals the original message id, carry the original metadata back to RequestMessage (visible to hooks only)
    .map(item => message.metadata === undefined || item.id !== message.id
                   ? item : { ...item, metadata: message.metadata })
)
```

`metadataKey` is `model.api.metadataKey ?? model.provider`, used to attach persisted `native` metadata (Gemini thought signature, OpenAI encrypted reasoning, etc.) back to the corresponding provider field.

See the "Message Projection and History Boundary" chapter for the full message conversion rules.
:::

## 5. Request Preparation and Output Budget

:::card Shared prepare pipeline
- Primary, compaction, generate and title share `SessionModelRequest.prepare`.
- It runs the shape hook, rebuilds the request, replaces Code Mode lines and splits options.
- The chain then degrades media, trims to budget, runs model hooks and adds HTTP/WS interceptors.
:::

:::card Output limit fitting
- `maxTokens` is bounded by the catalog output limit and dynamic remaining room.
- Input estimates use measured plus a 15% safety factor and a 1% window headroom.
- Compaction requests use zero headroom and have their own 16k reserve.
:::

:::card Session affinity headers
- `affinity` lets subagents or forks share the parent/source cache route.
- Headers carry session, parent, project and client identifiers.
- `cache.ttl` comes from the model config and is omitted when unset.
:::

:::detail Prepare pipeline, output limit and affinity
`SessionModelRequest.prepare(kind, input, shape)` is the shared preparation pipeline for primary requests, compaction, generate, and title. The step order is as follows:

```text
1. hooked = shape(draft, tools)
     draft = { sessionID, model, system, messages (converted to hook form),
               options: kind == "primary"
                 ? { maxTokens: outputLimit(limit, inputTokens, WINDOW_HEADROOM) }
                 : kind == "compaction"
                   ? { maxTokens: outputLimit(limit, inputTokens) }
                   : {} }
2. reconstruct system / messages / options / tools from hooks' return object
3. if full_codemode and execute tool exists → replaceCodeModeParallel(system)
4. split generation options and provider native options
5. ai.request({ model, http: { headers: session affinity headers, fetch }, affinity, cache: { ttl }, system, messages, tools, ... })
6. unsupportedParts(messages, capabilities, provider, api)   // replace media unsupported by the model with text descriptions
7. boundMedia(messages, mediaLimits?.bounds(session.id, model))  // trim by media byte/count budget
8. provider(scope, session.projectID, base)  // triggers session.model.request and adds User-Agent/x-opencode-project/x-opencode-client; wraps an http interceptor when http.request/http.response hooks exist
9. if webSocket == "session" and model transport == websocket → ws interceptor (handshake/send/receive hooks)
```

### 5.1 Output Limit Fitting `outputLimit`

```ts
const OUTPUT_TOKEN_FALLBACK = 32_000   // fallback when the catalog has no output limit
const OUTPUT_TOKEN_MAX      = 256_000  // no response exceeds this
const OUTPUT_TOKEN_MIN      = 1_024
const ESTIMATE_ERROR        = 0.15     // safety factor for underestimation
const WINDOW_HEADROOM       = 0.01     // 1% window headroom (chat template, tool schema counting differences)

outputLimit(limit, inputTokens, headroom = 0):
  requested = min(limit.output > 0 ? limit.output : 32_000, 256_000)
  if inputTokens == undefined || limit.context <= 0: return requested
  room = floor(limit.context * (1 - headroom))
         - inputTokens.measured
         - ceil(inputTokens.estimated * (1 + 0.15))
  return min(requested, max(1_024, room))
```

That is, `maxTokens` is not only constrained by the model catalog's output limit, but also shrinks dynamically with the "measured + estimated" input volume, so that **input + requested output** does not exceed 99% of the window (except for the `OUTPUT_TOKEN_MIN = 1_024` floor protection, which is only reachable when auto compaction is off and window headroom is insufficient). The budget for compaction requests works the same way, except headroom is 0 (compaction has its own separate 16k reserve).

### 5.2 Request Headers and Affinity

```ts
// Session affinity headers on the ai.request base (model-request.ts)
headers = {
  "x-opencode-session-id": session.id,
  "x-opencode-parent-session-id": parentID?,          // subagent
  "x-session-affinity": affinity, "X-Session-Id": affinity,
  "x-parent-session-id": parentID?,
  "x-opencode-session": affinity,
}
// SessionModelRequest.provider() adds these when triggering session.model.request
providerHeaders = {
  "User-Agent": App.useragent,
  "x-opencode-project": session.projectID,
  "x-opencode-client": app.name,
}
affinity = session.parentID ?? session.fork?.sessionID ?? session.id   // see session/affinity.ts
```

`affinity` makes **subagents share the parent session's cache routing and forks share the source session's routing**. The `affinity` field of `ai.request` takes the last 64 characters only when it has the form `ses_<64 hex>`; `cache.ttl` comes from the model config (not passed when unconfigured). Since v2.6.5 the three identity headers (`User-Agent` / `x-opencode-project` / `x-opencode-client`) are no longer placed in the base `ai.request`, but added by the shared `SessionModelRequest.provider()` when triggering `session.model.request`; `Generate.text` (HTTP `generate.text` and Code Mode `llm()`) reuses that `provider()`. Stateless requests carry only a one-off `x-opencode-session` plus those provider headers, without session affinity or parent headers (the parent session ID exists only in the `model.request` hook scope).
:::

## 6. Assembly Sequence Diagram

:::card Assembly main line
- `prepareContext` runs `select`, then `InstructionState.prepare` commits instruction deltas.
- `load` resolves the model and reads history plus the initial baseline.
- `runStep` estimates, runs auto compaction and precompute, builds the transcript and attempts.
:::

:::detail Assembly sequence
```text
prepareContext(sessionID)
   │
   ├─ plugins.awaitActivation
   ├─ SessionContext.select(sessionID) ──────────────┐
   │     ├─ store.get / agent / policy                │  Selection
   │     ├─ mcpTools.flush / registry.snapshot        │
   │     └─ parallel load of 9 instruction sources    │
   │                                                  ▼
   ├─ InstructionState.prepare(db, bus, instructions, sessionID)
   │     └─ read all sources → hash diff against current_values → commit session.instructions.updated
   │        (initial: only establish baseline, no update messages; later changes: render text and project as system message)
   │
   └─ SessionContext.load(selection)
         ├─ resolveModel (+ ThinkingSignature.apply)
         ├─ SessionHistory.entriesForRunner(...)  ──▶ { initial, entries }
         └─ attachmentPaths(messages)

runStep:
   estimate = SessionCompaction.estimatePrompt(loaded)
   compaction.compact({ reason: "auto", context: loaded, estimate })
   compaction.precompute(loaded, { estimate })
   transcript = SessionModelRequest.baseTranscript(loaded)
   prepared   = SessionModelRequest.primary({ system, messages, inputTokens: estimate, webSocket: "session" })
   SessionStep.attempt(prepared)
```
:::

## 7. Source Index for This Chapter

:::detail Source locations
| Content | Location |
| --- | --- |
| `select` / `load` / instruction ordering | `packages/core/src/session/context.ts` L185–299 |
| Base prompt template | `packages/core/src/session/runner/prompt/system.txt`, `session/system-prompt.ts` |
| `baseTranscript` | `packages/core/src/session/model-request.ts` L135–157 |
| `outputLimit` | `packages/core/src/session/model-request.ts` L105–113 |
| `prepare` pipeline | `packages/core/src/session/model-request.ts` L480–690 |
| `provider()` / identity headers and HTTP hooks | `packages/core/src/session/model-request.ts` L637–690 |
| Model resolution and title model | `packages/core/src/session/runner/model.ts`, `session/context.ts` `selectTitle` |
| Session affinity | `packages/core/src/session/affinity.ts` |
:::
