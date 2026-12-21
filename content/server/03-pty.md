---
level: 进阶
minutes: 11
summary: 普通 PTY、持久 PTY 与 opencode-pty 守护进程、WebSocket 协议与一次性票据、controller/observer 与 120 秒 handoff，以及 Shell 工具为什么不是 PTY。
tags: [PTY, 终端, WebSocket, 守护进程, Shell]
questions:
  - 普通 PTY 和持久 PTY 分别由谁管理，重启或崩溃后会发生什么？
  - PTY 的 HTTP/WebSocket 接口、回放缓冲、分帧与一次性票据如何工作？
  - 持久 PTY 守护进程如何启动、鉴权、交接，以及 controller/observer 与 2 MiB 回放语义？
  - Shell 工具为什么不是 PTY？“持久 shell 作业”和“持久终端”有什么区别？
source: OpenCode v2.6.7 (adc7011828)
---
# PTY、持久终端与进程守护进程

:::detail 范围与源码依据
> 对应源码：`packages/core/src/pty.ts`、`packages/core/src/pty/{pty.ts,protocol.ts,ticket.ts,pty.bun.ts,pty.node.ts,pty.workerd.ts}`、`packages/core/src/persistent-pty/{index.ts,daemon.ts,pty-binding.ts,binary.*.ts}`、`packages/core/src/shell.ts`、`packages/core/src/tool/plugin/shell.ts`、`packages/server/src/handlers/{pty.ts,pty-socket.ts,persistent-pty.ts,persistent-pty-handoff.ts}`、`packages/protocol/src/groups/{pty.ts,persistent-pty.ts}`、`packages/schema/src/{pty.ts,persistent-pty.ts,pty-ticket.ts}`、`packages/process-daemon/*`、`packages/client/src/solid/pty.ts`、`packages/desktop/crates/{terminal,opencode-kit}/src/*pty*.rs`

PTY 在 OpenCode 2.x 里分成**三层容易混淆的执行面**：普通 PTY（Location 级内存终端服务）、持久 PTY 与 pipe（机器级 `opencode-pty` Rust 守护进程）以及 Shell 工具的非交互命令（走 pipe/子进程，**不是 PTY**）。本章按这三层展开，并说明票据、守护进程所有权、重启 handoff 与数据保留。
:::

## 1. 三层执行面与源码地图

:::card 三个执行面
- **普通 PTY**：`Pty.Service` 管理 Location 内内存终端（`pty_*` ID），随 Location/服务退出销毁；暴露 `/api/pty` 与 WebSocket。
- **持久 PTY / pipe**：独立 Rust 守护进程 `opencode-pty`；终端模式由 TUI/Desktop 使用，pipe 模式给 Shell 工具执行非交互命令。
- **Shell 工具**：`Shell.Service` 创建的**非交互命令**，本地优先走守护进程 `create_pipe`，否则本地/远程子进程；没有 PTY 分支。
:::

:::card 别混淆两个“持久”
- **持久终端（persistent PTY）**是交互式终端会话，有屏幕、控制器与 2 MiB 回放，不落盘。
- **持久 Shell 作业**（Shell 工具的 `persistent: true`）是 `ShellPersistent` 标记的后台 Job，输出写 `<data>/shell/<projectID>/`，保留 7 天。
- “重启后接管”只发生在显式 **handoff** 流程中（120 秒窗口）；普通重启或守护进程崩溃会丢失终端。
:::

:::card 普通 PTY 与持久 PTY 的边界
- 两者都有约 2 MiB 回放缓冲，但普通 PTY 是 JS 字符串截断（UTF-16 码元游标），持久 PTY 是守护进程的字节环形缓冲（绝对字节 offset）。
- 两者连接都使用一次性 `ticket`（60 秒 TTL）；持久 PTY 每次重连都必须重新申请，不是“可重连 token”。
- 普通 PTY 拒绝非本地 Environment 与不可用运行时（workerd）；持久 PTY 运行在服务所在主机，跨机器需连接远端 OpenCode 服务本身。
:::

:::detail 三层执行面对照与源码地图
| 层 | 核心服务/包 | 生命周期 | 是否终端 | 是否模型工具 | 落盘 |
| --- | --- | --- | --- | --- | --- |
| 普通 PTY | `core/src/pty.ts` + `pty/*` | Location 级内存；随 Location/服务销毁 | 是 | 否（HTTP/WS API） | 不写盘 |
| 持久 PTY / pipe | `core/src/persistent-pty/*` + `process-daemon`（`opencode-pty`） | 机器级独立守护进程；显式 handoff 可跨服务重启接管 | PTY 是；pipe 否 | 否 | 终端不写盘；pipe 输出写 `<data>/shell/...` |
| Shell 工具命令 | `core/src/shell.ts` + `shell/*` + `tool/plugin/shell.ts` | 本地 pipe 或本地/远程子进程 | **不是 PTY** | 是（`shell` 工具） | 输出文件保留 7 天 |

- 关键事实：`tool/plugin/shell.ts` 没有 PTY 分支，也没有 `pty` 配置项；`persistent: true` 字段由 `ShellPersistent` 管理并受 `subagent_join` flag 控制，只是持久 Job 标记。
- 客户端消费：TUI（`packages/tui/src/context/session-terminals.tsx`、`component/terminal-pane.tsx`）与 Desktop（`packages/desktop/crates/terminal/*`、`features/terminal-surface/*`）主要使用持久 PTY；普通 PTY 主要由 HTTP/WS API、SDK 与测试使用。
- 合并存根：`packages/core/src/persistent-pty.ts` 仅 re-export `./persistent-pty/index.js`；`packages/schema/src/pty-ticket.ts` 定义 `PtyTicket.ConnectToken = { ticket, expires_in }`。
:::

## 2. 普通 PTY：内存会话、缓冲与 attach

:::card 生命周期与 ID
- `Pty.Service` 提供 `list/get/create/update/remove/write/attach`；ID 为 `pty_` + 26 字符升序 ID。
- `create` 拒绝 `host.available === false` 与非本地 Environment（`UnavailableError`，HTTP 503）；默认 cwd 为 Location 目录。
- `create` 默认使用 `ShellSelect.resolve({ priority: "config" })`；按 `ShellSelect.login(command)` 在用户 `args` 之后追加 `-l`。
- 默认环境合并 `process.env` 与 `input.env`，最后强制 `TERM=xterm-256color`、`OPENCODE_TERMINAL=1`；Windows 再强制 `LC_ALL/LC_CTYPE/LANG=C.UTF-8`。
:::

