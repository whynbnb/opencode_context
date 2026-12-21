---
level: advanced
minutes: 10
summary: The ACP protocol adapter layer of `opencode acp`: private standalone service, stdio NDJSON, session lifecycle and replay, ACP mapping for permissions/forms/child sessions/compaction, plus concurrent cancellation and the Rust counterpart implementation.
tags: [ACP, protocol, editor, server, adapter]
questions:
  - How does opencode acp work with editors and the local service, and what do the process and transport layers look like?
  - Which methods, capabilities, and extensions does ACP expose, and what is explicitly unsupported?
  - How are sessions created, loaded, resumed, forked, replayed, and cleaned up?
  - How are permissions, forms, child sessions, background tasks, and compaction mapped to ACP messages?
source: OpenCode v2.6.7 (adc7011828)
---
# ACP Protocol Server: Editor and External Agent Client Integration

:::detail Scope and source
> Corresponding source: `packages/cli/src/commands/handlers/acp.ts`, `packages/cli/src/acp/*`, `packages/cli/src/services/standalone.ts`, `packages/cli-rs/crates/acp/*`, `packages/cli/test/acp/*`, `packages/cli-rs/parity/acp/*`. Depends on `@agentclientprotocol/sdk` 1.6.0, with the protocol version pinned to 1.

ACP (Agent Client Protocol) treats OpenCode as an Agent service that can be driven by an editor/IDE: the peer is an ACP Client, the transport is **NDJSON over stdio** (one JSON-RPC message per line), and the adapter layer translates OpenCode's HTTP/SSE events into ACP session updates, permission requests, and form requests. It is not a standalone core service, but a protocol adapter layer inside `packages/cli`.
:::

## 1. Entry Point and Process Model

:::card `opencode acp` entry
- `opencode acp [--login]` starts the ACP server; `--login` only runs the login flow and returns without entering ACP.
- Sets the environment variable `OPENCODE_CLIENT=acp` (except for the `--login` branch), then starts the service and connects.
:::

:::card Private standalone service
- `acp` does not reuse an existing background service, nor does it read global `--server` / `--standalone`: every launch starts a private `serve --stdio --port 0` child process.
- The child process gets a random `OPENCODE_PASSWORD` and a stdin lease pipe; the first JSON line returns `{ url }`, and the client connects using Basic auth.
- When the service fails or disconnects, ACP writes `opencode acp: server exited unexpectedly (...)` to stderr and exits with code 1.
:::

:::card stdio transport and limits
- Input and output are NDJSON: `ndJsonStream(stdin, stdout)`, where stdout is used only for JSON-RPC and must not mix in logs.
- The limit for a single inbound message is 32 MiB (SDK default `32 * 1024 * 1024`); exceeding it prints `incoming message exceeded the 32 MiB limit` and exits with code 1.
- Invalid JSON is answered by the SDK with a JSON-RPC Parse error (-32700) and reading continues with the next line.
:::

:::card Lifecycle
- stdin EOF, service exit, and connection close race each other: a normal connection close exits with code 0, while a service exit or signal kill exits with code 1.
- Exit calls `process.exit` directly without waiting for graceful Effect scope shutdown; the service ends by itself when the stdin lease closes, leaving no orphan process.
:::

:::detail Entry point, standalone service, and process lifecycle
- **Command definition and handler** (`packages/cli/src/commands/commands.ts`, `commands/handlers/acp.ts`):
  - `acp` has only the single `--login` flag and no `globalFlags`; the handler also does not read `--server` / `--standalone`;
  - `--login` dynamically imports `./auth/login`, calls `login.default({ target: none, method: none, answer: [] })` and returns directly (before setting `OPENCODE_CLIENT` and starting the service);
  - The normal path sets `process.env.OPENCODE_CLIENT = "acp"`, runs `yield* Standalone.start()` to get `{ url, auth, pid, exited }`, then injects `Service.headers(endpoint)` (Basic) and `FetchHttpClient.layer` via `OpenCode.make({ baseUrl: endpoint.url })`;
  - Connection calls `ACP.connect(client, ndJsonStream(Writable.toWeb(process.stdout), Bun.stdin.stream()))`;
  - `Effect.raceFirst(connection.closed, endpoint.exited)`: if `connection.closed` fails with `MessageTooLargeError`, it produces `incoming message exceeded the <maxMessageBytes / 1024 / 1024> MiB limit`; if the service exits first, it wraps `server exited unexpectedly (code N | signal SIG... | message)`; failures write `opencode acp: <failure>\n` to stderr, then `process.exit(failure ? 1 : 0)`.
- **Standalone service** (`packages/cli/src/services/standalone.ts`):
  - The launch command is `[selfCommand..., "serve", "--stdio", "--port", "0"]`, with `cwd` set to the `process.cwd()` recorded at startup;
  - `OPENCODE_PASSWORD` is set to `randomBytes(32).toString("base64url")`, overriding any external variable of the same name;
  - `stdin: "pipe"` acts as the lifecycle lease (the service ends by itself on stdin EOF); `stderr` is inherited only when `OPENCODE_PRINT_LOGS === "1"`, otherwise ignored; the first stdout line is the readiness info `{ "url": "..." }`, after which stdout is continuously drained to prevent EPIPE;
  - `killSignal: "SIGTERM"`, `forceKillAfter: "3 seconds"`.
- **Transport details** (`ndJsonStream` in `@agentclientprotocol/sdk` 1.6.0):
  - One JSON per line separated by `\n`; default `DEFAULT_MAX_MESSAGE_BYTES = 32 * 1024 * 1024`, and OpenCode passes no custom limit;
  - The output side writes `JSON.stringify(message) + "\n"` and preserves order through a Promise chain;
  - Non-object/array or invalid JSON gets a JSON-RPC `Parse error` (-32700) / `Invalid Request`, and the connection continues reading the next line.
