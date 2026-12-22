---
level: 入门
minutes: 10
summary: 按时间顺序串起一次对话的完整链路：输入入队、唤醒与 Turn 边界、上下文装配与压缩、模型选路与协议编码、流式回写、工具调用与权限、落盘收尾。
tags: [追踪, 全链路, 请求生命周期, 导读]
questions:
  - 用户发出的一条消息，到模型看到它之间经过了哪些步骤？
  - 流式响应是怎样从 Provider 回到界面并落盘的？
  - 模型决定调用工具之后，权限检查、工具执行和下一步调用如何衔接？
  - 压缩、快照、回退与后台任务发生在链路的哪个环节？
source: OpenCode v2.6.7 (adc7011828)
---
# 一次请求的端到端追踪：从输入到落盘

:::card 这条主线怎么读
- 一次正常回合按时间顺序经过七个阶段，每个阶段对应一个模块章节。
- 卡片给阶段速览；「详细」给关键调用、状态迁移与源码入口。
- 只讲正常路径，失败恢复、并行与压缩分支在对应阶段标注。
:::

:::detail 范围与源码依据
> 对照源码：OpenCode v2.6.7（`adc7011828`），串联 `packages/core/src/{session,context,permission,bus}.ts`、`packages/core/src/session/*`、`packages/ai/src/*`、`packages/server/src/*` 与 `packages/cli/src/*`。每一阶段的「详见」指向展开讲解的章节；本篇只重组已有事实，不引入新结论。

```text
客户端输入
  → session.prompt → session.inbox.enqueued（durable）
  → doorbell / wake → drain → advanceToStep
  → prepareContext（select + load）→ 装配请求
  → 模型选路 → @opencode/ai 预处理 → 协议编码 → HTTP 发送
  → 流式事件回写（durable 消息 + ephemeral delta）
  → 工具调用 → 权限检查 → 执行 → 结果写回消息
  → 下一 Step 或结束 → 落盘 / 压缩 / 快照 / 通知
```
:::

## 1. 阶段一：输入入队与事件投影

:::card 输入先进入 Inbox
- 客户端（TUI / Desktop / CLI / SDK）调用 `session.prompt` 等操作，服务端校验 Location 与 Session 归属。
- 用户输入先成为持久事件 `session.inbox.enqueued`，投影为 `session_inbox` 行；此时它还没进入模型可见历史。
- `wake: true` 时在同一事务内敲响 `session_v2.doorbell`，通知执行器有新工作。
:::

:::card 投递才成为消息
- `session.inbox.delivered` 在同一事务删除 inbox 行并写入 `session_message`，崩溃不会停在中间态。
- `delivery` 决定输入是当前 Step 的 `steer` 还是排队到下一个边界提升。
- 标题未生成时，新输入提升的边界会在后台生成标题，不阻塞主链路。
:::

:::detail 入队与投递的关键点
- `Session.prompt(...)` 先把输入作为 `session.inbox.enqueued` 发布；投影插入 `session_inbox` 行（尚未进入模型可见历史）。
- 执行器被 `SessionExecution.wake(sessionID)` 唤醒后合并唤醒、串行化同一会话。
- 等阶段二的 `advanceToStep` 推进到新输入时，`inbox.promote` 才发布 `InboxDelivered`：同一事务里删除 inbox 行并写入消息行。
- 详见 [事件流与投影](open:session-01-event-store)、[执行生命周期](open:04-step-lifecycle)、[HTTP API、事件流与 SDK](open:server-01-http-api-events-sdk)。
:::

## 2. 阶段二：唤醒、串行与 Turn 边界

:::card 唤醒与串行
- `SessionExecution.wake` 由进程内协调器合并唤醒，同一会话的 Turn 串行执行。
- 每个 Turn 从 `SessionRunner.drain` 开始，先把上次崩溃遗留的 `running` 压缩结算为失败、把遗留工具调用结算为中止。
:::