:::card 2 MiB 输出缓冲与游标
- 输出追加到 `session.buffer`，超过 `BUFFER_LIMIT = 2 * 1024 * 1024` 时从头部裁剪；`cursor` 是单调递增的字符长度游标。
- 订阅者在 `activate()` 前处于未激活状态，新输出暂存在 `pending` 数组；`activate` 时同步 flush，保证 replay 与 live 不丢不乱序。
- `attach(id, { cursor?, onData, onEnd })` 返回 `{ replay, cursor, write, activate, detach }`。
:::

:::card 退出保留与驱逐
- 进程退出后会话保留在内存中以便查看状态与输出；`exitOrder` 以 FIFO 保留最近 `EXITED_LIMIT = 25` 个已退出会话。
- 超过 25 个时自动移除最老会话并发布 `pty.deleted`；`remove()` 也可显式删除任意状态会话（运行中会先 kill）。
- 事件均为 ephemeral：`pty.created`、`pty.updated`、`pty.exited`、`pty.deleted`。
:::

:::detail create、attach、退出与平台适配细节
- **ID 与 Schema**（`packages/schema/src/pty.ts`、`identifier.ts`）：`Pty.ID` 以 `pty` 开头，`create()` 生成 `"pty_" + ascending()`（26 字符，前 12 位来自时间与计数器，后 14 位随机 base62）；`Info` 为 `{ id, title, command, args, cwd, status: "running" | "exited", pid, exitCode? }`；`CreateInput` 为 `{ command?, args?, cwd?, title?, env? }`；`UpdateInput` 为 `{ title?, size?: { rows, cols } }`。
- **create 流程**（`packages/core/src/pty.ts`）：
  1. `if (!host.available)` → `UnavailableError("PTY sessions are not available in this runtime")`；`if (!environment.local)` → `UnavailableError("PTY sessions are not available for this location")`；
  2. `command = input.command || ShellSelect.resolve({ priority: "config" })`；`args = ShellSelect.login(command) ? [...(input.args ?? []), "-l"] : [...(input.args ?? [])]`；`cwd = input.cwd || location.directory`；
  3. `env = { ...process.env, ...input.env, TERM: "xterm-256color", OPENCODE_TERMINAL: "1" }`，win32 再强化 locale；普通 PTY 不注入 env-secret 或 Shell 工具的 `AGENT`/`OPENCODE_SESSION_ID` 等变量；
  4. `(#pty).spawn(command, args, { name: "xterm-256color", cwd, env })`；默认标题 `Terminal ${id.slice(-4)}`；发布 `pty.created`。
- **缓冲与订阅**：`proc.onData` 先 `cursor += chunk.length`，活跃订阅者直接 `onData(chunk)`（抛异常则删除订阅），未激活订阅者 `pending.push(chunk)`，然后追加 `buffer` 并截断到 `BUFFER_LIMIT`（按 `string.length` 计数，名义 2 MiB）。`attach` 的 `cursor` 语义：缺省回放完整保留缓冲；`-1` 表示只从当前末尾开始 live；安全整数 `>= 0` 从该位置回放并钳到缓冲起点；非法值按缺省处理。`write` 仅在 running 时生效；`attach` 对已退出会话返回 `ExitedError`，但之前已 attach 的订阅者会收到 `onEnd({ exitCode })`。
- **update / remove**：`update` 在 title 非空时改标题、`size` 仅在 running 时 `process.resize(cols, rows)`，无论是否变化都发 `pty.updated`；`write` 对已退出会话静默 no-op；`remove` 终止并移除后发 `pty.deleted`（Location close 时 handler 还会以关闭码 1012 关闭 socket）。
- **平台适配**：Bun 用 `bun-pty`（Windows 启动时调 `SetConsoleCtrlHandler(null, 0)` 清除服务继承的 Ctrl+C 忽略）；Node 用 `@lydell/node-pty`，可用 `OPENCODE_NODE_PTY_PATH` 覆盖路径，Windows SEA 加 `useConptyDll: true`；workerd 的 `spawn()` 抛错，且正常路径先被 `host.available` 拦成 `UnavailableError`；HTTP 层将 `UnavailableError` 映射为 503 `ServiceUnavailableError({ service: "pty" })`。
:::

## 3. 普通 PTY 的 HTTP 与 WebSocket

:::card 端点与分组
- 分组 `server.pty`（OpenAPI tag `pty`）为 Location 级路由：`GET/POST /api/pty`、`GET/PUT/DELETE /api/pty/:ptyID`、`POST /api/pty/:ptyID/connect-token`、`GET /api/pty/:ptyID/connect`（WebSocket）。
- 票据申请必须带自定义 Header `x-opencode-ticket: 1` 并通过 Origin 校验；票据为一次性 `crypto.randomUUID()`，默认 TTL 60 秒，容量 10,000，绑定 `ptyID + directory + workspaceID`。
- 连接默认需要认证或有效票据；缺少票据且未认证返回 401，票据无效 403，升级前会话不存在 404。
:::

:::card WebSocket 握手与线协议
- 出站帧是原始终端输出块；控制帧是 `0x00` 字节 + UTF-8 JSON（`metaFrame(cursor)` 告知绝对游标）；回放按 `REPLAY_CHUNK = 64 * 1024` 字符分片。
- 入站文本原样写入 PTY；二进制帧用严格 UTF-8 `TextDecoder` 解码，非法字节丢弃。
- 关闭码：`1000` 正常结束、`4404` 会话不存在或已退出、`1012` Location 关闭；普通 PTY **没有** keepalive。
:::

:::card 票据与跨站防护
- 票据校验 `target`、`directory`、`workspaceID` 全相等并用 `Cache.invalidateWhen` 原子消费一次；`PtyTicket.Service` 同时服务普通 PTY（`pty:<id>`）与 MCP 客户端（`mcp:<name>`）。
- connect 升级再次检查 `isAllowedRequestOrigin`；自定义 Header 强制浏览器 CORS 预检，阻止跨站页面直接把密码放进 URL 或直接 mint 票据。
- 无票据但带正常认证的连接可建立升级（`authorizedRequest`），适用于非浏览器客户端。
:::

