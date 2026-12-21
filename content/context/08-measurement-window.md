---
level: 深入
minutes: 6
summary: 锚点估算、窗口天花板、摘要空间与上下文用量校准。
tags: [Token, 估算, 窗口, 可观测性]
questions:
  - 上下文大小是怎么估算的？
  - 什么时候触发自动压缩？
  - UI 里的上下文用量分桶怎么算出来？
source: OpenCode v2.6.7 (adc7011828)
---
# 度量与预算：Token 估算、窗口上限与上下文用量分析

:::card 两个核心数字
- 上下文维护的每一步判断（是否压缩、留多少输出、摘要请求缩到多大）都依赖两个数字。
- 一个是**当前 prompt 有多大**，另一个是**这个模型的窗口有多大**。
- 前者优先用 provider 实测数据、缺口用字符估算补齐；后者来自模型目录，可被配置 buffer 与 provider 插件修正。
:::

:::detail 范围与源码依据
> 对应源码：`packages/core/src/util/token.ts`、`session/compaction.ts`（`estimatePrompt` / `calculateCeiling` / `inputWindow` / `summaryRoom` / `estimatePart` / `estimateMedia`）、`session/context-usage.ts`、`session/context-usage-classify.ts`、`session/model-request.ts`、`server/src/handlers/session.ts`

上下文维护的每一步判断（是否压缩、留多少输出、摘要请求缩到多大）都依赖两个数字：**当前 prompt 有多大**，以及**这个模型的窗口有多大**。前者优先用 provider 的实测数据，缺口用字符估算补齐；后者来自模型目录，可被配置 buffer 与 provider 插件修正。
:::

## 1. 字符估算 `Token.estimate`

:::card 全局字符估算器
- 全局最粗的估算器：每 4 个字符约 1 个 token，公式为 `max(0, round(length / 4))`。
- 按 UTF-16 `length` 计，对中文等高信息密度文本会低估。
- 因此后面有 15% 的估算误差余量与 provider 实测锚点校准。
- 上下文用量分析模块更细：普通文本 4.0 字符/token，密集代码/schema/工具 I/O 用 3.5。
:::

:::detail 估算公式与使用范围
```ts
const CHARS_PER_TOKEN = 4
estimate(text) = max(0, round(length / 4))
```

这是全局最粗的估算器，用于消息、工具定义、系统提示、转录文本等。它按 UTF-16 `length` 计（对中文等高信息密度文本会低估；因此后面有 15% 的估算误差余量与 provider 实测锚点校准）。上下文用量分析模块则用更细的系数：普通文本 4.0 字符/token，密集代码/schema/工具 I/O 用 3.5（`estimateTokens(chars, cpt)`）。
:::

## 2. 当前请求大小 `estimatePrompt(context)`

:::card 锚点选取
- 可以作为锚点的必须是 `assistant` 消息，来自当前 provider，带 `tokens` 且无错误。
- `promptTokens` = `input + cache.read + cache.write`。
- 只信任当前 provider 的计数：另一家 provider 的计数可能描述当前模型无法重放的原生窗口，用它做锚点会严重低估。
:::

:::card 实测与估算
- 实测部分 = 锚点 `input + cache.read + cache.write + output + reasoning`。
- 锚点之后的所有消息（含后续 user、合成消息、本地工具结果）逐块重新估算。
- base transcript 只保留锚点及其之后的切片；找不到锚点时退回全量 `estimateRequest`。
:::

:::card 降级一致性
- 估算前先跑 `unsupportedParts` 与 `boundMedia`，与真实主请求的两次降级保持一致。
- 媒体不支持会变成短文本，被预算裁掉的旧媒体会变成固定说明文本。
- 近似：`boundMedia` 在估算路径只看到锚点之后的图片，图片密集型会话可能估算偏高。
:::

:::card 逐块估算
- 文本/推理按字符估算，`effort` 为 0，`tool-call` 估算名称与参数 JSON。
- `compaction` 按文本估算（加密原生 checkpoint 没有本地可测大小，按空文本近似）。
- 媒体固定估算：图片 1,500、PDF 2,000；视频/音频按 base64 长度折算。
- `tool-result` 按内容类型分别估算文本、媒体与 JSON。
:::

