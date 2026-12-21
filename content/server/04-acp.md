---
level: 进阶
minutes: 10
summary: `opencode acp` 的 ACP 协议适配层：私有 standalone 服务、stdio NDJSON、会话生命周期与回放、权限/表单/子会话/压缩的 ACP 映射，以及并发取消与 Rust 对照实现。
tags: [ACP, 协议, 编辑器, 服务端, 适配层]
questions:
  - opencode acp 如何与编辑器和本地服务协作，进程与传输层是什么样？
  - ACP 暴露了哪些方法、能力与扩展，有哪些明确不支持项？
  - 会话如何新建、加载、恢复、Fork、回放与清理？
  - 权限、表单、子会话、后台任务和压缩如何映射为 ACP 消息？
source: OpenCode v2.6.7 (adc7011828)
---
# ACP 协议服务器：编辑器与外部 Agent 客户端接入

:::detail 范围与源码依据
> 对应源码：`packages/cli/src/commands/handlers/acp.ts`、`packages/cli/src/acp/*`、`packages/cli/src/services/standalone.ts`、`packages/cli-rs/crates/acp/*`、`packages/cli/test/acp/*`、`packages/cli-rs/parity/acp/*`。依赖 `@agentclientprotocol/sdk` 1.6.0，协议版本固定为 1。

ACP（Agent Client Protocol）把 OpenCode 当作一个可被编辑器/IDE 驱动的 Agent 服务：对端是 ACP Client，传输是 **stdio 上的 NDJSON**（每行一条 JSON-RPC 消息），适配层再把 OpenCode 的 HTTP/SSE 事件翻译成 ACP 的会话更新、权限请求与表单请求。它不是一个独立的核心服务，而是 `packages/cli` 里的一层协议适配器。
:::

## 1. 入口与进程模型

:::card `opencode acp` 入口
- `opencode acp [--login]` 启动 ACP 服务器；`--login` 只运行动作登录流程后返回，不进入 ACP。
- 设置环境变量 `OPENCODE_CLIENT=acp`（`--login` 分支除外），随后启动服务并连接。
:::

:::card 私有 standalone 服务
- `acp` 不复用已有后台服务，也不读取全局 `--server` / `--standalone`：每次启动私有 `serve --stdio --port 0` 子进程。
- 子进程获得随机 `OPENCODE_PASSWORD`、stdin lease 管道；首行 JSON 返回 `{ url }`，客户端用 Basic 认证连接。
- 服务异常或断开时 ACP 写 `opencode acp: server exited unexpectedly (...)` 到 stderr 并以 1 退出。
:::

:::card stdio 传输与限制
- 输入输出是 NDJSON：`ndJsonStream(stdin, stdout)`，stdout 只用于 JSON-RPC，不能混入日志。
- 单条入站消息上限 32 MiB（SDK 默认 `32 * 1024 * 1024`）；超限打印 `incoming message exceeded the 32 MiB limit` 并以 1 退出。
- 非法 JSON 由 SDK 回复 JSON-RPC Parse error（-32700）并继续读下一行。
:::

:::card 生命周期
- stdin EOF、服务退出与连接关闭三者竞争：连接正常关闭时退出码 0，服务退出/被信号杀死时退出码 1。
- 退出直接 `process.exit`，不等待 Effect scope 优雅关闭；服务由 stdin lease 关闭自动结束，不留孤儿进程。
:::

:::detail 入口、standalone 服务与进程生命周期
- **命令定义与 handler**（`packages/cli/src/commands/commands.ts`、`commands/handlers/acp.ts`）：
  - `acp` 只有 `--login` 一个 flag，没有 `globalFlags`；handler 也不读取 `--server` / `--standalone`；
  - `--login` 动态 import `./auth/login`，调用 `login.default({ target: none, method: none, answer: [] })` 后直接返回（在设置 `OPENCODE_CLIENT` 和启动服务之前）；
  - 正常路径设置 `process.env.OPENCODE_CLIENT = "acp"`，`yield* Standalone.start()` 得到 `{ url, auth, pid, exited }`，再用 `OpenCode.make({ baseUrl: endpoint.url })` 注入 `Service.headers(endpoint)`（Basic）和 `FetchHttpClient.layer`；
  - 连接调用 `ACP.connect(client, ndJsonStream(Writable.toWeb(process.stdout), Bun.stdin.stream()))`；
  - `Effect.raceFirst(connection.closed, endpoint.exited)`：若 `connection.closed` 因 `MessageTooLargeError` 则给出 `incoming message exceeded the <maxMessageBytes / 1024 / 1024> MiB limit`；若服务先退出则包装 `server exited unexpectedly (code N | signal SIG... | message)`；失败写 `opencode acp: <failure>\n` 到 stderr，`process.exit(failure ? 1 : 0)`。
- **Standalone 服务**（`packages/cli/src/services/standalone.ts`）：
  - 启动命令为 `[selfCommand..., "serve", "--stdio", "--port", "0"]`，`cwd` 为启动时记录的 `process.cwd()`；
  - `OPENCODE_PASSWORD` 设为 `randomBytes(32).toString("base64url")`，覆盖外部同名变量；
  - `stdin: "pipe"` 作为生命周期 lease（stdin EOF 时服务自行结束）；`stderr` 仅在 `OPENCODE_PRINT_LOGS === "1"` 时继承，否则忽略；stdout 首行是 `{ "url": "..." }` 就绪信息，之后持续 drain 防止 EPIPE；
  - `killSignal: "SIGTERM"`，`forceKillAfter: "3 seconds"`。
- **传输层细节**（`@agentclientprotocol/sdk` 1.6.0 的 `ndJsonStream`）：
  - 每行一个 JSON，以 `\n` 分隔；默认 `DEFAULT_MAX_MESSAGE_BYTES = 32 * 1024 * 1024`，OpenCode 未传自定义上限；
  - 输出侧 `JSON.stringify(message) + "\n"` 并通过 Promise 链保持顺序写出；
  - 非对象/数组或非法 JSON 会得到 JSON-RPC `Parse error`（-32700）/`Invalid Request`，连接继续读取下一行。
