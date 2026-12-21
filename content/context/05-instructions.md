---
level: 进阶
minutes: 6
summary: 指令的值增量、缓存友好排序、压缩纪元与 revert 回滚。
tags: [Instructions, 增量, 纪元, 缓存]
questions:
  - 改了 AGENTS.md 模型什么时候能看到？
  - 为什么压缩后指令更新通知消失了？
  - 指令来源为什么那样排序？
  - Undo / Redo 对上下文和缓存有什么影响？
source: OpenCode v2.6.7 (adc7011828)
---
# 指令系统：值增量、哈希 Blob 与纪元

:::card 指令系统的核心
- 指令是对话历史、工具定义与基础提示词之外的全部环境性上下文。
- 每个指令源是有 key 的值，按内容哈希存储，每步只比较哈希。
- 初始值作为 system 基线每步重放；变化时追加一条更新说明消息。
:::

:::detail 范围与源码依据
> 对应源码：`packages/core/src/instructions/index.ts`、`instructions/builtins.ts`、`instructions/agent.ts`、`session/instruction-state.ts`、`session/instruction-entry.ts`、`session/context.ts`、`session/projector.ts`、`session/message-updater.ts`、`packages/core/src/instruction-discovery.ts`、`packages/core/src/config/plugin/instruction.ts`

"指令"是除对话历史、工具定义与 `system[0]` 基础提示词之外，模型需要持续看到的全部**环境性上下文**：系统日期、运行环境（目录、git、平台）、AGENTS.md / CLAUDE.md、MCP 使用说明、技能目录、引用源、机器说明、环境密钥说明、Code Mode 说明、当前 agent 的专属指令，以及会话级动态条目（`api/<key>`）。`system[0]` 的默认 harness 提示词、模型特化与加载机制见 [系统提示词](open:06-system-prompt)。

OpenCode 2.x 不把这些拼成一个大字符串每步重发，而是把它们建模为**一组有 key 的指令源（Sources）**，每个源的值是规范化 JSON，按内容哈希存储；每步只需对比哈希，发生变化时才把一段"更新说明"作为系统消息追加进历史——而初始值则在每步请求的 system 段重放为稳定基线。
:::

## 1. 数据模型

:::card 指令源 Source
- 每个源有 key 与读取、初始、变化、移除四类回调。
- 读取结果可能是正常值、暂不可用或已移除。
:::

:::card 哈希与状态行
- 值经 SHA-256 内容寻址，只存一份到 blob 表。
- `instruction_state` 记录纪元起点、已折叠序号以及初始/当前值哈希。
:::

:::detail 数据模型与内容寻址
```ts
interface Source {
  key: Key                       // 如 "core/date"、"core/cwd-instructions"、"core/instructions"、"api/todo"
  read: Effect<Json | Unavailable | Removed>
  initial(value: Json): string | undefined
  changed(previous: Json, current: Json): string | undefined
  removed(previous: Json): string | undefined
}
```

- **`Unavailable`**：读取暂时失败（例如远程环境离线）。已有基线时保留旧值；**初始同步**时若存在不可用源，会阻塞 `InitializationBlocked`，使已投递输入保持 pending，避免在缺少关键指令的情况下开跑。
- **`Removed`**：源存在但值已消失（文件被删、agent 指令被移除等）。若此前有值，则产生 `delta[key] = "removed"` 并渲染移除说明。

`Instructions.make(definition)` 把类型化定义包装为单元素 `Instructions.List`：值先经 `codec` 编码成 canonical JSON 再参与哈希与存储。解码失败的**历史**值：`removed` 直接返回 `undefined`；`changed` 在旧值解码失败而新值可解码时退化为 `initial(current)`，只有新值也解码失败时才返回 `undefined`。

### 1.1 内容寻址与 Delta

