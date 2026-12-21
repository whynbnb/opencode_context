---
level: 进阶
minutes: 7
summary: 分层依赖、HttpApi 协议、OpenAPI/客户端生成、鉴权与 SSE 事件流。
tags: [Server, Protocol, SDK, SSE, 鉴权]
questions:
  - Server、Protocol、Client、SDK 之间是什么依赖关系？
  - HTTP API 有多少接口，客户端代码是怎么生成的？
  - /api/event 事件流的语义和限制是什么？
  - 本地服务如何鉴权、客户端如何发现它？
source: OpenCode v2.6.7 (adc7011828)
---
# HTTP API、事件流与 SDK

:::detail 范围与源码依据
> 对应源码：`AGENTS.md`（依赖方向规则）、`packages/protocol/src/{api,client,groups/*}.ts`、`packages/protocol/script/generate-openapi.ts`、`packages/server/src/{routes,handlers.ts,event-feed,auth,pairing,api}.ts`、`packages/client/src/*`、`packages/sdk/src/index.ts`、`packages/util/src/effect`、`packages/cli/src/commands/commands.ts`

服务端是 OpenCode 2.x 的单一事实来源：所有客户端（TUI、Desktop、CLI、Web、插件 SDK）都通过同一个 HTTP/SSE API 与核心交互。协议用 Effect 的 `HttpApi` 以 Schema 定义一次，OpenAPI 文档与多种语言的客户端都由它生成，避免手写接口漂移。
:::

## 1. 分层与依赖方向

:::card 依赖方向
- 根 `AGENTS.md` 规定严格包依赖：Protocol 依赖 Schema；Server 依赖 Protocol 与 Core。
- Client 运行时代码只依赖 Schema 与 Protocol，绝不依赖 Core / Server。
- SDK 组合 Client、Core、Server，供嵌入与一体化使用。
:::

:::card 各层职责与生成约束
- Protocol 描述接口形状与中间件占位；Server 注入具体实现与 Core 服务图。
- Client 生成 Promise/Effect 两套 API 及绑定；SDK 导出入口供外部程序调用。
- 改公共 HttpApi 后必须运行客户端生成，同步 TS 与 Rust 客户端，勿手改生成文件。
:::

:::detail 依赖方向图与各层职责
根 `AGENTS.md` 规定了严格的包依赖方向：

```text
Schema
  ├─▶ Protocol ─┐
  └─▶ Core ─────┼─▶ Server
                │
Client 运行时代码只依赖 Schema + Protocol（绝不依赖 Core / Server）
SDK 组合 Client、Core、Server（供嵌入与一体化使用）
```

- **Protocol** 只描述 HTTP 接口形状（路径、参数、请求/响应 Schema、错误）与中间件占位，不依赖 Core 的服务实现。
- **Server** 把 Protocol 的中间件替换为具体的 Location / SessionLocation / Authorization 实现，并注入 Core 的服务图（`createRoutes` 里那一长串 `*node`）。
- **Client**（`@opencode/client`）从同一份 `ClientApi` 生成 Promise 与 Effect 两套 API、Solid 绑定、服务发现与 RPC 封装。
- **SDK**（`@opencode/sdk`）导出 `OpenCode`、`Tool`、`ClientError` 与事件类型，让外部程序可以把服务端当库来用或直接调用客户端。

改公共 Protocol/Server HttpApi 后必须运行 `packages/client` 的 `bun run generate`，同步生成 TS 与 Rust 客户端文件（生成文件不要手改）。
:::

## 2. 一份定义，多处生成

:::card API 规模
- `protocol/src/api.ts` 用 `HttpApi.make("server")` 组合 33 个 `HttpApiGroup`。
- v2.6.7 OpenAPI 仍含 175 条路径、217 个操作、33 个标签，其中 79 条路径（101 个操作）在实验命名空间下。
:::

:::card 生成链路
- OpenAPI 由 `OpenApi.fromApi` 生成，CI 检查生成文件是否过期。
- `httpapi-codegen` 生成客户端、Rust 类型、插件操作与类型定义。
- 操作 id 形如 `session.prompt`，路径统一在 `/api/...`，session 级路由校验归属。
:::

