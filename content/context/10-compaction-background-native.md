---
level: 深入
minutes: 8
summary: 后台预计算换入、空闲压缩与 provider 原生压缩。
tags: [后台压缩, 空闲压缩, 原生压缩]
questions:
  - 为什么压缩不用干等摘要写完？
  - 空闲一小时后回来会发生什么？
  - 原生压缩为什么换模型就不能用了？
source: OpenCode v2.6.4 (a448ad5c1c)
---
# 后台预计算、空闲压缩与原生压缩

:::card 三条压缩路径
- **后台预计算**：接近阈值时在后台写好摘要并"扣住"，到期直接换入，不阻塞主流程。
- **空闲压缩**：在缓存将过期前生成摘要，等用户冷启动回来再换入。
- **原生压缩**：把替换窗口交给 provider 的上下文管理能力生成，只能由原模型与凭据重放。
:::

:::detail 范围与源码依据
> 对应源码：`packages/core/src/session/compaction.ts` L94–108、L338–380、L425–594、L713–765、L1140–1170、L1300–1316；`session/history.ts`；`packages/ai/src/text.ts`、`packages/ai/src/route/client.ts`；`packages/schema/src/config/flag.ts`
:::

## 1. 后台摘要预计算（`precompute`）

:::card 核心思路
- 到达阈值后才开始写摘要需要 30–60 秒，期间会话只能干等。
- 2.x 在**接近**阈值时就在后台把摘要写好并扣住，真正到期时直接换入。
- 生成不阻塞主流程，摘要请求还能命中刚发过的 prompt cache，增量成本主要是摘要输出。
:::

:::card 触发时机
- `runStep` 每轮在压缩判定通过后调用 `precompute`（带 `estimate`）。
- 会话即将空闲时再调用一次，携带本次响应的缓存信息。
- 距 `ceiling` 不足 `PRECOMPUTE_LEAD`(60k) 时启动；小窗口下 lead 不超过本轮可用空间的一半。
:::

:::card 摘要范围与 keepID
- 后台摘要只取 anchor 之前的前缀（`slice(0, anchorIndex)`），可命中缓存。
- `keepID = anchor.id`，换入时 anchor 及其之后消息正好作为 `<recent-context>` 保留。
- 非空闲摘要由 `usePrecomputed` 补上 `metadata.keepID`；空闲摘要自行保留 `split.keepID`。
- held summary 不立即换入，否则重写前缀会让后续每步缓存失效。
:::

:::card 启动前校验
- 已有有效且足够新的摘要时只更新空闲窗口，不重复计算。
- 模型切换后要等新模型至少产出一次响应；锚点模型须与当前完全一致。
- 距缓存过期不足 `CACHE_MARGIN`(30s) 时不启动，避免与下个请求同时重写前缀。
- 已有 held 摘要覆盖同一条 anchor 或失败次数达上限时放弃。
:::

:::card 换入与放弃
- `heldIndex` 校验首条消息未变且能按 `keepID` 找到锚点。
- 原生会话、历史变化、尾部超过 budget 的 40% 时直接丢弃，回退到 `summarize` 或 `compactNatively`。
- 后台摘要未完成时 `Fiber.await` 等待剩余部分。
- 失败次数达到 `PRECOMPUTE_MAX_FAILURES = 2` 后不再为同一段历史启动，直到下次真正压缩。
:::

:::card 到期换入判定链
- 自动压缩到期后取 held，依次检查 native、`heldIndex`、尾部长度与 fiber 结果。
- 成功则以 `metadata.keepID = anchor.id` 发布；任一失败就回退重新摘要或走原生压缩。
:::

:::detail 触发、后台任务、换入与失败处理
自动压缩的痛点是：到达阈值时才开始写摘要，摘要生成要 30–60 秒，期间会话只能干等。2.x 的解法是在**接近**阈值时就于后台把摘要写好并"扣住"，等真正到期时直接换入（swap），生成过程不阻塞主流程，且摘要请求能命中刚发过的 prompt cache。

### 1.1 触发

`runStep` 每轮在压缩判定通过后都会调用：

```ts
compaction.precompute(Effect.succeed(loaded), { estimate })
```

