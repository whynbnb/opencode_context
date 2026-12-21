---
level: advanced
minutes: 11
summary: Ordinary PTY, persistent PTY and the opencode-pty daemon, WebSocket protocol and one-time tickets, controller/observer and the 120-second handoff, and why the Shell tool is not a PTY.
tags: [PTY, terminal, WebSocket, daemon, Shell]
questions:
  - Who manages ordinary PTY and persistent PTY respectively, and what happens after a restart or crash?
  - How do the PTY HTTP/WebSocket interface, replay buffer, framing, and one-time tickets work?
  - How does the persistent PTY daemon start, authenticate, and hand off, and what are controller/observer and the 2 MiB replay semantics?
  - Why is the Shell tool not a PTY? What is the difference between a "persistent shell job" and a "persistent terminal"?
source: OpenCode v2.6.7 (adc7011828)
---
# PTY, Persistent Terminals, and the Process Daemon

:::detail Scope and source
> Corresponding source: `packages/core/src/pty.ts`, `packages/core/src/pty/{pty.ts,protocol.ts,ticket.ts,pty.bun.ts,pty.node.ts,pty.workerd.ts}`, `packages/core/src/persistent-pty/{index.ts,daemon.ts,pty-binding.ts,binary.*.ts}`, `packages/core/src/shell.ts`, `packages/core/src/tool/plugin/shell.ts`, `packages/server/src/handlers/{pty.ts,pty-socket.ts,persistent-pty.ts,persistent-pty-handoff.ts}`, `packages/protocol/src/groups/{pty.ts,persistent-pty.ts}`, `packages/schema/src/{pty.ts,persistent-pty.ts,pty-ticket.ts}`, `packages/process-daemon/*`, `packages/client/src/solid/pty.ts`, `packages/desktop/crates/{terminal,opencode-kit}/src/*pty*.rs`

PTY in OpenCode 2.x is split into **three execution surfaces that are easy to confuse**: ordinary PTY (Location-level in-memory terminal service), persistent PTY and pipe (machine-level `opencode-pty` Rust daemon), and the Shell tool's non-interactive commands (which go through pipe/child processes and are **not PTY**). This chapter covers these three layers and explains tickets, daemon ownership, restart handoff, and data retention.
:::

## 1. Three Execution Surfaces and Source Map

:::card Three execution surfaces
- **Ordinary PTY**: `Pty.Service` manages in-memory terminals within a Location (`pty_*` IDs), destroyed when the Location/service exits; exposes `/api/pty` and WebSocket.
- **Persistent PTY / pipe**: standalone Rust daemon `opencode-pty`; terminal mode is used by TUI/Desktop, and pipe mode executes non-interactive commands for the Shell tool.
- **Shell tool**: **non-interactive command** created by `Shell.Service`, preferring the daemon's `create_pipe` locally, otherwise a local/remote child process; there is no PTY branch.
:::

:::card Don't confuse the two "persistents"
- **Persistent terminal (persistent PTY)** is an interactive terminal session with a screen, controller, and 2 MiB replay, and is not written to disk.
- **Persistent shell job** (`persistent: true` on the Shell tool) is a background Job marked by `ShellPersistent`; output is written to `<data>/shell/<projectID>/` and retained for 7 days.
- "Takeover after restart" only happens in the explicit **handoff** flow (120-second window); an ordinary restart or daemon crash loses terminals.
:::

:::card Boundary between ordinary PTY and persistent PTY
- Both have roughly a 2 MiB replay buffer, but ordinary PTY truncates JS strings (UTF-16 code unit cursor), while persistent PTY uses the daemon's byte ring buffer (absolute byte offset).
- Both connections use a one-time `ticket` (60-second TTL); persistent PTY must request a new one on every reconnect, so it is not a "reconnectable token".
- Ordinary PTY rejects non-local Environments and unavailable runtimes (workerd); persistent PTY runs on the host where the service lives, so cross-machine use requires connecting to the remote OpenCode service itself.
:::

:::detail Comparison of the three execution surfaces and source map
| Layer | Core service/package | Lifecycle | Is terminal | Is model tool | Persisted |
| --- | --- | --- | --- | --- | --- |
| Ordinary PTY | `core/src/pty.ts` + `pty/*` | Location-level memory; destroyed with Location/service | Yes | No (HTTP/WS API) | Not written to disk |
| Persistent PTY / pipe | `core/src/persistent-pty/*` + `process-daemon` (`opencode-pty`) | Machine-level standalone daemon; explicit handoff can take over across service restarts | PTY yes; pipe no | No | Terminal not written to disk; pipe output written to `<data>/shell/...` |
| Shell tool command | `core/src/shell.ts` + `shell/*` + `tool/plugin/shell.ts` | Local pipe or local/remote child process | **Not PTY** | Yes (`shell` tool) | Output files retained for 7 days |

- Key facts: `tool/plugin/shell.ts` has no PTY branch and no `pty` config item; the `persistent: true` field is managed by `ShellPersistent` and gated by the `subagent_join` flag—it is only a persistent Job marker.
- Client consumption: TUI (`packages/tui/src/context/session-terminals.tsx`, `component/terminal-pane.tsx`) and Desktop (`packages/desktop/crates/terminal/*`, `features/terminal-surface/*`) mainly use persistent PTY; ordinary PTY is mainly used by the HTTP/WS API, SDK, and tests.
- Merge stub: `packages/core/src/persistent-pty.ts` only re-exports `./persistent-pty/index.js`; `packages/schema/src/pty-ticket.ts` defines `PtyTicket.ConnectToken = { ticket, expires_in }`.
:::

## 2. Ordinary PTY: In-Memory Sessions, Buffers, and attach

:::card Lifecycle and IDs
- `Pty.Service` provides `list/get/create/update/remove/write/attach`; IDs are `pty_` + a 26-character ascending ID.
- `create` rejects `host.available === false` and non-local Environments (`UnavailableError`, HTTP 503); default cwd is the Location directory.
- `create` uses `ShellSelect.resolve({ priority: "config" })` by default; appends `-l` after the user's `args` when `ShellSelect.login(command)` is true.
- The default environment merges `process.env` and `input.env`, then forcibly sets `TERM=xterm-256color`, `OPENCODE_TERMINAL=1`; on Windows it additionally forces `LC_ALL/LC_CTYPE/LANG=C.UTF-8`.
:::

