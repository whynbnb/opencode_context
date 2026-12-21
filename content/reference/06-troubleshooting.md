---
level: 进阶
minutes: 12
summary: 按现象梳理的故障排查手册：日志与诊断命令入口，覆盖启动、配置、模型、权限、上下文压缩、会话回退、扩展、HTTP/SSE 与升级问题。
tags: [排障, 故障, 日志, 调试, 常见坑]
questions:
  - 遇到问题先看哪里：日志、debug 命令和路径在哪？
  - 配置不生效、模型不可用、权限被拒、压缩失败、MCP 连不上分别怎么排查？
  - 哪些现象其实不是 bug，而是规则顺序或设计取舍？
source: OpenCode v2.6.7 (adc7011828)
---
# 故障排查：症状、诊断与处理

:::detail 范围与源码依据
> 对照源码：OpenCode v2.6.7（`adc7011828`）。本章把分散在各模块的排错要点按“现象 → 原因 → 诊断/处理”重新梳理，并链回展开机制；命令与参数细节见 [CLI 命令速查](open:reference-03-cli)，路径与环境变量见 [环境变量、目录与路径](open:reference-02-env-paths)。
:::

## 1. 日志与诊断入口

:::card 路径与诊断命令
- `opencode debug paths` 查看 data / config / state / cache / log / db 等真实位置。
- `opencode debug config` 看配置来源与生效值；`opencode debug agents` 看 Agent。
- `opencode api` 直接验证服务返回与错误类型。
:::

:::card 日志位置与输出
- 共享日志在 `<data>/log/opencode-local.log`（非 local 通道为 `opencode.log`）。
- 超过 50 MiB 每小时裁剪一次；`--print-logs` 或 `OPENCODE_PRINT_LOGS=1` 同时写 stderr。
- `OPENCODE_LOG_LEVEL=DEBUG` 提高日志级别（默认 `INFO`）。
:::

:::card 定位与搜索
- 用 `opencode service status` 看后台服务；卡死或内存异常用 `opencode debug heap-dump`。
- 不确定配置键或报错在哪一章时，用顶部「全站搜索」或 `Ctrl/⌘+K`。
- 先分清层次：模型看 §4/§6，权限看 §5，配置看 §3，连接看 §2，扩展看 §8，API 看 §9。
:::

:::detail 日志与诊断入口完整表
| 入口 | 看什么 |
| --- | --- |
| `opencode debug paths` | data / config / state / cache / tmp / bin / log / repos / db 的真实位置。 |
| `<data>/log/opencode-local.log`（非 local 通道为 `opencode.log`） | 共享日志文件；配置解码失败、观察器、MCP、服务启动失败等大多只写这里。超过 50 MiB 每小时裁剪一次。 |
| `--print-logs` 或 `OPENCODE_PRINT_LOGS=1` | 把日志同时写到 stderr；后台服务日志需 `--standalone` 才能直接看到。 |
| `OPENCODE_LOG_LEVEL=DEBUG` | 提高日志级别（默认 `INFO`），例如定位 MCP 晚到响应、观察器与 Skill 跳过原因。 |
| `opencode debug config` | 列出已加载的配置文档/目录条目与路径（含生效值）；配置归一化诊断写入服务日志。 |
| `opencode debug agents` | 列出当前全部 Agent（含来源与隐藏状态），确认自定义 Agent 是否被加载。 |
| `opencode service status` / `opencode debug heap-dump` | 后台服务状态与地址；卡死或内存异常时由运行中的服务生成堆快照（默认写入日志目录）。 |
| `opencode api <operationId \| METHOD path>` | 直接对运行中的服务发请求，验证返回与错误类型（例如 `server.info`、`session.list`）。 |

- **全站搜索**：不确定哪个章节提到某个配置键或报错时，用页面顶部「全站搜索」或 `Ctrl/⌘+K` 搜正文（例如 `OPENCODE_CONFIG_CONTENT`、`keepEnds`）。
- **先分清层次**：模型请求失败看 §4 与 §6，权限看 §5，配置来源看 §3，服务连通性看 §2，扩展看 §8，API/客户端看 §9。
:::

## 2. 启动、服务与连接

:::card 密码与 401
- 显式 `--server` 或已设密码的后台服务需要密码。
- 设置 `OPENCODE_PASSWORD`（兼容名 `OPENCODE_SERVER_PASSWORD`），或在服务端写入 `service.json`。
:::

