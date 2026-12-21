---
level: 深入
minutes: 7
summary: 稳定前缀、压缩/媒体缓存策略、TTL 与 Provider 窗口上限。
tags: [缓存, 亲和, Provider, 上限]
questions:
  - 为什么尽量不改写已发送过的前缀？
  - Claude 1M 窗口为什么压缩在 367k？
  - OpenAI 的窗口上限是怎么被插件改写的？
source: OpenCode v2.6.7 (adc7011828)
---
# Prompt Cache 亲和设计与 Provider 限制适配

:::card 核心目标
- 让每一步请求的前缀与上一步尽可能逐字节相同，从而命中 provider 的 prompt cache。
- 只在必要时、且以最小代价改写前缀。
:::

:::detail 范围与源码依据
> 对应源码：`session/context.ts`（指令排序注释）、`session/compaction.ts`、`session/model-request.ts`、`session/affinity.ts`、`session/usage.ts`、`session/thinking-signature.ts`、`session/history.ts`、`plugin/provider/openai-context-caps.ts`、`plugin/provider/claude-context-caps.ts`、`plugin/optimize.ts`、`plugin/warming.ts`、`packages/ai/src/cache-policy.ts`、`packages/ai/src/protocols/utils/cache.ts`、`packages/ai/src/schema/options.ts`、`plugin/host.ts`（`session.model.request` 等钩子）

OpenCode 的上下文维护很多看似"过度设计"的细节，背后是同一个目标：**让每一步请求的前缀与上一步尽可能逐字节相同，从而命中 provider 的 prompt cache；同时只在必要时、且以最小代价改写前缀。**
:::

## 1. 前缀友好的布局

:::card 稳定前缀的排列
- 前缀从上到下依次是基础 system、模型身份、指令基线、工具定义与历史消息。
- 指令基线按"跨会话共享度"排序，`AgentInstructions` 永远放在最后。
:::

:::card 指令增量
- 指令源变化时不修改基线，而是把 `system` 更新消息追加到历史尾部。
- 只有压缩落地（纪元推进）时，基线才一次性更新为新值。
:::

:::card 压缩的缓存策略
- 摘要请求复用上一步缓存，后台预计算只摘要 anchor 之前的前缀。
- 后台摘要不立即换入；滚动压缩、媒体滞回与溢出逐级缩小都尽量保住前缀。
:::

:::card 会话亲和与缓存 TTL
- 亲和标识取父会话 / fork 源 / 自身会话 ID，随 HTTP 头与 `affinity` 字段发送。
- 从 provider usage 推断缓存 TTL，用于空闲摘要启动时刻与缓存余量判断。
:::

:::card 模型专属状态重放
- 只有同模型、同凭据才重放 `native` 元数据；空签名被拒后路由级启用 `requireSignature`。
- `toLLMMessages` 丢弃半截输出，确保重试不携带不可接受的内容。
:::

:::card Provider 缓存断点
- 默认 `auto` 在最后一个工具、首尾 system part 与最后一条消息放置 `CacheHint`；手动提示占用预算，默认上限 4。
- 只有 `capabilities.cache.explicit` 允许的端点写入内联断点；OpenAI 风格走 `prompt_cache_key` 与请求级 TTL。
- 完整断点策略、TTL 与缓存契约见 [提示词注入与缓存保持](open:14-prompt-injection-cache)。
:::

:::detail 前缀布局、指令排序与缓存策略
一次请求的稳定前缀从上到下排列为：

```text
[system[0] 基础 prompt（按模型可能被 OptimizePlugin 改写，同一模型恒定）]
[system[1] # Your Model（IdentityPlugin 注入的模型身份，随模型变化）]
[system[2] 指令基线：按"跨会话共享度"排序的来源依次拼接]
[tools    工具定义（同一 agent/policy/模型下稳定）]
[messages 历史：旧 → 新，压缩 / 指令更新只追加在尾部；媒体切割点带滞回]
```

### 1.1 指令排序