- **Tests and Rust counterpart**: `packages/cli/test/acp/lifecycle.subprocess.test.ts` covers stdin EOF (exit 0) and standalone service being SIGKILLed (exit 1 within 60s, stderr containing `opencode acp: server exited unexpectedly (signal SIGKILL)`). The Rust entry `packages/cli-rs/crates/cli/src/commands/acp.rs` likewise supports `--login`, sets `OPENCODE_CLIENT=acp`, and starts the standalone service; `packages/cli-rs/crates/acp` has the constants `MAX_MESSAGE_BYTES = 32 * 1024 * 1024`, `CANCEL_DRAIN_TIMEOUT = 5s`, `DRAIN_ON_EOF = 500ms`, and uses Tokio stdio with a hand-written JSON-RPC connection layer.
:::

## 2. Protocol Surface and Capability Negotiation

:::card initialize and capabilities
- `initialize` always returns `protocolVersion: 1` (even if the client passes a higher version) and declares `loadSession`, `mcpCapabilities.http`, `promptCapabilities.embeddedContext`, and `image`.
- `sessionCapabilities` provides `additionalDirectories`, `close`, `delete`, `fork`, `list`, and `resume`; `_meta` declares `opencode/child-session-updates` and `steering.supported`.
- `agentInfo` is `{ name: "OpenCode", version: OPENCODE_VERSION }`.
:::

:::card Authentication methods
- `authMethods` always includes `opencode-login` (`Login with opencode` / run `opencode auth login` in the terminal).
- If the client declares the `auth.terminal` capability, it also attaches `type: "terminal", args: ["--login"]`; if `_meta["terminal-auth"] === true`, it further attaches `_meta.terminal-auth.{command,args,label}`.
- `authenticate` only accepts `opencode-login`, returning Invalid params (-32602) for other methodIds; it does not perform OAuth, and the actual login is completed in the terminal.
:::

:::card Methods and notifications
- Inbound requests: `initialize`, `authenticate`, `session/new|load|list|delete|resume|close|fork|prompt|set_config_option|set_mode`, plus the extension `_session/steering`; notification `session/cancel`.
- Outbound: `session/update` notification, `session/request_permission` request, `elicitation/create` request, extension notification `opencode/session/child_update`.
- Client capabilities are read on demand: `childSessionUpdates` (`_meta["opencode/child-session-updates"]`), `formElicitation` (`elicitation.form != null`), `compaction` (`session.compaction != null`).
:::

:::card Explicitly unsupported
- No ACP filesystem/terminal methods (does not call `fs/*`, `terminal/*`); files and commands all go through OpenCode's own tools.
- No audio prompt; only text / image / resource_link / resource are handled, all other blocks are ignored.
- MCP supports only stdio and HTTP; `type: "acp"` and `sse` are rejected, and ACP-over-MCP is not supported.
- Does not send `plan` / `current_mode_update` or similar updates; Mode actually maps to OpenCode agents, not an independent ACP permission mode.
:::

:::detail Method table, capability JSON, and basis for unsupported items
Inbound methods and client requests registered by `packages/cli/src/acp/agent.ts`:

| Method | Type | Purpose |
| --- | --- | --- |
| `initialize` | request | Negotiates `protocolVersion = 1` and returns capabilities/auth/`_meta.steering` |
| `authenticate` | request | Accepts only `opencode-login`, returns `{}` |
| `session/new` | request | Creates and attaches an OpenCode session, returns `{ sessionId, configOptions }` |
| `session/load` | request | Validates cwd, attaches, replays history, returns `configOptions` |
| `session/list` | request | Paginates sessions (`order: desc`, `limit: 100`, returning `updatedAt` and child-session `_meta`) |
| `session/delete` | request | Cancels the active turn, deletes the server-side session, and detaches |
| `session/resume` | request | Attaches an existing session without replaying history |
| `session/close` | request | Stops the turn, detaches, and may delete a new session that was never prompted |
| `session/fork` | request | Attaches the new session after `session.fork`, with no replay |
| `session/set_config_option` / `session/set_mode` | request | Sets model / effort / mode (agent) |
| `session/prompt` | request | Runs one prompt turn, streams `session/update`, returns stopReason and usage |
| `session/cancel` | notification | Interrupts the current ACP prompt turn of that session |
| `_session/steering` | request (extension) | Injects a steer prompt into a running session |

Outbound direction: `session/update` (notification), `session/request_permission` (request), `elicitation/create` (request, `mode: "form"`), `opencode/session/child_update` (extension notification); the SDK handles `$/cancel_request` and request-level cancellation.

Summary of the `agentCapabilities` returned by `initialize`:

```json
{
  "protocolVersion": 1,
  "agentCapabilities": {
    "loadSession": true,
    "mcpCapabilities": { "http": true, "sse": false },
    "promptCapabilities": { "embeddedContext": true, "image": true },
    "sessionCapabilities": {
      "additionalDirectories": {},
      "close": {}, "delete": {}, "fork": {}, "list": {}, "resume": {}
    },
    "_meta": { "opencode/child-session-updates": true }
  },
  "authMethods": [{ "id": "opencode-login", "name": "Login with opencode" }],
  "_meta": { "steering": { "supported": true } },
  "agentInfo": { "name": "OpenCode", "version": "<OPENCODE_VERSION>" }
}
```

