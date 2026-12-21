---
level: 深入
minutes: 8
summary: 子代理工具契约、上下文隔离、SubagentJob 周期、state=running 回报、压缩列表与续聊。
tags: [Subagent, 后台任务, 上下文隔离, 回报]
questions:
  - 调用 subagent 时到底创建了什么，继承什么、不继承什么？
  - 子代理为什么先回报 state="running"，等待列表什么时候出现？
  - 压缩后父会话如何还记得子代理，同一 sessionID 怎样续聊？
source: OpenCode v2.6.7 (adc7011828)
---
# 子代理：派发、后台协作与回报

:::detail 范围与源码依据
> 对应源码：`packages/core/src/tool/plugin/subagent.ts`、`session/subagent-depth.ts`、`session/subagent-job.ts`、`session/execution/subagent-report.ts`、`session/subagent-completion.ts`、`session/background.ts`、`session/compaction-subagents.ts`

[Commands、Skills 与子代理编排](open:agent-02-commands-skills-subagent) 给出了子代理的入口与基本规则；本章沿着一次真实派发展开，说明它为什么是独立子会话、`SubagentJob` 怎样保持 held、报告为什么可能先 running 再 completed，以及父会话压缩与续聊怎样保留这条关系。
:::

## 1. 派发协议：一次工具调用创建什么

:::card 输入、输出与“始终后台”
- 输入是 `agent`、`description`、`prompt`，可选 `model` 与 `sessionID`；不传 `sessionID` 表示新建，传入表示续聊。
- 输出固定为 `{ sessionID, status: "running", output }`：工具立即返回，子代理在后台继续工作。
- 工具说明会明确要求模型不要 sleep、轮询或重复子代理的工作，完成后会收到 `<background-result kind="subagent">`。
:::

:::card 派发前的检查
- 先沿 `parentID` 检查深度：达到 `experimental.subagent_depth`（默认 2）立即返回 `Subagent depth limit reached`。
- 解析 agent 并拒绝 `mode === "primary"`；再对父会话执行 `permission.assert({ action: "subagent", resources: [agent.id], save: [agent.id] })`。
- 工具描述末尾的 `Available subagents` 清单只列出非 primary、非 hidden 且未被当前策略拒绝的 agent。
:::

:::card 新建与续聊的分支
- 新建：`sessions.create({ parentID, title: description, agent: agent.id, model })`，然后把带固定前缀的提示词以 `resume: false` 入队，由 `SubagentJob.start` 负责启动。
- 续聊：先校验 `existing.parentID === 当前会话`；agent 改变时切换子会话 agent，显式 `model` 或切换后的 agent 模型会更新子会话模型。
- 对正在运行的子会话续聊会加入它当前这一轮，不会另开子会话；工具仍然返回 `status: "running"`。
:::

:::detail `subagent.ts` 的完整执行序列
```text
subagent({ agent, description, prompt, model?, sessionID? }):
  parent = sessions.get(context.sessionID)
  limit = SubagentDepth.reached(parent, sessions, config)
  if limit !== undefined: fail "Subagent depth limit reached (N)"

  agent = agents.resolve(input.agent)  // 不存在 → Unknown agent
  if agent.mode === "primary": fail "cannot run as a subagent"
  permission.assert({ action: "subagent", resources: [agent.id], save: [agent.id] })

  existing = input.sessionID ? sessions.get(input.sessionID) : undefined
  if existing && existing.parentID !== context.sessionID:
      fail "not a child of the current session"
  override = input.model ? resolveModelRef(input.model) : undefined
  if existing:
      switched = existing.agent !== agent.id
      model = override ?? (switched ? agent.model : undefined)
      switchAgent / switchModel (仅在需要时)

  inherited = parent.model (OpenAI persistent 变体降级为普通变体)
  model = override ?? agent.model ?? inherited
  child = existing ?? sessions.create({ parentID, title: description, agent: agent.id, model })

  // 已在执行或已有 running Job 的子会话：加入当前轮，不再 resume:false
  running = existing && (sessions.active.has(existing.id) || jobs.get(existing.id)?.status === "running")
  context.progress({ sessionID: child.id, status: "running" })
  sessions.prompt({ sessionID: child.id,
    text: existing ? prompt : "You are a subagent spawned by another session.\n" + prompt,
    ...(running ? {} : { resume: false }) })

  recovery = { kind: "subagent", parentSessionID, childSessionID: child.id, agent: agent.name, description }
  subagents.start(recovery)   // 创建 SubagentJob；若子会话尚未运行则开始执行
  return { sessionID: child.id, status: "running", output: backgroundResult(...) }
```