:::card 调试入口
- CLI `opencode api` 可直接对运行中的服务发请求。
- Code Mode 开启 `opencode_api` 时，脚本可用 `fetch("opencode:///api/...")` 进程内调用同一套 API。
:::

:::detail OpenAPI、客户端生成、命名约定与调试入口
`protocol/src/api.ts` 用 `HttpApi.make("server")` 组合 33 个 `HttpApiGroup`：`session`、`message`、`permission`、`agent`、`model`、`provider`、`config`、`mcp`、`plugin`、`command`、`skill`、`fs`、`shell`、`pty`、`worktree`、`vcs`、`project`、`event`、`experimental` 等；v2.6.7 的 `openapi.json` 包含 **175 条路径、217 个操作**（其中 79 条路径 / 101 个操作在 `/api/experimental` 下），与 v2.6.0 持平；v2.6.6 仅扩展 `plugin.gui` 的 `include=files`/`revision` 查询与 `Plugin.GuiBundle.files/filesError`，计数未变。

- **OpenAPI 生成**：`protocol/script/generate-openapi.ts` 调用 `OpenApi.fromApi(ClientApi)`，整理参数描述并稳定字段顺序后用 prettier 写出 `packages/protocol/openapi.json`；`bun run check:generated` 在 CI 检查是否过期。
- **客户端生成**：`httpapi-codegen` 从 `ClientApi` 生成 `packages/client/src/promise/generated`、`effect/generated`、`cli-rs` 的 Rust 类型与客户端、`plugin` 的 operations 与类型定义等。实验性路由统一挂在 `client.experimental.*` 命名空间下；旧路径保留 `deprecatedClientPaths` 别名直到下一个小版本。
- **命名约定**：操作 id 形如 `session.prompt`、`permission.request.list`、`event.subscribe`；HTTP 路径统一在 `/api/...`，session 级路由带中间件校验 Location 与 Session 归属（`sessionLocationMiddleware`），Location 级路由通过深层查询参数 `location[directory]` 指定目录（个别接口另有普通的 `directory` 查询参数）。
- **调试入口**：CLI 的 `opencode api <operation | method path>` 可以直接对运行中的服务发请求（带 `--data`、`--header`、`--param`），文档来自 OpenAPI；Code Mode 开启 `opencode_api` flag 时，脚本还能用 `fetch("opencode:///api/...")` 在进程内调用同一套 API（已自动带上鉴权，调用按 `opencode api` 等价校验）。
:::

## 3. 鉴权、配对与本地服务发现

:::card 鉴权与配对
- 设置服务密码后要求 HTTP Basic 认证，比较使用 SHA-256 + `timingSafeEqual`。
- 配对会话 cookie 有效期 400 天，密码轮换即全部失效。
- 媒体文件使用短期票据（1 小时），不能当会话凭证；配对码一次性、TTL 5 分钟。
:::

:::card 服务发现与远程策略
- 服务启动后把连接信息写入 XDG state 目录的 `service.json`（其他通道带通道后缀）。
- 客户端据此发现或拉起服务，校验版本并处理重启/停机。
- 配对、已配对设备、跨机器连接与远程隧道可被策略关闭。
:::

:::card 中间件与缓存校验
- 中间件处理 Schema 错误、未预期异常、CORS 与请求追踪（脱敏查询凭据）。
- v2.6.4 起对配置/模型/agent 等缓冲 JSON GET/HEAD 生成弱 ETag 与 304。
:::

