---
level: 进阶
minutes: 6
summary: 配置项、Flags、事件、计费、HTTP 接口与排障。
tags: [配置, Flags, 事件, 排障]
questions:
  - compaction.buffer 怎么设？
  - 有哪些实验性 flag 影响上下文？
  - 上下文出问题时看哪里？
source: OpenCode v2.6.4 (a448ad5c1c)
---
# 配置、Flags、事件与可观测性

:::detail 范围与源码依据
> 对应源码：`packages/schema/src/config/compaction.ts`、`packages/schema/src/config/flag.ts`、`packages/schema/src/config/media.ts`、`packages/core/src/config/normalize.ts`、`packages/core/src/config/plugin/observers.ts`、`packages/schema/src/session-event.ts`、`packages/core/src/session/usage.ts`、`packages/core/src/session/context-usage.ts`、`packages/server/src/handlers/session.ts`、`packages/core/src/session/event.ts`

本章只讲影响上下文的配置与观测；全部可配置项、默认值与调优配方见 [可配置项全景](open:config-01-overview) 与 [配置配方](open:config-02-examples)。
:::

## 1. 配置项

:::card compaction 配置
- `auto`、`background`（默认 true）、`keep.tokens`（默认 15_000）、`buffer`（默认 15%，至少 16k）。
- 旧字段 `preserve_recent_tokens` 归一化为 `keep.tokens`，`reserved` 归一化为 `buffer`。
- 服务默认 `{ auto: true, keep: 15_000, background: true }`，配置或插件变化后 `reload` 重建。
:::

:::card 其他相关配置
- `tool_output.max_lines` / `max_bytes` 覆盖 2000 行 / 50 KiB 默认值。
- `media.*` 控制入库图片规范化；模型 `cache.ttl` 与 `limit.*` 影响缓存与窗口预算。
- provider `compaction.type` 选择 `"summary"` 或 `"native"`。
:::

:::detail compaction 配置与其他配置项
### 1.1 `compaction`（`packages/schema/src/config/compaction.ts`）

```ts
class Info {
  auto?: boolean
  background?: boolean          // 默认 true。接近阈值时后台预写摘要；从未被使用的摘要仍然计费
  keep?: { tokens?: number }    // 摘要旁原样保留的 token 数（默认 15_000）
  buffer?: string | number      // "1%"–"99%" 的窗口占比，或 token 数；默认 15% 且至少 16k
}
```

`buffer` 语义（schema 描述）："Room kept free below the model's context window before automatic compaction, as a share of the window from 1% to 99%, such as `20%` to compact at 80% full. A token count is also accepted."

兼容与归一化（`config/normalize.ts`）：

- 旧字段 `compaction.preserve_recent_tokens` → `keep.tokens`；
- 旧字段 `compaction.reserved` → `buffer`；
- 两者并存时 `prefer(legacy, native, path, diagnostics)` 选择并产生诊断；
- 字符串百分比由正则 `^([1-9]\d?(\.\d+)?)%$` 校验；
- 不合法的 `keep` 形状会产生诊断并忽略。

生效路径（`config/plugin/observers.ts` 的 `compaction` observer）：

```ts
compaction.transform(editor => {
  for entry in layers(loaded.entries, "compaction"):
      editor.configure({ auto?, background?, buffer?, keep: keep.tokens? })
})
```

`SessionCompaction` 是带 `State.Transformable` 的服务：`transform` 注册可重放的同步编辑，`reload` 在配置/插件变化后失效并重建状态；默认值为 `{ auto: true, keep: 15_000, background: true }`。

### 1.2 其他相关配置

| 配置 | 影响 |
| --- | --- |
| `tool_output.max_lines` / `max_bytes` | 覆盖 `ToolOutput` 的 2000 行 / 50 KiB 默认值 |
| `media.auto_resize` / `max_width` / `max_height` / `max_base64_bytes` | 入库图片规范化（由 Image 服务执行） |
| 模型 `cache.ttl`（provider/model 配置） | 传给 `ai.request`，并被 `idleWindow` / `cacheLifetime` 使用 |
| 模型 `limit.input` / `limit.context` / `limit.output` | 窗口与输出预算 |
| provider `compaction: { type: "summary" | "native" }` | 选择压缩机制 |
| `experimental.*` flags | 见下节 |
:::

## 2. 特性 Flags

:::card Flags 读取与默认
- 通过 `Flag.enabled("<key>")` 读取；本地 / dev 构建默认开启非 `optInOnly` flag，发布版默认关闭。
:::