:::card 2 MiB output buffer and cursor
- Output is appended to `session.buffer`, trimmed from the head when it exceeds `BUFFER_LIMIT = 2 * 1024 * 1024`; `cursor` is a monotonically increasing character-length cursor.
- Subscribers stay inactive before `activate()`; new output is temporarily buffered in the `pending` array, and `activate` flushes synchronously so replay and live output are neither lost nor reordered.
- `attach(id, { cursor?, onData, onEnd })` returns `{ replay, cursor, write, activate, detach }`.
:::

:::card Post-exit retention and eviction
- After a process exits, the session stays in memory so its status and output can be inspected; `exitOrder` keeps the most recent `EXITED_LIMIT = 25` exited sessions in FIFO order.
- When more than 25 accumulate, the oldest session is removed automatically and `pty.deleted` is published; `remove()` can also explicitly delete a session in any state (killing it first if running).
- All events are ephemeral: `pty.created`, `pty.updated`, `pty.exited`, `pty.deleted`.
:::

:::detail create, attach, exit, and platform adaptation details
- **IDs and Schema** (`packages/schema/src/pty.ts`, `identifier.ts`): `Pty.ID` starts with `pty`; `create()` generates `"pty_" + ascending()` (26 characters: the first 12 from time and counter, the last 14 random base62); `Info` is `{ id, title, command, args, cwd, status: "running" | "exited", pid, exitCode? }`; `CreateInput` is `{ command?, args?, cwd?, title?, env? }`; `UpdateInput` is `{ title?, size?: { rows, cols } }`.
- **create flow** (`packages/core/src/pty.ts`):
  1. `if (!host.available)` → `UnavailableError("PTY sessions are not available in this runtime")`; `if (!environment.local)` → `UnavailableError("PTY sessions are not available for this location")`;
  2. `command = input.command || ShellSelect.resolve({ priority: "config" })`; `args = ShellSelect.login(command) ? [...(input.args ?? []), "-l"] : [...(input.args ?? [])]`; `cwd = input.cwd || location.directory`;
  3. `env = { ...process.env, ...input.env, TERM: "xterm-256color", OPENCODE_TERMINAL: "1" }`, with locale tightened further on win32; ordinary PTY does not inject env-secret or Shell tool variables such as `AGENT`/`OPENCODE_SESSION_ID`;
  4. `(#pty).spawn(command, args, { name: "xterm-256color", cwd, env })`; default title `Terminal ${id.slice(-4)}`; publishes `pty.created`.
- **Buffer and subscription**: `proc.onData` first does `cursor += chunk.length`; active subscribers receive `onData(chunk)` directly (if it throws, the subscription is removed), inactive subscribers get `pending.push(chunk)`, then the chunk is appended to `buffer` and truncated to `BUFFER_LIMIT` (counted by `string.length`, nominally 2 MiB). Semantics of `attach`'s `cursor`: omitted replays the full retained buffer; `-1` means start live from the current end only; a safe integer `>= 0` replays from that position, clamped to the buffer start; invalid values are treated as omitted. `write` only takes effect while running; `attach` on an exited session returns `ExitedError`, but subscribers attached earlier receive `onEnd({ exitCode })`.
- **update / remove**: `update` changes the title when it is non-empty, and `process.resize(cols, rows)` for `size` only while running, emitting `pty.updated` regardless of change; `write` silently no-ops on an exited session; `remove` terminates and removes the session, then emits `pty.deleted` (when the Location closes, the handler also closes the socket with code 1012).
- **Platform adaptation**: Bun uses `bun-pty` (on Windows startup it calls `SetConsoleCtrlHandler(null, 0)` to clear the Ctrl+C ignore inherited from the service); Node uses `@lydell/node-pty`, overridable via `OPENCODE_NODE_PTY_PATH`, and adds `useConptyDll: true` for Windows SEA; workerd's `spawn()` throws, and the normal path is first blocked by `host.available` into `UnavailableError`; the HTTP layer maps `UnavailableError` to 503 `ServiceUnavailableError({ service: "pty" })`.
:::

## 3. Ordinary PTY HTTP and WebSocket

:::card Endpoints and groups
- Group `server.pty` (OpenAPI tag `pty`) provides Location-level routes: `GET/POST /api/pty`, `GET/PUT/DELETE /api/pty/:ptyID`, `POST /api/pty/:ptyID/connect-token`, `GET /api/pty/:ptyID/connect` (WebSocket).
- Ticket requests must include the custom header `x-opencode-ticket: 1` and pass Origin checking; tickets are one-time `crypto.randomUUID()` values with a default TTL of 60 seconds, capacity 10,000, bound to `ptyID + directory + workspaceID`.
- Connecting requires authentication or a valid ticket by default; missing ticket and unauthenticated returns 401, invalid ticket returns 403, and a nonexistent session before upgrade returns 404.
:::

:::card WebSocket handshake and wire protocol
- Outbound frames are raw terminal output chunks; control frames are a `0x00` byte + UTF-8 JSON (`metaFrame(cursor)` reports the absolute cursor); replay is chunked by `REPLAY_CHUNK = 64 * 1024` characters.
- Inbound text is written to the PTY as-is; binary frames are decoded with a strict UTF-8 `TextDecoder`, and invalid bytes are dropped.
- Close codes: `1000` normal end, `4404` session not found or already exited, `1012` Location closed; ordinary PTY has **no** keepalive.
:::

:::card Tickets and cross-site protection
- Ticket validation requires `target`, `directory`, and `workspaceID` to all match and consumes the ticket atomically once via `Cache.invalidateWhen`; `PtyTicket.Service` serves both ordinary PTY (`pty:<id>`) and MCP clients (`mcp:<name>`).
- The connect upgrade re-checks `isAllowedRequestOrigin`; the custom header forces a browser CORS preflight, preventing cross-site pages from putting the password directly in a URL or minting a ticket directly.
- A connection without a ticket but with normal authentication can establish the upgrade (`authorizedRequest`), suitable for non-browser clients.
:::

:::detail Endpoints, handshake flow, frame format, and close semantics
| Method | Path | Endpoint id | Description |
| --- | --- | --- | --- |
| GET | `/api/pty` | `pty.list` | Includes exited sessions still within retention |
| POST | `/api/pty` | `pty.create` | `Pty.CreateInput` → `Pty.Info`; 503 when unavailable |
| GET | `/api/pty/:ptyID` | `pty.get` | 404 `PtyNotFoundError` if nonexistent |
| PUT | `/api/pty/:ptyID` | `pty.update` | Change title/size |
| DELETE | `/api/pty/:ptyID` | `pty.remove` | Terminate and remove, 204 |
| POST | `/api/pty/:ptyID/connect-token` | `pty.connectToken` | Requires `x-opencode-ticket: 1`; 403/404 |
| GET (WS) | `/api/pty/:ptyID/connect` | `pty.connect` | query: `ticket?`, `cursor?`, `location[directory]`, etc. |