`SessionContext.select` 中 `Instructions.combine` 的顺序是有意设计的（源码注释）：

- 先是**跨会话最共享**的：Code Mode 目录、Code Mode Agents、MCP 说明、References、Skills、Machines；
- 然后是项目级：Discovery 指令、内置日期与环境、cwd 指令、Secrets、动态条目；
- **`AgentInstructions` 永远最后**：它随用户切换 agent 而变化，放最后可让前面的来源保持缓存前缀稳定。

### 1.2 指令增量而非回改基线

运行期间指令源变化时：

- 基线（`system[2]`，注入身份段之后）**不修改**——改它等于改写整个请求的前缀；
- 变化被渲染为一段 `system` 更新消息**追加在历史尾部**，模型按时间顺序读到"某项上下文已变更，以下为新值"；
- 只有压缩落地（纪元推进）时，`initial_values ← current_values`，基线才在新的边界后一次性更新为新值；压缩同时丢弃旧更新通知与旧历史，所以不存在"前缀在会话中途悄然变化"的情况。

### 1.3 压缩的缓存策略

| 场景 | 做法 | 原因 |
| --- | --- | --- |
| 摘要请求 | 发送**整段未修改的对话** + 末尾追加 user 摘要提示词；保留段（keep tail）也在其中 | 正常请求的前缀原封不动，摘要请求直接复用上一步刚写入的 cache |
| 摘要请求放不下 | 先退化为"去掉保留尾部"的旧历史原样发送；再退化为纯文本转录 | 尽量保留可复用的最长前缀；纯文本时不再共享前缀，因此也去掉了工具定义 |
| 后台预计算 | 只摘要 anchor **之前**的前缀（`messages.slice(0, anchorIndex)`） | 这个前缀正是上一步请求的主体，命中缓存；成本主要是摘要输出 |
| 后台摘要的持有 | 生成后**不立即换入**，等到自动压缩 `due()` 到期、冷恢复（`resume`），或手动 / 溢出压缩落地时才换入 | 提前换入会改写前缀，使之后每一步的缓存全部失效 |
| 换入时的尾部 | 保留 anchor 起的最近消息为 `<recent-context>`（上限 40% budget），超限则丢弃重写 | 尾部是刚写入缓存的最近消息，保留它们；过长才放弃 |
| 自动压缩后的请求 | checkpoint 作为**一条** `user` 消息（`<conversation-checkpoint>`）在前，新消息在后 | 压缩后形成新的稳定前缀 |
| 滚动压缩 | 更新摘要时，摘要把已有摘要合并进去，不在旧摘要前/中插入 | 一次压缩只产生一个新前缀 |
| overflow 重试 | `deliver` 中被拒后目标按 0.85/0.7/0.5/0.35 逐次缩小 | 字符估算可能误差大，逐级逼近，避免一次砍太多 |
| 媒体预算 | `trigger`/`target` 滞回，切割点每 `trigger - target` 才移动 | 避免每来一张图就重写整个前缀，使缓存逐轮失效 |
| 失败重试 | 通用重试失败不修改会话历史中的已完成消息；未产生输出的重试复用同一逻辑 Step 与 assistant ID | 重试请求尽量与首次请求字节一致 |
| 输出长度续写 | 新开 assistant 消息并在末尾追加一条 synthetic 续写提示 | 旧前缀不变，只追加 |

### 1.4 会话亲和（Affinity）

```ts
// session/affinity.ts
affinity(session) = session.parentID ?? session.fork?.sessionID ?? session.id
```

发往 provider 的 HTTP 头同时携带：

- `x-opencode-session-id` 为字面的 `session.id`；`x-session-affinity` / `X-Session-Id` / `x-opencode-session` 为 `affinity`（同一会话或同一父/源会话的请求落到同一缓存路由）；
- `x-opencode-parent-session-id` / `x-parent-session-id`：仅子代理；
- `x-opencode-project`、`x-opencode-client`、`User-Agent`；
- `ai.request` 的 `affinity` 字段（仅 `ses_<64位十六进制>` 形式时去掉前缀传入，供部分 provider 的缓存键使用）；
- `cache: { ttl }`：模型配置了 `cache.ttl`（如 `"5m"`、`"1h"`）时透传。

