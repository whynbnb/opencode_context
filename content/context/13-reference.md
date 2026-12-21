---
level: 深入
minutes: 8
summary: 常量、不变量、单页全流程伪代码与源码地图。
tags: [速查, 常量, 不变量, 源码地图]
questions:
  - 关键常量的默认值是多少？
  - 有哪些必须记住的不变量？
  - 有没有一页纸的全流程伪代码？
source: OpenCode v2.6.7 (adc7011828)
---
# 参考：常量、不变量、全流程伪代码与源码索引

:::detail 范围与源码依据
> 本章是速查手册。常量均摘自 OpenCode v2.6.7（`sample/opencode`，提交 `adc7011828`）；升级源码后请逐项核对本章常量。
:::

## 1. 常量速查

:::card 压缩与窗口默认值
- `Settings` 默认 `{ auto: true, keep: 15_000, background: true }`；预留 15%（最少 16k），未知窗口 200k。
- 收缩档位 `0.85 / 0.7 / 0.5 / 0.35`；空闲压缩门槛 200k 且 TTL ≥ 30 分钟。
- 缓存常量：`CACHE_LIFETIME` 5 分钟、`CACHE_MARGIN` 30 秒、`PRECOMPUTE_LEAD` 60 秒。
:::

:::card 输出预算与估算
- 估算 `CHARS_PER_TOKEN = 4`；输出回退 32k、最大 256k、最小 1024。
- `ESTIMATE_ERROR = 0.15`，`WINDOW_HEADROOM = 0.01`。
:::

:::card 工具与媒体上限
- 工具输出超过 2000 行 / 50 KiB 首尾各半截断，完整输出保留 7 天。
- 图片触发 25 MiB / 目标 15 MiB；音视频触发 60 MiB / 4 个，目标 30 MiB / 2 个。
- 媒体恢复最多 4 次；WebSocket 空闲超时 30 分钟。
:::

:::card Provider 上限与其他
- OpenAI ChatGPT 旧窗口 272k、新窗口 500k，`gpt-6.1+` 切换；`astra` 恒 272k。
- Claude 窗口上限 432k（触发点 367.2k）。
- 通用重试初始 + 最多 10 次；续写最多 2 次。
:::

:::detail 常量完整表
### 1.1 压缩与窗口

| 名称 | 值 | 位置 |
| --- | --- | --- |
| `Settings` 默认 | `{ auto: true, keep: 15_000, background: true }` | `session/compaction.ts` L306 |
| `RESERVE_SHARE` | `0.15` | `session/compaction.ts` |
| `RESERVE_MIN` | `16_000` | 同上 |
| `UNKNOWN_WINDOW` | `200_000` | 同上 |
| `SUMMARY_OUTPUT_FLOOR` | `32_000` | 同上 |
| `SHRINK_STEPS` | `[0.85, 0.7, 0.5, 0.35]` | 同上 |
| 空响应续跑上限 | 最近 3 条 user/assistant 全为空 `stop` 即失败（最多 2 次续跑，`{ type: "empty-response" }`） | `session/runner/llm.ts` L517–538 |
| `TRANSCRIPT_LEVELS` | `[0, 1, 2, 3, 4]`（完整 / 截输出 / 去输出 / 仅用户 / 省略） | 同上 |
| `TRANSCRIPT_CLIP` | `2_000` 字符（首尾各 1000） | 同上 |
| `IMAGE_TOKEN_ESTIMATE` | `1_500` | 同上 |
| `PDF_TOKEN_ESTIMATE` | `2_000` | 同上 |
| `VIDEO_BASE64_PER_TOKEN` | `500` | 同上 |
| `AUDIO_BASE64_PER_TOKEN` | `650` | 同上 |
| `PRECOMPUTE_LEAD` | `60_000` | 同上 |
| `CACHE_LIFETIME` | `5 * 60_000` ms | 同上 |
| `CACHE_MARGIN` | `30_000` ms | 同上 |
| `PRECOMPUTED_TAIL_SHARE` | `0.4` | 同上 |
| `PRECOMPUTE_MAX_FAILURES` | `2` | 同上 |
| 空闲压缩门槛 | `promptTokens(anchor) >= 200_000`，缓存 TTL ≥ 30 分钟 | `idleAnchor` / `idleWindow` |
| 空闲摘要触发点 | `start + ttl * 0.9` | `idleWindow` |
| 子代理列表上限 | 运行中的直接子会话在前 + 最多 10 个最近空闲，合计截断到 20（运行中超过 20 也会被截断） | `compaction-subagents.ts` |
| 后台任务列表上限 | 20；shell 命令截到 200 字符 | `compaction-background.ts` |