- **Protocol constants** (`protocol/src/groups/pty.ts`): `PTY_CONNECT_TICKET_QUERY = "ticket"`, `PTY_CONNECT_TOKEN_HEADER = "x-opencode-ticket"`, `PTY_CONNECT_TOKEN_HEADER_VALUE = "1"`, `PTY_CONNECT_PATH = "/api/pty/:ptyID/connect"`; `PtyTicket` (`core/src/pty/ticket.ts`) defaults to `DEFAULT_TTL = 60s`, `CAPACITY = 10_000`, with `expires_in = Math.max(1, Math.round(seconds(ttl)))`.
- **WebSocket handshake pseudocode** (`server/src/handlers/pty.ts`):
  ```text
  GET /api/pty/:ptyID/connect?ticket=…&cursor=…
    1. Origin 校验失败 → 403
    2. ticket 存在时 consume({ ticket, ptyID, directory, workspaceID })；失败 403
       else 若 ServerAuth.required 且未认证 → 401
    3. pty.get(ptyID) 不存在 → 404（升级前）
    4. cursor 仅在 Number.isSafeInteger(n) && n >= -1 时有效，否则 undefined
    5. upgrade 为 WebSocket；outbox 队列；holdLocation（shutdown 时 enqueue CloseEvent(1012, "location shut down")）
    6. pty.attach(ptyID, { cursor, onData: outbox.offerUnsafe, onEnd: () => CloseEvent(1000) })
       NotFoundError / ExitedError → CloseEvent(4404, "session not found" | "session exited")
    7. 写入 chunks(replay)（每片 64 KiB）→ 写入 metaFrame(cursor)（0x00 + {"cursor":N}）→ activate()
    8. runPtySocket 按序 drain；drain 与 read 竞争，结束 ensuring detach；忽略 SocketCloseError
  ```
- **Wire protocol** (`core/src/pty/protocol.ts`): `REPLAY_CHUNK = 64 * 1024`; `metaFrame(cursor)` is a `Uint8Array` of length `bytes.length + 1` with first byte `0x00` followed by `JSON.stringify({ cursor })`; `chunks(data)` slices output into 64 KiB pieces by string length. `decodeInput`: strings are returned as-is; `Uint8Array | ArrayBuffer` is strictly decoded with `new TextDecoder("utf-8", { fatal: true })`, invalid UTF-8 returns `undefined` and is dropped.
- **Connection lifecycle** (`handlers/pty-socket.ts`): a single unbounded queue drains in order, preserving replay, live, and close frame order; `drain` and `read` race via `Effect.raceFirst`, and either finishing runs `Effect.ensuring(detach)`; ordinary PTY does not enable keepalive.
- **Error mapping**: `UnavailableError` → 503 `ServiceUnavailableError({ service: "pty" })`; `NotFoundError` → 404 `PtyNotFoundError { ptyID, message }`; `ExitedError` is 404 on the HTTP attach path and 4404 `"session exited"` after WS upgrade; `ServiceUnavailableError` also covers workerd/non-local Location.
:::

## 4. Persistent PTY: Daemon, Controllers, and Replay

:::card Daemon architecture
- `opencode-pty` is a standalone Rust process (`packages/process-daemon`, npm `@opencode/pty`, with per-platform binaries); terminal emulation is maintained by `libghostty-vt` as the authoritative screen/cursor/title/scrollback, while `portable-pty` manages child processes.
- Each terminal has reader / actor / writer / child-wait threads; after the actor queue, output is appended to the byte ring replay, written to the VT, terminal responses are collected, and then written back to the PTY through a bounded writer queue.
- Constants: `REPLAY_CAPACITY = 2 MiB` bytes, actor/writer queue 128, subscriber queue 1024, output batching 8 KiB / 1 ms, single-frame limit 8 MiB, `PROTOCOL_VERSION = 9`.
:::

:::card Controllers and observers
- Connection role is `controller` (default) or `observer`; if a controller already exists, a new controller must pass `takeover=true`, otherwise it fails with `terminal unavailable` (WS 4404).
- On takeover, the old controller is demoted to observer, `generation` increments, and `controller_changed` is broadcast; when the controller disconnects, `promote_latest` promotes the observer with the most recent control.
- Controllers use blocking backpressure; observer queues have capacity 1024 and drop that observer's updates when full.
:::

:::card Terminal lifecycle and interface
- Persistent PTY IDs are of the form `pty_persistent_<n>` (`n` is a 53-bit secure random integer); terminals are grouped by session (`group_id = sessionID`) and support listing, creating, renaming, resize/control/input, snapshot, read, and deletion.
- `create` validates that cwd is a directory (`InvalidCwdError`), defaults to `cols=80, rows=24`, and when `command` is absent uses `ShellSelect.environment(global.bin)` (the v2.6.3 configured-shell resolution, falling back to the `$SHELL` family on failure).
- Visible terminals attached when receiving `exited` are automatically cleaned up via `removeVisibleExit` and publish `persistent-pty.removed`; exited records that were never attached remain until an explicit DELETE or daemon stop.
- Unlike ordinary PTY: persistent terminals do not append `-l` login arguments, child processes get the exact `CreateInput.env` environment (not inheriting the daemon environment, not appending `TERM`/`COLORTERM`), and the default cwd is `/` (clients usually pass the session directory explicitly).
:::

