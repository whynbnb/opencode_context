---
level: 深入
minutes: 10
summary: 触发、摘要模板、保留段拆分、deliver 收缩与五级转录退化。
tags: [压缩, 摘要, 收缩, 重试]
questions:
  - 压缩摘要长什么样、怎么校验？
  - 压缩请求自己太长被拒绝怎么办？
  - 哪些最近消息会被原样保留？
source: OpenCode v2.6.7 (adc7011828)
---
# 总结式压缩：触发、摘要、收缩与落地

:::card 总结式压缩
- 2.x 默认压缩机制（`compaction.type` 为 `"summary"` 或未配置时）。
- 让模型把旧对话压成固定结构的 Markdown 检查点。
:::

:::card 保留与落地
- 保留最近 `keep` 个 token 的原文，用 `metadata.keepID` 引用而不是复制存储。
- 结果作为一条完成的 `compaction` 消息写入历史，成为后续历史读取的边界。
:::

:::detail 概览与源码依据
> 对应源码：`packages/core/src/session/compaction.ts`（主体 L286–1138）、`session/compaction-background.ts`、`session/compaction-subagents.ts`、`session/compaction.ts` 的 `buildPrompt` / `SUMMARY_TEMPLATE` / `deliver` / `flattenAndDropOldest`

总结式压缩是 2.x 默认的压缩机制（模型 `compaction.type` 为 `"summary"` 或未配置时）。它做三件事：

1. 让模型把旧对话压成一份**固定结构的 Markdown 检查点**（Objective / Requirements / Decisions / Work State / Next Move / Relevant Files / Important Context）；
2. 保留摘要旁边**最近 `keep` 个 token 的原样文本**（`<recent-context>`），用引用 `metadata.keepID` 而不是复制存储；
3. 把结果作为一条完成的 `compaction` 消息写入历史，从此历史读取只从这条消息开始，直到下一次压缩。
:::

## 1. 设置与常量

:::card 默认设置
- `auto: true`：自动压缩开关，手动 `/compact` 不受此限制。
- `keep: 15_000`：摘要旁原样保留的最近对话 token 数。
- `background: true`：接近阈值时后台预写摘要；`buffer` 未设时用 15% / 至少 16k。
:::

:::card 收缩与窗口常量
- `SHRINK_STEPS`：`0.85 / 0.7 / 0.5 / 0.35`，每次被拒后缩小重试目标。
- 预留默认 15%、最小 `16_000`；窗口未知时按 `200_000` 计算。
- 摘要输出尽量争取 `32_000`；转录退化共五级。
:::

:::card 估算与后台摘要
- 转录截断每侧保留 1000 字符；图片/PDF 分别估 1500/2000 token。
- 后台摘要提前 `60_000` token 启动；假定缓存寿命 5 分钟并留 30k 余量。
- 换入预备摘要时尾部最多占 40%；累计失败 2 次后不再预计算。
:::

:::detail 默认设置与常量表
```ts
// State 默认值（可被 config.compaction 覆盖，见 config/plugin/observers.ts）
Settings = {
  auto: true,          // 自动压缩开关（手动 /compact 不受此限制）
  buffer: undefined,   // 窗口预留：百分比字符串或 token 数；未设为 15% / 至少 16k（见上一章）
  keep: 15_000,        // 摘要旁原样保留的最近对话 token 数
  background: true,    // 接近阈值时后台预写摘要
}
```

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `SHRINK_STEPS` | `[0.85, 0.7, 0.5, 0.35]` | provider 每次报"太长/太大"后，下一次重试目标降为首次被拒请求大小的比例 |
| `RESERVE_SHARE` | `0.15` | 默认预留窗口比例 |
| `RESERVE_MIN` | `16_000` | 预留最小 token；也是摘要输出至少保留的空间 |
| `UNKNOWN_WINDOW` | `200_000` | 模型窗口未知时压缩请求假定的大小 |
| `SUMMARY_OUTPUT_FLOOR` | `32_000` | 即使估算余量紧张，摘要输出也尽量保留的上限（下限语义：尽量给到 32k） |
| `TRANSCRIPT_LEVELS` | `[0, 1, 2, 3, 4]` | 转录退化的五级：完整 → 截断输出 → 去掉输出并截断输入 → 只留用户文本 → 省略 |
| `TRANSCRIPT_CLIP` | `2_000` | 被截断内容保留首尾各 1000 字符，中间标注省略字符数 |
| `IMAGE_TOKEN_ESTIMATE` | `1_500` | 图片估算 |
| `PDF_TOKEN_ESTIMATE` | `2_000` | PDF 估算 |
| `VIDEO_BASE64_PER_TOKEN` / `AUDIO_BASE64_PER_TOKEN` | `500` / `650` | 音视频按 base64 长度估算 |
| `PRECOMPUTE_LEAD` | `60_000` | 距上限多少 token 时启动后台摘要 |
| `CACHE_LIFETIME` | `5 min` | 未配置 TTL 时 prompt 缓存的假定寿命 |
| `CACHE_MARGIN` | `30_000` | 距缓存过期不足此时不启动后台摘要 |
| `PRECOMPUTED_TAIL_SHARE` | `0.4` | 换入预备摘要时，保留尾部的最大占比 |
| `PRECOMPUTE_MAX_FAILURES` | `2` | 累计失败达到 2 次后不再启动新的后台摘要（计数随持有的摘要条目沿用，直到下一次压缩清空） |
:::

