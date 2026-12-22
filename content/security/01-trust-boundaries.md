---
level: 进阶
minutes: 11
summary: 信任边界与访问控制总览：本地服务鉴权、配对与远程访问、CORS、远程机器、工具权限、密钥凭据脱敏、插件/MCP 信任边界与加固清单。
tags: [安全, 信任边界, 鉴权, 配对, 权限, 密钥]
questions:
  - 本地后台服务默认监听哪里、怎么鉴权？密码、会话 Cookie、媒体票据与配对码各有多久有效期？
  - 远程访问、配对设备与远程机器分别受哪些开关和策略控制？
  - 哪些边界由权限引擎兜底，哪些地方只是依赖用户判断（如 --auto、插件与 MCP）？
  - 密钥、凭据和配置在磁盘或输出里如何被保护与脱敏？
source: OpenCode v2.6.7 (adc7011828)
---
# 信任边界与访问控制

:::detail 范围与源码依据
> 对照源码：OpenCode v2.6.7（`adc7011828`）。本章把分散在服务、工具、会话与配置模块中的安全机制串成一张信任边界图，细节点击链接回原章节；数据落盘与隐私见下一章 [数据落盘与隐私](open:security-02-data-privacy)。
:::

## 1. 资产与信任边界总览

:::card 本地服务与远程访问
- 本地 HTTP 服务默认只监听回环地址，靠 Basic 认证、会话 Cookie / 媒体票据与 CORS 白名单保护。
- 远程访问需 `pair` 一次性配对；`--remote` 需显式同意，`experimental.server.pair` 策略可整体关闭。
- 远程机器用携带 home Ed25519 公钥与一次性 join secret 的加入串自证，不复用服务密码。
:::

:::card 工具与扩展边界
- 模型工具调用经过权限引擎（allow / ask / deny）、外部目录边界、密钥脱敏与组织策略。
- 插件在 OpenCode 进程内运行，npm 自动安装会执行代码；`plugin.use` / `mcp.use` 策略可拒绝。
- MCP OAuth 凭据存入凭据表。
:::

:::card 外部数据出口
- 装配好的上下文会发送给你选择的模型 Provider、MCP 与搜索服务。
- `OTEL_*` 遥测默认关闭，只有显式配置才导出。
:::

:::card 一句话结论
- 网络边界靠默认回环 + 密码 + 一次性配对 + 策略。
- 工具边界靠权限规则 + 组织策略；扩展边界靠明确授权与策略拒绝。
- 模型输出本身不被信任。
:::

:::detail 信任边界全景表
| 边界 | 一侧是什么 | 另一侧是什么 | 主要控制 |
| --- | --- | --- | --- |
| 本地 HTTP 服务 | TUI / Desktop / CLI / SDK 客户端 | `opencode serve --service` 后台服务 | 默认只监听 `127.0.0.1`；Basic 认证 + 会话 Cookie / 媒体票据；CORS 白名单 |
| 远程与配对 | 浏览器、手机、另一台设备 | 本地服务（可经隧道暴露） | `opencode pair` 一次性配对码；`--remote` 需显式同意；`experimental.server.pair` 策略可整体关闭 |
| 远程机器 | 本机（home） | 用加入串连接的 worker 机器 | 加入串携带 home Ed25519 公钥与一次性 join secret；链路握手自证，不复用服务密码 |
| 模型工具调用 | 模型的工具请求 | 本地文件 / Shell / 网络 | 权限引擎（allow / ask / deny）、外部目录边界、密钥脱敏与组织策略 |
| 扩展进程 | 插件与 MCP 服务器 | OpenCode 进程与你的环境 | 插件进程内运行、npm 自动安装会执行代码；`plugin.use` / `mcp.use` 策略可拒绝；MCP OAuth 凭据入凭据表 |
| 外部数据出口 | 装配好的上下文 | 模型 Provider / MCP / WebSearch | 由你选择的 Provider、MCP 与搜索服务接收；`OTEL_*` 遥测默认关闭（显式配置才导出） |

- 一眼结论：**网络边界靠“默认回环 + 密码 + 一次性配对 + 策略”，工具边界靠“权限规则 + 组织策略”，扩展边界靠“明确授权与策略拒绝”，模型输出本身不被信任。**
:::

## 2. 本地服务的鉴权

