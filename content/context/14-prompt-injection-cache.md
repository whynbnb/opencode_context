---
level: 深入
minutes: 12
summary: 从 AGENTS.md 的发现、监听与热更新，到日期、环境等指令源的注入，再到 system 基线、Provider 断点与缓存契约，串起提示词注入的完整链路。
tags: [提示词, AGENTS.md, 注入, 缓存, 监听]
questions:
  - 修改 AGENTS.md 后，模型在什么时机、以什么形式看到变化？
  - 日期、环境与其它指令源按什么顺序注入，为什么不会每次重写前缀？
  - 除了指令基线和 system[0]，还有哪些内容会被注入到 system 或历史里？
  - Provider 层的缓存断点、TTL 与亲和键如何配合保持命中？
  - 哪些操作会刻意让前缀重建，缓存测试守护了哪些不变量？
source: OpenCode v2.6.7 (adc7011828)
---
# 提示词注入与缓存保持：AGENTS.md 热更新、日期注入与缓存契约

:::card 四条主线
- 提示词不是一个整串，而是 `system` 数组、工具定义与历史消息共同组成的请求。
- 环境性内容（AGENTS.md、日期、环境等）走指令源：初始值进基线，变化只追加更新消息。
- AGENTS.md 的本地发现由文件监听驱动，经防抖与内存快照更新，在下一个物理尝试前做哈希 diff。
- 缓存靠前缀顺序、冻结基线、Provider 断点预算、TTL/亲和键以及显式的缓存契约共同维持。
:::

:::detail 本章范围与源码依据
> 对应源码：`packages/core/src/config/plugin/instruction.ts`、`instruction-discovery.ts`、`session/instructions.ts`、`session/cwd-instructions.ts`、`instructions/index.ts`、`instructions/builtins.ts`、`instructions/agent.ts`、`session/instruction-state.ts`、`session/instruction-entry.ts`、`session/context.ts`、`session/history.ts`、`session/model-request.ts`、`session/message-updater.ts`、`session/projector.ts`、`session/usage.ts`、`session/compaction.ts`、`packages/ai/src/cache-policy.ts`、`packages/ai/src/schema/options.ts`、`packages/ai/src/protocols/*`、`plugin/warming.ts`、`test/instructions/cache/README.md`

前几章分别讲了 [请求解剖](open:02-request-assembly) 的两阶段装配、[指令系统](open:05-instructions) 的值增量与纪元、[系统提示词](open:06-system-prompt) 的 `system[0]` 加载，以及 [缓存与 Provider 适配](open:11-caching-providers) 的压缩与窗口策略。本章把这些环节接成一条线，重点回答两件事：**文件和环境变化如何进入提示词**，以及**这些变化为什么不破坏已经写入的缓存前缀**。
:::

## 1. 提示词注入的全链路

:::card 三层注入面
- 第一层是每步按当前 agent、模型与工具快照重建的 `system[0]`（必要时还有身份与 worktree 段）。
- 第二层是 `system[2]` 的指令基线：日期、环境、AGENTS.md、技能/MCP 等初始值。
- 第三层是历史里的追加内容：指令更新通知、read 工具发现的 synthetic 消息、技能正文与后台结果。
:::

:::card 每步重读与提交
- 每个物理尝试前都执行 `prepareContext`：重新 `select` 指令源，并发读取并做哈希 diff。
- 只有初始同步或哈希变化才提交 `session.instructions.updated`；无变化不产生事件或通知。
- 变化文本在提交时冻结进事件，再投影成历史里的 `system` 消息；基线本身不改写。
:::

:::card 最终 system 数组
- `baseTranscript` 先产出基础提示词与指令基线两段，再经钩子依次变成基础提示词、模型身份、指令基线与可选的 worktree 提示。
- 身份段由 `IdentityPlugin` 插在 index 1；指令基线通常位于 `system[2]`。
- 默认缓存策略会标 `system[0]` 与最后一个 system part；初始系统有三段时中间的 `system[1]` 不在自动断点上。
:::

:::detail 从状态源到 Provider 请求
### 1.1 一次 prepareContext 的顺序

```text
每个物理尝试前（runner/llm.ts）:
  plugins.awaitActivation                              // 插件可能热重载
  selected = SessionContext.select(sessionID)
     ├─ session / agent / policy / tool snapshot
     └─ 并发 load 9 组指令来源 → Instructions.combine(固定顺序)
  InstructionState.prepare(db, bus, selected.instructions, sessionID)
     ├─ Instructions.read(sources)                     // 所有源并发读取
     ├─ diff(observed, instruction_state.current_values)
     ├─ initial 或 delta 非空才提交
     └─ renderUpdateText → bus.publish(session.instructions.updated)
  loaded = SessionContext.load(selected)
     ├─ entriesForRunner：消息条目 + InstructionState.initial
     └─ baseTranscript：
          system = [agent.system ?? SessionSystemPrompt.make(toolNames),
                    Instructions.join(initial)]
  primary(input) → 钩子（Optimize / Identity / OpenCodeTools 等）
     → ai.request（affinity、cache、system、messages、tools）
     → route/client.ts prepareRequest → applyCachePolicy → 协议体
```

### 1.2 system 数组的写入者

| 顺序 | 写入者 | 动作 | 触发点 |
| --- | --- | --- | --- |
| 1 | `baseTranscript` | `system[0] = agent.system ?? SessionSystemPrompt.make(toolNames)`；`system[1] = Instructions.join(initial)`；过滤空 part | `runner/llm.ts` 主请求、压缩与生成 |
| 2 | `OptimizePlugin` 等模型规则 | 按模型改写 `system[0]`；agent 自带 `system` 时跳过 | `session.context` / `compaction` / `generate` 钩子 |
| 3 | `IdentityPlugin` | 在 index 1 插入 `# Your Model`，原指令基线后移到 `system[2]` | 同三个钩子，位于 Optimize 之后 |
| 4 | `OpenCodeTools.Plugin` | 本地且工具含 `execute` 或 `opencode_session_move` 时，向末尾 push worktree 提示 | `session.context` / `compaction` / `generate` |
| 5 | `SessionModelRequest.prepare` | `full_codemode` 且存在 `execute` 时替换 `system[0]` 的并行工具调用行；组装 `ai.request` | 请求准备管线 |
| 6 | `route/client.ts` | `prepareRequest` 调用 `applyCachePolicy`，给工具、system 与消息打 `CacheHint`，再由协议降级成 Provider 断点 | 每次实际编译请求 |