:::card 上下文相关 Flag
- `compaction_jobs`、`media_blob`、`full_codemode`、`codemode_repl`、`codemode_agents` 为非 opt-in。
- `idle_compaction` 与 `env_secrets` 为 opt-in-only；`opencode_api` 仅本地可用。
:::

:::detail Flags 注册表与默认规则
来自 `packages/schema/src/config/flag.ts`，读取方式 `Flag.enabled("<key>")`；本地/dev 构建默认开启非 `optInOnly` 的 flag，发布版默认关闭（规则见根 `AGENTS.md`）。与上下文直接相关的：

| Flag | 默认 | 作用 |
| --- | --- | --- |
| `compaction_jobs` | 非 opt-in | 在压缩检查点中列出会话的子代理（含 session ID）与运行中的后台任务（`<subagents>` / `<background-work>`） |
| `idle_compaction` | **opt-in-only**（任何构建都默认关闭，需 `OPENCODE_FLAGS=idle_compaction` 或 `experimental.idle_compaction: true`） | 为输入 ≥200k token 的空闲会话在 prompt cache 过期前预写摘要，冷恢复时换入 |
| `media_blob` | 非 opt-in | 媒体去重存入 blob 表；开启 `attachmentPaths`，请求通过只读路径名引用粘贴附件 |
| `full_codemode` | 非 opt-in | 完整 Code Mode（`execute` 工具、并行提示替换、工具集折叠） |
| `codemode_repl` | 非 opt-in | Code Mode REPL 跨调用保持顶层声明；会话上下文出现重置提示 synthetic |
| `codemode_agents` | 非 opt-in | 允许 Code Mode 使用 `agent()` / `llm()` 子调用；可能启用 `OUTPUT_TOOL` 结束回合 |
| `opencode_api` | local-only | `opencode://` API 访问（非本地环境不可用） |
| `env_secrets` | opt-in-only | 环境密钥注入与输出擦除，`core/secrets` 指令源 |
:::

## 3. 持久事件

:::card 压缩事件
- `started` / `ended` / `failed` 为 durable；`delta` 为 ephemeral 仅实时 UI。
- `ended` 完成压缩消息并成为新历史边界，同时推进指令纪元。
:::

:::card 其他上下文事件
- `instructions.updated` 产生 `system` 更新；`synthetic` 以 `user` 消息进入历史。
- `step.*`、`tool.*`、`retry.scheduled`、`usage.recorded`、`revert.*`、`skill.activated` 等事件驱动投影与记账。
:::

:::card 流事件与持久化
- 文本、推理、工具事件映射为 `session.*`，usage / finish 由 `session.step.ended` 承载。
- 只有 durable 事件投影进 `session_message`；ephemeral delta 只服务实时 UI。
:::

:::detail 事件 schema、投影与流事件
### 3.1 压缩相关（`packages/schema/src/session-event.ts`）

| 事件 | 性质 | 载荷要点 | 投影效果 |
| --- | --- | --- | --- |
| `session.compaction.started` | durable | `reason: "auto" \| "manual"`, `inputID?` | 追加/更新 `compaction` 消息（`status: "running"`） |
| `session.compaction.delta` | ephemeral | `text` | 仅实时流，不重放（UI 显示生成进度） |
| `session.compaction.ended` | durable | `reason`, `model`, `credentialID`, `native?`, `text`, `cost?`, `tokens?`（重复 usage 数字，因为 `session.usage.recorded` 不发给客户端） | 完成 `compaction` 消息（`status: "completed"`，含 metadata：`keepID`、`subagents`、`background` 等）→ 成为新历史边界；同时推进指令纪元 |
| `session.compaction.failed` | durable | `reason`, `error`, `inputID?`, `cost?`, `tokens?` | 将 running 行改为 failed 或追加失败行；不改变边界 |

### 3.2 其他与上下文相关的事件

| 事件 | 性质 | 作用 |
| --- | --- | --- |
| `session.instructions.updated` | durable | `{ sessionID, delta (key→hash\|"removed"), text? }`；初始同步带 metadata `instructions.initial` 且无 text；后续变化产生 `system` 更新消息 |
| `session.synthetic` | durable | 合成输入（续写提示、空闲钩子、背景结果等），进入历史为 `user` 角色消息 |
| `session.step.started / ended / failed` | durable | 助手消息生命周期与 `tokens` / `cost` / `finish` / `native`；`Step.Ended` 的 usage 用于 `applyUsage` 与会话用量 |
| `session.tool.called / success / failed` | durable | 工具调用与结果落入 assistant 内容块 |
| `session.retry.scheduled` | durable | 重试退避状态（`attempt`, `at`, `error`） |
| `session.usage.recorded` | durable（不进客户端） | 记账来源 `title` / `compaction` / `generate` 的用量；会话总计与统计的权威来源 |
| `session.revert.staged / cleared / committed` | durable | 提交时删除边界及之后的消息、inbox 行，并 `InstructionState.rewind` |
| `session.model.selected` / `agent.selected` / `session.moved` | durable | 产生 `model-switched` / `agent-switched` / `location-switched` 消息（前两者通常不进入模型上下文） |
| `session.skill.activated` | durable | 激活技能正文进入历史（`skill` 消息，转成 user 消息） |