:::card 默认监听与服务密码
- 后台服务与 `serve` 默认主机为 `127.0.0.1`；端口按通道派生（`latest`/`dev`/`beta`/`next` 为 `49374`，`local` 为 `49375`）。
- 服务启动时总有密码：取配置或随机生成 32 字节；`opencode service set password` 可写入配置。
- Basic 用户名固定 `opencode`，服务端先 SHA-256 再 `timingSafeEqual` 比较；未认证返回 401。
:::

:::card 发现文件与配对会话
- `service.json`（或 `service-<channel>.json`）位于 state 目录，权限 `0600`，含密码，等同本地服务凭据。
- 一次性配对码由 16 字节随机数生成，TTL 5 分钟且只能消费一次。
- 配对会话 Cookie 由服务密码经 HMAC-SHA256 派生签名，`Max-Age` 400 天；轮换密码会让所有已配对会话与媒体票据立刻失效。
:::

:::card 短期票据
- 媒体与文件 URL 用独立 key 签名、绑定具体路径、TTL 3600 秒的票据，不能当会话凭证，密码轮换同样失效。
- WebSocket 升级（PTY、持久 PTY、MCP 客户端、浏览器流隧道）使用一次性、60 秒 TTL 专用票据（`x-opencode-ticket: 1` + Origin 校验签发），避免把密码放进 URL；PTY 终端 API 不经过 Shell 工具权限引擎。
:::

:::card 令牌与重定向
- `auth_token` 查询参数与 Basic 头都会解析为凭据。
- 日志中间件对请求目标脱敏，避免查询中的凭据落日志。
:::

:::detail 本地服务鉴权机制表
| 项 | 机制 |
| --- | --- |
| 默认监听 | 后台服务与 `serve` 默认主机为 `127.0.0.1`；后台服务默认端口按通道派生（`latest`/`dev`/`beta`/`next` 为 `49374`，`local` 为 `49375`，其它通道在 10000–59999 哈希派生），`serve` 未指定时使用配置值或由系统分配；可用 `service set hostname/port` 或 `serve --hostname/--port` 修改。 |
| 服务密码 | 服务启动时总有密码：服务模式取 `service.json` 的 `password`，否则随机生成 32 字节 base64url；前台/standalone 取 `OPENCODE_PASSWORD`（兼容 `OPENCODE_SERVER_PASSWORD`），没有则随机生成。`opencode service set password` 可写入配置，`--stdio` 会从继承环境里删除密码变量。 |
| Basic 认证 | 用户名固定 `opencode`；服务端先 SHA-256 再 `timingSafeEqual` 比较，防时序侧信道；未认证返回 401 `UnauthorizedError`。 |
| 服务发现文件 | `service.json`（或 `service-<channel>.json`）位于 state 目录，含 `url`、`pid`、`password?`，写入权限为 `0600`；拿到它等价于拿到本地服务凭据，应按敏感文件保护。 |
| 配对会话 | 浏览器/设备用一次性配对码换取会话 Cookie；Cookie 由服务密码经 HMAC-SHA256 派生签名，`Max-Age` 400 天（RFC 6265bis 上限）；**轮换密码会让所有已配对会话与媒体票据立刻失效**。 |
| 配对码 | `ServerPairing.issue()` 生成 16 字节随机码，缓存 TTL **5 分钟**且只能消费一次；`opencode pair` 打印一次性链接（`--remote` 走远程隧道，`--url` 指定外部地址）。 |
| 媒体与文件票据 | 媒体文件 URL 无法带 Header，改用独立 key 签名、绑定到具体路径、TTL **3600 秒**的短期票据；不能当会话凭证，密码轮换同样失效。 |
| WebSocket 升级票据 | PTY、持久 PTY、MCP 客户端与浏览器流隧道等 WebSocket 升级路径用一次性、TTL 60 秒的专用票据（`crypto.randomUUID()`，容量 10,000，`Cache.invalidateWhen` 原子消费）通过 `authorization` 中间件；普通 PTY 绑定 `ptyID + directory + workspaceID`，持久 PTY 仅绑定 `ptyID`；签发需 `x-opencode-ticket: 1` 触发 CORS 预检并校验 Origin，升级 handler 再校验一次 Origin。 |