- **测试与 Rust 对照**：`packages/cli/test/acp/lifecycle.subprocess.test.ts` 覆盖 stdin EOF（退出 0）与 standalone 服务被 SIGKILL（60s 内退出 1，stderr 含 `opencode acp: server exited unexpectedly (signal SIGKILL)`）。Rust 入口 `packages/cli-rs/crates/cli/src/commands/acp.rs` 同样支持 `--login`、设置 `OPENCODE_CLIENT=acp` 并启动 standalone 服务；`packages/cli-rs/crates/acp` 的常量 `MAX_MESSAGE_BYTES = 32 * 1024 * 1024`、`CANCEL_DRAIN_TIMEOUT = 5s`、`DRAIN_ON_EOF = 500ms`，使用 Tokio stdio 与手写 JSON-RPC 连接层。
:::

## 2. 协议面与能力协商

:::card initialize 与能力
- `initialize` 固定返回 `protocolVersion: 1`（即使客户端传更高版本），并声明 `loadSession`、`mcpCapabilities.http`、`promptCapabilities.embeddedContext` 与 `image`。
- `sessionCapabilities` 提供 `additionalDirectories`、`close`、`delete`、`fork`、`list`、`resume`；`_meta` 声明 `opencode/child-session-updates` 与 `steering.supported`。
- `agentInfo` 为 `{ name: "OpenCode", version: OPENCODE_VERSION }`。
:::

:::card 认证方法
- `authMethods` 始终包含 `opencode-login`（`Login with opencode` / 在终端运行 `opencode auth login`）。
- 客户端若声明 `auth.terminal` 能力则附加 `type: "terminal", args: ["--login"]`；若 `_meta["terminal-auth"] === true` 则再附 `_meta.terminal-auth.{command,args,label}`。
- `authenticate` 只接受 `opencode-login`，其他 methodId 返回 Invalid params（-32602）；它不执行 OAuth，实际登录由终端完成。
:::

:::card 方法与通知
- 入站请求：`initialize`、`authenticate`、`session/new|load|list|delete|resume|close|fork|prompt|set_config_option|set_mode`，扩展 `_session/steering`；通知 `session/cancel`。
- 出站：`session/update` 通知、`session/request_permission` 请求、`elicitation/create` 请求、扩展通知 `opencode/session/child_update`。
- 客户端能力按需读取：`childSessionUpdates`（`_meta["opencode/child-session-updates"]`）、`formElicitation`（`elicitation.form != null`）、`compaction`（`session.compaction != null`）。
:::

:::card 明确不支持项
- 无 ACP 文件系统/终端方法（不调用 `fs/*`、`terminal/*`），文件与命令都走 OpenCode 自身工具。
- 无音频 prompt；仅处理 text / image / resource_link / resource，其余块忽略。
- MCP 仅支持 stdio 与 HTTP；`type: "acp"` 与 `sse` 会被拒绝，不做 ACP-over-MCP。
- 不发送 `plan` / `current_mode_update` 等更新；Mode 实际映射为 OpenCode agent，不是独立的 ACP 权限模式。
:::

:::detail 方法表、能力 JSON 与不支持项依据
`packages/cli/src/acp/agent.ts` 注册的入站方法与客户端请求：

| 方法 | 类型 | 作用 |
| --- | --- | --- |
| `initialize` | request | 协商 `protocolVersion = 1`、返回能力/认证/`_meta.steering` |
| `authenticate` | request | 只接受 `opencode-login`，返回 `{}` |
| `session/new` | request | 创建并附加 OpenCode 会话，返回 `{ sessionId, configOptions }` |
| `session/load` | request | 校验 cwd、附加、回放历史，返回 `configOptions` |
| `session/list` | request | 分页列出会话（`order: desc`, `limit: 100`，返回 `updatedAt` 与子会话 `_meta`） |
| `session/delete` | request | 取消活动 turn、删除服务端会话并 detach |
| `session/resume` | request | 附加已有会话但不回放历史 |
| `session/close` | request | 停止 turn、detach，并可能删除从未 prompt 的新会话 |
| `session/fork` | request | `session.fork` 后附加新会话，不回放 |
| `session/set_config_option` / `session/set_mode` | request | 设置 model / effort / mode（agent） |
| `session/prompt` | request | 运行一轮 prompt，流式发 `session/update`，返回 stopReason 与 usage |
| `session/cancel` | notification | 中断该会话当前 ACP prompt turn |
| `_session/steering` | request（扩展） | 向正在运行的会话注入 steer prompt |

出站方向：`session/update`（通知）、`session/request_permission`（请求）、`elicitation/create`（请求，`mode: "form"`）、`opencode/session/child_update`（扩展通知）；SDK 负责 `$/cancel_request` 与请求级取消。

`initialize` 返回的 `agentCapabilities` 摘要：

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

- **认证**：`opencode-login` 描述为 `Run \`opencode auth login\` in the terminal`；当客户端声明 `clientCapabilities.auth.terminal` 时附加 `type: "terminal", args: ["--login"]`；当 `clientCapabilities._meta["terminal-auth"] === true` 时附加 `_meta["terminal-auth"] = { command: "opencode", args: ["auth", "login"], label: "OpenCode Login" }`。`authenticate` 仅校验 methodId，其他返回 `Invalid params`（-32602，`data.methodId`）。
- **不支持的 ACP 能力**：未注册 `fs/read_text_file`、`fs/write_text_file`、`terminal/create` 等；`promptCapabilities` 不声明 `audio`，`content.ts` 只处理 text / image / resource_link / resource；`mcpCapabilities.acp` 未声明且客户端传入 `type: "acp"` / `sse` 的服务器会被拒绝；没有 `plan` / `plan_update` / `current_mode_update` 更新；SDK 中的 logout / providers / NES / document 同步方法未注册；`mode` 映射到 OpenCode 的 agent（如 build/plan），不是 ACP 层的 allow-all/plan 权限策略。
- **测试与行为**：测试中即使客户端传 `protocolVersion: 99` 仍返回 1；`packages/cli/src/acp/capabilities.ts` 用 `client._meta["opencode/child-session-updates"] === true`、`client.elicitation.form != null`、`client.session.compaction != null`（`null` 视为不支持）解析三项能力。
:::