### 1.3 注入通道对比

| 内容 | 进入位置 | 变化或重算方式 |
| --- | --- | --- |
| 基础 harness 提示词、工具引导、模型特化、`# Your Model`、worktree 提示 | `system[0]`、`system[1]`、`system[3+]` | 每步按 agent / 模型 / 工具快照重建；工具集合变化是被允许的前缀重建 |
| 指令基线（日期、`<env>`、AGENTS.md、技能/MCP 目录、`api/<key>`、`core/agent` 等） | 初始值放 `system[2]` | 由 `instruction_state.initial_values` 冻结渲染，直到压缩推进纪元 |
| 指令源变化通知 | 历史中按时间追加的 `system` 消息（`notice: "instructions"`） | 只在哈希变化时追加；压缩后过滤旧纪元通知 |
| 读取文件触发的祖先 AGENTS.md/CLAUDE.md | 历史中的 `synthetic` 消息（对应 LLM 的 user 角色） | 读取成功后发现并去重注入；压缩或回退后可重新注入 |
| 技能正文、后台任务/子代理结果 | 历史中的 `skill` / `synthetic` / user 角色 `<background-result>` XML | 作为普通历史条目进入，不修改 `system[0]` 或指令基线 |
| 用户输入、助手输出、工具结果 | 历史消息 | 追加在尾部，属于正常对话增长 |
:::

## 2. AGENTS.md / CLAUDE.md：发现顺序与优先级

:::card 三个入口
- 全局：`<global config>/AGENTS.md`；不存在时回退到 `~/.claude/CLAUDE.md`（受 `claude` 开关控制）。
- 项目：从 `location.directory` 向上走到 home（若在其下）或项目根目录，逐目录找 `AGENTS.md`，没有才看 `CLAUDE.md`。
- 配置：`instructions` 数组里的文件路径、glob、`~/…` 与 HTTP(S) URL，在所有配置文档间去重。
:::

:::card 顺序与边界
- 渲染顺序固定为：全局文件 → 最近的 cwd → 逐级父目录 → 配置来源（按配置顺序，每个来源内部按路径排序）。
- 同一目录 `AGENTS.md` 优先于 `CLAUDE.md`；不同目录各取一个。
- 本地发现只覆盖本地环境；非本地 Location 或配对机器上的 cwd 交给 `core/cwd-instructions` 按需读取。
:::

:::card 体积与失败处理
- 指令文件上限 512 KiB，超限直接跳过；空文件仍作为可用内容保留为 `Instructions from: <路径>`。
- 文件读取异常会让发现结果标记为 `Unavailable`：已有基线保留旧值，初始同步则阻塞；URL 失败最多保留上次成功副本。
- URL 只在配置加载或 `config.updated` 时抓取（5 秒超时、并发 4）；普通文件重扫复用已抓取内容，不重复请求。
:::

:::card cwd 与 read 工具的补充发现
- `core/cwd-instructions` 用于本地默认发现未覆盖的 cwd：每次尝试懒读取，变化时重渲染全文。
- `read` 工具读取成功后，会沿目标路径向上发现尚未注入的 AGENTS.md/CLAUDE.md，作为 durable synthetic 消息写入历史。
- 发现失败不影响读取本身；并发 same-step 用内存 claim 去重，压缩/回退后 claim 会释放。
:::

:::detail 发现规则与源码细节
### 2.1 全局与项目候选

`ConfigInstructionPlugin` 启动时确定发现范围（`project` / `global` / `claude` 默认开启）：

```text
home   = resolve(Global.home)
start  = resolve(location.directory)
root   = resolve(location.project.directory)
stop   = home 存在且 start 位于 home 下 ? home : root
globals = [resolve(global.config / "AGENTS.md"),
           ...(claude 开启 ? [resolve(home / ".claude" / "CLAUDE.md")] : [])]
names   = claude 开启 ? ["AGENTS.md", "CLAUDE.md"] : ["AGENTS.md"]

候选文件 = [
  ...(global 开启 ? globals : []),
  ...(project 开启且 start 在 root 下
      ? ancestors(start, stop).flatMap(dir => names.map(name => dir / name))
      : []),
]
```

- `project` 仅在本地环境、`discovery.project` 开启且 `location.directory` 位于项目目录内时启用；远端 Location 跳过急切的项目遍历与宿主监听。
- 全局扫描并发读取两个候选路径，取第一个非 `undefined` 的结果：全局 `AGENTS.md` 存在就优先，否则才用 `~/.claude/CLAUDE.md`。
- 项目扫描从 `start` 向父目录走（含 `stop`），每个目录用 `readFirst` 按 `names` 顺序找第一个文件。因此同目录 `AGENTS.md` 压过 `CLAUDE.md`，cwd 的文件排在项目根之前。
- 所有候选路径都会订阅文件监听（即使当前不存在）：新建或删除 `AGENTS.md` / `CLAUDE.md` 也能触发刷新。
- 渲染顺序来自 `loaded.current.files`：`[...global, ...project(近→远), ...configured(排序后)]`；每个文件渲染为 `Instructions from: <path>\n<content>`，文件之间用空行连接。
- 空文件不会被当成缺失：它仍是一个 `File`，只是 `content` 为空；只有全部候选都不存在或全部被移除时整个 `core/instructions` 源才变成 `Removed`。

### 2.2 配置里的 `instructions`

`reconfigure()` 汇总所有配置文档的 `info.instructions`（去重）并在配置变化时重新抓取 URL；`refresh()` 时再对文件类来源求值：