:::detail 端点、握手流程、帧格式与关闭语义
| Method | Path | Endpoint id | 说明 |
| --- | --- | --- | --- |
| GET | `/api/pty` | `pty.list` | 含已退出但仍在保留期的会话 |
| POST | `/api/pty` | `pty.create` | `Pty.CreateInput` → `Pty.Info`；不可用返回 503 |
| GET | `/api/pty/:ptyID` | `pty.get` | 不存在 404 `PtyNotFoundError` |
| PUT | `/api/pty/:ptyID` | `pty.update` | 改标题/尺寸 |
| DELETE | `/api/pty/:ptyID` | `pty.remove` | 终止并移除，204 |
| POST | `/api/pty/:ptyID/connect-token` | `pty.connectToken` | 需 `x-opencode-ticket: 1`；403/404 |
| GET (WS) | `/api/pty/:ptyID/connect` | `pty.connect` | query：`ticket?`、`cursor?`、`location[directory]` 等 |

- **协议常量**（`protocol/src/groups/pty.ts`）：`PTY_CONNECT_TICKET_QUERY = "ticket"`、`PTY_CONNECT_TOKEN_HEADER = "x-opencode-ticket"`、`PTY_CONNECT_TOKEN_HEADER_VALUE = "1"`、`PTY_CONNECT_PATH = "/api/pty/:ptyID/connect"`；`PtyTicket`（`core/src/pty/ticket.ts`）默认 `DEFAULT_TTL = 60s`、`CAPACITY = 10_000`，`expires_in = Math.max(1, Math.round(seconds(ttl)))`。
- **WebSocket 握手伪代码**（`server/src/handlers/pty.ts`）：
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
- **线协议**（`core/src/pty/protocol.ts`）：`REPLAY_CHUNK = 64 * 1024`；`metaFrame(cursor)` 为长度 `bytes.length + 1` 的 `Uint8Array`，首字节 `0x00` 后接 `JSON.stringify({ cursor })`；`chunks(data)` 按字符串长度每次切 64 KiB 输出。`decodeInput`：string 原样返回，`Uint8Array | ArrayBuffer` 用 `new TextDecoder("utf-8", { fatal: true })` 严格解码，非法 UTF-8 返回 `undefined` 丢弃。
- **连接生命周期**（`handlers/pty-socket.ts`）：单个无界队列按序 drain，保持 replay、live、close 帧顺序；`drain` 与 `read` 通过 `Effect.raceFirst` 竞争，任一结束 `Effect.ensuring(detach)`；普通 PTY 不启用 keepalive。
- **错误映射**：`UnavailableError` → 503 `ServiceUnavailableError({ service: "pty" })`；`NotFoundError` → 404 `PtyNotFoundError { ptyID, message }`；`ExitedError` 在 HTTP attach 路径为 404，在 WS 升级后为 4404 `"session exited"`；`ServiceUnavailableError` 还覆盖 workerd/非本地 Location。
:::

## 4. 持久 PTY：守护进程、控制器与回放

:::card 守护进程架构
- `opencode-pty` 是独立 Rust 进程（`packages/process-daemon`，npm `@opencode/pty`，按平台分发二进制）；终端仿真由 `libghostty-vt` 维护权威屏幕/cursor/标题/scrollback，`portable-pty` 管理子进程。
- 每个终端有 reader / actor / writer / child-wait 线程；输出在 actor 队列后追加字节环形回放、写入 VT、收集终端应答，再经有界 writer 队列写回 PTY。
- 常量：`REPLAY_CAPACITY = 2 MiB` 字节、actor/writer 队列 128、订阅者队列 1024、输出合批 8 KiB / 1 ms、单帧上限 8 MiB、`PROTOCOL_VERSION = 9`。
:::

:::card 控制器与观察者
- 连接角色 `controller`（默认）或 `observer`；已有 controller 时新 controller 必须带 `takeover=true`，否则失败为 `terminal unavailable`（WS 4404）。
- 接管时旧 controller 降为 observer、`generation` 递增并广播 `controller_changed`；controller 断开后 `promote_latest` 选最近控制过的 observer 提升。
- controller 使用阻塞式背压；observer 队列容量 1024，满时丢弃该 observer 的更新。
:::

:::card 终端生命周期与接口
- 持久 PTY ID 形如 `pty_persistent_<n>`（`n` 为 53 位安全随机整数）；终端按会话分组（`group_id = sessionID`），可列出、创建、重命名、resize/control/input、snapshot、read、删除。
- `create` 校验 cwd 必须是目录（`InvalidCwdError`），默认 `cols=80, rows=24`，`command` 缺省用 `ShellSelect.environment(global.bin)`（v2.6.3 的配置 shell 解析，失败回退 `$SHELL` 体系）。
- 可见终端在 attach 状态收到 `exited` 后自动 `removeVisibleExit` 清理并发布 `persistent-pty.removed`；未 attach 过的已退出记录留到显式 DELETE 或守护进程停止。
- 与普通 PTY 不同：持久终端不追加 `-l` 登录参数，子进程得到 `CreateInput.env` 的精确环境（不继承守护进程环境，不追加 `TERM`/`COLORTERM`），且默认 cwd 为 `/`（客户端通常显式传会话目录）。
:::

