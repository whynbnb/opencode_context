---
level: 入门
minutes: 5
summary: 六个层面、请求组成、维护时机与核心术语。
tags: [架构, 术语, 全景]
questions:
  - OpenCode 2.x 的上下文是怎么组成的？
  - 什么时候会触发压缩或维护？
  - 什么是 Boundary、Anchor、Epoch？
source: OpenCode v2.6.7 (adc7011828)
---
# 总览：OpenCode 2.x 的大模型上下文维护机制

:::detail 范围与源码依据
> 本文档基于 `sample/opencode` 源码（OpenCode **v2.6.7**，提交 `adc7011828`）整理，只覆盖 **2.0+ 架构**，不讨论 1.x 及更早版本。所有结论均可在仓库的 `packages/core/src/session/`、`packages/core/src/instructions/`、`packages/ai/src/` 中找到出处。
:::

## 1. 什么是"上下文维护"

:::card 装配（Assembly）
- 每一步（Step）都从持久化历史重新拼出只读请求。
- 决定 `system`、`tools`、`messages` 与 `maxTokens`。
:::

:::card 历史边界（History Boundary）
- 决定从 SQLite 完整 transcript 的哪一条开始读。
- 读出的是"活跃历史"，而不是整段对话。
:::

:::card 指令状态（Instructions）
- AGENTS.md、日期/环境、技能目录等构成指令基线。
- 随环境增量更新，同时不破坏缓存前缀。
:::

:::card 预算与度量（Budget）
- 估算请求有多大、窗口还剩多少。
- 决定为模型输出预留多少 token。
:::

:::card 压缩（Compaction）
- 接近窗口上限或被 provider 拒绝时触发。
- 用摘要或原生 checkpoint 替换旧历史。
:::

:::card 降级与截断（Degradation）
- 处理工具输出过大、媒体超限或不支持。
- 处理流式失败与输出超长，让请求收敛到可发送状态。
:::

:::detail 六个层面与一条原则
一次 LLM 请求的"上下文"并不是一个持续增长的数组，而是**每一步（Step）都从持久化历史重新装配出来的一份只读请求**。在 OpenCode 2.x 中，上下文维护包含六个相互配合的部分：

| 层面 | 解决的问题 | 主要模块 |
| --- | --- | --- |
| 装配（Assembly） | 这一步发给模型的 `system`、`tools`、`messages`、`maxTokens` 到底是什么 | `session/context.ts`、`session/model-request.ts`、`session/runner/to-llm-message.ts` |
| 历史边界（History Boundary） | 从 SQLite 的完整 transcript 中，从哪一条开始读才是"活跃历史" | `session/history.ts` |
| 指令状态（Instructions） | 指令基线（AGENTS.md、日期/环境、技能目录等）如何随环境变化增量更新，同时不破坏缓存前缀 | `session/instruction-state.ts`、`instructions/index.ts` |
| 预算与度量（Budget） | 如何知道请求有多大、窗口还剩多少、输出留多少 | `session/compaction.ts`（`estimatePrompt`/`calculateCeiling`）、`session/context-usage.ts` |
| 压缩（Compaction） | 接近窗口上限或已被 provider 拒绝时，如何用摘要或原生 checkpoint 替换旧历史 | `session/compaction.ts` |
| 降级与截断（Degradation） | 工具输出太大、媒体太大/太多/不支持、流式失败、输出超长时如何收敛 | `tool-output.ts`、`session/model-request.ts`、`session/media-limit.ts`、`session/runner/step.ts` |

设计上有一条贯穿始终的原则：

> **完整 transcript 永远持久化在数据库里，模型看到的只是按规则投影出来的"活跃窗口"。上下文维护不是删除历史，而是决定每一步"读哪些行、怎么渲染、放不下时怎么压缩"。**
:::

## 2. 架构分层

:::card 持久层：SQLite
- 保存完整 transcript、指令状态与未消费的 Inbox 工作。
- 所有维护动作最终都落到数据库中的表与事件。
:::

:::card 事件投影：Bus + SessionEvent
- 压缩、指令更新等都是持久事件。
- 事件经 projector 投影为消息与表状态。
:::

:::card 每步重新装配
- `SessionContext.select` 固定 Agent、模型、工具与指令源。
- `load` 读取活跃历史与初始指令基线，再构造请求。
:::

