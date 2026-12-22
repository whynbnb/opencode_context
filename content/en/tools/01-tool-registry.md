---
level: advanced
minutes: 7
summary: How tools are registered, validated, and executed, plus snapshots and the Code Mode catalog.
tags: [Tools, Tool Registry, Code Mode, Hooks]
questions:
  - How are tools registered and updated? Which built-in tools are there?
  - What is the validation, hook, and error normalization pipeline for one tool call?
  - How is each Step's tool snapshot trimmed?
source: OpenCode v2.6.7 (adc7011828)
---
# Tool Registration, Execution, and Snapshots

:::card Tools are the only channel
- The model interacts with the outside world only through tools.
- Tools are unified as Schema-carrying `Tool.Info`, maintained by `Tool.Service`.
- Each step snapshots usable tools by permissions, agent, and model policy.
:::

:::detail Scope and source
> Corresponding source: `packages/schema/src/tool.ts`, `packages/core/src/tool.ts`, `tool/runtime.ts`, `tool/model-policy.ts`, `tool/plugin/*`, `codemode/tool.ts`, `session/context.ts`, `session/runner/step.ts`

Tools are the only channel through which the model interacts with the outside world. OpenCode 2.x unifies tool definitions into a Schema-carrying `Tool.Info`, maintained by `Tool.Service` as a transformable registry; at each request step, it snapshots "the tools usable in this round" according to permissions, agent, and model policy.
:::

## 1. Tool Definition: `Tool.Info`

:::card Definition fields
- Contains `name`, `input`, `output?`, `description`, and `execute`.
- `freeform` supports non-JSON call styles.
- `options` can set namespace, permission action name, and Code Mode options.
:::

:::card Three execution forms
- Plain function, `Tool.idempotent` safe re-run, or `Tool.durable` staged durable execution.
- `Tool.Context` provides session, agent, progress, and nested `tool.call`.
:::

:::card Plugin transforms and cache
- Plugins add, update, and remove tools via `tool.transform`.
- Change notifications rebuild the definition cache; Schema converts once until re-registration.
:::

:::detail Tool.Info type and field notes
```ts
type Tool.Info = {
  name: string                       // call name exposed to the model
  input: ValueSchema                 // Effect Schema / Standard Schema / JSON Schema
  output?: ValueSchema
  description: string
  freeform?: Freeform                // some models use plain text/regex/grammar instead of JSON calls
  execute: (input, context) => Effect<Result, Tool.Error>
  options?: {
    namespace?: string
    permission?: string              // permission action name (defaults to name)
    codemode?: boolean | { pinned?: boolean; description?: string; input?; output?; idempotent?: boolean }
  }
}
```