:::detail 持久 PTY Schema、服务方法与 HTTP 端点
- **Schema**（`packages/schema/src/persistent-pty.ts`）：`Info` 在 `Pty.Info` 基础上增加 `sessionID`、`userTitle: string | null`、`foregroundProcess: string | null`、`size: { cols, rows }`、`output: { head, tail }`（绝对字节 offset）；`CreateInput` 为 `{ command?, args, cwd?, title, env, size? }`；`UpdateInput` 为 `{ attachmentID?, size?, title?: string | null }`；`Snapshot` 为 `{ info, text, checkpoint: Uint8Array, cursor: { x, y } }`；`ReadResult` 为 `{ ptyID, title, cwd, foregroundProcess, screen: { text, cols, rows, cursor } }`。
- **服务方法**（`core/src/persistent-pty/index.ts`）：`list(sessionID?)` 通过 `daemon.requestIfRunning({ op: "list", mode: "pty" })`（无守护进程返回 `[]`）；`get/remove/rename/snapshot/read` 等经守护进程 RPC；`read(sessionID, lines?)` 使用该会话 `current` 选中终端，`lines` 必须在 `1..65535`（否则 `UnavailableError("lines must be an integer between 1 and 65535")`），不改变选择/控制器/snapshot；`shutdown()` 停守护进程并清空选择；`attach(id, input)` 订阅并可能在 `role === "controller"` 时设置 `current`；`createPipe/waitPipe/signalPipe/setPipeMetadata/terminatePipe/listPipes` 供 Shell 服务使用非 PTY pipe。
- **事件**：ephemeral `persistent-pty.added { sessionID, terminal }`、`persistent-pty.removed { sessionID, ptyID }`、`persistent-pty.updated { sessionID, terminal }`；会话删除（`SessionEvent.Deleted`）会逐个移除该会话终端。
- **HTTP 端点**（`server.experimental` / OpenAPI tag `persistentPty`，前缀 `/api/experimental`，响应包 `{ data: ... }`）：
  - `GET /api/experimental/session/:sessionID/terminal/read?lines=`（`persistentPty.read`）、`GET/POST /api/experimental/session/:sessionID/terminal`（`list` / `create`）；
  - `POST /api/experimental/persistent-pty/shutdown`、`POST /api/experimental/persistent-pty/handoff`；
  - `GET/PUT/DELETE /api/experimental/persistent-pty/:ptyID`、`GET …/:ptyID/snapshot`、`POST …/:ptyID/connect-token`、`GET (WS) …/:ptyID/connect`。
- **创建时 shell 解析**（`handlers/persistent-pty.ts`）：`session.location ?? requestRef(ctx.request)` 作为 Location；`ShellSelect.resolve({ priority: "config" })` 不带 `compatible` 过滤，因此 `fish`/`nu` 的 `deny` 在交互终端中不生效（只在 `priority: "compat"` 的 Shell 工具生效）；配置解析失败回退 `ShellSelect.environment(global.bin)`（解析 `$SHELL` 的平台回退链），严格说不是直接使用原始 `$SHELL`。
- **守护进程默认值**（`packages/process-daemon/src/service.rs`）：`DEFAULT_COLS = 100`、`DEFAULT_ROWS = 30`（core 传入 80×24）；`MAX_INPUT_BYTES = 1 MiB`、`MAX_ROWS_BYTES = 1 MiB`、`MAX_METADATA_BYTES = 1 MiB`、`MAX_FRAME_BYTES = 8 MiB`；pipe 退出后 drain `1s`、非零退出停止宽限 `3s`；标题取 user title > 最新 OSC 0/2 title > 创建标题；`foreground_process` 为最深层 TTY-attached 前台进程组。
:::

## 5. 持久 PTY 的 WebSocket 与守护进程协议 v9

:::card WebSocket 消息
- 文本 JSON：`attached`（含 `attachmentID`、`inputProtocol`、`info`、`role`、`generation`、`replay: { requestedOffset, availableOffset, endOffset, truncated }`）、`replay_complete`、`resized`（含 base64 `checkpoint`）、`controller_changed`、`title_changed`、`foreground_process_changed`、`exited`、`keepalive`。
- 二进制帧：live 终端输出；重放阶段 `replay.data` 以单个二进制帧发送（最多受 2 MiB 回放和 8 MiB daemon frame 约束）。
- 与普通 PTY 不同：没有 `0x00 + JSON` 游标帧，游标通过 `attached.replay` 与 `replay_complete` 给出；每 20 秒无输出时发送 `{ "type": "keepalive" }` JSON。
:::

:::card 输入协议与角色
- 缺省 `input_protocol=0`：直接发送原始文本/二进制，服务端按 `attached.info.size` 调用 `pty.input`；已有其他 controller 时错误被忽略。
- `input_protocol=1`：客户端发 5 字节头 + 数据——byte 0 为 `0`（control：抢控制器 + resize）或 `1`（input：必要时原子抢控制器 + resize + 写入），byte 1..2 `cols` 大端 uint16、byte 3..4 `rows` 大端 uint16、byte 5.. 终端输入字节。
- query：`ticket?`、`cursor`（必须为安全整数 `>= 0`，否则 400）、`role=observer|controller`、`takeover=true`、`input_protocol=1`、`attachment_id?`；关闭码 `1000` 正常、`4404 "terminal unavailable"`。
:::

:::card 守护进程协议 v9
- 4 字节大端长度 + JSON payload，单帧上限 8 MiB；所有请求带 `{ token, request: { op, ... } }` 信封，错误返回 `"authentication failed"`、`"terminal already has controller <id>"` 等。
- 支持通用 `ping/own/prepare_handoff/list/get/terminate/shutdown/subscribe/replay/snapshot/read_rows/rename`、PTY `create_pty/write/resize/control/input` 与 pipe `create_pipe/wait/signal/set_metadata` 操作。
- 订阅连接上的输出帧格式：`[0x00][start u64 BE][end u64 BE][raw output bytes]`；非 0 首字节为 UTF-8 JSON 控制帧。
:::