会话即将空闲（Step `Completed` 且 `needsContinuation == false`）时再调用一次，带上本次响应的缓存信息：

```ts
compaction.precompute(store.context(sessionID).map(m => ({ ...loaded, messages: m })),
                      { idle: outcome.cache })   // cache = { started, ttl? }
```

```ts
precompute(load, options?):
  settings = state.get()
  if !settings.background || !settings.auto: return
  context  = yield* load
  if context.model.compaction?.type == "native": return   // 原生压缩不走摘要预计算

  ceiling = calculateCeiling(context.model.limit, settings.buffer)
  estimate = options?.estimate ?? estimatePrompt(context)

  // 本轮压缩周期开始时的大小：第一条带实测计数的 assistant 的 prompt tokens
  first = context.messages.find(m => hasMeasuredPrompt(m, context.model.ref))
  cycleStart = first?.type == "assistant" && first.tokens ? promptTokens(first.tokens) : 0

  window = options?.idle ? yield* idleWindow(context, options.idle) : undefined

  // 启动阈值：距 ceiling 不足 PRECOMPUTE_LEAD(60k)，但小窗口下不超过"本轮可用空间的一半"，
  // 保证摘要覆盖的内容仍然比上一份摘要多（否则会反复重写同样的前缀）
  lead = min(PRECOMPUTE_LEAD, (ceiling - cycleStart) / 2)
  if total(estimate) >= ceiling - lead:
      yield* startSummary(context, window)       // 立即后台启动
      return

  if !window: return
  // 有资格在更晚（缓存即将过期前）写空闲摘要：注册定时器
  // 定时器触发时重新从库里读消息，而不是把几十万 token 常驻内存
  yield* FiberMap.run(timers, context.session.id, prepareIdle({ ...context, messages: [] }, window))
```

> **"held summary 不立即换入"**：`precompute` 只生成并扣住摘要，不修改历史。若此刻就换入，前缀被重写，后续每一步的 prompt cache 全部失效。源码注释："The summary is held, not applied: swapping it in now would rewrite the prefix and throw away the cache for every step until compaction is actually due."

### 1.2 后台摘要任务 `startSummary`

```ts
startSummary(context, window?, idle = false):
  settings = state.get()
  anchorIndex = context.messages.findLastIndex(m => hasMeasuredPrompt(m, context.model.ref))
  anchor      = context.messages[anchorIndex]
  if anchorIndex <= 0 || anchor?.type != "assistant" || !anchor.tokens: return

  existing = precomputed.get(sessionID)
  exit     = existing?.fiber.pollUnsafe()
  failed   = exit != undefined && Exit.isFailure(exit)
  failures = (existing?.failures ?? 0) + (failed ? 1 : 0)

  if existing:
      index = heldIndex(existing, context)
      // 已有有效且足够新的摘要：只更新空闲窗口，不重复计算
      if index >= 0 && !failed && tailTokens(context, index) <= existing.tailLimit:
          if window: existing.idle = window
          return
      // 已经覆盖到同一条 anchor，或失败次数达上限：放弃
      if index >= 0 && (existing.keepID == anchor.id || failures >= PRECOMPUTE_MAX_FAILURES): return
      // 否则（历史变了 / 失败 / 落后了）中断并替换
      logInfo("background compaction replaced", { reason: index < 0 ? "history changed" : failed ? "failed" : "fell behind" })
      Fiber.interrupt(existing.fiber); precomputed.delete(sessionID)

  // 模型切换后新模型还没有任何缓存，等它至少产出一次响应后再预计算
  if anchor.model 与 context.model.ref 的 providerID/id/variant 不完全相同: return

  // 距离最新响应那次 prompt cache 过期不足 CACHE_MARGIN(30s) 时不要启动：
  // 否则等于在下一个请求同时把整个前缀重新写一遍
  expires = window?.expires ?? anchor.time.created + cacheLifetime(context.model.cache?.ttl)
  if now > expires - CACHE_MARGIN: return

  model = yield* selectModel(context, settings.buffer, false)
  usage: Recorded[] = []
  fiber = summarize({ reason:"auto", context: model.context }, model.cap, settings.keep, {
      messages: context.messages.slice(0, anchorIndex),   // 只摘要 anchor 之前的前缀（刚被 provider 处理过，可命中缓存）
      idle,
      usage: (recorded) => usage.push(recorded),
  }).forkIn(scope)

  precomputed.set(sessionID, {
      idle: window,
      firstID: context.messages[0]?.id,     // 用于校验历史是否还是同一份
      keepID: anchor.id,                    // 摘要覆盖 anchor 之前；anchor 及其后的消息将被保留
      tailLimit: tailLimit(model.cap),      // floor(cap * PRECOMPUTED_TAIL_SHARE=0.4)
      failures,
      usage,
      fiber,
  })
```

