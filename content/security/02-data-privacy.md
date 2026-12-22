---
level: 进阶
minutes: 9
summary: 数据落盘、保留与隐私：哪些数据写到磁盘哪些地方、保留多久、什么会发给模型 Provider/MCP/遥测，以及导出脱敏和备份清理建议。
tags: [隐私, 数据, 保留, 备份, 遥测, 脱敏]
questions:
  - OpenCode 会把哪些数据写到磁盘，分别存在哪些目录和表中？
  - 工具输出、日志、Blob、快照与会话数据保留多久，怎么清理？
  - 哪些数据会离开本机（模型 Provider、MCP、WebSearch、OTLP 遥测），默认是否开启？
  - 备份、导出、共享调试输出时如何脱敏，删除数据时哪些会留哪些会被清？
source: OpenCode v2.6.7 (adc7011828)
---
# 数据落盘与隐私

:::detail 范围与源码依据
> 对照源码：OpenCode v2.6.7（`adc7011828`）。目录默认值见 [环境变量、目录与路径](open:reference-02-env-paths)，访问控制的边界见 [信任边界与访问控制](open:security-01-trust-boundaries)。
:::

## 1. 数据写在哪

:::card 核心数据库
- `<data>/opencode.db` 是权限 `0600` 的 SQLite 库，存会话历史、消息、Inbox、Job、用量与成本、权限与已保存授权、KV、凭据、环境密钥与 Blob 元数据。
- WAL 与 `-wal` / `-shm` 伴随文件同目录。
- 数据库本身不加密，保护依赖目录权限与机器账号。
:::

:::card 文件与缓存目录
- `<config>/` 存 `opencode.json(c)`、`AGENTS.md`、agents/commands/skills/plugin 等定义。
- `<data>/tool-output/` 存超长工具输出，`<data>/shell/<项目 ID>/` 只存 Shell 工具（非交互 pipe/子进程）的输出捕获，均保留 7 天；持久 PTY 终端不写输出捕获文件，回放/屏幕只在守护进程内存中。
- `<data>/blobs/<sha256>` 存内容寻址大对象；`<data>/snapshot/` 存本地回退快照；`<data>/repos/` 存引用克隆缓存。
:::

:::card 日志与服务状态
- `<data>/log/opencode-<channel>.log` 由所有进程共享追加；超过 50 MiB 每小时裁剪并保留约 25 MiB；`--print-logs` 同步到 stderr。
- `<state>/service*.json`（权限 `0600`）含服务地址、pid、服务密码与可选远程路由。
- `<state>/machine/home-key` 是机器身份私钥；`<cache>/npm/` 与 `<cache>/bin/` 存插件缓存与托管二进制。
:::

:::card 标识与非加密提醒
- `username` 用作显示名与遥测身份；`timezone` 用于调度显示与自动化时区。
- 需要强隔离时把 `data/`、`state/` 放在受控磁盘/账号下，不要让不可信本地用户可读。
:::