### 1.2 输出预算与估算

| 名称 | 值 | 位置 |
| --- | --- | --- |
| `CHARS_PER_TOKEN` | `4` | `util/token.ts` |
| 上下文用量字符/Token | 默认 4.0；代码/schema/工具 I/O 3.5；recent-context 3.1；摘要正文 4.0 | `context-usage-classify.ts`、`context-usage.ts` |
| `OUTPUT_TOKEN_FALLBACK` | `32_000` | `session/model-request.ts` |
| `OUTPUT_TOKEN_MAX` | `256_000` | 同上 |
| `OUTPUT_TOKEN_MIN` | `1_024` | 同上 |
| `ESTIMATE_ERROR` | `0.15` | 同上 |
| `WINDOW_HEADROOM` | `0.01` | 同上 |
| provenance 惩罚 | `reasoning` 在 provider 丢弃旧思考时按比例缩放 | `context-usage.ts` 校准逻辑 |

### 1.3 工具与媒体

| 名称 | 值 | 位置 |
| --- | --- | --- |
| `ToolOutput.MAX_LINES` / `MAX_BYTES` | `2_000` / `50 * 1024` | `tool-output.ts` |
| `ToolOutput.RETENTION` / `DIRECTORY` | 7 天 / `tool-output` | 同上 |
| `ToolOutput` 截断比例（`keepEnds`） | 首尾各 1/2（字节 ceil/floor、行数 ceil/floor） | 同上 |
| `MAX_ATTACHMENT_BYTES` | `20 * 1024 * 1024` | `session/prompt.ts` |
| `MAX_READ_LINES` / `MAX_READ_BYTES` | `2_000` / `50 * 1024` | `tool/read-filesystem.ts` |
| `IMAGE_BYTES_TRIGGER` / `TARGET` | `25 MiB` / `15 MiB` | `session/model-request.ts` |
| `AUDIO_VIDEO_TRIGGER` | `{ bytes: 60 MiB, count: 4 }` | 同上 |
| `AUDIO_VIDEO_TARGET` | `{ bytes: 30 MiB, count: 2 }` | 同上 |
| 学习计数上限余量 | `target = max(1, floor(cap * 0.75))` | `session/media-limit.ts` |
| `MAX_MEDIA_RECOVERIES` | `4` | `session/runner/llm.ts` |
| `TOOL_OUTPUT_MAX_CHARS`（recent text） | `1_250` | `session/recent-text.ts` |
| `COOPERATIVE_STOP` | 5 秒（用户停止时等待工具自停） | `session/runner/step.ts` |
| WebSocket 空闲超时 | `30 分钟` | `session/model-transport.ts` |

### 1.4 Provider 上限插件

| 名称 | 值 | 位置 |
| --- | --- | --- |
| OpenAI ChatGPT 旧窗口 / 新窗口 | `272_000` / `500_000` | `plugin/provider/openai-context-caps.ts` |
| `gpt-6.1+` 切换点 | `major > 6 \|\| (major == 6 && minor >= 1)`；`astra` 恒 272k；解析失败默认 500k | 同上 |
| Claude 窗口上限 | `432_000`（触发点 `432k × 0.85 = 367.2k`） | `plugin/provider/claude-context-caps.ts` |

### 1.5 其他

| 名称 | 值 | 位置 |
| --- | --- | --- |
| `TITLE` 最小推理变体优先级 | `none` → `minimal` → `low`（`low` 仅当排序低于当前变体） | `session/context.ts` |
| 续写次数上限 | 最近 3 条全是 assistant `finish == "length"` 即失败（即最多 2 次续写） | `session/runner/llm.ts` |
| 通用重试 | 初始 + 最多 10 次（`Timeout` 最多 3 次；不可达网络另有 1 小时预算），抖动指数退避 | `model-retry.ts` |
| 默认 `maxTokens`（title/generate） | 不设置；compaction 不设 `WINDOW_HEADROOM` | `session/model-request.ts` L505–518 |
:::