:::detail WebSocket 握手、消息结构与守护进程细节
- **WS 握手**（`server/src/handlers/persistent-pty.ts`）：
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
- **控制器/观察者**：`role=controller` 默认；若已有 controller 且 `takeover !== true`，守护进程报 `"terminal already has controller <id>"`，core 包成 `UnavailableError`，WS 升级后发 4404；`takeover=true` 把旧 controller 降为 observer 并递增 `generation` 广播 `controller_changed`；controller 断开或队列失败时 `promote_latest` 选取 `last_control` 最大的 observer 提升。observer 队列容量 `1024`，`try_send` 失败丢弃该 observer；controller 阻塞式发送提供背压。
- **守护进程协议**（`process-daemon` SPEC/README；`core/src/persistent-pty/daemon.ts`）：
  - framing：4 字节大端长度 + payload，`MAX_FRAME_BYTES = 8 MiB`；请求 envelope `{ "token": "<registration.token>", "request": { "op": "..." } }`；响应 `type` 包括 `pong/owned/handoff/created/process/processes/ok/snapshot/rows/replay/attached/resized/exited/controller_changed/title_changed/foreground_process_changed/error`；
  - 输出帧：`payload[0] = 0x00`，`[1..9)` start offset（u64 BE），`[9..17)` end offset（u64 BE），`[17..)` raw output；非 0 首字节为 UTF-8 JSON 控制帧；
  - 请求 `op`：通用 `ping/own/prepare_handoff/list/get/terminate/shutdown/subscribe/replay/snapshot/read_rows/rename`；PTY `create_pty/write/resize/control/input`；pipe `create_pipe/wait/signal/set_metadata`；
  - 缓冲区（`service.rs` `ReplayBuffer`）：`head` 最老可用绝对 offset、`tail` 总输出字节数；`read_from(offset)` 时 `available_offset = max(offset, head)`、`truncated = offset < head`、`end_offset = tail`，`offset > tail` 报错 `requested offset <n> is beyond tail <tail>`；
  - 输出合批：相邻 output 合批，达到 `OUTPUT_BATCH_BYTES = 8 KiB`、`OUTPUT_BATCH_DELAY = 1 ms` 或下一条非 output 事件前 flush；队列 `ACTOR_QUEUE_CAPACITY = 128`、`WRITER_QUEUE_CAPACITY = 128`、`SUBSCRIBER_QUEUE_CAPACITY = 1024`；
  - 错误示例：`"authentication failed"`、`"unsupported request: <op>"`、`"invalid <op> request: ..."`、`"daemon already has a live owner"`、`"invalid handoff ticket"`、`"owner connection has been superseded"`、`"terminal input requires the active controller attachment"`、`"input exceeds 1048576 byte limit"`、`"frame exceeds 8388608 byte limit"`；
  - `snapshot` 由 actor 生成：metadata、rows/cols、cursor、纯屏幕文本、libghostty `Format::Vt` 合成 checkpoint（追加 `\x1b[{y+1};{x+1}H` 恢复 cursor）、replay offsets、effective title、user title、foreground process；`read_rows` 默认当前高度、`rows = 0` 拒绝、超过 `u16::MAX` 或 JSON 转义结果超 1 MiB 报错而非截断、保留空行、不暴露 alternate screen 的 primary history。
- **Header 与错误**：`persistentPty.update` 协议声明 501 `PtyFeatureUnsupportedError`，用于能力协商/旧服务兼容；v2.6.7 handler 主要映射 `NotFound` 404 与 `Unavailable` 503，`create` 的非法 cwd 返回 400 `InvalidRequestError { kind: "invalid_cwd", field: "cwd" }`。
:::

## 6. 所有权、重启交接与清理

:::card owner 租约与失去所有权
- 守护进程启动后必须在 `ACQUIRE_TIMEOUT = 5s` 内被 `own` connection claim；同一时间只有一个 owner，其他普通连接只能发请求，不能 `prepare_handoff` 或 `shutdown`。
- owner 断开时：若已 `prepare_handoff` 则进入 `Waiting(handoff)` 等等待新 owner；否则立即停止并杀掉所有终端/pipe。
- 每个服务启动有独立 runtime 目录 `<state>/pty/<uuid>`；跨服务接管只在同一守护进程上通过 handoff ticket 完成，守护进程自身崩溃或 registration 消失则无法恢复。
:::

:::card 显式 handoff 流程
- `POST /api/experimental/persistent-pty/handoff` 触发 `prepare_handoff`，生成 128-bit 随机 ticket 与 `expiresAt = now + 120s`；客户端在 `service.json.pty-handoff` sidecar 保存 `{ source: { id, pid, url }, handoff, expiresAt }`（临时文件 0600 + rename）。
- 新服务启动时从 `OPENCODE_PTY_HANDOFF` 读取并立刻 `delete` 该环境变量；在票据过期前用 `own + ticket` 重新 claim 同一守护进程，沿用终端与 pipe。
- 失败回退：票据过期、instanceID 不匹配或 claim 失败时记录 warning、`shutdown` 发现的守护进程并生成新 runtime 目录；终端与命令丢失，但服务正常启动。
:::

:::card 运行时目录与安全边界
- 默认 runtime root `${XDG_STATE_HOME:-~/.local/state}/opencode/pty`（服务传 `<global.state>/pty`）；每个实例子目录含私有 `service.json`、`service.lock` 与 Unix socket / Windows named pipe。
- Unix socket 默认在 `/tmp/opencode-pty-<uid>/`（`OPENCODE_PTY_SOCKET_DIR` 可覆盖，必须绝对路径且不含 `..`），目录 `0700`、socket `0600`；Windows 用 `\\.\pipe\opencode-pty-<instance_id>`，exclusive、当前用户 ACL、拒绝远程客户端并校验服务进程 PID。
- 启动时清理 `<root>` 下超过 10 分钟（`STALE_RUNTIME_AGE`）、只含 registration 且可取得 lock 或 PID 已不存在的 sibling 目录。
:::