## 2. 触发与总控 `compact(trigger)`

:::card 触发类型与门控
- `Trigger` 分 `auto`、`overflow`、`manual` 三种。
- 自动压缩关闭时只有手动可以压缩，`overflow` 也不行。
- `auto` 还要再确认一次 `due()` 才真正执行。
:::

:::card 总控流程
- 先取消空闲摘要定时器，取出并移除后台预备摘要。
- 选择摘要模型并计算目标预算；`overflow` 首目标为被拒大小的 85%。
- 依次分派：预备摘要 → 原生压缩 → `summarize`。
:::

:::card 结果发布与记账
- 非手动压缩在等待任何东西之前先发布 `Started`。
- `publish` 写入 `Ended` / `Failed`，可附带子代理与后台任务列表。
- 每次模型调用都记账并发布 usage，失败的压缩也计费。
:::

:::card 事件投影为消息
- `started` 投影为 running 的压缩消息。
- `ended` 更新或追加 completed 消息，并推进指令纪元。
- `failed` 仅标记失败，历史读取不把它当作边界。
:::

:::detail compact 总控与事件投影源码
```ts
type Trigger =
  | { reason: "auto";     context: Loaded; estimate?: Estimate }
  | { reason: "overflow"; context: Loaded; estimate?: Estimate }   // provider 刚以过长拒绝
  | { reason: "manual";   context: Loaded; inputID: MessageID }    // /compact 控制项
```

```ts
compact(trigger):
  settings = state.get()
  context  = trigger.context
  FiberMap.remove(timers, context.session.id)       // 取消该会话待触发的空闲摘要定时器

  // 1. 自动压缩关闭时，只有手动可以压缩（overflow 也不行）
  if trigger.reason != "manual" && !settings.auto: return { status: "skipped" }

  // 2. auto 还要再确认一次"确实到期"（runner 每步都调用，绝大多数时候跳过）
  if trigger.reason == "auto":
      ceiling = calculateCeiling(context.model.limit, settings.buffer)
      if !due(context, ceiling, trigger.estimate): return { status: "skipped" }

  // 3. 取出该会话可能存在的后台预备摘要（取出即移除）
  held = precomputed.get(context.session.id); precomputed.delete(context.session.id)
  native = context.model.compaction?.type == "native"

  // 4. 选摘要模型：优先 compaction agent 自己的模型，否则沿用会话模型
  model = selectModel(context, settings.buffer, native)
          // → { context: 使用该模型后的 Loaded, cap: 目标大小 }
          // cap = calculateCeiling(model.limit, buffer)，未知窗口则按 UNKNOWN_WINDOW 折算
          // native 压缩不经过 compaction agent 模型

  // 5. overflow 的首个目标：首次被拒估计值的 85%，且不超过 cap
  budget = trigger.reason == "overflow"
         ? min(model.cap, floor(total(trigger.estimate ?? estimatePrompt(context)) * SHRINK_STEPS[0]))
         : model.cap

  selected = model.context === context ? trigger : { ...trigger, context: model.context }

  // 6. 非手动时发布 Started（自动压缩在等待任何东西之前就显示为运行中；
  //    手动压缩的 Started 已由 runner 在投递 /compact 项时发布）
  if trigger.reason != "manual":
      bus.publish(SessionEvent.Compaction.Started, { sessionID, reason: "auto" })

  // 7. 执行：能换入预备摘要就换，否则按 native / summary 分派
  result =
    held ? usePrecomputed(selected, held, budget, native)
         : native ? compactNatively(selected, budget, settings.keep)
                  : summarize(selected, budget, settings.keep)

  // 8. 发布 Ended / Failed
  match result:
    success(r) → publish(result.native === undefined ? selected : trigger, r)
    failure(f) → publish(selected, f)
```

`publish(trigger, outcome)` 负责把结果落为持久事件：