## 2. 关键不变量（Invariants）

:::card 持久化与重读
- 完整历史持久化，活跃窗口只是读取投影；压缩 / 裁剪 / 截断不删原始消息。
- 每步（每个物理尝试前）重新 `select` / `load` / 估算，不用跨步共享内存数组。
- 压缩边界只认 `completed` 行；原生窗口仅由产生它的模型 + 凭据重放。
:::

:::card 前缀、预算与恢复
- 前缀优先，变化用尾部追加、压缩重写或带滞回裁剪表达。
- 主请求 `maxTokens` 与估算同一口径，`input + maxTokens` 不超过窗口 99%。
- 溢出只重试一次；输出前才可恢复，已有输出先结算失败 assistant 再以新 ID 重试。
:::

:::card 指令、模板与工具媒体
- 摘要需含模板至少一个 `##` 标题，否则 NUDGE 一次再失败。
- 指令初始同步完整（`Unavailable` 阻塞）；更新单调追加，压缩是唯一折叠时机。
- 工具输出幂等截断；媒体降级即时无损；每次模型调用结束即计费。
- Step 即一次显式 `llm.stream`，无隐藏的多轮工具循环。
:::

:::detail 十五条关键不变量
1. **完整历史持久化**：压缩、媒体裁剪、工具截断都不会删除数据库中的原始消息（除显式 revert/删除会话）。活跃窗口只是读取投影。
2. **每步重读**：每个物理尝试之前都重新 `select`/`load`/估算，不使用跨步共享的内存消息数组。
3. **前缀优先**：尽量不修改已发送过的前缀；变化通过尾部追加、压缩重写、或带滞回的裁剪表达。
4. **压缩边界只认 completed**：`running`/`failed` 的压缩行从不作为历史起点。
5. **原生窗口模型绑定**：只有产生它的模型 + 凭据才能重放；否则回退到更早的可重放边界或原始 transcript。
6. **溢出只重试一次**：同一逻辑 Step 中 `recoverOverflow` 只能成功触发一次；第二次 overflow 是终止性失败。
7. **输出前才可恢复**：`TrimMedia` / `Compacted` / `RequireSignature` / `RecoverFull` 以及未产生输出时的 `Retry` 要求 `!recorded.outputStarted`；已有持久输出的可重试失败会先结算失败的 assistant，再以新的 assistant ID 重试（`freshAssistant`），不会默默重做已输出的部分。
8. **模板强制**：摘要回复必须包含模板中至少一个 `##` 标题，否则 NUDGE 一次，再失败即 `compaction.failed`。
9. **预算一致**：主请求 `maxTokens` 与估算使用同一组 `measured + estimated` 口径；`input + maxTokens` 不超过窗口 99%。
10. **指令初始同步完整**：初始 `diff` 遇到 `Unavailable` 源会阻塞（`InitializationBlocked`），不允许带着不完整基线开跑；之后暂时不可用只保留旧值。
11. **指令更新单调**：更新作为 `system` 消息按时间顺序追加；压缩（纪元推进）是唯一一次把它们折叠进基线的时机；revert 后要么重建到边界前状态，要么清空重建。
12. **工具输出幂等截断**：`metadata.truncated` 已存在则不再裁剪；错误文本与成功输出走同一截断与落盘逻辑；超过上限时首尾各半截断（v2.6.4）。
13. **媒体降级即时且无损**：不支持/超预算的媒体在请求装配时被替换成文本说明，库中原始数据不变；`boundMedia` 的切割点滞回保证缓存稳定。
14. **费用诚实**：每次模型调用（含失败、中断、后台摘要）都在结束时记账，不因压缩失败或丢弃而漏计。
15. **Step 即一次显式 `llm.stream`**：没有隐藏的进程内多轮工具循环；工具结果落库后由下一 Step 重新装配历史继续。
:::

## 3. 全流程伪代码（单页版）

:::card 单页流程
- 准备上下文：`prepareContext` 选择并提交指令增量，`loadContext` 读取活跃历史。
- `runStep` 估算、尝试自动压缩与后台预计算，再构造 `ModelRequest.primary`。
- 物理尝试处理流、工具并发、失败分类与恢复，下一 Step 重新从数据库装配。
:::