- 中间件顺序与鉴权豁免路径见 `packages/server/src/middleware/authorization.ts`；隧道/机器链路的 WebSocket 握手在各自处理器内校验自己的票据或密钥。
- **令牌与重定向**：`auth_token` 查询参数与 Basic 头都会被解析为凭据；日志中间件会对请求目标做脱敏，避免查询中的凭据落日志（见 [鉴权与本地服务发现](open:server-01-http-api-events-sdk)）。
:::

## 3. 远程访问、配对与远程机器

:::card 局域网暴露
- `opencode service set hostname 0.0.0.0`（或 `serve --hostname`）会让服务监听所有网卡。
- 非回环暴露前先设置服务密码，优先用 `ssh -L` 端口转发或配对，而不是直接共享密码。
:::

:::card 远程隧道
- `opencode pair --remote` 通过 OpenTunnel 暴露服务，首次需交互确认或显式 `-y/--yes`。
- 流量端到端加密，访问仍需服务密码；路由子域随机不可猜。
- `service.json` 中的 `remote.route` 与密码同等敏感，`service get` 安全视图会隐藏它。
:::

:::card 策略总闸与远程机器
- `experimental.server.pair: deny` 在同意提示与建隧道前拒绝配对，服务端对非回环及配对会话请求返回 403 并阻止隧道。
- `opencode machine add <name>` 打印一次性 `ocjoin_` 加入串，带 home Ed25519 公钥、可选 reach/过期时间与 join secret。
- 机器链路加密（Noise 握手、定期 rekey），不携带也不接受服务密码；`<state>/machine/home-key` 丢失不会自动重建。
:::

:::detail 远程访问与远程机器细节
- **局域网暴露**：`opencode service set hostname 0.0.0.0`（或 `serve --hostname`）会让服务监听所有网卡；`opencode pair` 在本机回环地址时会提示用 `ssh -L` 端口转发或显式设置 hostname。非回环暴露时应先设置服务密码，并用配对而不是直接共享密码。
- **远程隧道**：`opencode pair --remote` 通过 OpenTunnel 暴露服务，首次需要交互确认或非交互环境显式 `-y/--yes`；提示明确写明“会暴露到互联网、流量端到端加密、访问仍需服务密码”。路由子域是随机且不可猜的（证书为通配符，随机路由避免地址被枚举）；`service.json` 中保存的 `remote.route` 与密码同等敏感，`service get` 的安全视图会隐藏它。
- **策略总闸**：托管（或普通）配置里的 `policies` 动作 `experimental.server.pair` 设为 `deny` 时：`pair` / 远程访问在进入同意提示、建隧道前就被拒绝；服务端 `RemoteAccess` 中间件对来自非回环地址的请求以及携带配对会话的请求返回 403，并阻止隧道启动。
- **远程机器**：`opencode machine add <name>` 打印一次性加入串（`ocjoin_` 前缀），其中带 home 的 Ed25519 公钥、可选 reach/过期时间与首次连接的 join secret；worker 链路是加密的（Noise 握手、定期 rekey），连接建立时自己的握手证明已配对密钥或有效 join secret，**不携带也不接受服务密码**。home 的身份私钥在 `<state>/machine/home-key`，一旦丢失/损坏不会被自动替换（报错信息强调所有已配对机器都信任这把 key）。机器 `experimental.machines` 是实验性功能，需 `OPENCODE_FLAGS=machines` 或配置开启；`opencode pair` 的 `--remote` 与机器访问都受服务端鉴权与策略约束。
- 相关机制细节：服务发现与配对见 [鉴权与本地服务发现](open:server-01-http-api-events-sdk)，机器/终端/自动化见 [客户端、自动化与运行形态](open:server-02-clients-automation-runtime)。
:::

## 4. 浏览器与 CORS 边界

:::card 默认 Origin 白名单
- 默认允许 `http://localhost:*`、`http://127.0.0.1:*`、`oc://renderer*`、`tauri://localhost`、`http(s)://tauri.localhost`、`*.opencode.ai` 的 HTTPS 子域与同 Host 来源。
- 其它来源需通过 `serve --cors <origin>` 或服务配置 `cors` 加入白名单。
:::

:::card CORS 不是鉴权
- 中间件暴露 `etag` 与 `vary` 以便浏览器缓存校验。
- CORS 只控制浏览器能否跨域读取响应，不能替代鉴权。
- WebSocket 升级处理器校验 Origin 并依赖专用票据，自定义 Header 强制预检。
:::