:::detail Persistent PTY Schema, service methods, and HTTP endpoints
- **Schema** (`packages/schema/src/persistent-pty.ts`): `Info` extends `Pty.Info` with `sessionID`, `userTitle: string | null`, `foregroundProcess: string | null`, `size: { cols, rows }`, `output: { head, tail }` (absolute byte offsets); `CreateInput` is `{ command?, args, cwd?, title, env, size? }`; `UpdateInput` is `{ attachmentID?, size?, title?: string | null }`; `Snapshot` is `{ info, text, checkpoint: Uint8Array, cursor: { x, y } }`; `ReadResult` is `{ ptyID, title, cwd, foregroundProcess, screen: { text, cols, rows, cursor } }`.
- **Service methods** (`core/src/persistent-pty/index.ts`): `list(sessionID?)` goes through `daemon.requestIfRunning({ op: "list", mode: "pty" })` (returns `[]` when no daemon is running); `get/remove/rename/snapshot/read` etc. go through daemon RPC; `read(sessionID, lines?)` uses that session's `current` selected terminal, and `lines` must be within `1..65535` (otherwise `UnavailableError("lines must be an integer between 1 and 65535")`), without changing selection/controller/snapshot; `shutdown()` stops the daemon and clears selections; `attach(id, input)` subscribes and may set `current` when `role === "controller"`; `createPipe/waitPipe/signalPipe/setPipeMetadata/terminatePipe/listPipes` are used by the Shell service for non-PTY pipes.
- **Events**: ephemeral `persistent-pty.added { sessionID, terminal }`, `persistent-pty.removed { sessionID, ptyID }`, `persistent-pty.updated { sessionID, terminal }`; deleting a session (`SessionEvent.Deleted`) removes that session's terminals one by one.
- **HTTP endpoints** (`server.experimental` / OpenAPI tag `persistentPty`, prefix `/api/experimental`, response envelope `{ data: ... }`):
  - `GET /api/experimental/session/:sessionID/terminal/read?lines=` (`persistentPty.read`), `GET/POST /api/experimental/session/:sessionID/terminal` (`list` / `create`);
  - `POST /api/experimental/persistent-pty/shutdown`, `POST /api/experimental/persistent-pty/handoff`;
  - `GET/PUT/DELETE /api/experimental/persistent-pty/:ptyID`, `GET …/:ptyID/snapshot`, `POST …/:ptyID/connect-token`, `GET (WS) …/:ptyID/connect`.
- **Shell resolution on create** (`handlers/persistent-pty.ts`): `session.location ?? requestRef(ctx.request)` is used as the Location; `ShellSelect.resolve({ priority: "config" })` has no `compatible` filter, so `fish`/`nu`'s `deny` does not take effect in interactive terminals (it only applies to the Shell tool with `priority: "compat"`); when config resolution fails it falls back to `ShellSelect.environment(global.bin)` (the platform fallback chain that resolves `$SHELL`), strictly speaking not the raw `$SHELL` directly.
- **Daemon defaults** (`packages/process-daemon/src/service.rs`): `DEFAULT_COLS = 100`, `DEFAULT_ROWS = 30` (core passes 80×24); `MAX_INPUT_BYTES = 1 MiB`, `MAX_ROWS_BYTES = 1 MiB`, `MAX_METADATA_BYTES = 1 MiB`, `MAX_FRAME_BYTES = 8 MiB`; after pipe exit drain `1s`, non-zero exit stop grace `3s`; title is chosen as user title > latest OSC 0/2 title > creation title; `foreground_process` is the deepest TTY-attached foreground process group.
:::

## 5. Persistent PTY WebSocket and Daemon Protocol v9

:::card WebSocket messages
- Text JSON: `attached` (with `attachmentID`, `inputProtocol`, `info`, `role`, `generation`, `replay: { requestedOffset, availableOffset, endOffset, truncated }`), `replay_complete`, `resized` (with base64 `checkpoint`), `controller_changed`, `title_changed`, `foreground_process_changed`, `exited`, `keepalive`.
- Binary frames: live terminal output; during replay, `replay.data` is sent as a single binary frame (bounded by the 2 MiB replay and 8 MiB daemon frame).
- Unlike ordinary PTY: there is no `0x00 + JSON` cursor frame—offsets come from `attached.replay` and `replay_complete`; when there is no output for 20 seconds it sends `{ "type": "keepalive" }` JSON.
:::

:::card Input protocol and roles
- Default `input_protocol=0`: send raw text/binary directly, and the server calls `pty.input` using `attached.info.size`; errors are ignored when another controller already exists.
- `input_protocol=1`: the client sends a 5-byte header + data—byte 0 is `0` (control: take controller + resize) or `1` (input: atomically take controller if needed + resize + write), bytes 1..2 are big-endian uint16 `cols`, bytes 3..4 are big-endian uint16 `rows`, bytes 5.. are terminal input bytes.
- Query: `ticket?`, `cursor` (must be a safe integer `>= 0`, otherwise 400), `role=observer|controller`, `takeover=true`, `input_protocol=1`, `attachment_id?`; close codes `1000` normal, `4404 "terminal unavailable"`.
:::

:::card Daemon protocol v9
- 4-byte big-endian length + JSON payload, single-frame limit 8 MiB; all requests carry a `{ token, request: { op, ... } }` envelope, and errors return `"authentication failed"`, `"terminal already has controller <id>"`, etc.
- Supports generic `ping/own/prepare_handoff/list/get/terminate/shutdown/subscribe/replay/snapshot/read_rows/rename`, PTY `create_pty/write/resize/control/input`, and pipe `create_pipe/wait/signal/set_metadata` operations.
- Output frame format on subscription connections: `[0x00][start u64 BE][end u64 BE][raw output bytes]`; a non-zero first byte is a UTF-8 JSON control frame.
:::

:::detail WebSocket handshake, message structure, and daemon details
- **WS handshake** (`server/src/handlers/persistent-pty.ts`):
  ```text
  GET /api/experimental/persistent-pty/:ptyID/connect
    1. Origin 校验 → 403
    2. ticket 存在时 consume({ ticket, ptyID })；失败 403；否则需正常认证（401）
    3. cursor = Number(query.cursor ?? "0")；非法安全整数或 < 0 → 400
    4. role = query.role === "observer" ? "observer" : "controller"
       framedInput = query.input_protocol === "1"
       attachmentID = query.attachment_id ?? crypto.randomUUID()
       takeover = query.takeover === "true"
    5. upgrade；onOpen 中 pty.attach(...)：
         onEvent output → 二进制帧；resized → JSON + base64 checkpoint；
         其余事件 → JSON 文本帧；onEnd → CloseEvent(1000)
       失败 → CloseEvent(4404, "terminal unavailable")
    6. 发送 attached JSON →（若有 replay.data）发送二进制 replay 帧 → 发送 replay_complete → activate()
    7. runPtySocket：非 framed 直接 pty.input；framed 校验 5 字节头（type 0/1、cols/rows 非 0），
       type 0 → pty.control，type 1 → pty.input；keepalive 20s JSON；关闭 ensuring detach
  ```