:::card 服务状态与地址
- `opencode service status` 停止时打印 `stopped`；`opencode service restart` 重启。
- 查看 `<data>/log`；`opencode debug paths state` 确认 `service.json` 路径。
- `--standalone` 通过私有 `serve --stdio --port 0` 子进程绕过后台服务复现问题（stdin 租约，不共享后台服务）。
:::

:::card 版本、配对与残留进程
- 版本不兼容时运行 `opencode upgrade` 或 `opencode service restart`。
- 首次远程配对需 `opencode pair --remote`，非交互环境还需 `-y/--yes`；托管策略可能关闭配对/隧道。
- `opencode run` 退出前会 quiet 取消本次启动的持久 shell 作业。
:::

:::detail 启动、服务与连接排查表
| 现象 | 常见原因与处理 |
| --- | --- |
| 提示 `Server at … requires a password; set OPENCODE_PASSWORD`（401） | 显式 `--server` 或已存在密码的后台服务需要密码；设置 `OPENCODE_PASSWORD`（或兼容名 `OPENCODE_SERVER_PASSWORD`），或在服务端用 `opencode service set password` 写入 `service.json`。 |
| 后台服务起不来或连不上 | 用 `opencode service status` 看输出（停止时打印 `stopped`），`opencode service restart`；查看 `<data>/log` 日志；`opencode debug paths state` 确认 `service.json` 路径；`--standalone` 可以启动私有 `serve --stdio --port 0` 子进程绕过后台服务复现/排查。 |
| 客户端提示后台服务版本不兼容 | `service-probe` 发现健康协议不兼容或版本过低会要求更新/重启：运行 `opencode upgrade` 或 `opencode service restart`。 |
| 不确定服务在哪、监听哪个端口 | 后台服务把 `{ id, version, url, pid, password? }` 写入 state 目录的 `service.json`（默认 `~/.local/state/opencode/service.json`）；`opencode debug paths state` 可打印目录。 |
| 首次远程访问失败或无法配对 | 远程配对需要 `opencode pair --remote`（首次暴露到公网在非交互环境还需 `-y/--yes`）；托管策略 `experimental.server.pair` 可能关闭配对/隧道。 |
| 退出后仍有残留终端进程 | `opencode run` 会在退出前以 quiet 方式取消本次启动的持久 shell 作业；若进程是手动启动或上次崩溃遗留，可用 `opencode debug` 诊断并检查服务状态。 |
:::

## 3. 配置、Agent 与提示词

:::card 配置不生效
- `{env:TOKEN}` 缺失会替换为空串而不报错；核对变量名或改用 `/connect`。
- 确认配置路径被发现；项目配置可被 `OPENCODE_DISABLE_PROJECT_CONFIG` 关闭。
- 用 `opencode debug config` 看实际加载条目；JSONC 解码失败的文件被忽略并记日志。
:::

:::card 旧字段与权限规则
- 归一化会迁移旧字段，同名字段并存以新字段为准并记录 `conflict`。
- 不支持的字段只给诊断，不会被应用。
- 权限规则**最后匹配者生效**；顶层 `permissions` 追加在 Agent 规则后；托管 `policies` 最先求值。
:::

:::card Agent 与 Markdown 文件
- `agents.x.instructions` 被忽略；整体替换用 `system`，补充约束用 `instructions` 或指令文件。
- 自定义 Agent 正文或 `system` 整体替换默认提示词。
- 检查 `mode`、`hidden`、`permission.assert` 与 `experimental.subagent_depth`（默认 2）以确认子代理可见性。
:::

:::card 格式化与热重载
- `formatter` 未配置时不会启用格式化器；需显式 `formatter: true` 或声明 `command`。
- 文件观察器负责热重载；禁用后可用 `opencode reload` 或 `opencode service restart`。
- 格式化只在本地环境写入成功后触发。
:::