:::detail 数据落盘位置表
| 数据 | 位置 | 说明 |
| --- | --- | --- |
| 会话、消息、事件与投影表 | `<data>/opencode.db`（SQLite，POSIX 权限 `0600`） | 会话历史、消息、Inbox、Job、用量与成本、权限请求与已保存授权、KV、凭据（`credential` 表）、环境密钥（`env_secret` 表，启用 flag 时）、Blob 元数据等都在这个库中；WAL 日志与 `-wal` / `-shm` 伴随文件同目录。 |
| 配置与 Markdown 定义 | `<config>/`（默认 `~/.config/opencode`） | `opencode.json(c)`、`AGENTS.md`、`agents/`、`commands/`、`skills/`、`plugin/` 等；可能包含网关地址、`{env:VAR}` 引用与非敏感设置。 |
| 工具输出全文 | `<data>/tool-output/` | 超长工具输出（默认 2000 行 / 50 KiB 以上）的完整文本，文件名 `tool_<id>`，保留 7 天。 |
| Shell 输出捕获 | `<data>/shell/<项目 ID>/` | 仅 Shell 工具（非交互命令）的 `sh_*.out` 输出捕获文件，保留 7 天；不包含持久 PTY 终端。 |
| Blob 内容寻址对象 | `<data>/blobs/<sha256>` | 媒体附件与会话外部化的大对象；`blob_v2` / `blob_ref_v2` 表记录大小、MIME 与引用关系。 |
| 回退快照 | `<data>/snapshot/<项目>/<工作树哈希>/` | 用于 Undo/Redo 的 Git 快照仓库，只对本地环境且开启 `snapshots` 时存在。 |
| 引用仓库缓存 | `<data>/repos/` | 配置的 `references` 本地目录/Git 仓库克隆缓存。 |
| 日志 | `<data>/log/opencode-<channel>.log`（默认 `opencode-local.log`） | 所有进程共享追加；超过 50 MiB 每小时裁剪、保留约 25 MiB；可用 `--print-logs` 同步到 stderr。 |
| 服务发现与配置 | `<state>/service*.json`（默认 `~/.local/state/opencode/`，权限 `0600`） | 含服务地址、pid、服务密码，以及开启远程访问后的随机路由。 |
| 持久 PTY 运行时与交接 | `<state>/pty/<uuid>/`、`/tmp/opencode-pty-<uid>/`（或 `OPENCODE_PTY_SOCKET_DIR`）、`<state>/service.json.pty-handoff` | 守护进程注册文件/锁/socket（目录 `0700`、socket `0600`；Windows 命名管道 ACL）与 handoff sidecar（0600）；持久终端回放只在守护进程内存，不写入 `<data>/shell/`。 |
| 机器身份密钥 | `<state>/machine/home-key` | Ed25519 私钥种子；所有已配对远程机器都信任这把 key。 |
| 插件 npm 缓存与托管二进制 | `<cache>/npm/`、`<cache>/bin/` | 自动安装的插件包缓存与 OpenCode 管理的可执行文件。 |

- **`username` 配置**：用作对话中的显示名与遥测身份（如果启用了 OTLP 导出）；`timezone` 用于调度显示与自动化时区。
- **数据库不是加密库**：敏感的是目录访问权限与所在机器账号；需要强隔离时把 `data/`、`state/` 放在受控磁盘/账号下，不要让不可信本地用户可读。
:::

## 2. 保留、清理与删除

:::card 自动清理与保留
- 工具输出与 Shell 输出各自 `RETENTION = 7 天`，由 `FileRetention.cleanup` 扫描删除；工具输出清扫器启动扫一次、之后每小时清理。
- Blob 在会话删除时释放引用，无引用后由 5 秒周期 `reclaim` 回收；仍被引用时返回 `InUseError`。
- 进程内已完成后台任务只保留最近 25 个；持久化 `job` 行用于重启恢复与结算，通知行结算后删除。
:::

:::card 快照与日志
- 快照存于 data 目录的 Git 目录，按项目/工作树区分；关掉 `snapshots` 只阻止新捕获，不自动删除已有快照。
- 日志为单个共享文件原地裁剪：超过 50 MiB 保留约 25 MiB 尾部，不按天切分，也不自动删除整个文件。
:::

:::card 会话历史与回退
- 会话历史不自动过期；`opencode session delete <id>` 删除会话及子会话。
- `revert.commit` 删除 `seq >= boundary` 的消息、inbox 行与相关指令通知。
- 历史压缩只是切换活跃窗口，不删除完整历史。
- 开启 `sqlite_fts` 会在同一个数据库里保存会话全文搜索索引（标题、消息文本与压缩摘要），它与会话历史同级敏感；关闭 flag 不会删除索引。
:::

:::card 卸载与服务状态
- `opencode uninstall` 只移除程序与缓存（及 shell 配置和包管理器安装），保留 `data/`、`config/`、`state/`，并先停止后台服务与持久终端。
- `service.json` 在停止/卸载后保留；轮换密码会吊销配对会话与媒体票据。
:::