```ts
hash(value) = SHA-256(canonicalJson(value))         // canonical-json：键排序、无多余空白

Admission = { delta: { [key]: hash | "removed" }, blobs: { [hash]: value } }

diff(observed, previous?):
  if previous == undefined && 存在 Unavailable 源:
      fail InitializationBlocked(keys)              // 只在建立初始基线时阻塞
  for entry in observed:
      entry 为 Unavailable → 跳过（保留旧值）
      entry 为 Removed    → 若 previous 有该 key，delta[key] = "removed"
      否则 next = hash(value)
            若 previous?.[key] === next → 跳过
            delta[key] = next; blobs[next] = value
```

所有被引用到的值只存一份到 `instruction_blob(hash, value)`（`insertBlobs` 在事件提交时 `onConflictDoNothing` 写入）。

### 1.2 `instruction_state` 行

| 列 | 含义 |
| --- | --- |
| `epoch_start` | 当前纪元的起始消息序号；早于它的 `instructions` 更新通知在历史读取时被过滤（已并入基线） |
| `through_seq` | 已折叠进 `current_values` 的最新 `instructions.updated` 事件序号 |
| `initial_values` | 本纪元基线：`{ key → hash }`，请求 system 第二段由它渲染 |
| `current_values` | 最新已知值：`{ key → hash }`，用于下一步 diff |
:::

## 2. 一次同步的完整流程

:::card 观察与提交
- 每个物理尝试前并发读取所有源，并与已存当前值做 diff。
- delta 为空则跳过提交；初始同步不生成更新文本。
:::

:::card 初始同步与后续变更
- 初始同步只建立基线，不产生任何历史消息。
- 之后的变化渲染更新文案并投影成一条 system 消息追加进历史。
:::

:::card 不可用源与未知 key
- 不可用源被跳过，当前值保持旧哈希。
- 不在当前源列表中的 delta key 不会被渲染。
:::

:::detail 同步流程、投影与更新文案
```text
每个物理尝试前（prepareContext）:
  InstructionState.prepare(db, bus, instructions, sessionID)
    ├─ observe:
    │     observed = Instructions.read(instructions)          // 所有源并发读取一次
    │     stored   = SELECT * FROM instruction_state WHERE session_id = ?
    │     diff     = observeAgainst(observed, stored?.current_values)
    │     return { sessionID, initial: !stored, previous, current, delta, blobs }
    │
    └─ commit:
          if !initial && delta 为空: return
          text = initial ? "" : renderUpdateText(db, instructions, observation)
          bus.publish(SessionEvent.InstructionsUpdated,
                      { sessionID, delta, text? },
                      { metadata: initial ? { instructions: { initial: true } } : undefined,
                        commit: () => insertBlobs(db, blobs) })
```

事件发布后，`projector.ts` 处理 `SessionEvent.InstructionsUpdated`：

```ts
run(db, event)                                      // 投影端生成系统消息（见下）
InstructionState.apply(db, sessionID, event.durable.seq, event.data.delta)
  current = applyHashDelta(stored?.current_values ?? {}, delta)
  if 无 stored: initialize(db, sessionID, seq, current)     // epoch_start = seq, through_seq = seq
  else: UPDATE instruction_state SET through_seq = seq, current_values = current
```

`message-updater.ts` 对同一事件：

```ts
case "session.instructions.updated":
  if event.data.text === undefined: return           // 初始同步没有 text，不产生消息
  appendMessage(System({
    id, type: "system", text: event.data.text,
    description: `Instructions updated: ${Object.keys(delta).join(", ")}`,
    metadata: { ...event.metadata, notice: "instructions",
                instructionSources: keys, instructionDelta: delta },
    time: created
  }))
```

于是：

- **初始同步**（会话第一次运行）：`initial = true`，`delta` 是全部源的哈希，`text = ""`，事件 metadata 带 `instructions: { initial: true }`，不产生任何历史消息；请求的 system 基线从此时起可以渲染。
- **之后的每次变化**：只对变化的 key 渲染 `changed` / `removed` 文案，冻结为 `text` 写入事件并投影成一条 `system` 消息（按时间顺序进入历史）。模型因此收到"某某上下文变了，以下是新值"的叙述，而之前旧值在 system 基线与历史中并存但已被明确声明被取代。
- **不可用源**：`diff` 跳过它，`current_values` 保持原哈希；不会产生更新。
- **未知 key 的源**：`renderInitial` / `renderUpdate` 按 `instructions` 列表顺序输出；delta 里但不在当前源列表的 key 不渲染。