:::detail 配置、Agent 与提示词排查表
| 现象 | 常见原因与处理 |
| --- | --- |
| 写了 `{env:TOKEN}` 但配置“看起来没生效” | 缺失的环境变量会被替换为空串而不报错；核对变量名，或在配置里改用 `/connect` 保存凭据。变量替换规则见 [配置系统](open:extend-01-config)。 |
| 配置文件改了却没有变化 | 确认文件在被发现的路径（项目 `.opencode/opencode.json(c)`、祖先目录、全局配置、`OPENCODE_CONFIG`、`OPENCODE_CONFIG_CONTENT`）；项目配置可被 `OPENCODE_DISABLE_PROJECT_CONFIG` 关闭；用 `opencode debug config` 看实际加载的条目与路径；JSONC 解码失败的文件会被忽略并记日志。 |
| 旧字段不生效 | 归一化会迁移旧字段（`snapshot` → `snapshots`、`autoupdate` → `update`、`permission`/`agent`/`provider`/`mcp`/`plugin` 的 v1 结构等）；同名字段并存以新字段为准并记录 `conflict`；不支持的字段（如顶层 `logLevel`、`server`、`subagent_depth`、`layout` 及部分 `experimental.*`）只给诊断，不会被应用。 |
| 权限规则没按预期生效 | 规则是**最后匹配者生效**：宽泛规则放前面、具体规则放后面；顶层 `permissions` 追加在每个 Agent 的规则之后；托管 `policies` 最先求值且项目不可覆盖。详见 [规则与策略](open:tools-02-shell-permissions)。 |
| `agents.x.instructions` 被忽略 | JSON Agent schema 没有 `instructions` 字段；整体替换用 `system`，补充约束用顶层 `instructions` 或指令文件，插件里用 `agent.transform`。 |
| 自定义 Agent 的提示词“丢了默认规则” | 正文或 `system` 是整体替换默认系统提示词；只想追加请用 `instructions` 或指令文件。 |
| 自定义 Agent 不出现在子代理清单 | 检查 `mode` 是否为 `subagent` / `all`、`hidden` 是否为 `true`、`permission.assert("subagent", …)` 是否拒绝，以及 `experimental.subagent_depth` 是否已到上限（默认 2，到上限时父工具列表会隐藏 `subagent`）。 |
| Markdown 文件 Agent / 命令 / 技能没加载 | 文件需符合命名与目录约定（`.opencode/agents/` 或 `.opencode/agent/`、`commands/` 或 `command/`、`skills/<名>/SKILL.md`）；`opencode debug agents` 确认；观察器跳过原因（如 front matter 非法）会写入日志。 |
| 格式化器没运行 | `formatter` 未配置时不会启用任何格式化器；需要显式写 `formatter: true` 或按名称声明 `command`；只对本地环境写入成功后触发。 |
| 插件/配置修改后未重载 | 文件观察器负责热重载；若设置了 `OPENCODE_DISABLE_FILEWATCHER` / `OPENCODE_FILEWATCHER_DISABLE` 则不会自动重载，可用 `opencode reload` 或 `opencode service restart`。 |
:::

## 4. 模型、Provider 与配额

:::card 模型解析与免费模型
- 模型必须支持所需能力；标签错误会直接说明缺哪个字段或能力。
- 用 `opencode models` 查看可用模型。
- 未登录时默认只保留免费模型；用 `/connect` 或 `opencode auth login` 连接，或设 `OPENCODE_DISABLE_FREE_MODELS=1` 关闭回退。
:::

:::card 窗口、价格与缓存
- 自动压缩读取解析后的 `limit.context` / `limit.input`；caps 插件可能再改写（如 Claude 1M 压到 432k）。
- 自定义模型确认 `package` 与 `modelID`。
- 变体不能修改 `cache`；切换模型或凭据会让原生 checkpoint 不可重放。
:::

:::card 重试与配额
- `RateLimit` 按 `retryAfter`（封顶 15 分钟）与指数退避重试；`Provider` 5xx 可重试。
- `Timeout` 最多 3 次；不可达网络有独立 1 小时预算；证书失败不重试。
- `QuotaExceeded` 等默认不重试；v2.6.4 Claude 在 `reason.body` 带配额窗口 JSON。
:::

:::card 模型目录与 Provider 配置
- 模型目录拉取失败：`OPENCODE_MODELS_PATH` 指定本地文件，`OPENCODE_MODELS_URL` 指定镜像，`OPENCODE_DISABLE_MODELS_FETCH=1` 禁止联网。
- `ProviderConfiguration` 在发请求前失败且不可重试。
- 按报错修正 provider 的 `settings` / `options` / 凭据。
:::