- **Controller/observer**: `role=controller` is the default; if a controller already exists and `takeover !== true`, the daemon reports `"terminal already has controller <id>"`, core wraps it in `UnavailableError`, and after WS upgrade sends 4404; `takeover=true` demotes the old controller to observer, increments `generation`, and broadcasts `controller_changed`; when the controller disconnects or its queue fails, `promote_latest` promotes the observer with the largest `last_control`. Observer queue capacity is `1024`; a failed `try_send` drops that observer; controller sends block to provide backpressure.
- **Daemon protocol** (`process-daemon` SPEC/README; `core/src/persistent-pty/daemon.ts`):
  - framing: 4-byte big-endian length + payload, `MAX_FRAME_BYTES = 8 MiB`; request envelope `{ "token": "<registration.token>", "request": { "op": "..." } }`; response `type` includes `pong/owned/handoff/created/process/processes/ok/snapshot/rows/replay/attached/resized/exited/controller_changed/title_changed/foreground_process_changed/error`;
  - output frame: `payload[0] = 0x00`, `[1..9)` start offset (u64 BE), `[9..17)` end offset (u64 BE), `[17..)` raw output; a non-zero first byte is a UTF-8 JSON control frame;
  - request `op`: generic `ping/own/prepare_handoff/list/get/terminate/shutdown/subscribe/replay/snapshot/read_rows/rename`; PTY `create_pty/write/resize/control/input`; pipe `create_pipe/wait/signal/set_metadata`;
  - buffer (`service.rs` `ReplayBuffer`): `head` is the oldest available absolute offset, `tail` is total output bytes; on `read_from(offset)`, `available_offset = max(offset, head)`, `truncated = offset < head`, `end_offset = tail`, and `offset > tail` errors with `requested offset <n> is beyond tail <tail>`;
  - output batching: adjacent output events are batched and flushed when reaching `OUTPUT_BATCH_BYTES = 8 KiB`, `OUTPUT_BATCH_DELAY = 1 ms`, or before the next non-output event; queues `ACTOR_QUEUE_CAPACITY = 128`, `WRITER_QUEUE_CAPACITY = 128`, `SUBSCRIBER_QUEUE_CAPACITY = 1024`;
  - error examples: `"authentication failed"`, `"unsupported request: <op>"`, `"invalid <op> request: ..."`, `"daemon already has a live owner"`, `"invalid handoff ticket"`, `"owner connection has been superseded"`, `"terminal input requires the active controller attachment"`, `"input exceeds 1048576 byte limit"`, `"frame exceeds 8388608 byte limit"`;
  - `snapshot` is produced by the actor: metadata, rows/cols, cursor, plain screen text, libghostty `Format::Vt` synthesized checkpoint (appending `\x1b[{y+1};{x+1}H` to restore the cursor), replay offsets, effective title, user title, foreground process; `read_rows` defaults to current height, rejects `rows = 0`, errors rather than truncating when exceeding `u16::MAX` or when the JSON-escaped result exceeds 1 MiB, preserves empty lines, and does not expose the alternate screen's primary history.
- **Headers and errors**: the `persistentPty.update` protocol declares 501 `PtyFeatureUnsupportedError` for capability negotiation/old server compatibility; the v2.6.7 handler mainly maps `NotFound` 404 and `Unavailable` 503; an invalid cwd on `create` returns 400 `InvalidRequestError { kind: "invalid_cwd", field: "cwd" }`.
:::

## 6. Ownership, Restart Handoff, and Cleanup

:::card Owner lease and losing ownership
- After the daemon starts, it must be claimed by an `own` connection within `ACQUIRE_TIMEOUT = 5s`; only one owner exists at a time, and other ordinary connections can only send requests, not `prepare_handoff` or `shutdown`.
- When the owner disconnects: if it already called `prepare_handoff`, it enters `Waiting(handoff)` to wait for a new owner; otherwise it immediately stops and kills all terminals/pipes.
- Each service start has its own runtime directory `<state>/pty/<uuid>`; cross-service takeover only happens on the same daemon via a handoff ticket—if the daemon itself crashes or its registration disappears, recovery is impossible.
:::

:::card Explicit handoff flow
- `POST /api/experimental/persistent-pty/handoff` triggers `prepare_handoff`, generating a 128-bit random ticket and `expiresAt = now + 120s`; the client saves `{ source: { id, pid, url }, handoff, expiresAt }` in the `service.json.pty-handoff` sidecar (temp file 0600 + rename).
- When the new service starts, it reads `OPENCODE_PTY_HANDOFF` and immediately `delete`s that environment variable; before the ticket expires it re-claims the same daemon with `own + ticket`, reusing terminals and pipes.
- Failure fallback: when the ticket expires, the instanceID mismatches, or claim fails, it logs a warning, `shutdown`s any discovered daemon, and creates a new runtime directory; terminals and commands are lost, but the service starts normally.
:::

:::card Runtime directory and security boundary
- Default runtime root is `${XDG_STATE_HOME:-~/.local/state}/opencode/pty` (the service passes `<global.state>/pty`); each instance subdirectory holds a private `service.json`, `service.lock`, and Unix socket / Windows named pipe.
- Unix sockets default to `/tmp/opencode-pty-<uid>/` (overridable via `OPENCODE_PTY_SOCKET_DIR`, which must be an absolute path without `..`), directory `0700`, socket `0600`; Windows uses `\\.\pipe\opencode-pty-<instance_id>`, exclusive, current-user ACL, rejecting remote clients, and verifying the server process PID.
- On startup it cleans sibling directories under `<root>` older than 10 minutes (`STALE_RUNTIME_AGE`) that contain only a registration and whose lock can be acquired or whose PID no longer exists.
:::