## 3. 会话生命周期与历史回放

:::card new / load / resume / fork
- `session/new` 在指定 `cwd` 创建会话，附加目录与 MCP 后记入 `unprompted`；`session/load` 附加并回放全部历史，`resume` 与 `fork` 不回放。
- `session/fork` 用 `client.session.fork` 创建分叉，并以本次请求的 `additionalDirectories` 替换继承授权。
- `session/load` 的历史更新先于响应发出；`new` / `resume` / `fork` 的 `available_commands_update` 在响应之后发出。
:::

:::card 列表、关闭与删除
- `session/list` 支持可选绝对路径 `cwd`、游标分页（`limit: 100`），返回标题（带时间戳回退）、`updatedAt` 与附加目录。
- `session/close` 停止活动 turn、detach；仅对 `session/new` 创建、从未 prompt 且服务端消息为空的会话执行 `session.remove`。
- `session/delete` 中断活动 turn、删除服务端会话并忽略 `SessionNotFound` / 非法 ID。
:::

:::card 回放内容与状态映射
- 回放分页读取 `message.list`（每页 200，`order: asc`）：user 消息为 `user_message_chunk`，assistant 文本/推理分别为 `agent_message_chunk` / `agent_thought_chunk`（推理 messageId 带 `:reasoning:<ordinal>`）。
- 工具调用按 `streaming`（pending）、`running`（in_progress）、`completed`、`error`（failed）映射；完成时会补全 diff。进行中的压缩不回放。
:::

:::card cwd 与 worktree 校验
- `cwd` 必须是绝对路径且通常需等于会话的 `location.directory`；若不等，会尝试按项目 ID 匹配（会话被移动到同一项目 worktree 时仍允许原 cwd 打开）。
- 不匹配时报 `ACPSessionDirectoryMismatchError`（-32602 Invalid params，data 含 sessionId / cwd / directory）。
:::

:::detail 会话方法、历史回放与目录校验细节
- **`session/new`**（`packages/cli/src/acp/service.ts`）：解析并校验 `cwd`、`additionalDirectories`、`mcpServers`；先加载 catalog（失败则不创建会话）；调用 `client.session.create({ location: { directory: cwd }, permissions?, metadata? })`；`sessions.attach(created, params.cwd, mcpServers)`；加入 `unprompted` 集合；返回 `{ sessionId, configOptions }`。
- **`session/load`**：校验会话存在、cwd 匹配、目录与 MCP；激活附加目录授权；attach 到 `session.location.directory`；调用 `ACPReplay.history` 回放全部历史（更新在响应之前发出）；返回 `configOptions`；异常时释放附件。
- **`session/resume`**：与 load 相同但**不回放历史**；**`session/fork`**：调用 `client.session.fork`，用本次请求的 `additionalDirectories` 替换继承授权，attach 到 `forked.location.directory`，**不回放历史**，返回新 `sessionId` 与 `configOptions`。
- **`session/list`**：`client.session.list({ directory?, order: "desc", limit: 100, cursor? })`；返回 `sessionId`、`cwd`、`title`（时间戳回退）、`updatedAt`（ISO）、可选 `additionalDirectories`；子会话附 `_meta["opencode/child-session"] = { id, parentID, title? }`；有 `nextCursor` 则返回。
- **`session/close`**：`turn.close(sessionId)`（有活动 turn 则中断并等待，否则 `session.interrupt`）→ `sessions.detach` → `discardUnprompted`（仅对 `session/new` 且从未 prompt 的会话，重新查 `message.list({ limit: 1 })`，仍为空才删除；其他客户端已使用则保留并只记日志）；`session/delete` 则移除 `unprompted` 记录、中断 turn、解码 ID 后 `session.remove`（忽略 `SessionNotFound` / 非法 ID）并 detach。
- **cwd 校验**（`service.ts:100-114`）：先要求 `cwd` 绝对；通常要求 `FSUtil.resolve(cwd) === FSUtil.resolve(session.location.directory)`；例外是 `client.location.get({ location: { directory: cwd } })` 返回的 `project.id` 非 global 且等于 `session.projectID`（同一项目 worktree 迁移场景）；否则报 `ACPSessionDirectoryMismatchError`。
- **历史回放**（`packages/cli/src/acp/replay.ts`）：分页 `client.message.list({ sessionID, limit: 200, order: "asc" })` 并带 cursor；`user` → `user_message_chunk`（text + files）；`assistant` 文本 → `agent_message_chunk`、reasoning → `agent_thought_chunk`（`messageId = ${message.id}:reasoning:${ordinal}`）、tool part → `tool_call` + 状态对应的 `tool_call_update`；`compaction` 通过 `ACPCompaction.replay`，**running compaction 不回放**；编辑/补丁类工具在回放时通过 `withCompletedDiffs` 补全完整文件 diff；没有与实时事件的去重表。
- **未 prompt 会话**：`unprompted: Set<string>` 在 `session/new` 加入；任意 `prompt` 成功进入服务前删除；仅 `session/close` 执行「空了就删」，`session/load` / `resume` 的会话不在集合内，不会被自动删除。
:::

## 4. 会话配置：模型、Effort、Mode、命令与技能

:::card 三个配置项
- `model`（category `model`，select）：值为 `providerID/modelID`（不含 variant），按 provider 再按名称排序；显示名为 provider 显示名或 providerID / 模型名。
- `effort`（category `thought_level`）：仅当前模型有 variants 时出现，选项为 variants ∪ `"default"`；当前值无效时回退 `default` 或首个 variant。
- `mode`（category `mode`，select）：值为 agent ID，名称/描述来自 agent；`session/set_mode` 等价于设置 `mode`。
:::

:::card 选择与回声去重
- `session/set_config_option` 的 `value` 必须是字符串；`model` 支持精确匹配、`model/variant` 拆分与首个 `/` 切分 provider/model，同模型切换尽量保留原 variant。
- 切换失败恢复之前选择；服务端 `session.model.selected` / `session.agent.selected` 回声用于确认，pending/confirmed 队列避免自己的回声触发多余更新。
:::