:::card 请求整体估算
- `estimateRequest` = system 文本 + 工具定义 + 全部消息的估算之和。
- 普通工具按名称、描述与 inputSchema 估算；工具组递归累加子项。
- `estimateMessage` 对每个 `ContentPart` 调用 `estimatePart` 求和。
:::

:::detail 估算流程、逐块规则与媒体系数
```ts
type Estimate = { measured: number; estimated: number }

// 可以作为"锚点"的 assistant 消息
hasMeasuredPrompt(message, modelRef):
  message.type == "assistant"
  && message.model.providerID == modelRef.providerID    // 只信任当前 provider 的计数
  && !message.error
  && message.tokens != undefined
  && promptTokens(message.tokens) > 0

promptTokens(tokens) = tokens.input + tokens.cache.read + tokens.cache.write
```

> 为什么只信任当前 provider？另一家 provider 的计数可能描述的是一个当前模型无法重放的原生窗口；此时历史里保存的是该窗口所代表的原始消息，而旧计数并未包含这些消息，用它做锚点会严重低估。

```ts
estimatePrompt(context):
  anchorIndex = 最后一条 hasMeasuredPrompt 的 assistant 下标
  anchor      = context.messages[anchorIndex]

  // 只把"锚点及其之后"存进 base transcript（锚点之前的内容已包含在锚点的实测计数里）
  base = baseTranscript({ agent, model, tools, initial, messages: messages.slice(max(0, anchorIndex)) })

  // 与真实主请求走同样的两次降级，得到"实际会发送的媒体"
  sent = boundMedia(unsupportedParts(base.messages, capabilities, provider, api))

  // 锚点自己的 output 已在其 usage 里，但它的本地工具结果 provider 从未见过，需要单独估算
  unmeasured = sent.filter(m => m.role != "assistant" || m.id != anchor?.id)

  if anchor 不是 assistant 或没有 tokens:
      return { measured: 0,
               estimated: estimateRequest({ system: base.system, tools: context.tools.definitions,
                                            messages: unmeasured }) }

  return {
    measured:  tokens.input + tokens.cache.read + tokens.cache.write
               + tokens.output + tokens.reasoning,
    estimated: Σ estimateMessage(m) for m in unmeasured
  }

total(estimate) = estimate.measured + estimate.estimated
estimateContext(context) = total(estimatePrompt(context))
```

要点：

- **实测部分包含了锚点那次响应的 `output` 与 `reasoning`**：它们会作为历史推理/文本出现在下一步请求里（受重放规则影响），因此计入 prompt 大小。
- **锚点之后的所有内容都重新估算**：包括后续的 user 消息、合成消息、以及锚点本地执行的工具结果（它们是 `role:"tool"`，与锚点 assistant 不是同一条消息）；若后面又出现新的 assistant，它是 unmeasured 的一部分，其输出文本/工具调用被逐块估算。
- **降级一致性**：估算前先跑 `unsupportedParts` 和 `boundMedia`，模型不支持的媒体会变成短文本，被预算裁掉的旧媒体会变成固定的说明文本。注释坦承这里存在一个近似：`boundMedia` 在估算路径里只看到"锚点之后"的图片，所以图片密集型会话可能估算偏高。

### 2.1 逐块估算 `estimatePart`

| 内容块 | 估算 |
| --- | --- |
| `compaction` | `Token.estimate(text ?? "")`（加密的原生 checkpoint 没有本地可测大小，按空文本近似） |
| `effort` | 0 |
| `text` / `reasoning` | `Token.estimate(text)` |
| `media` | `estimateMedia(mediaType, mediaBytes(media))` |
| `tool-call` | `Token.estimate(name + JSON.stringify(input))` |
| `tool-result`（`content` 类型） | 各子项：文本 `Token.estimate(text)`；媒体/文件 `estimateMedia(mime, uri.length)` |
| `tool-result`（`json` / `text` / `error`） | 字符串按 `Token.estimate(str)`，否则 `Token.estimate(JSON.stringify(value))` |