```text
对每个 source：
  "~/..."        → 展开到 Global.home
  绝对路径        → 若父目录字面存在则 scan(basename, cwd=父目录)
                    否则把整串当 glob（分隔符统一为 /）
  相对路径        → 项目发现开启时 globUp(source, start, root)
                    项目关闭但 global 开启时从 global.config scan
  以 http(s)://   → 使用 configured.remote 中缓存的响应；仅在 reconfigure 抓取

结果 toSorted()，按 resolve 后的路径去重 → 每个本地文件单独订阅 watcher
```

- glob 的匹配集合在每次 `refresh()` 时重算；当前匹配到的文件会进入 watcher FiberMap，不再匹配的会退订。
- URL 抓取失败会记录警告并保留上次成功的 `configured.remote` 条目；缺失的文件直接跳过，不会把整个指令源标成不可用。
- 不可读/非普通文件或超过 512 KiB 的文件被跳过；权限类失败与缺失类失败在 `readFile` 中有不同处理（前者可能导致 `Unavailable`）。

### 2.3 `core/cwd-instructions`

当会话 cwd 不是本 Location 的默认目录时，会话可以拥有自己的一套 AGENTS.md/CLAUDE.md：

```text
load(cwd, sessionID):
  effective = cwd ?? (非本地环境下取 location.directory)
  if 没有 effective、project 发现关闭、本地 discovery 已覆盖 cwd、环境不可用:
      返回 Removed 源（不产生值）
  配对机器且 Environments.availability != Ready:
      不唤醒冷/懒沙箱；有旧值返回 Unavailable，否则 Removed
  stop = 非本地环境且同环境且 cwd 在项目目录下 ? project.directory : cwd.absolute
  discoverUp(start=cwd.absolute, stop, names)  // 逐目录 readFirst
  临时失败：有旧值返回 Unavailable，否则返回已读到的祖先文件，全无才 Removed
```

- 对本地 Location 而言，`coveredByDiscovery` 为真的 cwd 直接返回 `Removed`，由 `core/instructions` 负责，不会重复注入。
- 本地另一个目录与配对机器场景下 `stop = cwd.absolute`，只读该 cwd 自身；非本地 Location 的远端工作区可沿同一环境向上走到项目目录。
- 该源的值是单个 `File` 或 `File[]`，`changed` 直接重新渲染全文（不做 diff），移除文案是 `The previous working directory instructions no longer apply.`。
- 它不走 watcher，而是在每个 `prepareContext` 里懒读取，因此 cwd 移动或远端文件变化会在下一次尝试反映出来。

### 2.4 `read` 工具的 synthetic 注入

`tool/plugin/read.ts` 读取成功后调用 `sessionInstructions.discover(...)`：

- 起点是目标路径的目录（读目录时就是该目录）；沿目标环境祖先向上，在到达当前活动 cwd 与 Location 根目录前停止（不重复注入；配对机器可读到其 home）。
- 若读取的文件本身就是该目录最高优先级名字（如目录里的 `AGENTS.md`），跳过该目录，避免重复注入或回退到同目录的 `CLAUDE.md`。
- 先在内存 `inFlight` 里按 `sessionID + 目录` claim，避免同一步并发读取重复注入；`previouslyInjected` 查询最近压缩边界之后的 synthetic 消息 `metadata.instruction.paths`，跳过已注入文件；但仍探测比已注入文件更高优先级的名字（例如已注入 `CLAUDE.md` 后新建了 `AGENTS.md`）。
- 有内容时发布 `SessionEvent.Synthetic`，文本为 `InstructionDiscovery.render(readable)`，`metadata.instruction.paths` 记录路径；该消息在 LLM 请求里表现为 user 角色消息，并作为 durable synthetic 留在历史里。
- `finally` 释放 claim，所以压缩或 revert 去掉旧 synthetic 后，后续读取仍可重新注入。
:::

## 3. 热更新：从保存文件到模型看到变化

:::card 监听与 100ms 防抖
- `ConfigInstructionPlugin` 为候选 AGENTS/CLAUDE 文件和已匹配的配置文件建立 watcher。
- 事件进入容量为 1 的滑动队列，100ms 防抖后执行 `refresh()` 与 `discovery.reload()`。
- `config.updated` 走另一条路径：重新抓取 URL、重算配置来源，再刷新并重载发现状态。
:::

:::card 内存快照与哈希比较
- 本地发现结果保存在 `InstructionDiscovery` 的可重放 State 中，修改是异步的，不阻塞正在流式输出的请求。
- 下一次 `prepareContext` 读取快照并做 SHA-256 diff；同一事件循环内连续的编辑只会有最后一次状态生效。
- 保存发生在工具调用中途时，模型在下一 Step 或重试的请求里看到更新，不会改写当前已发出的流。
:::

:::card 更新文案如何生成
- 新增文件：`New instructions apply from:` 后接完整 `Instructions from: …` 块。
- 修改文件：在 unified diff（上下文 3 行）与完整重写文本之间取较短者。
- 删除文件：`The instructions from <path> no longer apply.`；全部清空时只发一条 `Previously loaded instructions no longer apply.`。
- 多段变化按固定顺序拼接（删除 → 新增 → 修改），作为一条冻结文本写入事件。
:::

:::card 纪元、fork 与 revert
- 更新通知追加在历史中，旧基线保持不动；压缩完成时 `advanceEpoch` 把 `current_values` 折叠为新基线并推进 `epoch_start`。
- fork 优先复用父会话在拷贝边界的指令状态（`InstructionState.at`），让首步提示词尽量与父会话一致。
- 提交 revert 后用 `rewind` 重建到 boundary 之前的状态；基线幸存则缓存前缀仍可复用，纪元起点被删则清空并在下一步重建基线。
:::

:::detail 监听、刷新与 diff 渲染
### 3.1 ConfigInstructionPlugin 的刷新环