:::detail 鉴权、配对、服务发现、中间件与 ETag
- **服务密码**：`ServerAuth` 的配置是 `{ password?, username: "opencode" }`；设置密码后要求 HTTP Basic 认证，密码比较先做 SHA-256 再用 `timingSafeEqual` 防时序侧信道。密码可来自配置目录的 `service.json`（`opencode service set password` 写入）或环境变量。
- **会话 Cookie / 文件票据**：配对会话 cookie 用密码派生的 HMAC 签名，有效期 400 天（RFC 6265bis 上限），密码轮换即全部失效；媒体文件 URL 用单独 key 的短期票据（`FILE_TICKET_TTL_SECONDS = 3600`），绑定到具体文件路径，不能当会话凭证。
- **配对码**：`ServerPairing.issue()` 生成 16 字节随机码，缓存 TTL 5 分钟且一次性消费，用于浏览器/桌面/另一台机器安全地拿到长期会话。
- **远程访问与策略**：`experimental.server.pair` 策略可关闭配对、已配对设备、跨机器连接与远程隧道；`remote-access.ts` / `browser-tunnel.ts` 管理隧道与浏览器流。
- **服务发现**：本地服务启动后把 `{ id, version, url, pid, password? }` 写进 XDG state 目录的 `service.json`（`~/.local/state/opencode/service.json`，`XDG_STATE_HOME` 可覆盖；`latest` / `dev` / `beta` / `next` 通道用 `service.json`，其它通道用 `service-<channel>.json`）；`Client.Service.discover / ensure / stop` 据此找到或拉起服务，校验版本兼容性并处理重启/停机（SIGTERM 后最多等 10 秒，再留 1.5 秒刷日志）。
- **中间件**：除鉴权外还有 `schema-error`（把 Schema 解码错误规范成 API 错误）、`defect-response`（未预期异常统一响应）、CORS（允许本地/Web 客户端，并暴露 `etag` 与 `vary`）、`request-tracing`（记录请求目标并脱敏 URL 查询里的凭据）、`request-site` 等。
- **HTTP 缓存校验**（`middleware/etag.ts`，v2.6.4）：对 `/api/config`、`/api/config/shell`、`/api/model`、`/api/provider`、`/api/agent`、`/api/skill`、`/api/project`、`/api/location` 的缓冲 JSON `GET` / `HEAD`（≤ 2 MiB）生成弱 `ETag: W/"<sha256-base64url>"`、`Cache-Control: no-cache` 与 `Vary: Accept-Encoding, Authorization, X-OpenCode-Directory`；`If-None-Match` 命中返回 304，且 304 跳过压缩。
:::

## 4. `/api/event`：SSE 事件流

:::card 订阅与帧格式
- 通过 `GET /api/event` 订阅，可用 `types` 过滤事件类型。
- 连接建立后先发 `server.connected` 并带随机 stream id。
- 不带 `types` 时接收所有公开事件；`Space.Event` 只发给按 space 订阅的流。
:::

:::card 背压与语义
- 每个订阅者一个容量 4096 的 dropping 队列，溢出则失败断开。
- 事件流是 volatile 契约：断线期间事件不补发，需要断点续传应重新拉取 REST 或用持久事件表。
:::

:::card 压缩、保持与扩展
- 仅在客户端显式接受 gzip 时逐帧压缩 200 事件流。
- 本地服务 keepAliveTimeout 60 秒、headersTimeout 65 秒。
- 扩展可向指定流注入事件，失败只影响对应事件或作用域。
:::

:::detail SSE 示例、订阅范围、背压、压缩与事件来源
`event-feed.ts` 把总线上的公开事件编码成 Server-Sent Events：

```text
GET /api/event?types=session.message.updated,permission.asked
Accept: text/event-stream

event 帧格式：data: {"id":"…","type":"…","created":…,"location":…,"data":{…}}\n\n
连接建立后先发：{ "type": "server.connected", "data": { "stream": "<随机 stream id>" } }
```

