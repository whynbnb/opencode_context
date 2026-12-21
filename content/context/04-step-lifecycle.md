---
level: 进阶
minutes: 7
summary: 从入队到 Step 结束：边界循环、恢复分支与输出续写。
tags: [Step, 恢复, 重试, Inbox]
questions:
  - 一次用户消息会经历哪些步骤？
  - provider 拒绝或断流时会发生什么？
  - 为什么输出超长还能自动续写？
  - 子代理的上下文是怎么隔离和回报的？
source: OpenCode v2.6.7 (adc7011828)
---
# 执行生命周期：Drain、Step 与恢复分支

:::detail 范围与源码依据
> 对应源码：`packages/core/src/session/runner/llm.ts`、`runner/step.ts`、`runner/retry.ts`、`runner/index.ts`、`session/session.ts`、`session/inbox.ts`
:::

## 1. 从输入到一次模型调用

:::card 从输入到执行
- 用户输入先作为持久事件投影进 Inbox，再唤醒执行器。
- 执行器合并唤醒并串行化同一会话。
- `drain` 是 Turn 的边界循环，反复推进直到 `Ready` 或结束。
:::

:::card 启动时清理
- `drain` 先把遗留运行中压缩结算为失败。
- 把遗留流式或运行中工具结算为中止。
:::

:::card 边界循环 advanceToStep
- 处理手动压缩与移动控制项，必要时触发空闲钩子。
- 新输入提升前尝试换入已就绪的空闲摘要。
- 每步重新准备上下文并提交指令增量。
:::

:::detail 从入队到模型调用的完整流程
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
        - item.type == "compaction": 发布 InboxDelivered + Compaction.Started(reason:"manual", inputID)
        - item.type == "move":       close transport; 发布 InboxDelivered + Moved
    // 非 Continue 且非 steer 的边界会重置 step 配额为 1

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
        if pending 是 Parked 或 at != BetweenTurns: return Complete()   // 只处理控制项的 drain 不触发钩子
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

`loadContext` 额外处理 Code Mode REPL 的一个细节：若 `replModeKey` 存在、`CodeModeRepl.needsEmptyNotice(messages)` 为真且 `repl.isEmpty(db, sessionID, replModeKey)` 成立（当前 REPL 里没有任何绑定，提示不是重复的），会先写入一条 synthetic 的 `EMPTY_NOTICE` 再重新加载历史，保证模型知道 REPL 绑定已丢失。

`prepareContext` 每步都执行 `InstructionState.prepare`（读取全部指令源并与当前值做哈希 diff，提交增量）。初始时只建立基线不产生更新消息；初始同步若被"不可用源"阻塞（`Instructions.InitializationBlocked`），会让已投递的输入保持 pending。
:::

## 2. `runStep`：逻辑 Step 的循环

:::card 每轮 Step 流程
- 重新准备上下文并尝试 auto 压缩，完成则重读历史。
- 压缩后给实验钩子写入上下文的机会，再启动后台预计算。
- 构造 transcript 与主请求，执行一次物理尝试。
:::

:::card 结果分派
- 完成时按需继续下一步或回到空闲边界。
- 重试不消耗 step 配额，也不重新投递用户输入。
- 输出超长插入续写提示；空 stop 响应自动续跑（最多 2 次，连续 3 条空 stop 失败）；溢出压缩每步最多一次。
:::

:::detail runStep 主循环与结果分派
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

      EmptyResponse:               // v2.6.5：finish == "stop" 但没有可见输出
        // 最近 3 条 user/assistant 全是空 stop → fail StepFailedError({ type:"empty-response" })
        // 否则发布 CONTINUE_AFTER_EMPTY_RESPONSE 合成提示，换新 assistant ID，继续循环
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
:::

## 3. 物理尝试 `SessionStep.attempt`

:::card 流与工具执行
- 后台捕获 git 快照，不阻塞请求发出。
- 流事件发布为持久事件，本地工具并发执行并截断输出。
- 等待流真正结束，保证下一次请求可复用缓存。
:::

:::card 可恢复失败
- 未产生输出时按 `MediaLimit`、`ContextOverflow`、`InvalidReasoning` 分支恢复。
- 通用重试最多 10 次，退避与 provider 延迟取更长者。
- 证书失败不重试，插件可通过 `session.retry` 修改决策。
:::

:::card 结束条件
- agent 可配置 step 上限，最后一步追加助手角色提示。
- `endsTurnTool` 成功调用可直接结束回合。
- 完成判定会看是否仍有本地工具结果需要下一步交付。
:::

:::card 陈旧状态清理
- 每次 `drain` 把中断的压缩结算为失败。
- 把遗留运行中工具结算为中止并结束对应助手。
:::

:::detail attempt 流处理、错误分类与恢复分支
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

