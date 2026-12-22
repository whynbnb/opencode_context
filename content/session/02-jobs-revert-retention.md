---
level: 进阶
minutes: 6
summary: 后台任务、回退快照、内容寻址 Blob 与数据保留策略。
tags: [Job, Revert, Blob, KV, 保留]
questions:
  - 工具调用后台化之后，结果怎么回到会话？
  - Undo/Redo 在持久层改了什么？
  - 大文件、媒体和 shell 输出存在哪里、留多久？
source: OpenCode v2.6.7 (adc7011828)
---
# 后台任务、回退与数据保留

:::detail 范围与源码依据
> 对应源码：`packages/core/src/job.ts`、`packages/core/src/job/*`、`session/revert.ts`、`session/projector.ts`（Revert 分支）、`snapshot.ts`、`blob-store.ts`、`session/blob.ts`、`kv.ts`、`tool-output.ts`、`shell.ts`、`file-retention.ts`

会话不只有消息行：长命令、子代理和 Code Mode 脚本会转入后台 `Job`；撤销依赖快照与 `revert` 列；媒体与工具大输出落在内容寻址的 Blob 存储里。本章按"它们怎么落库、怎么回收"来梳理；Job 的完整生命周期、通知与重启恢复见 [后台任务：Job 生命周期、通知与恢复](open:session-03-background-jobs)。
:::

## 1. Job：会话的后台工作

:::card 恢复与后台化
- `Job.Service` 管理所有可恢复的后台任务。
- `block` 让调用方阻塞等待；`background` 把运行中工作转入后台并释放当前 Step。
- 任务写入 `job` 表，服务重启后可恢复未结算状态。
:::

:::card 完成通知与结算
- 任务结束时通过 `notificationID` 对应的合成消息唤醒父会话；入队时带 `wake: true` 在同一提交事务内响铃 doorbell，`completeBackground(notificationID)` 不再转移 `wake_on_restart`。
- 父会话忙碌时可跨空闲轮次保持结算；已被 `wait` 取走结果的任务不重复通知。
- 进程内已完成任务只保留最近 25 个。
:::

:::card 子代理报告
- 先检查子代理是否仍有未完成的非持久后台工作。
- 真正的父会话合成报告由子代理完成投递流程写入；Job 只记录已报告标记与 outbox 行。
:::

:::detail Job 类型、恢复描述与完整规则
`Job.Service`（`packages/core/src/job.ts`）管理所有可恢复的后台任务：

```ts
type Info = {
  id: string
  type: string
  status: "running" | "completed" | "error" | "cancelled"
  title?: string
  started_at: number
  completed_at?: number
  output?: string
  error?: string
  progress?: JobProgress
  metadata?: Record<string, unknown>
  notificationID?: SessionMessage.ID   // 完成后用于唤醒父会话的通知消息
}
```

> `Recovery` 不在对外的 `Info` 上，而是保存在服务内部的 `Active` 记录里，通过 `runningBackground` / `pendingBackground` / `unacknowledgedBackground` 暴露给需要恢复的调用方。

- **恢复描述（Recovery）**：`shell`（命令）、`subagent`（父子会话 ID 与描述）、`codemode`（运行 ID）、`path` 等；任务写入 `job` 表以便服务重启后恢复，`pendingBackground` / `runningBackground` / `unacknowledgedBackground` 暴露未结算状态。
- **阻塞与后台化**：`block` 让调用方阻塞等待；`background` / `backgroundAll` 把正在运行的工作转入后台，释放当前 Step；`BlockingParent` 标记"会话级后台请求"，让嵌套等待各自保留超时。
- **完成通知**：任务结束时更新为 `completed/error/cancelled`，通过 `notificationID` 对应的合成消息唤醒父会话；v2.6.5 起合成通知入队带 `wake: true`，在发布事件事务内 `SessionDoorbell.ring`（`resume: false` 除外），`completeBackground(notificationID)` 只结算并删除通知行，不再接收 `wakeParent` 或写 `session_inbox.wake_on_restart`。父会话忙碌时，结算可以 `hold` 跨过空闲轮次；被等待（`wait`）取走结果的任务不再重复发通知（`collectors` / `delivered`）；revert 中的会话由 doorbell 静音保护。
- **保留上限**：进程内已完成的任务只保留最近 `COMPLETED_LIMIT = 25` 个，更老的从内存表驱逐（持久行与通知另按结算状态清理）。
- **子代理报表**：`SubagentReport.prepare` 通过 `SessionBackground.outstanding` 检查子代理是否还有未完成的非持久后台工作（普通 shell、孙代理等）；`Job.prepareSubagentReport` 把后台 Job 标记为已报告，`Job.recordSubagentReport` 只把结果写入 `job` 表的 outbox 行。真正的父会话合成报告（`<background-result kind="subagent">`，有未完成工作时 `state="running"` 并附等待列表）由 `SubagentCompletion.deliver` 通过 `sessions.synthetic` 写入（见 [执行生命周期](open:04-step-lifecycle)）。
:::

## 2. Revert：staged / clear / commit

