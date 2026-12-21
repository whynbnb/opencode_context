---
level: 进阶
minutes: 10
summary: HTTP API 与 SDK 速查：33 个 HttpApiGroup 与常用路径、鉴权与调用入口、@opencode/client 与 @opencode/sdk 的最小示例。
tags: [HTTP API, OpenAPI, SDK, Client, SSE]
questions:
  - HTTP API 一共有多少路径与操作，常用的接口分布在哪些路径前缀下？
  - 本地服务的鉴权方式和调试调用入口是什么？
  - 怎样用 @opencode/client 或 @opencode/sdk 发请求、开会话？
  - OpenAPI 与各语言客户端是如何从同一份定义生成的？
source: OpenCode v2.6.7 (adc7011828)
---
# HTTP API 与 SDK 速查

:::detail 范围与源码依据
> 对照源码：OpenCode v2.6.7（`adc7011828`）。权威定义在 `packages/protocol/src/api.ts` 与 `packages/protocol/openapi.json`；客户端生成与调用方式见 `packages/client` 与 `packages/sdk`。
:::

## 1. 分组与规模

:::card 规模数字
- `HttpApi.make("server")` 组合 **33 个 `HttpApiGroup`**。
- `openapi.json` 共 **175 条路径、217 个操作**。
- **79 条路径在 `/api/experimental` 下**（共 101 个操作），配对另含 `/auth/connect/{code}`。
:::

:::card 操作 ID 与兼容
- 操作 id 采用 `组.动作` 形式，如 `session.prompt`、`model.list`。
- 实验性路由挂在 `experimental.*` 命名空间下。
- 旧路径保留 `deprecatedClientPaths` 别名直到下一个小版本。
:::

:::card 33 个分组标签
- 覆盖 `session`、`permission`、`model`、`provider`、`config`、`pty`、`event` 等分组。
- 另有 `integration`、`credential`、`mcp`、`plugin`、`worktree`、`debug`、`experimental` 等。
- 部分逻辑分组（如消息接口）归在 `session` 标签下。
:::

:::detail 规模与标签列表
- `HttpApi.make("server")` 组合 **33 个 `HttpApiGroup`**；`openapi.json` 共 **175 条路径、217 个操作**，其中 **79 条路径在 `/api/experimental` 下**（该前缀下共 101 个操作），其余路径都从 `/api/...` 开始（配对连接另含 `/auth/connect/{code}`）。
- 操作 id 采用 `组.动作` 形式，例如 `session.prompt`、`permission.request.list`、`model.list`、`config.get`、`event.subscribe`；实验性路由挂在 `experimental.*` 命名空间下，旧路径保留 `deprecatedClientPaths` 别名直到下一个小版本。
- OpenAPI 的 33 个标签（与源码 `HttpApiGroup` 一一对应）：`session`、`permission`、`integration`、`persistentPty`、`mcp`、`generate`、`pty`、`filesystem`、`vcs`、`credential`、`shell`、`plugin`、`worktree`、`server`、`debug`、`config`、`location`、`agent`、`model`、`voice`、`provider`、`project`、`websearch`、`form`、`command`、`skill`、`rpc`、`event`、`reference`、`migration`、`usage`、`flag`、`experimental`（部分逻辑分组如消息接口归在 `session` 标签下）。
:::

## 2. 常用路由域速查

:::card 会话与事件
- `/api/session`：列表、创建、获取、删除、fork、切换 Agent/模型、prompt、command、shell、compact 等。
- `/api/permission/...`、`/api/form`、`/api/event`：权限、表单与 SSE 事件流。
:::

:::card 模型与配置
- `/api/model`、`/api/provider`、`/api/agent`、`/api/config`。
- 代表操作：`model.list`、`provider.list`、`agent.list`、`config.get`。
:::

:::card 文件与终端
- `/api/fs`、`/api/shell`、`/api/pty`、`/api/vcs`、`/api/worktree`。
- 覆盖文件读写查找、Shell 创建、PTY 更新、版本控制与工作树创建。
:::

:::card 集成、调试与实验
- `/api/integration`、`/api/credential`、`/api/mcp`、`/api/plugin` 管理集成与扩展。
- `/api/info`、`/api/pair`、`/api/debug` 提供服务与调试接口。
- `/api/experimental/...` 收纳统计、持久终端、上下文用量、生成等实验能力。
:::

:::card 中间件与缓存
- Session 级路由校验 Location 与 Session 归属；Location 级路由用 `location[directory]` 指定目录。
- `/api/config`、`/api/model` 等带弱 `ETag` 与 `no-cache`，`If-None-Match` 命中返回 304。
:::

