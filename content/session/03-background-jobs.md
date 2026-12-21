---
level: 深入
minutes: 8
summary: Job 注册表、阻塞与后台化、合成通知与 doorbell、wait 竞争、重启恢复与取消语义。
tags: [Job, 后台任务, 通知, Doorbell, 恢复]
questions:
  - 一次工具调用怎样从“前台等待”转入后台并写入 job 表？
  - 任务完成后如何通知父会话，wait 与合成通知怎样避免重复？
  - 服务重启后哪些任务能恢复，取消有哪几种语义？
source: OpenCode v2.6.7 (adc7011828)
---
# 后台任务：Job 生命周期、通知与恢复

:::detail 范围与源码依据
> 对应源码：`packages/core/src/job.ts`、`job/{list,recovery,sql}.ts`、`session/background.ts`、`session/execution/subagent-report.ts`、`session/subagent-job.ts`、`session/subagent-completion.ts`、`tool/plugin/shell.ts`（`startJob` / `notify` / `reattach`）

本章把 Job 当作一个完整的生命周期来看：它怎样落成持久行、怎样把阻塞中的调用释放到后台、结果通过哪些路径回到会话、服务重启和取消时各自由谁负责。Revert、Blob 与数据保留仍见 [后台任务、回退与数据保留](open:session-02-jobs-revert-retention)。
:::

## 1. Job 注册表与持久行

:::card 内存注册表 + 持久表
- `Job.Service` 用一张以 `id` 为键的内存表管理运行中的任务，每个任务持有一个作用域和若干 `Deferred`。
- 带 `recovery` 的后台任务会写入 SQLite 的 `job` 表；表的主键是 `notification_id`，不是 `id`。
- `backgroundJobs` 把 `job` 表的行与尚未落表的内存后台任务合并成对外的任务列表。
:::

:::card 对外 `Info` 与内部 `Active`
- 对外 `Info` 只暴露状态、时间、输出、错误、进度、metadata 与 `notificationID`。
- 内部 `Active` 还保存 `recovery`、`held`、`collectors`、`delivered`、`consumed`、`settling`、`reported` 等结算状态。
- `COMPLETED_LIMIT = 25`：已消费且没有 `notificationID` 的完成任务只在内存保留最近 25 个。
:::

:::card 六类恢复描述
- `RecoverySchema` 的 `kind` 包括 `shell`、`subagent`、`codemode`、`image`、`video`。
- `shell` 记录 `sessionID`、`shellID`、`command` 与持久 Shell 标记；`subagent` 记录父子会话、agent、描述，以及可选的 `outstanding` 与 `afterSeq`。
- `job` 表同时保存 `session_id`、`child_session_id`、`kind`、`title`、`status`、`output`、`error` 与完整 `recovery` JSON。
:::

:::detail 表结构、`Info` 与恢复描述
`packages/core/src/job/sql.ts` 的表结构：

| 列 | 说明 |
| --- | --- |
| `notification_id`（主键） | 完成通知消息 ID；同一任务可被新的执行代替换，但通知行按它冲突更新 |
| `id` | 任务业务 ID：shell Job 为 `shellID`，subagent Job 为 `childSessionID` |
| `session_id` | 任务归属会话；subagent 填 `parentSessionID` |
| `child_session_id` | 仅 subagent 填写 |
| `kind` / `title` | 恢复类型与展示标题 |
| `status` | `running` / `completed` / `error` / `cancelled` |
| `output` / `error` | 结算结果（可空） |
| `recovery` | JSON 形式的 `RecoverySchema` |
| `time_created` / `time_updated` | 创建与最近持久化时间 |

```ts
type Info = {
  id: string
  type: string
  title?: string
  status: "running" | "completed" | "error" | "cancelled"
  started_at: number
  completed_at?: number
  output?: string
  error?: string
  progress?: JobProgress
  metadata?: Record<string, unknown>
  notificationID?: SessionMessage.ID
  quiet?: true
}
```

内存里的 `Active` 额外维护 `done`、`backgrounded`、`acknowledged`、`held`、`scope`、`generation`、`blockingSessions`、`isBackgrounded`、`settling`、`consumed`、`reported`、`delivered`、`collectors`、`cancelledByCaller`、`recovery` 与 `cancel`。`notificationID` 在 `create()` 时确定：显式传入优先；否则只有 `background && recovery` 的任务才生成新 ID。`persistBackground` 用 `ON CONFLICT(notification_id) DO UPDATE` 更新状态、输出、错误、恢复描述与更新时间。