:::detail Handoff, ownership state machine, sidecar, and binary resolution
- **Ownership state machine** (`process-daemon/src/ownership.rs`): `Starting → Owned(None) → Owned(Some(Handoff)) / Waiting(Handoff) → Stopped`; `ACQUIRE_TIMEOUT = 5s`, `HANDOFF_TIMEOUT = 120s`; `prepare_handoff` generates a `format!("{:032x}", rand::random::<u128>())` ticket and `expires_at = unix_ms + 120000`; repeated `prepare` in the same handoff window returns the same ticket and deadline (non-renewing); a valid ticket's `claim` atomically consumes the ticket and increments generation, subsequent requests from the old owner receive `"owner connection has been superseded"`, and its disconnect does not affect the new owner; `Waiting` expiry or owner disconnect (without handoff) → stop and kill terminals/pipes; `Owned(Some)` expiry only cancels the handoff back to `Owned(None)`; any authenticated ordinary connection can `shutdown`.
- **Server-side handoff** (`server/src/handlers/persistent-pty-handoff.ts`): `run` first calls `handoff.begin()` (`ServerHandoff`, `TTL = 120s`), then `prepare?.() ?? CodeModeTool.suspendAll()` to save Code Mode scripts, then `input.pty.handoff()` (wrapped in `PTY_TIMEOUT = 1s` only when there are scripts to save); on failure/interruption `reset` clears the handoff and discards saved scripts; `Effect.cachedInvalidateWithTTL(run, ServerHandoff.TTL)` coalesces concurrent requests, and retries within the TTL share the same result; the `shutdown` endpoint resets first, then calls `pty.shutdown()`.
- **Client sidecar** (`packages/client/src/pty-handoff.ts`, mirrored by desktop `apps/desktop/src/workspace/servers/sidecar/pty_handoff.rs`): `PtyHandoff.prepare(serviceFile, info, timeout)` first reuses a non-expired sidecar whose source matches, otherwise calls `POST /handoff` (with `timeout = max(timeout, 3s)` of `HANDOFF_TIMEOUT`); on failure with no concurrent valid sidecar it calls `POST /shutdown` and returns null; on success it atomically writes `<serviceFile>.pty-handoff` (0600 + rename, `expiresAt = handoff?.expiresAt ?? now + 30_000`); `environment(file, env)` injects `OPENCODE_PTY_HANDOFF = JSON.stringify(handoff)` only when the source matches and it is not expired, otherwise deletes it; `complete(file, info)` cleans up the sidecar when the source changes. At startup the CLI `packages/cli/src/server-process.ts` reads and immediately `delete process.env.OPENCODE_PTY_HANDOFF`, and logs the warning `"Ignoring invalid PTY restart handoff; persistent terminals will start fresh"` if `Schema.decodeUnknownEffect(PersistentPty.Handoff)` parsing fails.
- **New-service takeover** (`daemon.ts`): if `inherited.expiresAt <= Date.now()` it fails with `"PTY restart handoff expired"`; `discover(inherited.directory)` compares `instance_id` (mismatch fails with `"PTY restart daemon changed"`); `claim(found, inherited.ticket)` times out after 5 seconds sending `own + ticket`; on failure it warns `"Discarding PTY restart handoff; persistent terminals will start fresh"`, and if an old daemon is found it runs `oneShot(found, { op: "shutdown" })` then `abandon()`s and generates a new UUID runtime directory.
- **Daemon connection details** (`core/src/persistent-pty/daemon.ts`): launch command `opencode-pty daemon --runtime-dir <root> --name <uuid>` (`detached: true, windowsHide: true, stdio: "ignore", child.unref()`), lazily started only when a terminal or pipe is first needed; discovery reads `service.json` (`Registration { instance_id, pid, protocol, socket, token, features }`), and `protocol !== 9` reports `"opencode-pty protocol mismatch: daemon=..., client=9"`; startup polls every `50ms` up to 5s, and a PID protocol mismatch is immediately marked `incompatible`; a successful `claim` within 5s keeps the owner socket; ordinary requests that hit `"authentication failed"` clear registration and retry once; `connect` errors may retry `connect(true)`, but `response` (request sent, reply lost) is never blindly replayed to avoid duplicate execution; a single RPC's total timeout is 5s; `wait` has no timeout; `shutdown` waits at most 5s for discovery failure.
- **Cleanup and paths**: Unix sockets hash the canonical runtime path to a fixed length to satisfy platform socket path length limits; Unix registration/lock files go in the state directory to avoid macOS's 3-day temp cleanup; on exit it deletes the registration/socket only if it is still its own, then removes the empty runtime directory; startup cleanup removes sibling directories with `STALE_RUNTIME_AGE = 10 minutes` (containing only a registration, lock acquirable, or registered PID no longer exists).
- **Binary resolution and packaging**: Bun's `binary.bun.ts` prefers `OPENCODE_PTY_BIN`, otherwise installs the embedded build `pty-binding` asset to `<global.bin>/opencode-pty` (cached by version+sha256) or finds it on PATH; Node's `binary.node.ts` uses `OPENCODE_PTY_BIN || "opencode-pty"`; workerd has `available = false` and `resolveBinary()` throws `"Persistent PTYs are unavailable in this runtime"`; `packages/cli/script/opencode-pty.ts` selects `@opencode/pty-<suffix>` by platform/arch/libc; `server.info` returns `capabilities: { persistentPty: PersistentPty.available }`, which TUI uses to decide whether to show the terminal entry (old servers missing the field are treated as available).
:::

## 7. Shell Tool and Persistent Shell Jobs (Not PTY)

:::card Shell tool path
- `Shell.Service.create` is a **non-interactive command**: after resolving the shell and args, it calls `PersistentPty.createPipe` (`create_pipe`) when a local daemon exists, otherwise a local child process or remote `spawnToFile`.
- `UnavailableError` falls back to local spawn (warning `"process daemon unavailable; spawning shell command instead"`); `RequestError` (the request may already have been sent) fails immediately and is never retried.
- `tool/plugin/shell.ts` has no PTY branch or `pty` config; the `persistent` field only appears when the `subagent_join` flag is enabled, implies `background = true` and ultimately `timeout = 0`, and persistent shell cannot be started in automation.
:::

:::card Output, retention, and cleanup
- Shell output files live in `<data>/shell/<project.id>/<sh_...>.out`, with directory permissions 0700 (local), retained for 7 days; the local in-memory run pool keeps the most recent `EXITED_LIMIT = 25` exits.
- Daemon pipes have no replay buffer; stdout/stderr are merged into the same output file; a file write failure records `pipe.output_error` but the process keeps running; the daemon never deletes output files.
- Every hour `Shell.cleanup` scans files matching `/^sh_[0-9a-f]{12}.*\.out$/`: skips running commands, cleans files older than 7 days by mtime for the rest, and `terminatePipe`s stale daemon records that have exited and are past-due/output-missing.
:::

:::card Existing boundary between the Shell tool and permissions
- The `shell` tool goes through `ShellPermissions` resolution and permission approval; the PTY terminal API **does not** go through the model tool permission engine and is only protected by service auth/tickets/Origin and RemoteAccess policy.
- Only `ShellSelect.resolve({ priority: "compat" })` filters out `fish` and `nu` with `META.deny: true`; ordinary/persistent interactive terminals use `priority: "config"` and are not filtered by `deny`.
- `NON_INTERACTIVE_ENV` is only injected into the Shell tool's non-interactive commands; interactive PTY keeps its own terminal environment.
:::

