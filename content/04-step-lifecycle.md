---
level: 进阶
minutes: 7
summary: 从输入入队到一次 Step 结束的完整生命周期：边界循环、物理尝试、错误恢复分支、输出续写与陈旧状态清理。
tags: [Step, 恢复, 重试, Inbox]
questions:
  - 一次用户消息会经历哪些步骤？
  - provider 拒绝或断流时会发生什么？
  - 为什么输出超长还能自动续写？
---
# 执行生命周期：Drain、Step 与恢复分支

> 对应源码：`packages/core/src/session/runner/llm.ts`、`runner/step.ts`、`runner/retry.ts`、`runner/index.ts`、`session/session.ts`、`session/inbox.ts`

## 1. 从输入到一次模型调用

```text
Session.prompt(...) ──▶ session.inbox.enqueued（持久事件）
                           │ 投影插入 session_inbox 行（尚未进入模型可见历史）
                           ▼
                     SessionExecution.wake(sessionID)
                           │ 进程内协调器合并唤醒、串行化同会话
                           ▼
                     SessionRunner.drain({ sessionID, at, ... })
```

`drain` 是一个 Turn 的边界循环；它会先把上一次进程死亡遗留的 `running` 压缩与未结工具调用结算掉，然后反复调用 `advanceToStep()` 直到得到 `Ready` 或结束：

```ts
drain(input):
  at = input.at ?? { _tag: "Fresh", forced: false }
  step = at._tag == "Continue" ? at.step : 1
  entering = true
  if at 是 Fresh 且未 forced:
      pending = SessionInbox.boundary(db, sessionID, reach(at, entering, promotable))
      if pending 为空或 Parked: return Complete()

  plugins.awaitActivation
  settleStaleCompactions(sessionID)   // 遗留 running 压缩 → 发 Compaction.Failed(interrupted)
  settleStaleToolCalls(sessionID)     // 遗留 streaming/running 工具 → Tool.Failed + 结束 assistant

  loop:
    next = advanceToStep()
    if next._tag != "Ready": return next
    continuing = runStep(next.context, step, interruption, stopReason)
    step++
    at = continuing ? { _tag:"Continue", step } : { _tag:"BetweenTurns" }
    entering = false
```

### 1.1 `advanceToStep`：每个边界会重做的事

```ts
advanceToStep():
  loop:
    if lifecycle.isClosed(): close transport; return Reloaded({ at })

    // 在串行化锁内检查边界
    pending = inbox.boundary(db, sessionID, reach(at, entering, promotable))
    if pending 是 Control:
        - delivery == "compaction": 发布 InboxDelivered + Compaction.Started(reason:"manual", inputID)
        - delivery == "move":       close transport; 发布 InboxDelivered + Moved
    // 非 steer 的边界会重置 step 配额为 1

    if pending 是 Control("compaction"):
        selected = context.select(sessionID)
        model    = context.resolveModel(selected.session, { kind:"compaction", agent })
        history  = SessionHistory.preview(db, sessionID, selected.instructions, model)
        result   = compaction.compact({ reason:"manual", inputID,
                     context: { session, agent, tools, model, initial: history.initial, messages: history.messages } })
        if result.status == "completed": mediaLimits.clearSession(sessionID)
        continue    // 压缩结果已作为消息落地，下一轮重新检查边界

    if pending 是 Control("move"): return Moved(...)

    // 会话即将空闲的边界：触发 experimental.idle 钩子，看插件是否补投输入
    if (at == BetweenTurns 或 Fresh 未 forced) && pending 非 Promote:
        触发 hooks("session", "experimental.idle", { sessionID, background })
        if inbox 没有 input: return Complete()
        continue

    // 正常推进并运行一步
    selected = prepareContext(sessionID)          // select + InstructionState.prepare
    if pending 是 Promote && at != Continue:
        // 新的用户输入即将进入历史（可能带附件），先尝试换入已就绪的空闲摘要，
        // 防止新输入（尤其附件）被写进摘要的纯文本 recent 部分
        if compaction.resume(sessionID, context.load(selected)):
            mediaLimits.clearSession(sessionID); return undefined  // 继续循环重新准备

    recordStep(sessionID, first)                  // experimental.step 钩子产生的上下文消息直接写历史
    promoted = inbox.promote(sessionID, entering && at != Continue ? promotable : "steer")
    if promoted == undefined: return undefined    // 准备期间有 control 进来，它接管这个边界
    if promoted > 0:
        if 无 parentID 且标题未生成: 后台生成标题
        step = 1                                  // 新用户输入重置 step 配额
    return { _tag:"Ready", context: loadContext(selected) }
```