`JobList.read` 合并两类来源：`job` 表的持久行，以及内存里 `isBackgrounded && !consumed && !settling && recovery` 且未出现在表里的任务；对同一 `notification_id`，同一执行代的实时状态优先于数据库行。
:::

## 2. start / block / background：前台等待如何转入后台

:::card `start`：先持久化，再 fork
- `start()` 在不可中断区创建任务：先注册内存条目，若为后台任务则先写 `job` 表，再 fork `run`。
- `run` 的 `Exit` 决定 `completed` / `error` / `cancelled`；成功路径若任务处于 `held`，会先等待 hold 释放再结算。
- `settle` 把结果写入内存 `Info`、持久行并发布 `Job.Updated` 事件。
:::

:::card `block`：会话级阻塞
- 工具前台等待时调用 `block({ id, sessionID })`：把该 `sessionID` 记入 `blockingSessions`，并同时等待 `done` 与 `backgrounded` 两个 `Deferred`。
- `BlockingParent` 标记嵌套的会话级后台请求，让外层阻塞被释放时内层等待仍保留各自超时。
- 若任务返回 `backgrounded`，调用方得到 `{ type: "backgrounded" }`，阻塞随即解除。
:::

:::card `background`：转入后台
- `background(id)` 把 `isBackgrounded` 置真、清空 `blockingSessions`；缺少 `notificationID` 时补生成一个并写表。
- 它使 `backgrounded` Deferred 成功，唤醒正在 `block` 的调用方；随后工具调用可以用“已转入后台”的结果结束当前 Step。
- `backgroundAll({ sessionID, type? })` 批量转入所有阻塞在该会话上（可按类型过滤）的运行中任务。
:::

:::detail `block` / `background` / `wait` / `collect` 的控制流
```text
start(input):
  创建 Active（done / backgrounded / acknowledged / 可选 held）
  notificationID = input.notificationID ?? (background && recovery ? newID : undefined)
  if background && persist: persistBackground()   // 先写 job 表
  fork run
    on exit: settle → status, output/error, persistBackground, resolve done, publish Updated

block(id, sessionID):
  job 不存在 → undefined
  status != running → consume(); return { type: "finished", info }
  isBackgrounded → return { type: "backgrounded", info }
  记录 blockingSessions[sessionID]++
  race(done, backgrounded)
    done        → consume() → { type: "finished", info }
    backgrounded→ { type: "backgrounded", info }
  最终从 blockingSessions 移除

background(id):
  若 running 且未 backgrounded：
    isBackgrounded = true
    blockingSessions 清空
    recovery 存在且无 notificationID → 生成并写表
    persistBackground()
    resolve backgrounded
```

`wait({ id, timeout? })` 直接等待 `done`（可带超时），适合查询单个任务的结果；`collect(ids, until)` 在 `until` 运行期间把相关任务的 `collectors` 加一，若 `until` 成功结束且任务已完成，就认领这些结果并标记 `delivered = true`；之后 `deliver(id)` 对这些任务返回 `false`，从而跳过重复的合成通知。`isBackgrounded` 一旦为真不会回退；`settle` 时如果任务已被 `consume()` 且没有通知 ID，就只留在内存历史中，供 `COMPLETED_LIMIT` 驱逐。
:::

## 3. 通知、outbox 与 doorbell

:::card Shell：合成通知回到会话
- `startJob` 为每个 Shell 调用创建 Job：`id = shellID`，`type = "shell"`，`recovery.kind = "shell"`，后台任务带 `notificationID`。
- 命令结束时 `notify()` 通过 `sessions.synthetic` 写入一条合成消息，元数据 `source: "shell"`，正文是 `ShellResult.notification` 渲染的 `<background-result kind="shell">`。
- 合成消息以 `wake: true` 入队，并在同一提交事务内响铃 doorbell；父会话没有 `wait` 取走结果时才发送。
:::

:::card 子代理：outbox 行与投递分离
- `SubagentReport.prepare` 检查 `SessionBackground.blocking`；如果子代理还有未完成阻塞项且 `subagent_join` 开启，就保持 `held`，暂不产生报告。
- 报告写入时，`Job.recordSubagentReport` 只把结果写进 `job` 表的 outbox 行（在事件提交事务内，纯 SQL）。
- 提交后再由 `SubagentCompletion.deliver` 把 `<background-result kind="subagent">` 通过 `sessions.synthetic` / `inbox.admit(wake: true)` 投进父会话。
:::