### 1.5 缓存 TTL 的探测与利用

`SessionUsage.cacheTTL(usage, metadataKey)` 从 provider 的原始 usage 中推断新写入缓存的寿命：

- Anthropic 风格：`native[key].cache_creation.ephemeral_1h_input_tokens > 0 → "1h"`，`ephemeral_5m_input_tokens > 0 → "5m"`；
- OpenAI 风格：`input_tokens_details / prompt_tokens_details` 下的 `cache_write_tokens_details.ttl_30m_tokens → "30m"`、`ttl_12h_tokens → "12h"`。

`Step.attempt` 成功结束时返回 `cache: { started, ttl: cacheTTL(...) }`；`runStep` 在会话即将空闲时把它传给 `precompute(..., { idle })`，`idleWindow` 用 `ttl ?? model.cache?.ttl` 决定空闲摘要的启动时刻（`start + ttl * 0.9`）与过期时刻；普通后台预计算用 `anchor.time.created + cacheLifetime(model.cache?.ttl)` 判断是否还剩至少 `CACHE_MARGIN`（30 秒），否则不启动，以免与用户的下一请求同时重建缓存。

### 1.6 模型/账户专属状态的重放

缓存命中依赖"provider 能识别出这是同一段对话"：

- 只有**同一模型**（同 provider、同 model id）且**同一凭据**（`sameCredential`）的消息才重放 `native` 元数据（item ID、加密推理、Gemini thought signature、调用侧证明）；换模型/账户时推理只保留可读文本，工具调用去掉 native；hosted 工具结果仅在同 provider 内保留 native，本地执行的工具结果要求同模型且同凭据（`canReplay`）；
- `ThinkingSignature` 在路由级（provider/model/baseURL）学习"必须带签名"：一旦因空签名被拒，之后该路由所有会话都启用 `requireSignature`，避免反复失败；
- 切换模型时 `model-switched` 消息只产生 `effort` 变化提示（同模型同 provider 内的推理档切换），不伪造其他内容；
- `toLLMMessages` 丢弃运行中/失败的半截输出（`cut` 规则），确保重试与后续请求不会携带 provider 无法接受的半块内容。
:::

## 2. Provider 限制适配

:::card 模型 limit 字段
- 有效输入窗口由 `input` 与 `context` 决定：`inputWindow = min(input, context)`。
- `outputLimit` 按输入大小拟合输出；不同 provider 插件可改写目录值。
:::

:::card OpenAI 上下文上限
- ChatGPT 方案默认 272k，`gpt-6.1` 起为 500k，`astra` 恒为 272k。
- 未登录时按价格档跳档点限制按量计费 GPT 模型的 input 上限。
:::

:::card Claude 上下文上限
- Claude 模型 `inputWindow > 432_000` 时，把 `limit.context` 设为 432_000。
- 默认留 15% 缓冲，432k × 0.85 = 367.2k，与原厂压缩点对齐。
:::

:::card 模型定制提示词
- `OptimizePlugin` 按模型 id / family / name 改写 `system[0]`。
- 支持 `override`、`append`、`after-first-line`；agent 自带 system 时跳过。
:::

:::card 请求传输与超时
- `model.transport = "websocket"` 时，主请求与原生压缩可用有状态 WebSocket。
- 空闲超时 30 分钟；http / ws 钩子族都会提供，`session.model.request` 可改 `baseURL` 与 `headers`。
:::

:::detail Provider 限制适配细节
### 2.1 模型 `limit` 字段

```ts
limit = { context: number, input?: number, output: number }
```

- `inputWindow(limit) = both ? min(input, context) : input || context || 0`——有效输入窗口。
- `outputLimit` 再按输入大小拟合请求输出（`min(目录 output 或 32k, 256k)`，留给窗口余量）。
- 不同 provider 插件可以**改写目录值**以贴合实际计费/限额策略。