```ts
const IMAGE_TOKEN_ESTIMATE   = 1_500
const PDF_TOKEN_ESTIMATE     = 2_000
const VIDEO_BASE64_PER_TOKEN = 500     // Gemini 视频约 300 token/s，1 Mbit/s ≈ 167 KB base64/s
const AUDIO_BASE64_PER_TOKEN = 650     // 128 kbit/s 音频约 21 KB base64/s

estimateMedia(mime, base64Length):
  image/*             → 1_500
  application/pdf     → 2_000
  video/*             → max(1_500, ceil(base64Length / 500))   // 至少按一帧算
  audio/*             → ceil(base64Length / 650)
  其它                → 0
```

`mediaBytes(media)` 只统计内联载荷：base64 取字符串长度，bytes 取 `ceil(len/3)*4`，远程/引用型返回 0。

### 2.2 请求整体估算 `estimateRequest`

```ts
estimateRequest({ system, tools, messages }):
  Σ Token.estimate(part.text) for system
  + Σ estimateTool(t) for tools
  + Σ estimateMessage(m) for messages

estimateTool(tool):
  普通工具: Token.estimate(tool.name + tool.description + JSON.stringify(tool.inputSchema))
  工具组:   Token.estimate(tool.name + (tool.description ?? "")) + Σ estimateTool(子项)
```

`estimateMessage` 是对每个 `ContentPart` 调用 `estimatePart` 求和。
:::

## 3. 窗口模型

:::card 输入窗口
- 同时有 `input` 与 `context` 时取二者较小值，否则取存在的那个；都没有返回 0。
- 未知窗口在 `calculateCeiling` 中视为"没有窗口限制"（`+∞`），永不自动压缩。
- 未知窗口下只能靠 provider 拒绝触发 overflow 压缩；压缩请求预算按 `UNKNOWN_WINDOW = 200_000` 折算。
:::

:::card 自动压缩阈值
- 默认预留窗口的 15%，窗口 ≥ 2×16k 时至少预留 16k。
- 例：128k 窗口预留 19.2k、触发点 108.8k；200k 预留 30k、触发点 170k。
- `compaction.buffer` 可覆盖默认预留（百分比字符串如 `"20%"` 或直接给 token 数）。
- 旧配置键 `compaction.reserved` 映射到 `buffer`，`preserve_recent_tokens` 映射到 `keep.tokens`。
:::

:::card 摘要空间
- `summaryRoom` = `max(0, inputWindow - min(16k, output))`。
- 在 32k ≤ 窗口 < 约 106.7k 时预留恒为 16k，于是 `ceiling == summaryRoom`。
- 此时自动压缩总走"只发保留尾部之前的历史"路径：放得下原样发送，放不下降级为文本转录。
:::

:::card 预留缓冲的意义
- 触发阈值与摘要可用空间之间留出缓冲，越过阈值时整段对话往往仍能原样放进摘要请求。
- 这样能复用 prompt cache；源码注释提到真实会话中单步 p99 约增长 22k token。
:::

:::detail 窗口计算、阈值推导与摘要空间
### 3.1 输入窗口 `inputWindow(limit)`

```ts
inputWindow(limit):
  return (limit.input && limit.context) ? min(limit.input, limit.context)
       : limit.input || limit.context || 0
```

模型目录可能只给 `context`，也可能同时给 `input` 与 `context`（且有些目录或用户覆盖会把 `input` 报得比 `context` 大）。上下文窗口同时要容纳输入与输出，所以有效输入窗口取二者较小值；未知时返回 0，并在 `calculateCeiling` 中被解释为"没有窗口限制"（`+∞`，永不自动压缩，只能靠 provider 拒绝触发 overflow 压缩；压缩请求预算按 `UNKNOWN_WINDOW = 200_000` 折算）。

### 3.2 自动压缩阈值 `calculateCeiling`

```ts
const RESERVE_SHARE = 0.15       // 默认留出窗口的 15%
const RESERVE_MIN   = 16_000     // 至少留 16k；窗口过小时退回按 15% 留

calculateCeiling(limit, buffer?):
  window = inputWindow(limit)
  if window <= 0: return +∞

  // buffer 配置：字符串百分比 "20%" / "12.5%"，或直接给 token 数
  tokens = typeof buffer == "string" ? round(window * parseFloat(buffer) / 100) : buffer
  // 超出窗口的 buffer（比如为更大模型设的）视为无效，回退默认
  if tokens != undefined && tokens < window: return window - tokens

  reserve = max(floor(window * RESERVE_SHARE),
                window >= 2 * RESERVE_MIN ? RESERVE_MIN : 0)
  return window - reserve
```