关键设计：

- **`messages: context.messages.slice(0, anchorIndex)`**：后台摘要不含最新的那一轮响应（anchor 本身），因为 provider 刚刚为 `[前缀 + anchor 请求]` 写入了缓存，只含前缀的摘要请求能直接命中该前缀的缓存，**增量成本主要只是摘要输出**。
- **摘要覆盖范围 + 换入时的 `keepID`**：`precomputed.keepID = anchor.id`。因为摘要只覆盖 anchor 之前，换入时 anchor 及之后的消息正好成为摘要旁边的 `<recent-context>`（原样保留）。对非空闲的后台摘要（`idle = false`），`summarize` 不带 `keepID`，由 `usePrecomputed` 给结果补上 `metadata.keepID = held.keepID`（即 anchor.id）；空闲摘要（`idle = true`）的 `summarize` 会在 anchor 之前再按 `keep` 切出更近的保留段并在结果里带 `metadata.keepID`，展开合并时它覆盖 `held.keepID`，因此保留段起点更靠前（同样涵盖 anchor）。两种情况最终都以 `metadata.keepID` 指向的最近消息作为 `<recent-context>`。
- **`heldIndex` 校验**：

```ts
heldIndex(held, context):
  if held.firstID != context.messages[0]?.id: return -1    // 起点变了（压缩或 revert）
  return context.messages.findIndex(m => m.id == held.keepID)   // 找不到 anchor → 历史已变

tailTokens(context, index) = Token.estimate(
    context.messages.slice(index).map(m => SessionRecentText.messageToText(m)).filter(Boolean).join("\n\n"))

tailLimit(budget) = floor(budget * 0.4)     // PRECOMPUTED_TAIL_SHARE
```

### 1.3 换入预备摘要 `usePrecomputed`

```ts
usePrecomputed(trigger, held, budget, native):
  context = trigger.context
  index   = heldIndex(held, context)

  // 三种情况直接放弃：会话切到了原生压缩 / 历史变了 / 尾部太长（超过 budget 的 40%）
  if native || index < 0 || tailTokens(context, index) > tailLimit(budget):
      logInfo("background compaction discarded", { reason: ... })
      Fiber.interrupt(held.fiber)
      return undefined            // 调用方回退到 summarize / compactNatively

  pending     = held.fiber.pollUnsafe() == undefined
  waitStarted = now
  exit        = yield* Fiber.await(held.fiber).onInterrupt(() => Fiber.interrupt(held.fiber))
  // 记录 span 属性：是否等待、等待多久、是否失败
  if Exit.isFailure(exit): return undefined

  // 后台调用在完成时已各记账；压缩消息展示总成本
  held.usage.forEach(u => addSpent(sessionID, u))
  return { ...exit.value, metadata: { keepID: held.keepID, ...exit.value.metadata } }
```

若后台摘要尚未完成，`Fiber.await` 会等待它完成（既然已经到期，通常只需等剩余部分）。`held.fiber` 被中断时通过 `onInterrupt` 一并中断。

### 1.4 失败计数

- `failures` 初始为该 anchor 之前已有的失败次数（上一次 held 的计数）；若上次 held 的 fiber 已失败则 +1。
- 达到 `PRECOMPUTE_MAX_FAILURES = 2` 后不再为同一段历史启动新的后台摘要，直到下一次真正的压缩清空 `precomputed`。用户可以继续正常触发自动/手动压缩（`compact` 走 `summarize`）。

### 1.5 换入的完整判定链（自动压缩到期时）