- `execute` has three forms: a plain function, `Tool.idempotent(fn)` (can be safely re-run with the same key after Code Mode suspends), and `Tool.durable({ start, wait, cancel })` (staged durable execution that saves JSON state on suspension, resumes from `wait` on recovery, and calls `cancel` only on a real cancellation). When called directly, `durable` runs `start` then `wait` within the same process, and automatically calls `cancel` on failure/interruption.
- `Tool.Context` carries `sessionID`, `agent`, `messageID`, the call `id` (`CallID`), `progress(update)` for reporting progress, an optional `cancel` signal, a `codemode` flag, an `automation` flag, and `tool.call(name, input)` for invoking another registered tool from inside a tool (likewise going through input validation, hooks, and permissions).
- Plugins add, update, and remove tools via `ctx.tool.transform(editor => editor.add/update/remove/namespace(...))`; change notifications from `State` cause `Tool.Service` to rebuild its internal definition cache (each tool's JSON Schema is converted only once, until re-registered).
:::

## 2. Built-in Tools at a Glance

:::card File and search tools
- `read` reads files/directories and recovers near-matching names when missing.
- `write` / `edit` write and replace exactly; `patch` is mutually exclusive by model.
- `glob` / `grep` search paths and content, hidden under `full_codemode`.
:::

:::card Shell and interaction tools
- `shell` executes commands with foreground timeout, backgrounding, and output truncation.
- `todowrite` is flag-controlled; `question` asks the user and waits for a reply.
:::

:::card Orchestration and background tools
- `subagent` spawns subagents; `skill` loads skill bodies.
- `wait` / `cancel` manage background Jobs; `cd` / `machine` are under the `machines` flag.
- `opencode.session.search` / `read` search historical sessions when `sqlite_fts` is on (see [Session Full-Text Search](open:session-04-session-search)); `interrupt` interrupts other sessions.
:::

:::card Optional capability tools
- `artifact_*`, `automation`, media generation, MCP tools, etc. are enabled by flag or config.
- MCP tools are registered under the server namespace.
:::

:::detail Built-in tools table
Built-in tools live in `packages/core/src/tool/plugin/*.ts` and are registered at startup by built-in plugins:

| Tool name | Purpose | Notes |
| --- | --- | --- |
| `read` | Read files/directories | Up to 2000 lines/entries by default; when a file is missing, performs canonical-equivalent-name (NFC, spaces, curly quotes) recovery and wrong-root path relocation in the same directory; near names (`similar`) are only offered as "Did you mean" suggestions in the error; reading media returns result text `<Image|Video|Audio|PDF> read successfully: <path> [<mime>]` (path and mime added in v2.6.4; the file block carries `name: path`) |
| `write` / `edit` | Write files / exact replacement | Writes and edits go through `FileWrite` / `FileMutation` (permissions, formatting, BOM/lock, etc.; snapshots and undo are not yet implemented, only TODO in the source); `edit` requires `newString !== oldString` |
| `patch` | Apply patch text | Mutually exclusive with `edit/write`: GPT-5+ exposes `patch`, other models expose `edit/write` (`modelTools`) |
| `shell` | Execute shell commands | Waits in foreground with a default timeout, can be backgrounded, oversized output handed to `ToolOutput` for truncation |
| `glob` / `grep` | Path and content search | Based on ripgrep and filesystem search; hidden from the model under `full_codemode` |
| `webfetch` / `websearch` | Fetch URLs / web search | `websearch` is hidden from the model when not enabled; `webfetch` is hidden under `full_codemode` |
| `todowrite` | Maintain a todo list | Controlled by the `todo` flag (opt-in) |
| `question` | Ask the user and wait for an answer | Returns to the session via interaction settlement (`form` / `question`); disabled for the `general` subagent |
| `subagent` | Spawn a subagent | See [Commands, Skills, and Subagent Orchestration](open:agent-02-commands-skills-subagent) |
| `skill` | Load the skill body | Returns `<skill_content>` (see the agent module) |
| `wait` / `cancel` | Wait for or cancel a background Job | `wait` requires `full_codemode` + `codemode_wait` and `subagent_join` not enabled; `cancel` also requires `full_codemode` |
| `cd` / `machine` | Switch working directory / remote machine port forwarding | Controlled by the `machines` flag |
| `opencode.session.search` / `read` (session) | Search historical sessions, read messages around an anchor | Controlled by the `sqlite_fts` flag; `opencode.session` namespace, idempotent under Code Mode; see [Session Full-Text Search](open:session-04-session-search) |
| `interrupt` (session) | Interrupt other sessions | Cross-session capability |
| `artifact_*` / `automation` / `classify` / `generate_image` / `generate_video` / `request_secret` / MCP tools, etc. | Optional capabilities | Enabled by the corresponding flag / config; MCP tools are registered under the server namespace |
:::

## 3. Execution Flow of a Single Call

:::card Unified pipeline
- Input JSON is decoded against Schema, then the `execute.before` hook fires.
- The tool checks permissions internally, executes, then `execute.after` fires.
- Content is normalized and returned to the Step for truncation into the message.
:::

:::card Error and content normalization
- Any thrown value becomes `Tool.Error`, preserving permission error causes and feedback.
- `execute.before` is the only phase where a hook may fail.
- Tools declaring an `output` Schema must return `output`, else it is a tool bug.
:::

:::card Code Mode details
- Nested calls have their own `CallID`; permissions display on the outer call row.
- The `codemode` option controls sandbox signature and catalog; `false` excludes it.
- The persistent REPL prompts the model to keep small results in variables.
:::

:::detail Pipeline, normalization, and Code Mode
`Tool.Service` runs every call (direct calls or calls inside Code Mode) through the same pipeline:

```text
Input JSON
  → decode (validate against tool.input or codemode.input; failures become Tool.Error with field-level hints)
  → hooks.trigger("tool", "execute.before", event)    // plugins can modify tool/input or throw Tool.Error to reject
  → permission check (tool implementation calls Permission.assert / FileAccess / ShellPermissions internally, see next chapter in the tools module)
  → tool.execute(input, context)
        ├─ success: hooks.trigger("tool", "execute.after", { status: "completed", result })
        └─ failure: error normalized to Tool.Error → execute.after({ status: "error", error })
  → settle / content normalization (text / file content blocks, optional output validation)
  → returned to Step (result is truncated by the runner and written to the message, see the context module)
```

- **Error normalization**: `settleError` converts any thrown value into `Tool.Error`, but preserves the original cause and user feedback text of permission errors (`BlockedError` / `CorrectedError`); `execute.before` is the only phase where a hook is allowed to fail (returning a `Tool.Error` rejects the call).
- **Content normalization**: `normalizeContent` guarantees result content is an array of `text` / `file` content blocks; tools that declare an `output` Schema must return `output`, otherwise it is reported as a tool bug error.
- **Nested call visibility**: a tool called inside one `execute` in Code Mode has its own `CallID`, but permission requests are attributed via `Permission.nested(call, parent)` to the outer call row for display; the outcome of `execute.before` is reused directly after suspension and resume, and is not triggered again.
- **Code Mode tool catalog**: `options.codemode` determines the tool's signature in the `execute` sandbox (use `pinned: true` to keep it in the catalog, or customize `description/input/output` to shorten the signature); `snapshot()` produces `codeModeCatalog`, which `CodeModeTool` turns into a `tools.<path>(...)` catalog. Tools without a `codemode` option also enter the catalog by default, but those with `codemode: false` (such as `subagent`) do not.
- **Persistent REPL guidance** (v2.6.4): in persistent REPL mode, `execute` tells the model to keep intermediate results in variables and return only what the next decision needs, keeping large results out of conversation context.
- **Code Mode `llm()` and `agent()` guide** (v2.6.5): `llm(prompt, { schema?, system?, model?, label?, retries? })` switches to stateless `Generate.text` (no session history; with `schema` it forces the `respond` tool and falls back to `auto` + a prompt line when the provider rejects named `tool_choice`; without `#variant` it prefers `low → minimal → none`; `retries` allows 0–3 and no more calls start after a usage/rate limit; `ModelRetry.retryOneShot`); the `agent.start()` handle `jobs()` returns `{ id, kind: "shell" | "codemode", title, command?, status: "running", startedAt }`, and workers close when the script ends (`10fc81a94d` guide clarification).
:::

## 4. Tool Snapshot: What the Model Can See at This Step

:::card Snapshot trimming
- Starts from all registered tools and removes those denied by the effective policy.
- Further trims with hidden/direct policy and builds JSON Schema definitions.
- Offers the `execute` tool and catalog when `execute` permission is not denied.
:::

:::card Model policy hidden items
- The GPT-5 family keeps `patch` and hides `edit/write`; others do the opposite.
- Under `full_codemode`, `glob/grep/webfetch` are hidden.
- `websearch` is hidden when off; `subagent` is hidden at the depth limit.
:::

:::detail Snapshot generation steps and model policy
Every request step generates a lightweight snapshot via `Tool.Service.snapshot(policy, options)` (`session/context.ts`):

```ts
snapshot(policy, { mode, services, api, agents, tools })
  ├─ all registered tools in list()
  ├─ filter by effective permission policy policy: tools that are denied are removed entirely; per-tool permission retention is asserted by the tool itself
  ├─ trim further with policy.hidden / policy.direct (e.g. model policy, subagent depth, items already hidden by Code Mode)
  ├─ build definitions: JSON Schema + description + freeform flag
  ├─ when the `execute` permission is not denied by the policy (`codeModeAvailable(policy)`), provide the `execute` tool and codeModeCatalog;
  │    when `full_codemode` is enabled, enter full mode and hide `glob/grep/webfetch`
  └─ the result is stored in the request's `tools` field, shared by runner execution and model calls
```

`modelTools()` (`tool/model-policy.ts`) decides hidden items based on the model: the GPT-5 family (non-OSS, non-GPT-4) hides `edit/write` and keeps `patch`, while the rest hide `patch`; under `full_codemode` it hides `glob/grep/webfetch`; when `websearch` is off it hides `websearch`. When the subagent depth reaches its limit, the `subagent` tool is hidden as well.
:::

## 5. Connection to the Context Module

:::card Three touchpoints with context
- Tool results are truncated and media-trimmed before entering history.
- Tool definitions sit in the stable prefix; list changes rewrite the cached prefix.
- Tool calls and results follow replay rules in message projection.
:::

:::detail Context connection notes
- Before tool results enter history they go through unified head-and-tail truncation (up to 2000 lines / 50 KiB) and media budget trimming, see [Tool Output and Media](open:07-limits-media-tools).
- Tool definitions sit as part of the stable prefix after system / instructions, so changes to the tool list rewrite the prefix; therefore snapshot order and content should stay deterministic, see [Request Anatomy](open:02-request-assembly) and [Caching and Provider Adaptation](open:11-caching-providers).
- For the types and replay rules of tool calls/results in message projection, see [Message Projection and History Boundaries](open:03-message-projection).
:::

## 6. Source Index

:::detail Source locations
- Corresponding source: `packages/schema/src/tool.ts`, `packages/core/src/tool.ts`, `tool/runtime.ts`, `tool/model-policy.ts`, `tool/plugin/*`, `codemode/tool.ts`, `session/context.ts`, `session/runner/step.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