:::detail 模型、Provider 与配额排查表
| 现象 | 常见原因与处理 |
| --- | --- |
| 模型列表出现“子代理需要聊天模型”或解析失败 | 模型必须支持所需能力；`VariantUnavailableError` / `ModelConfigurationError` / `UnresolvedProviderVariablesError` / `UnsupportedCompactionError` 等标签错误会直接说明缺哪个字段或能力；用 `opencode models` 查看可用模型。 |
| 未登录时只有免费模型 | 未登录时默认只保留免费模型；`/connect` 或 `opencode auth login` 连接 Provider，或设置 `OPENCODE_DISABLE_FREE_MODELS=1` 关闭免费模型回退。 |
| 自定义窗口/价格不生效 | 自动压缩读取解析后的 `limit.context` / `limit.input`；Claude / OpenAI caps 插件可能按登录方式再改写（例如 Claude 1M 窗口压到 432k）；自定义模型还需确认 `package` 与 `modelID` 正确。 |
| 修改模型设置后仍命中旧缓存或行为异常 | 变体不能修改 `cache`；切换模型或凭据会让原生压缩 checkpoint 不再可重放并重写缓存前缀，见 [缓存与 Provider 适配](open:11-caching-providers)。 |
| 429 限流、5xx、超时反复重试 | `RateLimit` 按 `retryAfter`（封顶 15 分钟）与指数退避重试；`Provider` 5xx 可重试；`Timeout` 最多 3 次；不可达网络有独立 1 小时预算；证书失败不重试。见 [错误分类](open:reference-05-errors)。 |
| 一直报配额/额度不足 | `QuotaExceeded`（以及 `Authentication`、`ContentFilter`、`InvalidRequest` 等）默认不重试；v2.6.4 Claude 的 `QuotaExceeded` 在 `reason.body` 带被拒绝配额窗口 JSON，换模型或补充额度后再试。 |
| 配置了自定义/镜像模型目录但拉取失败 | 可用 `OPENCODE_MODELS_PATH` 指定本地目录文件、`OPENCODE_MODELS_URL` 指定镜像，或用 `OPENCODE_DISABLE_MODELS_FETCH=1` 禁止联网拉取（失败时保留旧数据）。 |
| Provider 配置错误（如 Azure 缺 `resourceName`） | `ProviderConfiguration` 在发请求前失败且不可重试，按报错修正 provider 的 `settings` / `options` / 凭据。 |
:::

## 5. 权限、工具与 Shell

:::card 权限与外部目录
- 规则**最后匹配者生效**；检查 Agent 规则、顶层追加规则与托管策略优先级。
- `ask` 不等于 `allow`，非交互模式需要 `--auto` 或显式允许。
- 访问工作目录之外需要 `external_directory` 规则；敏感目录可能被默认/策略拒绝。
:::

:::card 环境密钥与 Shell 环境
- `env_secrets` 是 opt-in-only flag；保留名（`PATH`、`HOME`、`OPENCODE_SESSION_ID`、`OPENCODE_PASSWORD` 等）不能存为密钥。
- 项目级密钥覆盖全局同名密钥。
- 工具运行在非交互环境（`TERM=dumb`、`PAGER=cat`、`GIT_TERMINAL_PROMPT=0` 等），交互程序应改用持久终端。
:::

:::card 工具输出截断
- 统一 `ToolOutput` 限制为 2000 行 / 50 KiB。
- 超限时**首尾各半**截断，完整文本写入 `<data>/tool-output/` 保留 7 天。
- 截断提示包含完整文件路径。
:::

:::card 格式化与快照
- 格式化同 §3，且只对本地环境生效。
- 快照依赖 Git 且只作用于本地环境；`snapshots: false` 时捕获为 no-op。
- `revert.stage` 传 `files: false` 会跳过全部 Git 快照与文件恢复，只移动消息边界。
:::

:::detail 权限、工具与 Shell 排查表
| 现象 | 常见原因与处理 |
| --- | --- |
| 工具请求被拒但规则看起来允许 | 检查规则顺序（最后匹配生效）、Agent 规则与顶层追加规则、托管策略优先级；`ask` 不等于 `allow`，在非交互模式需要 `--auto` 或显式允许。 |
| 外部目录读写被拦 | 访问工作目录之外需要 `external_directory` 规则放行，且敏感目录（如 `~/.ssh/**`）可能被默认/策略拒绝。 |
| 环境密钥没有出现在 Shell 中 | `env_secrets` 是 opt-in-only flag（必须显式开启）；保留名（`PATH`、`HOME`、`OPENCODE_SESSION_ID`、`OPENCODE_PASSWORD` 等）不能存为密钥；项目级密钥覆盖全局同名密钥。 |
| Shell 命令在交互终端正常、在工具里卡住 | 工具运行在非交互环境（`NON_INTERACTIVE_ENV`：`TERM=dumb`、`PAGER=cat`、`GIT_TERMINAL_PROMPT=0` 等，v2.6.4），需要交互的程序应改用持久终端或调整命令参数。 |
| 工具输出被截断/看不到全文 | 统一 `ToolOutput` 限制为 2000 行 / 50 KiB，超限时**首尾各半**截断，完整文本写入 `<data>/tool-output/` 保留 7 天；截断提示里包含完整文件路径。 |
| 文件修改后没有格式化 | 同 §3 的 formatter 说明；格式化只对本地环境生效。 |
| 找不到快照或回退不能恢复文件 | 快照依赖 Git 且只作用于本地环境；`snapshots: false` 时捕获为 no-op；v2.6.3 起 `revert.stage` 传 `files: false` 会跳过全部 Git 快照与文件恢复，只移动消息边界。 |
:::