:::detail 单页版全流程伪代码
```text
┌─────────────────────────────── 一个物理尝试 ───────────────────────────────┐
│ prepareContext(sessionID):                                                │
│   plugins.awaitActivation                                                 │
│   sel = SessionContext.select(sessionID)                                  │
│         agent, policy, codeMode mode, modelTools, tool snapshot           │
│         cwd + 9 类指令源 → instructions (固定缓存友好顺序)                  │
│   InstructionState.prepare(sel.instructions)                              │
│         read 全部源 → hash diff → publish instructions.updated            │
│         (initial: 仅基线; 变化: 渲染 text → system 消息)                   │
│                                                                           │
│ loadContext(sel):                                                         │
│   model = resolveModel(sel.session, kind="primary") |> ThinkingSignature  │
│   { initial, entries } = SessionHistory.entriesForRunner(                 │
│         boundary = { ref: model.ref, credentialID })                      │
│     boundaryRow = 最近 completed 压缩 (native 需模型匹配)                  │
│     rows = seq >= boundaryRow.seq                                         │
│     decode + parts + blobs; non-replayable native → 回退更早边界           │
│     keepID → 重建 recent 文本                                             │
│     filter: native 之前的 system, epoch 之前的 instructions 通知, 不可重放  │
│   initial = render(instruction_state.initial_values)                      │
│   messages = entries; attachmentPaths                                     │
│                                                                           │
│ runStep:                                                                  │
│   est = estimatePrompt(loaded)                                            │
│     anchor = 最近同 provider 带 tokens 的 assistant                        │
│     measured = anchor.input + cache.read + cache.write + output + reasoning│
│     estimated = Σ 估算 anchor 之后未被锚点覆盖的消息（先 unsupportedParts  │
│                  再 boundMedia 与真实请求一致）                             │
│   compaction.compact({ reason:"auto", context, estimate: est })           │
│     └─ due? → held? swap : native? native : summarize → publish Ended     │
│   compaction.precompute(loaded, { estimate: est })                        │
│     └─ 距 ceiling < min(60k, (ceiling-cycleStart)/2) → 后台摘要(anchor 前) │
│        否则若满足空闲条件 → 注册定时器                                      │
│   transcript = baseTranscript(loaded)                                     │
│     system = [agent.system || basePrompt(toolNames), join(initial)]       │
│     messages = flatMap(toLLMMessages)                                     │
│   if stepLimitReached: messages += assistant(MAX_STEPS_PROMPT)            │
│   req = ModelRequest.primary({ system, messages, inputTokens: est })      │
│     hooks(context) → maxTokens=outputLimit(limit, est, 1%)                │
│     → unsupportedParts → boundMedia(learned caps) → model.request hook    │
│     → http hooks / ws interceptor                                         │
│                                                                           │
│ attempt:  llm.stream(req)                                                 │
│   publish deltas; local tool-call → 并发 executeTool → ToolOutput.truncate │
│   stream end: await tools (race on first failure)                        │
│   if !outputStarted:                                                      │
│     MediaLimit/PayloadTooLarge → learn caps → TrimMedia                   │
│     ContextOverflow/PayloadTooLarge → recoverOverflow? → Compacted        │
│     InvalidReasoning + empty signature → reject route → RequireSignature  │
│   errors → Retry (jittered exp backoff, ≤10) / RecoverFull                │
│   finish == length → OutputLimit (≤2 synthetic continuations)             │
│   Completed → needsContinuation? next step : idle precompute → BetweenTurns│
│                                                                           │
│ next step: 重新从数据库装配（压缩后从 compaction 行开始）→ 循环             │
└───────────────────────────────────────────────────────────────────────────┘
```
:::

## 4. 源码索引（按目录）