:::detail Handoff、所有权状态机、sidecar 与二进制解析
- **所有权状态机**（`process-daemon/src/ownership.rs`）：`Starting → Owned(None) → Owned(Some(Handoff)) / Waiting(Handoff) → Stopped`；`ACQUIRE_TIMEOUT = 5s`、`HANDOFF_TIMEOUT = 120s`；`prepare_handoff` 生成 `format!("{:032x}", rand::random::<u128>())` ticket 与 `expires_at = unix_ms + 120000`；同一 handoff 窗口重复 `prepare` 返回同一 ticket 和 deadline（non-renewing）；有效 ticket 的 `claim` 原子消费 ticket 并递增 generation，旧 owner 后续请求收到 `"owner connection has been superseded"`，其断开不影响新 owner；`Waiting` 到期或 owner 断开（无 handoff）→ 停止并杀掉终端/pipe；`Owned(Some)` 到期只取消 handoff 回到 `Owned(None)`；任何已认证普通连接都可 `shutdown`。
- **服务端 handoff**（`server/src/handlers/persistent-pty-handoff.ts`）：`run` 先 `handoff.begin()`（`ServerHandoff`，`TTL = 120s`），再 `prepare?.() ?? CodeModeTool.suspendAll()` 保存 Code Mode 脚本，然后 `input.pty.handoff()`（仅当有脚本需要保存时套 `PTY_TIMEOUT = 1s`）；失败/中断时 `reset` 清 handoff、丢弃保存的脚本；`Effect.cachedInvalidateWithTTL(run, ServerHandoff.TTL)` 合并并发请求，TTL 内重试共享同一结果；`shutdown` 端点先 reset 再 `pty.shutdown()`。
- **客户端 sidecar**（`packages/client/src/pty-handoff.ts`，桌面端 `apps/desktop/src/workspace/servers/sidecar/pty_handoff.rs` 镜像）：`PtyHandoff.prepare(serviceFile, info, timeout)` 先复用未过期且 source 匹配的 sidecar，否则 `POST /handoff`（`timeout = max(timeout, 3s)` 的 `HANDOFF_TIMEOUT`）；失败且无并发有效 sidecar 时调用 `POST /shutdown` 后返回 null；成功原子写 `<serviceFile>.pty-handoff`（0600 + rename，`expiresAt = handoff?.expiresAt ?? now + 30_000`）；`environment(file, env)` 仅在 source 匹配且未过期时注入 `OPENCODE_PTY_HANDOFF = JSON.stringify(handoff)`，否则删除；`complete(file, info)` 在 source 变化时清理 sidecar。CLI `packages/cli/src/server-process.ts` 启动时读取并立刻 `delete process.env.OPENCODE_PTY_HANDOFF`，`Schema.decodeUnknownEffect(PersistentPty.Handoff)` 解析失败时 warning `"Ignoring invalid PTY restart handoff; persistent terminals will start fresh"`。
- **新服务接管**（`daemon.ts`）：若 `inherited.expiresAt <= Date.now()` 失败 `"PTY restart handoff expired"`；`discover(inherited.directory)` 比较 `instance_id`（不一致失败 `"PTY restart daemon changed"`）；`claim(found, inherited.ticket)` 5 秒超时发 `own + ticket`；失败时 warning `"Discarding PTY restart handoff; persistent terminals will start fresh"`，若发现旧 daemon 则 `oneShot(found, { op: "shutdown" })` 后 `abandon()` 生成新 UUID runtime 目录。
- **守护进程连接细节**（`core/src/persistent-pty/daemon.ts`）：启动命令 `opencode-pty daemon --runtime-dir <root> --name <uuid>`（`detached: true, windowsHide: true, stdio: "ignore", child.unref()`），首次需要终端或 pipe 时才 lazy 启动；发现读取 `service.json`（`Registration { instance_id, pid, protocol, socket, token, features }`），`protocol !== 9` 报 `"opencode-pty protocol mismatch: daemon=..., client=9"`；启动轮询 `50ms`、截止 5s，PID 协议不匹配立即标记 `incompatible`；`claim` 5s 超时成功后保持 owner socket；普通请求遇到 `"authentication failed"` 清注册重试一次，`connect` 错误可尝试重新 `connect(true)`，但 `response`（请求已发出回复丢失）不盲目重放以免重复执行；单次 RPC 总超时 5s；`wait` 无超时；`shutdown` 等 discover 失败最多 5s。
- **清理与路径**：Unix socket 对 canonical runtime path 做固定长度 hash 以满足平台 socket 路径长度；Unix 注册/锁文件放 state 目录避免 macOS temp 3 天清理；退出时只在仍是自己的情况下删除 registration/socket 再删空 runtime dir；启动清理 `STALE_RUNTIME_AGE = 10 minutes` 的 sibling 目录（只含 registration、可取得 lock 或注册 PID 已不存在）。
- **二进制解析与打包**：Bun 的 `binary.bun.ts` 优先 `OPENCODE_PTY_BIN`，否则安装构建嵌入的 `pty-binding` 资产到 `<global.bin>/opencode-pty`（按版本+sha256 缓存）或 PATH；Node 的 `binary.node.ts` 用 `OPENCODE_PTY_BIN || "opencode-pty"`；workerd `available = false` 且 `resolveBinary()` 抛 `"Persistent PTYs are unavailable in this runtime"`；`packages/cli/script/opencode-pty.ts` 按平台/架构/libc 选 `@opencode/pty-<suffix>`；`server.info` 返回 `capabilities: { persistentPty: PersistentPty.available }`，TUI 据此决定是否显示终端入口（旧服务缺字段按可用处理）。
:::

## 7. Shell 工具与持久 Shell 作业（不是 PTY）

:::card Shell 工具路径
- `Shell.Service.create` 是**非交互命令**：解析 shell 与参数后，本地有守护进程时调用 `PersistentPty.createPipe`（`create_pipe`），否则走本地子进程或远程 `spawnToFile`。
- `UnavailableError` 回退本地 spawn（warning `"process daemon unavailable; spawning shell command instead"`）；`RequestError`（请求可能已发出）直接失败绝不重试。
- `tool/plugin/shell.ts` 没有 PTY 分支或 `pty` 配置；`persistent` 字段只在 `subagent_join` flag 开启时出现，隐含 `background = true` 且最终 `timeout = 0`，自动化中禁止启动持久 shell。
:::

:::card 输出、保留与清理
- Shell 输出文件位于 `<data>/shell/<project.id>/<sh_...>.out`，目录权限 0700（本地），保留 7 天；本地内存 run 池保留最近退出 `EXITED_LIMIT = 25` 个。
- 守护进程 pipe 没有 replay 缓冲，stdout/stderr 合并写入同一输出文件；文件写失败记录 `pipe.output_error` 但进程继续运行；守护进程从不删除输出文件。
- 每小时 `Shell.cleanup` 扫描匹配 `/^sh_[0-9a-f]{12}.*\.out$/` 的文件：跳过 running 命令，其余按 mtime 清理 7 天前文件，并 `terminatePipe` 掉已退出且超期/输出缺失的陈旧 daemon 记录。
:::

:::card Shell 工具与权限的既有边界
- `shell` 工具走 `ShellPermissions` 解析与权限审批；PTY 终端 API **不经过**模型工具权限引擎，只受服务认证/票据/Origin 与 RemoteAccess 策略保护。
- `ShellSelect.resolve({ priority: "compat" })` 才会过滤 `META.deny: true` 的 `fish` 与 `nu`；普通/持久交互终端使用 `priority: "config"`，不因 `deny` 被过滤。
- `NON_INTERACTIVE_ENV` 只注入 Shell 工具的非交互命令，交互式 PTY 保持自己的终端环境。
:::

