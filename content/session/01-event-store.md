---
level: 入门
minutes: 6
summary: 持久事件、事务内投影与会话表的读写分工。
tags: [事件溯源, Projector, SQLite, 表结构]
questions:
  - 会话历史在数据库里长什么样？
  - 写一条消息时到底改了哪些表？
  - 为什么删除会话不用逐表手动清理？
source: OpenCode v2.6.7 (adc7011828)
---
# 事件流与投影：会话如何落库

:::detail 范围与源码依据
> 对应源码：`packages/core/src/bus.ts`、`packages/schema/src/session-event.ts`、`packages/core/src/session/projector.ts`、`session/sql.ts`、`session/store.ts`、`database/schema.gen.ts`、`session.ts`

OpenCode 2.x 的会话是**事件溯源**的：所有修改先变成一条持久事件（durable event），再由 projector 在**同一事务**里投影成便于查询的会话表。读路径（`SessionStore`）只读投影表，不重放事件。
:::

## 1. 两类事件：持久与短暂

:::card 事件溯源与事务
- 所有修改先变成持久事件，再由 projector 投影到会话表。
- 投影在事件提交的同一事务内执行，失败则一起回滚。
:::

:::card 持久与短暂事件
- durable 持久事件会投影到表，并分配递增的聚合 seq。
- ephemeral 短暂事件只做 UI 通知（流式 delta、状态、用量更新等），不落表。
- 原始载荷行仅在 Bus 开启 `persist` 时保留。
:::

:::detail 两类事件与投影流程
`packages/schema/src/session-event.ts` 用 `Event.durable` / `Event.ephemeral` 声明了全部会话事件：

| 类别 | 是否投影到表 | 是否保留原始载荷行 | 典型事件 |
| --- | --- | --- | --- |
| durable（持久） | 是（与分配 seq 在同一事务） | 仅当 Bus 开启 `persist`（服务选项 `events.persist`） | `session.created`、`session.agent.selected`、`session.inbox.enqueued`、`session.revert.staged/cleared/committed`、消息与工具调用事件、`session.execution.*` |
| ephemeral（短暂） | 否 | 否 | 流式文本/推理/工具输入/压缩 delta、`session.usage.updated`、`session.tool.progress`、`session.status` / `session.idle` 等 UI 通知 |

持久事件按 `aggregate_id`（会话 ID）分片，在 `event_sequence` 里取递增 `seq`；`bus.project(definition, projector)` 注册的投影函数在**事件提交事务内**执行：投影失败，事件也一起回滚，因此不会出现"投影了一半"的状态。原始载荷行 `event(id, aggregate_id, seq, created, type, data)` 只在 Bus 配置 `persist: true` 时写入：默认 Node/CLI 启动不保留（`events.persist` 未开），workerd（Durable Object）运行时开启。

```text
Bus.publish(sessionEvent)
  ├─ 分配聚合 seq（event_sequence +1；persist 开启时追加 event 表载荷行）
  ├─ 执行所有 projectors（同步写入 session_* 表）
  └─ 提交后通知订阅者（客户端 SSE、插件、副作用）
```
:::

## 2. 投影后的会话表

:::card 会话与消息表
- `session_v2` 存会话头、累计用量、staged 回退与持久唤醒 doorbell。
- `session_message` 存模型可见的全部历史消息行。
- `session_part` 拆分 assistant 内容，流式更新只改变化的一行。
:::

:::card 输入与附件表
- `session_inbox` 存已入队但尚未投递的输入、控制项与合成项；`wake_on_restart` 已弃用，唤醒改由 `session_v2.doorbell` 承担。
- `session_asset` 索引附件与媒体，指向 `blob_v2` 或外部路径。
- 指令状态表用于指令系统的值、哈希与纪元状态。
:::

:::detail 会话表结构
数据库 schema（`database/schema.gen.ts`）里与会话直接相关的表：