:::detail 浏览器边界细节
- **默认允许的 Origin**：`http://localhost:*`、`http://127.0.0.1:*`、`oc://renderer*`、`tauri://localhost`、`http(s)://tauri.localhost`、`*.opencode.ai` 的 HTTPS 子域，以及同 Host 的 Origin；其它来源必须通过 `serve --cors <origin>`（可重复）或服务配置 `cors` 加入白名单。
- **CORS 响应头**：中间件暴露 `etag` 与 `vary` 以便浏览器端缓存校验（v2.6.4 弱 ETag/304）；CORS 只控制浏览器能否跨域读取响应，**不能替代鉴权**。
- **WebSocket 跨站防护**：PTY、MCP、浏览器隧道等升级处理器会校验 Origin（`isAllowedRequestOrigin`）并依赖专用票据；自定义 Header `x-opencode-ticket: 1` 强制预检，阻止跨站页面直接开终端。带票据的 connect URL 在预路由与 `authorization` 中间件中豁免凭据检查，由 handler 原子消费票据；无票据仍需正常认证，RemoteAccess `pair: deny` 同样覆盖 PTY/WS。
- **PTY 终端 API 的边界**：普通 PTY / 持久 PTY 的创建终端接口只受服务认证、票据/Origin 与 RemoteAccess 策略保护，**不经过**模型 `shell` 工具的权限引擎；任何持有服务凭证或有效票据的客户端都可以直接 spawn 终端命令。终端输出/回放/snapshot 也不经过 `EnvSecret.redactor` 脱敏（仅 `shell` 工具输出在 `env_secrets` 开启时脱敏），详见 [PTY 与持久终端](open:server-03-pty)。
- **MCP OAuth 与 GUI 插件边界**：MCP OAuth 仅对与目标服务器**同源**的请求携带该服务器配置的 `headers`（`init.headers` 覆盖配置头，跨源不发送，`oauth.ts` `loggedFetch`，v2.6.5）；GUI 插件 `plugin.gui?include=files` 只读本地插件目录，受 `realpath` containment、忽略 `.git/node_modules/target`、UTF-8 fatal 解码与深度 16 / 512 文件 / 单文件 2 MiB / 总计 16 MiB 限制，超限返回 `filesError`；本地 GUI 插件目录由 watcher 监听（忽略 `.git/node_modules/target`）以触发 `plugin.updated`。
:::

## 5. 工具权限与审批

:::card 默认态与匹配顺序
- 没有任何规则匹配时默认 `ask`；找不到 Agent 时退化为全体 `deny`；合并多个资源时只要一个 `deny` 就拒绝。
- 层叠顺序为默认 → agent 权限 → 会话权限，**最后匹配者生效**；想收紧就把具体规则写在后面。
:::

:::card 已保存授权与组织策略
- `always` 只把 `ask` 变成 `allow`，永远不能推翻 `deny`；含通配符/凭据的 URL 不保存模式。
- 托管 `policies` 先于一切求值；`tool.use: deny` 直接阻止调用，`experimental.tool.auto: deny` 强制每次询问，`experimental.permission.save: deny` 关闭保存授权。
:::

:::card 不可解析命令与目录
- 无法解析的 Shell 命令不猜测：存在任何 `shell` 的 `deny` 规则则直接 `UnverifiableError`，否则请求 `external_directory: *` 与原始命令，且不能被“Allow always”记住。
- 项目外访问先问 `external_directory`；扫描 home 跳过系统/私人目录。
:::

:::card 无人值守与 --auto
- 无人值守时 `ask` 必须被显式 `Unattended` 规则允许，否则直接拒绝；`metadata.required` 请求直接拒绝。
- `--auto`（别名 `--yolo`、`--dangerously-skip-permissions`）批准所有未被显式拒绝的权限，但不会越过 `deny` 或组织策略。
- 插件 `permission.evaluate` 钩子可在询问前修改 effect/message。
:::

:::detail 权限引擎的安全边界要点
完整求值与数据结构见 [Shell 与权限引擎](open:tools-02-shell-permissions)，这里只列决定“安全边界是否成立”的要点：