### 2.2 OpenAI 上下文上限 `openai-context-caps`

插件 ID `opencode.provider.openai-context-caps`（`plugin/provider/openai-context-caps.ts`），通过 `ctx.model.transform` 在所有模型上调整 `limit.input` 与 `limit.context`：

- 背景：OpenAI 后端接受模型完整输入窗口，但 ChatGPT 方案中更大的请求消耗更多配额；ChatGPT 方案默认窗口为 272k，`gpt-6.1` 起为 500k，更新的模型假设保持 500k，`astra` 模型在所有版本保持 272k（`legacyInput = 272_000`，`currentInput = 500_000`）。
- 登录方式为 OAuth 且 methodID ∈ `chatgpt-browser`、`chatgpt-headless`、`chatgpt-token-sharing` 时视为 ChatGPT 方案（`signedIn`），应用 `cap(id)`：解析 `gpt-<major>[.<minor>]`，`major > 6 || (6 && minor >= 1)` 且非 astra → 500k，否则 272k；无法解析 → 500k。
- 未登录时，OpenAI 的 `gpt-<n>[.<n>]-(sol|terra)` 模型仍按 `cap(id)` 处理（Codex 的推荐值）；其余走 `standardInput(model)`：对按量计费的 GPT 模型（family 匹配 `/^gpt(?:-|$)/`，或 id/modelID 匹配 `/(^|[/.])gpt-/`），在所有比基础价（无 `tier` 的条目）至少一项更贵的价格档中取最小的 `tier.size` 作为 input 上限——即超过某个上下文长度后价格跳档，就限制在跳档点之前。
- 只有当 `SessionCompaction.inputWindow(model.limit) > input` 时才更新：`limit.input = input`，`limit.context = min(原 context 或 ∞, input + limit.output)`。
- 凭证切换时通过 `ProviderRefresh.onSwitch(...)` 重新加载并刷新 provider。

### 2.3 Claude 上下文上限 `claude-context-caps`

插件 ID `opencode.provider.claude-context-caps`：

- 对 `family` 以 `claude` 开头且 `inputWindow > 432_000` 的模型，把 `limit.context` 设为 `432_000`。
- 理由（源码注释）：1M 窗口的 Claude 模型每步都重发整个对话且计费所有 token，若任由会话涨到 850k，每步上下文成本约为在 367k 附近压缩的两倍；Anthropic 自身对这些模型默认在 367k 压缩（400k 工作窗口 − 20k 回复 − 13k 缓冲）。OpenCode 的自动压缩默认留 15%，432k × 0.85 = **367.2k**，与原厂行为对齐。

### 2.4 模型定制提示词 `OptimizePlugin`

`plugin/optimize.ts` 注册若干 `session.context` / `session.compaction` / `session.generate` 钩子：

```ts
hook(event):
  model = resolveModel(event)
  if 没有匹配该 model 的规则: return
  if agent 自带 system: return                        // 自定义 agent 提示词优先，不改写
  system = event.system[0]; if !system: return
  event.system[0].text = applyRules(system.text, model, Object.keys(event.tools))
```

- 规则按模型 id / family / name 匹配：OpenAI GPT 系列（`gpt` → `PROMPT_GPT`，`gpt-astra` → `PROMPT_ASTRA`/`PROMPT_ASTRA_6_3`，`gpt-6.2` 系列 → `PROMPT_GPT_6_2`）、Anthropic Claude（`append` 追加 `PROMPT_ANTHROPIC`）、Arcee Trinity、Meta Muse（`after-first-line` 或 `append`）、Kimi 家族（`append`）。
- 合并模式：`override` 整体替换；`append` 追加到末尾；`after-first-line` 插在首行之后（标题行保持在前）。
- 所有模板同样支持 `${OPENCODE_TOOL_GUIDANCE}` 占位符渲染。
- 由于改写只取决于模型与工具集合，对同一模型的所有会话仍然是一个稳定前缀。
- 完整匹配规则、各模板内容的逐项分析，以及从 txt 模板到 `system` 数组与 Provider 协议的加载链路见 [系统提示词](open:06-system-prompt)。