默认值的直观效果：

| 窗口 | 预留 | 自动压缩触发点（ceiling） |
| --- | --- | --- |
| 24k | 15% = 3.6k（`window < 2×RESERVE_MIN` 时不留 16k） | 20.4k |
| 32k | max(4.8k, 16k) = 16k（`window >= 2×RESERVE_MIN`，取 16k） | 16k |
| 128k | max(19.2k, 16k) = 19.2k | 108.8k |
| 200k | max(30k, 16k) = 30k | 170k |
| 1M（Claude 经 caps 后 432k） | 见下 | 367.2k |

> 源码注释说明了为什么是 15% 且至少 16k："Above RESERVE_MIN, the margin between it and `summaryRoom` absorbs a large step past the trigger, so the whole conversation still goes out unchanged and reuses the cache. Single steps grew by up to ~22k tokens at p99 in real sessions."
>
> 也就是说：触发阈值与"摘要可用空间"之间留出缓冲，越过阈值时整段对话往往仍能原样放进摘要请求，从而复用 prompt cache。

配置 `compaction.buffer` 会覆盖默认预留（如 `"20%"` 表示上限 80% 时压缩）；旧配置键 `compaction.reserved` 在 `config/normalize.ts` 中映射到 `buffer`，`preserve_recent_tokens` 映射到 `keep.tokens`。

### 3.3 摘要空间 `summaryRoom`

```ts
// 留给摘要生成本身的最小空间是 RESERVE_MIN（或模型输出上限，取更小者）
summaryRoom(limit, output = RESERVE_MIN) = max(0, inputWindow(limit) - min(RESERVE_MIN, output))
```

在 `32k ≤ 窗口 < 约 106.7k` 时，窗口的 15% 小于 16k，预留恒为 16k，于是 `ceiling == summaryRoom`；此时自动压缩总是走"只发保留尾部之前的历史"的路径（`deliver` 的 `fit` 取 `summaryRoom`）：放得下时原样发送 `shrink.history`，放不下才降级为文本转录（`window < 32k` 时预留按 15% 计算，`ceiling` 会大于 `summaryRoom`）。
:::

## 4. 何时判定"该压缩了" `due`

:::card 立即跳过
- 最后一条消息是已完成压缩（`compaction` 且 `completed`）时返回 false。
- 让 runner 先按新历史重建请求，避免刚压缩完立刻再次压缩。
:::

:::card 原生窗口等待实测
- 加密原生窗口本地估不出大小，必须等它产生一次带 `tokens` 的响应再判断。
- 若最新实测锚点早于最近的原生 checkpoint，说明新窗口还没被测过，不触发。
:::

:::card 阈值比较
- `due` 最终比较 `total(estimate ?? estimatePrompt(context)) >= ceiling`。
:::

:::card 更严格的实测
- `measuredPrompt` 要求锚点的 `model.id`、`model.variant` 与当前一致，且 `agent` 也一致。
- 模型、推理档或 agent 任一变化后，旧实测值不能代表未变化请求的大小。
- 它用于压缩请求 `deliver` 判断"原样发送是否放得下"。
:::

:::detail `due` 与 `measuredPrompt` 实现
```ts
due(context, ceiling, estimate?):
  messages = context.messages
  last = messages.at(-1)
  // 刚完成一次压缩：让 runner 先按新历史重建请求，不要立刻再压缩
  if last?.type == "compaction" && last.status == "completed": return false

  // 加密的原生窗口本地估不出大小，必须等它产生一次带 tokens 的响应再判断；
  // 如果最新一条实测锚点早于最近的原生 checkpoint（说明还没测过新窗口），则不触发
  measured = 最后一条 hasMeasuredPrompt 的下标
  if measured < 最后一条 isNativeCompaction 的下标: return false

  return total(estimate ?? estimatePrompt(context)) >= ceiling
```

配套的 `measuredPrompt(context)` 更严格：它要求锚点的 `model.id`、`model.variant` 与当前一致，且 `agent` 也一致——模型/推理档/agent 任何一项变了，请求形状就变了，旧的实测值不能当作未变化请求的大小（用于压缩请求 `deliver` 里判断"原样发送是否放得下"）。
:::