:::detail 路由域完整表与说明
| 域 | 典型路径前缀 | 代表性操作 |
| --- | --- | --- |
| 会话与消息 | `/api/session`、`/api/session/{sessionID}/...` | `session.list` / `session.create` / `session.get` / `session.remove` / `session.update` / `session.fork` / `session.switchAgent` / `session.switchModel` / `session.prompt` / `session.command` / `session.shell` / `session.compact` / `session.revert.*` / `session.context` / `session.diff` / `session.inbox.*` / `session.interrupt` / `session.view` |
| 权限、表单与事件 | `/api/permission/...`、`/api/session/{sessionID}/permission`、`/api/form`、`/api/event` | `permission.request.list`、`permission.saved.list`、`session.permission.reply`、`event.subscribe`（SSE 事件流） |
| 模型与 Provider | `/api/model`、`/api/provider`、`/api/agent`、`/api/config` | `model.list`、`model.default`、`provider.list`、`provider.get`、`agent.list`、`config.get`、`config.shells` |
| 文件、终端与版本控制 | `/api/fs`、`/api/shell`、`/api/pty`、`/api/vcs`、`/api/worktree` | `fs.read` / `fs.list` / `fs.find`、`shell.create` / `shell.remove`、`pty.create` / `pty.update`（含 `/api/pty/:ptyID/connect-token` 与 WebSocket `/api/pty/:ptyID/connect`）、`vcs.status` / `vcs.diff` / `vcs.init`、`worktree.create`；持久 PTY 在 `/api/experimental/persistent-pty/*`，详见 [PTY 与持久终端](open:server-03-pty) |
| 集成、凭据与扩展 | `/api/integration`、`/api/credential`、`/api/mcp`、`/api/plugin` | `integration.list` / `integration.connect.*`、`credential.create` / `credential.remove`、`mcp.list`、`plugin.list` / `plugin.check` / `plugin.update`、`plugin.gui`（v2.6.6 起支持 `include=files` 与 `revision` 条件返回 GUI 文件包） |
| 服务与调试 | `/api/info`、`/api/pair`、`/auth/connect/{code}`、`/api/debug` | `server.info`、`server.pair`、`server.connect`、`debug.heapDump`、`debug.location.list` |
| 实验性能力 | `/api/experimental/...` | 统计与导入导出、持久终端、会话上下文用量（`experimental.session.contextUsage`）、MCP 增删改与连接、配置更新、生成（文本/图片/语音）、语音会话、usage limits 等 |

- **路由中间件**：Session 级路由通过 `sessionLocationMiddleware` 校验 Location 与 Session 归属；Location 级路由通过深层查询参数 `location[directory]` 指定目录（个别接口使用普通 `directory` 参数）。
- **缓存校验**（v2.6.4）：`/api/config`、`/api/config/shell`、`/api/model`、`/api/provider`、`/api/agent`、`/api/skill`、`/api/project`、`/api/location` 等缓冲 JSON `GET/HEAD`（≤ 2 MiB）带弱 `ETag` 与 `Cache-Control: no-cache`，`If-None-Match` 命中返回 304。详见 [HTTP API、事件流与 SDK](open:server-01-http-api-events-sdk)。
:::

## 3. 鉴权与调用方式

:::card 服务发现
- 本地服务把 `{ id, version, url, pid, password? }` 写入 state 目录的 `service.json`。
- 默认位于 `~/.local/state/opencode/service.json`。
- 也可用 `--server <url>` 指向远程或手动启动的服务。
:::

:::card 密码与认证
- 设置密码后要求 HTTP Basic，用户名固定为 `opencode`。
- 密码来自 `service.json`、`OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD` 或 `opencode service set password`。
- 媒体 URL 使用 1 小时短期票据；配对 Cookie 在密码轮换后失效。
:::

:::card 调试与进程内调用
- `opencode api` 可按操作 id 或 `METHOD path` 直接调用服务。
- 开启 `opencode_api` flag 时，Code Mode 可用 `fetch("opencode:///api/...")` 调用同一套 API。
- 进程内调用自动带鉴权并按 `opencode api` 等价校验路径。
:::

:::detail 服务发现、鉴权与 CLI 示例
- **服务发现**：本地服务把 `{ id, version, url, pid, password? }` 写入 state 目录的 `service.json`（默认 `~/.local/state/opencode/service.json`），客户端据此找到地址；也可用 `--server <url>` 指向远程或手动启动的服务。
- **密码与 Basic 认证**：服务设置密码后要求 HTTP Basic（用户名固定 `opencode`，密码来自 `service.json`、`OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD` 或 `opencode service set password`）；媒体文件 URL 用独立的短期票据（1 小时）鉴权。配对会话 Cookie 由密码派生签名，密码轮换即失效。
- **CLI 调试入口**：

```bash
# 按 OpenAPI 操作 id 调用（建议先 opencode serve 或让后台服务运行）
opencode api server.info
opencode api session.list --param location[directory]=/workspace
opencode api session.create --data '{"location":{"directory":"/workspace"}}'
opencode api GET /api/model --header 'Accept: application/json'
```

- **Code Mode 进程内调用**：开启 `opencode_api` flag（本地或 dev 构建可用）时，Code Mode 脚本可用 `fetch("opencode:///api/...")` 调用同一套 API，自动带鉴权并按 `opencode api` 等价校验路径。
:::

## 4. SDK 与内嵌宿主