- **默认不自动放行**：没有任何规则匹配时默认效果是 `ask`；找不到 Agent 时退化为全体 `deny`；多个资源合并时只要一个 `deny` 就拒绝。
- **最后匹配者生效**：层叠顺序为默认 → agent 权限 → 会话权限（顶层 `permissions` 追加在 agent 规则之后）；想收紧就把具体规则写在后面。
- **已保存授权只放宽询问**：`always` 只会把 `ask` 变成 `allow`，永远不能推翻 `deny`；含通配符/凭据的 URL 不会保存模式，web URL 只保存 origin 与 `origin/*`。
- **组织策略优先且不可覆盖**：`policies`（托管来源）先于一切求值；`tool.use` 的 `deny` 直接阻止调用；`experimental.tool.auto: deny` 强制每次询问；`experimental.permission.save: deny` 关闭保存与重放授权；`provider.use` / `mcp.use` / `plugin.use` / `skill.use` / `integration.*` / `websearch.use` 按资源生效。
- **无法解析的 Shell 命令**：不猜测；若策略中存在任何 `shell` 的 `deny` 规则则直接拒绝（`UnverifiableError`），否则请求 `external_directory: *` 与整条原始命令，且**不能被“Allow always”记住**。
- **外部目录与受保护目录**：项目外访问先问 `external_directory`；扫描 home 时跳过系统/私人目录（macOS 的 Documents/Downloads/Desktop 等、Windows 的 AppData/OneDrive 等）。
- **无人值守（自动化）**：没有人在场时 `ask` 必须被显式 `Unattended` 规则允许，否则直接拒绝并提示“没人能批准”；`metadata.required` 的请求在无人值守下直接拒绝。
- **`--auto` 的风险**：`--auto`（隐藏别名 `--yolo`、`--dangerously-skip-permissions`）会批准所有**未被显式拒绝**的权限，包括外部目录、写文件、执行命令与网络请求；它不会越过 `deny` 规则或组织策略。只在隔离环境、可信任务或沙箱里使用。
- **插件可改写求值**：`permission.evaluate` 钩子能在询问前修改 effect/message；这属于受信任插件的能力，详见下一节。
:::

## 6. 密钥、凭据与脱敏

:::card 凭据与身份
- Provider / Integration 凭据存于 SQLite `credential` 表（JSON 文本），数据库打开时收紧为 `0600`。
- OAuth 刷新串行化并跨进程加锁；同一集成只有一个激活凭据；切换模型或凭据会让旧原生压缩 checkpoint 不可重放。
- Identity 可跨集成共享；切换身份等价于切换凭据。
:::

:::card 环境密钥脱敏
- `env_secrets` flag 开启后密钥只写存储于 `env_secret` 表，API 只返回摘要；保留名禁止写入。
- 运行时注入 Shell 环境，输出中长度 ≥6 的密钥及其编码变体替换为 `[REDACTED:<NAME>]`。
:::

:::card 配置、服务秘密与机器密钥
- 推荐用 `/connect` 或 `{env:VAR}` 而非明文；`{env:VAR}` 缺失时变空串不报错。
- `opencode debug config` 按字段名与含凭据 URL 打码为 `***`，且不用于实际请求。
- `service.json` 以 `0600` 写入并含服务密码；`service get` 隐藏远程路由；机器身份密钥丢失不会自动重建。
:::

:::card 导出与日志
- `opencode auth export` 明文输出含密钥的凭据 JSON；`session export --sanitize` 可脱敏；`debug heap-dump` 应按敏感文件处理。
- 日志默认只写本地文件；OTLP 遥测需显式设置 `OTEL_EXPORTER_OTLP_ENDPOINT`，初始化失败回退本地日志。
:::