:::card 边界循环 `advanceToStep`
- 处理手动压缩、移动等控制项；新输入即将提升前尝试换入已就绪的空闲摘要。
- 每次准备上下文都会提交指令增量，再由 `inbox.promote` 把待处理输入投递为消息并重置 step 配额。
- 只有拿到 `Ready` 才进入下一阶段，否则继续循环或结束 Turn。
:::

:::detail drain 与 advanceToStep 的职责边界
```text
drain：
  settleStaleCompactions → settleStaleToolCalls
  loop:
    advanceToStep()
      ├─ 控制项：compaction / move
      ├─ 空闲边界：experimental.idle 钩子
      ├─ prepareContext → InstructionState.prepare
      ├─ 空闲摘要换入（compaction.resume）
      ├─ inbox.promote → 新输入进入历史
      └─ 返回 Ready(context)
    runStep(context, step, ...)
```

- 启动清理保证上次进程崩溃不会留下永久的 `running` 工具或压缩。
- `advanceToStep` 的每个分支都可能改变上下文，所以 `Ready` 之后才真正组装请求。
- 无新输入、无控制项时 `drain` 返回 `Complete()`，本轮结束。
- 详见 [执行生命周期](open:04-step-lifecycle)、[指令系统](open:05-instructions)、[后台任务](open:session-03-background-jobs)。
:::

## 3. 阶段三：上下文装配与压缩

:::card 两阶段装配
- `select`（Location 级）固定 Agent、有效权限策略、模型候选、工具快照与指令源。
- `load`（较贵）解析模型，并在同一事务读取活跃历史与指令基线。
- Agent 决定模型、权限与系统提示词；模型解析依次看 `session.model`、Agent 模型、上次模型与 fallback。
:::

:::card 指令、历史与预算
- 指令按固定顺序合并：内置日期/环境、指令发现、技能/引用/MCP 说明，最后是 Agent 指令（切换 Agent 只改尾部）。
- 历史从最近一次压缩边界开始投影为 `LLMRequest` 消息；媒体经 Blob 去重，读取时水合为内联内容。
- `estimatePrompt` 与模型窗口推算输出预算 `maxTokens`；前缀布局保持缓存友好，缓存断点在编码前注入。
:::

:::card 压缩在请求前发生
- `runStep` 每轮重新准备上下文并尝试 `auto` 压缩，完成后重读历史。
- 自动压缩阈值来自窗口下方的 `buffer`（默认 `max(15%, 16k)`）；Provider 拒绝过长时触发 `overflow` 压缩。
- 后台预计算摘要与原生压缩在 `compact(trigger)` 中分派，完成的结果作为一条压缩消息追加。
:::

:::detail 装配与压缩的衔接
```text
prepareContext(sessionID)
  select(sessionID)              // agent、policy、模型候选、工具快照、指令源
  InstructionState.prepare(...)  // 指令增量与哈希 diff
  load(selected)                 // 活跃历史、指令基线、输出预算

runStep:
  context = 重新 load（含压缩后的历史）
  compaction.compact({ reason: "auto" })   // 若 due() 成立
  hooks → 后台预计算
  request = buildLLMRequest(context, maxTokens)
  ai.stream(request, options)
```

- 压缩结束会推进指令纪元（Epoch），新的指令基线不再重复发送已并入摘要的内容。
- 详见 [请求解剖](open:02-request-assembly)、[消息投影与历史边界](open:03-message-projection)、[指令系统](open:05-instructions)、[系统提示词](open:06-system-prompt)、[度量与预算](open:08-measurement-window)、[压缩](open:09-compaction-summary)、[后台与原生压缩](open:10-compaction-background-native)、[缓存](open:11-caching-providers)、[Agent 模型](open:agent-01-agent-model)。
:::

## 4. 阶段四：模型选路、协议编码与发送

:::card 从模型引用到 Provider
- `Model.Ref` 经目录与 `models.dev` 解析到具体 Provider / 模型；凭据来自 `/connect` 凭据表、环境变量或公司身份。
- Provider、模型记录与 API 选择共同决定协议实现；兼容宿主使用 `openai-compatible` / `anthropic-compatible` 接入包。
:::

