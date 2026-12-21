---
level: 进阶
minutes: 9
summary: 错误分类、重试归属、HTTP API 错误类型与 CLI 退出行为速查，作为排障与重试策略的对照表。
tags: [错误, 重试, HTTP 状态码, 退出码, 排障]
questions:
  - 模型请求失败时 AIError.reason 有哪些取值，哪些可以重试？
  - 错误在每一层（@opencode/ai、ModelRetry、Step 恢复循环、HTTP API、CLI）分别怎么处理？
  - HTTP API 的各类错误状态码和 TaggedError 名称是什么？
  - opencode run 失败时的退出码与输出是什么？
source: OpenCode v2.6.7 (adc7011828)
---
# 错误分类、HTTP 错误与退出行为

:::detail 范围与源码依据
> 对照源码：OpenCode v2.6.7（`adc7011828`）。模型错误定义在 `packages/ai/src/schema/errors.ts` 与 `packages/ai/src/provider-error.ts`，重试在 `packages/core/src/model-retry.ts`，HTTP 错误在 `packages/protocol/src/errors.ts`，CLI 退出在 `packages/cli/src/index.ts` 与 `run/noninteractive.ts`。
:::

## 1. `AIError.reason` 分类表

:::card 默认可重试
- `RateLimit`（429）：按 `retryAfter` 等待后重试，上限 15 分钟。
- `Provider`：失败/过载等，按退避重试。
- `Timeout`：非 `poll` 范围可重试，计入 `MAX_TIMEOUT_RETRIES = 3`。
- `Network`：按投递状态判定；`accepted` 仅读阶段可重试。
:::

:::card 步内恢复类
- `ContextOverflow`：Step 内触发 overflow 压缩并重建请求。
- `PayloadTooLarge`：先收紧媒体/载荷再重试或压缩。
- `MediaLimit`：收紧请求媒体预算后重试。
- `InvalidReasoning`：会话层降级重放推理内容后重试。
:::

:::card 不重试需用户处理
- `QuotaExceeded`、`Authentication`、`ProviderConfiguration`：补充额度或修正配置。
- `InvalidRequest`、`ContentFilter`：修正请求或改写输入。
- `InvalidOutput`、`Unsupported`：重试无益或本地直接判定。
:::

:::card 条件与特殊
- `Incomplete` / `JobIncomplete`：依 `x-should-retry`，默认不重试。
- `RateLimit` / `Provider` 可被 `x-should-retry: false` 关闭。
- `QuotaExceeded` 仅 `x-should-retry: true` 例外，`FreeLimitGoActiveError` 恒不重试。
- `Network` 的 `rejected` 不重试。
:::

:::detail AIError.reason 完整分类表
`@opencode/ai` 把各家 Provider 的错误文本与错误码归一到 `AIError.reason` 的 17 个标签；每个原因自带 `message`、原始响应体 `body`、HTTP 上下文 `http`、错误码 `code` 等字段。