:::card 命令与技能
- 斜杠命令只在可见文本 `trim()` 后以 `/` 开头时识别：`/compact` → `session.compact`；目录中的命令 → `session.command`；技能 → 普通 `session.prompt` 携带 `skills: [{ id }]`；其他 → 普通 `session.prompt`。
- 命令与技能列表来自 `command.list` / `skill.list` 并过滤与内置 `compact` 或普通命令同名者；`availableCommands` = 服务端命令 + `compact` + 技能。
- 普通 slash command 提交后立即返回 `end_turn`（不等待服务端命令执行完成）；`/compact` 会等待压缩 turn 事件。
:::

:::card Catalog 加载与热更新
- 按 `cwd` 缓存 Catalog；初始并行读取 model / default model / agent / command / skill / provider，并先轮询 `plugin.list` 直到就绪（25ms 间隔，最多 5s）。
- 监听 `model.updated`、`agent.updated`、`command.updated`、`skill.updated`、`provider.updated` 事件刷新对应目录；generation + Semaphore 合并并发 reload。
:::

:::detail Catalog、配置项解析与命令时序
- **Catalog**（`packages/cli/src/acp/catalog.ts`）：`SubscriptionRef<Catalog>` 按 `FSUtil.resolve(cwd)` 缓存；初始加载先 `client.plugin.list({ location: { directory: cwd } })` 轮询直到 `data.length > 0`（`25ms` 间隔、`5s` 上限，超时忽略），失败时 `ACPCatalogNotReadyError` 同样重试；随后并行读 `model.list`、`model.default`、`agent.list`、`command.list`、`skill.list`、`provider.list`。模型只保留 `model.enabled`，默认模型取 `model.default`（不在列表则用第一个）；模式/agent 过滤 `mode === "subagent"` 或 `hidden`；命令过滤内置命令（`compact`）；技能过滤与内置或普通命令同名者。
- **configOptions 构建**（`config-option.ts`）：固定顺序 `model` → `effort`（仅当前模型有 variants）→ `mode`；`model` 当前值 `${providerID}/${modelID}`，选项排序 providerID 字符串序再按名称 `localeCompare`；`effort` 选项为模型 variants ∪ `"default"`，展示名按 `[_-]` 分词并首字母大写；`mode` 名称/描述来自 agent。
- **选择解析**：`session/set_config_option` 只接受字符串 `value`，非字符串报 Invalid params；`parseModelSelection` 先精确匹配 advertised 值，再尝试把最后一个 `/` 后的部分当 variant 匹配 `model/variant`，再按第一个 `/` 切 provider / model id；同模型切换尽量保留原 variant；`effort` 只接受 `default` 或当前模型存在 variant；`mode` 必须是 catalog 中 agent ID。切换失败恢复旧 selection，回声用 pending/confirmed 队列确认，配置项/命令变化发 `config_option_update` / `available_commands_update`。
- **命令与响应顺序**：`available_commands_update` 在 attach 后等待对应 JSON-RPC 响应写出（`ACPConnection.Responded`）再发送；`new` / `resume` / `fork` 的顺序是「响应 → commands update」，`load` 是「回放 updates → 响应 → commands update」。
- **斜杠命令**（`prompt.ts`、`turn.ts`）：只检测可见文本拼接后的整体内容，`trim()` 后以 `/` 开头再按空白切出 name 与 args；优先级 `compact` → 目录命令 → 技能 → 普通 prompt；普通 `session.command({ name, text: args, files, delivery: "steer" })` 提交后立即 `end_turn`，`/compact` 等待对应 execution 事件；命令执行错误使用命令自己的错误文本，data 带 `service: "command"`、`errorName: "CommandExecutionError"`。
:::

## 5. 一轮 Prompt 的桥接

:::card 提交顺序
- prompt 里的 synthetic 文本（`annotations.audience === ["assistant"]`）先通过 `session.synthetic`（`delivery: "steer"`、`resume: false`）提交。
- 然后根据起点调用 `session.compact`、`session.command` 或 `session.prompt`（`delivery: "steer"`）；面向用户标注的文本被 `visible` 过滤，不回灌模型。
- 文件支持 `data:` URL、可读的 `file://` 资源（不可读退化为文本链接）、`zed://...?path=` 转 file URL，以及 URI 文本链接；内嵌文本/二进制资源分别格式化为 `[path:line]\n<text>` 或 data URL 附件。
:::

:::card 流式更新类型
- 标准 `sessionUpdate`：`agent_message_chunk`、`agent_thought_chunk`、`tool_call`、`tool_call_update`、`available_commands_update`、`config_option_update`、`session_info_update`、`usage_update`、`compaction_update`、`compaction_summary_chunk`（回放还有 `user_message_chunk`）。
- 扩展 `_meta`：`opencode/retry`、`opencode/goal`、`opencode/compaction`、`opencode/child-session`。
- 终止 stopReason：成功 `end_turn`、取消 `cancelled`、长度 `max_tokens`、内容过滤 `refusal`；失败按错误类型映射为 `AuthRequired` / Internal error。
:::

:::card Usage 与终止
- 成功结算前发 `usage_update`：`used` 为最近一步 tokens 总量，`size` 为当前模型 `limit.context`，`cost` 为当前会话及所有递归子代理成本之和（USD，子代理分页 `parentID` 查询）。
- 每轮累计 step tokens 放入 prompt 响应：`inputTokens` / `outputTokens` / `totalTokens`，并按需带 `thoughtTokens`、`cachedReadTokens`、`cachedWriteTokens`。
:::

:::card 后台子会话与后台 Shell
- turn 结束但仍有待处理后台工作时，prompt 响应写出后启动后台消费者继续转发子会话/后台 shell 产生的更新与 ask。
- 下一个 prompt 会中断旧后台消费者并继承子会话/shell 状态；后台 shell 通过 `shellID` 与 synthetic inbox 的 `delivered`/`cancelled` 事件结算。
- 子会话更新按客户端能力决定走 `opencode/session/child_update` 扩展通知，或只把当前 turn 直接创建的子会话投影进根会话。
:::