:::card 三个持久化步骤
- stage（`/undo`）：恢复文件并记录回退标记，不改消息历史。
- clear（`/redo`）：按记录的 snapshot 与 files 把文件恢复回 stage 前。
- commit：发送新输入或 `/compact` 时真正删除回退点之后的记录。
:::

:::card 边界与快照
- commit 在投影事务内删除 `seq >= boundary` 的消息与 inbox 行，并回滚指令状态。
- `Snapshot` 依赖 Git 捕获内容寻址树，仅作用于本地环境。
- `files: false`（v2.6.3 起）跳过文件操作，只记录回退边界 `messageID`。
:::

:::card 忙碌限制
- 会话执行中调用 `revert.stage` 返回 `BusyError`。
- 调用方需先中断并等待空闲。
:::

:::detail Revert 操作表与要点
Undo 的持久层分三步，`session/revert.ts` 负责文件，projector 负责消息：

| 操作 | 入口 | 文件系统 | 数据库 / 事件 |
| --- | --- | --- | --- |
| **stage**（`/undo`） | `SessionRevert.stage` | 读取回退点之后每个 assistant 消息的 `snapshot.start`，把这些文件恢复到 `start` 树；对比前后得到 `files` diff | 发 `session.revert.staged` → projector 写 `session_v2.revert = { messageID, snapshot, files }`；`repl.forget(sessionID)` 丢弃 REPL 绑定 |
| **clear**（`/redo`） | `SessionRevert.clear` | 用记录下的 `snapshot` 与 `files` 把文件恢复回 stage 前 | 发 `session.revert.cleared` → `revert = null`；`repl.forget` |
| **commit**（发送新输入或 `/compact` 时） | `SessionRevert.commit` | 文件不再变动 | 发 `session.revert.committed` → 删除 `seq >= boundary` 的 `session_message`（含 compaction checkpoint）与 `enqueued_seq >= boundary` 的 `session_inbox` 行，清空 `revert`、清 `doorbell`（v2.6.5），并回滚指令状态（`InstructionState.rewind`；见 [指令系统](open:05-instructions)） |

要点：

- **stage 不改消息历史**：stage 只恢复文件并记下回退标记，消息与缓存前缀仍在；因此 Redo 可以在不重建上下文的情况下撤销 Undo。TUI 只是把回退点之后的消息在界面上隐藏，并把被撤销的用户输入放回输入框。
- **commit 才真正删历史**：删除发生在投影事务里，`seq >= boundary.seq` 的全部消息与 inbox 行一并删除；如果删掉了压缩 checkpoint，历史边界会自然退回到更早的 checkpoint 或原始转录。
- **`files: false` 只移动消息边界**（v2.6.3 起）：`revert.stage` 可传 `files: false`，此时跳过全部 Git 快照捕获、文件恢复与差异计算，staged 结果里的 `snapshot` 为 `undefined`、`files` 为空数组，只记录回退边界 `messageID`。
- **快照（`Snapshot`）**：`capture()` 把 Location 范围内的文件树捕获为内容寻址的树 ID（依赖 Git，`snapshots: false` 或非本地环境时为 no-op）；每个 assistant 消息记录 `snapshot.start` 与变更文件列表，stage 时据此选择要恢复的文件；`diff` / `files` 可比较两棵树。快照只作用于本地环境（`environment.local`）。
- **忙碌时不可 Undo**：会话执行中调用 `revert.stage` 返回 `BusyError`，调用方（CLI/TUI）会先中断并等待空闲。
:::

## 3. Blob：内容寻址的大对象

:::card 内容寻址与引用保护
- 按 SHA-256 命名存储于 `blobs/<sha256>`，同字节内容天然去重。
- 被消息或 inbox 引用时删除返回 `InUseError`。
- 会话删除时释放引用，周期 `reclaim` 回收无引用文件（约 5 秒）。
:::

:::card 媒体外部化
- 消息落库前把内联 base64 媒体抽成 blob 引用。
- 读取时把 `media:` 引用水合回内容。
- `session_asset` 订阅持久会话事件并按消息增量维护媒体索引。
:::

:::card 输出保留
- 工具输出超过 2000 行 / 50 KiB 时截断，完整文本落盘保留 7 天。
- shell 输出文件同样保留 7 天，内存保留最近退出 25 个进程。
:::

:::detail Blob 存储、外部化与输出落盘
`BlobStore`（`packages/core/src/blob-store.ts`）解决"大媒体与大输出不要在每个消息行里重复存"：

