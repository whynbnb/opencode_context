---
level: 进阶
minutes: 6
summary: @opencode/ai 的协议适配、流式事件、错误分类与重试策略。
tags: [AI SDK, 流式, 重试, 错误分类, 用量]
questions:
  - @opencode/ai 的包结构和请求执行流程是什么？
  - 模型返回的错误怎么被分类成 overflow、限流或普通失败？
  - 重试的退避策略和配额是怎样的？
source: OpenCode v2.6.7 (adc7011828)
---
# @opencode/ai 请求通道与重试

:::detail 范围与源码依据
> 对应源码：`packages/ai/src/{index,ai,effect,promise-api,effect-api}.ts`、`packages/ai/src/route/{client,executor,send,auth,transport/*}.ts`、`packages/ai/src/protocols/*`、`packages/ai/src/providers/*`、`packages/ai/src/provider-error.ts`、`packages/ai/src/cache-policy.ts`、`packages/core/src/model-retry.ts`、`packages/core/src/session/runner/retry.ts`

`@opencode/ai` 是 Core 与所有 provider 之间的唯一边界：它把统一的 `LLMRequest` 消息/工具/缓存结构按各协议编码，发出 HTTP 或 WebSocket 请求，再把响应归一化成统一的 `StreamEvent` 与 `AIError`。
:::

## 1. 包结构：从请求到协议

:::card 包结构与边界
- `@opencode/ai` 是 Core 与所有 provider 之间的唯一边界。
- 包内分为 schema、providers、protocols、route、缓存策略与成本估算。
:::

:::card 对外 API
- `ai.generate` / `ai.stream` 提供一次性与流式调用。
- `ai.loop` 自动跑工具循环；`ai.text` 只要最终文本。
- `ai.compact` 用于原生压缩；图像/视频/语音等走同一执行设施。
:::

:::card 请求处理链
- 编码前依次处理异步工具、工具历史规范化、工具/推理更新与缓存断点。
- 编码生成 URL/headers/body；`send` 叠加 body/query/header 并应用 Auth。
- `executor` 叠加 TLS、超时与自定义 fetch 中间件；成本在流事件到达后估算。
:::

:::detail 包目录、公开 API 与请求处理链
```text
packages/ai/src/
├─ schema/          统一的 Message / ContentPart / ToolDefinition / LLMRequest / StreamEvent / AIError
├─ providers/       各提供方入口：返回带鉴权与 endpoint 的 LanguageModel（chat / image / video / speech / …）
├─ protocols/       各 API 编解码器：openai-chat、openai-responses、anthropic-messages、gemini、
│                   bedrock-converse、open-responses、cohere-chat、mistral-chat …
├─ route/           请求执行：Endpoint 解析、Auth 签名、send、executor（超时/TLS/fetch 中间件）、
│                   transport（HTTP 与 WebSocket 池）、credential（凭据解析）、media
├─ cache-policy.ts  把 CachePolicy（"auto" / "none" / 显式配置）落到各协议可用的缓存提示/断点
├─ tool-history.ts / tool-updates.ts / effort-updates.ts / async-tools.ts   工具历史规范化与中途更新
├─ cost.ts          按模型价格与上下文档位估算花费
└─ ai.ts / effect.ts 两套 API：Promise 版（默认）与 Effect 版（`@opencode/ai/effect`）
```

对外 API 有三层：

- `ai.generate(request)`：一次模型调用，返回 `{ message, usage?, finish }`；
- `ai.stream(request)`：同一调用的流式版本，产出与协议无关的 `StreamEvent`（文本/推理增量、工具调用增量、`step-start` / `step-finish`、`tool-result`、`finish` 等）；
- `ai.loop(...)`：自动跑工具循环（模型要调工具就执行、把结果发回再调模型，直到不再调用）；`ai.text` 是只要最终文本的便捷封装；另有 `ai.compact` 用于原生压缩（`CompactionOperations` 内部才有 `endpoint` 与 `trigger` 两种操作；`trigger` 通过 `options.mechanism: "trigger"` 请求 checkpoint），`ai.image` / `video` / `speech` / `transcription` / `embedding` / `decision` 走同一套请求执行设施。