`loadContext` 额外处理 Code Mode REPL 的一个细节：若 `replModeKey` 存在且 `CodeModeRepl.needsEmptyNotice(messages)` 为真，会先写入一条 synthetic 的 `EMPTY_NOTICE` 再重新加载历史，保证模型知道 REPL 绑定已丢失。

`prepareContext` 每步都执行 `InstructionState.prepare`（读取全部指令源并与当前值做哈希 diff，提交增量）。初始时只建立基线不产生更新消息；初始同步若被"不可用源"阻塞（`Instructions.InitializationBlocked`），会让已投递的输入保持 pending。

## 2. `runStep`：逻辑 Step 的循环

一个逻辑 Step 由外层的 `while (true)` 驱动；循环每轮重新准备上下文、检查压缩、装配请求并执行一次物理尝试：

```ts
runStep(first, stepNumber, interruption, stopReason):
  assistantMessageID = 新 ID
  retry = SessionRunnerRetry.make(bus, sessionID)
  initial = first
  recoverOverflow = true          // 一个 Step 最多做一次 overflow 压缩
  mediaRecoveries  = 4            // MAX_MEDIA_RECOVERIES
  recoverSignature = true
  recoverContinuation = true
  compactedSinceStep = false
  retryAttempt = undefined

  loop:
    // 1. 重新准备上下文（首次用 boundary 传入的 first；重试/压缩后重新 select + load）
    checked = initial ?? prepareContext(...).flatMap(retryAttempt ? context.load
                                                                 : loadContext)
    initial = undefined

    // 2. 自动压缩判定（每次物理尝试前都会执行）
    checkedEstimate = SessionCompaction.estimatePrompt(checked)
    compacted = compaction.compact({ reason: "auto", context: checked, estimate: checkedEstimate })
    if compacted.status == "failed":     fail StepFailedError(compacted.error)
    if compacted.status == "completed":
        mediaLimits.clearSession(sessionID)
        assistantMessageID = 新 ID           // 压缩后是新的 assistant 消息
        compactedSinceStep = true
        continue                             // 回到循环顶部，重读被压缩改写的历史

    // 3. 如果刚压缩过，先让 experimental.step 钩子有机会写入新上下文
    loaded = compactedSinceStep && recordStep(sessionID, false) ? reload() : checked
    compactedSinceStep = false

    // 4. 后台摘要预计算（不等待，不阻塞）
    estimate = (loaded === checked) ? checkedEstimate : estimatePrompt(loaded)
    compaction.precompute(Effect.succeed(loaded), { estimate })

    // 5. 构造 baseTranscript 并发起主请求
    stepLimitReached = agent.steps != undefined && stepNumber >= agent.steps
    transcript = baseTranscript({
        agent, model, tools, initial: loaded.initial,
        messages: loaded.messages, attachmentPaths: loaded.attachmentPaths
    })
    requestMessages =
        stepLimitReached
          ? [...transcript.messages,
             assistant(endsTurnTool == undefined
               ? "This is your last step: tools won't run. Reply with what you did, what's left, and what to do next."
               : `This is your last step: only ${endsTurnTool} will run. Call ${endsTurnTool} now with your result.`)]
          : transcript.messages
    prepared = context.request.primary({
        session, agent, model, tools,
        system: transcript.system, messages: requestMessages,
        webSocket: "session", inputTokens: estimate
    })

    // 6. 一次物理尝试（见第 3 节）
    outcome = steps.attempt({ ..., prepared, retryAttempt,
        recoverOverflow: 仅当 recoverOverflow 时 compact({reason:"overflow"}) 并返回是否 completed,
        recoverMedia:    记入 mediaLimits 学习值并返回是否还能重试,
        recoverSignature: signatures.reject(model) 并返回 true,
        recoverContinuation })
    retryAttempt = undefined

    // 7. 根绝 outcome 分派
    switch outcome:
      Completed:
        if !outcome.needsContinuation:
            // 会话即将空闲：带着本次响应的 cache 起点/TTL 再尝试一次后台预计算（空闲窗口）
            compaction.precompute(store.context(sessionID).map(m => ({ ...loaded, messages: m })),
                                  { idle: outcome.cache })
        return outcome.needsContinuation      // true → 下一个 step 继续；false → BetweenTurns

      Retry:
        retryAttempt = outcome.decision.attempt
        retry.wait({ decision, error, assistantMessageID })
          // 中断清理：非新 assistant 且非 shutdown → settleAssistant(aborted)
        if outcome.freshAssistant: assistantMessageID = 新 ID
        continue

      OutputLimit:
        // 最近 3 条 user/assistant 消息全是 finish == "length" → 连续续写两次仍截断 → 失败
        if exhausted: fail StepFailedError({ type:"output-limit", ... })
        if outcome.needsContinuation: return true
        // 否则插入一条 synthetic 续写提示，换新 assistant ID，继续循环
        bus.publish(SessionEvent.Synthetic, {
          text: "Your last response hit the output token limit (stop reason: length). " +
                "Do not apologize, recap, or repeat yourself. Break the remaining work into smaller pieces."
        })
        assistantMessageID = 新 ID
        continue

      Compacted:
        recoverOverflow = false               // 同一 Step 不再允许第二次 overflow 压缩
        mediaLimits.clearSession(sessionID)
        assistantMessageID = 新 ID
        compactedSinceStep = true
        continue

      TrimMedia:        mediaRecoveries--;      continue
      RequireSignature: recoverSignature = false; continue
      RecoverFull:      recoverContinuation = false; continue
```