:::detail Shell 服务、pipe 进程与 `persistent` 标记细节
- **Shell 服务常量**（`packages/core/src/shell.ts`）：`EXITED_LIMIT = 25`、`RETENTION = Duration.days(7)`、`DIRECTORY = "shell"`、`STOP_GRACE = Duration.seconds(3)`、`SPAN_COMMAND_LIMIT = 200`；`NON_INTERACTIVE_ENV` 为 `TERM=dumb`、`NO_COLOR=1`、`COLORTERM=""`、`PAGER/GIT_PAGER/GH_PAGER=cat`、`GIT_TERMINAL_PROMPT=0`、`GIT_EDITOR=false`、`GIT_SEQUENCE_EDITOR=false`、`DEBIAN_FRONTEND=noninteractive`、`CARGO_TERM_PROGRESS_WHEN=never`、`PIP_NO_INPUT=1`、`PIP_PROGRESS_BAR=off`、`OPENCODE_TERMINAL=1`。
- **`Shell.create` 流程**：`target = input.environment ?? workingDirectory.environment`；本地 `baseEnv = SessionEnvironment.get(sessionID) ?? process.env`；`shell = target.shell ?? input.shell ?? ShellSelect.resolve({ priority: "config" })`；触发 `shell.create.before` 钩子（Shell 工具在此注入 `AGENT=1`、`OPENCODE=1`、`AI_AGENT ||= opencode`、`OPENCODE_SESSION_ID` 等）；`args`：cmd `["/c", command]`、PowerShell `["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command]`、zsh `["+o", "nomatch", "-c", command]`、其他 `["-c", command]`；本地输出文件创建目录并 `chmod 0700`（非 win32）。
- **守护进程 pipe**：`create_pipe { program, args, cwd, env, group_id, output_path, metadata }`；子进程得到精确 `env`、无终端（Unix stdin `/dev/null`、Windows `NUL`），Unix 独立进程组、Windows `CREATE_NO_WINDOW` + kill-on-close Job；`output_path` 必须绝对且拒绝 symlink/reparse point；reader 每写字节先写文件再交 actor；`replay/subscribe` 返回空 replay 与正确 offsets；退出时等状态与输出结束，后代进程最多把 pipe 打开推迟 `DRAIN_AFTER_EXIT = 1s`，随后关闭 pipe 让残余写者收到 SIGPIPE/EPIPE；非零退出 Unix 进程组 SIGTERM → 3s → SIGKILL，Windows 立即终止 job；已结束记录保留直到 `terminate`；`wait` 无超时，被 terminate 返回 `"terminated"`；`set_metadata` 上限 1 MiB。
- **Shell 工具时间与恢复**（`tool/plugin/shell.ts`）：前台默认 `DEFAULT_TIMEOUT_MS = 2 * 60 * 1000`、最大 `MAX_TIMEOUT_MS = 10 * 60 * 1000`；Code Mode 默认 `CODEMODE_TIMEOUT_MS = 10 * 60 * 1000`、最大 `CODEMODE_MAX_TIMEOUT_MS = 2 * 60 * 60 * 1000`；`INTERRUPT_WAIT = "500 millis"`；后台/Code Mode 的 timeout 到点会停止命令，普通前台 timeout 到点转后台；`toolCall` 元数据用于重启后 `Shell.byToolCall` 找回；`reconnect` 用持久化 `shellID` 重新 attach（persistent 标记且 job 不存在时立即返回 running handle）；中断时若 `shell.handoffPrepared(info.id)` 为真则直接 return 交给下一服务接管。
- **`opencode run` 退出清理**（v2.6.4）：`packages/cli/src/run/noninteractive.ts` 的 `background()` 等待本次 prompt 的 job 时排除 `kind === "shell" && persistent === true`；离开 run 前（成功/失败均执行）`stopPersistentShells()` 对本次 `since` 之后启动的 shell persistent job 调 `client.experimental.job.cancel({ id, quiet: true })`（不产生完成通知并删除 outbox 通知行）。
- **重启恢复**：守护进程命令 metadata `Stored` 记 `id/command/shell/location/metadata/toolCall/timeoutDeadline/stopReason/retain`；`daemon.at(location)` 首次通过 `pty.listPipes()` 列出所有 pipe，按 metadata 中 `Stored` 与 output 目录筛选 `adopt`（运行中重新 attach wait，已退出按 completed 排序并 evict）；`persistent shell` 仅在 dead worker 清理时停止。
- **与 v2.6.3/v2.6.4 文档修正的关系**：`server/02` 里“可重连 token”应理解为每次重连重新申请的一次性 60s ticket；`tools/02` 中“持久 PTY 让命令在服务重启后接管”实际指显式 handoff；`security/02` 中 `<data>/shell/<projectID>/` 只存 Shell 命令输出，不含持久终端回放。
:::

## 8. 安全、隐私与客户端

:::card 访问控制
- 所有 PTY/持久 PTY HTTP 端点走正常 `authorizationLayer`（Basic 密码 `opencode`、配对 Cookie、RemoteAccess `pair` 策略）；WebSocket 升级仅在带有效 `ticket` 时豁免中间件凭据检查，由 handler 原子消费票据。
- 票据签发要求 `x-opencode-ticket: 1` 与 Origin 白名单；普通 PTY 绑定 `ptyID + directory + workspaceID`，持久 PTY 仅绑定 `ptyID`；两者 TTL 均为 60 秒。
- 终端 API 不走 Shell 工具权限引擎：任何持有服务凭证或有效票据的客户端都可以创建终端并 spawn 任意命令；模型经 `shell` 工具的权限审批是另一条路径。
:::

:::card 数据落盘与保留
- 普通 PTY 只存在服务内存中（会话表、输出缓冲、退出队列），Location/服务销毁即消失。
- 持久 PTY 回放（2 MiB 字节）与屏幕只在守护进程内存；不写 `<data>/shell/`；守护进程 runtime 状态在 `<state>/pty/<uuid>/`、`/tmp/opencode-pty-<uid>/` 或 Windows 命名管道，handoff sidecar 在服务注册文件旁。
- Shell 工具输出文件位于 `<data>/shell/<projectID>/<sh_...>.out`，保留 7 天；`opencode uninstall` 会先停止后台服务与持久终端，但保留数据/配置/状态。
:::

:::card 客户端消费
- TUI：`SessionTerminalsProvider` 监听 `persistent-pty.*` 事件、读取 `server.info().capabilities.persistentPty`、按会话创建终端并持久化选中终端；`TerminalPane` 先取 `/snapshot` 注入 checkpoint 与尺寸，再带 `cursor = snapshot.info.output.tail`、`takeover: true`、`input_protocol=1` 连接 WebSocket。
- Desktop：`opencode-kit` 的 `PersistentPtyInfo`/`terminal_*` 客户端申请 ticket 拼 WS URL（`role=observer` 或 `takeover=true`、固定 `input_protocol=1`）；`crates/terminal` 的 Ghostty-VT emulator 以服务端 grid 为权威，接受 `attached`/`resized` 尺寸并自行回答终端查询；`terminal-surface` 处理 `persistent-pty.added/removed/updated` 事件。
- 终端输出/回放/snapshot **不经过** `EnvSecret.redactor` 脱敏（只有 `shell` 工具输出在 `env_secrets` flag 开启时脱敏）；终端中的秘密依赖服务访问控制与用户自身操作。
:::