:::detail 保留、清理与删除表
| 数据 | 保留/清理方式 |
| --- | --- |
| 工具输出与 Shell 输出 | 各自声明 `RETENTION = 7 天`，由 `FileRetention.cleanup` 扫描删除；工具输出清扫器启动时扫一次、之后每小时清理超期文件。 |
| Blob | 会话删除时 `SessionBlob.releaseSession` 释放引用；无引用后由周期 `reclaim`（5 秒间隔）回收文件；仍被消息/inbox 引用时删除会返回 `InUseError`。 |
| 后台任务（Job） | 进程内已完成任务只保留最近 25 个；持久化 `job` 行用于重启恢复与结算，通知行结算后删除。 |
| 快照 | 保存在 data 目录的快照 Git 目录中，按项目/工作树区分；关掉 `snapshots` 只会阻止新捕获，不会自动删除已有快照。 |
| 日志 | 单个共享文件原地裁剪：超过 50 MiB 时保留约 25 MiB 的尾部（按行边界）；不会按天切分，不自动删除整个日志文件。 |
| 会话历史 | 不自动过期；`opencode session delete <id>` 删除会话及其子会话；`revert.commit` 删除 `seq >= boundary` 的消息、inbox 行与相关指令通知；历史压缩只是切换活跃窗口，不删除完整历史。开启 `sqlite_fts` 时的 FTS5 派生索引与文档表也在这个数据库里，随会话增删同步更新；关闭 flag 不删除它们（见 [会话全文搜索](open:session-04-session-search)）。 |
| 缓存与卸载 | `opencode uninstall` 只移除程序与缓存（以及 shell 配置和包管理器安装），**保留 `data/`、`config/`、`state/`**；会先停止后台服务与持久终端。 |
| 服务状态 | `service.json` 在停止/卸载后保留（卸载会停止服务但保留状态目录）；轮换密码会吊销配对会话与媒体票据。 |
:::

## 3. 发送给外部服务的数据

:::card 模型 Provider
- 每次 Step 把装配好的 system 提示词、指令源、工具定义、消息历史、工具结果与媒体附件发给所选 Provider。
- 原生压缩 checkpoint 也包含提供商生成的状态。
- 选择哪个 Provider/网关，就等于把这些内容交给谁；敏感上下文用受控网关或本地模型。
:::

:::card MCP 与搜索抓取
- 工具调用参数会发给对应的本地或远程 MCP 服务器；返回结果、资源与说明进入上下文。
- local MCP 是本地子进程，以你的用户身份运行；remote MCP 经网络通信并可能使用 OAuth 凭据。
- WebSearch / WebFetch 请求发给配置的搜索提供方或目标 URL；`websearch.use` 策略可限制可用提供方。
:::

:::card 模型目录与遥测
- 默认从 models.dev 刷新目录（TTL 5 分钟，写 KV 缓存，失败保留旧数据）；可用 `OPENCODE_MODELS_PATH` / `OPENCODE_MODELS_URL` / `OPENCODE_DISABLE_MODELS_FETCH=1` 避免外联。
- OTLP 遥测默认关闭，只有设置 `OTEL_EXPORTER_OTLP_ENDPOINT` 才导出日志与追踪到收集器；初始化失败回退本地日志。
:::

:::card 会话分享与远程配对
- `share` 字段保留在 schema 中，但 2.6.x 核心已不再消费（会话分享已移除），不会自动上传会话。
- `pair --remote` 通过 OpenTunnel 把本地服务暴露到互联网，端到端加密且仍需服务密码；可用 `experimental.server.pair: deny` 关闭。
:::