### 2.5 请求传输与超时

`model.transport` 可以是 `"websocket"`：

- 只有持久化 runner 的主请求与原生压缩 `compactNatively` 的 compaction 请求可以使用 stateful WebSocket（`webSocket: "session"`）；
- 空闲超时 `SessionModelTransport.IDLE_TIMEOUT_MS = 30 分钟`（或模型 `chunkTimeout`）；
- ws 与 HTTP 两套钩子族（`session.http.request/response`、`session.experimental.ws.handshake/send/receive`）都会被提供，由实际路由决定使用哪条通道；
- `session.model.request` 钩子可改写最终请求的 `baseURL` 与 `headers`（`model-request.ts` 的 `provider()` L637–657；v2.6.5 起 `provider()` 同时注入 `User-Agent`/`x-opencode-project`/`x-opencode-client`，无状态 `Generate.text`/Code Mode `llm()` 只带一次性 `x-opencode-session` 与这三个头，不带 session affinity/父会话头）。
:::

## 3. 何时缓存会（刻意）失效

:::card 不改写前缀
- 指令源变化、新用户消息 / 工具结果、输出长度续写、工具输出截断都不改写前缀。
:::

:::card 刻意失效的场景
- 媒体裁剪、普通自动压缩落地、空闲摘要冷恢复换入、overflow 压缩、切换模型与指令纪元推进。
- 其中空闲摘要只在缓存已过期后换入，损失为零。
:::

:::detail 缓存失效事件表
| 事件 | 是否改写前缀 | 是否可避免 |
| --- | --- | --- |
| 指令源变化 | 否（仅末尾追加 system 更新） | — |
| 新用户消息 / 工具结果 | 否（末尾追加） | — |
| 媒体超预算被裁 | 切割点移动时改写被裁前缀 | 滞回减少频率 |
| 普通自动压缩到期并落地 | 是（新 checkpoint 前缀） | 后台预计算减少等待，但落地时必然重写 |
| 空闲摘要冷恢复换入 | 是 | 仅在缓存已过期（`expires` 之后）才换，损失为零 |
| overflow 压缩 | 是 | 只能由 provider 拒绝触发 |
| 切换到不支持/不同模型 | 推理/原生状态不再重放 | 设计使然 |
| 指令纪元推进（压缩结束） | 基线变为当前值，但历史已被压缩重写 | 与压缩同一次发生 |
| 输出长度续写 | 否 | — |
| 工具输出被统一截断 | 截断是工具结果入库时的既定内容，之后不变 | — |
:::

## 4. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| 指令排序与设计注释 | `session/context.ts` L251–272 |
| 摘要/预计算缓存策略 | `session/compaction.ts`（多处注释与 `precompute`/`next`） |
| 亲和与会话头 | `session/affinity.ts`、`session/model-request.ts` L541–557 |
| 缓存 TTL 解析 | `session/usage.ts` L9–24 |
| 模型专属状态重放 | `session/runner/to-llm-message.ts` L243–331、`session/history.ts` L29–91 |
| 签名学习 | `session/thinking-signature.ts` |
| OpenAI caps | `plugin/provider/openai-context-caps.ts` |
| Claude caps | `plugin/provider/claude-context-caps.ts` |
| 模型提示词优化 | `plugin/optimize.ts`、`plugin/system-prompt/*.txt` |
| Provider 缓存断点策略与协议降级 | `packages/ai/src/cache-policy.ts`、`packages/ai/src/protocols/utils/cache.ts`、`protocols/anthropic-messages.ts`、`protocols/utils/bedrock-cache.ts`、`protocols/openai-chat.ts` |
| 缓存保活 | `plugin/warming.ts` |
| WebSocket 传输 | `session/model-transport.ts` |
:::