`LLMRequest` 在进入协议编码前由 `route/client.ts` 依次处理：异步工具（`applyAsyncTools`）→ 工具历史规范化（`normalizeToolHistory`）→ 工具更新 → 推理强度更新 → `cache-policy` 注入缓存断点，再交给协议编码器生成 URL、headers 与 body；`estimateCost` 不在编码前执行，而是在流事件 `step-finish` / `finish` 到达后估算费用并写入 `usage.cost`（`source: "estimate"`）。`send.ts` 负责 body 叠加（`request.http.body`）、query 与 header 合并、Auth 应用；`executor` 叠加 TLS、总超时/头超时/响应体超时与自定义 `fetch` 中间件。
:::

## 2. 错误分类：`classifyProviderFailure`

:::card 可恢复错误
- `ContextOverflow` / `PayloadTooLarge` 触发 Step 内 overflow 压缩并重建 Step。
- 媒体数量超限会收紧请求媒体预算后重试。
- `RateLimit` / `Provider` / `Network` / `Timeout` 可重试；带 `retryAfter` 时按其延迟（封顶 15 分钟）。
:::

:::card 不可重试与错误细节
- 鉴权、配额、内容策略与无效请求通常不可重试；证书校验失败是永久错误。
- `Incomplete` 由会话层决定续写或报错。
- 错误保留 http 状态、限流详情与原始响应体；仅无解释文本时附带最多 2000 字符预览。
:::

:::detail 错误分类表与补充说明
`provider-error.ts` 把各家的错误文本和错误码归一到少数原因（`AIError.reason`）：

| 原因 | 判定来源（示例） | 上层处理 |
| --- | --- | --- |
| `ContextOverflow` | `isContextOverflowMessage` 匹配大量 "context length / prompt too long / too many tokens" 模式（排除限流、配额、`max_tokens` 无效等误报）；`PayloadTooLarge` 匹配请求体过大模式 | Step 内触发 overflow 压缩并重建 Step（见 [执行生命周期](open:04-step-lifecycle)） |
| 媒体数量超限 | `MEDIA_LIMIT_CODES` 与 `mediaLimitPatterns`（`too many images` / `too much media` 等） | 收紧请求媒体预算后重试 |
| `RateLimit` | HTTP 429、`retryAfterMs`（来自 `retry-after` / `retry-after-ms` 响应头） | 可重试，按 `retryAfter` 延迟（封顶 15 分钟） |
| `Provider` | 5xx、overloaded、server error 等 | 可重试（若 `isRetryable`） |
| `Network` | 连接失败、DNS、TLS、不可达 | 可重试；证书校验失败是永久错误，不重试 |
| `Timeout` | 总超时 / 头超时 / chunk 超时 | 可重试但受次数上限限制 |
| 鉴权 / 配额 / 内容策略 / 无效请求 | `AUTH_CODES`、`QUOTA_CODES`、`CONTENT_POLICY_CODES`、`INVALID_REQUEST_CODES` 等 | 不可重试（或需用户处理凭据/配额/改写输入） |
| `Incomplete` | 流提前结束或 `ai.text` 未拿到完整回答 | 由会话层决定是否续写或报错 |

失败原因里还带 `http` 状态码、`retryAfterMs`、限流详情 `HttpRateLimitDetails`（解析 OpenAI `x-ratelimit-*` 与 Anthropic `anthropic-ratelimit-*` 头）与原始响应体 `reason.body`（完整保留）；只有在拿不到已识别的 provider 解释文本时，错误 `message` 里才会附带最多 2000 字符的响应体预览。错误消息优先取 provider 返回的解释文本，HTML 错误页则回退为 `Provider request failed with HTTP <status> (<method> <url>)`。
:::