:::detail 外部数据流动细节
- **模型 Provider**：每次 Step 会把 [请求解剖](open:02-request-assembly) 中装配好的 system 提示词、指令源、工具定义、消息历史、工具结果与媒体附件发给所选 Provider；原生压缩 checkpoint 也包含提供商生成的状态。选择哪个 Provider/网关，就等于把这些内容交给谁；涉及敏感上下文时使用受控网关或本地模型。
- **MCP 服务器**：工具调用参数会发给对应的本地或远程 MCP 服务器；MCP 返回的工具结果、资源与说明会进入上下文。local MCP 是本地子进程（以你的用户身份运行），remote MCP 会经网络通信并可能使用 OAuth 凭据。
- **WebSearch / WebFetch**：搜索/抓取请求发给配置的搜索提供方或目标 URL；`websearch.use` 策略可以限制可用提供方。
- **模型目录**：默认会从 models.dev 刷新目录（TTL 5 分钟，写 KV 缓存，失败保留旧数据）；断网或受限环境可用 `OPENCODE_MODELS_PATH` / `OPENCODE_MODELS_URL` / `OPENCODE_DISABLE_MODELS_FETCH=1` 避免外联。
- **OTLP 遥测（默认关闭）**：只有设置 `OTEL_EXPORTER_OTLP_ENDPOINT` 时才会导出日志与追踪到该收集器（`OTEL_EXPORTER_OTLP_HEADERS` 可带鉴权头，`OTEL_RESOURCE_ATTRIBUTES` 会作为资源属性）；未设置时日志只写本地文件。初始化失败会回退到本地日志层。
- **会话分享（`share`）**：字段保留在 schema 中，但 2.6.x 核心已不再消费（会话分享能力已移除），不会把会话自动上传到分享服务。
- **远程配对**：`pair --remote` 会把本地服务经 OpenTunnel 暴露到互联网（端到端加密，仍需服务密码）；这是对网络出口边界的显式改变，只在需要时开启并可用 `experimental.server.pair: deny` 策略关闭。
:::

## 4. 导出、共享与脱敏边界

:::card 导出命令
- `opencode session export [session]` 导出会话 JSON；加 `--sanitize` 脱敏转录与文件数据，适合分享排障素材。
- `opencode auth export [target]` 会输出含密钥的凭据 JSON；`auth import` 可重新导入；只在受控环境使用。
- `opencode debug config` 按字段名与含凭据 URL 打码为 `***`，`headers` 值全部打码，但仍应检查后分享。
:::

:::card 环境密钥与日志
- 开启 `env_secrets` 后密钥只写保存、API 只返回摘要；运行时注入 Shell 与工具环境，输出中的密钥值替换为 `[REDACTED:<NAME>]`。
- 日志可能含错误信息、工具调用摘要、路径与事件元数据；`debug heap-dump` 是内存快照，可能包含会话与凭据；都按敏感文件处理。
:::

:::card 会话导出与 Provider 边界
- 本地摘要可移植，但 assistant 的 provider 专属状态只在同模型同凭据时重放。
- 导出的会话 JSON 仍包含完整消息与工具结果，分享前先 `--sanitize` 并人工检查。
:::

:::detail 导出与脱敏细节
- **`opencode session export [session]`**：导出会话 JSON；加 `--sanitize` 会脱敏转录与文件数据，适合分享排障素材。
- **`opencode auth export [target]`**：**会输出含密钥的凭据 JSON**；`auth import` 可重新导入；只在受控环境使用，不要贴进工单或聊天。
- **`opencode debug config`**：输出前按字段名（api_key / secret / password / token / authorization / cookie / credential / private_key）与含凭据 URL 打码为 `***`；`headers` 字段的值全部打码；但它反映的是生效配置，仍应检查后分享。
- **环境密钥脱敏**：开启 `env_secrets` flag 后，密钥只写保存、API 只返回摘要；运行时注入 Shell 与工具环境，并把输出中出现的密钥值（长度 ≥6 及其 base64 / base64url / JSON 转义 / URL 编码变体）替换为 `[REDACTED:<NAME>]`。
- **日志与调试输出**：日志文件可能包含错误信息、工具调用摘要、路径与事件元数据；`opencode debug heap-dump` 是服务进程内存快照，可能包含会话与凭据数据；两者都按敏感文件处理。
- **会话导出与 Provider 边界**：本地摘要可移植，但 assistant 的 provider 专属状态只在同模型同凭据时重放；导出的会话 JSON 仍包含完整消息与工具结果，分享前先 `--sanitize` 并人工检查。
:::

## 5. 备份、迁移与清理建议

:::card 备份
- 需要保留会话与配置时，备份 `<config>/` 与 `<data>/opencode.db`（先停服务，或一并备份 `-wal`、`-shm`）。
- 按需备份 `<data>/blobs/`、`<data>/snapshot/`。
- `<state>/service*.json` 与 `<state>/machine/home-key` 是本机身份/运行状态，按需保留并注意保密。
:::