```text
compact({reason:"auto"})
  → due() 通过
  → held = precomputed.take(session)
  → usePrecomputed(selected, held, budget, native)
        ├─ native 会话 → 丢弃 held，改用 compactNatively
        ├─ heldIndex < 0（首条变了/找不到 keepID）→ 丢弃，按需重新 summarize
        ├─ tailTokens > 40% budget → 丢弃，重新 summarize（从头）
        ├─ await fiber 失败 → 返回 undefined → summarize
        └─ 成功 → Result{ text, metadata: { keepID: anchor.id, ... } } → publish
```
:::

## 2. 空闲压缩（`idle_compaction`）

:::card 资格条件
- 要求开启 `auto` 与 `background`，非子代理会话、非原生压缩。
- 最新 assistant 锚点须带可测量的 `tokens` 且模型与当前一致。
- 输入至少 200k token；需启用 opt-in flag `idle_compaction`（默认全环境关闭）。
- 存在未完成的后台任务时不触发。
:::

:::card 空闲窗口
- 缓存 TTL 取响应 TTL 或模型缓存配置，无信号按 1 小时。
- TTL 小于 30 分钟不安排空闲摘要。
- 在 TTL 的 90% 处触发，即在缓存过期前约 10% 启动。
:::

:::card 定时触发
- `prepareIdle` 睡到 `window.start`，重新从存储加载会话与历史。
- 校验会话未归档、location/model 未变、锚点仍是 `window.id`。
- 以 `idle=true` 调用 `startSummary`，保留 `split.keepID`。
:::

:::card 冷启动恢复
- 用户回来时 `drain` 在提升新输入之前调用 `compaction.resume`。
- 仅当存在空闲窗口、已过缓存过期时间且摘要已就绪时才换入。
- 换入前再次校验锚点；成功后不可中断地发布 Started + Ended 并清理 spent。
:::

:::card 设计意图
- 空闲期间（缓存已冷）生成的摘要不立即替换历史。
- 等用户回来且缓存早已过期时，才在第一条输入进入历史之前悄悄换上。
- 既不破坏缓存，又让新请求一开始就以紧凑历史运行；失败则回退常规自动/手动压缩。
:::

:::detail 资格、窗口、定时触发与冷启动恢复
### 2.1 资格 `idleAnchor`

```ts
idleAnchor(context):
  settings = state.get()
  if !settings.auto || !settings.background || context.session.parentID: return   // 子代理会话不做
  if context.model.compaction?.type == "native": return
  anchor = context.messages.findLast(m => m.type == "assistant")
  if !anchor?.tokens || !hasMeasuredPrompt(anchor, context.model.ref): return
  if anchor.model 的 providerID/id/variant 与当前 model.ref 不完全一致: return
  if promptTokens(anchor.tokens) < 200_000: return          // 至少 200k 输入才值得
  if !(yield* flags.enabled("idle_compaction")): return     // opt-in flag，默认全环境关闭
  if (yield* SessionBackground.outstanding(jobs, store, sessionID)).length > 0: return  // 有后台任务不收尾
  return anchor.id
```

### 2.2 窗口 `idleWindow`

```ts
idleWindow(context, request /* { started, ttl? } */):
  lifetime = request.ttl ?? context.model.cache?.ttl
  ttl      = cacheLifetime(lifetime ?? "1h")     // 无缓存信号时按 1 小时不活跃计时
  if ttl < 30min: return                          // 缓存太短（如默认 5m）不安排
  id = idleAnchor(context)
  if !id: return
  start   = lifetime ? request.started : now      // 有 TTL 信号从响应开始时间算；否则从空闲时刻算
  return { id,
           start:   start + ttl * 0.9,            // 在缓存过期前 10% 触发
           expires: start + ttl }
```

### 2.3 定时触发 `prepareIdle`

```ts
prepareIdle(context, window):
  sleep(max(0, window.start - now))
  session = store.get(context.session.id)
  if !session || session.time.archived: return
  if session.location 或 session.model 与 context 不一致: return
  messages = store.context(session.id)            // 重新加载历史（避免常驻内存）
  current  = { ...context, session, messages }
  if idleAnchor(current) != window.id: return     // anchor 已变（例如用户发了新消息）→ 放弃
  startSummary(current, window, true)             // idle=true
```