## 3. 重试策略：`ModelRetry`

:::card 普通退避
- 指数退避从 2 秒起、单次间隔封顶 10 秒，带抖动，最多 10 次重试（总等待约 84 秒）。
- 有 `retryAfterMs` 时取 `max(退避, retryAfter)`，后者封顶 15 分钟。
:::

:::card 特殊预算
- 不可达网络错误使用单独退避：2 秒起、封顶 30 秒，窗口最长 1 小时，不占普通配额。
- `Timeout` 最多计入 3 次重试后不再重试；证书失败不重试。
:::

:::card 一次性调用
- `ONE_SHOT_RETRIES = 3`，只重试可确认 provider 未执行的错误，避免重复计费。
- 流式调用由会话 runner 记录部分输出后按自身规则处理。
:::

:::detail ModelRetry 完整策略
`packages/core/src/model-retry.ts` 决定**传输层失败**是否重试以及等待多久（会话 Step 的恢复循环在它之上，见上下文模块）：

- **普通退避**：指数退避从 2 秒开始、单次间隔封顶 10 秒，抖动（jitter），最多 10 次重试（总等待约 84 秒，抖动范围约 67–101 秒）；若错误带 `retryAfterMs` 则取 `max(退避, retryAfter)`，后者封顶 15 分钟。
- **不可达网络单独预算**：`ENOTFOUND` / `EAI_AGAIN` / `ENETUNREACH` / `EHOSTUNREACH` / `ENETDOWN`（注意不含 `ECONNREFUSED`——有主机应答说明是服务端状态）使用另一条退避：2 秒起、间隔封顶 30 秒、窗口最长 1 小时，不消耗普通重试配额。
- **超时次数上限**：`Timeout` 类错误最多计入 `MAX_TIMEOUT_RETRIES = 3` 次后不再重试；证书类失败（`isCertificateFailure`）直接不重试。
- **一次性调用**（`ai.text` / 图片 / 决策等无状态生成）：`ONE_SHOT_RETRIES = 3`，且只重试可确认 provider 未执行的错误：`RateLimit`、`Provider` 的 HTTP 503/529、明确 not-sent 的 `Network` 失败（`ECONNREFUSED` / `ENOTFOUND` / `EAI_AGAIN` 等），或响应头 `x-should-retry: true`，避免重复计费。
- `retry()` 只对缓冲式调用从头重试，失败尝试不贡献输出；流式调用由会话 runner 记录部分输出后按自身规则处理（见 [执行生命周期](open:04-step-lifecycle)）。
:::

## 4. 用量、成本与缓存

:::card 用量与配额
- `step-finish` / `finish` 带用量，会话 runner 汇总为 `session.usage.recorded` 并累加到投影列。
- `claude-agent` 配额错误保留被拒绝窗口的 JSON，写入 `response.body`。
:::

:::card 成本估算
- `estimateCost` 按路由模型价格与本次用量估算并写入 `usage.cost`。
- 会话层用 `Model.Info.cost` 按上下文档位与缓存读写兜底计费；provider 自报优先。
:::

:::card 缓存策略
- 默认 `auto`：在最后一个工具定义、首尾系统段与对话尾部放缓存断点。
- `none` 关闭自动断点但保留手写提示。
- TTL 来自 `request.cache.ttl`，变体不能设置 cache。
:::