```text
初始化:
  candidates = 全局候选 + 祖先目录各 AGENTS/CLAUDE 候选
  for file in candidates:
      watcher.subscribe({ path: file, type: "file" })
      stream → publish(changes)                    // sliding(1) PubSub
  reconfigure()                                    // 读配置、抓 URL（仅这里抓）
  refresh()
  discovery.transform(editor => 添加 loaded.current.files)

运行期:
  changes 订阅 → debounce 100ms → refresh(file) → discovery.reload()
  config.updated 订阅 → reconfigure() → refresh() → discovery.reload()

refresh(file):
  global     = isolate(globalSource())              // 全局 AGENTS 或 ~/.claude/CLAUDE.md
  project    = isolate(projectSource())             // discoverUp 祖先目录
  configured = isolate(configuredSource())          // 已匹配文件 + 缓存 URL
  三者都是数组 → loaded.current = available(files)
  任一 unavailable → loaded.current = unavailable
```

- `discovery.reload()` 让 State 重建（清空并重新应用注册的 transform）；config 插件的 transform 把 `loaded.current.files` 写回内存 Editor，`notify` 再发 `instruction-discovery.updated` 事件。
- 若 watcher 被禁用（如 `filewatcher` 选项关闭），本地候选不会收到变更事件；远端 cwd 源仍会在每步懒读取。
- 配置里的 glob 新匹配文件只有在下一次 `refresh()`（例如别的被监听文件变化或配置更新）才可能被重新求值；项目祖先候选则是每个可能文件名都预先订阅。

### 3.2 `renderUpdate` 的选择

`InstructionDiscovery` 对 `core/instructions` 的值是 `File[]`（或 `Unavailable` / `Removed`），更新时按 `path` 做列表 diff：

```text
previous, current: File[]
diff = diffByKey(previous, current, key = path,
                 changed = (a, b) => a.content !== b.content)

parts = [
  ...removed: `The instructions from ${file.path} no longer apply.`,
  ...added:   `New instructions apply from:\n${render([file])}`,
  ...changed: 选择较短者:
       patch = createPatch(path, before, after, context=3)
       diffText = `The instructions from ${path} changed. Here's the diff:\n`
                  + "```diff\n" + patch.slice(patch.indexOf("@@")).trimEnd() + "\n```"
       fullText = `The instructions changed:\n${render([after])}`
       return diffText.length < fullText.length ? diffText : fullText
]
return parts.length ? parts.join("\n\n") : undefined
```

示例（内容改动很小，因此走 diff）：

```diff
@@ -1,3 +1,3 @@
 Follow rule 1.
-Follow rule 2.
+Follow rule 2, with care.
```

把上面包进更新消息时会带前置说明与 `diff` 围栏；如果重写幅度大到完整文本更短，则直接发 `The instructions changed:` 与完整 `Instructions from: <path>` 内容。`renderUpdate` 只在列表确实有增删改时返回文本（返回 `undefined` 时 `requireText` 不会触发空通知）。

### 3.3 事件、投影与历史过滤

```text
InstructionState.prepare(...)
  observation = observe(...)                        // { sessionID, initial, previous, current, delta, blobs }
  if !initial && delta 为空: return
  text = initial ? "" : renderUpdateText(...)       // 从 instruction_blob 取旧值并渲染
  bus.publish(SessionEvent.InstructionsUpdated, { sessionID, delta, text? },
              { ...(initial ? { metadata: { instructions: { initial: true } } } : {}),
                commit: () => insertBlobs(db, blobs) })

projector.InstructionsUpdated:
  InstructionState.apply(seq, delta)                // 首次 initialize(epoch_start = seq)
  message-updater（仅当 text !== undefined）:
    append System({
      text,
      description: `Instructions updated: ${keys.join(", ")}`,
      metadata: { ...event.metadata, notice: "instructions",
                  instructionSources: keys, instructionDelta: delta }
    })
```

- 初始同步的 `text` 为空，因此不产生历史消息，只建立 `instruction_state.initial_values` 与 `current_values`。
- `metadata.instructionDelta` 让后续的 `InstructionState.at(db, sessionID, seq)` 能从纪元基线重放到任意消息序号，供 fork 与 revert 使用。
- `history.ts` 读取历史时过滤两类 system 消息：原生 checkpoint 之前的，以及 `notice === "instructions"` 且 `seq < epoch_start` 的。压缩完成后 `advanceEpoch` 更新 `epoch_start = event.seq`、`initial_values = current_values`、`through_seq = epoch_start`，旧通知不再发送。
- 新请求的 `system[2]` 直接由新的 `initial_values` 渲染，不再需要旧更新消息；随后新的变化重新从纪元起点开始累积通知。

### 3.4 无操作静默与重启确定性

- 哈希相同就不写事件、不产生消息；`mcpFlap` 这类在两次步骤之间断开又连回的变化，下一个步骤观察到的值与之前相同，因此不会产生噪音通知。
- 插件加载顺序改变只要最终源顺序/值相同也不产生通知；不可用源保留旧哈希，恢复后若值未变也不会补发。
- 状态都在 SQLite（`instruction_state`、`instruction_blob` 与消息 `metadata.instructionDelta`）里，进程重启后从数据库重建，缓存契约测试要求重启后的行为与未重启一致。
:::

## 4. 日期、环境与其它源的注入

:::card 日期 `core/date`
- 读取表达式是 `DateTime.nowAsDate` 映射到 `date.toDateString()`：服务器进程本地时区、人类可读日期（形如 `Mon Dec 21 2026`），不是 ISO 字符串。
- 初始文案 `Today's date: <date>`；跨日后的变化文案 `Today's date is now: <date>`。
- 每个物理尝试都会重新读取；同一天哈希不变，跨午夜才产生一次增量通知，因此不会每天重写基线。
:::

:::card 环境 `core/environment` 与 `core/temp-dir`
- 默认本地 cwd 的 `<env>` 含 Working directory、Workspace root folder、Is directory a git repo、Platform 四行。
- 配对机器 cwd 只声明 Working directory、Machine 与“命令在远程机器执行”；本机其他路径只声明 Working directory 与 Platform。
- `core/temp-dir` 独立成源：本地为 `Prefer <tmp> over generic system temporary directories…`，配对机器 cwd 时移除并声明不再适用。
:::

:::card 其它指令源
- MCP、技能、引用源、配对机器各自维护结构化列表，用键值列表 diff 生成新增/变化/移除说明。
- `api/<key>` 由插件或自动化写入会话级上下文：字符串或 pretty JSON 包在 `<context key="…">` 中，单值上限 256 KiB。
- 技能、MCP、引用与机器列表都按稳定键值排序（id/name/server），避免插件或连接顺序变化打破缓存前缀。
:::

:::card system 与消息层面的注入
- `system[0]` 的 `${OPENCODE_TOOL_GUIDANCE}` 只在 `shell`/`write`/`edit` 存在时展开；Code Mode 只替换并行调用那一行。
- 自定义 `agent.system` 整体替换 `system[0]` 并跳过 Optimize，但仍会追加身份段与 worktree 提示；`agent.instructions` 则走 `core/agent` 指令源。
- Claude Agent provider 自己提供日期与环境，因此其指令转发会跳过 `core/date` 与 `core/environment`，只传 agent 角色与其余指令文本。
:::

:::detail 各源的值、变化文案与顺序

### 4.1 日期与环境的精确格式

```ts
// 日期（builtins.ts）
read: DateTime.nowAsDate.pipe(Effect.map((date) => date.toDateString()))
initial: (date) => `Today's date: ${date}`
changed: (_previous, date) => `Today's date is now: ${date}`