## 5. 上下文用量分析（面向 UI / API）

:::card 两个读取入口
- `get` 返回聚合视图：窗口、缓存、媒体、prompt、桶与最近最多 200 个 step。
- `raw` 按 provider wire 顺序返回 system、tools 与消息片段的轻量索引。
- 它是运行时预算之外的**可观测性**实现，也是理解"模型到底看到了什么"的窗口。
:::

:::card 边界筛选与 prompt 来源
- `loadAndPrepare` 不强制只读在边界之后，遍历所有 completed compaction 作为候选起点。
- 解码并检查能否重放后取第一个可行窗口，同时应用指令纪元与原生窗口过滤。
- `prompt.system` 优先经真实 `select()` 取得（`live`）；不可用时从指令基线还原并推断（`estimated`）。
:::

:::card 15 个用量桶
- 桶包括 `baseline`、`agents_global`、`agents_local`、`mcp`、`skills`、`cm_catalog`、`codemode`、`files`、`shell`、`chat`、`reasoning`、`compaction`、`media`、`agents`、`notices`。
- system 片段按指令 source key 映射，工具定义统一归入 `cm_catalog`。
- 用户、合成、系统通知、assistant 与 compaction 内容分别按规则归类。
:::

:::card 用实测校准估算
- `attributeEpoch` 只遍历到最后一个 step 事件，使桶与 `lastStep` 一致。
- 相邻 step 的 prompt 差值若在估算的 0.3–3.0 倍内且非首步，采用差值做校准并按比例分配。
- 差值小于 0 且 reasoning 桶有量时按比例缩放 reasoning。
- 非首步且未换模型时，`cacheRead / prompt < 0.5` 记一次 cache miss。
:::

:::card 距压缩还有多远
- `resolveWindowLimits` 结合当前 `compaction.buffer` 计算 `limit`、`compactionTrigger` 与 `reserve`。
- UI 可用这些数字画出"距离自动压缩还有多远"。
:::

:::detail 聚合视图、读取路径、分桶规则与校准算法
`session/context-usage.ts` 提供 `get`（聚合视图）与 `raw`（按 wire 顺序的索引），是运行时预算之外的**可观测性**实现，也是理解"模型到底看到了什么"的最佳窗口。

### 5.1 两条读取路径

```ts
SessionContextUsage.get({ sessionID, topItems = 12, includeText = false }):
  p = loadAndPrepare(sessionID, includeText)
  limits = resolveWindowLimits(p.model)
  attr   = attributeEpoch(p.items, p.prompt, topItems)

  return {
    sessionID, throughSeq,
    compacted: compactionCount > 0, compactionCount,
    estimatedTotal: Σ bucket.tokens,
    window: { measured: lastStep.prompt, ...limits, lastOutput, lastReasoning, model },
    cache:  { last: { input, cacheRead, cacheWrite },
              session: { input, cacheRead, cacheWrite }, misses },
    media:  { count, bytes, dims? },
    prompt: { source: "live" | "estimated", system: [...], tools: [...] },
    buckets: [{ id, tokens, count, items: [{ label, tokens, chars, ref, … }] }],   // 按 tokens 降序
    steps:   最近最多 200 个 { seq, messageID, modelKey, prompt, input, output, reasoning,
                               cacheRead, cacheWrite, delta, primary, label }
  }

SessionContextUsage.raw({ sessionID, includePrompt }):
  // 轻量、按 provider wire 顺序返回 system 段、tools、各消息片段的标题/类别/字符/token/偏移
  // includePrompt 时附带文本
```

`loadAndPrepare` 的逻辑与 `SessionHistory` 高度对应但为了"可读原始量"做了两处不同：

1. **不强制只读在边界之后**：它收集所有 completed compaction 行的序号作为候选起点，对每个起点解码并检查能否重放（与当前模型一致或本地摘要），取第一个可行的窗口；
2. **同样应用指令纪元与原生窗口过滤**，此外还计算 `prompt.system`：优先通过挂载的 `SessionContext.Service` 做真实 `select()` 取得当前工具/指令列表（`source: "live"`）；不在当前 Location 或服务不可用时，从 `instruction_state.initial_values` + blobs 还原文本并用启发式推断（`source: "estimated"`）。基础提示词也会反映 `OptimizePlugin.apply` 对特定模型（按 id/name/family）的改写。