:::card `completeBackground` 与 doorbell
- `completeBackground(notificationID)` 只做两件事：删除 `job` 行；处理对应内存条目（解析 `acknowledged`、释放正在 `held` 的工作、删除已完成条目）。
- 它不再接收 `wakeParent`，也不写 `session_inbox.wake_on_restart`；响铃发生在通知入队事务内。
- 父会话忙碌时通知可以先排队；revert 中的会话由 doorbell 静音保护，等待 revert 清除后再恢复。
:::

:::detail 三类任务的通知路径
| 任务 | 结算产出 | 回到会话的路径 | 清理时机 |
| --- | --- | --- | --- |
| Shell（`kind: "shell"`） | `ShellResult.notification` 构造的 `<background-result kind="shell" id="..." state="..." command="...">` | `notify()` 调用 `sessions.synthetic`（可能带 `notificationID` 与 `resume: false`，worker 场景例外）；入队事务内 `wake: true` + doorbell | 通知入队后 `completeBackground(notificationID)` 删除行并释放 shell |
| 子代理（`kind: "subagent"`） | 最后一个 assistant 文本（无文本则 `NO_TEXT`）；仍有 outstanding 且未开 `subagent_join` 时 `state="running"` 加等待列表 | 先 `recordSubagentReport` 写 outbox 行；事务提交后 `deliverReport` 调用 `SubagentCompletion.deliver`，再 `poke` 父会话 | `SubagentCompletion.deliver` 最后调用 `completeBackground`；父会话缺失或已停止时也直接清理 |
| 其他可恢复任务（Code Mode / image / video） | 任务自己的结算输出 | 遵循各自的恢复/通知逻辑；Job 只提供统一注册表与结算 | 同 `completeBackground` 语义 |

`SubagentCompletion.deliver` 的关键点：

```ts
// 只在 status !== "running" 时发送
body = status === "completed" ? output ?? NO_TEXT
     : status === "error" ? error ?? "Subagent failed"
     : status === "cancelled" ? output ?? error ?? "Subagent cancelled" : ...
outstanding = options.join ? [] : recovery.outstanding
state = status === "completed" && outstanding?.length ? "running" : status
text = BackgroundResult.render(
  `kind="subagent" sessionID="${childID}" state="${state}" description="${description}"`,
  formatBody(body, childID, outstanding),
)
sessions.synthetic({ id: notificationID, sessionID: parentID, description, text,
  metadata: { source: "subagent", childID, agent, state: status } })
// 随后 completeBackground(notificationID)
```

注意 `metadata.state` 是 Job 原始状态（`completed` / `error` / `cancelled`），而 XML 属性里的 `state` 可能因为还有 outstanding 工作被改成 `running`。父会话收到的是 `type: "synthetic"` 消息，投影时为 `user` 消息，不会携带子会话历史或工具调用。
:::

## 4. 重启恢复与取消

:::card 重启时靠什么恢复
- 服务重启后内存注册表消失，但 `job` 表里的 `running` 行仍在；`pendingBackground` 可读回全部持久行。
- `runningBackground` 只返回内存中处于后台、运行中、未结算、未消费且带 `recovery` 的任务；`unacknowledgedBackground` 返回后台且未消费的任务（含已完成但通知未确认者）。
- 新服务通过这些描述决定重连 Shell、rehydrate 子代理 Job，或继续等待通知确认。
:::

:::card Shell handoff 与 reattach
- 本地有进程守护进程时，Shell 命令在守护进程里运行，服务关闭时 `handoffPrepared(id)` 为真则中断处理器不杀命令，而是把结果留给下一个服务。
- 新服务通过 daemon 的 `at(location)` 认领 pipes，再对每个需要通知的 Shell 调用 `reattach()` 注册 Job 并 watch 完成。
- 没有守护进程（例如远程环境或被守护进程拒绝）时，服务中断会以 `killed: "Command was killed"` 结束命令，不会假装恢复。
:::

:::card 取消的三种语义
- **caller cancel**（`cancel(id)`）：标记 `cancelledByCaller`，持久化为 `cancelled` 并保留通知，让等待者仍能收到失败/取消通知。
- **quiet cancel**（`cancel(id, { quiet: true })`）：删除后台行与内存条目，不产生完成通知；调用方自己负责报告取消。
- **teardown cancel**（`cancelSession`）：服务关闭或会话清理时只停止工作、不发通知，并删除该会话及其子会话的 `job` 行。
:::

:::detail 重启与取消的实现顺序
**重启路径**