// 环境（builtins.ts）
environment(cwd, local):
  cwd 缺省或 cwd.path === local.directory && !cwd.machine:
      <env>
        Working directory: ${local.directory}
        Workspace root folder: ${local.projectDirectory}
        Is directory a git repo: ${local.git}        // "yes" / "no"
        Platform: ${local.platform}
      </env>
  cwd.machine:
      <env>
        Working directory: ${cwd.path}              // 形如 machine:/path
        Machine: ${cwd.machine}
        Commands and relative paths run on ${cwd.machine}, not on this server.
      </env>
  其他本机路径:
      <env>
        Working directory: ${cwd.path}
        Platform: ${local.platform}
      </env>

initial: "Here is some useful information about the environment you are running in:\n" + env
changed: "The environment you are running in is now:\n" + env

// 临时目录（builtins.ts）
initial/changed: `Prefer ${path} over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`
removed: `The server temporary directory ${path} no longer applies while running on another machine.`
```

环境源的值只包含上面这段字符串，因此本地目录、git 状态、平台或 cwd 切换才会让它变化；`git` 检测只在 `Location` 信息里以 `vcs?.type === "git"` 映射为 `"yes"/"no"`。

### 4.2 指令源清单与更新语义

`SessionContext.select` 的 `Instructions.combine` 顺序（也是 `system[2]` 基线渲染与更新文本的固定顺序）：

| # | key | 值/渲染要点 | 变化或移除 |
| --- | --- | --- | --- |
| 1 | `core/codemode` | Code Mode 工具目录（`## Tools` / `## Namespaces`） | 目录块差异或整表替换；`execute` 不可用时移除 |
| 2 | `core/codemode-agents` | Code Mode 内 `agent()` / `agent.start()` / `llm()` 指南 | 可生成 agent 降级为 llm-only 文案；功能关闭时移除 |
| 3 | `core/mcp-guidance` | 当前工具快照可达的 MCP 服务器 `<mcp_instructions>` 块 | 按 server 名列表 diff（新增/变化/移除） |
| 4 | `core/reference-guidance` | 有描述的引用目录 `<available_references>` | 按 name 列表 diff |
| 5 | `core/skill-guidance` | 未被权限拒绝且可自动调用的 `<available_skills>` | 按 id 列表 diff；空列表即移除 |
| 6 | `core/machines/v2` | 可用/待处理的配对机器名与路径说明 | 按 name 列表 diff；首次出现可用机器时整表重述 |
| 7 | `core/instructions` | 全局 + 项目祖先 + 配置来源的 `File[]` | 文件级 diff（diff 或全文）；见 §3.2 |
| 8 | `core/date` | `Today's date: <toDateString()>` | 每日 `Today's date is now: …` |
| 9 | `core/environment` | `<env>` 块 | `The environment you are running in is now:` 后重渲染 |
| 10 | `core/temp-dir` | 临时目录偏好提示 | 远端机器 cwd 时移除并通知 |
| 11 | `core/cwd-instructions` | cwd 自身的 AGENTS.md / CLAUDE.md（受覆盖条件限制） | 全文重渲染；移除时 `The previous working directory instructions no longer apply.` |
| 12 | `core/secrets` | `env_secrets` 开启时的 `<env-secrets>` 名称/作用域列表 | 全量列表重渲染；关闭或无密钥时移除 |
| 13 | `api/<key>` | 会话级 `<context key="…">`，每个 key 一个源 | `changed` 带 “supersedes the previous value”；`removed` 提示不再适用 |
| 14 | `core/agent` | 当前 agent 的 `instructions`（字符串包装或 selected/unselected 对象） | 同 agent 改文本走 changed；切换 agent 在同一 key 内拼 old.inactive + new.active |

- 列表型源的 `listUpdate` 统一生成：`added` / `changed` / `removed` 三类文案；如果按键 diff 后没有差异（例如只有顺序变化），会整表重述（`replaced` 文案 + 完整列表），但这类调用通常由排序保证不会发生。
- `api/<key>` 的 `put` 只在值变化或从 removed 恢复时更新 `time_updated`；`remove` 保留墓碑让 `core/agent` 之外的动态条目也能生成“不再适用”通知。key 必须匹配 `^[a-z0-9][a-z0-9._-]*$`。
- MCP 说明只收集在本次工具快照里至少有一个可见工具的服务器；技能目录受当前权限策略与 `autoinvoke !== false` 过滤；引用目录只列有 `description` 的项。工具快照/权限变化可能同时触发 `core/codemode` 与这些列表源的更新。

### 4.3 非指令源的注入