:::card 编码、发送与重试
- `@opencode/ai` 在编码前依次处理异步工具、工具历史规范化、工具/推理更新与缓存断点。
- 协议编码器生成 URL、headers、body；`send` 叠加配置的 body / query / header 并应用 Auth，`executor` 负责 TLS、超时与自定义 fetch。
- 错误按类别决定是否重试，普通重试不消耗 step 配额；空 stop 响应自动续跑，溢出则压缩后重试。
:::

:::detail 请求通道一览
```text
core SessionStep.attempt
  → ai.stream(LLMRequest, options)
      route/client:
        applyAsyncTools → normalizeToolHistory → toolUpdates → effortUpdates → cache-policy
      protocol.encode → { url, headers, body }
      send(+auth, +body/query/headers) → executor(TLS、超时、fetch 中间件)
      → provider HTTP/WebSocket
      ← StreamEvent…
```

- 失败分类与恢复分支（`MediaLimit` / `ContextOverflow` / `InvalidReasoning`、证书失败不重试）见 [@opencode/ai 请求通道与重试](open:model-02-ai-route-retry)。
- 协议形态、API 选择与兼容字段见 [API 协议兼容](open:api-01-api-compatibility)；凭据与身份见 [Provider 与模型解析](open:model-01-providers-models-auth)。
:::

## 5. 阶段五：流式事件回写

:::card 流事件的两条去向
- Provider 流被归一化为 `StreamEvent`（文本/推理增量、工具参数增量、`step-start` / `step-finish` / `tool-result` / `finish` 等）。
- 流式增量以 ephemeral 事件做 UI 通知，完成的消息分片与工具调用以 durable 事件落库；首个 delta 立即发布，后续约 100ms 合批。
- `step-finish` / `finish` 到达后估算用量与成本，写入 `session.usage.updated` 等短暂事件。
:::

:::card 客户端收到事件
- UI 通过 `GET /api/event` 的 SSE 流订阅公开事件，可按 `types` 过滤；连接先收到 `server.connected`。
- 事件流是 volatile 契约：断线不补发，需要恢复状态时客户端重新拉取 REST 或读取持久事件表。
- 工具执行进度同样走 ephemeral 事件（`session.tool.progress`），不阻塞模型流。
:::

:::detail 流式发布与 SSE 路径
```text
provider stream
  → publisher：事件分类
      ├─ durable：完成的文本/工具调用/流结束事件 → Bus.publish → 同事务投影
      └─ ephemeral：文本/推理/工具输入 delta、usage、status → 只通知
  → EventFeed（GET /api/event）→ SSE 帧 → 客户端 UI
```

- 流压缩（gzip）、keep-alive 与背压限制（每订阅者 4096 队列）见 [HTTP API、事件流与 SDK](open:server-01-http-api-events-sdk)。
- 持久与短暂事件的数据模型见 [事件流与投影](open:session-01-event-store)；旧事件不补发时的排查见 [故障排查](open:reference-06-troubleshooting)。
:::

## 6. 阶段六：工具调用、权限与下一轮

:::card 调用管线
- 模型输出 `tool-call` 后，`Tool.Service` 按 Schema 校验输入，触发 `execute.before` 钩子，再做权限检查。
- 工具实现内部调用 `Permission.assert` / `FileAccess` / `ShellPermissions`；需要确认时发出 `permission.asked`，等待用户或规则回复。
- 成功后触发 `execute.after` 并归一化内容块；任意抛出值归一化为 `Tool.Error`，权限错误保留原始原因。
:::

:::card 结果回到历史并进入下一步
- 工具结果由 runner 截断（超限首尾各半，完整内容写盘保留）后写入 `session_message` / `session_part`，成为下一步可见的历史。
- 并行本地工具全部结算后，若仍有产物要交付给模型，`runStep` 继续下一个 Step；否则按 `endsTurnTool` 或 step 上限等条件收尾。
- 子代理工具会创建独立会话，结果通过回报进入父会话；后台 shell / Code Mode 任务通过 Job 结算并合成通知。
:::