:::detail 事件折叠、后台消费、子会话与压缩映射
- **Prompt 内容转换**（`packages/cli/src/acp/content.ts`、`prompt.ts`）：
  - `data:` URL 作为文件附件；`file://` 资源先 `fs.access` 检查可读性，可读则作为 file 附件、不可读则退化为文本 markdown 链接 `[name](uri)`；`zed://...?path=...` 转成 file URL；其他 URI 作为文本链接引用；
  - 内嵌文本 resource 有 file URL 时为 `[path:line]\n<text>`，否则 `[uri]\n<text>`；内嵌二进制 resource 转 data URL 附件（mime 可从文件名推断，缺省 `application/octet-stream`）；`image` 块既无 `data` 也无 `uri` 时直接 Invalid params；
  - `annotations.audience === ["user"]` 的文本被 `visible` 过滤。
- **事件折叠**（`translate.ts` 的纯函数 `fold(state, event, ctx)`，由 `turn.ts` 消费）：
  - 标准 updates：`user_message_chunk`（仅回放）、`agent_message_chunk`、`agent_thought_chunk`、`tool_call`、`tool_call_update`、`available_commands_update`、`config_option_update`、`session_info_update`、`usage_update`、`compaction_update`、`compaction_summary_chunk`；
  - 扩展：`session.retry.scheduled` → `session_info_update._meta["opencode/retry"] = { attempt, nextRetryAt, error }`（`session.step.started` 清空为 `null`）；Goal `changed` → `_meta["opencode/goal"]`；客户端不支持标准 compaction 能力时用 `session_info_update._meta["opencode/compaction"] = { status, messageId, reason, error? }`；子会话 tool_call 与列表带 `_meta["opencode/child-session"]`；
  - 终止判断：`session.execution.succeeded` → `end_turn`（除非 finish/error 覆盖）；`session.execution.interrupted` / `error.type === "aborted"` → `cancelled`；`finish === "length"` → `max_tokens`；`finish === "content-filter"` 或 `error.type === "provider.content-filter"` → `refusal`；
  - `usage_update`：`used = TokenUsage.total(state.usage.last)`（最近一步，不是累计），`size = 当前模型 limit.context`，`cost = session.cost + 所有递归 subagent session 成本`（分页 `parentID`、并发 4）；prompt 响应里的 tokens 来自本轮累计 step tokens，reasoning > 0 带 `thoughtTokens`，cache read/write > 0 带 `cachedReadTokens` / `cachedWriteTokens`；
  - 失败映射：`provider.auth` → `AuthRequired`（-32000）；其他非 aborted/content-filter 错误 → Internal error（-32603，data 可带 `service`、`errorName`、`status`、`retryAfterMs`）；aborted / content-filter 不转错误，只影响 stopReason。
- **后台子会话与 shell**（`turn.ts`）：
  - `TurnState.openChildren` / `shells` 判断 turn 结束后是否仍有工作会唤醒会话（`pending()`）；若为真，`handoff` 在 prompt 响应写出后（等待 `ACPConnection.Responded`）启动后台消费者继续转发 child/shell 事件与 ask；下一次 prompt 开始中断旧 background fiber 并继承 `children/openChildren/shells` 状态；
  - 后台 shell：`session.tool.success` 中 metadata `status === "running"` 且 `shellID` 为字符串时加入 `shells`；`session.inbox.enqueued` 的 synthetic metadata 同时有 `shellID` 与 `jobID` 时记录 inboxID，由 `session.inbox.delivered` / `cancelled` 结算。
- **子会话投影**（`child.ts`，注意它是子会话更新投影，不是子进程）：
  - 根据 `session.created` 只跟踪当前根会话的子孙，记录 `id`、`parentID`、`depth`、`title`、`turnID`；状态有 `created` / `running` / `completed` / `failed` / `interrupted`；
  - 支持 `_meta["opencode/child-session-updates"]` 时，通过 `opencode/session/child_update` 发送 `{ rootSessionId, childSessionId, parentSessionId, depth, title, type: "status" | "update", status?, error?, update? }`，所有子会话 update 注入 `_meta["opencode/child-session"]`、toolCallId 加 `${child.id}:` 前缀、title 加 `${child.title}: ` 前缀；
  - 不支持该能力时仅把「当前 turn 直接创建的子会话」（`child.turnID === ctx.start.id`）的更新投影进根会话 `session/update`，更深层/后台子会话更新丢弃；子会话权限/表单请求仍路由到当前 turn 的 ask 队列并带子会话 meta 与前缀。
- **压缩映射**（`compaction.ts`）：
  - 支持标准能力（`client.session.compaction != null`；子会话还要求 childUpdates）时：`session.compaction.started` → `compaction_update` status `in_progress`，compactionId 为 `event.data.inputID ?? SessionMessage.ID.fromEvent(event.id)`；`session.compaction.delta` → `compaction_summary_chunk`；`ended` → `completed`（summary 为文本数组或 null）；`failed` → `failed` 或 `cancelled`（`aborted` / `compaction.interrupted` 视为 cancelled）；
  - 不支持时改用 `session_info_update._meta["opencode/compaction"]` 且不发 delta；自动压缩若没有 started 直接 failed，标准模式会补发 started/marker；turn 放弃时进行中的压缩发 failed（`Compaction cancelled`）。
:::

## 6. 工具调用、Diff、权限与 Elicitation

:::card 工具调用映射
- 名称归一化：`bash` → `shell`、`task` → `subagent`、`apply_patch` → `patch`；kind 映射为 execute/fetch/edit/search/read/think/other。
- 位置：shell 用 workdir/cwd；read/edit/write 用 path 或兼容的 filePath；patch 解析 hunk 路径与 movePath；external_directory 用 filepath；grep/glob/context/context7 用 path。
- 状态由事件驱动：`tool.input.started` → `tool_call`（pending，rawInput `{}`）；`tool.called` / `tool.progress` → `tool_call_update`（in_progress）；`success` → completed（附文本/图片与 metadata）；`failed` → failed（追加错误文本，rawOutput 含 error）。
- 工具调用 ID：根会话用原 ID，子会话加 `${child.id}:` 前缀（权限请求中的 toolCallId 同规则）。
:::