:::detail 用量、配额、成本与缓存策略
- **Usage**：每个 `StreamEvent` 的 `step-finish` / `finish` 带 `usage`（输入、输出、推理、缓存读/写 token，以及 `contextSizedTokens` 之类派生值）。会话 runner 把用量汇总为 `session.usage.recorded`，投影累加到 `session_v2.cost` 与 `tokens_*`（见 [事件流与投影](open:session-01-event-store)）。
- **配额错误保留用量窗口**（v2.6.4）：`claude-agent` 的 `QuotaExceeded` 错误带上被拒绝窗口的 JSON（`body`，例如 `{ status: "rejected", rateLimitType: "five_hour", resetsAt }`），经 `toSessionError` 写入 `response.body`，插件与 UI 无需解析消息文本。
- **Claude Agent 裸工具名**（v2.6.5）：`query-options.ts` 为工具设置 `toolAliases`（`ToolNames.short(name)` 不以 `mcp__opencode__` 前缀开头时映射为 `PREFIX + short`），`session.ts` 在 `emit` 前把顶层 assistant 消息中的 `tool_use.name` 还原为原名，并用还原后的名称判断是否调用了 OpenCode 工具。
- **无状态生成的重试**（v2.6.5）：`Generate.text`（HTTP `generate.text` 与 Code Mode `llm()`）统一使用 `ModelRetry.retryOneShot`（`ONE_SHOT_RETRIES = 3`，只重试可确认未执行的失败；`ContentFilter` 恒不重试；`x-should-retry` 优先）。
- **成本**：`ai/cost.ts` 的 `estimateCost` 按 `@opencode/ai` 路由模型的 `Cost`（`overrides` / `multipliers`，缓存写入价可按 `cacheTTL` 分档）和本次用量估算，结果写入流事件的 `usage.cost`；会话层 `session/usage.ts` 用 `Model.Info.cost` 兜底计费：按 `contextTokens` 选上下文价格档（`tier.type === "context"` 且超过 `tier.size`），按 input / output / reasoning 与缓存读/写（单一缓存写价）计算，provider 自报的 `usage.cost` 优先。
- **缓存策略**：`cache-policy.ts` 默认 `"auto"`：在最后一个工具定义、首个与最后一个系统段、对话尾部放置缓存断点（`CacheHint`），既复用工具/系统/项目前缀，又让长工具循环中最近对话前缀保持可复用；`"none"` 关闭自动断点但保留手写提示。Anthropic 风格网关与 Qwen 的断点能力差异由 `gatewayCache` / `QWEN` 处理（如 Gemini 只用最后一个断点，因此自动策略要考虑不要每步重建缓存）。缓存 TTL 由 `requestTTL(request)` 读取 `request.cache.ttl`；它在 `session/model-request.ts` 中由模型的 `cache.ttl` 写入（variant 不能设置 cache）。
:::

## 5. 与 Provider 模块的关系

:::card 模块分工
- 模型与凭据解析、provider 包加载属于 Provider 模块。
- 窗口上限改写与缓存亲和属于缓存适配章节。
- 本层重试只管一次 `llm.stream` 内的传输失败；Step 级恢复在执行生命周期。
:::

:::detail 与 Provider 模块的关系
- 模型与凭据的解析、provider 包加载在 [Provider 与模型解析](open:model-01-providers-models-auth)。
- 各 provider 对窗口上限的改写与缓存亲和（Claude / OpenAI caps、`PromptCacheKeyPlugin`、`OptimizePlugin`）在 [缓存与 Provider 适配](open:11-caching-providers)。
- 本层的重试只管"一次 `llm.stream` 内的传输失败"；Step 级的 overflow 压缩、媒体降级、签名错误恢复与输出续写在 [执行生命周期](open:04-step-lifecycle)。
- 各线协议的请求/流式差异、兼容字段与接入实现路线见 [API 协议兼容](open:api-01-api-compatibility)；本节只覆盖一次调用内的传输、错误与重试。
:::

## 6. 源码索引

:::detail 源码位置
- 对应源码：`packages/ai/src/{index,ai,effect,promise-api,effect-api}.ts`、`packages/ai/src/route/{client,executor,send,auth,transport/*}.ts`、`packages/ai/src/protocols/*`、`packages/ai/src/providers/*`、`packages/ai/src/provider-error.ts`、`packages/ai/src/cache-policy.ts`、`packages/core/src/model-retry.ts`、`packages/core/src/session/runner/retry.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