:::detail 安全、隐私、客户端与已知边界细节
- **认证与升级豁免**：`server/src/middleware/authorization.ts` 与 `server/src/process.ts` 对 `GET` 且路由为 `PTY_CONNECT_PATH`、`PERSISTENT_PTY_CONNECT_PATH`、`MCP_CLIENT_PATH` 且带 `ticket`（或 pairing connect）的请求跳过中间件凭据检查、由 handler 消费票据；无 ticket 的 WS 连接仍需 `authorizedRequest`（401）；`RemoteAccess` 的 `experimental.server.pair: deny` 同样覆盖 PTY API/WS（非回环或配对会话请求返回 403）。失败错误：403（Origin/票据）、401（无票据未认证）、404（升级前普通 PTY 不存在）、400（持久 PTY cursor 非法）、升级后 4404、1000、1012。
- **票据 scope 差异**：普通 PTY 票据 `target: "pty:<ptyID>"` 且绑定 `directory`、`workspaceID`，`consume` 要求三者全等；持久 PTY 票据只绑定 `ptyID`（不绑 directory/workspace）；两者共用 `PtyTicket`（`DEFAULT_TTL = 60s`、`CAPACITY = 10_000`、`crypto.randomUUID()`、`Cache.invalidateWhen` 原子消费）。
- **守护进程本地边界**：Unix socket 目录 `0700`、socket `0600`、runtime dir/注册文件私有权限、owner/符号链接检查；Windows 每实例随机命名管道（exclusive、当前用户 ACL、拒绝远程客户端、客户端发 token 前用 `GetNamedPipeServerProcessId` 校验服务器 PID）；每个连接 envelope token 验证；owner 5 秒内 claim；无 handoff 时 owner 丢失立即杀全部进程；handoff ticket 为 128-bit 随机、120 秒一次性；sidecar 文件 0600 且校验 `source(id,pid,url)`，服务启动立即从环境删除 `OPENCODE_PTY_HANDOFF`。
- **环境与数据结论**：普通 PTY 继承 `process.env` 并允许 `input.env` 覆盖（除强制 `TERM`/`OPENCODE_TERMINAL` 与 win32 locale），不主动注入 env-secret；持久 PTY 子进程得到 `CreateInput.env` 精确环境（TUI 新终端传 `env: {}`）；普通 PTY 无内存上限的 `pending` 订阅数组需调用方尽快 `activate`；终端不写盘，持久 PTY 回放/屏幕在守护进程内存，Shell 输出文件 7 天保留，`Shell.cleanup` 每小时执行并按 mtime 清理（并发 8），运行中命令不删。
- **客户端细节**：TUI `component/terminal-pane.tsx` 连接前取 `/snapshot` 写 `EmbeddedTerminalRenderable` checkpoint；消息 `attached` 检查 `inputProtocol === 1`、`resized` 用 `ESC c` + checkpoint 重绘、`replay_complete` 后 flush pending 输入；点击/尺寸变化发 type 0 control 帧、键盘输入发 type 1 input 帧，每 16ms `renderer.intermediateRender()` 节流重绘。Desktop `crates/terminal/src/persistent_pty.rs`（原生线程 worker）与 `persistent_pty_web.rs`（wasm 任务）共用 `Worker::step` 状态机，连接超时 10s，desktop scrollback 10,000 行 / wasm 2,000 行，每次 attachment 不自动重连；`features/terminal-surface/src/side_ops.rs` 的 `apply_pty_event` 处理 `persistent-pty.added/removed/updated`（事件流为 ephemeral，客户端按 `pty.*`/`persistent-pty.*` 订阅）。
- **已知边界/不确定项**：workerd 与非本地 Environment 不可用；守护进程崩溃或 registration 丢失时无恢复手段（live replacement 不支持）；未 attach 的已退出持久终端保留到显式 DELETE 或 daemon 停止；`PtyFeatureUnsupportedError` 501 仅在协议声明/旧服务兼容语义中出现，v2.6.7 handler 主要返回 503；终端回放/屏幕无 env-secret 脱敏，与 shell 工具输出脱敏不同；`opencode` 的 Shell 工具在守护进程不可用时回退本地 spawn，而 `RequestError` 绝不重试。
:::

## 9. 源码索引

:::detail 源码位置
- 普通 PTY：`packages/core/src/pty.ts`、`packages/core/src/pty/{protocol.ts,ticket.ts,pty.ts,pty.bun.ts,pty.node.ts,pty.workerd.ts}`、`packages/schema/src/{pty.ts,pty-ticket.ts}`、`packages/protocol/src/groups/pty.ts`、`packages/server/src/handlers/{pty.ts,pty-socket.ts}`
- 持久 PTY / 守护进程：`packages/core/src/persistent-pty.ts`、`packages/core/src/persistent-pty/{index.ts,daemon.ts,pty-binding.ts,binary.bun.ts,binary.node.ts,binary.workerd.ts}`、`packages/schema/src/persistent-pty.ts`、`packages/protocol/src/groups/persistent-pty.ts`、`packages/server/src/handlers/{persistent-pty.ts,persistent-pty-handoff.ts}`、`packages/process-daemon/src/{service.rs,ownership.rs,protocol/*}`、`packages/process-daemon/npm/*`、`packages/cli/script/opencode-pty.ts`
- Shell 与客户端：`packages/core/src/shell.ts`、`packages/core/src/tool/plugin/shell.ts`、`packages/cli/src/run/noninteractive.ts`、`packages/client/src/{pty-handoff.ts,solid/pty.ts}`、`packages/tui/src/{context/session-terminals.tsx,component/terminal-pane.tsx}`、`packages/desktop/crates/{terminal,opencode-kit}/src/*pty*.rs`、`packages/desktop/features/terminal-surface/src/*`、`packages/desktop/apps/desktop/src/workspace/servers/sidecar/pty_handoff.rs`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