:::card Diff 预览与补全
- 权限请求时把 `metadata.files` 的 `FileDiff.Info` 结合磁盘旧文件与 patch 计算 `oldText/newText`，生成 `{ type: "diff", path, oldText, newText }` 放入 toolCall.content。
- 完成时对 completed `tool_call_update` 补全 diff：新增文件 `oldText=null`、删除文件 `newText=""`；跳过 `execute`（脚本可能多次改同一文件）；任何失败都静默保持原 update。
:::

:::card 权限请求
- `permission.asked` → `session/request_permission`，`sessionId` 始终是根 ACP 会话；选项固定 `once` / `always` / `reject`（若 `event.data.save` 为空则省略 `always`）。
- 客户端的 `cancelled`、未知 optionId 或异常一律按 `reject` 回写；`permission.replied` 事件会结算尚未完成的客户端请求，避免重复回写。
- 权限与表单请求共享每 turn 的 `askQueue` 串行执行；取消时先撤掉尚未发出的 ask。
:::

:::card Elicitation 表单
- 仅当客户端支持 `elicitation.form` 且 form 的 `metadata.kind` 为 `question` 或 `websearch.provider` 时发 `elicitation/create`（`mode: "form"`）。
- 疑似凭据字段、`external` 字段、条件字段 `when`、隐藏必填且无默认值、无法用 ElicitationSchema 表达的配置都会取消表单而不是部分展示。
- 不支持时取消服务端 form；`question` 类型会带固定提示让模型在无答案时自行假设或改为文本提问。
:::

:::detail 工具映射、Diff、权限与表单细节
- **工具映射**（`packages/cli/src/acp/tool.ts`）：
  - 名称归一化（大小写 + V1 别名）：`bash` → `shell`、`task` → `subagent`、`apply_patch` → `patch`；
  - `kind` 映射：shell → execute；webfetch → fetch；edit / patch / write → edit；grep / glob / context / context7_* → search；read → read；subagent → think；其他 → other；
  - `locations`：shell 用 workdir / cwd / 当前 cwd；read/edit/write 用 `path` 或 `filePath`（兼容 V1）；patch 解析补丁 hunk 的 path 与 movePath；external_directory 用 filepath；grep/glob/context/context7 用 path；
  - 完成内容：text → `{ type: "content", content: { type: "text", ... } }`；`data:image/...;base64,...` → image content；read 工具文本经过 `readDisplayText`，图片保留；`rawOutput` 包含 `metadata`（若有）；失败追加错误文本且 rawOutput 带 `error`。
- **Diff**（`permission.ts`、`tool.ts`）：权限请求阶段普通文件类工具从 `event.data.metadata.files` 读取 `FileDiff.Info`，按当前磁盘旧文件 + patch 计算 `oldText/newText`；patch 工具从 `input.patchText` 的 hunk 派生；完成阶段 `withCompletedDiffs` 仅对 completed 且有 DiffSource 的 `tool_call_update` 生效，跳过 `execute`，新增文件 `oldText=null`、删除文件 `newText=""`，优先从 `metadata.files` 的 patch 反推旧文本，失败时对补丁工具 hunk 特判重建并比较范围，任何失败都吞掉保持原 update。
- **权限流程**（`permission.ts`、`turn.ts`）：
  - 触发：`permission.asked` 且属于根会话或当前打开的子会话；构造 `session/request_permission`，`sessionId` 始终根 ACP 会话，`toolCall` 来自已有工具状态或 permission metadata（子会话附 `_meta["opencode/child-session"]` 与前缀）；
  - `locations`：工具没有 locations 且 action 为 `read` / `edit` / `external_directory` 时，从 `event.data.resources` 推断（去掉 `/*` 后缀、过滤通配符）；
  - `options` 固定为 `[{ optionId: "once", kind: "allow_once", name: "Allow once" }, { optionId: "always", kind: "allow_always", name: "Always allow" }, { optionId: "reject", kind: "reject_once", name: "Reject" }]`，若 `event.data.save` 为空/缺失则过滤掉 `allow_always`；
  - 客户端 `outcome.selected` 且 optionId 为 `once`/`always` 时对应决定，其余（`cancelled`、未知 optionId、请求异常）按 `reject` 回写；调用 `client.permission.reply({ sessionID: 真实服务端 sessionID, requestID: event.data.id, decision })`，忽略 `PermissionNotFoundError`；`permission.replied` 事件产生 `AskSettled`，若客户端请求尚未完成则通过 `settled` Deferred 结束且不再回写，队列继续处理后续请求。
- **Elicitation**（`elicitation.ts`、`turn.ts`）：
  - 前提 `clientCapabilities.elicitation.form != null`，处理的 `metadata.kind` 仅限 `"question"` 与 `"websearch.provider"`；
  - 不发送而直接取消服务端 form 的条件：客户端不支持、不是上述两种 flow、字段可能收集凭据（key/title/description/option label 匹配 `password|passphrase|secret|token|api[_ -]?key|credential|private[_ -]?key`，不区分大小写；纯选择且无自定义输入可例外）、含 `external` 字段、条件字段 `when`、隐藏必填且无默认值、选项/默认值/自定义输入无法用 ElicitationSchema 表达；
  - 取消调用 `session.form.cancel({ sessionID, formID, message? })`；`question` 类型带固定消息 `The question couldn't be shown to the user in this client. Continue without an answer: make reasonable assumptions and state them, or ask the user in your reply if you can't proceed.`；取消失败时再尝试 `session.interrupt`；
  - 请求体 `{ mode: "form", sessionId: 根 ACP 会话, toolCallId?: metadata.tool.id（子会话带前缀）, message: form.title（子会话加标题前缀）, requestedSchema }`；字段映射：string/multiselect 用 `oneOf` / `items.anyOf`，有 `custom` 时额外生成 `${key}_custom`；required 字符串 `minLength >= 1`，required 多选 `minItems >= 1`；number/integer 保留 min/max/default；boolean 保留 default；hidden 字段不进 schema 并在回答时补默认值；
  - 回答 `action !== "accept"` 或内容无法解码 → 取消 form；自定义输入非空时单选覆盖 / 多选追加；`session.form.reply` 失败记录 warning 并取消 form，忽略 `FormAlreadySettledError` / `FormNotFoundError`；取消 turn 时挂起请求由 SDK abort 转为取消 form，排队中的表单直接结算取消。