```ts
publish(trigger, outcome):
  reason = trigger.reason == "manual" ? "manual" : "auto"
  usage  = spent.get(sessionID)                   // 本次压缩累计花费（可能包含多次尝试与后台调用）

  if outcome 是 failure:
      bus.publish(Compaction.Failed, { sessionID, reason, inputID?,
                                       error, ...usage })
      return { status: "failed", error }

  // compaction_jobs flag 开启时，在"落地时刻"采集子代理与后台任务列表
  lists = flags.enabled("compaction_jobs")
        ? { subagents: collectSubagents(store, jobs, sessionID),    // 运行中优先 + 最多10个最近空闲，最多20个
            background: collectBackground(jobs, sessionID) }        // 该会话自己的后台任务，最多20个
        : {}
  metadata = 合并 lists 与 outcome.metadata（含 keepID）

  bus.publish(Compaction.Ended, {
      sessionID, reason, model: context.model.ref, credentialID,
      native: outcome.native, text: outcome.text, ...usage
  }, { metadata })
  return { status: "completed" }
```

`Spent` 记账：每次模型调用一结束（无论成功、失败、中断）就通过 `spend()` 记录 usage 并发布 `session.usage.recorded`（source: `"compaction"`），因此失败的压缩也被计费与展示；`ensuring` 在压缩结束时清理该会话的累计表。后台摘要用独立的 `usage` 数组收集，直到被换入时再合并进 `spent`。

### 2.1 事件投影为消息

`session.compaction.started` → `SessionMessage.CompactionRunning`（`status: "running"`，id 为 `inputID ?? 事件 id`）。

`session.compaction.ended` → 若存在 running 压缩消息则更新它，否则追加一条 `CompactionCompleted`：

```ts
{ type: "compaction", status: "completed", id, reason,
  model, credentialID, native, summary: event.text,
  cost, tokens, metadata: { ...running.metadata, ...event.metadata },
  time }
```

然后 `projector.ts` 对同一事件调用 `InstructionState.advanceEpoch(db, sessionID, event.durable.seq)`（见指令章节）。从下一次历史读取开始，这条 completed 行就是新的边界。

`session.compaction.failed` → 把 running 行更新为 `status: "failed"`（或追加失败行），历史读取不把它当边界。
:::

## 3. 摘要请求的提示词

:::card 摘要模板
- 固定结构：Objective、Requirements、Decisions、Work State、Next Move、Relevant Files、Important Context。
- Work State 再分 Completed / Active / Blocked；Relevant Files 最多 15 项。
:::

:::card 摘要规则
- 每节使用单行短横线要点，不写散文段落或嵌套列表。
- 保留精确的文件路径、符号、命令、错误串、URL 与标识符。
- 只结转仍未解决的用户请求，保留原话，不提摘要过程。
:::

:::card 首次与更新提示词
- 首次要求把对话总结成可交接的结构化摘要。
- 更新要求合并成一份摘要，新历史优先于旧检查点。
- 不重放旧的包装标签，并省略模型已知的指令与环境设置。
:::

:::card 校验与 NUDGE
- 回复需包含模板中的任一标题行。
- 未填模板时追加一条 `NUDGE` 再试一次。
- 仍不满足则以模板不符或空摘要失败。
:::

:::detail 提示词模板、规则与校验
### 3.1 摘要模板 `SUMMARY_TEMPLATE`

```markdown
## Objective
- [one or two brief sentences describing what the user is trying to accomplish]

## Requirements
- [constraints, preferences, requirements, and scope boundaries stated by the user, or "(none)"]

## Decisions
- [decisions already made and why, or "(none)"]

## Work State
Break the objective into smaller goals and report which are completed, which are being worked on, and which are blocked.
### Completed
### Active
### Blocked

## Next Move
1. [ordered list of next actions, or "(none)"]

## Relevant Files
... Include at most 15, most important first ...
- `[file or directory path]`: [brief reason it matters]

## Important Context
- [facts the next agent cannot continue without and cannot easily find on its own; or "(none)"]
```

### 3.2 规则 `SUMMARY_RULES`

- 每节简洁，使用单行短横线要点，不写散文段落或嵌套列表；
- 优先短引用而不是详述；下一个 agent 能从代码或列出的文件恢复的信息可省略；
- 保留精确的文件路径、符号、命令、错误字符串、URL、标识符；
- 只结转**仍未回答或仍需行动**的用户问题/请求，已被更新历史解决的不再重复，保留原话；
- 保留重要流程状态（未提交 / 已提交 / 已推送 / 评审中 / 已合并）；
- 不要提及摘要过程或"上下文被压缩"这件事。