:::detail 密钥与凭据保护表
| 数据 | 存放位置与保护 |
| --- | --- |
| Provider / Integration 凭据 | SQLite `credential` 表（`value` 为 JSON 文本：key、OAuth refresh/access、external 引用）；数据库文件打开时收紧为 `0600`；OAuth 刷新串行化并跨进程加锁；同一集成只有一个激活凭据；切换模型或凭据会让旧的原生压缩 checkpoint 不可重放。 |
| 身份 Identity | 可被多个集成共享的 OIDC/OAuth 身份；凭据归 identity 的集成所有，切换身份等价于切换凭据。 |
| 环境密钥（`env_secrets` flag） | 只写存储于 `env_secret` 表，API 只返回摘要、从不记录值；保留名（`PATH`、`HOME`、`LD_PRELOAD`、`OPENCODE_SESSION_ID`、`OPENCODE_PASSWORD`、`OPENCODE_FLAGS`、`OPENCODE_CONFIG` 等）禁止写入；运行时注入 Shell 环境（项目级覆盖全局级），并用缓存的正则把输出中长度 ≥6 的密钥及其 base64 / URL 编码等变体替换为 `[REDACTED:<NAME>]`，覆盖当前与近期轮换/删除的密钥。 |
| 配置文件里的密钥 | 推荐用 `/connect` 或 `{env:VAR}` 而不是明文写进 `opencode.jsonc`；注意 `{env:VAR}` 缺失时变空串不报错。`opencode debug config` 的输出会按字段名（api_key / secret / password / token / authorization / cookie / credential / private_key）与含凭据 URL 打码为 `***`，且不用于实际请求。 |
| 服务密码与远程路由 | `service.json` 以 `0600` 写入 state 目录，含服务密码；`service get` 安全输出会隐藏远程路由。 |
| 机器身份密钥 | `<state>/machine/home-key`（32 字节 Ed25519 seed）；丢失不会自动重建，别随数据目录随意外泄。 |
| 导出 | `opencode auth export` 会**明文输出含密钥的凭据 JSON**；`opencode session export --sanitize` 可脱敏转录与文件数据；`opencode debug heap-dump` 是内存快照，包含运行期数据，应按敏感文件处理。 |

- 日志默认只写本地文件；**OTLP 遥测是显式 opt-in**：只有设置 `OTEL_EXPORTER_OTLP_ENDPOINT`（可配 `OTEL_EXPORTER_OTLP_HEADERS`、`OTEL_RESOURCE_ATTRIBUTES`）才会把日志/追踪导出到外部收集器，且初始化失败会回退本地日志。
:::

## 7. 扩展与外部内容的信任边界

:::card 插件完全受信
- 插件在 OpenCode 进程内运行，可注册 transform 修改注册表、监听钩子、读写插件 KV。
- 从 npm 或 Git 自动安装的插件会执行包代码，本地插件目录会被 watcher 热加载。
- 组织可用 `plugin.use` 拒绝特定目标；部分受保护条目移除操作不会卸载。
:::

:::card MCP 服务器
- 本地 MCP 是以你的用户身份启动的子进程；remote MCP 会收到工具参数与调用上下文。
- 工具结果与 MCP 说明进入模型上下文，可影响模型行为。
- MCP OAuth 凭据存入全局凭据表并关联 integration；`mcp.use` / `integration.*` 策略可限制使用。
:::

:::card 外部内容不是权限边界
- `AGENTS.md`、`SKILL.md`、MCP 说明、网页与工具输出都可能包含提示注入。
- 是否读文件、执行命令、访问外部目录由权限引擎与组织策略决定，不由模型决定。
- 不要把 `deny` 换成 `allow` 来“让任务更顺”。
:::

:::card Code Mode 与 Provider 出口
- `opencode_api` 是 localOnly flag，开启后 Code Mode 可调用进程内服务，校验与权限等同 `opencode api`。
- Code Mode 受权限规则约束，但不是独立系统沙箱。
- 每次请求都会把装配好的上下文交给所选 Provider；敏感内容应使用受控网关或本地模型。
:::

:::detail 扩展与外部内容细节
- **插件 = 完全受信代码**：插件在 OpenCode 进程内运行，可注册 transform 修改 Agent/工具/Provider/模型注册表、监听请求与工具钩子、读写插件 KV 存储；从 npm 或 Git 自动安装的插件会执行包代码，本地插件目录会被 watcher 热加载。只安装可信插件；组织可用 `plugin.use` 策略拒绝特定目标；`opencode.provider.opencode` 与 `opencode.config.policy` 在 guarded 集合中，移除操作不会卸载它们。加载与钩子机制见 [插件扩展与 MCP](open:extend-02-plugins-mcp)。
- **MCP 服务器**：本地 MCP 是以你的用户身份启动的子进程，remote MCP 会收到工具参数与调用上下文；工具结果和 MCP 说明进入模型上下文，可影响模型行为。MCP OAuth 凭据存入全局凭据表并关联 integration；`mcp.use` / `integration.*` 策略可限制使用。配置与连接生命周期见 [插件扩展与 MCP](open:extend-02-plugins-mcp)。
- **提示词与外部内容不是权限边界**：`AGENTS.md`、指令文件、`SKILL.md`、MCP 说明、网页/工具输出都可能包含对抗性内容（提示注入）；是否读取文件、执行命令、访问外部目录由权限引擎与组织策略决定，而不是由模型决定，所以不要把 `deny` 换成 `allow` 来“让任务更顺”。
- **Code Mode 与本地 API**：`opencode_api` 是 localOnly flag（仅 local/dev 构建可用），开启后 Code Mode 脚本可 `fetch("opencode:///api/...")` 调进程内服务，仍按与 `opencode api` 等价的校验与权限；普通 Code Mode 工具调用同样受权限规则约束，但不是单独的系统沙箱。
- **模型 Provider 收到的数据**：一次请求会把装配好的 system、指令、历史消息、工具结果与媒体发给所选 Provider（见 [请求解剖](open:02-request-assembly)）；选择哪个 Provider 就是把这份上下文交给谁，涉及敏感内容时应使用受控网关/本地模型或缩小上下文。
:::