`idle=true` 时 `summarize` 会保留 `split.keepID`（因为空闲后用户可能只多发了一小段，换入时要连同这些消息作为 recent），并在结果里带上 `keepID`。

### 2.4 冷启动恢复 `resume`

用户隔了一段时间回来发消息，`drain` 在提升新输入之前调用 `compaction.resume(sessionID, context.load(selected))`：

```ts
resume(sessionID, load):
  FiberMap.remove(timers, sessionID)
  held = precomputed.get(sessionID)
  // 必须有空闲窗口，且已过 expires（缓存已失效，换入不会损失任何热缓存）
  if !held?.idle || now < held.idle.expires: return false
  ready = held.fiber.pollUnsafe()
  if !ready || Exit.isFailure(ready): return false
  context = yield* load
  if (yield* idleAnchor(context)) != held.idle.id: return false    // 锚点已变

  model = yield* selectModel(context, settings.buffer, false)
  trigger = { reason: "auto", context: model.context }
  precomputed.delete(sessionID)
  result = yield* usePrecomputed(trigger, held, model.cap, false)
  if !result: return false

  // 不可中断地发布 Started + Ended，且清理 spent
  uninterruptible(publish(Compaction.Started, { reason:"auto" }) *> publish(trigger, result))
    .ensuring(() => spent.delete(sessionID))
  return true
```

设计意图：空闲期间（缓存已冷）生成的摘要**不会**立即替换历史；只有用户回来、且缓存早已过期时，才在第一条输入进入历史之前悄悄换上，这样既不破坏缓存（本就冷了），又让新请求一开始就以紧凑历史运行。若换入失败，调用方照常 `recordStep` 并投递输入，由常规自动/手动压缩处理。
:::

## 3. 原生压缩（Native Compaction）

:::card 原生压缩配置
- 模型配置 `compaction: { type: "native" }`（`Provider.Compaction` union：`summary` | `native`）时交给 provider 上下文管理能力。
- 本地不生成摘要文本，而是保存 provider 返回的**替换窗口**。
- 替换窗口由替换消息与可选的加密 checkpoint 项组成。
:::

:::card 执行流程
- 没有可序列化消息时以 `NOTHING_TO_COMPACT` 失败。
- `prepare` 传 `webSocket: "session"`，仍走压缩钩子与输出上限计算。
- 通过 `deliver` 复用与摘要相同的体积收缩与重试循环。
:::

:::card 两种协议机制
- `trigger`：在对话末尾追加压缩触发，取回 checkpoint 项，再补上 keep 预算内最新用户消息。
- `endpoint`：把当前窗口提交给 provider 上下文管理端点，取回替换后的窗口。
- 后续请求以 `native.messages` 替换窗口整体重放；两者都不支持时报 `provider.unsupported-operation`。
:::

:::card 可重放约束
- 原生 checkpoint 与模型/账户绑定，跨模型不可移植。
- `latestCompaction` 在非 `"latest"` 边界只接受本地摘要或模型匹配的原生行。
- `replayable` 检查 `sameCredential` 与 `NativeWindow` 解码；失败则递归读更早边界。
- `"local"` 边界忽略原生窗口；旧字段 `providerContext` 读时升级为 `native`。
:::

:::card 原生会话的路径切换
- `precompute` 与 `idleAnchor` 遇到原生模型直接放弃摘要路径。
- `usePrecomputed` 依据调用方传入的 `native` 布尔值放弃。
- `Compaction.Ended` 带 `model` 与 `credentialID`，有原生窗口时用 `trigger` 写入。
:::

:::detail `compactNatively`、协议形态与原生窗口约束
当模型配置 `compaction: { type: "native" }`（`Provider.Compaction` union：`summary` | `native`，见 `packages/schema/src/provider.ts`）时，压缩交给 provider 自己的上下文管理能力完成，本地不生成摘要文本，而是保存 provider 返回的**替换窗口**（替换消息 + 可选的加密 checkpoint 项）。

### 3.1 `compactNatively`