:::

## 7. 目录、MCP、后台任务与压缩

:::card Additional Directories 授权
- metadata key 为 `opencode.acp.additionalDirectories`；目录必须是绝对路径、不能含 `*` 或 `?`，去重并排除与 cwd 相同的目录；非法目录在任何会话创建/加载前报 Invalid params。
- 每个目录生成 `{ action: "external_directory", resource: join(dir, "*"), effect: "allow" }`，同时包含原路径与解析后路径两种拼写。
- `new` 直接写入会话权限与 metadata；`load` / `resume` / `fork` 用本次请求替换旧 ACP 授权（移除旧 ACP-owned 规则但保留其他规则，规则放在数组最前）；`session/list` 从 metadata 读取列表。
:::

:::card MCP 注入
- 仅接受 stdio（无 type 或 local）与 HTTP；只要列表中有一个 `type: "acp"` 或 `sse` 就整体报 Invalid params（`field: "mcpServers"`），且发生在会话创建/加载之前。
- 转换后通过 `client.experimental.mcp.add` 注册到会话所在目录；按会话记录已声明服务器与已注册配置，配置相同去重、变化重注册、失败回滚。
- `location.shutdown` 会清空该目录的注册记录，下一次 prompt 前 `restoreMcp` 重新注册。
:::

:::detail 目录授权、MCP 转换与恢复
- **目录授权**（`packages/cli/src/acp/directories.ts`）：
  - `parse`：`cwd` 必须绝对路径；`additionalDirectories` 必须绝对路径且不含通配符 `*` / `?`；去重、解析 Windows 路径、排除与 cwd 相同目录；非法目录在任何会话创建/加载前报 Invalid params；
  - 规则：对每个目录生成 `{ action: "external_directory", resource: join(dir, "*"), effect: "allow" }`，同时包含原路径与 `FSUtil.resolve(dir)` 两种拼写以覆盖符号链接/规范化差异；
  - `new` 放进会话 `permissions` 与 `metadata`；`load` / `resume` / `fork` 移除旧 ACP-owned 规则、保留其他用户/会话规则与其他 metadata，并把新规则放在数组最前（注释说明让其他 session 规则对相同路径保留优先级）；`session/list` 返回 metadata 中的列表。
- **MCP**（`sessions.ts`、`service.ts`）：
  - 支持类型：stdio `{ name, command, args, env }` 与 HTTP `{ type: "http", name, url, headers }`；拒绝 `type: "acp"` 与 `type: "sse"`；
  - 转换为 OpenCode 配置：local → `Mcp.LocalConfig({ type: "local", command: [command, ...args], environment: Object.fromEntries(env) })`；remote → `Mcp.RemoteConfig({ type: "remote", url, headers: Object.fromEntries(headers), oauth: false })`；
  - 注册方式：`client.experimental.mcp.add({ server: name, location: { directory: attached.cwd }, config })`；每会话 `mcpBySession` 保存已声明 servers 与已注册 `registered` 配置，深度相等则跳过、变化则重新 add（并发注册，失败回滚 `registered`）；
  - `location.shutdown` 事件清空对应目录的 `registered`，下一次 prompt 前 `restoreMcp` 重新注册；注意 MCP 服务器附加到会话所在 OpenCode location，而不是 ACP 进程内的 MCP 客户端。
:::

## 8. 并发、取消、错误与 Rust 实现

:::card 并发模型
- 每个 ACP 会话同时只允许一个 `session/prompt`（再次 prompt 返回 `Session already has an active ACP prompt: <sessionId>`）；不同会话可并发。
- 每个 turn 有独立事件订阅队列与串行 `askQueue`；`session/close` / `session/delete` 会先中断并等待活动 turn 结算再响应。
:::

:::card 取消与清理
- `session/cancel` 中断对应 turn fiber（空闲时 no-op）；`$/cancel_request` 对正在进行的 `session/prompt` 请求效果相同，返回 `cancelled` 而非 JSON-RPC 错误。
- `windDown` 让待处理 ask 走 fallback（权限 reject / 表单 cancel）、调用 `session.interrupt`，并最多等待 **5 秒**（`CancelDrainTimeout`）让事件消费 fiber 结束；超时则中断事件 fiber，用 `ACPTranslate.abandon` 标记未完成工具失败、进行中压缩取消。
:::

:::card 错误映射与脱敏
- ACP 错误映射：会话不存在、目录不匹配、非法 config/model/effort/mode/directory、InvalidRequest、未知认证方法 → `-32602 Invalid params`；`AuthRequired` → `-32000`；`ServiceFailure` / `ServerUnavailable` → `-32603 Internal error`（data 可带 `service`、`errorName`、`status`、`retryAfterMs`）。
- 未知缺陷经 `ACPError.fromUnknown` 脱敏，只保留 `errorName`，不泄露原始消息/堆栈/凭据；事件流断开或服务停止让进行中的 prompt 以 `ServerUnavailable` 失败。
:::

:::card Rust 实现与 P-WIRE
- `packages/cli-rs/crates/acp` 提供 `opencode-native acp` 的 Rust 实现，方法面与 TS 版一一对应，并用 `bun run parity:acp` 对比两者的 JSON-RPC 流量。
- 已知偏差：模型排序（provider 内 TS 按名称 `localeCompare`，Rust 保留服务端顺序）、严格 JSON 解析（lone surrogate / 超大数字 / 嵌套 > 128 层返回 -32700）、Goal 流容错（TS 遇解码错误终止整条流，Rust 只丢弃该事件）。
:::