### 3.3 流式事件与持久化

`publisher`（`runner/publish-stream-event.ts`）把 provider 流事件映射为：

- 文本：`session.text.started` / `session.text.delta`（ephemeral）/ `session.text.ended`（耐久，带 `native`）；
- 推理：`session.reasoning.started` / `delta` / `ended`；
- 工具：`session.tool.input.started/delta/ended`、`session.tool.called`（含 `input`、`executed`、`native`）、`session.tool.success/failed`；
- usage 与 finish：`session.step.ended`。

只有耐久事件会投影进 `session_message`；ephemeral 的 delta 只服务实时 UI，不参与历史读取。
:::

## 4. 用量与成本记账

:::card token 归一化
- `tokens(usage)` 区分非缓存输入、可见输出、推理与 cache read / write。
- `contextSizedTokens` 按 provider 报告的 `contextTokens` 调整 input 与 cache 比例。
:::

:::card 成本与计费
- 目录价格按 context 大小选 tier，取 `size < context` 的最高档，否则基础价；provider 来源成本优先。
- 每次模型调用结束即记账，失败的压缩也计费；另发布 `session.usage.recorded`。
:::

:::detail 用量、成本与计费语义
`session/usage.ts`：

```ts
tokens(usage) = {
  input:    非缓存输入 token (nonCachedInputTokens)
  output:   可见输出 token (Usage.visibleOutputTokens)
  reasoning: 推理 token
  cache:    { read, write }
}

record(usage, costs):
  billed = tokens(usage)
  contextTokens = usage.contextTokens
  tokens = contextSizedTokens(billed, contextTokens)
    // 若 provider 报告的 contextTokens 与 billed 的 prompt 总和不同：
    //   更大：差额并入 input
    //   更小：按比例缩放 cache.read / cache.write，余数归 input
  cost = usage.cost?.source == "provider" ? 权威美元值 : calculateCost(costs, billed, contextTokens)
         // 目录价格按 context 大小选择 tier：取 size < context 的最高档，否则非 tier 基础价
```

- 每条 assistant 消息持久化的 `tokens` 就是 `record(...).tokens`；`estimatePrompt` 用它作"实测锚点"。
- 压缩（含后台摘要的多次调用、失败/中断调用）、标题生成、generate 都会发布 `session.usage.recorded` 并计入会话累计；`compaction.ended/failed` 事件自身也携带本次压缩的 `cost/tokens` 供客户端显示。
- `SessionCompaction.spent` 的语义："每次模型调用一结束就记账，因此失败的压缩也被计费；压缩消息显示所有调用的总和；同一会话不会同时跑两次压缩，后台摘要保留自己的合计直到被某次压缩换入。"
:::

## 5. 可观测性

:::card 观测 HTTP 接口
- `session.contextUsage`：窗口、桶分解、最近最多 200 步、cache 与媒体统计。
- `session.contextRaw`：按 provider wire 顺序的轻量片段索引；`session.context`：活跃历史原始视图。
- `GET /api/experimental/flag` 返回 5 个 UI 标志状态；`compacted` / `compactionCount` / `throughSeq` 标明当前边界。
:::

:::card 日志与 Span
- `runStep` / `attempt` 标注 `gen_ai.*`、`opencode.*` 与 `error.type`。
- 关注后台压缩 replaced / discarded / failed 及媒体、超长、空签名等拒绝日志。
:::

:::card 典型排障入口
- 上下文异常大：看 `session.contextUsage` 的 `buckets`、`steps` 与实测差距。
- 压缩慢或频繁失败：检查 `background`、丢弃 / 替换日志与 `deliver` 收缩日志。
- 缓存命中差或指令未更新：看 `cache.misses`、模型 / 凭据切换与 `session.instructions.updated`。
:::

:::detail HTTP 接口、日志 Span 与排障路径
### 5.1 HTTP 接口