```ts
compactNatively(trigger, budget, keep):
  context = trigger.context
  if context.messages 中没有任何可序列化消息（SessionRecentText.messageToText 全为空）:
      fail NOTHING_TO_COMPACT

  prepared = prepare(context, context.messages, budget, "session")
      // 传 webSocket: "session"；仍会走 compaction 钩子与输出上限计算

  toResult(window, usage):
      spend(sessionID, usage && record(usage, cost))
      return { text: "",
               native: { messages: JSON.parse(JSON.stringify(window)) } }   // 不用 schema 编码器：metadata 可能含 undefined

  send(request):
      // 机制 1：trigger —— 在对话末尾追加压缩触发，provider 返回一个 checkpoint 项
      if ai.canCompact(request, { mechanism: "trigger" }):
          // 读取原始本地 transcript（boundary = "local"，忽略旧的原生窗口）
          history  = SessionHistory.load(db, sessionID, "local")
          retained = recentUserMessages(history, model, keep)
          response = llm.compact(request, { ...prepared.options, mechanism: "trigger" })
          return toResult([...retained, Message.assistant(response.checkpoint)], response.usage)

      // 机制 2：endpoint —— 把当前窗口提交给 provider 的上下文管理端点，取回替换后的窗口
      if ai.canCompact(request):
          response = llm.compact(request, { mechanism: "endpoint", ... })
          return toResult(response.replacement, response.usage)

      fail { type: "provider.unsupported-operation",
             message: "Native compaction is not supported for <provider>/<api>" }

  return deliver(trigger, prepared, budget, send)     // 复用与摘要相同的体积收缩/重试循环
```

两种机制的协议形态（源码 L713–724 的注释）：

```text
endpoint:  [window]                      →  [U U][item]      provider 自己决定保留哪些消息
trigger:   [window][compaction_trigger]  →  [item]
                                         →  [U U][item]      我们再补上 keep token 内的最新 user 消息

之后的新请求以替换窗口开头：
           [U U][item][new messages…]

window = 上一次压缩及之后的全部消息
item   = 一条加密的压缩项，只能被生成它的模型重放
U      = 一条 user 消息或 automation 任务
```

`recentUserMessages` 用于 trigger 机制下补充保留的用户消息：

```ts
recentUserMessages(messages, model, keep):
  users = messages.filter(m => m.type == "user"
                           || (m.type == "synthetic" && m.metadata?.source == "automation"))
                 .map(m => ({ ...m, skills: undefined }))      // 技能文本不算用户原话，去掉
  sendable = boundMedia(unsupportedParts(toLLMMessages(users, model.ref),
                                         model.capabilities, provider, api.name))
  return sendable.slice(oldestToDrop(sendable, estimateMessage, keep))   // 从最新往回凑 keep token
```

注意原生压缩的 `native.messages` 会**整体作为替换窗口**被重放（`toLLMMessages` 的 compaction 分支直接返回 `[...window]`；开启 `compaction_jobs` 且存在子代理/后台任务列表时，再在末尾追加一条包含 `<subagents>` 等列表与说明的 user 消息），不再只是渲染成文本摘要。

### 3.2 原生窗口的可重放约束

原生 checkpoint 是与模型/账户绑定的不可移植状态，因此：

- 数据库查询 `latestCompaction` 在非 `"latest"` 边界下，只把**没有原生窗口的本地摘要**、或 `model.providerID/id` 与目标一致的原生行视为边界候选；
- 取到边界行后，`replayable()` 再检查 `sameCredential` 与 `NativeWindow` 解码成功；
- `messageEntries` 若发现边界首行（即该 checkpoint）不可重放，则递归从更早的压缩开始读（回到上一次可重放的边界或原始 transcript）；
- 更新版存储兼容旧字段 `providerContext`（读时升级为 `native`），但 SQL 过滤时两个字段都认；
- `"local"` 边界（目前仅 `compactNatively` 的 trigger 机制读取 history 时使用）**总是忽略原生窗口**，拿到的是原始消息序列；上下文用量模块并不用 `"local"`，它自行筛选边界，对同一模型且可解码的原生窗口照常识别；
- 会话切换到原生压缩后，`precompute` 与 `idleAnchor` 直接检查 `context.model.compaction?.type === "native"` 放弃摘要路径，`usePrecomputed` 则依据调用方传入的 `native` 布尔值放弃；
- `Compaction.Ended` 事件带 `model` 与 `credentialID`；压缩成功时 `compact` 调用 `publish` 特意传入 `result.native === undefined ? selected : trigger`（带原生窗口时用 `trigger`），由 `publish` 从 `trigger.context.model` 写入 `ref` 与 `credentialID`——因为钩子提供的窗口如果不是压缩 agent 的模型生成的，就应归属会话模型（代码注释：a window a hook supplied for a summary was not written by the compaction agent's model, so it belongs to the session's model）。
:::