### 2.1 更新文案如何生成

`renderUpdateText` 先把被替换 key 的**旧值**从 `instruction_blob` 取回，再把 delta 里的新哈希解析为新值，然后调用：

```ts
Instructions.renderUpdate(instructions, previous, deltaOptionMap):
  for source in instructions (按固定顺序):
      if source.key 不在 delta: continue
      current = delta[source.key]
      if current 是 None（removed）:
          if key 不在 previous: skip
          text = source.removed(previous[key])
      else:
          text = key 在 previous ? source.changed(previous[key], current)
                                 : source.initial(current)
      if text != undefined: parts.push(text)
  return parts.join("\n\n")
```

`requireText` 保证任何渲染结果非空，否则抛错（防止产生"空的系统更新"）。
:::

## 3. 指令源清单与顺序

:::card 排序原则
- 越稳定、跨会话越共享的源越靠前，以复用缓存前缀。
- 日期与环境尽量靠后；当前 agent 的指令放在最后。
:::

:::card core/agent 源
- 值由 active、inactive 与 changed 三段文本组成。
- 同一个 key 覆盖所有 agent，切换 agent 只产生一条更新。
:::

:::card 日期、环境与 cwd 指令
- 日期、环境与临时目录各自有初始和变化文案。
- cwd 指令变化时重渲染全文，移除时声明不再适用。
:::

:::card 会话级动态条目
- `api/<key>` 供插件与自动化写入会话级上下文。
- 支持 put 与 remove，超限报错，移除保留墓碑以生成通知。
:::

:::card 深挖：文件热更新与缓存契约
- `ConfigInstructionPlugin` 监听 AGENTS/CLAUDE 与配置来源，100ms 防抖后更新发现状态。
- 保存后的下一次物理尝试按哈希生成 diff/全文通知；日期跨日同理。
- 完整链路见 [提示词注入与缓存保持](open:14-prompt-injection-cache)。
:::

:::detail 指令源顺序与各源细节
`SessionContext.select` 中的 `Instructions.combine([...])` 顺序即基线渲染顺序（`combine` 会拒绝重复 key）：

```text
 1. core/codemode              Code Mode 目录（取决于工具快照中的 codeModeCatalog）
 2. core/codemode-agents       当 codeModeAgents 开启/可用时的 agent()/llm() 说明
 3. core/mcp-guidance          MCP 工具使用说明（由 mcp 服务按已快照工具生成）
 4. core/reference-guidance    Reference 源说明
 5. core/skill-guidance        可用技能目录与指引（受权限策略过滤）
 6. core/machines/v2           配对机器说明
 7. core/instructions          项目/用户级指令发现（InstructionDiscovery）
 8. core/date                  今天日期
 9. core/environment           <env> 块：工作目录/workspace/git/平台（或机器 cwd）
10. core/temp-dir              临时目录提示（远程机器 cwd 时移除）
11. core/cwd-instructions      会话 cwd 自身的 AGENTS.md / CLAUDE.md（本地默认发现已覆盖时不启用）
12. core/secrets               环境密钥使用说明（env_secrets flag）
13. api/<key>                  会话级动态条目 InstructionEntry（按 key 字典序）
14. core/agent                 当前 agent 的专属 instructions（最后，见下）
```

源码注释明确了排序意图：

> "Ordered from most to least shared across sessions so the baseline stays a reusable prompt-cache prefix: user-level catalog and guidance, then project instructions, then the date and environment, which vary by day and directory."
>
> "Last: it changes whenever the user switches agents, so the sources above stay cached."

也就是说：**越稳定、跨会话越共享的源越靠前**；`core/agent` 放最后，切换 agent 时只改变基线尾部，前面的字节保持缓存命中。日期与环境随天/目录变化，也尽量靠后。

### 3.1 `core/agent` 源的特殊设计

`AgentInstructions.make(agent)` 的值不是裸文本，而是：