:::detail Shell service, pipe process, and `persistent` marker details
- **Shell service constants** (`packages/core/src/shell.ts`): `EXITED_LIMIT = 25`, `RETENTION = Duration.days(7)`, `DIRECTORY = "shell"`, `STOP_GRACE = Duration.seconds(3)`, `SPAN_COMMAND_LIMIT = 200`; `NON_INTERACTIVE_ENV` sets `TERM=dumb`, `NO_COLOR=1`, `COLORTERM=""`, `PAGER/GIT_PAGER/GH_PAGER=cat`, `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=false`, `GIT_SEQUENCE_EDITOR=false`, `DEBIAN_FRONTEND=noninteractive`, `CARGO_TERM_PROGRESS_WHEN=never`, `PIP_NO_INPUT=1`, `PIP_PROGRESS_BAR=off`, `OPENCODE_TERMINAL=1`.
- **`Shell.create` flow**: `target = input.environment ?? workingDirectory.environment`; locally `baseEnv = SessionEnvironment.get(sessionID) ?? process.env`; `shell = target.shell ?? input.shell ?? ShellSelect.resolve({ priority: "config" })`; triggers the `shell.create.before` hook (the Shell tool injects `AGENT=1`, `OPENCODE=1`, `AI_AGENT ||= opencode`, `OPENCODE_SESSION_ID`, etc. here); `args`: cmd `["/c", command]`, PowerShell `["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command]`, zsh `["+o", "nomatch", "-c", command]`, others `["-c", command]`; local output file creation makes the directory and `chmod 0700` (non-win32).
- **Daemon pipe**: `create_pipe { program, args, cwd, env, group_id, output_path, metadata }`; the child gets the exact `env` with no terminal (Unix stdin `/dev/null`, Windows `NUL`), a separate Unix process group, Windows `CREATE_NO_WINDOW` + kill-on-close Job; `output_path` must be absolute and reject symlinks/reparse points; the reader writes each byte to the file before handing it to the actor; `replay/subscribe` returns empty replay with correct offsets; on exit it waits for state and output to finish, descendant processes can delay pipe closure at most `DRAIN_AFTER_EXIT = 1s`, after which the pipe is closed so remaining writers get SIGPIPE/EPIPE; non-zero exit on Unix sends process group SIGTERM → 3s → SIGKILL, on Windows terminates the job immediately; finished records remain until `terminate`; `wait` has no timeout and returns `"terminated"` when terminated; `set_metadata` has a 1 MiB limit.
- **Shell tool timing and recovery** (`tool/plugin/shell.ts`): foreground default `DEFAULT_TIMEOUT_MS = 2 * 60 * 1000`, max `MAX_TIMEOUT_MS = 10 * 60 * 1000`; Code Mode default `CODEMODE_TIMEOUT_MS = 10 * 60 * 1000`, max `CODEMODE_MAX_TIMEOUT_MS = 2 * 60 * 60 * 1000`; `INTERRUPT_WAIT = "500 millis"`; timeout in background/Code Mode stops the command, while timeout on ordinary foreground moves it to the background; `toolCall` metadata is used by `Shell.byToolCall` to recover after restart; `reconnect` re-attaches using the persisted `shellID` (returns a running handle immediately if it is marked persistent and the job does not exist); on interruption, if `shell.handoffPrepared(info.id)` is true it returns directly so the next service can take over.
- **`opencode run` exit cleanup** (v2.6.4): `background()` in `packages/cli/src/run/noninteractive.ts` excludes `kind === "shell" && persistent === true` when waiting for jobs from the current prompt; before leaving run (executed on both success and failure), `stopPersistentShells()` calls `client.experimental.job.cancel({ id, quiet: true })` on shell persistent jobs started after this run's `since` (producing no completion notification and removing the outbox notification row).
- **Restart recovery**: daemon command metadata `Stored` records `id/command/shell/location/metadata/toolCall/timeoutDeadline/stopReason/retain`; on first use `daemon.at(location)` lists all pipes via `pty.listPipes()`, filters for `adopt` by `Stored` in metadata and the output directory (for running ones it re-attaches to wait, for exited ones it orders by completed and evicts); `persistent shell` is only stopped when a dead worker is cleaned up.
- **Relationship to corrections for v2.6.3/v2.6.4 docs**: the "reconnectable token" in `server/02` should be understood as a one-time 60s ticket requested anew on each reconnect; "persistent PTY lets commands be taken over after a service restart" in `tools/02` actually refers to the explicit handoff; `<data>/shell/<projectID>/` in `security/02` stores only Shell command output, not persistent terminal replay.
:::

## 8. Security, Privacy, and Clients

:::card Access control
- All PTY/persistent PTY HTTP endpoints go through the normal `authorizationLayer` (Basic password `opencode`, paired cookie, RemoteAccess `pair` policy); WebSocket upgrades are exempt from the middleware credential check only when carrying a valid `ticket`, which the handler consumes atomically.
- Ticket issuance requires `x-opencode-ticket: 1` and the Origin allowlist; ordinary PTY binds `ptyID + directory + workspaceID`, persistent PTY binds only `ptyID`; both have a 60-second TTL.
- The terminal API does not go through the Shell tool permission engine: any client holding service credentials or a valid ticket can create terminals and spawn arbitrary commands; model permission approval through the `shell` tool is a separate path.
:::

:::card Data persistence and retention
- Ordinary PTY exists only in service memory (session table, output buffers, exit queue) and disappears when the Location/service is destroyed.
- Persistent PTY replay (2 MiB bytes) and screen exist only in daemon memory; nothing is written to `<data>/shell/`; daemon runtime state lives in `<state>/pty/<uuid>/`, `/tmp/opencode-pty-<uid>/`, or a Windows named pipe, with the handoff sidecar next to the service registration file.
- Shell tool output files live in `<data>/shell/<projectID>/<sh_...>.out` and are retained for 7 days; `opencode uninstall` first stops background services and persistent terminals but keeps data/config/state.
:::