:::detail 源码位置
| 文件 | 职责 |
| --- | --- |
| `session/context.ts` | `select` / `load` / `resolveModel` / `selectTitle`；指令与工具快照组装 |
| `session/history.ts` | Boundary、最新压缩查询、Parts/Blob 水合、`withRecentText`、`entriesForRunner`、`preview`、`synthetics`、`incompleteAssistants` |
| `session/model-request.ts` | `baseTranscript`、`outputLimit`、`unsupportedParts`、`boundMedia`、`prepare` 管线、四种请求入口（primary/compaction/generate/title） |
| `session/runner/to-llm-message.ts` | 各消息类型 → LLM 消息；assistant 重放；compaction 包装 |
| `session/runner/llm.ts` | `drain`、`advanceToStep`、`runStep`、恢复分支、陈旧状态结算 |
| `session/runner/step.ts` | 物理尝试：流、工具并发、失败分类、结算 |
| `session/runner/retry.ts` | 重试策略包装与 `RetryScheduled` |
| `session/runner/model.ts` | 模型选择与解析（`select` / `resolve`）；标题/小型模型选择在 `session/context.ts` 的 `selectTitle` |
| `session/prompt.ts` | 输入物化：附件读取、图片规范化、技能文本、20 MiB 限制 |
| `session/instructions.ts`（`instructions/`） | 指令源抽象、diff、渲染、内置/agent 源 |
| `session/instruction-state.ts` | 指令状态行、观察/提交、apply、advanceEpoch、at、rewind、preview |
| `session/instruction-entry.ts` | 会话级 `api/<key>` 动态条目 |
| `session/cwd-instructions.ts` | 会话 cwd 自身 AGENTS.md/CLAUDE.md 源及其可发现性 |
| `session/system-prompt.ts` | 默认提示词渲染、条件工具引导语、Code Mode 并行常量 |
| `session/runner/prompt/system.txt`、`plugin/system-prompt/*.txt` | 默认 harness 提示词模板与各模型 override 模板（详见 [系统提示词](open:06-system-prompt)） |
| `plugin/identity.ts`、`tool/plugin/opencode.ts` | `# Your Model` 身份段与 worktree 提示钩子 |
| `session/compaction.ts` | 压缩全部逻辑：触发、摘要、后台预计算、空闲压缩、原生压缩、收缩、估算、天花板 |
| `session/compaction-background.ts` / `compaction-subagents.ts` | 压缩元数据里的后台任务/子代理列表 |
| `session/recent-text.ts` | 保留段与旧消息的文本序列化、1250 字符截断 |
| `session/media-limit.ts` | 学习式媒体数量/字节上限（路由级 + 会话级） |
| `session/usage.ts` | token 归一化、成本、缓存 TTL 探测 |
| `session/context-usage.ts` / `context-usage-classify.ts` | 上下文用量分解、桶分类、provider 实测校准、raw 索引 |
| `session/thinking-signature.ts` | 路由级 `requireSignature` 学习 |
| `session/affinity.ts` | 缓存路由亲和（父/源会话） |
| `session/event.ts`（`schema/session-event.ts`） | 事件定义与发布类型 |
| `session/projector.ts` / `message-updater.ts` | 事件 → 行级投影；压缩、指令、工具、Step 生命周期 |
| `session/session.ts` | Session 门面：prompt、compact、revert、skill、shell 等 |
| `session/inbox.ts` | 输入排队、控制项、投递边界 |
| `session/sql.ts`、数据库迁移 | 表结构（`session_message`、`session_part`、`instruction_state`、`instruction_blob`、`session_inbox` 等） |
| `tool-output.ts` | 工具输出截断、完整输出落盘、7 天清理 |
| `tool/read-filesystem.ts`、`tool/plugin/read.ts` | 读取分页、附近 AGENTS.md 发现注入 |
| `plugin/provider/openai-context-caps.ts` / `claude-context-caps.ts` | provider 窗口/caps 插件 |
| `plugin/optimize.ts` | 模型特化提示词的匹配规则与合并模式（override / append / after-first-line） |
| `instructions/index.ts`、`instructions/builtins.ts`、`instructions/agent.ts` | 指令值增量模型与具体源 |
| `packages/schema/src/config/compaction.ts`、`config/flag.ts` | 配置与 flag 契约 |
| `packages/ai/src/text.ts`、`packages/ai/src/route/client.ts` | `canCompact` / `compact` 原生压缩底层 |
| `specs/v2/session.md` | 会话、Step、指令、压缩、恢复的语义契约 |
| `AGENTS.md`（根） | Session Core 架构约束（各条 `Keep …`） |
:::

## 5. 常见问答