```ts
{ id, active, inactive, changed }
```

- `initial` → `active`
- `changed(prev, cur)`：若 agent id 变了 → `${prev.inactive}\n\n${cur.active}`（先声明旧的 agent 指令不再适用，再给新的）；id 相同但文本变化 → `cur.changed`
- `removed`：如果移除时仍是同一 agent（如配置去掉插件导致指令消失），返回 `undefined`（模型没离开这个 agent，不必告诉它"不再是你"）；否则返回 `prev.inactive`

因为同一个 key 覆盖所有 agent，在两个有指令的 agent 之间切换只会产生**一条**更新。

### 3.2 `core/date` / `core/environment` / `core/temp-dir` 的变化文案

- 日期：读取 `DateTime.nowAsDate` 后调用 `date.toDateString()`（服务器本地时区、形如 `Mon Dec 21 2026`）；`initial: "Today's date: <date>"`；`changed: "Today's date is now: <date>"`。
- 环境：`initial: "Here is some useful information about the environment you are running in:\n<env>…</env>"`；`changed: "The environment you are running in is now:\n<env>…</env>"`。`<env>` 内容取决于会话 cwd：本地默认目录取本机 workspace/git/platform；`machine:/path` 时只声明 machine 与 cwd；本机其它路径只声明 cwd 与平台。临时目录提示已拆到 `core/temp-dir`（v2.6.3 起），不再出现在 `<env>` 内。
- 临时目录：本地为 `Prefer <tmp> over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`，`changed` 同样渲染当前路径；cwd 在配对机器（`cwd.machine`）时为 `Instructions.removed`，移除文案 `The server temporary directory <path> no longer applies while running on another machine.`，切回本地后重新出现。
- `core/cwd-instructions` 变化：重新渲染全文；移除时 `"The previous working directory instructions no longer apply."`。本地默认目录由 `core/instructions` 覆盖时该源返回 `Removed`，不会重复注入；未覆盖的本机目录/配对机器只读该 cwd 自身，非本地 Location 工作区才沿同一环境向上走到项目目录。读取临时失败（`discovered.unavailable`）时，已有存储值就返回 `Unavailable` 保留旧值，否则仍返回成功读到的祖先文件，一个都没读到才返回 `Removed`（环境 `availability !== Ready` 时同理：有旧值 `Unavailable`，无旧值 `Removed`），避免离线阻塞首步。
- 读取工具（`read`）还会在读取成功后**发现目标路径祖先上的 AGENTS.md/CLAUDE.md**，作为可持久化的 synthetic 指令注入（见 `tool/plugin/read.ts` 中的 `sessionInstructions.discover`），这类消息带 `metadata.instruction.paths`，在上下文用量分析中归入 `agents_local` / `agents_global`。

### 3.3 会话级动态条目 `InstructionEntry`

`api/<key>` 来自 `InstructionEntry` 服务（`session/instruction-entry.ts`），面向插件/自动化写入会话级上下文：

- `put({ sessionID, key, value })`：`JSON` 值；超过 `MaxValueBytes` 报 `ValueTooLargeError`；只有值变化或之前被移除时才更新并刷新 `time_updated`。
- `remove({ sessionID, key })`：标记 `removed = true, value = null`（保留墓碑以便生成"不再适用"更新）。
- 渲染格式：

```text
<context key="todo">
{... pretty JSON 或原字符串 ...}
</context>
```

变化时：

```text
The context under "<key>" changed and supersedes the previous value:
<context key="…">…</context>
```

移除时：`The context under "<key>" no longer applies. Disregard it.`
:::

## 4. 纪元（Epoch）：压缩与指令的衔接

:::card 压缩推进纪元
- 压缩完成后纪元起点推进到压缩事件，当前值直接成为新基线。
- 历史读取会过滤纪元前的指令更新通知，避免重复发送。
:::

:::card 回滚与重建基线
- revert 提交后按边界重放指令增量，或清空状态重建基线。
- 保留纪元起点与初始基线时，缓存仍可复用。
:::