## 4. 三种压缩路径对比

:::card 触发与模型
- 总结式（前台/后台）由每步 `auto`、溢出 `overflow`、手动触发，模型是 compaction agent 或会话模型。
- 空闲摘要额外需要 `idle_compaction` flag、≥200k 输入与缓存 TTL ≥30m。
- 原生压缩沿用 `auto`/`overflow`/`manual`，由会话模型经 provider 能力完成。
:::

:::card 产物与可移植性
- 总结式产物是 `summary` 文本、`metadata.keepID` 与子代理/后台列表。
- 空闲摘要同左并带 idle 窗口；原生产物是 `native.messages` 替换窗口（可能带加密 item）。
- 摘要可跨模型移植（纯文本），原生窗口不可移植。
:::

:::card 边界、预计算与收缩
- 总结式被所有 Boundary 识别；原生仅在模型匹配且可解码时识别，`"latest"` 全认、`"local"` 不认。
- 总结式支持预计算（near threshold 或空闲定时）；空闲摘要在冷恢复时换入；原生不支持预计算。
- 三者都用 `deliver` + `flattenAndDropOldest` 五级转录收缩体积。
:::

:::detail 三种路径完整对比表
| 维度 | 总结式（前台/后台） | 空闲摘要 | 原生压缩 |
| --- | --- | --- | --- |
| 触发 | 每步 `auto`、溢出的 `overflow`、手动 | `idle_compaction` flag + ≥200k 输入 + 缓存 TTL ≥30m | 同左（`auto`/`overflow`/`manual`） |
| 模型 | compaction agent 模型（可配）或会话模型 | 同左 | 会话模型本身（provider 能力） |
| 产物 | `summary` 文本 + `metadata.keepID` + 子代理/后台列表 | 同左，且带 idle 窗口 | `native.messages` 替换窗口（可能带加密 item） |
| 历史边界 | 所有 Boundary 都认 | 同左 | 模型/凭据边界仅在模型匹配且可解码时认，`"latest"` 全认；`"local"` 不认 |
| 跨模型可移植 | 是（纯文本） | 是 | 否 |
| 预计算 | 支持（near threshold 或空闲定时） | 定时触发、冷恢复时换入 | 不支持 |
| 体积收缩 | `deliver` + `flattenAndDropOldest` 五级转录 | 同左 | 同左（无 keep 尾部时历史窗口即 `prepared.request`） |
:::

## 5. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| `precompute` / `idleWindow` / `prepareIdle` / `startSummary` | `session/compaction.ts` L425–556 |
| `usePrecomputed` / `heldIndex` / `tailTokens` / `tailLimit` | `session/compaction.ts` L558–594、L1157–1170 |
| `idleAnchor` / `resume` | `session/compaction.ts` L338–380 |
| `compactNatively` / `recentUserMessages` | `session/compaction.ts` L713–765、L1300–1316 |
| `cacheLifetime` / TTL 常量 | `session/compaction.ts` L190–194、L1175–1181 |
| 原生边界过滤 | `session/history.ts` L29–126、L274–292 |
| 原生窗口解码 | `session/history.ts` `NativeWindow` / `upgradeMessage` |
| provider compaction 配置 | `packages/schema/src/provider.ts` L38–44、`model-resolver.ts` L660 |
| `canCompact` / `compact` | `packages/ai/src/text.ts`、`packages/ai/src/route/client.ts` |
| 延迟删除标志 | `packages/schema/src/config/flag.ts`（`idle_compaction`、`compaction_jobs`） |
| `resume` 调用点 | `session/runner/llm.ts` L219–253 |
:::