- 通用调度重试 `SessionRunnerRetry` 委托给 `ModelRetry.policy`：初始请求 + 最多 10 次重试（退避 2s 起、单次间隔封顶 10s 的抖动指数退避，全部失败约等待 84s），若 provider 给出更长的 retry delay 则采用更长者（封顶 15 分钟）；`Timeout` 类最多计入 3 次；不可达网络错误另有约 1 小时的独立预算；证书失败不重试。插件可通过 `session.retry` 钩子修改/取消决策。
- 未产生输出就重试时，`publisher.startAssistant()` 先确保现有 assistant 行存在并清空旧的重试/错误状态；随后 `SessionRunnerRetry.wait` 发布的 `session.retry.scheduled` 事件把 `attempt`、`at`、`error` 投射到该 assistant 上。如果已经产生了持久输出，则先 `failAssistant` 结算这条失败的部分输出，再以新的 assistant 消息 ID 继续重试（`freshAssistant`），旧的部分输出保留。
- 重试不消耗 agent 的 step 配额（step 是逻辑的）；不重新投递用户输入。
- `ContextOverflow`、`PayloadTooLarge`、`MediaLimit` 不走通用重试，而分别走压缩或媒体裁剪分支。
- 流未开始输出（`!outputStarted`）时，失败的工具调用已被结算；`publisher` 保证每次 Step 最终发布 `session.step.ended` 或 `session.step.failed`。

### 3.2 步骤上限与结束条件

- agent 可配置 `steps` 上限：当 `stepNumber >= agent.steps` 时，在消息末尾**追加一条 assistant 角色的提示**（不是 user！），内容为 `MAX_STEPS_PROMPT`（若启用了 `codemode_agents` 且该会话有结构化输出工具，则提示改用 `OUTPUT_TOOL`）。此时 `lastStep: true` 传给 attempt，除 `endsTurnTool` 外的工具调用都会直接返回 `"Tools are disabled on the last step."`。
- 若存在 `endsTurnTool`（Code Mode Agents 的 `OUTPUT_TOOL`），模型成功调用它能结束回合（`endsTurn = true`），不再需要靠无工具调用来停止。
- `Compaction.Ended` 后 assistant 消息 ID 会重置；`Step.Started` 若发现同 ID 的 assistant 行已存在，会在原位重开它（清空 `retry`/`error`/`finish`/`native`/`time.completed` 等）；否则先把当前未完成的 assistant 标记完成，再追加新行。

### 3.3 陈旧状态清理

每次 `drain` 开始时：

- `settleStaleCompactions`：把仍为 `running` 的压缩消息（进程死亡时未执行 finalizer）发布 `Compaction.Failed`，错误为 `{ type: "compaction.interrupted" }`，按新旧倒序结算。
- `settleStaleToolCalls`：对未完成的 assistant 中仍为 `streaming` 或 `running` 的工具发布 `Tool.Failed(aborted)`（携带原 `assistantMessageID`、工具名、子代理 sessionID 等），并结束该 assistant。这样"事件投影"不会留下永远运行中的工具。
:::

## 4. 时序总结

:::card 执行主线
- 唤醒后 `drain` 清理陈旧状态并进入边界循环。
- `advanceToStep` 处理控制项、空闲或准备就绪的一步。
- `runStep` 在压缩、预计算、请求与结果间循环直到完成。
:::

:::detail 时序总结图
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
:::

## 5. 子代理（Subagent）的上下文

:::card 独立子会话
- 子代理是 `parentID` 指向父会话的独立 Session。
- 父历史不进子会话，子会话完整历史也不回流父会话。
- 父会话只收到一条很小的合成报告。
:::

:::card 派发与隔离
- `subagent` 工具只对允许的非 primary agent 暴露，受深度限制。
- 子会话继承位置、项目与权限，但历史为空、独立装配。
- 子会话不做空闲压缩，仍可自动、手动或溢出压缩。
:::

:::card 结果回报
- 子代理空闲时把最后助手文本渲染为合成消息发给父会话。
- 合成消息只含结果与仍在运行的后台项，不含历史与工具调用。
- 父会话可用同一 `sessionID` 再次调用续聊。
:::

:::card 压缩后的子代理列表
- `compaction_jobs` 开启时生成 `<subagents>` 块。
- 列出运行中子会话并补充最近空闲者，总计最多 20 个。
- 每行含会话 ID、agent、状态与标题，便于继续派活。
:::

:::detail 子代理的隔离、派发与回报
子代理不是父会话里的一段循环，而是一个**独立的子 Session**（`parentID` 指向父会话）：父会话历史不进入子会话，子会话的完整 transcript 也不会回流父会话，父会话只收到一条很小的合成报告。

### 5.1 派发：`subagent` 工具

`tool/plugin/subagent.ts` 只向非 primary、非 hidden、且父会话策略允许的 agent 暴露；工具描述末尾自动附上 `Available subagents` 清单。