## 6. 上下文、压缩与媒体

:::card 溢出与压缩阈值
- 溢出压缩在一次逻辑 Step 内只允许一次；再次溢出是终止性失败（`StepFailedError`）。
- 触发点由 `limit.context`/`limit.input` 减去保留预算（15% 或 16000 取大）与输出上限决定。
- 阈值还受 caps 插件改写。
:::

:::card 预计算与原生压缩
- 预计算失败最多 `PRECOMPUTE_MAX_FAILURES = 2` 次后停用。
- `idle_compaction` 是 opt-in-only flag；`warming` 默认关闭。
- 原生压缩要求路由支持端点，否则回退本地摘要。
:::

:::card 上下文用量与媒体
- 用 `experimental.session.contextUsage` 查看分桶。
- 估算基于字符/媒体常量，并非精确 tokenizer；增量估算依赖上次锚点报告值。
- `MAX_ATTACHMENT_BYTES = 20 MiB`；不支持部分由 `unsupportedParts` 降级。
:::

:::card 指令更新与切换模型
- 修改 `AGENTS.md` 会追加指令更新通知到消息末尾；压缩后进入新纪元，旧通知不再重放。
- 切换模型后本地摘要可移植；provider 专属状态只在同模型同凭据时重放。
- 原生窗口仅在模型/凭据匹配时作为边界。
:::

:::detail 上下文、压缩与媒体排查表
| 现象 | 常见原因与处理 |
| --- | --- |
| 压缩后仍报溢出并直接失败 | 溢出压缩在一次逻辑 Step 内只允许一次：压缩后仍溢出说明剩余内容（如最新一轮）无法靠压缩解决，第二次是终止性失败（`StepFailedError`）。 |
| 明明改了模型窗口，自动压缩阈值没变 | 触发点由解析后的 `limit.context`/`limit.input` 减去保留预算（15% 或 16000 取大）与输出上限决定，并受 caps 插件改写；见 [度量与预算](open:08-measurement-window)。 |
| 后台预计算没有生效/反复失败 | 预计算失败最多 `PRECOMPUTE_MAX_FAILURES = 2` 次后会停用；空闲压缩是 opt-in-only flag `idle_compaction`，`warming` 默认关闭；原生压缩要求路由支持端点，否则回退本地摘要。 |
| 上下文用量与预期不符 | 用 API `experimental.session.contextUsage` 查看分桶（system、tools、instructions、messages、agents 等）；估算基于字符/媒体常量，并非精确 tokenizer；锚点后的增量估算与上次锚点报告值有关。 |
| 图片/PDF 发送失败或返回媒体限制 | `MAX_ATTACHMENT_BYTES = 20 MiB`，超限走媒体降级/预算（`MediaLimit` 或 `PayloadTooLarge` 收紧后重试）；模型不支持的部分由 `unsupportedParts` 降级；持续被拒时检查 [工具输出与媒体](open:07-limits-media-tools) 的阈值与 `media.image` 配置。 |
| 修改 `AGENTS.md` 后每一步都在变 | 修改指令文件不会改写系统前缀，而是作为“指令更新”通知追加到消息末尾；压缩后进入新纪元，旧通知不再重放；若想保持稳定前缀，避免频繁改动会被纳入基线的指令源。 |
| 切换模型后旧会话行为变化 | 本地摘要可移植；provider 专属状态（加密推理、签名、调用 ID）只在同模型同凭据时重放，否则降级为文本或丢弃；原生窗口仅在模型/凭据匹配时作为边界。 |
:::

## 7. 会话、回退与后台任务

:::card Undo / Redo 状态
- 会话执行中调用 `revert.stage` 返回 `BusyError`，需先中断并等待空闲。
- `stage` 只恢复文件并写回退标记；下一次发送输入或 `/compact` 触发 `commit` 才真正删除历史。
- `clear` 用记录的 `snapshot` 与 `files` 恢复文件并清空 `revert`；`commit` 删除 `seq >= boundary` 且不可逆。
:::

:::card 文件恢复与快照
- Undo 未恢复文件时检查是否 `files: false`、`snapshots` 是否关闭。
- 还需处于本地环境且项目是 Git 仓库；非 Git 项目快照为 no-op。
- 压缩 checkpoint 被删时边界回退到更早检查点。
:::