| 路由 | 实现 | 返回 |
| --- | --- | --- |
| `session.contextUsage` | `SessionContextUsage.get({ sessionID, topItems?, includeText? })` | 窗口限制、实测/估算总量、按桶分解、最近最多 200 步的 prompt 历史、cache 统计（含 misses）、媒体统计、system/tools 明细、prompt 来源（live/estimated） |
| `session.contextRaw` | `SessionContextUsage.raw({ sessionID, includePrompt? })` | 按 provider wire 顺序的轻量片段索引（system / tools / messages 各片段的类别、标题、字符、token、累计偏移；可选原文） |
| `session.context` | `session.context(sessionID)` | 当前活跃历史的原始视图（`SessionContext` 相关） |
| `GET /api/experimental/flag` | `ConfigFlag.ui` 列出的 5 个 UI 标志（`full_codemode`、`mcp_apps`、`env_secrets`、`sidebar_multi_select`、`no_project`）的启用状态 | UI 可据此调整展示（不是完整注册表） |

`compacted` / `compactionCount` / `throughSeq` 让客户端知道当前展示的是哪个压缩边界之后的窗口。

### 5.2 日志与 Span

- `runStep` / `attempt` 在跨度上标注 `gen_ai.provider.name`、`gen_ai.request.model`、`gen_ai.agent.name`、`opencode.retry.attempt`、`opencode.llm.first_output_ms`、`gen_ai.response.finish_reasons`、`gen_ai.usage.*`（输入/输出/cache_read/cache_creation token）、`opencode.usage.cost_usd`、`error.type`。
- `SessionCompaction.background` 跨度标注 `session.id`、`compaction.keep_id`；`usePrecomputed` 标注 `compaction.background.pending`、`wait_ms`、`failed`。
- 值得关注的日志：
  - `"background compaction replaced"`（reason: `history changed` / `failed` / `fell behind`）；
  - `"background compaction discarded"`（reason: `native compaction` / `history changed` / `tail too long`）；
  - `"background compaction failed"`（带 keepID 与 cause）；
  - `"provider rejected request media; trimming older media and retrying"`；
  - `"provider rejected the request as too long; compacting"`；
  - `"provider rejected thinking with an empty signature; requiring signatures"`；
  - `"failed to save full tool output"`（落盘失败，工具结果仍返回截断预览）。

### 5.3 典型排障路径

| 症状 | 首先查看 |
| --- | --- |
| 上下文莫名很大 | `session.contextUsage` 的 `buckets` 与 `steps`；看 `primary` 是哪个桶、`estimatedTotal` 与 `window.measured` 的差距 |
| 压缩很慢/总是等摘要 | 是否开启了 `background`；是否有 `background compaction discarded/replaced` 日志；`tail too long` 说明尾部占比超过 40% |
| 压缩频繁被拒 | `deliver` 的收缩日志：`ContextOverflow` 会按 0.85→0.35 递减目标；`PayloadTooLarge` 会把请求文本化 |
| 压缩失败 | 看失败消息：模板不匹配（NUDGE 后仍缺标题）、输出 token 上限、内容过滤、`cannot be reduced further without losing the latest exchange or checkpoint` |
| 媒体反复被拒 | `MediaLimit` 学习值是否被压缩清空；错误文本是否包含 `per turn/per message`（决定作用域是会话还是路由） |
| 缓存命中不佳 | `cache.misses`、`cacheRead / prompt`；检查是否频繁切换模型/凭据、媒体切割点是否频繁移动、是否手动频繁压缩 |
| 指令没更新 | 检查指令源是否处于 `Unavailable`（初始同步会阻塞、已有基线会保留旧值）；`session.instructions.updated` 事件以及 `instruction_state` 的 `through_seq` / `epoch_start` |
:::

## 6. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| 压缩配置 schema | `packages/schema/src/config/compaction.ts` |
| 配置归一化（legacy → 当前字段） | `packages/core/src/config/normalize.ts` L410–446 |
| 配置 → 服务热更新 | `packages/core/src/config/plugin/observers.ts`（compaction / toolOutput / media observer） |
| Flags 注册表与 opt-in / local-only | `packages/schema/src/config/flag.ts` |
| 事件 schema | `packages/schema/src/session-event.ts` L613–662 及同文件其他命名空间 |
| 用量与成本 | `packages/core/src/session/usage.ts` |
| 上下文用量 | `packages/core/src/session/context-usage.ts` |
| HTTP handler | `packages/server/src/handlers/session.ts`（`session.contextUsage`、`session.contextRaw`、`session.context`） |
| 流事件发布 | `packages/core/src/session/runner/publish-stream-event.ts` |
| 投影 | `packages/core/src/session/projector.ts`、`message-updater.ts` |
:::