```text
subagent({ agent, description, prompt, model?, sessionID? }):
  1. SubagentDepth.reached(parent, sessions, config)   // experimental.subagent_depth，默认 2
     超限 → ToolFailure("Subagent depth limit reached (N)")
  2. 解析 agent（不能是 primary）→ 权限检查 action "subagent"
  3. 若带 sessionID：必须 existing.parentID == 当前会话；可切换 agent / model（续聊）
  4. 新子会话 model = 显式 model ?? agent.model ?? 父会话 model
     父会话若是 OpenAI persistent 变体则降级为普通变体（不隐式继承持久推理）
  5. sessions.create({ parentID, title: description, agent: agent.id, model })
       ├─ 继承父会话的 location / directory / project / permissions / metadata
       └─ 历史为空：不复制父会话任何消息（全新上下文）
  6. sessions.prompt(child.id, {
       text: 新会话 ? "You are a subagent spawned by another session.\n" + prompt : prompt,
       ...(正在运行 ? {} : { resume: false })      // 未运行的由 SubagentJob.start 负责唤醒
     })
  7. SubagentJob.start({ kind: "subagent", parentSessionID, childSessionID, agent, description })
       → 后台 Job: execution.resume(childID) → jobs.awaitHeld(childID)
  8. 立即返回 { sessionID: child.id, status: "running", output: 不要轮询的提示 }
```

上下文相关的要点：

- **独立装配**：子会话有自己的 `select`/`load`、指令基线、工具快照与历史；`SessionAffinity.get(session) = parentID`，子会话与父会话共享缓存路由（请求头亲和 ID 相同），但前缀内容仍各自独立。
- **不做空闲压缩**：`idleAnchor` 遇到 `session.parentID` 直接返回；子会话仍可自动/手动/overflow 压缩，有自己的边界与指令纪元。
- **深度限制**：沿 `parentID` 链向上数到 `experimental.subagent_depth`（默认 2）；达到上限时父会话工具快照把 `subagent` 加入隐藏集，直接调用也会失败。

### 5.2 回报：`<background-result kind="subagent">`

子代理运行在 `SubagentJob` 后台 Job 中；父会话通过**合成消息**获知结果（`session/subagent-completion.ts`）：

```text
子代理完成一轮并空闲:
  body  = 子助手最后一条 assistant 文本（无文本则 "Subagent completed without a text response."）
  state = completed && 仍有 outstanding（子代理自己的 shell / codemode / 孙代理…） ? "running" : 原状态
  text  = BackgroundResult.render(
            `kind="subagent" sessionID="${childID}" state="${state}" description="${description}"`,
            formatBody(body, childID, outstanding))
  sessions.synthetic({ sessionID: parentSessionID, description, text,
                       metadata: { source: "subagent", childID, agent, state: 原 job 状态 } })
```

> 注意：`metadata.state` 写的是原 job 状态（`input.status`：`completed` / `error` / `cancelled`），而合成消息开头 XML 里的 `state` 属性才可能是被覆盖后的 `running`。

- 父会话收到一条 `type: "synthetic"` 消息，`toLLMMessages` 渲染为 `user` 消息；**只含结果文本与仍在运行的后台项列表**，不含子会话历史、工具调用或推理。`context-usage` 把 `metadata.source = "subagent"` 归入 `agents` 桶。
- 若子代理还有未完成的后台工作，`state` 保持 `running` 并附 `Background work still running:` 列表，等真正空闲后再报一次；`subagent_join` flag 会关闭这种等待列表与 `running` 状态。
- 父会话可用同一个 `sessionID` 再次调用 `subagent` 续聊（对正在运行的子会话会加入其当前运行）。完整的 SubagentJob 周期、held/recheck 与回报投递见 [子代理：派发、后台协作与回报](open:agent-03-subagents)。

### 5.3 父会话压缩后的 `<subagents>` 列表

`compaction_jobs` flag 开启时，父会话压缩落地时由 `SessionCompactionSubagents.collect` 生成 `<subagents>` 块（见第 9 章）：列出父会话的直接非归档子会话——运行中（有 outstanding 或 `time.busy > time.idle`）的全列，再加最多 10 个最近空闲，总计最多 20 个；排除 automation 与 Code Mode `agent()` 子会话（除非正作为 `subagent` 被追踪）。每行 `- <sessionID> (<agent>, <running|idle>): <title>`，所以父会话压缩后仍知道子代理的 ID 与状态，可以继续派活。
:::

## 6. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| `drain` / `advanceToStep` / `loadContext` | `session/runner/llm.ts` L97 起 / L115 / L298 |
| `runStep` 主循环与恢复标志 | `session/runner/llm.ts` L315–557（`continueOutputLimit` L486、`continueEmptyResponse` L517–538） |
| 遗留压缩/工具结算 | `session/runner/llm.ts` L531–585 |
| `attempt` 流处理与错误分类 | `session/runner/step.ts` L82 起（`EmptyResponse` 判定 L434） |
| 重试策略 | `session/runner/retry.ts`、`packages/core/src/model-retry.ts` |
| 模型解析 | `session/runner/model.ts` |
| 手动压缩入口 | `session/session.ts` `Session.compact` |
| 子代理工具 / 深度 / 后台 Job / 回报 | `tool/plugin/subagent.ts`、`session/subagent-depth.ts`、`session/subagent-job.ts`、`session/subagent-completion.ts` |
| 父会话压缩中的子代理列表 | `session/compaction-subagents.ts` |
| 契约说明 | `specs/v2/session.md`「One Step May Have Several Physical Attempts」「Retry Is Narrow And Observable」 |
:::