:::card Client consumption
- TUI: `SessionTerminalsProvider` listens to `persistent-pty.*` events, reads `server.info().capabilities.persistentPty`, creates terminals per session, and persists the selected terminal; `TerminalPane` first fetches `/snapshot` to inject the checkpoint and size, then connects the WebSocket with `cursor = snapshot.info.output.tail`, `takeover: true`, and `input_protocol=1`.
- Desktop: `opencode-kit`'s `PersistentPtyInfo`/`terminal_*` client requests a ticket and builds the WS URL (`role=observer` or `takeover=true`, always `input_protocol=1`); the `crates/terminal` Ghostty-VT emulator treats the server grid as authoritative, accepts `attached`/`resized` sizes, and answers terminal queries itself; `terminal-surface` handles `persistent-pty.added/removed/updated` events.
- Terminal output/replay/snapshot **do not** go through `EnvSecret.redactor` redaction (only `shell` tool output is redacted when the `env_secrets` flag is enabled); secrets in terminals rely on service access control and the user's own actions.
:::

:::detail Security, privacy, clients, and known-boundary details
- **Auth and upgrade exemption**: `server/src/middleware/authorization.ts` and `server/src/process.ts` skip the middleware credential check and let the handler consume the ticket for `GET` requests to the `PTY_CONNECT_PATH`, `PERSISTENT_PTY_CONNECT_PATH`, or `MCP_CLIENT_PATH` routes carrying a `ticket` (or pairing connect); WS connections without a ticket still require `authorizedRequest` (401); `RemoteAccess`'s `experimental.server.pair: deny` also covers the PTY API/WS (non-loopback or paired-session requests return 403). Failure errors: 403 (Origin/ticket), 401 (no ticket and unauthenticated), 404 (ordinary PTY nonexistent before upgrade), 400 (persistent PTY invalid cursor), 4404, 1000, 1012 after upgrade.
- **Ticket scope differences**: ordinary PTY tickets have `target: "pty:<ptyID>"` and bind `directory` and `workspaceID`, and `consume` requires all three to match; persistent PTY tickets bind only `ptyID` (not directory/workspace); both share `PtyTicket` (`DEFAULT_TTL = 60s`, `CAPACITY = 10_000`, `crypto.randomUUID()`, atomic consumption via `Cache.invalidateWhen`).
- **Daemon local boundary**: Unix socket directory `0700`, socket `0600`, private permissions on runtime dir/registration file, owner/symlink checks; on Windows each instance uses a randomly named pipe (exclusive, current-user ACL, rejecting remote clients, verifying the server PID with `GetNamedPipeServerProcessId` before the client sends the token); every connection's envelope token is verified; owner must claim within 5 seconds; without handoff, losing the owner immediately kills all processes; handoff tickets are 128-bit random, one-time, 120 seconds; the sidecar file is 0600 and validates `source(id,pid,url)`, and the service immediately deletes `OPENCODE_PTY_HANDOFF` from the environment on startup.
- **Environment and data conclusions**: ordinary PTY inherits `process.env` and allows `input.env` overrides (except the forced `TERM`/`OPENCODE_TERMINAL` and win32 locale), and does not actively inject env-secret; persistent PTY children get the exact `CreateInput.env` environment (TUI new terminals pass `env: {}`); ordinary PTY's `pending` subscription array has no memory cap, so callers must `activate` promptly; terminals are not written to disk, persistent PTY replay/screen live in daemon memory, Shell output files are retained for 7 days, `Shell.cleanup` runs hourly and cleans by mtime (concurrency 8), and running commands are not deleted.
- **Client details**: TUI `component/terminal-pane.tsx` fetches `/snapshot` before connecting to write an `EmbeddedTerminalRenderable` checkpoint; on message `attached` it checks `inputProtocol === 1`, on `resized` it redraws with `ESC c` + checkpoint, and after `replay_complete` flushes pending input; clicks/size changes send type 0 control frames, keyboard input sends type 1 input frames, and redraws are throttled with `renderer.intermediateRender()` every 16ms. Desktop `crates/terminal/src/persistent_pty.rs` (native thread worker) and `persistent_pty_web.rs` (wasm task) share the `Worker::step` state machine, with a 10s connection timeout, desktop scrollback of 10,000 lines / wasm 2,000 lines, and no automatic reconnect per attachment; `apply_pty_event` in `features/terminal-surface/src/side_ops.rs` handles `persistent-pty.added/removed/updated` (the event stream is ephemeral; clients subscribe by `pty.*`/`persistent-pty.*`).
- **Known boundaries/uncertainties**: unavailable in workerd and non-local Environments; no recovery when the daemon crashes or its registration is lost (live replacement is not supported); exited persistent terminals that were never attached remain until an explicit DELETE or daemon stop; `PtyFeatureUnsupportedError` 501 only appears in protocol declaration/old-server compatibility semantics—v2.6.7 handlers mainly return 503; terminal replay/screen has no env-secret redaction, unlike shell tool output redaction; opencode's Shell tool falls back to local spawn when the daemon is unavailable, while `RequestError` is never retried.
:::

## 9. Source Index

:::detail Source locations
- Ordinary PTY: `packages/core/src/pty.ts`, `packages/core/src/pty/{protocol.ts,ticket.ts,pty.ts,pty.bun.ts,pty.node.ts,pty.workerd.ts}`, `packages/schema/src/{pty.ts,pty-ticket.ts}`, `packages/protocol/src/groups/pty.ts`, `packages/server/src/handlers/{pty.ts,pty-socket.ts}`
- Persistent PTY / daemon: `packages/core/src/persistent-pty.ts`, `packages/core/src/persistent-pty/{index.ts,daemon.ts,pty-binding.ts,binary.bun.ts,binary.node.ts,binary.workerd.ts}`, `packages/schema/src/persistent-pty.ts`, `packages/protocol/src/groups/persistent-pty.ts`, `packages/server/src/handlers/{persistent-pty.ts,persistent-pty-handoff.ts}`, `packages/process-daemon/src/{service.rs,ownership.rs,protocol/*}`, `packages/process-daemon/npm/*`, `packages/cli/script/opencode-pty.ts`
- Shell and clients: `packages/core/src/shell.ts`, `packages/core/src/tool/plugin/shell.ts`, `packages/cli/src/run/noninteractive.ts`, `packages/client/src/{pty-handoff.ts,solid/pty.ts}`, `packages/tui/src/{context/session-terminals.tsx,component/terminal-pane.tsx}`, `packages/desktop/crates/{terminal,opencode-kit}/src/*pty*.rs`, `packages/desktop/features/terminal-surface/src/*`, `packages/desktop/apps/desktop/src/workspace/servers/sidecar/pty_handoff.rs`
- Source location: `sample/opencode/` (against tag v2.6.7, commit `adc7011828`)
:::