- **Authentication**: `opencode-login` is described as `Run \`opencode auth login\` in the terminal`; when the client declares `clientCapabilities.auth.terminal`, it attaches `type: "terminal", args: ["--login"]`; when `clientCapabilities._meta["terminal-auth"] === true`, it attaches `_meta["terminal-auth"] = { command: "opencode", args: ["auth", "login"], label: "OpenCode Login" }`. `authenticate` only validates methodId; anything else returns `Invalid params` (-32602, `data.methodId`).
- **Unsupported ACP capabilities**: `fs/read_text_file`, `fs/write_text_file`, `terminal/create`, etc. are not registered; `promptCapabilities` does not declare `audio`, and `content.ts` only handles text / image / resource_link / resource; `mcpCapabilities.acp` is not declared and client-passed servers with `type: "acp"` / `sse` are rejected; there are no `plan` / `plan_update` / `current_mode_update` updates; SDK logout / providers / NES / document sync methods are not registered; `mode` maps to OpenCode agents (such as build/plan), not an ACP-level allow-all/plan permission policy.
- **Tests and behavior**: In tests, the response is still 1 even when the client passes `protocolVersion: 99`; `packages/cli/src/acp/capabilities.ts` resolves the three capabilities using `client._meta["opencode/child-session-updates"] === true`, `client.elicitation.form != null`, and `client.session.compaction != null` (`null` is treated as unsupported).
:::

## 3. Session Lifecycle and History Replay

:::card new / load / resume / fork
- `session/new` creates a session in the specified `cwd`, and records it in `unprompted` after attaching directories and MCP; `session/load` attaches and replays all history, while `resume` and `fork` do not replay.
- `session/fork` creates a fork with `client.session.fork` and replaces inherited authorizations with the request's `additionalDirectories`.
- History updates for `session/load` are sent before the response; the `available_commands_update` for `new` / `resume` / `fork` is sent after the response.
:::

:::card List, close, and delete
- `session/list` supports an optional absolute-path `cwd` and cursor pagination (`limit: 100`), returning title (with timestamp fallback), `updatedAt`, and additional directories.
- `session/close` stops the active turn and detaches; it only performs `session.remove` for sessions created by `session/new` that were never prompted and have no server-side messages.
- `session/delete` interrupts the active turn, deletes the server-side session, and ignores `SessionNotFound` / invalid IDs.
:::

:::card Replay content and state mapping
- Replay reads `message.list` in pages (200 per page, `order: asc`): user messages become `user_message_chunk`; assistant text/reasoning become `agent_message_chunk` / `agent_thought_chunk` respectively (reasoning messageId carries `:reasoning:<ordinal>`).
- Tool calls map according to `streaming` (pending), `running` (in_progress), `completed`, `error` (failed); diffs are completed when done. An in-progress compaction is not replayed.
:::

:::card cwd and worktree validation
- `cwd` must be an absolute path and normally must equal the session's `location.directory`; if not, matching by project ID is attempted (an original cwd is still allowed to open when the session has been moved to a worktree of the same project).
- On mismatch it reports `ACPSessionDirectoryMismatchError` (-32602 Invalid params, data contains sessionId / cwd / directory).
:::

:::detail Session methods, history replay, and directory validation details
- **`session/new`** (`packages/cli/src/acp/service.ts`): Parses and validates `cwd`, `additionalDirectories`, `mcpServers`; loads the catalog first (no session is created if that fails); calls `client.session.create({ location: { directory: cwd }, permissions?, metadata? })`; `sessions.attach(created, params.cwd, mcpServers)`; adds to the `unprompted` set; returns `{ sessionId, configOptions }`.
- **`session/load`**: Validates that the session exists, cwd matches, and directories and MCP are valid; activates additional-directory authorization; attaches to `session.location.directory`; calls `ACPReplay.history` to replay all history (updates are sent before the response); returns `configOptions`; releases attachments on error.
- **`session/resume`**: Same as load but **does not replay history**; **`session/fork`**: calls `client.session.fork`, replaces inherited authorizations with this request's `additionalDirectories`, attaches to `forked.location.directory`, **does not replay history**, and returns the new `sessionId` and `configOptions`.
- **`session/list`**: `client.session.list({ directory?, order: "desc", limit: 100, cursor? })`; returns `sessionId`, `cwd`, `title` (timestamp fallback), `updatedAt` (ISO), and optional `additionalDirectories`; child sessions attach `_meta["opencode/child-session"] = { id, parentID, title? }`; returns `nextCursor` if present.
- **`session/close`**: `turn.close(sessionId)` (if there is an active turn, interrupts and waits; otherwise `session.interrupt`) → `sessions.detach` → `discardUnprompted` (only for sessions from `session/new` that were never prompted; re-checks `message.list({ limit: 1 })` and deletes only if still empty; if another client has used it, keeps it and only logs); `session/delete` removes the `unprompted` record, interrupts the turn, decodes the ID, then `session.remove` (ignoring `SessionNotFound` / invalid IDs) and detaches.
- **cwd validation** (`service.ts:100-114`): First requires `cwd` to be absolute; normally requires `FSUtil.resolve(cwd) === FSUtil.resolve(session.location.directory)`; the exception is when `project.id` returned by `client.location.get({ location: { directory: cwd } })` is non-global and equals `session.projectID` (the same-project worktree migration case); otherwise reports `ACPSessionDirectoryMismatchError`.
- **History replay** (`packages/cli/src/acp/replay.ts`): Paginates `client.message.list({ sessionID, limit: 200, order: "asc" })` with a cursor; `user` → `user_message_chunk` (text + files); `assistant` text → `agent_message_chunk`, reasoning → `agent_thought_chunk` (`messageId = ${message.id}:reasoning:${ordinal}`), tool part → `tool_call` + a `tool_call_update` matching its state; `compaction` goes through `ACPCompaction.replay`, and **running compaction is not replayed**; edit/patch tools complete the full file diff via `withCompletedDiffs` during replay; there is no deduplication table against live events.
- **Unprompted sessions**: `unprompted: Set<string>` is added on `session/new` and removed once any `prompt` successfully enters the service; only `session/close` performs "delete if empty", and sessions from `session/load` / `resume` are not in the set and will not be auto-deleted.
:::

## 4. Session Configuration: Model, Effort, Mode, Commands, and Skills