`context.progress({ sessionID: child.id, status: "running" })` 让工具调用自身的进度能指向子会话；`hooks` 还会清理空字符串的 `model` / `sessionID`，避免把空串当成显式参数。`backgroundResult` 的提示语会随 `subagent_join` 与 `wait` 是否可用而变化：它告诉父模型“完成时会通知你”，并给出 `sessionID` 以便续聊或改指令。
:::

## 2. 隔离边界：继承与不继承

:::card 继承与不继承
- 继承：`parentID`、Location / directory / project、权限规则、metadata，以及派发时的标题、agent 与模型选择。
- 不继承：父会话的任何消息历史、工具调用、推理或压缩 checkpoint；子会话历史从零开始。
- 系统提示、工具快照、指令基线、权限求值与压缩边界都按子代理 agent 独立装配。
:::

:::card 缓存亲和与压缩
- `SessionAffinity.get(session) = parentID`，子会话请求与父会话走同一条缓存路由，但两者前缀内容各自独立。
- 子会话不做空闲压缩（`idleAnchor` 跳过带 `parentID` 的会话），仍可自动、手动或 overflow 压缩。
- 每次 `drain` 都走自己的边界循环；父会话的 Step 配额、压缩与 revert 不会改写子会话历史。
:::

:::card 模型、权限与深度
- 模型优先级：显式 `model` > 子代理 agent 配置 > 父会话模型；父会话若是 OpenAI `persistent` 变体会先降级为普通变体。
- 权限在派发时只检查 `subagent` 动作；子会话内部的工具调用仍按继承的权限规则各自 `assert`。
- 深度到上限时，父会话工具快照会隐藏 `subagent`；即使绕过快照强行调用也会在执行处失败。
:::

:::detail 继承矩阵与装配差异
| 维度 | 子会话 | 说明 |
| --- | --- | --- |
| 会话 ID / `parentID` | 新建，`parentID` 指向父会话 | 续聊沿用同一个子会话 ID |
| 历史与 checkpoint | 空 | 不 fork 父消息；父压缩不会重写子历史 |
| Location / 目录 / 项目 | 继承 | 文件工具与 Shell 默认在同一工作区语义下运行 |
| 权限规则 | 继承 | 可被会话自身的 `permissions` 影响；子会话内工具逐次求值 |
| 标题 / agent / model | 标题为 `description`，agent 显式指定，model 按优先级解析 | `model` 参数必须是可用的聊天模型 |
| 系统提示 / 工具 / 指令 | 独立装配 | 子代理 agent 自己的指令源、工具过滤与模型特化 |
| 缓存亲和 | `parentID` | 与父会话走同一缓存路由；前缀内容不共享 |
| 空闲压缩 | 跳过 | `idleAnchor` 对 `session.parentID` 直接返回 |

`SubagentDepth.reached` 从当前会话沿 `parentID` 向上计数；`experimental.subagent_depth` 默认 `2`，表示最多两代子代理（父 → 子 → 孙）。到达上限后的父会话在上下文装配阶段就把 `subagent` 从工具快照里过滤掉，`subagent.ts` 执行时也会再次检查。

派发权限检查的是父会话的策略：`Permission.evaluate(name, agent.id, selected.permissions).effect !== "deny"` 才会进入 `Available subagents` 列表。注意源码在列表生成处检查 `hidden`，执行路径只拒绝 `primary`，不单独再校验 `hidden`——所以不要仅依赖 hidden 作为安全边界，真正的边界仍是权限策略。
:::