:::card Undo / Redo 三阶段
- stage 只隐藏消息并恢复文件；clear 撤销标记，历史与缓存都不变。
- commit 才真正删除消息与压缩 checkpoint，上下文可能重新变大。
:::

:::card 预览 preview
- 读取当前源并与已存值做 diff，但不提交。
- 返回的更新文本用于预览展示，手动压缩沿用当前纪元基线。
:::

:::detail 纪元推进、回滚、Undo/Redo 与预览
指令更新是**按时间顺序**追加在历史里的。一旦发生压缩，旧历史被摘要替换，如果继续把旧的更新通知放在历史里，既浪费 token 又会重复叙述。于是压缩与指令通过"纪元"衔接：

```text
session.compaction.ended 投影（projector.ts）:
  InstructionState.advanceEpoch(db, sessionID, event.durable.seq)
    UPDATE instruction_state
    SET epoch_start  = event.seq,
        through_seq  = event.seq,
        initial_values = current_values      -- 当前值直接变成新基线，不重新读源、不产生 instructions 事件
```

效果：

1. 压缩之后的下一次请求，system 第二段直接从 `initial_values` 渲染出**当前的完整指令**；
2. `history.ts` 的 `messageEntries` 过滤掉 `notice === "instructions"` 且 `seq < epoch_start` 的 `system` 消息；压缩前被折叠的旧更新不会再发送；
3. 若历史中还存在原生 checkpoint（`native.messages`），它之前的所有 `system` 消息也会被过滤（原生窗口已替代那段历史）；
4. fork 的子会话优先复用父会话在拷贝边界的指令状态（`InstructionState.at(parentID, copiedSeq)`，让提示词与父会话一致并复用其 prompt cache）；取不到时才以父会话最新值播种（序号取 `max(事件 seq, copiedSeq + 1)`）。新纪元的 `epoch_start` 会把父会话拷贝过来的较早更新通知过滤掉。

### 4.1 回滚（Revert）与指令

`InstructionState.rewind(db, sessionID, boundary)` 在用户**提交 revert** 删除从 `boundary` 起的消息后调用：

```ts
rewind(db, sessionID, boundary):
  state = find(sessionID)
  if !state || state.through_seq < boundary: return
  kept = at(db, sessionID, boundary - 1)       // 重建到 boundary-1 为止的状态
  if !kept:
      删除 instruction_state 行                       // 下次边界重新建立全新基线
  else:
      UPDATE SET through_seq = kept.throughSeq,
                 current_values = kept.current     // 保留 epoch_start 与 initial_values → 基线不变，缓存不失效
```

`at(db, sessionID, seq)` 从 `epoch_start` 的基线出发，顺序应用 `epoch_start..seq` 之间所有 `instructions` 通知携带的 `metadata.instructionDelta`，重建那一刻的值。若某条通知缺少可解码的 delta，则返回 `undefined` 触发删除重来。

如果 revert 清除了 epoch 起点（`seq < epoch_start`），`at` 返回 `undefined`，状态被清空，下一步会以"初始同步"的方式重新建立基线（`initial_values` 取当时值），并继续保留之前 surviving updates 的正确性（注释说明：新基线覆盖所有幸存更新）。

Undo / Redo 在这个机制上分三个阶段（`session/revert.ts`、`projector.ts`，TUI 的 `/undo`、`/redo` 动作）：

- **stage（/undo）**：要求会话空闲（TUI 会先中断并等待）；把助手改过的文件恢复到各步开始前的快照，并在会话上记录 `revert.messageID`。此时**消息行尚未删除**，TUI 只是隐藏回退点及之后的消息，并把那条提示词放回输入框。
- **clear（/redo）**：仅在 staged 期间可用；恢复文件、清空 `revert` 标记、收回输入框里被还原的文本。因为消息从未被删，**历史与缓存前缀都不受影响**。
- **commit（发送新输入或 `/compact` 等新工作时自动触发）**：删除回退消息（含该条用户消息）及之后的全部消息行——包括其间的助手/工具消息和 **compaction checkpoint**，删除对应 inbox 行，释放仅被引用的 blob 与 Code Mode REPL 绑定，然后调用 `InstructionState.rewind`（见上）。删掉了压缩 checkpoint 时，历史退回到更早的 checkpoint 或原始 transcript，**上下文可能重新变大**；删掉 epoch 起点时指令状态清空并在下一步重建基线（**前缀缓存改变**）；若基线幸存则只是前缀变短，缓存仍可复用。提交后不能再 Redo。