:::card 压缩与估算
- 压缩完成后回到循环顶部重新装配，本质上是全新一轮物理尝试。
- `estimatePrompt` 只从锚点起构建增量；后台摘要通过 `keepID` 保留 anchor 及之后的消息。
:::

:::card 边界与历史
- `"local"` 只读原始 transcript，仅 `compactNatively` 触发用；不直接删旧消息，完整历史用于审计、revert、fork 与模型切换。
- 压缩后指令通知消失，是因为 `advanceEpoch` 更新 `initial_values` 并过滤旧通知。
:::

:::card 系统提示词与恢复
- 系统提示词模板构建期内联，按模型 override / append / after-first-line，再插入 `# Your Model`。
- 溢出压缩只允许一次；换模型后旧会话仍可继续，本地摘要可移植、原生状态按模型 / 凭据重放。
:::

:::detail 常见问答全文
**Q：为什么压缩完成后请求不做一次"立刻重新估算后继续发送"？**
A：runner 在 `compaction.compact` 返回 `completed` 后 `continue` 回到循环顶部，重新 `prepareContext` + `loadContext`（从新边界读历史）再估算并装配请求——本质上就是这个动作，而且是全新的一轮物理尝试。

**Q：为什么 `estimatePrompt` 只从锚点开始构建 base transcript？**
A：锚点报告的 prompt token 数已经包含了 system、tools 与锚点之前的全部历史；只需重新估算锚点自身之外的增量（它的 output/reasoning 以及锚点之后的未测消息）。

**Q：后台摘要只覆盖 anchor 之前，为什么换入后却保留了 anchor 及之后的消息？**
A：`startSummary` 把 `precomputed.keepID` 设为 `anchor.id`，`usePrecomputed` 在结果 metadata 里写入该 `keepID`。压缩消息落地后，`SessionHistory.withRecentText` 从 `keepID` 到压缩行之间重建 `recent` 文本，正好是 anchor 及其后的消息。

**Q：为什么原生 checkpoint 有时在 `"local"` 边界里看不到？**
A：`"local"` 语义就是"读原始 transcript，忽略原生窗口"，目前仅用于 `compactNatively` 的 trigger 机制（需要把原始消息重新交给 provider 生成新的 checkpoint）。上下文用量分析不使用 `"local"`，而是自行筛选边界并识别同一模型的原生窗口。

**Q：为什么不直接删掉旧消息来节省 token？**
A：完整历史用于审计、revert、fork、上下文用量回溯与模型切换（不同模型需要不同窗口）；压缩只是切换活跃窗口的起点。

**Q：为什么指令更新通知在压缩后消失了？**
A：压缩结束时 `advanceEpoch` 把 `current_values` 变成新的 `initial_values`，`history.ts` 过滤 `seq < epoch_start` 的 instructions 通知；新请求的 system 基线里已经是当前值。

**Q：默认系统提示词在哪里加载，如何按模型覆盖？**
A：`system.txt` 与 `plugin/system-prompt/*.txt` 在构建期被 Bun 的 `text` loader 内联为字符串；`baseTranscript` 先用 `SessionSystemPrompt.make(toolNames)` 渲染并注入工具引导（`full_codemode` 时替换并行行），`OptimizePlugin` 钩子按模型 id/family 对 `system[0]` 做 override / append / after-first-line，`IdentityPlugin` 在其后插入 `# Your Model`。逐段分析与完整链路见 [系统提示词](open:06-system-prompt)。

**Q：溢出压缩为什么只允许一次？**
A：一次 overflow 压缩后会在同一逻辑 Step 重建请求；若压缩后仍溢出，说明剩余内容（例如最新一轮过大）无法通过压缩解决，继续重试只会无限循环或消耗成本，因此第二次是终止性失败（错误会通过 `StepFailedError` 落到会话）。

**Q：换模型后旧会话还能继续吗？**
A：能。本地摘要完全可移植；assistant 的 provider 专属状态（加密推理、签名、调用 ID）只在同模型同凭据时重放，否则退化为可读文本或丢弃；原生窗口仅在匹配模型/凭据时作为边界，否则回退到更早的可重放边界。

> 更多症状型排障（溢出、媒体限制、压缩、日志与命令）见 [故障排查](open:reference-06-troubleshooting)。
:::