- **订阅范围**：不带 `types` 时接收所有公开事件（`EventManifest.ServerDefinitions` + 插件 `rpc.*` 事件 + `server.connected`）；带 `types` 时只接收指定类型（初始的 `server.connected` 仍会发送）。`Space.Event` 只发给按 space 订阅的流，不经过总线，插件看不到。
- **背压与语义**：每个订阅者一个容量 `SubscriberCapacity = 4096` 的 dropping 队列；队列溢出时该订阅以 `SubscriberOverflowError` 失败并断开。事件流是 **volatile** 契约：断线期间的事件不会补发（需要断点续传的客户端应重新拉取 REST 状态或用持久化事件表）。
- **流压缩**（v2.6.4）：仅当客户端**显式**接受 `gzip`（不接受 `*` 或仅 `br`）时，`GET /api/event` 的 200 事件流用 gzip level 6 + `Z_SYNC_FLUSH` 逐帧压缩，保留 `Cache-Control: no-transform` 并追加 `Vary: Accept-Encoding`。
- **连接保持**（v2.6.4）：本地 HTTP 服务的 `keepAliveTimeout = 60s`、`headersTimeout = 65s`（此前用运行时默认 5s）；客户端对陈旧的 `GET` / `HEAD` 连接在收到 EOF 时重试。
- **扩展**：`EventFeed.Extension.open(streamID, send)` 允许向某条流注入事件；扩展编码失败只丢该事件，不影响主流程，扩展 `open` 失败会关闭其作用域并记日志。
- **事件来源**：Core 的 `Bus` 同时承载持久事件（分配聚合 seq 并在同一事务投影；服务开启 `events.persist` 时还写 `event` 表载荷行，见 [事件流与投影](open:session-01-event-store)）与短暂事件（只通知，如流式 delta、`permission.asked/replied`、`session.usage.updated`）；`EventManifest` 决定哪些事件对外可见，日志里只记录少数配置/目录变更事件。
:::

## 5. 服务端 handler 的典型形态

:::card Handler 模式
- Handler 通过 `HttpApiBuilder.group` 读取 Core 服务并调用领域方法。
- 通过 `response()` / `locationErrors` 映射领域结果与标签化错误。
- HTTP 层只做参数解析、归属校验与错误映射，业务规则全在 Core。
:::

:::detail Handler 的典型形态
以权限为例（`server/src/handlers/permission.ts`），handler 是 `HttpApiBuilder.group(Api, "server.permission", handlers => …)`：读取 `Permission.Service`、`Session.Service` 等 Core 服务，调用领域方法，再通过 `response()` / `locationErrors` 把领域结果与标签化错误映射成协议响应。会话、消息、模型、MCP、插件等所有 handler 都是同一模式——**HTTP 层只做参数解析、归属校验与错误映射，业务规则全部在 Core 服务里**，因此 CLI、TUI、桌面端、测试与插件拿到的语义完全一致。v2.6.5 起 `session.permission.list` 在 Location 没有 live 实例时直接返回空数组，不启动空闲 Location（客户端会轮询整棵子代理树，含已删除 worktree）；v2.6.6 起 `plugin.gui` 接受 `include=files` 与 `revision` 查询，按条件返回 GUI 插件文件包。
:::

## 6. 事件流与客户端的关系

:::card 实时更新与排查
- 客户端订阅事件流获取权限、会话状态与消息增量，再用 REST 拉取完整数据。
- 持久事件决定历史，短暂事件只负责通知；排查 UI 不同步先看公开事件清单。
:::

:::detail 事件流与客户端的关系
客户端启动时订阅 `/api/event` 获取权限请求、会话状态、消息增量等实时更新，再用 REST 拉取完整数据。理解 `Bus` 的公开事件清单（`packages/schema/src/event-manifest.ts`）是排查"UI 状态不同步"的关键：持久事件决定历史，短暂事件只负责通知。客户端的其他形态（TUI、Desktop、CLI、自动化）见下一章 [客户端、自动化与运行形态](open:server-02-clients-automation-runtime)。
:::

## 7. 源码索引

:::detail 源码位置
- 对应源码：`AGENTS.md`、`packages/protocol/src/{api,client,groups/*}.ts`、`packages/protocol/script/generate-openapi.ts`、`packages/server/src/{routes,handlers.ts,event-feed,auth,pairing,api}.ts`、`packages/client/src/*`、`packages/sdk/src/index.ts`、`packages/util/src/effect`、`packages/cli/src/commands/commands.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