## 3. SubagentJob 与子代理周期

:::card 一个子会话对应一个 Job
- `SubagentJob.start` 以 `id = childSessionID`、`type = "subagent"` 创建后台 Job，`recovery` 保存父/子会话、agent 与描述。
- Job 的 `run` 先 `execution.resume(child, { continued })`，然后 `jobs.awaitHeld(child)`；只有 hold 释放（或被取消）后才完成。
- 取消钩子会在空闲 held 时停止整棵子树；若取消来自调用方，还会结算一条 `cancelled` 报告。
:::

:::card 每个忙碌周期结束时结算一次
- `SubagentReport` 为子会话记录一个 `Period`（`startedSeq`、`boundGeneration`、`subagentJoin`），在 `prepare` 时结算本轮结果。
- 成功、没有阻塞项：立即产生最终报告；失败或被中断：直接把 `error` / `cancelled` 报告交给父会话。
- 成功但仍有阻塞项且 `subagent_join` 开启：把结果记在内存 `held` 里，Job 保持 `held`；等阻塞项清空后 `recheck` 再 finish 报告。
:::

:::card 阻塞项由谁判断
- `SessionBackground.blocking` 的检查顺序：未确认的后台 Job 与 outbox 行、待投递的 inbox（user / synthetic）、仍活跃的后代会话。
- 标记为持久的 Shell 在每一层都被跳过；普通 Shell、Code Mode、孙代理与未投递输入都会阻塞。
- 其他任务静默/teardown 取消时通过 `Job.onSettled` 触发 `recheckAll`，避免 held 的子代理永远等不到重查。
:::

:::detail `SubagentJob` 与 `SubagentReport` 的协作
```text
SubagentJob.start(recovery):
  jobs.start({
    id: recovery.childSessionID, type: "subagent", title: recovery.description,
    recovery, background: true,
    run: execution.resume(child, { continued }) → jobs.awaitHeld(child) → "",
    cancel: cancelHook,   // 空闲 held：stopTree；caller cancel 时发送 cancelled 报告
  })

SubagentReport.prepare(sessionID, outcome):
  period = periods.get(sessionID); periods.delete(sessionID)
  jobState = jobs.prepareSubagentReport(sessionID, boundGeneration)
  if 子代理尚无 parentID，或属于 automation / 被静默停止的 Code Mode worker：
      直接释放会话，不报告（除非有被追踪的 Job 报告时）

  join = 观察到的 subagent_join 标志（新周期或 held 重查时读取）
  if join && outcome.type === "succeeded" && reportEligible:
      loop:
        blocking = SessionBackground.blocking(sessionID, { jobs, store, pending, active })
        if blocking 为空: break
        if 还没有 held：写入 held；若已有 liveJob 则 jobs.hold(sessionID, startedSeq)
                      否则 jobs.start({ id: sessionID, type: "subagent", held: true,
                                      run: jobs.awaitHeld(sessionID) })
      // 仍被 hold：commit/deliver 什么都不做；等 recheck
  else:
      running = join ? [] : SessionBackground.outstanding(jobs, store, sessionID, draining)
      // prepare 返回 commit / deliver 两个阶段
```

要点：

- `prepare` 返回的 `commit` 在 `Bus.publish` 的提交事务内执行，只做纯 SQL 与会话释放，不触碰 `Job` 的 `SynchronizedRef`，也不开启嵌套事务；`deliver` 在事务提交后执行。
- 非 join 模式用 `lastAssistantAfter(startedSeq)` 取最后一条 assistant 文本；join 模式用 `turnFinalAssistantsAfter(startedSeq)` 拼接本轮所有最终 assistant 文本，没有文本则用 `SubagentCompletion.NO_TEXT`。
- 如果成功的本轮被 `held`，`SubagentJob` 进入 `settling = true` 但状态仍是 `running`；`completeBackground` 解析 `held` 后，`settle` 才把 Job 变为 `completed`。
- `SubagentJob.rehydrate` 在重启恢复时调用 `jobs.rehydrate(..., { held: true })`，保留原 `notificationID`；这样重启后的 held 报告不会丢失关联。
- 源码注释特意把 `shouldHoldOutcome` 独立出来：当前只有成功轮会 defer/hold，失败与取消直接报告；要改变这一点只需改这个谓词。
:::