| reason | 含义 | 默认可重试（`isRetryable`） | 上层处理 |
| --- | --- | --- | --- |
| `RateLimit` | 被限流（429），可带 `retryAfterMs` 与限流头详情 | 是（可由 `x-should-retry: false` 关闭） | 按 `retryAfter` 等待后重试，上限 15 分钟 |
| `QuotaExceeded` | 余额/套餐配额用尽（v2.6.4 Claude 附带配额窗口 JSON） | 否（仅 `x-should-retry: true` 例外；`FreeLimitGoActiveError` 恒不重试） | 需用户换模型/补充额度 |
| `ContextOverflow` | 请求超出模型上下文窗口 | 否 | Step 内触发 overflow 压缩并重建请求 |
| `PayloadTooLarge` | 请求体超过 Provider 大小限制 | 否 | 先收紧媒体/载荷再重试或压缩 |
| `MediaLimit` | 图片/PDF/音视频数量超过限制 | 否 | 收紧请求媒体预算后重试 |
| `InvalidReasoning` | 推理状态/签名被 Provider 拒绝 | 否 | 会话层降级重放推理内容后重试 |
| `InvalidRequest` | 请求被拒绝（参数错误、未知模型等） | 否 | 需修正请求或配置 |
| `Authentication` | 凭据缺失、无效或未授权 | 否 | 需用户处理凭据/登录 |
| `ContentFilter` | 被内容策略拦截 | 否 | 需改写输入；v2.6.4 转录路径同样不重试 |
| `Provider` | Provider 失败/过载/未知错误；`problem` 为 `internal`、`incomplete-stream` 或 `unknown` | 是（`x-should-retry: false` 除外） | 按退避重试 |
| `InvalidOutput` | 响应无法解码 | 否 | 重试无益，按失败上报 |
| `Timeout` | 头/块/总超时或轮询超时 | 是，但 `scope: "poll"` 为否 | 计入 `MAX_TIMEOUT_RETRIES = 3` 后停止 |
| `Network` | 连接失败/中断；带 `delivery` 与 `recovery` | 依投递状态判定：`rejected` 不重试，`accepted` 仅读阶段可重试 | 按 `delivery`/`recovery` 决定重连、重发或续写 |
| `Unsupported` | 路由不支持该操作（如无原生压缩端点） | 否 | 本地判定，不发网络请求 |
| `ProviderConfiguration` | Provider 配置缺失/冲突（发请求前） | 否 | 需修正配置 |
| `Incomplete` | 一次性调用得到不完整回答（`finish !== stop`） | 依 `x-should-retry`，默认否 | 保留 `partial` 供上层判断 |
| `JobIncomplete` | 队列任务仍在运行、被取消或过期 | 依 `x-should-retry`，默认否 | 读取 `state` 与 `jobId` |
:::

## 2. 重试归属与步级恢复

:::card ModelRetry 退避
- 普通退避从 2 秒起、单次间隔封顶 10 秒、带抖动，最多 10 次（总等待约 84 秒）。
- 有 `retryAfterMs` 时取 `max(退避, retryAfter)`，上限 15 分钟。
- 只负责一次 `llm.stream` 内的传输失败。
:::

:::card 不可达网络与超时
- 不可达网络错误（`ENOTFOUND` 等）用独立预算：2 秒起、封顶 30 秒、窗口最长 1 小时。
- `ECONNREFUSED` 按普通网络错误处理。
- `Timeout` 最多 3 次；证书失败直接不重试。
:::

:::card 一次性调用
- `ai.text`、图片、决策等无状态生成使用 `ONE_SHOT_RETRIES = 3`。
- 只重试可确认 Provider 未执行的错误（`RateLimit`、HTTP 503/529 等）。
- 避免重复计费。
:::

:::card Step 恢复与错误字段
- 会话 Step 恢复循环在 `ModelRetry` 之上处理 overflow、媒体、签名与续写。
- `message` 优先使用 Provider 返回文本，缺失时最多附 2000 字符预览。
- 完整原始响应保存在 `reason.body`。
:::