1. `run` 的 fiber 作用域属于全局作用域而不是某个 Location；Location 关闭会中断观察者，但不会把“被关闭作用域”的取消写成终态，持久行保持 `running`。
2. Shell：`Shell.create` 对本地且守护进程可用的目标走 `daemonRuns`；`makeRunPool` 的 `handoffPrepared` 检查让命令在服务退出时继续运行。新服务在 `daemon.at(location)` 中列出 pipes 并 `adopt`，再通过 `reattach()` 调用 `startJob(..., background: true)` 并 `notify`，如果命令已经结束则立即补投通知。
3. 子代理：`SubagentJob.rehydrate` 以相同 `notificationID` 调用 `jobs.rehydrate`，把任务恢复为 `held` 状态；`run` 只等待 `jobs.awaitHeld(id)`，等阻塞项清空或报告被确认后再结算。
4. `pendingBackground` 与 `runningBackground` 的差异很重要：前者面向持久行（可以包含已经完成但通知未确认的任务），后者只看内存里仍在运行的后台任务，用于“当前还有哪些工作”的判断。

**取消路径**

- `cancelInternal(id, mode)` 在 `SynchronizedRef.modifyEffect` 中把状态改为 `cancelled` 并关闭任务作用域；`mode = "caller"` 时调用 `persistBackground` 保存取消行，`mode = "quiet"` 时先 `deleteBackgroundRow`，`mode = "teardown"` 不写行。
- 取消后解析 `done`、发布 `Updated`、关闭 `scope`，再 `consume()`；`acknowledged` 和 `held` 也会被解析，避免等待者悬挂。
- 对 `held` 的子代理，`SubagentJob.cancelHook` 在 `execution.isActive(id)` 为假时停止整棵子树；只有真正的 caller cancel（非 quiet、非 teardown）才让 `cancelIdleSubagent` 发送 `cancelled` 报告。
:::

## 5. Shell、子代理与 PTY 的边界

:::card 每个 Job 都属于一个所有者
- Shell Job 的 `id` 是 `shellID`，负责命令等待、输出捕获与超时/取消，不管理 PTY。
- 子代理 Job 的 `id` 是 `childSessionID`，负责驱动子会话执行并在空闲时结算报告。
- PTY 会话与持久终端由守护进程自己的协议和 ticket 管理，不写入 `job` 表。
:::

:::card `outstanding` 与 `blocking` 的差别
- `SessionBackground.outstanding` 收集会话及其后代仍在运行的后台任务（包括持久 Shell），用于取消子树与展示“仍在运行的工作”。
- `SessionBackground.blocking` 用于判断能否发送子代理报告：它跳过标记为持久的 Shell，并额外检查未投递的 inbox 与仍活跃的后代执行。
- 因此持久 Shell 可以跨过子代理回报继续运行；普通 Shell 会让开启 `subagent_join` 的子代理继续 `held`。
:::

:::detail 跨模块对照与源码位置
| 机制 | Job 中的角色 | 详见 |
| --- | --- | --- |
| Shell 工具 | `startJob` 把命令包装为 Job；前台超时会被 `background`；结束时 `notify` 发合成通知 | [Shell 执行：解析、权限、后台化与输出](open:tools-03-shell-execution) |
| 子代理 | `SubagentJob` 驱动子会话；`SubagentReport` 写 outbox；`SubagentCompletion` 投递报告 | [子代理：派发、后台协作与回报](open:agent-03-subagents) |
| 执行循环 | Step 通过 `Job.block` / `Job.background` 与 Job 交互；`drain` 清理陈旧状态 | [执行生命周期](open:04-step-lifecycle) |
| PTY 与终端 | 独立于 Job 表的终端执行面 | [PTY 与持久终端](open:server-03-pty) |
| 数据保留 | Shell 捕获文件与工具输出文件保留 7 天 | [后台任务、回退与数据保留](open:session-02-jobs-revert-retention) |

- 源码：`packages/core/src/job.ts`、`packages/core/src/job/{list,recovery,sql}.ts`、`packages/core/src/session/background.ts`、`session/execution/subagent-report.ts`、`session/subagent-job.ts`、`session/subagent-completion.ts`、`tool/plugin/shell.ts`
- 同步查看：`session/02` 的 Job 概览、`server/03-pty` 的执行面划分。
:::

## 6. 源码索引

:::detail 源码位置
- 对应源码：`packages/core/src/job.ts`、`packages/core/src/job/{list,recovery,sql}.ts`、`packages/core/src/session/background.ts`、`packages/core/src/session/execution/subagent-report.ts`、`packages/core/src/session/subagent-job.ts`、`packages/core/src/session/subagent-completion.ts`、`packages/core/src/session/subagent-depth.ts`、`packages/core/src/tool/plugin/shell.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