| 表 | 主键 / 关键列 | 作用 |
| --- | --- | --- |
| `session_v2` | `id`、`project_id`、`parent_id`、`fork_session_id`、`directory`、`agent`、`model`、`revert`、`permission`、`time_*`、`cost`、`tokens_*`、`doorbell` | 会话头与累计用量；`parent_id` 指向父会话（子代理）；`revert` 保存 staged 回退；`doorbell`（boolean，默认 false，部分索引 `session_v2_doorbell_idx`）记录欠一次排空的持久唤醒（v2.6.5，迁移 `20261218030000_session_doorbell`，共 79 个迁移） |
| `session_message` | `id`、`session_id`、`type`、`seq`、`data`（JSON） | 模型可见历史的所有消息行：`user` / `assistant` / `compaction` / `shell` / `synthetic` 等；`(session_id, seq)` 唯一 |
| `session_part` | `(message_id, ordinal)`、`type`、`call_id`、`data` | 把 assistant 的 text / reasoning / tool 等内容拆成独立行，流式更新只改变化的那一行；默认开启，`experimental.part_rows: false` 时退回整条消息重写 |
| `session_inbox` | `id`、`session_id`、`type`、`payload`、`delivery`、`wake_on_restart`、`enqueued_seq` | 已入队但**尚未投递**的输入、控制项与合成项；投递时删除对应行并写入 `session_message`；`wake_on_restart` 已弃用（保留用于降级兼容），启动时会把旧标记迁移为会话 doorbell |
| `session_asset` | `id`、`session_id`、`message_id`、`seq`、`position`、`blob_id` | 会话附件/媒体索引，指向 `blob_v2` 或外部路径 |
| `session_v2` 关联的 `instruction_state` / `instruction_entry` / `instruction_blob` | — | 指令系统的值、哈希与纪元状态（见 [指令系统](open:05-instructions)） |

`session_message.data` 只存**消息本体**；`session_part` 与 `session_asset` 让它保持小而稳定。历史读取由 `SessionHistory` 负责把行重新水合（媒体引用、part 行拼回、blob 外部化等，详见 [消息投影与历史边界](open:03-message-projection)）。

会话全文搜索会在同一个数据库里额外建立 `session_search`、`session_search_document`、`session_search_source` 以及一组 `session_search_*` 触发器；它们是可由会话表重算的派生对象，详见 [会话全文搜索](open:session-04-session-search)。
:::

## 3. 关键投影分支

:::card 会话与选择事件
- `session.created` 插入会话头，冲突时抛错做幂等保护。
- `agent.selected` / `model.selected` 更新会话的 agent 与模型。
- `moved` 更新目录、路径与项目归属。
:::

:::card Inbox、消息与回退
- `inbox.enqueued` 写入 inbox 行；`delivered` 在同一事务删除 inbox 行并写消息行。
- 消息与 part 事件插入或增量改写对应表行。
- `revert.*` 维护 `revert` 列；`committed` 删除回退点及之后的消息与 inbox 行。
:::

:::card 用量、Fork 与删除
- `usage.recorded` 累加成本与 token 统计。
- `forked` 把源会话消息以批大小 500 复制到新会话。
- `deleted` 释放 blob 与 REPL 后删除会话头，外键级联清理其余行。
:::

:::detail 投影分支、伪代码与外键链
`projectSession` 是一个按事件类型分派的 `switch`，常见分支：

| 事件 | 投影动作 |
| --- | --- |
| `session.created` | 插入 `session_v2`；冲突则抛 `SessionAlreadyProjected`（幂等保护） |
| `session.agent.selected` / `session.model.selected` | 更新 `session_v2.agent` / `model` |
| `session.moved` | 更新 `directory`、`path`、`project_id`、`workspace_id` |
| `session.inbox.enqueued` | 写入 `session_inbox` 行（`payload` 按类型编码）；`wake: true` 时在同一提交事务内 `SessionDoorbell.ring`（steer 也带提交 ring，queue 不 ring） |
| `session.inbox.delivered` | **同一事务**里删除 inbox 行并插入/更新 `session_message` 行 |
| `session.inbox.cancelled` / `session.inbox.delivery.changed` | 删除 inbox 行（并释放 blob 引用）/ 仅更新 `delivery` |
| `session.message.*` / `session.part.*` | 插入或改写 `session_message` 与 `session_part`（流式更新走增量行写） |
| `session.revert.staged` / `cleared` / `committed` | 写/清 `session_v2.revert`；`committed` 删除回退点及之后的消息与 inbox 行，并把 `doorbell` 清为 false（新工作会重新响铃） |
| `session.usage.recorded` | 累加 `session_v2.cost` 与 `tokens_*` |
| `session.forked` | 以批大小 500 把源会话消息复制到新会话（保留 `fork_session_id` / `fork_boundary`） |
| `session.deleted` | 释放会话的 blob 引用与 Code Mode REPL 绑定，再删除 `session_v2`（外键 `ON DELETE CASCADE` 清掉消息、part、inbox、asset 行） |

```ts
// 简化后的投影伪代码
switch (event.type) {
  case "session.created":
    return db.insert(session_v2).values({ ... }).onConflictDoNothing()
  case "session.inbox.delivered":
    return tx.transaction(() => {
      db.delete(session_inbox).where(eq(id, event.data.id))
      upsertMessage(event.data.message)   // 与 inbox 删除同一事务
    })
  case "session.deleted":
    await SessionBlob.releaseSession(db, sessionID)
    await codeModeRepl.releaseSession(db, sessionID)
    return db.delete(session_v2).where(eq(id, sessionID))
}
```