:::card 后台任务与 Blob
- 服务重启后凭 `job` 表与 `session_v2.doorbell`（旧 `wake_on_restart` 启动迁移后清零）恢复；完成结果通过合成通知入队并原子响铃唤醒父会话。
- Blob 仍被消息或 inbox 引用时删除报 `InUseError`。
- 无引用后由 5 秒周期回收清理。
:::

:::card 数据库与导出
- 非默认通道使用 `opencode-<channel>.db`；用 `OPENCODE_DB` 指定文件，或 `OPENCODE_DISABLE_CHANNEL_DB=1` 强制 `opencode.db`。
- `opencode session export --sanitize` 可脱敏转录与文件数据。
- `opencode auth export` 输出含密钥的 JSON，注意保管。
:::

:::detail 会话、回退与后台任务排查表
| 现象 | 常见原因与处理 |
| --- | --- |
| Undo 报忙碌或没有效果 | 会话执行中调用 `revert.stage` 会返回 `BusyError`，需先中断并等待空闲；`stage` 只恢复文件并写回退标记，真正的历史删除发生在下一次发送输入或 `/compact` 触发 `commit` 时。 |
| Undo 后文件没被恢复 | 确认不是 `files: false`、`snapshots` 未被关闭、处于本地环境且项目是 Git 仓库；非 Git 项目快照为 no-op。 |
| Redo 后消息没回来/旧消息已消失 | `clear` 用记录的 `snapshot` 与 `files` 恢复文件并清空 `revert`；`commit` 删除 `seq >= boundary` 的消息与 inbox 行且不可逆，压缩 checkpoint 被删则边界回退到更早检查点。 |
| 后台子代理/长命令结果丢失 | 服务重启后凭 `job` 表与 `session_v2.doorbell`（旧 `wake_on_restart` 启动迁移后清零）恢复；完成结果通过合成通知入队并原子响铃唤醒父会话；在 `run` 退出时本次启动的持久 shell 会被 quiet 取消。 |
| 删一个 Blob 报 `InUseError` | 仍被消息或 inbox 引用时禁止删除；先删除/回退引用它的内容，或等待无引用后由 5 秒周期回收清理。 |
| 数据库文件位置不对/多出带通道名的 `.db` | 非 `latest`/`dev`/`beta`/`next`/`prod` 通道默认用 `opencode-<channel>.db`；用 `OPENCODE_DB` 指定文件或 `:memory:`，或 `OPENCODE_DISABLE_CHANNEL_DB=1` 强制 `opencode.db`。 |
| 导出会话包含敏感信息 | `opencode session export` 可加 `--sanitize` 脱敏转录与文件数据；`opencode auth export` 会输出含密钥的 JSON，注意保管。 |
:::

## 8. MCP、插件与文件监听

:::card MCP 超时与工具目录
- `timeout.startup` / `catalog` / `execution` 在 schema 中可选。
- 运行时默认 30 秒 / 30 秒 / 12 小时（挂接到已有会话的调用 10 分钟）。
- 先用 `opencode mcp list` 看状态，再查日志。
:::

:::card MCP OAuth 与环境
- remote OAuth 凭据保存在全局凭据表并关联 integration；用 `opencode mcp auth` / `logout` 重试。
- issuer 支持含 `{tenantid}` 的 Microsoft Entra 模板。
- 本地 MCP 的 `environment` 不会自动继承全部 shell 环境，需检查配置与命令路径。
:::

:::card 插件加载与钩子
- 插件需导出 `define({ id, effect/setup })`（或 `@opencode/plugin` Promise API）。
- 组织策略 `plugin.use` 可拒绝加载；npm 包安装失败检查网络与 `~/.cache/opencode/npm`。
- `effect` 必须作为 peerDependency 且不打包第二份；宿主只提供公开子路径，私有 `effect/internal/*` 会加载失败。
:::

:::card 文件监听与内网
- `OPENCODE_FILEWATCHER_DISABLE` 或 `OPENCODE_DISABLE_FILEWATCHER` 会关闭监听；`watcher.ignore` 可追加忽略目录。
- 文件搜索异常可尝试 `OPENCODE_DISABLE_FFF=1`。
- 内网可用模型目录变量、`OPENCODE_DISABLE_AUTOUPDATE=1` 与 `{env:VAR}` / `{file:path}` 注入地址。
:::