:::card Three configuration options
- `model` (category `model`, select): value is `providerID/modelID` (without variant), sorted by provider then by name; display name is the provider display name or providerID / model name.
- `effort` (category `thought_level`): appears only when the current model has variants; options are variants ∪ `"default"`; if the current value is invalid, falls back to `default` or the first variant.
- `mode` (category `mode`, select): value is an agent ID, with name/description from the agent; `session/set_mode` is equivalent to setting `mode`.
:::

:::card Selection and echo deduplication
- `session/set_config_option`'s `value` must be a string; `model` supports exact matching, `model/variant` splitting, and splitting provider/model at the first `/`, trying to preserve the original variant when switching within the same model.
- On switch failure, restores the previous selection; server `session.model.selected` / `session.agent.selected` echoes are used for confirmation, and the pending/confirmed queues keep one's own echo from triggering redundant updates.
:::

:::card Commands and skills
- Slash commands are recognized only when visible text, after `trim()`, starts with `/`: `/compact` → `session.compact`; catalog commands → `session.command`; skills → a normal `session.prompt` carrying `skills: [{ id }]`; others → a normal `session.prompt`.
- Command and skill lists come from `command.list` / `skill.list` and filter out entries that share a name with built-in `compact` or regular commands; `availableCommands` = server commands + `compact` + skills.
- A regular slash command returns `end_turn` immediately after submission (without waiting for server-side command execution to finish); `/compact` waits for compaction turn events.
:::

:::card Catalog loading and hot updates
- Caches Catalog by `cwd`; initially reads model / default model / agent / command / skill / provider in parallel, and first polls `plugin.list` until ready (25ms interval, at most 5s).
- Listens for `model.updated`, `agent.updated`, `command.updated`, `skill.updated`, and `provider.updated` events to refresh the corresponding catalog; generation + Semaphore merges concurrent reloads.
:::

:::detail Catalog, config option parsing, and command ordering
- **Catalog** (`packages/cli/src/acp/catalog.ts`): `SubscriptionRef<Catalog>` is cached by `FSUtil.resolve(cwd)`; initial loading first polls `client.plugin.list({ location: { directory: cwd } })` until `data.length > 0` (`25ms` interval, `5s` cap, ignored on timeout), and `ACPCatalogNotReadyError` failures are retried likewise; then it reads `model.list`, `model.default`, `agent.list`, `command.list`, `skill.list`, and `provider.list` in parallel. Models keep only `model.enabled`, and the default model comes from `model.default` (or the first one if not in the list); modes/agents filter out `mode === "subagent"` or `hidden`; commands filter out built-in commands (`compact`); skills filter out entries sharing names with built-ins or regular commands.
- **configOptions construction** (`config-option.ts`): Fixed order `model` → `effort` (only if the current model has variants) → `mode`; `model`'s current value is `${providerID}/${modelID}`, options are sorted by providerID string order then by name with `localeCompare`; `effort` options are the model's variants ∪ `"default"`, with display names split on `[_-]` and capitalized; `mode` name/description come from the agent.
- **Selection parsing**: `session/set_config_option` accepts only a string `value`, reporting Invalid params for non-strings; `parseModelSelection` first tries exact matching against advertised values, then tries treating the part after the last `/` as a variant to match `model/variant`, then splits provider / model id at the first `/`; switching within the same model tries to preserve the original variant; `effort` accepts only `default` or a variant that exists for the current model; `mode` must be an agent ID in the catalog. On switch failure the old selection is restored; echoes are confirmed with the pending/confirmed queues, and config option/command changes emit `config_option_update` / `available_commands_update`.
- **Commands and response ordering**: `available_commands_update` waits after attach for the corresponding JSON-RPC response to be written (`ACPConnection.Responded`) before being sent; the order for `new` / `resume` / `fork` is "response → commands update", and for `load` it is "replay updates → response → commands update".
- **Slash commands** (`prompt.ts`, `turn.ts`): Only the whole concatenated visible text is inspected; after `trim()`, if it starts with `/`, name and args are split on whitespace; priority is `compact` → catalog command → skill → normal prompt; a normal `session.command({ name, text: args, files, delivery: "steer" })` returns `end_turn` immediately after submission, while `/compact` waits for the corresponding execution event; command execution errors use the command's own error text, with data carrying `service: "command"` and `errorName: "CommandExecutionError"`.
:::

## 5. Bridging a Single Prompt Turn

:::card Submission order
- Synthetic text in the prompt (`annotations.audience === ["assistant"]`) is submitted first through `session.synthetic` (`delivery: "steer"`, `resume: false`).
- Then based on the starting point it calls `session.compact`, `session.command`, or `session.prompt` (`delivery: "steer"`); text annotated for the user is filtered out by `visible` and not fed back to the model.
- Files support `data:` URLs, readable `file://` resources (unreadable ones degrade to a text link), `zed://...?path=` converted to a file URL, and URI text links; embedded text/binary resources are formatted as `[path:line]\n<text>` or data URL attachments respectively.
:::