> 注意：`compaction.precompute` 在正常路径上**每轮**都会以当前 `loaded` 和 `estimate` 调用（内部根据阈值与缓存条件自行决定是否真的启动后台任务），而不是只在末尾调用；末尾带 `{ idle }` 的调用额外负责"空闲摘要定时器"。

## 3. 物理尝试 `SessionStep.attempt`

```text
attempt(input):
  pendingStartSnapshot = 后台捕获 git 快照（不阻塞请求发出）
  started = now
  publisher = createStreamEventPublisher(...)       // 将 stream 事件发布为持久事件并维护待落库内容
  toolRuns = []
  endsTurn = false

  providerStream = llm.stream(prepared.request, prepared.options)
    .runForEach(event =>
        if publisher.providerFailed(): return
        if !publisher.hasStarted(): await pendingStartSnapshot
        publisher.publish(event)                    // text/reasoning/tool-input/usage 等
        if event 是本地执行的 tool-call:
            forkScoped(
              executeTool(event, cancel)            // 并发执行；支持协作式取消
                .flatMap(ToolOutput.truncate)       // 2000 行 / 50 KiB 截断（见专章）
                .flatMap(outcome => publisher.toolExecution(event.id, event.name, outcome))
                .catchTag("Tool.Error", e =>
                    ToolOutput.truncate({ text: e.message }).flatMap(b =>
                        publisher.failTool(event.id,
                          { ...toSessionError(e), message: 截断后的错误文本 }, e.metadata)))
            )
    )

  stream = await providerStream          // 读取到流真正结束，保证下一次请求可复用缓存
  // 工具通过 raceAll 等待：任一工具失败/交互（权限拒绝、question 取消）立即停掉其余工具
  tools = classifyToolExits(exits, ...)

  // (A) 尚未产生任何持久输出时的若干"可恢复失败"
  if !outputStarted && streamFailure 是 MediaLimit/PayloadTooLarge && recoverMedia(...):
      return Outcome.TrimMedia
  if !outputStarted && streamFailure 是 ContextOverflow/PayloadTooLarge && recoverOverflow:
      return Outcome.Compacted
  if !outputStarted && streamFailure 是 InvalidReasoning && 请求含空签名 && recoverSignature:
      return Outcome.RequireSignature

  // (B) 结算助手与工具；计算 usage、快照差异
  // (C) 未产生输出且可重试的错误 → Outcome.Retry
  // (D) RecoverFull: 网络错误且 recovery 为 retry-full / rotate-and-retry-full 且未产生输出
  // (E) 产生输出后的错误 → fail assistant → 按需返回 Retry{freshAssistant:true}
  // (F) 工具交互（用户拒绝/取消、等待）：
  //       用户主动中止 → stopReason("user") + interrupt
  //       仅 Location 关闭导致 → Completed({ needsContinuation: true })
  // (G) 成功：
  needsContinuation = !endsTurn && !lastStep && record.needsContinuation
  //   record.needsContinuation = 本步存在至少一个非 provider 执行的工具
  //   （called 或 settled；即模型刚调用了本地工具，需要下一步把结果交给它）
  //   endsTurn（调用了 endsTurnTool）或 lastStep 为真时强制结束
  if finish == "length": return OutputLimit({ needsContinuation })
  return Completed({ needsContinuation, cache: { started, ttl: cacheTTL(usage, metadataKey) } })
```