## 4. 合成回报：状态、等待列表与投递

:::card 报告内容只有结果与运行列表
- 报告来自子会话中 assistant 消息的文本，不包含工具调用、推理、历史或文件内容。
- 有未完成后台工作时：`state` 被写为 `"running"`（仅在 `status === "completed"` 且未开 `subagent_join` 时），正文追加 `Background work still running:` 列表。
- `metadata.state` 保留 Job 原始状态（`completed` / `error` / `cancelled`），`metadata.source = "subagent"`。
:::

:::card 从 outbox 到父会话收件箱
- `SubagentOutboxReport` 的 `status` 不含 `running`；运行状态只是合成消息上的覆盖。
- 事务内把结果写入 `job` 表的 outbox 行；事务提交后 `deliverReport` 调 `SubagentCompletion.deliver`。
- 投递走父会话 `inbox.admit({ type: "synthetic", delivery: "steer", wake: true })`，在同一提交事务响铃；然后再 `poke` 父会话启动 drain。
:::

:::card 避免重复与失效投递
- 如果父会话已被删除、正在停止或处于非活跃 worker 祖先下，报告直接确认并清理（`completeBackground`），不再投递。
- 通知 ID 冲突（`LifecycleConflict`）时保留 outbox 行并记录警告，避免“既没投递又删掉报告”。
- `subagent_join` 开启时，报告永不携带 `state="running"` 或等待列表：`outstanding` 被强制为空，且报告会等阻塞项结束后才发送。
:::

:::detail 报告渲染与投递顺序
```text
resolveReport(status, outcome, startedSeq, join):
  failed      → status = "error",     body = error.message
  interrupted → status = "cancelled", body = "Subagent cancelled"
  completed:
      join ? texts(turnFinalAssistantsAfter(startedSeq))   // 可多段
           : text(lastAssistantAfter(startedSeq))          // 最后一条文本
      没有文本：mode === "background" ? NO_TEXT : 不报告

outstanding = join ? [] : SessionBackground.outstanding(child, draining)
state = status === "completed" && outstanding.length > 0 ? "running" : status
text = BackgroundResult.render(
  `kind="subagent" sessionID="${childID}" state="${state}" description="${description}"`,
  formatBody(body, childID, outstanding))

sessions.synthetic({ id: notificationID, sessionID: parentID, description, text,
  metadata: { source: "subagent", childID, agent, state: status } })
completeBackground(notificationID)
```

`formatBody` 的等待列表每行格式如下，子会话内的项省略 `in <sessionID>`：

```text
Background work still running:
- shell (sh_7f3a12): npm test -- --runInBand
- subagent (explore, sessionID: ses_grand): check migrations
- Code Mode script (job_42)
```

在真正的 inbox 路径中，`deliverReport` 不直接调用 `sessions.synthetic`，而是把 `inbox.admit` 包成 `synthetic` 回调交给 `SubagentCompletion.deliver`：

```ts
inbox.admit({
  id: notice.id ?? report.notificationID,
  sessionID: parentID,
  item: { type: "synthetic", payload: SyntheticPayload.make({ text, description, metadata }),
          delivery: "steer" },
  wake: true,
})
```

投递成功后，只有当父会话仍存在、没有 `revert`、`poke` 未被禁用且不存在非活跃 worker 祖先时才 `poke(parentID)`。`revert` 期间父会话的 doorbell 被静音，报告留在 inbox 里，等 revert 清除后再处理；这也避免了“报告把正在回退的会话重新唤醒”。

`context-usage` 根据 `metadata.source = "subagent"` 把这条合成消息归入 `agents` 桶；在父会话的下一 Step，它以 `user` 角色进入模型上下文，因此只占用一小段文本，而不是子会话的完整 transcript。
:::

## 5. 父会话压缩、续聊与取消