:::detail MCP、插件与文件监听排查表
| 现象 | 常见原因与处理 |
| --- | --- |
| MCP 连接超时或工具目录一直不出现 | 配置的 `timeout.startup` / `catalog` / `execution` 在 schema 中可选；运行时默认 30 秒 / 30 秒 / 12 小时（挂接到已有会话的调用 10 分钟）；先用 `opencode mcp list` 看状态，再查日志。 |
| MCP OAuth 登录失败或刷新失败 | remote OAuth 凭据保存在全局凭据表并关联 integration；用 `opencode mcp auth` / `logout` 重试；issuer 支持含 `{tenantid}` 的 Microsoft Entra 模板（v2.6.4）；同源 OAuth 请求才会携带服务器配置的 headers（v2.6.5）；晚到的未知响应只记 debug 日志（v2.6.3）。 |
| MCP 服务器命令找不到/环境变量缺 | 本地 MCP 的 `environment` 不会自动继承全部 shell 环境；检查配置里的 `environment` 字段与启动命令路径。 |
| 插件加载失败或钩子不执行 | 插件需导出 `define({ id, effect/setup })`（或 `@opencode/plugin` Promise API）；组织策略 `plugin.use` 可拒绝加载；npm 包自动安装失败时检查网络与 `~/.cache/opencode/npm` 缓存；`effect` 必须作为 peerDependency 且不打包第二份，否则与宿主实例不一致会加载失败。 |
| 插件执行报 Effect 内部模块错误 | 宿主只提供 Effect 的公开子路径；插件导入 `effect/internal/*` 之类私有路径会加载失败并提示路径。 |
| 文件改动不触发重载/搜索异常 | 检查是否设置了 `OPENCODE_FILEWATCHER_DISABLE` 或 `OPENCODE_DISABLE_FILEWATCHER`；`watcher.ignore` 可追加忽略目录；文件搜索后端异常可尝试 `OPENCODE_DISABLE_FFF=1`。 |
| 企业内网下模型目录/技能/更新失败 | 可用 `OPENCODE_MODELS_PATH` / `OPENCODE_MODELS_URL` / `OPENCODE_DISABLE_MODELS_FETCH` 控制模型目录；`OPENCODE_DISABLE_AUTOUPDATE=1` 关闭自动更新检查；配置变量替换 `{env:VAR}` / `{file:path}` 可用于注入内网地址。 |
:::

## 9. HTTP API、SSE 与客户端

:::card 401/403 与 404/409
- 401 需要 Basic 认证（用户名 `opencode`，密码来自服务配置或 `OPENCODE_PASSWORD`）；403 是权限/策略拒绝。
- 404 多为资源 ID 不存在或目录参数缺失（Location 级路由用 `location[directory]`）。
- 409 常见是 `SessionBusyError` 或表单已结算；等待或中断后再试。
:::

:::card 缓存与 CORS
- `/api/config` 等 GET 带弱 ETag，`If-None-Match` 命中返回 304 是预期行为。
- 去掉 `If-None-Match` 获取完整响应。
- `opencode serve --cors <origin>` 可添加允许来源（可重复）；默认只允许本地/Web 客户端。
:::

:::card SDK 与会话持久化
- `@opencode/sdk` 默认数据库在内存中；传持久化 `database: { path: "./sessions.db" }` 才能重启后恢复。
- 配置了 `instances` 后请求失败：`configure` 失败或插件 ID 冲突会阻止能力获取，不回退到统一实例。
:::

:::card SSE 与 CLI 结果
- 事件流是 `/api/event`；显式压缩请求需支持 `gzip + Z_SYNC_FLUSH`。
- 服务 `keepAliveTimeout` 60 秒、`headersTimeout` 65 秒；事件类型由 `EventManifest` 决定。
- `opencode run` 失败时 `process.exitCode = 1`；`--format json` 看结构化错误，`--standalone` 排查后台服务问题。
:::