:::detail 权限与工具执行细节
- 规则求值最后匹配者生效；无人值守时 `ask` 必须被 `Unattended` 规则允许；`--auto` 不会越过 `deny` 与组织策略。
- Code Mode 嵌套调用有独立 `CallID`，权限请求归到外层调用；持久 REPL 鼓励把小结果留在变量里。
- 工具输出阈值、媒体降级与自适应预算见 [工具输出与媒体](open:07-limits-media-tools)。
- 详见 [工具注册、执行与快照](open:tools-01-tool-registry)、[Shell 与权限引擎](open:tools-02-shell-permissions)、[Shell 执行](open:tools-03-shell-execution)、[后台任务](open:session-03-background-jobs)、[子代理](open:agent-03-subagents)。
:::

## 7. 阶段七：落盘、收尾与下一次唤醒

:::card 事件与内容落盘
- 所有 durable 事件在同一事务里分配聚合 seq 并执行 projector，更新 `session_message`、`session_part`、`session_v2` 等投影表。
- 媒体以 SHA-256 内容寻址存于 Blob 表；流式期间的 `session_part` 只改变化的那一行，完整 transcript 不删除。
- 每次模型调用记账并发布 usage；成本在流事件到达后估算并写入用量。
:::

:::card 快照、回退与后台任务
- Step 开始时后台捕获 git 快照，不阻塞请求发出；`revert.stage` 恢复文件、`revert.clear` 撤销、`revert.commit` 才真正删除历史。
- 回退期间会话 doorbell 被静音保护；`revert.commit` 投影把 `doorbell` 清为 `false`，新工作到来会重新响铃。
- 后台任务完成时通过带 `notificationID` 的合成消息入队（带 `wake: true`），把结果唤醒父会话；重启后凭持久 doorbell 与 claim 恢复。
:::

:::card 回合结束
- 边界循环没有新输入、没有控制项时返回 `Complete()`；UI 收到 `session.status` / `session.idle` 等短暂事件。
- 下次输入重新从阶段一开始：入队、投影、响铃、唤醒。
- 需要看完整链路之外的现象排查，转到 [故障排查](open:reference-06-troubleshooting)。
:::

:::detail 落盘与收尾的数据形态
```text
attempt 开始：
  后台 git 快照（不阻塞发送）

durable 事件（同一事务）：
  session.inbox.delivered → session_inbox 删除 + session_message 写入
  消息/工具调用/压缩/回退事件 → projector → session_* 表
  媒体内容 → SessionBlob（SHA-256）→ blob_v2

回合结束：
  session.status / session.idle（ephemeral）→ SSE → UI
  Complete()；doorbell 等待下一次响铃

后台任务：
  Job 完成 → 合成通知入队（wake: true）→ 回到阶段一
```

- 数据保留、Blob 回收与 Job 结算细节见 [后台任务、回退与数据保留](open:session-02-jobs-revert-retention)、[后台任务](open:session-03-background-jobs)。
- 事件与投影的完整表结构见 [事件流与投影](open:session-01-event-store)。
:::

## 8. 源码索引

:::detail 源码位置
- 会话与事件：`packages/schema/src/session-event.ts`、`packages/core/src/bus.ts`、`packages/core/src/session/{projector,sql,store}.ts`、`packages/core/src/session/doorbell.ts`
- 执行与上下文：`packages/core/src/session/{runner,context,model-request,history}.ts`、`packages/core/src/session/runner/to-llm-message.ts`、`packages/core/src/session/compaction.ts`
- 模型与协议：`packages/ai/src/route/client.ts`、`packages/ai/src/protocols/*`、`packages/core/src/plugin/provider/*`
- 工具与权限：`packages/core/src/tool/*`、`packages/core/src/permission.ts`、`packages/core/src/permission/policy.ts`
- 服务与事件流：`packages/protocol/src/api.ts`、`packages/server/src/event-feed.ts`、`packages/server/src/handlers/session.ts`
:::