:::card @opencode/client
- Promise + fetch 的生成客户端，零 Effect 依赖，覆盖全部 HTTP 分组。
- `@opencode/client/effect` 是 Effect 版客户端。
- 通过 `OpenCode.make({ baseUrl, ... })` 创建客户端。
:::

:::card @opencode/sdk
- 进程内宿主：内存中执行完整 HTTP 路由，不监听端口、无网络跳数。
- Promise API 与 `@opencode/client` 使用相同的值、错误、请求选项与流。
- 默认数据库在内存中；传入 `database.path` 可在重启后恢复会话。
:::

:::card 插件与选项
- SDK 插件可通过 `OpenCode.create({ plugins: [...] })` 传入或之后注册。
- `instances` 可按会话元数据为同一目录下的会话选择不同插件实例。
- `ClientOptions` 为 `{ baseUrl, fetch?, headers? }`，请求级可传 `signal`、`headers` 与 `onActivity`。
:::

:::detail SDK 示例与选项说明
**`@opencode/client`（Promise + fetch）**：零 Effect 依赖的生成客户端，覆盖全部 HTTP 分组；`@opencode/client/effect` 是 Effect 版客户端。常用入口：

```ts
import { OpenCode } from "@opencode/client"

const client = OpenCode.make({
  baseUrl: "http://127.0.0.1:4096",
  // 服务设置了密码时：headers: { Authorization: `Basic ${btoa("opencode:" + password)}` }
})
const info = await client.server.info()
const models = await client.model.list()
// 事件流：client.event.subscribe(...)（AsyncIterable）
```

**`@opencode/sdk`（进程内宿主）**：在内存中执行 Server 组装的完整 HTTP 路由，不监听端口、不增加网络跳数；Promise API 与 `@opencode/client` 使用相同的值、错误、请求选项和 `AsyncIterable` 流。`@opencode/sdk/effect` 提供 Effect 原生 API，`@opencode/sdk/workerd` 用于 Durable Object 入口。

```ts
import { OpenCode } from "@opencode/sdk"

await using opencode = await OpenCode.create({
  // 默认数据库在内存中；传入持久路径可在重启后恢复会话
  database: { path: "./sessions.db" },
})

const session = await opencode.sessions.create({
  location: { directory: "/workspace" },
})
await opencode.sessions.prompt({ sessionID: session.id, text: "Review the changes" })
```

- **SDK 插件**：`OpenCode.create({ plugins: [plugin] })` 传入已导入的 Promise 插件，或之后 `await opencode.plugin(plugin)` 注册；`instances` 可按会话元数据为同一目录下的不同会话选择不同插件实例（见 `packages/sdk/README.md`）。
- **客户端选项**：`ClientOptions` 为 `{ baseUrl, fetch?, headers? }`；请求级可传 `signal`、`headers` 与 `onActivity`（SSE 每个数据块与 keepalive 注释回调）。`@opencode/client` 的 `OpenCode.make()` 返回 Promise 客户端，`client.rpc` 与 `client.event` 为扩展接口。
:::

## 5. 生成链路与一致性

:::card 唯一事实来源
- Server 的 `HttpApi` 由协议层统一定义。
- OpenAPI 与所有代码生成都基于它。
- `httpapi-codegen` 生成客户端、Rust 类型与插件类型声明。
:::

:::card 一致性检查
- `check:generated` 重新生成并检查 `git diff --exit-code`，防止产物漂移。
- Effect 运行时导入 Protocol 投影的 client-local 定义，并有等价性测试。
- OpenAPI 路径/操作计数（175 / 217）是版本回归信号。
:::

:::detail 生成链路与一致性说明
- **唯一事实来源**：Server 的具体 `HttpApi` 通过 `packages/protocol/src/api.ts` 定义，OpenAPI 文档与代码生成都基于它；`httpapi-codegen` 生成 `@opencode/client` 的 Promise/Effect 客户端、`cli-rs` 的 Rust 类型与客户端、`@opencode/plugin` 的 operations 与类型声明。
- **生成等价性检查**：`client` 包的 `check:generated` 会重新生成并 `git diff --exit-code`，防止提交产物漂移；Effect 运行时导入由 Protocol 投影出的 client-local 定义，并有等价性测试防止传输层漂移。
- **OpenAPI 计数是本仓库的回归信号**：`packages/protocol/openapi.json` 的路径/操作计数（175 / 217）在版本差异模块中按 tag 跟踪，见 [版本差异](open:versions-01-overview)。
:::

## 6. 源码索引

:::detail 源码位置
- API 定义与错误：`packages/protocol/src/api.ts`、`packages/protocol/src/groups/*`、`packages/protocol/src/errors.ts`、`packages/protocol/openapi.json`
- 生成器：`packages/httpapi-codegen/*`、`packages/protocol/script/*`
- 客户端：`packages/client/src/promise/*`、`packages/client/src/effect/*`、`packages/client/src/promise/generated/*`
- 内嵌宿主：`packages/sdk/src/*`、`packages/sdk/README.md`
- CLI 调用入口：`packages/cli/src/commands/handlers/api.ts`、`packages/cli/src/services/server-connection.ts`
:::