:::detail HTTP API、SSE 与客户端排查表
| 现象 | 常见原因与处理 |
| --- | --- |
| API 返回 401 / 403 | 401 需要 Basic 认证（用户名 `opencode`，密码来自服务配置或 `OPENCODE_PASSWORD`）；403 是权限/策略拒绝；用 `opencode api server.info` 验证连通与鉴权。 |
| API 返回 404 / 409 | 404 多为 Session / Location / 资源 ID 不存在或目录参数缺失（Location 级路由用 `location[directory]`）；409 常见是 `SessionBusyError`（会话正忙）或表单已结算，等待或中断后再试。 |
| API 缓存返回 304 或空响应 | `/api/config` 等 GET 带弱 ETag，`If-None-Match` 命中会返回 304（v2.6.4），这是预期行为；去掉 `If-None-Match` 获取完整响应。 |
| 浏览器客户端跨域被拒 | `opencode serve --cors <origin>` 可添加允许的 CORS 来源（可重复）；默认只允许本地/Web 客户端，并暴露 `etag` 与 `vary`。 |
| 用 SDK 重启后会话丢失 | `@opencode/sdk` 默认数据库在内存中；传入持久化 `database: { path: "./sessions.db" }` 才能在重启后恢复会话。 |
| SDK 配置了 `instances` 后请求失败 | 实例选择 `configure` 失败或插件 ID 与宿主插件冲突会阻止能力获取（不会回退到统一实例）；修正配置后下一次请求可重试构造。 |
| SSE 连接断开或没有事件 | 事件流是 `/api/event`；浏览器/代理若显式压缩请求需支持 `gzip + Z_SYNC_FLUSH`；服务 `keepAliveTimeout` 60 秒、`headersTimeout` 65 秒；订阅事件类型由 `EventManifest` 决定。 |
| CLI 拿不到结果或退出码非 0 | `opencode run` 失败时 `process.exitCode = 1` 并向 stderr 或 JSON 输出错误；`--format json` 可看结构化错误；`--standalone` 可排查是否后台服务/版本问题。 |
:::

## 10. 升级、迁移与版本差异

:::card 升级与配置迁移
- 旧字段在归一化时迁移，冲突以新字段为准并记录 `conflict`；不支持字段只诊断不应用。
- 升级前对照 [版本差异](open:versions-01-overview) 按模块查看变化。
- 版本节点总览与按模块影响索引只列架构相关差异。
:::

:::card 升级/回退与卸载
- `opencode upgrade [target]`（别名 `update`，target 可带或不带 `v`）。
- 不支持直接降级时按安装方式手动处理；数据与配置在升级/卸载后保留。
- `opencode uninstall` 保留 `data`、`config`、`state`；`--dry-run` 预览、`-f/--force` 跳过确认。
:::

:::card 数据库与凭据
- 通道不同可能使用不同的 `opencode-<channel>.db`。
- 旧凭据在启动时由迁移导入。
- 凭据/Provider 变化后旧原生 checkpoint 不再可重放，会自动回退到可重放边界。
:::

:::detail 升级、迁移与版本差异排查表
| 现象 | 常见原因与处理 |
| --- | --- |
| 升级后配置出现告警或行为变化 | 旧字段会在归一化时迁移（冲突以新字段为准并记录 `conflict`）；不支持的字段只诊断不应用；升级前对照 [版本差异](open:versions-01-overview) 按模块查看变化。 |
| 升级到指定版本/回退 | `opencode upgrade [target]`（别名 `update`，target 可带或不带 `v`）；不支持直接降级时按安装方式手动处理，数据与配置在升级/卸载后保留。 |
| 卸载后还想保留数据 | `opencode uninstall` 默认只移除程序与缓存并停止后台服务/持久终端，保留 `data`、`config`、`state`；`--dry-run` 预览、`-f/--force` 跳过确认。 |
| 想知道某版本是否影响自己 | 看 `versions` 模块的节点总览与按模块影响索引；只列架构相关差异，桌面端/性能/CI 细节不逐条列出。 |
| 升级后数据库/模型不可用 | 通道不同可能使用不同的 `opencode-<channel>.db`（见 [环境变量、目录与路径](open:reference-02-env-paths)）；旧凭据在启动时由迁移导入；凭据/Provider 变化后旧原生 checkpoint 不再可重放，会自动回退到可重放边界。 |
:::

## 11. 源码索引

:::detail 源码位置
- 诊断与日志：`packages/cli/src/commands/handlers/debug/{paths,config,agents,heap-dump}.ts`、`packages/util/src/observability/logging.ts`、`packages/client/src/service-probe.ts`
- 配置与 Agent 诊断：`packages/core/src/config.ts`、`packages/core/src/config/discovery.ts`、`packages/core/src/config/plugin/*`
- 错误与重试：`packages/ai/src/provider-error.ts`、`packages/core/src/model-retry.ts`、`packages/protocol/src/errors.ts`
- 上下文/会话/扩展：`packages/core/src/session/*`、`packages/core/src/tool-output.ts`、`packages/core/src/snapshot.ts`、`packages/core/src/mcp/*`、`packages/core/src/filesystem/watcher.ts`
- 服务与客户端：`packages/server/src/middleware/*`、`packages/cli/src/services/{server-connection,updater}.ts`、`packages/sdk/README.md`
:::