:::detail 重试归属与步级恢复完整说明
- **传输层重试 `ModelRetry`**（只管一次 `llm.stream` 内的失败）：普通退避从 2 秒起、单次间隔封顶 10 秒、带抖动，最多 10 次重试（总等待约 84 秒）；有 `retryAfterMs` 时取 `max(退避, retryAfter)`，上限 15 分钟。不可达网络错误（`ENOTFOUND` / `EAI_AGAIN` / `ENETUNREACH` / `EHOSTUNREACH` / `ENETDOWN`）使用独立预算：2 秒起、封顶 30 秒、窗口最长 1 小时，不消耗普通配额；`ECONNREFUSED` 不算不可达，按普通网络错误处理。`Timeout` 最多 3 次；证书失败直接不重试。
- **一次性调用**（`ai.text`、图片、决策等无状态生成）：`ONE_SHOT_RETRIES = 3`，只重试可确认 Provider 未执行的错误（`RateLimit`、HTTP 503/529、明确 not-sent 的网络失败或 `x-should-retry: true`），避免重复计费。
- **会话 Step 恢复循环**（在 `ModelRetry` 之上）：`ContextOverflow` 触发 overflow 压缩重建；媒体限制触发媒体降级；`InvalidReasoning` 等签名/状态错误有专门恢复；输出超长有续写分支；具体分支与上限见 [执行生命周期](open:04-step-lifecycle) 与 [后台任务、回退与数据保留](open:session-02-jobs-revert-retention)。
- **错误字段保留**：`message` 优先使用 Provider 返回的解释文本，拿不到时最多附 2000 字符响应体预览；完整原始响应保留在 `reason.body`（v2.6.4 起 Claude `QuotaExceeded` 还带配额窗口 JSON），插件与 UI 无需解析文本。
:::

## 3. HTTP API 错误类型与状态码

:::card 400 / 401 / 403
- 400：`InvalidRequestError`、`InvalidCursorError`、`FormInvalidAnswerError`、`RpcError`。
- 401：`UnauthorizedError`，缺少或错误的 Basic 认证/会话凭证。
- 403：`ForbiddenError`，权限或策略不允许。
:::

:::card 404 资源不存在
- 各类 `*NotFoundError`，如 `SessionNotFoundError`、`ModelNotFoundError`、`FileNotFoundError`。
- 覆盖会话、消息、Agent、Provider、插件、技能、PTY、Shell、工作树、项目、Location、集成等。
:::

:::card 409 与 422
- 409：`ConflictError`、`SessionBusyError`、`FormAlreadySettledError`。
- 422：`UnsupportedModelError`，模型不支持所请求的能力/路由。
:::

:::card 500–503 服务端错误
- 500：`UnknownError`、`RpcInternalError`、`CommandExecutionError`。
- 501：`PtyFeatureUnsupportedError`。
- 502：`SkillLoadError`、`ProviderRequestError`。
- 503：`ServiceUnavailableError`。
:::

:::card 非 HTTP 与中间件
- 模型解析类非 HTTP 标签错误：`VariantUnavailableError`、`UnsupportedPackageError` 等。
- Schema 解码错误由 `schema-error` 规范化，未预期异常由 `defect-response` 响应。
:::

:::detail HTTP 错误状态码完整表
协议层错误都带 `httpApiStatus`，由服务端中间件统一映射为 JSON 错误响应：

| 状态码 | 典型 TaggedError | 触发场景 |
| --- | --- | --- |
| 400 | `InvalidRequestError`、`InvalidCursorError`、`FormInvalidAnswerError`、`RpcError` | 请求参数/游标/表单答案非法或 RPC 输入错误 |
| 401 | `UnauthorizedError` | 缺少或错误的 Basic 认证 / 会话凭证 |
| 403 | `ForbiddenError` | 权限或策略不允许 |
| 404 | `SessionNotFoundError`、`MessageNotFoundError`、`AgentNotFoundError`、`ModelNotFoundError`、`ProviderNotFoundError`、`FileNotFoundError`、`PluginNotFoundError`、`SkillNotFoundError`、`McpServerNotFoundError`、`PermissionNotFoundError`、`PermissionSavedNotFoundError`、`FormNotFoundError`、`PtyNotFoundError`、`ShellNotFoundError`、`WorktreeNotFoundError`、`ProjectNotFoundError`、`LocationNotFoundError`、`IntegrationNotFoundError` 等 | 目标资源不存在 |
| 409 | `ConflictError`、`SessionBusyError`、`FormAlreadySettledError` | 资源冲突、会话正忙或表单已结算 |
| 422 | `UnsupportedModelError` | 模型不支持所请求的能力/路由 |
| 500 | `UnknownError`、`RpcInternalError`、`CommandExecutionError` | 未预期异常、RPC 内部错误或自定义命令执行失败 |
| 501 | `PtyFeatureUnsupportedError` | 当前平台/环境不支持该 PTY 能力 |
| 502 | `SkillLoadError`、`ProviderRequestError` | 技能加载失败或 Provider 请求失败 |
| 503 | `ServiceUnavailableError` | 依赖服务不可用 |