### 3.3 首次 vs 更新 `buildPrompt(update, legacy, jobs)`

- **首次**（历史里没有前置 completed compaction）：

```text
You MUST summarize the conversation above into a structured summary that will be given to another agent to resume the work.
（shared）
```

- **更新**（已经存在摘要，正在滚动更新）：

```text
Update the existing checkpoint in the conversation above into one consolidated summary.
[legacy: 若旧摘要含 "## Additional Context" 标题，追加说明要求按新格式重写而不是把旧细节带下去]
Newer history always takes precedence over the existing checkpoint. Preserve previous information unless newer history clearly contradicts, supersedes, resolves, or makes it stale. If something is no longer relevant to continuing the work, you may remove it.
Incorporate newer requirements, decisions, progress, and context. Reconcile Work State and Next Move: move completed work out of Active, remove resolved blockers and answered questions, and preserve unresolved or pending work.
Return only the updated Markdown sections. Do not reproduce the `<conversation-checkpoint>`, `<summary>`, `<recent-context>`, ... wrapper tags from the previous checkpoint.
（shared）
```

- **shared** 包含一句关键约束：

```text
Summarize only what the user and the assistant said and did. Leave out instructions and setup the assistant was given rather than told by the user: repository conventions, instruction files such as AGENTS.md, and environment details like the session ID. The next agent receives current versions of all of these separately.
```

加上模板、规则、"Do not continue the task or call tools."、"Return only the structured summary in the requested format. Do not include a preamble, explanation, or other commentary."

（`jobs` 为真时提及 `<subagents>` / `<background-work>` 包装标签和 "this session's ID" 说法，因为此时检查点会列出会话 ID 等。）

### 3.4 校验与 NUDGE

`headings = SUMMARY_TEMPLATE 中以 "##" 开头的行`；`filled(text)` 判断回复是否包含其中任意一个标题行。若首次回复没填模板，再追一条：

```text
The previous response did not fill in the required summary template. Do not call tools. Return the summary as text using the exact section headings from the template.
```

仍不满足则失败：`compaction.failed`，消息为 `"Compaction summary did not match the required template"`（有回复文本但格式不对）或 `"Compaction produced no summary"`（空回复）。
:::

## 4. `summarize`：拆分保留段、准备请求、投递

:::card `summarize` 总览
- 拆分保留段得到 `keepID`，并构造首次或更新提示词。
- 非空闲的后台摘要不保留 recent，空闲摘要可保留。
- 先 `prepare` 请求，再交给 `deliver` 执行收缩投递。
:::

:::card 保留段拆分
- 跳过无文本消息，从最新往回累加 `Token.estimate + 1`。
- 单条消息本身超过 `keep` 时会一起被摘要。
- 全部放得下时只保留最近一次任务输入；仅一轮对话时按旧摘要决定保留或全摘要。
:::

:::card 滚动压缩示例
- 摘要请求发送整段对话，再在末尾追加摘要提示词，可复用缓存前缀。
- 新请求以 `<conversation-checkpoint>` 作为一条 user 消息开头。
- 摘要旁保留的尾部会在下次滚动时被新摘要覆盖。
:::

:::card 摘要生成流与输出拟合
- 聚合 `text-delta`；非后台时实时发布 `session.compaction.delta`。
- `finish` 时先记账，再按 finish reason 分类成功或失败。
- 发送前用 `fitOutput` 收紧 `maxTokens`，尽量保留输出空间。
:::