:::card 逻辑 Step 与物理 Attempt
- 每个 Step 是一次显式的 `llm.stream` 调用。
- 重试、溢出压缩、媒体裁剪与续写都只是同一 Step 的多次尝试。
:::

:::detail 架构分层图与关键特征
```text
                 ┌────────────────────────────────────────────────────────────┐
                 │                      SQLite（持久层）                         │
                 │  session_message(seq, type, data) / session_part / blob_v2  │
                 │  instruction_state / instruction_blob / session_inbox       │
                 └───────────────▲──────────────────────────┬─────────────────┘
                                 │ 事件投影                   │ 历史读取
                 ┌───────────────┴──────────────┐  ┌────────▼──────────────────┐
                 │   Bus + SessionEvent 持久事件  │  │ SessionHistory.entries-    │
                 │   (compaction.ended 等)        │  │ ForRunner / Boundary 过滤   │
                 └───────────────▲──────────────┘  └────────┬──────────────────┘
                                 │                          │
  用户输入/控制项 ──▶ SessionInbox ──▶ SessionRunner.drain   │
                                        │  每 Step 重装      ▼
                                        │        SessionContext.select / load
                                        │          ├─ Agent / Model 解析
                                        │          ├─ 工具快照（按权限与策略）
                                        │          ├─ 指令源读取 + 增量提交
                                        │          └─ 活跃历史 + 初始指令基线
                                        ▼
                              runStep（逻辑步骤）
                                 │  estimatePrompt → 压缩判定（auto）
                                 │  precompute（后台摘要预计算）
                                 │  baseTranscript → ModelRequest.primary（hooks、媒体预算、输出上限）
                                 ▼
                              Step.attempt（一次物理 LLM 调用）
                                 │  llm.stream → 工具并发执行 → ToolOutput.truncate
                                 │  失败分类 → Retry / Compacted / TrimMedia / RequireSignature …
                                 ▼
                              持久化 Step 事件 → 投影回 session_message → 下一 Step 重读
```

关键特征：

1. **每一步都是一次显式的 `llm.stream` 调用**，从重新加载的历史继续；没有常驻内存的工具循环（见 `AGENTS.md` 的 Session Core 约束与 `specs/v2/session.md`）。
2. **一个逻辑 Step 可以包含多次物理尝试（Physical Attempt）**：通用重试、溢出压缩后重放、媒体裁剪、签名重试、输出长度续写等，都不会重新投递用户输入。
3. **所有输入先入 Inbox，再投递为可见消息**；`session_inbox` 只存未消费的工作，投递事件在事务中消费行并插入消息。
4. **压缩也是持久事件**：`session.compaction.started / ended / failed` 经 projector 写入 `session_message`（`type = "compaction"`），历史读取以最近一次 `status = completed` 的压缩行为新的边界。
:::

## 3. 一次请求的上下文来源

:::card 系统提示词
- 基础 harness 提示词按当前工具集注入引导语。
- 随后由钩子做模型特化并插入 `# Your Model`。
- Agent 自定义 `system` 时直接使用其文本。
:::

:::card 指令基线
- 来自 `instruction_state.initial_values` 的渲染结果。
- 按固定顺序拼接，以最大化 prompt cache 复用。
- 压缩前保持稳定，变化会作为更新消息追加。
:::

:::card 历史消息
- 读取最近一次可重放压缩边界之后的记录。
- 经 `toLLMMessages` 转换后进入 `messages`。
- 部分行（如 idle、运行中压缩）会被跳过。
:::

:::card 插件钩子
- `session.context`、`session.model.request` 等可改写请求。
- 可调整 system、messages、tools、options 与 headers。
:::

:::detail LLMRequest 的组成与逐项说明
模型最终收到的 `LLMRequest` 由四块拼成：

```text
┌──────────────────────────── LLMRequest ────────────────────────────┐
│ system:  [0] 基础 harness 提示词 / agent.system                     │
│          [1] # Your Model（IdentityPlugin 注入的模型身份）            │
│          [2] 指令基线（Instructions.join(initial)）                  │
│ tools:   Tool.Snapshot 中过滤后的工具定义（含 Code Mode 目录）        │
│ messages: toLLMMessages(活跃历史)                                   │
│           ├─ 历史 user / synthetic / skill / shell / system …       │
│           ├─ assistant（含 tool-call / tool-result / reasoning）     │
│           ├─ compaction checkpoint（<conversation-checkpoint>…）     │
│           └─ 追加的合成提示（最后一步提示、续写提示等）                 │
│ options: maxTokens（按窗口余量拟合）、generation 参数、缓存 TTL       │
│ http:    session 亲和头（x-session-affinity 等）                    │
└────────────────────────────────────────────────────────────────────┘
```