:::card 压缩后的 `<subagents>` 列表
- `compaction_jobs` flag 开启时，父会话压缩落地会附加 `<subagents>` 块，由 `SessionCompactionSubagents.collect` 生成（见 [执行生命周期](open:04-step-lifecycle)）。
- 列出所有运行中的直接子会话，再补最多 10 个最近空闲，总计最多 20 个；每行是 `- <sessionID> (<agent>, running|idle): <title>`。
- 排除 automation 与 Code Mode `agent()` 子会话，除非它正作为 `subagent` 被追踪；这样压缩后模型仍能续聊。
:::

:::card 同一个 `sessionID` 续聊
- 续聊复用原来的子会话，不复制父历史，也不新建一条上下文；子会话自己的历史继续增长。
- 可以换 agent 或 model：换 agent 时未显式给 `model` 则采用新 agent 的模型；显式 `model` 总是优先。
- 对运行中的子代理续聊会 join 当前这一轮；工具仍立即返回 `status: "running"`，之后按新的周期继续报告。
:::

:::card 取消与停止子树
- 空闲 held 的子代理被调用方取消时，`cancelHook` 会停止整棵子树并结算一条 `cancelled` 报告；quiet 与 teardown 取消不发报告。
- 会话删除或服务关闭时，静默取消会同时清理子会话的 `job` 行；`stopTree` 递归停止后代。
- 运行中的取消走执行中断路径；`isCancelled` 区分调用方取消与服务清理，避免误发报告。
:::

:::detail 压缩列表、续聊与取消的边界
**`<subagents>` 列表收集规则**

```text
SessionCompactionSubagents.collect(sessionID):
  children = 直接子会话（排除已归档）
  running  = 运行中（有 outstanding 工作，或 time.busy > time.idle）
  idle     = 其他子会话，按最近活跃时间倒序取前 10
  list     = running 全部 + idle 前 10，总计截断到 20
  exclude  automation 会话与 Code Mode agent() 子会话（除非正被 subagent 追踪）
  render   `- ${sessionID} (${agent}, ${running ? "running" : "idle"}): ${title}`
```

列表只提供“谁还在、ID 是什么、大概在做什么”，不复制子会话结果；真正结果仍以合成报告或后续续聊为准。开启 `compaction_jobs` 只是让压缩后的父会话仍能找回这些 ID，关闭时 checkpoint 不含 `<subagents>` 块。

**续聊时的模型与状态**

- 新建分支：`model = override ?? agent.model ?? parent.model`，其中 OpenAI `persistent` 变体会降级为普通模型 Ref。
- 续聊分支：若 agent 没变且没有显式 `model`，不改动子会话模型；若换了 agent 且没有显式 `model`，用新 agent 配置的模型。
- `running` 判定同时看 `sessions.active` 与 `jobs.get(existing.id)?.status === "running"`；为真时 `prompt` 不带 `resume: false`，让消息加入当前运行；否则由 `SubagentJob.start` 负责唤醒。

**取消与清理**

- `SubagentJob.cancelHook` 在 `execution.isActive(id)` 为假（空闲 held）时执行：`stopTree` 之后，只有 caller cancel 才让 `execution.cancelIdleSubagent(..., { report: true })` 结算 `cancelled` 报告。
- 活跃运行中的取消由 Job 的 `cancel` 触发 `run` 的中断处理：`jobs.isCancelled(id)` 为真时 `execution.interrupt(id)`；服务关闭等 teardown 不做额外报告。
- 相关源码：`session/subagent-job.ts`、`session/execution/subagent-report.ts`、`session/subagent-completion.ts`、`session/background.ts`、`session/compaction-subagents.ts`。
:::

## 6. 源码索引

:::detail 源码位置
- 对应源码：`packages/core/src/tool/plugin/subagent.ts`、`packages/core/src/session/subagent-depth.ts`、`packages/core/src/session/subagent-job.ts`、`packages/core/src/session/execution/subagent-report.ts`、`packages/core/src/session/subagent-completion.ts`、`packages/core/src/session/background.ts`、`packages/core/src/session/compaction-subagents.ts`、`packages/core/src/session/affinity.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