:::detail summarize 源码与保留段拆分
```ts
summarize(trigger, budget, keep, background?):
  context  = trigger.context
  messages = background?.messages ?? context.messages     // 后台摘要只覆盖 anchor 之前的消息
  split    = splitConversation(messages, keep)
  if split == undefined: fail NOTHING_TO_COMPACT ("Nothing to compact yet")

  // 非空闲的后台摘要不保留 recent（它只负责 anchor 之前的旧历史）；
  // 空闲摘要可能只多出一条回复，因此保留 keepID 以便换入时带上最近的对话
  keepID = (background && !background.idle) ? undefined : split.keepID

  previous = messages[0] 是 completed compaction ? messages[0] : undefined
  prompt   = buildPrompt(previous != undefined,
                         previous?.summary.includes("## Additional Context") ?? false,
                         flags.enabled("compaction_jobs"))

  prepared = prepare(context, messages, budget)
      // = requests.compaction({ session, agent: context.agent.id, model: context.model,
      //      tools: context.tools, system, messages: transcript(context, messages),
      //      inputTokens: { measured: budget, estimated: 0 } })
      // → 运行 session.compaction 钩子；maxTokens = outputLimit(limit, budget)

  measured = trigger.reason == "overflow" ? undefined : measuredPrompt({ ...context, messages })

  send = (request, size?) =>
      prompted = { ...request, messages: [...request.messages, Message.user(prompt)] }
      prompted = fitOutput(prompted, context.model.limit,
                           size && { ...size, estimated: size.estimated + Token.estimate(prompt) })
      reply = stream(context, prompted, prepared, background)
      if filled(reply.text): return reply
      nudged = 追加 Message.user(NUDGE) 后再 fitOutput
      retry  = stream(context, nudged, prepared, background)
      if filled(retry.text): return retry
      fail { type: "compaction.failed", message: ... }

  overhead = Token.estimate(prompt) + Token.estimate(NUDGE)
  fit = trigger.reason == "overflow"
      ? budget
      : max(budget, summaryRoom(context.model.limit, prepared.request.maxTokens))
  result = deliver(trigger, prepared, budget - overhead, send, {
      fit: fit - overhead,
      history: withoutTail(prepared.request, keepID),   // 去掉保留尾部之后的请求（旧历史）
      measured,
      text: trigger.reason == "overflow",               // overflow 时绝不原样再发
  }, background)

  if !keepID: return result
  return { ...result, metadata: { keepID, ...result.metadata } }   // 钩子可自带 metadata
```

### 4.1 保留段拆分 `splitConversation`

```ts
splitConversation(messages, keep):
  // 可序列化的消息（recent-text 空串的类型被忽略：compaction、system、idle 等）
  entries = messages.flatMap(m => { const text = messageToText(m); return text ? [{ message:m, text }] : [] })
  if entries 为空: return undefined
  return { keepID: entries[recentStart(entries, keep, previousCompaction(messages))]?.message.id }

recentStart(entries, keep, previous):
  // 从最新往回累加，每个消息大小 = Token.estimate(text) + 1（分隔符与取整余量）
  // 单条消息本身超过 keep 时它会被一起摘要
  start = oldestToDrop(entries, e => Token.estimate(e.text) + 1, keep)
  if start > 0: return start

  // 全部都能放进 keep：只保留最近的"一次输入"（user 或 automation 合成），
  // 而不是把整个对话复制一份到摘要旁边
  latestInput = entries.findLastIndex(e => isTaskInput(e.message))
  if latestInput > 0: return latestInput

  // 只有一轮对话：
  //   若之前已有摘要并带着 recent-context → 全保留，只摘要旧的摘要之前的内容
  //   否则全部摘要，什么也不保留
  return (previous && SessionRecentText.kept(previous)) ? 0 : entries.length
```

其中 `isTaskInput(message)` = `type === "user"` 或 `synthetic && metadata.source === "automation"`。

### 4.2 示例：滚动压缩的形态

源码顶部的注释给出了完整示意：

```text
第一次:  [E1 … E8][E9 E10]                  →  [S1 + "E9 E10"]
再次:    [S1 + "E9 E10"][E11 … E18][E19]    →  [S2 + "E19"]      S2 覆盖整个当前对话

E = 一次对话往返（一条 user 消息及其后的所有回复）；S = 摘要；
[S + "…"] = 一个 checkpoint：摘要 + 最新的 keep token 消息，按其首条消息 keepID 引用，发送时序列化为文本

摘要请求发出的是整段对话（包括摘要旁边保留的尾部），然后在末尾追加摘要提示词：
  [system][S1 + "E9 E10"][E11 … E18][E19][prompt]   + 若回复漏模板则再加一条 NUDGE
这样保持了正常请求的前缀，摘要请求可以复用 prompt cache

之后的新请求以 checkpoint 作为一条 user 消息开头：
  <conversation-checkpoint>
    <summary>S2</summary>
    <recent-context>E19</recent-context>
  </conversation-checkpoint>
  [新消息…]
```

### 4.3 摘要生成流 `stream`

- 调用 `llm.stream(request, prepared.options)`，聚合 `text-delta` 为 `text`；
- 非后台时把每个文本增量作为 ephemeral 的 `session.compaction.delta` 发布给 UI；
- 收到 `finish` 时先记账 `spend(sessionID, record(event.usage, cost), background?.usage)`，再按 finish reason 分支：
  - `unknown` → AIError `Provider(problem: "incomplete-stream")`；
  - `error` → `"Compaction generation failed"`；
  - `length` → `compaction.failed: "Compaction summary reached the output token limit"`；
  - `content-filter` → 内容过滤错误；
  - 其它（`stop` 等）→ 成功。
- 提供 `prepared.context ?? Context.empty()`（WebSocket 连接池与插件 tap）。

### 4.4 输出上限拟合 `fitOutput`