:::card 迁移到另一台机器
- 复制配置与数据库即可恢复本地摘要与设置。
- Provider 凭据在数据库内会随迁移复制，请加密传输并确认目标机器磁盘权限。
- 机器身份密钥迁移后原有远程机器仍信任同一 home，应按敏感密钥保管。
:::

:::card 选择性清理
- 删除会话用 `opencode session delete <id>`（连带子会话）；无引用 Blob 会在 5 秒回收周期内删除。
- 删除凭据用 `opencode auth logout` / `opencode mcp logout` / `auth switch`。
- 清理全部本地数据：停服务后删除 `<data>/` 与 `<cache>/`，保留 `<config>/`；删除 `<state>/` 会丢失服务发现与机器身份。
- 关闭远程面：`opencode service set remote false`、轮换密码、撤销配对设备，或 `experimental.server.pair: deny` 永久关闭。
:::

:::card 持续加固
- 把 `data/`、`state/` 放在仅当前用户可读的路径。
- 定期清理不再需要的会话导出与堆快照。
- 确认没有误开 `OTEL_EXPORTER_OTLP_ENDPOINT`。
:::

:::detail 备份、迁移与清理细节
- **备份**：需要保留会话与配置时，备份 `<config>/` 与 `<data>/opencode.db`（先停止服务，确保 WAL 已合并/一并备份 `-wal`、`-shm`），以及确实需要的 `<data>/blobs/`、`<data>/snapshot/`；`<state>/service*.json`、`<state>/machine/home-key` 属于本机身份/运行状态，按需保留且注意保密。
- **迁移到另一台机器**：复制配置与数据库即可恢复本地摘要与设置；Provider 凭据在数据库内会随迁移复制，请加密传输并确认目标机器磁盘权限；机器身份密钥迁移后原有远程机器仍信任同一 home，但应按敏感密钥保管。
- **选择性清理**：
  - 删除某会话：`opencode session delete <id>`（连带子会话）；无引用 Blob 会在 5 秒回收周期内删除。
  - 删除凭据：`opencode auth logout` / `opencode mcp logout` / `auth switch`；数据库中的旧凭据随集成或凭据删除。
  - 清理全部本地数据：停止服务（`opencode service stop`）后删除 `<data>/`（数据库、日志、Blob、工具输出、快照）与 `<cache>/`；想保留配置则不动 `<config>/`；`<state>/` 删除后会丢失服务发现与机器身份。
  - 关闭远程面：`opencode service set remote false`（或删除远程配置）、轮换密码、撤销配对设备，并可用 `experimental.server.pair: deny` 永久关闭。
- **持续加固**：把 `data/`、`state/` 放在仅当前用户可读的路径；定期清理不再需要的会话导出与堆快照；确认没有误开 `OTEL_EXPORTER_OTLP_ENDPOINT`。
:::

## 6. 源码索引

:::detail 源码位置
- 路径与保留：`packages/util/src/global.ts`、`packages/cli/src/database-path.ts`、`packages/core/src/tool-output.ts`、`packages/core/src/shell.ts`、`packages/core/src/file-retention.ts`、`packages/core/src/blob-store.ts`、`packages/core/src/snapshot.ts`、`packages/util/src/observability/logging.ts`
- 数据库与会话：`packages/core/src/database/*`、`packages/core/src/session/projector.ts`、`packages/core/src/session/blob.ts`、`packages/core/src/session/revert.ts`、`packages/core/src/kv.ts`
- 凭据、密钥与导出：`packages/core/src/credential.ts`、`packages/core/src/env-secret.ts`、`packages/core/src/env-secret/redact.ts`、`packages/cli/src/commands/handlers/auth/*`、`packages/cli/src/commands/handlers/session/*`、`packages/cli/src/commands/handlers/debug/*`
- 网络出口与遥测：`packages/util/src/observability/otlp.ts`、`packages/core/src/models-dev/*`、`packages/server/src/remote-access.ts`、`packages/cli/src/services/remote-tunnel.ts`
:::