:::card Streaming update types
- Standard `sessionUpdate`: `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `available_commands_update`, `config_option_update`, `session_info_update`, `usage_update`, `compaction_update`, `compaction_summary_chunk` (replay also has `user_message_chunk`).
- Extension `_meta`: `opencode/retry`, `opencode/goal`, `opencode/compaction`, `opencode/child-session`.
- Terminal stopReason: success `end_turn`, cancellation `cancelled`, length `max_tokens`, content filtering `refusal`; failures map by error type to `AuthRequired` / Internal error.
:::

:::card Usage and termination
- `usage_update` is sent before successful settlement: `used` is the total tokens of the most recent step, `size` is the current model's `limit.context`, and `cost` is the sum of the current session's cost and all recursive subagent costs (USD, subagents queried paginated by `parentID`).
- Each turn's accumulated step tokens go into the prompt response: `inputTokens` / `outputTokens` / `totalTokens`, plus `thoughtTokens`, `cachedReadTokens`, `cachedWriteTokens` as applicable.
:::

:::card Background child sessions and background shells
- When the turn ends but background work is still pending, after the prompt response is written a background consumer is started to continue forwarding updates and asks produced by child sessions / background shells.
- The next prompt interrupts the old background consumer and inherits the child session/shell state; background shells settle through `shellID` and the synthetic inbox's `delivered`/`cancelled` events.
- Child-session updates are sent as the `opencode/session/child_update` extension notification depending on client capability, or else only child sessions created directly by the current turn are projected into the root session.
:::

:::detail Event folding, background consumption, child sessions, and compaction mapping
- **Prompt content conversion** (`packages/cli/src/acp/content.ts`, `prompt.ts`):
  - `data:` URLs become file attachments; `file://` resources first check readability with `fs.access`, becoming a file attachment if readable or degrading to a text markdown link `[name](uri)` if unreadable; `zed://...?path=...` is converted to a file URL; other URIs become referenced text links;
  - Embedded text resources become `[path:line]\n<text>` when they have a file URL, otherwise `[uri]\n<text>`; embedded binary resources become data URL attachments (mime can be inferred from the filename, defaulting to `application/octet-stream`); an `image` block with neither `data` nor `uri` returns Invalid params directly;
  - Text with `annotations.audience === ["user"]` is filtered out by `visible`.