其中：

- **系统提示词**由 `SessionSystemPrompt.make(toolNames)` 基于 `session/runner/prompt/system.txt` 渲染，并把 `shell`/`write`/`edit` 三条工具引导语注入 `${OPENCODE_TOOL_GUIDANCE}`（v2.6.5 回退了 question 动态引导，具体见 [系统提示词](open:06-system-prompt)）；随后 `session.context` 钩子按模型应用提示词特化（`OptimizePlugin`）、在 `system[1]` 插入 `# Your Model`（`IdentityPlugin`）并在需要时追加 worktree 提示；若 agent 自己定义了 `system`，则直接使用 agent 的文本并跳过模型特化。逐段分析与完整加载链路见 [系统提示词](open:06-system-prompt)。
- **指令基线**是"初始指令值"在每步开头的渲染结果，存放于 `instruction_state.initial_values`，按固定顺序拼接，以最大化 prompt cache 复用。
- **历史消息**是 `SessionHistory.entriesForRunner` 在"最近一次可重放压缩边界"之后读出的行，经 `toLLMMessages` 转换；某些行（`agent-switched`、`idle`、运行中的 compaction、后台 shell 的占位记录等）会被直接跳过。
- **请求前后还有插件钩子**：`session.context`、`session.model.request`、`session.http.request/response`、`session.retry` 等可以改写 system、messages、tools、options、headers（`model-request.ts`）。
:::

## 4. 触发"维护动作"的时机

:::card 每个 Step 开始前
- 重新 `select` + `load`，提交指令增量。
- 估算 prompt 并尝试 **auto 压缩**。
- 通过检查后启动后台摘要预计算 `precompute`。
:::

:::card 流开始后、产生持久输出前
- 报 `ContextOverflow` / `PayloadTooLarge`：overflow 压缩并重建同一 Step。
- `MediaLimit`：收紧媒体预算、裁剪旧媒体后重试。
- `InvalidReasoning`：路由级记住并重试。
:::

:::card 会话空闲或下一输入前
- Step 结束且会话即将空闲时触发空闲摘要。
- 下一条用户输入提升前，尝试直接换入已就绪的空闲摘要。
:::

:::card 手动与工具相关
- 用户执行 `/compact` 触发手动压缩。
- 工具输出超过 2000 行 / 50 KiB 时首尾各半截断，完整内容落盘。
- 工具输出进入历史后按 provider 真实 token 校准统计。
:::

:::detail 维护时机与对应源码位置
| 时机 | 动作 | 位置 |
| --- | --- | --- |
| 每个 Step 开始前 | 重新 `select` + `load`；提交指令增量；估算 prompt 并尝试 **auto 压缩** | `runner/llm.ts` `runStep`、`prepareContext` |
| 每个 Step 开始前（通过检查后） | 启动**后台摘要预计算** `precompute` | `runner/llm.ts` `runStep` |
| 流开始后、产生任何持久输出之前 | provider 报 `ContextOverflow`/`PayloadTooLarge` → **overflow 压缩并重建同一 Step** | `runner/step.ts` → `compaction.compact({reason:"overflow"})` |
| 同上 | `MediaLimit`/`PayloadTooLarge` → 收紧媒体预算、裁剪旧媒体后重试 | `media-limit.ts`、`model-request.ts` `boundMedia` |
| 同上 | `InvalidReasoning`（空签名）→ 路由级记住并重试 | `thinking-signature.ts` |
| Step 结束且会话即将空闲 | `precompute(..., { idle })`；满足条件时注册空闲摘要定时器 | `runner/llm.ts`、`compaction.ts` |
| 下一条用户输入被提升前 | `compaction.resume` 尝试直接换入已就绪的空闲摘要 | `runner/llm.ts` `advanceToStep` |
| 用户执行 `/compact` | Inbox 控制项 → 手动压缩，结果投射为 compaction 消息 | `session.ts` `compact`、`runner/llm.ts` |
| 每个工具调用完成时 | `ToolOutput.truncate` 超过 2000 行 / 50 KiB 时首尾各半截断，完整内容落盘保留 | `runner/step.ts`、`tool-output.ts` |
| 工具输出进入历史后 | 上下文使用统计按 provider 真实 token 自动校准 | `session/context-usage.ts` |
:::