## 8. 加固清单

:::card 网络与远程访问
- 保持服务监听 `127.0.0.1`；确需局域网/远程访问时先设置服务密码。
- 优先用 `ssh -L` 转发或 `pair --remote` + 一次性配对，不直接共享密码。
- 组织内用 `experimental.server.pair: deny` 关闭远程配对与隧道。
:::

:::card 权限与凭据
- 谨慎使用 `--auto` / `--yolo`；为敏感命令、目录、Provider 与 MCP 写显式 `deny` 规则。
- 用托管来源的 `policies` 下发不可被项目覆盖的底线。
- 凭据用 `/connect`、`{env:VAR}` 或 `env_secrets` 只写存储；定期检查凭据，泄漏后轮换密码。
:::

:::card 扩展与敏感文件
- 只安装可信插件与 MCP，用 `plugin.use`、`mcp.use`、`integration.connect`、`provider.use` 限制来源。
- 把 `data/`、`state/service*.json`、`state/machine/home-key`、`config/` 当作敏感目录。
- 共享日志/调试输出/堆快照/会话导出前先脱敏；确认未设置 `OTEL_EXPORTER_OTLP_ENDPOINT`。
:::

:::detail 加固清单原文
- 保持服务监听 `127.0.0.1`；确需局域网/远程访问时先设置服务密码，优先用 `ssh -L` 转发或 `pair --remote` + 一次性配对，不直接共享密码；组织内用 `experimental.server.pair: deny` 策略关闭远程配对与隧道。
- 谨慎使用 `--auto` / `--yolo`；为敏感命令、目录、Provider 与 MCP 写显式 `deny` 规则，并用托管来源的 `policies` 下发不可被项目覆盖的底线。
- 凭据用 `/connect`、`{env:VAR}` 或（开启 `env_secrets` 后）只写密钥存储；定期 `opencode auth list` / API 检查已保存凭据与授权，轮换泄漏密码（同时吊销所有配对会话与媒体票据）。
- 只安装可信插件与 MCP；用 `plugin.use`、`mcp.use`、`integration.connect`、`provider.use` 策略限制来源。
- 把 `data/`、`state/service*.json`、`state/machine/home-key`、`config/` 当作敏感目录保护；共享日志/配置调试输出/堆快照或会话导出前先脱敏；确认未设置 `OTEL_EXPORTER_OTLP_ENDPOINT` 除非确实需要外部遥测。
:::

## 9. 源码索引

:::detail 源码位置
- 鉴权与配对：`packages/server/src/auth.ts`、`packages/server/src/middleware/authorization.ts`、`packages/server/src/cors.ts`、`packages/server/src/remote-access.ts`、`packages/cli/src/services/service-config.ts`、`packages/cli/src/commands/handlers/pair.ts`、`packages/cli/src/services/remote-tunnel.ts`
- 权限与策略：`packages/core/src/permission.ts`、`packages/core/src/permission/*`、`packages/core/src/managed-policy.ts`、`packages/core/src/shell/permissions.ts`
- 密钥与凭据：`packages/core/src/credential.ts`、`packages/core/src/integration.ts`、`packages/core/src/env-secret.ts`、`packages/core/src/env-secret/redact.ts`、`packages/cli/src/commands/handlers/debug/redact.ts`
- 机器链路：`packages/core/src/machine/{identity,join,link,noise,mux}.ts`、`packages/server/src/handlers/machine.ts`
- 扩展与遥测：`packages/core/src/plugin/*`、`packages/plugin/src/effect/plugin.ts`、`packages/util/src/observability/{logging,otlp}.ts`
:::