- 工具引导 `${OPENCODE_TOOL_GUIDANCE}` 按工具快照里是否出现 `shell` / `write` / `edit` 依次展开对应条目；没有匹配工具时替换为空串（占位符不残留）。
- Code Mode 并行行替换只在 `full_codemode` 且钩子后工具集仍有 `execute` 时发生，只改 `system[0]`。
- `IdentityPlugin` 在 `system[0]` 之后插入 `# Your Model`，格式固定为 `- Name` / `- Provider ID` / `- Model ID`；即使 agent 自定义了 `system` 也会插入。
- `OpenCodeTools.Plugin` 的 worktree 提示只在本地环境且工具集包含 `execute`（使用 `tools.opencode.session.move` 文案）或 `opencode_session_move`（使用直接调用文案）时追加到 `system` 末尾。
- `agent.system` 是整体替换 `system[0]` 的路径，不会经过模板占位符渲染或模型特化；`agent.instructions` 则作为 `core/agent` 进入指令基线。两种路径对缓存的影响不同：前者可能改变最前面的前缀，后者只改基线尾部。
- `read` 工具的 synthetic 消息、技能正文与后台结果都进入历史消息（在 LLM 请求中表现为 user 角色），不是 `system` 数组的一部分；它们改变的是尾部历史而不是系统前缀。
:::

## 5. 缓存如何保持：前缀、断点与契约

:::card 会话侧的三道保险
- 指令基线按“跨会话共享度”从稳定到易变排序：Catalog/Guidance → 项目指令 → 日期与环境 → 动态条目 → 当前 agent。
- 基线在一次纪元内冻结；变化只追加到历史尾部，压缩时才整体换入新基线。
- 压缩、后台预计算与媒体裁剪都有意选择不提前换入或带滞回，以减少重写前缀的频率。
:::

:::card AI 层缓存策略 `applyCachePolicy`
- 默认 `auto` 放置四个断点：最后一个工具定义、首个和最后一个 system part、最后一条消息。
- 手动 `CacheHint` 会被保留并占用断点预算；默认上限 4 个，预算按工具 → system → 消息的顺序分配。
- 端点没有显式缓存能力（`capabilities.cache.explicit` 缺失或 false）时不放内联标记，交给 Provider 的隐式前缀缓存；`"none"` 可关闭自动放置但保留手动提示。
:::

:::card Provider 差异化写入
- Anthropic / Bedrock 等显式断点协议把 `CacheHint` 降为 `cache_control` / `cachePoint`，超过上限的断点会被丢弃并记录警告。
- OpenAI 风格端点通过请求级 `prompt_cache_key`（来自会话亲和）与 `prompt_cache_retention` / `prompt_cache_options.ttl` 控制缓存路由与生命周期。
- TTL 来自 `model.cache.ttl`（如 `"5m"`、`"1h"`、`"24h"`）；配置 `warming` 时 `WarmingPlugin` 发送保活请求，命中写入大于读取时停止。
:::

:::card 刻意重建前缀的场景
- 压缩完成并推进纪元、工具定义集合变化（尤其是 Code Mode 开关或直接工具集合改变）。
- 媒体超预算导致切割点移动、overflow 压缩、切换模型/凭据导致原生状态不可重放。
- revert 删除了纪元起点、或部署升级改变了指令渲染格式。
:::

:::detail 缓存策略与缓存契约细节

### 5.1 会话侧：顺序、基线与增量

```text
request prefix:
  [system[0] 基础 prompt / agent.system]              // 同模型、同工具集字节稳定
  [system[1] # Your Model]                             // 仅随模型变化
  [system[2] 指令基线 initial_values]                  // 纪元内冻结
  [system[3+] worktree 提示（可选）]
  [tools     工具定义]                                  // 同 agent/policy/model 稳定
  [messages  历史：旧 → 新]                             // 新输入/工具结果/指令更新都只追加在尾部
```

- 指令源排序的源码注释直接说明了目的：越靠前越跨会话共享；日期和环境靠后；`core/agent` 永远最后，切换 agent 时只动尾部。
- 运行期间的指令变化不改写 `system[2]`，而是作为 `system` 更新消息进入历史；即使一天过去日期变了，基线仍是旧日期，直到压缩推进纪元把 `current_values` 复制为新的 `initial_values`。
- `InstructionState` 的 `initial_values` 与 `current_values` 分离正是为了同时满足“当前请求可被缓存”和“模型知道最新值”：基线 + 历史通知按顺序折叠后等于最新读取结果（缓存契约的 `view-equals-truth`）。
- fork 在拷贝边界复用父会话的指令状态；revert 的 `rewind` 优先保留 `initial_values`，只把 `current_values` 回退到 boundary 前，因此前缀仍能复用。

### 5.2 Provider 侧：`applyCachePolicy`

`route/client.ts` 的 `prepareRequest` 在清洗与工具更新规划之后调用 `applyCachePolicy(request)`：

```ts
AUTO = { tools: true, system: true, messages: { tail: 1 } }

resolve(auto, policy):
  policy === "none"            → {}
  非对象（undefined / "auto"） → auto
  对象                          → 每个设置的字段覆盖 auto（未设置字段保留 auto）
                                 // 注意 { ttl: "1h" } 不会关闭 tools/system/messages

selectPolicy(explicit, policy):
  explicit 为 undefined → NONE                 // 没有显式能力的端点不放置标记
  targets = explicit === true ? 全部 : explicit.targets
  仅保留 targets 允许且 resolve 结果中开启的目标

applyCachePolicy(request):
  hint = CacheHint({ type: "ephemeral", ttl: requestTTL(request) })   // request.cache.ttl
  cap = explicit === true ? undefined : explicit.maxBreakpoints ?? 4
  budget = max(0, cap - 已存在的手动 CacheHint 数)
  工具：若 policy.tools，标记最后一个工具（遇到 namespace 递归到其最后一个工具）
  系统：若 policy.system，标记 index 0 与最后一个 index（去重、跳过已有 hint、受预算限制）
  消息：若 policy.messages，按 tail / latest-user-message / latest-assistant 选择
        跳过 effortUpdate / toolsUpdate 标记消息；标记该消息最后一个 text（或最后一个可缓存 part）
```