`prepare` 是按 `budget` 的输入估算来算 `maxTokens` 的；但 `deliver` 有可能发送比 `budget` 更大的请求（例如整段对话超出阈值后仍原样发送）。为了不把输出空间挤没，发送前会重新收紧：

```ts
fitOutput(request, limit, size?):
  if request.maxTokens == undefined: return request
  input = size ?? { measured: 0, estimated: estimateRequest(request) }
  maxTokens = min(request.maxTokens,
                  max(outputLimit(limit, input),                            // 按正常余量算
                      min(SUMMARY_OUTPUT_FLOOR,                             // 但至少争取
                          outputLimit(limit, { measured: total(input), estimated: 0 }))))  // 不留估算误差时的余量
  return maxTokens == request.maxTokens ? request : { ...request, maxTokens }
```
:::

## 5. `deliver`：带反馈的收缩重试循环

:::card deliver 收缩策略
- 未被拒绝时尽量原样发送，以复用 prompt 缓存。
- 被拒后按 `SHRINK_STEPS` 逐次缩小目标，并从零重新裁剪转录。
- 体积或媒体限制只转文本不消耗拒绝次数；其他错误走重试策略。
:::

:::card 五级退化转录
- 从完整 → 裁剪输出 → 去输出并裁剪输入 → 只留用户文本 → 省略。
- 按级别从最老回合开始降级，最新一轮永不被完全省略。
- 转录不带工具定义，包成单条 user 消息接在 lead 之后。
:::

:::card 钩子直供摘要
- `session.compaction` 钩子可在事件中直接给出 `result`。
- `deliver` 在进入循环前短路调用 `fromHook`。
- 直接记账并返回摘要结果，不调用模型。
:::

:::detail deliver 收缩循环与五级退化
这是压缩最复杂、也最能体现工程保守性的部分：**只要 provider 还没拒绝，就尽量原样发送以复用缓存；一旦被拒绝，就逐步把转录退化为纯文本并缩小目标。**

```ts
deliver(trigger, prepared, target, send, shrink = { fit: target, history: prepared.request }, background?):
  context = trigger.context
  // 钩子直接提供摘要时（session.compaction 钩子返回 result）不调用模型
  if prepared.event.result: return fromHook(context, prepared.event.result, background)

  policy   = SessionRunnerRetry.policy(context.session.id)
  rejections = 0
  rejected   = undefined      // 首次被拒请求的大小
  asText     = shrink.text ?? false
  fit        = shrink.fit

  loop:
    measured  = rejections == 0 ? shrink.measured : undefined

    // 1. 尝试原样发送（不降级为文本时）
    unchanged = asText ? undefined
      : (measured ? total(measured) : estimateRequest(prepared.request)) <= fit
          ? prepared.request                                   // 整段对话估计放得下
          : estimateRequest(shrink.history) <= target
              ? shrink.history                                // 去掉保留尾部后的旧历史放得下
              : undefined

    // 2. 否则文本化历史并把最老的交涉逐级缩短
    request = unchanged
           ?? flattenAndDropOldest(shrink.history, context, target)
           ?? (rejections > 0 ? undefined
               : asText ? flattenAndDropOldest(shrink.history, context, +∞)  // 文本化但放不下 → 全留，交给 provider 判定
                        : shrink.history)                                    // 连文本化都不行 → 仍原样发（缓存优先）
    if request == undefined:
        fail compaction.failed: "The compaction request cannot be reduced further without losing the latest exchange or checkpoint"

    size = (request === prepared.request) ? measured : undefined
    attempt = send(request, size)          // 结果化，不抛出 AIError
    if success: return attempt.value
    cause = attempt.failure
    if cause 不是 AIError: fail cause      // 模板不合法等不可用回复，永不重试

    error    = toSessionError(cause)
    tooLarge = cause.reason._tag == "PayloadTooLarge"

    // 3a. 体积/媒体限制：把"原样对话/旧历史"退化为文本，不消耗拒绝次数
    if (tooLarge || reason == "MediaLimit")
       && (request === prepared.request || request === shrink.history):
        asText = true; continue

    // 3b. 太长 / 太大：按 SHRINK_STEPS 逐次缩小目标，从零重新裁剪转录
    if tooLarge || reason == "ContextOverflow":
        step = SHRINK_STEPS[rejections]
        if step == undefined: fail error                   // 85/70/50/35 四次缩减用完后再被拒即放弃
        rejected ??= size ? total(size) : estimateRequest(request)
        if size || request === shrink.history: asText = true   // 字符估算若仍说放得下，之后只作文本发送
        target = floor(rejected * step); fit = target; rejections++
        continue

    // 3c. 其他 provider 错误：走会话重试策略（退避、可被插件改写）
    decision = policy({ cause, error, agent, model, hook: prepared.retry, retry: cause.isRetryable })
    if !decision.retry: fail error
    sleep(decision.delay)
```