- 此外还有模型解析类的非 HTTP 标签错误（`VariantUnavailableError`、`UnsupportedPackageError`、`ModelConfigurationError`、`ModelInitializationError`、`UnresolvedProviderVariablesError`、`UnsupportedCompactionError`），见 [Provider 与模型解析](open:model-01-providers-models-auth)。
- Schema 解码错误由 `schema-error` 中间件规范化，未预期异常由 `defect-response` 统一响应；跨域与缓存中间件见 [HTTP API、事件流与 SDK](open:server-01-http-api-events-sdk)。
:::

## 4. CLI 错误与退出行为

:::card run 退出码
- 由本次提示的结果决定：成功为 0，失败或中止为 1。
- 存在 `session.execution.failed` / `interrupted` 或失败结果时 `process.exitCode = 1`。
- 提示未提升或未记录结果时报告 `unknown` 错误。
:::

:::card 清理与信号
- 无论成功失败，离开 `run` 前都会 `stopPersistentShells()` 以 `quiet` 取消本次启动的持久 Shell 作业（不是持久 PTY）。
- 收到终止信号（130）且服务已终止时转换为 143。
- 退出前关闭 stdout/stderr 流，避免管道输出被截断。
:::

:::card 诊断入口
- `opencode debug config` 查看生效配置来源。
- `opencode debug agents` 列出 Agent；`opencode debug paths` 查看路径。
- `opencode debug heap-dump` 生成堆快照。
:::

:::detail CLI 错误与退出完整说明
- **`opencode run` 非交互模式**：退出码由本次提示的结果决定——读取本次提示后的第一条空闲标记（若本次运行包含后台任务，则看整轮结果）；存在 `session.execution.failed` / `interrupted` 或失败结果时 `process.exitCode = 1`，并把错误按默认或 `--format json` 输出；成功则为 0。如果提示未被提升（`Prompt was not promoted`）或会话结束没有记录结果，报告 `unknown` 错误。
- **持久 shell 清理**：无论成功失败，离开 `run` 前都会 `stopPersistentShells()` 以 `quiet` 方式取消本次启动的持久 Shell 作业（`kind: "shell" && persistent: true` 的 Job，不是持久 PTY 终端），避免残留后台进程。
- **进程退出与信号**：CLI 入口以 `process.exitCode` 汇总命令失败；收到终止信号（exit code 130）且服务已终止时转换为 143；退出前会先关闭 stdout/stderr 流，避免管道输出被截断。启动失败原因总是写到 stderr，供后台服务拉起方捕获。
- **诊断入口**：`opencode debug config` 查看生效配置来源、`opencode debug agents` 列出 Agent、`opencode debug paths` 查看数据/配置/日志路径、`opencode debug heap-dump` 生成堆快照；日志见 [环境变量、目录与路径](open:reference-02-env-paths)。
:::

## 5. 源码索引

:::detail 源码位置
- AI 错误与分类：`packages/ai/src/schema/errors.ts`、`packages/ai/src/provider-error.ts`、`packages/ai/src/route/executor.ts`
- 重试与会话恢复：`packages/core/src/model-retry.ts`、`packages/core/src/session/runner/*`、`packages/core/src/session/runner/retry.ts`
- HTTP 错误：`packages/protocol/src/errors.ts`、`packages/server/src/middleware/*`
- CLI 退出：`packages/cli/src/index.ts`、`packages/cli/src/run/noninteractive.ts`、`packages/cli/src/util/error.ts`
:::