- 默认三个 system part 时，自动断点落在 `system[0]` 与 `system[2]`，加上最后一个工具与最后一条消息共 4 个；这正是 Anthropic 每请求最多 4 个显式断点的预算。
- 手动 `CacheHint`（例如插件给某段 system 或工具加 `cache`）先计数，自动放置只填剩余名额；工具优先于 system 优先于消息，因此名额不足时尾部消息可能没有断点。
- `model-request.ts` 在模型配置了 `cache.ttl` 时把 `cache: { ttl }` 放进 `ai.request`：因为对象只设置了 `ttl`，`resolve` 仍保留 `AUTO` 的全部三个目标，同时 `requestTTL` 让内联提示带 TTL 或协议改用请求级 TTL。

### 5.3 断点预算、TTL 与亲和

| 机制 | 位置/实现 | 作用 |
| --- | --- | --- |
| 显式能力与目标 | `model.capabilities.cache.explicit`（`true` 或 `{ targets, maxBreakpoints, ttl }`） | 决定是否放内联标记、放哪些目标、最大断点数（默认 4） |
| 网关/上游判定 | `gatewayCache(modelID)`：Anthropic 上游 → `true`；Qwen 上游 → 仅 `system`+`messages`；其余 `undefined` | OpenRouter / Vercel AI Gateway 等只对支持内联断点的上游写标记 |
| Anthropic 降级 | `anthropic-messages.ts` 的 `cacheControl` + `Breakpoints`（cap 4） | 将 `CacheHint` 转为 `cache_control: { type: "ephemeral", ttl? }`；超限丢弃并警告 |
| Bedrock 降级 | `bedrock-cache.ts` 的 `cachePoint`（cap 4） | 位置式缓存点；旧 Claude 型号不支持 `1h` 时回退默认 5m |
| OpenAI 请求级 TTL | `openAIRequestTTL(ttl)` | `"24h"` → `prompt_cache_retention`；其他时长 → `prompt_cache_options.ttl` |
| `prompt_cache_key` | `ProviderShared.promptCacheKey` / `PromptCacheKeyPlugin` | 取会话 `affinity`（截断至 64 字符）；OpenAI Chat 默认不发送除非 `cache.affinity` 为 true；`cache:"none"` 时禁用 |
| 会话亲和 | `SessionAffinity.get(session)` | `parentID ?? fork.sessionID ?? session.id`；同时写入多个 HTTP 亲和头与 `ai.request.affinity`，让子代理/fork 落到同一缓存路由 |
| TTL 推断 | `SessionUsage.cacheTTL` | 从 usage 的 `ephemeral_1h/5m_input_tokens` 或 `ttl_30m/12h_tokens` 推断本次写入寿命，用于空闲摘要与缓存余量 |
| 保活 | `WarmingPlugin` | 开启 `warming` 后按 `duration`（默认 30 分钟）定期发 keep-alive；`auto` 间隔为 `cache.ttl` 的 90%，无 TTL 时 4 分钟；读取小于写入即停止 |

- 缓存 TTL 的推断结果不是绝对过期时间：Provider 只报告“本次新写入的缓存寿命”，OpenCode 用它决定空闲摘要何时启动（`start + ttl * 0.9`）以及普通后台预计算是否还有至少 `CACHE_MARGIN`（30 秒）的缓存余量。
- `WarmingPlugin` 只对根会话（`!session.parentID`）生效，且会根据 model/provider 的 `settings.cache.warming` 覆盖顶层 `warming`；如果一次保活请求的 `cache.read < cache.write`，说明缓存已被重写而不是命中，保活会主动停止以免继续付费。

### 5.4 压缩、媒体、重试与保活的缓存配合

- **摘要请求**：发送未修改的完整对话 + 末尾追加的 user 摘要提示，复用上一步前缀；放不下时先退化为去掉保留尾部，再退化为纯文本转录，尽量保留最长可复用前缀。
- **后台预计算**：只摘要 anchor 之前的前缀（上一步请求主体命中缓存），结果先持有不换入；只有自动压缩到期、冷恢复过期后换入、或手动/溢出压缩落地时才应用，避免提前重写前缀。
- **媒体预算**：图片触发 25 MiB / 目标 15 MiB，音视频触发 60 MiB·4 个 / 目标 30 MiB·2 个；切割点带滞回，只有超预算才移动，减少每来一张图就重写前缀。
- **溢出收缩**：`0.85 → 0.7 → 0.5 → 0.35` 逐级缩小，避免一次砍太多导致下一轮又需要重写更多历史。
- **重试与续写**：通用重试不修改已完成消息；空响应/长度续写只追加 synthetic 提示与新 assistant 消息，不重写旧前缀；`toLLMMessages` 丢弃半截输出保持请求内容一致。
- **切换模型/凭据**：`native` 状态（加密推理、签名、原生窗口）只在同模型同凭据时重放；不匹配时退化为可读文本或跳过原生窗口，缓存前缀可能改变。

### 5.5 缓存契约测试守护的不变量

`packages/core/test/instructions/cache/README.md` 与 `prompt-cache.tear.ts` 用真实 runner、指令源与状态，对“编辑 AGENTS.md、增删改 Code Mode 工具、MCP 抖动、日期滚动、切换 agent、压缩、fork/revert、重启、插件重排”等组合序列检查请求字节：

1. **prefix-stable**：下一次请求必须逐字节重发上一次请求的消息并追加；追加到已发送的最后一条消息也算扩展（Provider 按 token 前缀缓存）；revert 保留被回退提示词之前的前缀，fork 首请求保留父会话到 fork 点的前缀。
2. **view-equals-truth**：请求里的基线 + 按顺序折叠的更新通知，等于重新读取所有指令源的结果（源本身渲染为空的差异不算）。
3. **no-op-silence**：通知只能点名某个动作可能改变过的源；两次步骤之间来的又回原值（flap）与插件重排不发通知。
4. **revert / fork 无矛盾**：fork 与回退后的会话同样满足上述规则。
5. **restart-determinism**：进程重启后从数据库重建，前缀与无操作静默仍成立。