要点解释：

- **"放得下"有两种尺子**：
  - 对于**原样请求**，若有新的 `measured` 锚点（当前模型/变体/agent 产生的实测值）就用它，否则用 `estimateRequest`；比较对象是包含保留尾部的整段请求（`fit`）。
  - 对于**去掉尾部后的旧历史**（`shrink.history`，`withoutTail(request, keepID)`），比较对象是 `target`（即 budget 减去提示词开销）。
- **字符估算可能说放得下而 provider 拒绝**：一旦被拒且之前是因为 `size`（实测）或 `shrink.history` 判定放得下，就置 `asText = true`，后续不再相信原样发送。
- **`flattenAndDropOldest` 返回 `undefined` 时**：如果之前已经被拒绝过（`rejections > 0`），直接失败；否则若是 `asText` 状态，允许在 `+∞` 目标下生成"完整但纯文本"的转录再试一次；否则仍原样发送 `shrink.history`（摘要路径下是去掉保留尾部后的旧历史，原生路径下即 `prepared.request`）。
- `target` 是减去了摘要提示词与 NUDGE 估算开销后的预算（`budget - overhead`）。

### 5.1 `flattenAndDropOldest`：五级退化转录

```ts
flattenAndDropOldest(request, context, target):
  previous = 历史首条是 completed compaction ? 它 : undefined
  // 在请求消息中找到上一条压缩/上一个原生窗口的结尾位置 end
  summary = previous 且非原生 ? previous : undefined
  // 摘要保留且作为 lead；原生窗口作为 lead 保持 provider 原样
  lead    = summary
          ? toLLMMessages([{ ...summary, metadata: { ...summary.metadata, recent: "" } }], model)  // 仅摘要，不带 recent
          : request.messages.slice(0, end)
  recent  = summary ? SessionRecentText.kept(summary) : ""

  // 每次"对话往返" = 一条 user 消息及其后直到下一条 user 之前的所有消息
  exchanges =
    [ ...(recent ? [TRANSCRIPT_LEVELS.map(level => level == OMITTED ? "" : recent)] : []) ]
    + group(request.messages.slice(end)).map(group =>
          TRANSCRIPT_LEVELS.map(level =>
              group.map(m => flattenMessage(m, level)).filter(Boolean).join("\n"))
          .filter(renders => renders[0]))
  if exchanges 为空: return undefined

  note(omitted) = omitted ? `[${omitted} older exchange(s) omitted]\n\n` : ""
  room = target
       - estimateRequest({ system: request.system, tools: [], messages: lead })   // 转录不再带工具定义
       - Token.estimate(note(exchanges.length))                                    // 预留最长提示
  if room < 0: return undefined

  levels = exchanges.map(() => 0)
  total  = Σ size(renders[0])                           // size(text) = text ? Token.estimate(text)+1 : 0
  newest = exchanges.length - 1
  for level in [1,2,3,4]:
      for index in 0..exchanges.length-1 (从最老开始):
          if total <= room: break
          if index == newest && !exchanges[index][level]: continue   // 最新一轮永不被完全省略
          total += size(exchanges[index][level]) - size(exchanges[index][levels[index]])
          levels[index] = level                                  // 先把所有老回合降一级，再考虑下一级

  if total > room: return undefined

  omitted = levels 中 renders 为空的回合数
  text = 非空渲染按顺序以 "\n\n" 连接
  return { ...request, tools: [],
           messages: [...lead, Message.user(note(omitted) + text)] }
```

`flattenMessage(message, level)` 各级别的具体行为：

| 级别 | 名称 | 规则 |
| --- | --- | --- |
| 0 | 完整 | 保留所有内容：`[User]: text` / `[Assistant]: text` / `[Assistant tool call]: name(input)` / `[Tool result]: 内容` / `[Tool error]: 内容`；媒体变成 `[<mediaType> omitted]`；`system` 被跳过 |
| 1 | `OUTPUTS_CLIPPED` | 工具输出裁剪到首尾各 1000 字符（`TRANSCRIPT_CLIP = 2000`），中间 `[… N characters omitted …]`；用户文本与输入保持完整；按 Unicode 码点切分不拆代理对 |
| 2 | `OUTPUTS_REMOVED` | 工具输出变成 `[Tool result omitted]` / `[Tool error omitted]`；工具调用输入裁剪到首尾 1000 字符 |
| 3 | `USER_ONLY` | 非 user 角色整条省略；user 文本裁剪到首尾 1000 字符 |
| 4 | `OMITTED` | 整轮省略（最新一轮若渲染为空则跳过不省略，因此可能返回 undefined 表示放不下） |