- **Event folding** (the pure function `fold(state, event, ctx)` in `translate.ts`, consumed by `turn.ts`):
  - Standard updates: `user_message_chunk` (replay only), `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `available_commands_update`, `config_option_update`, `session_info_update`, `usage_update`, `compaction_update`, `compaction_summary_chunk`;
  - Extensions: `session.retry.scheduled` → `session_info_update._meta["opencode/retry"] = { attempt, nextRetryAt, error }` (`session.step.started` clears it to `null`); Goal `changed` → `_meta["opencode/goal"]`; when the client does not support the standard compaction capability, uses `session_info_update._meta["opencode/compaction"] = { status, messageId, reason, error? }`; child-session tool_calls and listings carry `_meta["opencode/child-session"]`;
  - Termination decisions: `session.execution.succeeded` → `end_turn` (unless overridden by finish/error); `session.execution.interrupted` / `error.type === "aborted"` → `cancelled`; `finish === "length"` → `max_tokens`; `finish === "content-filter"` or `error.type === "provider.content-filter"` → `refusal`;
  - `usage_update`: `used = TokenUsage.total(state.usage.last)` (most recent step, not cumulative), `size = current model limit.context`, `cost = session.cost + all recursive subagent session costs` (paginated by `parentID`, concurrency 4); tokens in the prompt response come from this turn's accumulated step tokens, with `thoughtTokens` when reasoning > 0 and `cachedReadTokens` / `cachedWriteTokens` when cache read/write > 0;
  - Failure mapping: `provider.auth` → `AuthRequired` (-32000); other non-aborted/content-filter errors → Internal error (-32603, data may carry `service`, `errorName`, `status`, `retryAfterMs`); aborted / content-filter are not turned into errors and only affect stopReason.
- **Background child sessions and shells** (`turn.ts`):
  - `TurnState.openChildren` / `shells` determine whether there is still work that will wake the session after the turn ends (`pending()`); if true, `handoff` starts a background consumer after the prompt response is written (waiting for `ACPConnection.Responded`) to keep forwarding child/shell events and asks; the next prompt interrupts the old background fiber and inherits the `children/openChildren/shells` state;
  - Background shells: in `session.tool.success`, when metadata `status === "running"` and `shellID` is a string, the shell is added to `shells`; when `session.inbox.enqueued`'s synthetic metadata has both `shellID` and `jobID`, the inboxID is recorded and settled by `session.inbox.delivered` / `cancelled`.
- **Child-session projection** (`child.ts`; note this is child-session update projection, not a subprocess):
  - Based on `session.created`, tracks only descendants of the current root session, recording `id`, `parentID`, `depth`, `title`, `turnID`; states are `created` / `running` / `completed` / `failed` / `interrupted`;
  - When `_meta["opencode/child-session-updates"]` is supported, sends `{ rootSessionId, childSessionId, parentSessionId, depth, title, type: "status" | "update", status?, error?, update? }` via `opencode/session/child_update`, injects `_meta["opencode/child-session"]` into all child session updates, prefixes toolCallId with `${child.id}:`, and prefixes title with `${child.title}: `;
  - When the capability is unsupported, only updates from "child sessions created directly by the current turn" (`child.turnID === ctx.start.id`) are projected into the root session's `session/update`, while deeper/background child-session updates are dropped; child-session permission/form requests are still routed to the current turn's ask queue with the child-session meta and prefixes.
- **Compaction mapping** (`compaction.ts`):
  - When the standard capability is supported (`client.session.compaction != null`; child sessions also require childUpdates): `session.compaction.started` → `compaction_update` with status `in_progress` and compactionId `event.data.inputID ?? SessionMessage.ID.fromEvent(event.id)`; `session.compaction.delta` → `compaction_summary_chunk`; `ended` → `completed` (summary is a text array or null); `failed` → `failed` or `cancelled` (`aborted` / `compaction.interrupted` are treated as cancelled);
  - When unsupported, it falls back to `session_info_update._meta["opencode/compaction"]` and sends no deltas; automatic compaction without a started event goes straight to failed, while standard mode issues a started/marker; when the turn is abandoned, in-progress compaction is sent as failed (`Compaction cancelled`).
:::

## 6. Tool Calls, Diff, Permissions, and Elicitation

:::card Tool call mapping
- Name normalization: `bash` → `shell`, `task` → `subagent`, `apply_patch` → `patch`; kind maps to execute/fetch/edit/search/read/think/other.
- Locations: shell uses workdir/cwd; read/edit/write uses path or compatible filePath; patch parses hunk paths and movePath; external_directory uses filepath; grep/glob/context/context7 uses path.
- States are event-driven: `tool.input.started` → `tool_call` (pending, rawInput `{}`); `tool.called` / `tool.progress` → `tool_call_update` (in_progress); `success` → completed (with text/images and metadata); `failed` → failed (appends error text, rawOutput includes error).
- Tool call IDs: the root session uses the original ID, while child sessions add the `${child.id}:` prefix (same rule for toolCallId in permission requests).
:::

:::card Diff preview and completion
- On permission requests, combines `metadata.files`' `FileDiff.Info` with the old on-disk file and patch to compute `oldText/newText`, producing `{ type: "diff", path, oldText, newText }` placed into toolCall.content.
- On completion, completes the diff for completed `tool_call_update`: newly added file `oldText=null`, deleted file `newText=""`; skips `execute` (scripts may modify the same file multiple times); any failure silently keeps the original update.
:::

:::card Permission requests
- `permission.asked` → `session/request_permission`, where `sessionId` is always the root ACP session; options are fixed as `once` / `always` / `reject` (`always` is omitted if `event.data.save` is empty).
- Client `cancelled`, unknown optionId, or exceptions are all written back as `reject`; `permission.replied` events settle unfinished client requests to avoid duplicate write-back.
- Permission and form requests share a per-turn `askQueue` that executes serially; on cancellation, asks that have not yet been sent are withdrawn first.
:::

:::card Elicitation forms
- `elicitation/create` (`mode: "form"`) is sent only when the client supports `elicitation.form` and the form's `metadata.kind` is `question` or `websearch.provider`.
- Suspected credential fields, `external` fields, conditional fields `when`, hidden required fields without defaults, and configs that cannot be expressed with ElicitationSchema all cause the form to be cancelled rather than partially shown.
- When unsupported, the server-side form is cancelled; the `question` type carries a fixed prompt telling the model to make assumptions on its own or ask in text when there is no answer.
:::

:::detail Tool mapping, Diff, permission, and form details
- **Tool mapping** (`packages/cli/src/acp/tool.ts`):
  - Name normalization (lowercase + V1 aliases): `bash` → `shell`, `task` → `subagent`, `apply_patch` → `patch`;
  - `kind` mapping: shell → execute; webfetch → fetch; edit / patch / write → edit; grep / glob / context / context7_* → search; read → read; subagent → think; others → other;
  - `locations`: shell uses workdir / cwd / current cwd; read/edit/write uses `path` or `filePath` (V1 compatible); patch parses the paths and movePath of patch hunks; external_directory uses filepath; grep/glob/context/context7 uses path;
  - Completion content: text → `{ type: "content", content: { type: "text", ... } }`; `data:image/...;base64,...` → image content; read tool text goes through `readDisplayText`, with images preserved; `rawOutput` includes `metadata` (if any); failures append error text with `error` in rawOutput.
- **Diff** (`permission.ts`, `tool.ts`): During the permission request phase, regular file tools read `FileDiff.Info` from `event.data.metadata.files` and compute `oldText/newText` from the current on-disk old file + patch; the patch tool derives them from the hunks in `input.patchText`; the completion phase's `withCompletedDiffs` applies only to completed `tool_call_update` with a DiffSource, skips `execute`, uses `oldText=null` for new files and `newText=""` for deleted files, prefers reconstructing old text from the `metadata.files` patch, falls back to a special-case rebuild from patch tool hunks plus range comparison on failure, and swallows any failure to keep the original update.
- **Permission flow** (`permission.ts`, `turn.ts`):
  - Trigger: `permission.asked` belonging to the root session or a currently open child session; constructs `session/request_permission` with `sessionId` always the root ACP session, and `toolCall` from existing tool state or permission metadata (child sessions attach `_meta["opencode/child-session"]` and prefixes);
  - `locations`: when the tool has no locations and the action is `read` / `edit` / `external_directory`, inferred from `event.data.resources` (strip `/*` suffix, filter wildcards);
  - `options` are fixed as `[{ optionId: "once", kind: "allow_once", name: "Allow once" }, { optionId: "always", kind: "allow_always", name: "Always allow" }, { optionId: "reject", kind: "reject_once", name: "Reject" }]`, filtering out `allow_always` if `event.data.save` is empty/missing;
  - Client `outcome.selected` with optionId `once`/`always` maps to the corresponding decision, while everything else (`cancelled`, unknown optionId, request exceptions) is written back as `reject`; calls `client.permission.reply({ sessionID: real server sessionID, requestID: event.data.id, decision })`, ignoring `PermissionNotFoundError`; `permission.replied` events produce `AskSettled`, and if the client request is not yet complete it is finished via the `settled` Deferred without writing back again, and the queue continues with subsequent requests.
- **Elicitation** (`elicitation.ts`, `turn.ts`):
  - Precondition `clientCapabilities.elicitation.form != null`; handled `metadata.kind` values are limited to `"question"` and `"websearch.provider"`;
  - Conditions for not sending and directly cancelling the server-side form: client lacks support, it is not one of those two flows, fields may collect credentials (key/title/description/option label matches `password|passphrase|secret|token|api[_ -]?key|credential|private[_ -]?key`, case-insensitive; pure selection without custom input may be exempted), contains an `external` field, conditional field `when`, hidden required field with no default, or options/defaults/custom input cannot be expressed with ElicitationSchema;
  - Cancellation calls `session.form.cancel({ sessionID, formID, message? })`; the `question` type carries the fixed message `The question couldn't be shown to the user in this client. Continue without an answer: make reasonable assumptions and state them, or ask the user in your reply if you can't proceed.`; if cancellation fails, it then tries `session.interrupt`;
  - Request body `{ mode: "form", sessionId: root ACP session, toolCallId?: metadata.tool.id (child sessions prefixed), message: form.title (child sessions get title prefix), requestedSchema }`; field mapping: string/multiselect use `oneOf` / `items.anyOf`, and when `custom` is present it additionally generates `${key}_custom`; required strings have `minLength >= 1`, required multiselects have `minItems >= 1`; number/integer preserve min/max/default; boolean preserves default; hidden fields are excluded from the schema and filled with their default on answer;
  - Answer `action !== "accept"` or content that cannot be decoded → cancel form; non-empty custom input overrides single-select / appends to multiselect; `session.form.reply` failure logs a warning and cancels the form, ignoring `FormAlreadySettledError` / `FormNotFoundError`; pending requests on turn cancellation are turned into form cancellation by SDK abort, and queued forms are directly settled as cancelled.
:::

## 7. Directories, MCP, Background Tasks, and Compaction

:::card Additional Directories authorization
- The metadata key is `opencode.acp.additionalDirectories`; directories must be absolute paths and cannot contain `*` or `?`, and are deduplicated with directories equal to cwd excluded; invalid directories report Invalid params before any session creation/load.
- Each directory produces `{ action: "external_directory", resource: join(dir, "*"), effect: "allow" }`, including both the original path and resolved path spellings.
- `new` writes directly into session permissions and metadata; `load` / `resume` / `fork` replace the old ACP authorization with this request's (removing old ACP-owned rules while keeping other rules, with the rules placed at the front of the array); `session/list` reads the list from metadata.
:::

:::card MCP injection
- Only accepts stdio (no type or local) and HTTP; a single `type: "acp"` or `sse` in the list rejects the whole request with Invalid params (`field: "mcpServers"`), before session creation/load.
- After conversion, servers are registered to the session's directory via `client.experimental.mcp.add`; declared servers and registered configs are tracked per session, with identical configs deduplicated, changed configs re-registered, and failures rolled back.
- `location.shutdown` clears the registration records for that directory, and `restoreMcp` re-registers before the next prompt.
:::

:::detail Directory authorization, MCP conversion, and restoration
- **Directory authorization** (`packages/cli/src/acp/directories.ts`):
  - `parse`: `cwd` must be an absolute path; `additionalDirectories` must be absolute paths without wildcards `*` / `?`; deduplicates, resolves Windows paths, and excludes directories equal to cwd; invalid directories report Invalid params before any session creation/load;
  - Rules: for each directory generates `{ action: "external_directory", resource: join(dir, "*"), effect: "allow" }`, including both the original path and `FSUtil.resolve(dir)` spellings to cover symlink/normalization differences;
  - `new` puts them into session `permissions` and `metadata`; `load` / `resume` / `fork` remove old ACP-owned rules, keep other user/session rules and other metadata, and place the new rules at the front of the array (a comment explains this lets other session rules keep priority for the same path); `session/list` returns the list from metadata.
- **MCP** (`sessions.ts`, `service.ts`):
  - Supported types: stdio `{ name, command, args, env }` and HTTP `{ type: "http", name, url, headers }`; rejects `type: "acp"` and `type: "sse"`;
  - Conversion to OpenCode config: local → `Mcp.LocalConfig({ type: "local", command: [command, ...args], environment: Object.fromEntries(env) })`; remote → `Mcp.RemoteConfig({ type: "remote", url, headers: Object.fromEntries(headers), oauth: false })`;
  - Registration: `client.experimental.mcp.add({ server: name, location: { directory: attached.cwd }, config })`; per-session `mcpBySession` keeps declared servers and registered `registered` configs, skipping on deep equality and re-adding on change (concurrent registration, rolling back `registered` on failure);
  - The `location.shutdown` event clears `registered` for the corresponding directory, and `restoreMcp` re-registers before the next prompt; note that MCP servers are attached to the OpenCode location of the session, not to an MCP client inside the ACP process.
:::

## 8. Concurrency, Cancellation, Errors, and the Rust Implementation

:::card Concurrency model
- Each ACP session allows only one `session/prompt` at a time (a second prompt returns `Session already has an active ACP prompt: <sessionId>`); different sessions can run concurrently.
- Each turn has its own event subscription queue and a serial `askQueue`; `session/close` / `session/delete` interrupt and wait for the active turn to settle before responding.
:::

:::card Cancellation and cleanup
- `session/cancel` interrupts the corresponding turn fiber (no-op when idle); `$/cancel_request` has the same effect on an in-progress `session/prompt` request, returning `cancelled` instead of a JSON-RPC error.
- `windDown` makes pending asks take the fallback path (permission reject / form cancel), calls `session.interrupt`, and waits at most **5 seconds** (`CancelDrainTimeout`) for the event consumption fiber to finish; on timeout it interrupts the event fiber and uses `ACPTranslate.abandon` to mark unfinished tools as failed and in-progress compaction as cancelled.
:::

:::card Error mapping and redaction
- ACP error mapping: session not found, directory mismatch, invalid config/model/effort/mode/directory, InvalidRequest, unknown auth method → `-32602 Invalid params`; `AuthRequired` → `-32000`; `ServiceFailure` / `ServerUnavailable` → `-32603 Internal error` (data may carry `service`, `errorName`, `status`, `retryAfterMs`).
- Unknown defects are redacted by `ACPError.fromUnknown`, keeping only `errorName` without leaking the original message/stack/credentials; an event stream disconnect or service stop makes the in-progress prompt fail with `ServerUnavailable`.
:::

:::card Rust implementation and P-WIRE
- `packages/cli-rs/crates/acp` provides the Rust implementation of `opencode-native acp`, with a one-to-one method surface to the TS version, and `bun run parity:acp` compares the JSON-RPC traffic of the two.
- Known deviations: model ordering (TS sorts by name with `localeCompare` within a provider, while Rust preserves server order), strict JSON parsing (lone surrogates / huge numbers / nesting > 128 levels return -32700), Goal stream fault tolerance (TS aborts the entire stream on a decode error, while Rust drops only that event).
:::

:::detail Concurrency, cancellation, errors, and dual-implementation details
- **Turn concurrency** (`turn.ts`): `FiberMap<string, PromptResponse, ACPError.Failure>` is keyed by ACP `sessionId`; a repeated `session/prompt` for the same session returns `ServiceFailureError("Session already has an active ACP prompt: <sessionId>")`; prompt registration completes synchronously (`FiberMap.hasUnsafe` then `setUnsafe`), the run fiber starts uninterruptibly, and only the inside of `execute` and the end of `settle` can be interrupted.
- **Cancellation**:
  - The `session/cancel` notification calls `FiberMap.remove(sessionId)` to interrupt the turn fiber, no-op when idle; even if still in prompt setup or not yet received by the server, it returns `cancelled` and does not submit;
  - `$/cancel_request` aborts through `ctx.signal`, with the same effect as `session/cancel`, and the prompt returns `cancelled` rather than a JSON-RPC error;
  - `windDown` marks the `cancelled` Deferred (pending asks take the fallback: permission reject / form cancel, queued asks are no longer sent) and calls `client.session.interrupt({ sessionID })`; if the turn has not started, returns directly; waits at most `CancelDrainTimeout = 5 seconds` (`turn.ts:48-50`, overridable via Context) for the event consumption fiber; on timeout it interrupts the event fiber and uses `ACPTranslate.abandon` to mark unfinished tools failed (`"Cancelled"`) and in-progress compaction cancelled; cancelling `session/request_permission` / `elicitation/create` are hooked to the cancellationSignal by the SDK through `connection.ts`;
  - `session/close` / `session/delete` respond only after interrupting and waiting for the active turn to settle (tests verify that the prompt returns cancelled first, and close/delete returns afterwards).
- **Error classification** (`error.ts`, `client.ts`):
  - `SessionNotFound` / `SessionDirectoryMismatch` / invalid config/model/effort/mode/directory / `InvalidRequest` / `UnknownAuthMethod` → `-32602`;
  - `AuthRequired` → `-32000` (fixed in tests; source `provider.auth`);
  - `ServiceFailure` / `ServerUnavailable` / `CatalogNotReady` → `-32603` (`CatalogNotReady` is classified as ServiceFailure with `errorName: "CatalogNotReady"`; others carry `service`, `errorName`, `status`, `retryAfterMs`, etc.);
  - When a `ClientError`'s cause is an HTTP TransportError or a DecodeError with a cause → `ServerUnavailable`; `SessionNotFoundError`, `InvalidRequestError`, `InvalidCursorError`, `CommandNotFoundError`, `CommandExecutionError` are mapped separately; other unknown errors `Effect.die` are redacted at the boundary to `Internal service failure` without leaking message/stack/credentials; unknown defects keep only `errorName` via `ACPError.fromUnknown`; when the event stream disconnects or the service stops, an in-progress prompt reports `ServerUnavailable` (-32603, `data.errorName = "ServerUnavailable"`), and subsequent requests report the same error.
- **Disconnect cleanup**: The standalone service child process's stdin is a lease pipe; when ACP exits/is killed, the OS closes the pipe so the service ends by itself (even if the Effect finalizer did not run); the handler's `process.exit` does not wait for the scope; session-level `detach` closes the session scope and cleans up MCP state, `release` removes only when the attached identity matches, and `location.shutdown` clears registered MCP; the ACP process maintains `sessions`, `mcpBySession`, `unprompted`, catalog cache, and `turns`, with no cross-connection persistent registry.
- **Rust counterpart** (`packages/cli-rs/crates/acp`, `packages/cli-rs/crates/cli/src/commands/acp.rs`): One-to-one structure (service / turn / sessions / connection / translate / catalog / permission / elicitation / compaction / config_option / replay / agent); `connection.rs` has `MAX_MESSAGE_BYTES = 32 * 1024 * 1024`, `DRAIN_ON_EOF = 500ms`, a line buffer pool (`SPARE_LINES = 8`, `SPARE_LINE_BYTES = 64 * 1024`), and `CANCEL_DRAIN_TIMEOUT = 5s`; `parity:acp` (`packages/cli-rs/parity/acp/run.ts`) runs `packages/cli/test/acp/*.subprocess.test.ts` and compares the normalized JSON-RPC transcript; the deviation docs are in `packages/cli-rs/parity/deviations/C11-acp-*.md` (model-order, strict-json, goal-stream).
- **Extension methods and behavior**:
  - `_session/steering` supports only normal prompts: first checks that `session.active()` includes the session, otherwise returns `{ outcome: "promptRequired", reason: "noRunningTurn" }`; when injecting, uses `delivery: "steer", resume: false` and does not handle slash command/compact routing or command/skills fields;
  - `session/close` may delete the server-side session: only when created by ACP `session/new`, never prompted, and the server-side message count is 0; if another client has used it, keeps it and only logs a warning; sessions obtained via `load` / `resume` are not deleted this way;
  - 32 MiB is the limit per single inbound message (by line); exceeding it makes the process exit with code 1 and print a fixed-format error; `--login` does not set `OPENCODE_CLIENT` and does not start the service.
:::

## 9. Source Index

:::detail Source locations
- Corresponding source: `packages/cli/src/commands/handlers/acp.ts`, `packages/cli/src/services/standalone.ts`, `packages/cli/src/acp/{agent,service,connection,capabilities,catalog,config-option,sessions,turn,translate,prompt,content,tool,permission,compaction,elicitation,child,directories,replay,client,error}.ts`
- Counterpart implementation and tests: `packages/cli-rs/crates/acp/*`, `packages/cli-rs/crates/cli/src/commands/acp.rs`, `packages/cli/test/acp/*`, `packages/cli-rs/parity/acp/*`, `packages/cli-rs/parity/deviations/C11-acp-*.md`
- Dependencies and protocol: `@agentclientprotocol/sdk` 1.6.0 (`packages/cli/package.json`), method registrations in `packages/cli/src/acp/agent.ts`
- Source location: `sample/opencode/` (against tag v2.6.7, commit `adc7011828`)
:::