### 3.1 重试策略

- 通用调度重试 `SessionRunnerRetry` 委托给 `ModelRetry.policy`：初始请求 + 最多 4 次重试，带抖动的指数退避，若 provider 给出更长的 retry delay 则采用更长者；插件可通过 `session.retry` 钩子修改/取消决策。
- 进入重试前，`publisher.startAssistant()` 把重试状态投射到现有 assistant 上（`session.retry.scheduled` 事件记录 `attempt`、`at`、`error`）；如果最终确定要换新的 assistant（`freshAssistant`），旧的部分输出保留并新开消息 ID。
- 重试不消耗 agent 的 step 配额（step 是逻辑的）；不重新投递用户输入。
- `ContextOverflow`、`PayloadTooLarge`、`MediaLimit` 不走通用重试，而分别走压缩或媒体裁剪分支。
- 流未开始输出（`!outputStarted`）时，失败的工具调用已被结算；`publisher` 保证每次 Step 最终发布 `session.step.ended` 或 `session.step.failed`。

### 3.2 步骤上限与结束条件

- agent 可配置 `steps` 上限：当 `stepNumber >= agent.steps` 时，在消息末尾**追加一条 assistant 角色的提示**（不是 user！），内容为 `MAX_STEPS_PROMPT`（若启用了 `codemode_agents` 且该会话有结构化输出工具，则提示改用 `OUTPUT_TOOL`）。此时 `lastStep: true` 传给 attempt，除 `endsTurnTool` 外的工具调用都会直接返回 `"Tools are disabled on the last step."`。
- 若存在 `endsTurnTool`（Code Mode Agents 的 `OUTPUT_TOOL`），模型成功调用它能结束回合（`endsTurn = true`），不再需要靠无工具调用来停止。
- `Compaction.Ended` 后 assistant 消息 ID 会重置；`Step.Started` 若发现同 ID 的旧行未完成，会先结算旧行。

### 3.3 陈旧状态清理

每次 `drain` 开始时：

- `settleStaleCompactions`：把仍为 `running` 的压缩消息（进程死亡时未执行 finalizer）发布 `Compaction.Failed`，错误为 `{ type: "compaction.interrupted" }`，按新旧倒序结算。
- `settleStaleToolCalls`：对未完成的 assistant 中仍为 `streaming` 或 `running` 的工具发布 `Tool.Failed(aborted)`（携带原 `assistantMessageID`、工具名、子代理 sessionID 等），并结束该 assistant。这样"事件投影"不会留下永远运行中的工具。

## 4. 时序总结

```text
Wake ─▶ drain ─▶ [settle stale] ─▶ advanceToStep ─┬─ Control(compact) ─▶ compact(manual) ─┐
                                                   ├─ Control(move)    ─▶ Moved            │
                                                   ├─ idle hook / 无输入 ─▶ Complete        │
                                                   └─ Ready(loadContext) ◀──────────────────┘
                                                        │
                                                        ▼
                                       runStep ─┬─ compact(auto) ─ 完成 ─▶ 重新加载 ─┐
                                                ├─ precompute(estimate)                │
                                                ├─ build transcript + primary request  │
                                                ├─ steps.attempt ──▶ Retry/TrimMedia/  │
                                                │                    RequireSignature/ │
                                                │                    Compacted/… ───────┤
                                                ├─ OutputLimit ─▶ 续写 synthetic 提示   │
                                                └─ Completed ─▶ precompute(idle) ───────┘
```

## 5. 本章源码索引

| 内容 | 位置 |
| --- | --- |
| `drain` / `advanceToStep` / `loadContext` | `session/runner/llm.ts` L91–306 |
| `runStep` 主循环与恢复标志 | `session/runner/llm.ts` L309–529 |
| 遗留压缩/工具结算 | `session/runner/llm.ts` L531–585 |
| `attempt` 流处理与错误分类 | `session/runner/step.ts` L81–441 |
| 重试策略 | `session/runner/retry.ts`、`packages/core/src/model-retry.ts` |
| 模型解析 | `session/runner/model.ts` |
| 手动压缩入口 | `session/session.ts` `Session.compact` |
| 契约说明 | `specs/v2/session.md`「One Step May Have Several Physical Attempts」「Retry Is Narrow And Observable」 |