## 5. 关键术语

:::card Step / Physical Attempt / Turn
- **Step**：一次逻辑模型调用，每步都从重读历史开始。
- **Physical Attempt**：同一 Step 因重试或恢复产生的物理调用。
- **Turn**：保留给从 prompt 提升到会话即将空闲的助手回合。
:::

:::card Boundary（历史边界）
- `"latest"`：本地摘要与原生窗口都作为边界。
- `"local"`：只看本地摘要，读原始 transcript。
- `{ ref, credentialID }`：原生 checkpoint 仅在目标模型与凭据可重放时作为边界。
:::

:::card Anchor 与 Checkpoint
- **Anchor**：当前 provider 最近一条带 `tokens` 且无错误的 assistant 消息，提供实测值。
- 其后新增消息用字符估算，二者之和构成请求大小估计。
- **Checkpoint**：一次已完成压缩写入的消息，含摘要与可选 `<recent-context>`，或原生 `native.messages`。
:::

:::card Epoch 与 Native Compaction
- **Epoch**：指令纪元；压缩后纪元起点推进到压缩事件序号，当前指令值成为新基线。
- **Native Compaction**：由 provider 自己完成的压缩，只能被生成它的模型与凭据重放。
:::

:::detail 术语的完整定义
- **Step / Physical Attempt**：一个 Step 是一次逻辑模型调用，可以因为重试/恢复产生多次物理尝试。每一步都从重读历史开始。
- **Turn**：文档避免用 "turn" 指单次调用；在 2.x 中保留给"从 prompt 提升到会话即将会话空闲"的助手回合。
- **Boundary**：历史读取边界，有三种形态：
  - `"latest"`：本地摘要与原生窗口都作为边界（模型无关读取，如 UI 上下文预览）。
  - `"local"`：只把本地摘要当作边界，不看原生 checkpoint（读"原始 transcript"）。
  - `{ ref, credentialID }`：原生 checkpoint 仅当目标模型与凭据能重放它时才作为边界（runner 主请求）。
- **Anchor（锚点）**：最近一条由**当前 provider** 产生、带 `tokens` 且无错误的 assistant 消息。它报告的 prompt token 数是"实测值"，其后新增的消息用字符估算，二者之和构成当前请求大小估计。
- **Checkpoint**：一次已完成压缩写入的消息。摘要式 checkpoint 包含 `<summary>` 与可选的 `<recent-context>`；原生 checkpoint 包含 provider 生成的替换窗口 `native.messages`。
- **Epoch**：指令纪元。一次压缩完成后，纪元起点推进到压缩事件序号，当前指令值成为新的"初始基线"，此后请求不再重放压缩前的指令更新通知。
- **Native Compaction**：由 provider 自己完成的压缩（如 Anthropic / OpenAI 的原生上下文管理），替换窗口只能被生成它的模型与凭据重放。
:::

## 6. 本章源码索引

:::detail 源码位置
| 主题 | 文件 |
| --- | --- |
| 装配入口 | `packages/core/src/session/context.ts` |
| 历史读取 | `packages/core/src/session/history.ts` |
| 模型请求构造 | `packages/core/src/session/model-request.ts`、`runner/to-llm-message.ts` |
| 执行与恢复 | `packages/core/src/session/runner/llm.ts`、`runner/step.ts`、`runner/retry.ts` |
| 压缩 | `packages/core/src/session/compaction.ts`、`compaction-background.ts`、`compaction-subagents.ts` |
| 指令 | `packages/core/src/session/instruction-state.ts`、`instruction-entry.ts`、`packages/core/src/instructions/*` |
| 系统提示词 | `packages/core/src/session/system-prompt.ts`、`session/runner/prompt/system.txt`、`plugin/optimize.ts`、`plugin/system-prompt/*.txt`、`plugin/identity.ts` |
| 预算与度量 | `packages/core/src/session/compaction.ts`（`estimatePrompt` 等）、`session/context-usage.ts` |
| 截断与媒体 | `packages/core/src/tool-output.ts`、`session/media-limit.ts`、`packages/core/src/session/runner/*` |
| 语义规范 | `specs/v2/session.md`、仓库根 `AGENTS.md` 的 Session Core 节 |
:::