- **按 SHA-256 命名**：`Bytes.of(data)` 计算哈希；文件存到 `blobs/<sha256>`，同字节内容天然去重。数据库 `blob_v2` 表记录大小、MIME（以首字节嗅探为准，写入时声明的 MIME 仅作参考）、引用等元数据；`blob_ref_v2` 记录"哪条会话消息/待投递输入引用了它"。
- **引用保护**：被消息或 inbox 引用时删除会返回 `InUseError`；会话删除时 `SessionBlob.releaseSession` 释放引用，之后由周期性 `reclaim`（`RECLAIM_INTERVAL = 5s`）回收无引用文件。
- **会话侧的媒体外部化**：`session/blob.ts` 在消息落库前把内联 base64 媒体抽成 blob 引用（受 `media_blob` flag 等控制），并在读取时把 `media:` 引用水合回内容；`session_asset` 索引则由 `SessionAsset`（`session/asset.ts`）维护，它订阅持久会话事件并按消息增量更新（记录消息里的图片/视频/音频/文档位置）。
- **工具输出落盘**：`ToolOutput`（`tool-output.ts`）把超长输出截断到 2000 行 / 50 KiB，完整文本写入数据目录并保留 `RETENTION = Duration.days(7)`；截断消息带标记指向完整输出路径，模型默认只看到截断后的部分。
- **Shell 输出**：`Shell` 的输出捕获文件同样按 7 天保留（`shell.ts: RETENTION = Duration.days(7)`），内存中最近退出的进程保留 `EXITED_LIMIT = 25` 个，供尚未读取结果的调用取回。
:::

## 4. KV 与格式化存储

:::card KV 表
- SQLite 里的通用 JSON 键值表，提供 `get` / `set` / `remove` / `scan`。
- `scan` 按 key 排序分页，每页 1–1000，默认 100。
- 插件 `storage` 带命名空间前缀（插件 id 十六进制编码），避免相互覆盖。
:::

:::card 租约与 Inbox/Job 边界
- `kv/lease.ts` 为跨进程工作提供 Leader 租约。
- Inbox 存未投递输入；Job 存运行中或待结算工作。
- 两者的完成都通过写入消息回到会话。
:::

:::detail KV、租约与边界说明
- **KV**（`kv.ts`）：SQLite 里的通用 JSON 键值表 `kv(key, value, time_updated)`，提供 `get` / `set` / `remove` / `scan({ prefix, after, limit })`；`scan` 按 key 排序分页，限制每页 1–1000（默认 100）。插件拿到的 `storage` 是带命名空间的 KV：前缀为 `plugin:` + 对插件 id 逐字符十六进制编码 + `:`（如 `plugin:0078:`），避免插件之间互相覆盖。
- **序列/租约**：`kv/lease.ts` 为自动化等跨进程工作提供 Leader 租约，保证同一时刻只有一个执行者。
- **Inbox 与 Job 的边界**：Inbox 只存"尚未投递进会话历史"的输入；Job 存"正在或已经运行、需要被结算/唤醒"的工作。两者的完成都通过写入消息（合成通知或投递的输入）回到会话。
:::

## 5. 数据目录与保留

:::card 数据目录与数据库
- `Global` 解析 data / cache / config / state / log 等目录。
- 数据库文件为 `opencode.db`（通道可带后缀，`OPENCODE_DB` 可覆盖），权限收紧为 `0600`。
- SQLite 使用 WAL、`synchronous = NORMAL`、`busy_timeout = 5000`、`foreign_keys = ON` 等设置。
:::

:::card 日志与清理
- `EventLogger` 只对少量关键配置/目录变更事件写 info 日志。
- `FileRetention.cleanup` 按保留期清理超期文件，并发 8。
- shell 输出与工具输出各保留 7 天，Blob 回收由自身定时器完成。
:::

:::detail 位置、SQLite 设置、事件日志与清理
- **位置**：`Global` 解析 `data / cache / config / state / log` 等目录；SQLite 文件在 data 目录下，名称为 `opencode.db`（除 `latest` / `dev` / `beta` / `next` / `prod` 外的通道会带 `-<channel>` 后缀，可用 `OPENCODE_DB` 覆盖）。数据库文件打开时收紧为仅属主可读写（POSIX `0600`）。
- **SQLite 设置**：WAL 日志、`synchronous = NORMAL`、`busy_timeout = 5000`、`cache_size = -64000`、`foreign_keys = ON`（在非原生托管事务的平台才设置 PRAGMA，如 Durable Object 由平台强制外键）。迁移与旧版凭据导入在启动时由 `DatabaseMigration` 串行执行。
- **事件日志**：`EventLogger`（`event-logger.ts`）只对少量关键事件（`agent.updated`、`provider.updated`、`model.updated`、`command.updated`、`config.updated`）写 info 日志，避免把每步流式事件都刷进日志。
- **搜索派生表**：开启 `sqlite_fts` 后，同一个数据库还会包含 `session_search*` FTS5 表、文档表与触发器；它们随会话表更新，关闭 flag 后仍保留并继续维护，详见 [会话全文搜索](open:session-04-session-search)。
- **清理**：`FileRetention.cleanup` 按保留期扫描并删除超期文件（并发 8），shell 输出与工具输出各自声明 7 天；Blob 回收由自身定时器完成。
:::

## 6. 源码索引

:::detail 源码位置
- 对应源码：`packages/core/src/job.ts`、`packages/core/src/job/*`、`session/revert.ts`、`session/projector.ts`、`snapshot.ts`、`blob-store.ts`、`session/blob.ts`、`kv.ts`、`tool-output.ts`、`shell.ts`、`file-retention.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