:::detail 并发、取消、错误与双实现细节
- **Turn 并发**（`turn.ts`）：`FiberMap<string, PromptResponse, ACPError.Failure>` 以 ACP `sessionId` 为 key；同一 session 再次 `session/prompt` 返回 `ServiceFailureError("Session already has an active ACP prompt: <sessionId>")`；prompt 注册同步完成（`FiberMap.hasUnsafe` 后 `setUnsafe`），run fiber 以 uninterruptible 启动，只有 `execute` 内部与 `settle` 末尾可被中断。
- **取消**：
  - `session/cancel` notification 调 `FiberMap.remove(sessionId)` 中断 turn fiber，空闲时 no-op；即使仍在 prompt setup 或尚未被服务端接收，也返回 `cancelled` 且不提交；
  - `$/cancel_request` 通过 `ctx.signal` abort，效果同 `session/cancel`，prompt 返回 `cancelled` 而不是 JSON-RPC 错误；
  - `windDown` 标记 `cancelled` Deferred（待处理 ask 走 fallback：权限 reject / 表单 cancel，排队中 ask 不再发送），调用 `client.session.interrupt({ sessionID })`；若 turn 未 started 直接返回；等待事件消费 fiber 最多 `CancelDrainTimeout = 5 seconds`（`turn.ts:48-50`，可用 Context 覆盖）；超时中断事件 fiber 并用 `ACPTranslate.abandon` 把未完成工具标 failed（`"Cancelled"`）、进行中的压缩标 cancelled；取消中的 `session/request_permission` / `elicitation/create` 由 SDK 经 `connection.ts` 接入 cancellationSignal；
  - `session/close` / `session/delete` 在中断并等待活动 turn 结算后才响应（测试验证 prompt 先返回 cancelled，close/delete 后返回）。
- **错误分类**（`error.ts`、`client.ts`）：
  - `SessionNotFound` / `SessionDirectoryMismatch` / 非法 config/model/effort/mode/directory / `InvalidRequest` / `UnknownAuthMethod` → `-32602`；
  - `AuthRequired` → `-32000`（测试固定；来源 `provider.auth`）；
  - `ServiceFailure` / `ServerUnavailable` / `CatalogNotReady` → `-32603`（`CatalogNotReady` 归为 ServiceFailure，`errorName: "CatalogNotReady"`，其它带 `service`、`errorName`、`status`、`retryAfterMs` 等）；
  - `ClientError` 的 cause 为 HTTP TransportError 或带 cause 的 DecodeError → `ServerUnavailable`；`SessionNotFoundError`、`InvalidRequestError`、`InvalidCursorError`、`CommandNotFoundError`、`CommandExecutionError` 分别映射；其他未知错误 `Effect.die` 由边界脱敏为 `Internal service failure`，不泄露消息/堆栈/凭据；未知缺陷经 `ACPError.fromUnknown` 只留 `errorName`；事件流断开或服务停止时进行中的 prompt 报 `ServerUnavailable`（-32603，`data.errorName = "ServerUnavailable"`），后续请求也报同错。
- **断连清理**：standalone 服务子进程的 stdin 是 lease pipe，ACP 退出/被杀时 OS 关闭 pipe 使服务自行结束（即使 Effect finalizer 未跑）；handler `process.exit` 不等待 scope；会话级 `detach` 关闭 session scope、清理 MCP 状态，`release` 仅在 attached 身份匹配时移除，`location.shutdown` 清 registered MCP；ACP 进程内维护 `sessions`、`mcpBySession`、`unprompted`、catalog cache、`turns`，没有跨连接持久 registry。
- **Rust 对照**（`packages/cli-rs/crates/acp`、`packages/cli-rs/crates/cli/src/commands/acp.rs`）：结构一一对应（service / turn / sessions / connection / translate / catalog / permission / elicitation / compaction / config_option / replay / agent）；`connection.rs` 有 `MAX_MESSAGE_BYTES = 32 * 1024 * 1024`、`DRAIN_ON_EOF = 500ms`、行缓冲池（`SPARE_LINES = 8`、`SPARE_LINE_BYTES = 64 * 1024`）、`CANCEL_DRAIN_TIMEOUT = 5s`；`parity:acp`（`packages/cli-rs/parity/acp/run.ts`）跑 `packages/cli/test/acp/*.subprocess.test.ts` 并对比规范化后的 JSON-RPC transcript；偏差文档在 `packages/cli-rs/parity/deviations/C11-acp-*.md`（model-order、strict-json、goal-stream）。
- **扩展方法与行为**：
  - `_session/steering` 仅支持普通 prompt：先检查 `session.active()` 包含该 session，否则返回 `{ outcome: "promptRequired", reason: "noRunningTurn" }`；注入时 `delivery: "steer", resume: false`，不处理 slash command/compact 路由与 command/skills 字段；
  - `session/close` 可能删除服务端会话：仅当 ACP `session/new` 创建、从未 prompt 且服务端消息数为 0；其他客户端已使用则保留并只记 warning；`load` / `resume` 得到的会话不会被这样删除；
  - 32 MiB 是单条入站消息（按行）上限，超限进程以 1 退出并打印固定格式错误；`--login` 不设置 `OPENCODE_CLIENT`、不启动服务。
:::

## 9. 源码索引

:::detail 源码位置
- 对应源码：`packages/cli/src/commands/handlers/acp.ts`、`packages/cli/src/services/standalone.ts`、`packages/cli/src/acp/{agent,service,connection,capabilities,catalog,config-option,sessions,turn,translate,prompt,content,tool,permission,compaction,elicitation,child,directories,replay,client,error}.ts`
- 对照实现与测试：`packages/cli-rs/crates/acp/*`、`packages/cli-rs/crates/cli/src/commands/acp.rs`、`packages/cli/test/acp/*`、`packages/cli-rs/parity/acp/*`、`packages/cli-rs/parity/deviations/C11-acp-*.md`
- 依赖与协议：`@agentclientprotocol/sdk` 1.6.0（`packages/cli/package.json`）、`packages/cli/src/acp/agent.ts` 方法注册
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