> 外键链：`session_message.session_id`、`session_inbox.session_id`、`session_part.session_id`、`session_asset.session_id` 都引用 `session_v2(id) ON DELETE CASCADE`；`session_part.message_id` 引用 `session_message(id)` 级联删除。所以"删会话"在投影里只需释放外部资源再删一行会话头。
:::

## 4. 读路径：`SessionStore`

:::card 查询与分页
- `SessionStore` 是只读查询层，不重放事件。
- `get` 读 `session_v2` 并解码为 `Session.Info`。
- `messages` 按 `seq` 游标分页读取并水合 parts 与媒体。
:::

:::card 助手消息辅助查询
- `lastAssistantAfter` / `turnFinalAssistantsAfter` 查找最近的已完成助手消息。
- `lastModel` 直接读最近 assistant 的模型，无需加载整条消息。
- `messagesWithRefs` 保留 `media:` 引用供客户端自行拉取媒体。
:::

:::detail 查询方法与实时视图
`packages/core/src/session/store.ts` 是只读查询层：

- `get(sessionID)` 读 `session_v2` 并解码成 `Session.Info`（`fromRow` 处理 `revert` 旧版本、cwd 等）。
- `messages({ sessionID, limit, order, type, cursor })` 按 `seq` 游标分页读取 `session_message` 并水合 parts / media。
- `lastAssistantAfter({ sessionID, afterSeq })` 从新到旧分页找"最近一条已完成且无错误的 assistant"；`turnFinalAssistantsAfter` 找每轮（空闲分隔）最后一条完成的 assistant。
- `lastModel(sessionID)` 直接读最近 assistant 的模型，无需加载整条消息。
- `messagesWithRefs` 给自行拉取媒体的客户端返回保留 `media:` 引用的消息。

会话状态的实时视图（是否忙碌、最近错误、用量）则由投影期间发布的 ephemeral 事件与 `session_v2` 列共同提供，客户端通过事件流订阅（见 [HTTP API、事件流与 SDK](open:server-01-http-api-events-sdk)）。
:::

## 5. 为什么这样设计

:::card 单一写入口
- 任何状态变化都必须先成为事件。
- 插件、HTTP、自动化、UI 走同一条投影路径，避免直接 UPDATE 漏投影。
:::

:::card 事务一致与可恢复
- `inbox.delivered` 同时删 inbox 行和写消息行，崩溃不会停在中间态。
- 执行器重启后凭 `session_v2.doorbell` 与 claim 恢复（旧 `wake_on_restart` 由 `transferWakeOnRestart` 迁移后清零，见 [v2.6.5](open:versions-06-v2-6-5)）。
:::

:::card 可回放与清晰级联
- 投影表是读优化的物化视图；开启 `events.persist` 时 `event` 表保留完整载荷供回放。
- 外键级联加上显式资源释放，让删除与 fork 行为可预测。
:::

:::detail 设计动机
- **单一写入口**：任何状态变化都必须先成为事件；插件、HTTP、自动化、UI 走同一条投影路径，不会出现"某处直接 UPDATE 漏投影"。
- **事务一致**：`session.inbox.delivered` 同时删 inbox 行和写消息行，崩溃不会停在中间态；执行器重启后凭 `session_v2.doorbell`/claim 恢复（v2.6.5 起 `session_inbox.wake_on_restart` 弃用，启动迁移把旧标记转成 doorbell）。`SessionDoorbell`（`session/doorbell.ts`）的 `ring/peek/take/claimAndTake/silence/abandon/listRinging` 与执行器 `wake`/`poke` 语义见 [v2.6.4 → v2.6.5](open:versions-06-v2-6-5)。
- **可回放与审计**：事件是唯一写入口，`session_message` 等投影表是为读取优化的物化视图；`fork` 复制的是 `session_message`，`stats` 读取消息表与 `event` 表（compaction 用量），`EventLogger` 监听实时总线事件。开启 `events.persist` 时 `event` 表还会保留完整持久事件载荷，供历史日志读取与回放。
- **级联清晰**：外键 + 显式资源释放（blob、REPL）让删除和 fork 的行为可预测。
:::

## 6. 源码索引

:::detail 源码位置
- 对应源码：`packages/core/src/bus.ts`、`packages/schema/src/session-event.ts`、`packages/core/src/session/projector.ts`、`session/sql.ts`、`session/store.ts`、`database/schema.gen.ts`、`session.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