补充细节：

- 转录**不包含工具定义**（`tools: []`）：摘要不需要工具，去掉后不再共享缓存前缀，也就没有保留它们的价值。
- 转录不含推理、媒体字节与指令更新（`flattenMessage` 仅处理 text / media / tool-call / tool-result）。
- 上一份摘要的 `recent` 部分作为**最老的一个"回合"**参与缩短，但要么整体保留（级别 0–3 的渲染相同），要么被省略（级别 4）。
- 按级别顺序"全回合各降一级再下一级"，确保**丢失细节从最老的历史开始**，把整轮对话完全丢弃留到最后手段。
- 返回的请求把转录包成**单条 `user` 消息**，前面是 `lead`（旧摘要或原生窗口）。

### 5.2 钩子直接提供摘要 `fromHook`

`session.compaction` 钩子可以在返回事件里直接给出 `result: { summary, native?, metadata?, tokens? }`。此时 `deliver` 在进入循环前短路：

```ts
fromHook(context, supplied, background?):
  usage = supplied.tokens && { tokens: supplied.tokens,
                               cost: calculateCost(context.model.cost, supplied.tokens) }
  spend(context.session.id, usage, background?.usage)
  return { text: supplied.summary, native: supplied.native, metadata: supplied.metadata }
```
:::

## 6. 完整流程伪代码（紧凑版）

:::card 流程速览
- 每 Step 前：开关与到期检查 → 换入预备摘要 → 原生或摘要压缩。
- 失败分三类：媒体限制转文本，上下文溢出按比例缩小，其他走重试。
- 发布事件后写 completed 消息并推进纪元，下次读取以此为边界。
:::

:::detail 完整流程伪代码
```text
每 Step 前: compact({reason:"auto"})
   ├─ settings.auto?  due()?            ──否──▶ skip
   ├─ held = precomputed.take(session)  ──有──▶ usePrecomputed(...) ──▶ publish
   ├─ native? ──是──▶ compactNatively(...) ──▶ publish
   └─ summarize(...)
        ├─ splitConversation → keepID（最近 keep token 的首条消息）
        ├─ buildPrompt(首次/更新)
        ├─ prepare → requests.compaction（走 compaction 钩子）
        └─ deliver
             ├─ 钩子给了 result → fromHook
             ├─ 算 unchanged / 退化转录 flattenAndDropOldest
             ├─ send → [原样对话][user: 摘要提示] → stream
             │        └─ 回复不含模板标题 → 加 NUDGE 再来一次
             ├─ 失败分类:
             │    MediaLimit/PayloadTooLarge → 转文本重试
             │    ContextOverflow/PayloadTooLarge → 目标 × 0.85/0.7/0.5/0.35 重来
             │    其他 → 重试策略 / 失败
             └─ 成功 → Result{ text, metadata.keepID? }
   ▼
publish → bus: session.compaction.ended { text, metadata{subagents?,background?,keepID?}, usage }
   ├─ projector: 升纪元（initial_values ← current_values）
   └─ message-updater: 写/更新 completed compaction 消息（含 native?）
   ▼
下次历史读取: 以该消息为边界 → <conversation-checkpoint>…</conversation-checkpoint>
```
:::

## 7. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| Settings / 类型 / 常量 | `session/compaction.ts` L57–204 |
| `SUMMARY_TEMPLATE` / `SUMMARY_RULES` / `buildPrompt` / `NUDGE` | `session/compaction.ts` L205–284 |
| `state` 默认值、`selectModel` | `session/compaction.ts` L304–336 |
| `compact` 总控 | `session/compaction.ts` L382–423 |
| `summarize` | `session/compaction.ts` L627–711 |
| `deliver` / `flattenAndDropOldest` | `session/compaction.ts` L767–954 |
| `stream` / `prepare` / `fromHook` / `spend` / `publish` | `session/compaction.ts` L956–1119 |
| `splitConversation` / `recentStart` / `oldestToDrop` / `flattenMessage` / `clip` | `session/compaction.ts` L1189–1298 |
| `estimatePrompt` / `calculateCeiling` / `fitOutput` | `session/compaction.ts` L1318–1430 |
| 事件结构 | `packages/schema/src/session-event.ts` L613–662 |
| 消息投影 | `session/message-updater.ts` `session.compaction.*` 分支 |
| 子代理/后台列表 | `session/compaction-subagents.ts`、`session/compaction-background.ts` |
:::