### 5.2 桶（Bucket）分类

`BucketID` 定义在 `schema/session-context-usage.ts`（`context-usage-classify.ts` 负责把消息归类到这些桶），共 15 个：

`baseline`、`agents_global`、`agents_local`、`mcp`、`skills`、`cm_catalog`、`codemode`、`files`、`shell`、`chat`、`reasoning`、`compaction`、`media`、`agents`、`notices`。

分类来源：

- system 片段按指令 source key 映射（`core/codemode → cm_catalog`、`core/mcp-guidance → mcp`、`core/instructions / core/cwd-instructions → agents_local / agents_global` 按路径是否位于全局配置或 home 下）；工具定义统一归入 `cm_catalog`，标签为 `Tool definitions (N)`。
- user 消息按技能文本、用户文本、附件文本、媒体分别归桶（`skills` / `chat` / `files` / `media`），媒体带 `bytes` 与可选宽高 `dim`。
- synthetic 消息按 `metadata.source`（`subagent → agents`、`codemode`、`shell`）或 `metadata.instruction.paths`（投影成 `agents_local/global`），否则 `notices`。
- system 更新通知按 `metadata.instructionSources` 路由到对应桶。
- assistant 内容：文本 `chat`、推理 `reasoning`、工具调用/结果按 `classifyToolCall`（`execute` 调用若只涉及文件/只涉及 shell 则分别归 `files`/`shell`，混合则归 `codemode` 并标记 `isCm` 与 in/out 方向；`skill`/`subagent`/`task`/文件工具/shell 工具各有映射）。
- compaction 消息归 `compaction`（原生窗口按其内容块估算，摘要文本按 4.0 字符/token，`<recent-context>` 部分按 3.1 字符/token 加权）。

### 5.3 用 provider 实测校准估算

`attributeEpoch` 不满足于静态估算：

```text
遍历 items（只到最后一个 step 事件为止，使 buckets 与 lastStep 一致）:
  累积 type=wire 的待定片段 pendingEvs、媒体统计、分类 pending 计数
  遇到 type=step（某条带 tokens 的 assistant）:
      delta = 本次 prompt - 上次 prompt（跨模型切换或首步时 delta = prompt）
      若 delta < 0 且 reasoning 桶有量：按比例缩放 reasoning（说明 provider 在新 user turn 丢弃了旧思考）
      estSum = pendingEvs 的估算总和
      ratio  = delta / estSum；若 0.3 ≤ ratio ≤ 3.0 且不是首步 → 采用 delta 做校准
      把 delta 按比例分配给 pendingEvs（最后一个吸收舍入余数），commit 到各桶
      记录该 step 的 primary 桶（待定片段中 token 最多者）、label、delta 等
      统计 cache miss：非首步且未换模型时，cacheRead / prompt < 0.5 记一次 miss
  若没有任何 step 事件（还没测过）：把待定片段的静态估算原样 commit
```

`resolveWindowLimits(modelRef)` 再结合当前配置的 `compaction.buffer` 计算并返回：

```ts
{ limit: inputWindow(info.limit),
  compactionTrigger: round(calculateCeiling(...)),
  reserve: limit - compactionTrigger }
```

UI 可以用这些数字画出"距离自动压缩还有多远"。
:::

## 6. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| `Token.estimate` | `packages/core/src/util/token.ts` |
| `estimatePrompt` / `estimatePart` / `estimateMedia` / `estimateRequest` | `session/compaction.ts` L1318–1475 |
| `calculateCeiling` / `summaryRoom` / `inputWindow` | `session/compaction.ts` L1354–1382 |
| `hasMeasuredPrompt` / `measuredPrompt` | `session/compaction.ts` L1384–1406 |
| `due` | `session/compaction.ts` L596–605 |
| 输出上限 `outputLimit` | `session/model-request.ts` L105–113 |
| 上下文用量 `get` / `raw` | `session/context-usage.ts` L807–1033 |
| 用量校准 `attributeEpoch` | `session/context-usage.ts` L595–788 |
| 分类规则 | `session/context-usage-classify.ts` |
| HTTP 接口 | `packages/server/src/handlers/session.ts`（`session.contextUsage`、`session.contextRaw`） |
:::