### 4.2 预览 `InstructionState.preview`

手动压缩与上下文预览使用 `preview`：它读取当前源并与已存 `current_values` 做 diff，但**不提交**；返回的 `update` 文本是"如果现在提交会渲染出的更新"，用于预览展示。`SessionHistory.preview` 返回的 `initial` 用于手动压缩请求的指令基线：已有状态时取当前纪元的 `initial_values`（与正常请求一致），尚无状态（从未运行过指令同步的会话）时取刚观察到的当前值。未提交的 pending 更新只体现在 `instructionUpdate` 预览里；尚无 `instruction_state` 行时，`preview` 直接用刚观察到的值渲染 `initial` 且 `update` 为空。手动压缩完成时纪元推进会把 `current_values` 复制为新的 `initial_values`。
:::

## 5. 伪代码：一条指令从文件到模型

:::card 从文件到模型的路径
- 文件修改后在下一次尝试前被读取，并与当前值对比。
- 哈希变化时发布指令更新事件，投影为新值与一条系统消息。
- 压缩完成后纪元推进，新基线取代旧的更新通知。
:::

:::detail 完整流程伪代码
```text
AGENTS.md 修改
   │
   ▼ (下一物理尝试前的 prepareContext)
Instructions.read  → observed["core/instructions"] = { path, content }
diff(observed, current_values)
   │  hash 变化
   ▼
bus.publish(session.instructions.updated, { delta: { "core/instructions": newHash }, text })
   │
   ├─ projector: InstructionState.apply(seq, delta)         current_values ← newHash
   └─ message-updater: append System message(text, metadata.notice="instructions",
                                             instructionSources=["core/instructions"],
                                             instructionDelta={...})
   │
   ▼ (本步请求装配)
baseTranscript:
   system[0] = harness prompt
   system[1] = renderInitial(initial_values)   ← 仍是旧基线（直到纪元因压缩推进）
   messages  = [..., System("Instructions updated: core/instructions\n<新内容>")]
   │
   ▼ (将来某次压缩完成)
Compaction.Ended → advanceEpoch(seq)
   epoch_start = seq; initial_values = current_values
   │
   ▼ (之后的历史读取)
messageEntries 过滤 seq < epoch_start 的 instructions 通知；system[1] 渲染新基线
```
:::

## 6. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| Source / make / combine / diff / render | `packages/core/src/instructions/index.ts` |
| 内置日期与环境源 | `packages/core/src/instructions/builtins.ts` |
| agent 指令源 | `packages/core/src/instructions/agent.ts` |
| 观察 / 提交 / 应用 / 纪元 / 回滚 / 预览 | `packages/core/src/session/instruction-state.ts` |
| 动态条目 | `packages/core/src/session/instruction-entry.ts` |
| 指令文件发现、监听与刷新 | `packages/core/src/config/plugin/instruction.ts`、`packages/core/src/instruction-discovery.ts` |
| 列表型源差分 | `packages/core/src/instructions/index.ts` `listUpdate` |
| cwd 指令源 | `packages/core/src/session/cwd-instructions.ts` |
| 指令排序 | `packages/core/src/session/context.ts` L251–272 |
| 初始基线渲染 | `packages/core/src/session/history.ts` `entriesForRunner`、`instruction-state.ts` `initial` |
| 过滤更新通知 | `packages/core/src/session/history.ts` L279–292 |
| 事件投影 | `packages/core/src/session/projector.ts` `InstructionsUpdated` / `Compaction.Ended` 分支 |
| 更新消息投影 | `packages/core/src/session/message-updater.ts` L151–170 |
| 契约 | `specs/v2/session.md`「Instructions Are Value Deltas」 |
:::