允许的 `allowed-rebuild` 只有两类：**compaction**（历史被摘要替换、指令基线重新渲染）与**工具定义集合变化**（Code Mode 开关或直接工具集合改变；此时工具定义和 `system` 中的直接工具引导会变，但其后的对话仍须保持前缀）。部署升级改变渲染格式或解码旧格式 Catalog 导致的基线重建不在模型模拟范围内。
:::

## 6. 常见误解与排障

:::card 文件与日期
- 修改 AGENTS.md 后没看到变化：确认文件在发现范围内、未超过 512 KiB、watcher 未关闭，并检查是否在下一步/下一次用户输入才读取。
- 跨天后模型仍看到旧日期基线是正常现象：它会收到一条 `Today's date is now: …` 更新；压缩后基线才换新。
- 文件更新有时显示 diff、有时显示全文，是因为实现取两种文案中较短的一种，不是随机行为。
:::

:::card 注入通道混淆
- `agent.system` 改的是 `system[0]`，会改写最前面的提示词；`agent.instructions` 走 `core/agent` 指令源，只产生增量通知。
- AGENTS.md 属于指令基线/更新通知，不属于 `system[0]`；工具定义与工具引导变化会重写工具区及其前的系统提示，和 AGENTS.md 增量不同。
- 技能目录、MCP 说明等也是指令源，受工具快照、权限策略与排序影响；它们的空列表通常直接移除源，不保留空标题。
:::

:::detail 排查路径与设计取舍

1. **确认发现是否命中**：检查全局 `<config>/AGENTS.md`、`~/.claude/CLAUDE.md`、项目祖先目录和配置 `instructions`；确认文件不是超过 512 KiB 的普通文件，且本地 watcher 未禁用。
2. **确认是否已经刷新**：文件事件需要经过 100ms 防抖、`refresh()` 与 `discovery.reload()`；`config.updated` 才会重新抓取 URL。若改的是远端 cwd 的 AGENTS.md，则在每次 `prepareContext` 懒读取。
3. **确认是否提交了更新**：看 `instruction_state.current_values` 与 `session.instructions.updated` 事件；无变化时不会发事件。若源处于 `Unavailable` 且已有旧值，会继续保留旧值。
4. **确认历史过滤**：压缩后 `epoch_start` 推进，旧指令通知被过滤，基线已换成压缩时的 `current_values`；如果日期或文件在压缩前已变化，新基线直接包含新值，不再单独发通知。
5. **确认缓存预期**：AGENTS.md 编辑和跨日都不应重写已发送前缀；若看到缓存命中下降，优先检查工具集合/Code Mode 变化、模型或凭据切换、压缩落地、媒体裁剪、revert 删除纪元起点或插件对 `system`/`tools`/`messages` 的改写。

设计取舍的核心是**把“稳定且共享的内容”放前面、把“易变内容”放后面，并在变化时不回写旧字节**：指令源的值是规范化 JSON 与哈希，初始值冻结在基线，变化以可重放的 delta 通知追加进历史，压缩作为唯一折叠时机；Provider 层再用断点预算、TTL、亲和键与保活把稳定前缀的复用率尽量推高。
:::

## 7. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| 指令文件发现、监听、刷新与 URL 抓取 | `packages/core/src/config/plugin/instruction.ts` |
| 发现状态、文件名优先级、`render` / `renderUpdate` | `packages/core/src/instruction-discovery.ts` |
| `File` 读取、祖先遍历、read 工具注入与去重 | `packages/core/src/session/instructions.ts`、`tool/plugin/read.ts` |
| cwd 指令源与远程/配对机器路径 | `packages/core/src/session/cwd-instructions.ts` |
| 日期 / 环境 / 临时目录源 | `packages/core/src/instructions/builtins.ts` |
| 指令抽象、哈希、diff、列表更新、渲染 | `packages/core/src/instructions/index.ts` |
| agent 指令源 | `packages/core/src/instructions/agent.ts` |
| 动态条目与上限 | `packages/core/src/session/instruction-entry.ts`、`packages/schema/src/instruction-entry.ts` |
| 状态行、prepare/commit/apply/advanceEpoch/at/rewind/preview | `packages/core/src/session/instruction-state.ts` |
| 指令源顺序与 `select` 装配 | `packages/core/src/session/context.ts` L251–272 |
| 历史入口与纪元过滤 | `packages/core/src/session/history.ts` |
| `baseTranscript`、请求准备与 TTL 注入 | `packages/core/src/session/model-request.ts` |
| 更新事件投影与消息生成 | `packages/core/src/session/projector.ts`、`message-updater.ts` |
| 指令更新事件与消息元数据 | `packages/schema/src/session-event.ts`、`session/sql.ts` |
| `system[0]` 模板、工具引导与 Optimize / Identity / worktree | `packages/core/src/session/system-prompt.ts`、`plugin/optimize.ts`、`plugin/identity.ts`、`tool/plugin/opencode.ts` |
| Provider 缓存策略与断点降级 | `packages/ai/src/cache-policy.ts`、`packages/ai/src/schema/options.ts`、`packages/ai/src/protocols/utils/cache.ts`、`protocols/utils/bedrock-cache.ts`、`protocols/anthropic-messages.ts`、`protocols/openai-chat.ts`、`protocols/shared.ts` |
| 会话亲和、TTL 推断与保活 | `packages/core/src/session/affinity.ts`、`session/usage.ts`、`plugin/warming.ts` |
| 缓存契约测试 | `packages/core/test/instructions/cache/README.md`、`prompt-cache.tear.ts`、`harness.ts` |
| 相关测试 | `packages/core/test/instruction-discovery.test.ts`、`instruction-state.test.ts`、`config/config.test.ts`、`session-cwd-instructions.test.ts` |
:::
