---
level: 进阶
minutes: 7
summary: select/load 如何拼出 System、指令、工具与消息，以及输出预算。
tags: [System, Tools, 装配, 输出上限]
questions:
  - 每一步发给模型的请求到底包含什么？
  - AGENTS.md 和系统提示按什么顺序拼接？
  - maxTokens 是怎么算出来的？
source: OpenCode v2.6.7 (adc7011828)
---
# 请求解剖：System、Tools 与 Messages 如何装配

:::detail 范围与源码依据
> 对应源码：`packages/core/src/session/context.ts`、`session/model-request.ts`、`session/runner/to-llm-message.ts`、`session/system-prompt.ts`、`session/runner/prompt/system.txt`、`codemode/*`
:::

## 1. 两阶段装配：`select` 与 `load`

:::card 两阶段装配
- `select`（Location 级、较便宜）固定 agent、指令源与工具快照。
- `load`（较贵）解析模型，并在同一事务读历史与指令基线。
- 标题生成、用量预览等辅助操作只需解析自己需要的能力。
:::

:::card 模型与标题选择
- 主模型依次尝试 `session.model`、agent 模型、上次模型与 fallback。
- 显式指定的模型不可用时直接报错，不落到后续候选。
- 标题生成刻意避开持久推理，优先低档位或 small 模型。
:::

:::card 附件稳定路径
- `media_blob` 开启时为粘贴附件生成稳定只读路径。
- 同一历史每步映射一致，让 runner、压缩与 generate 共享缓存前缀。
:::

:::detail select 与 load 的完整流程
`SessionContext` 把"一次请求需要什么"拆成两个阶段，目的是让"辅助操作"（标题生成、上下文用量预览、手动压缩预览等）只解析自己需要的能力，而不必完整加载历史：

```ts
// 阶段一（Location 级、较便宜）：固定 Session、agent、指令源集合与工具快照
select(sessionID):
  session      = store.get(sessionID)
  mcpTools.flush()                                   // 等 MCP 工具列表稳定
  agent        = agents.select(session.agent)
  policy       = Permission.Policy.fromRules(agent.permissions, session.permissions)

  selectedModel = models.select(session, catalog)
  mode          = { full: fullCodeMode && codeModeAvailable(policy),
                    agents: codemode_agents,
                    ...(full && replFlag ? { repl: true,
                          ...(session.parentID != undefined ? { subagent: true } : {}) } : {}) }

  available = modelTools({ model, websearch, fullCodeMode })   // 按模型/能力隐藏工具
  if isActionDenied(policy, "subagent") || SubagentDepth.reached(session, store, config) != undefined:
      available.hidden.add("subagent")               // 无权限或达到子代理深度后不再提供 subagent
  tools = registry.snapshot(policy, { mode, services, api, agents, tools: available })

  cwd = sessionCwd.current(session.id)
  loaded = parallel-load(
    InstructionBuiltIns:  日期 + <env> 块（含 cwd，可选 machine）
    SessionCwdInstructions: 工作目录自身的 AGENTS.md / CLAUDE.md（非本地环境向上找）
    EnvSecretInstructions:  环境密钥使用说明
    InstructionDiscovery:   项目/用户级指令发现
    SkillInstructions:      技能目录与指引（受 policy 过滤）
    ReferenceInstructions:  引用源说明
    McpInstructions:        MCP 使用说明
    MachineInstructions:    配对机器说明
    InstructionEntry.load: 会话级 `api/<key>` 动态指令条目
  )

  initialSources = Instructions.combine([
     CodeMode 目录说明, CodeMode Agents 说明, MCP 说明, References 说明, Skills 说明,
     Machines 说明, Discovery 指令, BuiltIns(日期/环境), Cwd 指令, Secrets 说明,
     InstructionEntry 动态条目,
     AgentInstructions(agent)            // 永远放最后：切换 agent 时只改尾部，前面的前缀保持可缓存
  ])
  return { session, agent, instructions: initialSources, tools, replModeKey? }

// 阶段二（较贵）：解析模型并读取活跃历史 + 指令基线
load(selection):
  model    = resolveModel(selection.session, { kind: "primary", agent })
             // = models.resolve(...) 再经 ThinkingSignature.apply 打补丁
  history  = SessionHistory.entriesForRunner(db, session.id, selection.instructions, model)
             // 在同一事务里：读消息条目 + 渲染指令初始基线
  messages = history.entries.map(e => e.message)
  return { session, agent, model, initial: history.initial, messages, tools,
           attachmentPaths: SessionBlob.attachmentPaths(blobs, messages) }  // media_blob 开启时
```

补充细节：

- **`select` 会校验 Location**：当 `session.location.directory / workspaceID` 与当前 Location 不一致时直接中断，表明该 Session 已移动到别处。
- **模型候选**：`SessionRunnerModel.select` 依次尝试 `session.model`、agent 的 `model`、上次运行用过的模型（`store.lastModel`）、最后是 resolver 的 fallback。若 `session.model` 已指定但模型不在目录里（例如带 `experimental.identity` 的 provider 尚未登录），它会尝试取 identity token，失败则抛授权错误（`Integration.AuthorizationError`），否则抛 `ModelUnavailableError`，不会再落到后面的候选。
- **标题生成**的模型选择（`selectTitle`）会刻意避开持久推理：若 session 使用 `persistent` 变体则退化为普通变体；优先选 `title` agent 的模型、provider 的 small 模型或更低推理档位（`none`/`minimal`/`low`，且 `low` 只在排序低于当前选择时使用）。
- **`attachmentPaths`** 在 `media_blob` 开启且 BlobStore 支持时，给每个粘贴附件一个稳定的只读路径；由于同一历史每步得到同样的路径映射，runner、压缩请求与 generate 共享可缓存的相同前缀。
:::

## 2. System 提示词

:::card 两段 system
- 第一段来自 agent 自定义 `system`，否则由基础 harness 模板渲染。
- 第二段是固定顺序拼接的指令基线。
- 基础提示词只取决于工具名集合，字节稳定、利于缓存。
:::

:::card 工具引导与模型特化
- `shell`、`write`、`edit` 按当前工具集注入引导语；v2.6.5 起不再为 `question` 注入动态引导。
- Code Mode 开启且存在 `execute` 时替换并行工具调用提示。
- `session.context` 钩子按模型特化并插入模型身份段。
:::

:::card 指令基线
- 来自 `instruction_state.initial_values`，各源按固定顺序拼接。
- 压缩（epoch 推进）前保持稳定；运行期变化追加为更新消息。
:::

:::detail System 提示词与指令基线
### 2.1 基础 harness 提示词

`SessionModelRequest.baseTranscript` 构造两个 `SystemPart`：

```ts
system = [
  SystemPart( agent.system ? agent.system
                           : SessionSystemPrompt.make(tools.definitions.map(t => t.name)) ),
  SystemPart( Instructions.join(initial), metadata: { experimental: { instructions: initial } } )
].filter(part => part.text.length > 0)
```

`SessionSystemPrompt.render` 读取 `runner/prompt/system.txt`，并根据**当前存在的工具**追加引导语到 `${OPENCODE_TOOL_GUIDANCE}` 占位符：

| 工具存在 | 追加的引导语（要点） |
| --- | --- |
| `shell` | 优先专用工具、回退 shell；不要用 `echo "====";` 这类分隔符串联命令 |
| `write` | 用 write 创建/整体替换，局部修改优先 edit |
| `edit` | 解释 `oldString`/`newString`、唯一匹配、`replaceAll` |

此外，当 `full_codemode` 开启且工具集中存在 `execute` 时，`model-request.ts` 会把系统提示中的"并行工具调用"一行替换成 Code Mode 并行提示（`CODEMODE_PARALLEL_LINE`），告诉模型每次 `execute` 都是一整个模型回合，应在一个脚本里批量完成。

上面只是 `baseTranscript` 产出的原始两段。`SessionModelRequest.prepare` 触发 `session.context` 钩子时，`OptimizePlugin` 会按模型把 `system[0]` 替换或追加为模型特化提示词，`IdentityPlugin` 在 `system[0]` 之后插入 `# Your Model`（原指令基线后移为 `system[2]`），本地环境下还可能向末尾追加 worktree 提示。v2.6.5（`5f11fd99a1`）回退了 `question` 的动态引导，`render()` 只保留 `shell`/`write`/`edit` 三条。默认提示词的逐段分析、模型匹配规则与完整加载链见 [系统提示词](open:06-system-prompt)。

> 注意：基础提示词只取决于**工具名集合**（以及 `full_codemode` 开关），同一组工具的所有会话得到完全相同的字节，这使它成为最稳定的 prompt-cache 前缀。

### 2.2 指令基线（第二段 system）

`Instructions.join(initial)` 把 `instruction_state.initial_values` 中每个源按 `select` 时的顺序渲染并 `\n\n` 拼接。渲染规则（`Instructions.renderInitial`）：源存在且有值才输出；`initial` 渲染器返回 `undefined` 的源被跳过。各来源的值都是规范化 JSON（canonical JSON），内容寻址存储于 `instruction_blob`。

这部分在每步开头都会出现，且**在一次压缩（epoch 推进）之前保持稳定**；运行期间发生变化的源不会修改这段基线，而是以"指令更新"的系统消息追加到历史（见「指令系统」一章）。
:::

## 3. 工具快照

:::card 影响快照的因素
- 权限策略与模型工具能力共同裁剪工具集。
- Code Mode 决定暴露原始工具还是只暴露 `execute`。
- 子代理深度、MCP 状态与本地 `opencode://` API 也会影响。
:::

:::card 钩子与工具定义
- 定义深拷贝后交给各 `session.*` 钩子，可按 key 改名或改 schema。
- 钩子返回的定义按对象身份再按名称映射回真实工具。
- 凭空发明的定义被丢弃，发给 provider 的定义都来自 hooked Map。
:::

:::detail 工具快照与钩子细节
`select` 通过 `Tool.registry.snapshot(policy, options)` 生成 `Tool.Snapshot`（包含 `definitions` 和 `execute`）。影响快照的因素：

1. **权限策略**：agent 权限 + session 级权限；
2. **模型工具策略** `modelTools({ model, websearch, fullCodeMode })`：按模型是否支持 websearch 等能力裁剪；
3. **Code Mode**：`full_codemode`、`codemode_repl`、`codemode_agents` 决定直接暴露原始工具还是只暴露 `execute`（REPL 模式还会带 `replModeKey`）；
4. **子代理深度**：`SubagentDepth.reached` 达到上限后隐藏 `subagent`；
5. **MCP**：`mcpTools.flush()` 后再快照，MCP 工具按策略进入工具集；
6. **`opencode://` API**：仅在本地环境且 `opencode_api` flag 开启时启用 Code Mode 的 `opencode://` API 服务，否则禁用/不可用。

请求准备阶段，`SessionModelRequest.prepare` 还会：

- 对定义做深拷贝后交给钩子（`session.context` / `session.compaction` / `session.generate` / `session.title`），钩子可按 key 重命名或改动 schema；
- 以对象身份（其次按名称）把钩子返回的定义映射回真实工具，钩子"凭空发明"的定义会被丢弃；
- 发给 provider 的工具定义统一来自这个 `hooked` Map。
:::

## 4. 消息列表

:::card 逐条转换消息
- `baseTranscript` 逐条调用 `toLLMMessages` 以保留每条消息 `metadata`。
- 转换后 id 不变时把原始 metadata 带回，仅钩子可见。
- `metadataKey` 取模型 API 或 provider，用于挂回原生元数据。
:::

:::detail 消息列表的逐条转换
`baseTranscript` 将 `loaded.messages` 逐条交给 `toLLMMessages`（逐条转换，以便保留消息 `metadata` 供钩子读取）：

```ts
messages = input.messages.flatMap(message =>
  toLLMMessages([message], model.ref, metadataKey, attachmentPaths, credentialID)
    // 若转换结果 id 仍等于原消息 id，则把原始 metadata 带回 RequestMessage（仅钩子可见）
    .map(item => message.metadata === undefined || item.id !== message.id
                   ? item : { ...item, metadata: message.metadata })
)
```

`metadataKey` 取 `model.api.metadataKey ?? model.provider`，用于把持久化的 `native` 元数据（Gemini thought signature、OpenAI encrypted reasoning 等）挂回对应 provider 字段。

消息转换的完整规则见「消息投影与历史边界」一章。
:::

## 5. 请求准备与输出预算

:::card prepare 共用管线
- 主请求、压缩、generate、title 共用 `SessionModelRequest.prepare`。
- 依次经过形状钩子、重建请求、Code Mode 替换与选项拆分。
- 请求链上再做媒体降级、预算裁剪、模型钩子与 HTTP/WS 拦截。
:::

:::card 输出上限拟合
- `maxTokens` 受模型目录输出上限与动态余量双重约束。
- 估算输入按实测加 15% 偏差保护，窗口预留 1% 余量。
- 压缩请求 headroom 为 0，另有 16k 预留。
:::

:::card 会话亲和头
- `affinity` 让子代理或 fork 共享父/源会话的缓存路由。
- 请求头携带 session、父会话、项目与客户端标识。
- `cache.ttl` 来自模型配置，未配置则不传。
:::

:::detail 请求准备、输出上限与亲和性
`SessionModelRequest.prepare(kind, input, shape)` 是主请求、压缩、generate、title 共用的准备管线，步骤顺序如下：

```text
1. hooked = shape(draft, tools)
     draft = { sessionID, model, system, messages(转为 hook 形态),
               options: kind == "primary"
                 ? { maxTokens: outputLimit(limit, inputTokens, WINDOW_HEADROOM) }
                 : kind == "compaction"
                   ? { maxTokens: outputLimit(limit, inputTokens) }
                   : {} }
2. 用 hooks 的返回对象重建 system / messages / options / tools
3. 若 full_codemode 且存在 execute 工具 → replaceCodeModeParallel(system)
4. 拆分 generation options 与 provider native options
5. ai.request({ model, http: { headers: 会话亲和头, fetch }, affinity, cache: { ttl }, system, messages, tools, ... })
6. unsupportedParts(messages, capabilities, provider, api)   // 模型不支持的媒体替换为文字说明
7. boundMedia(messages, mediaLimits?.bounds(session.id, model))  // 媒体字节/数量预算裁剪
8. provider(scope, session.projectID, base)  // 触发 session.model.request 钩子并加入 User-Agent/x-opencode-project/x-opencode-client；有 http.request/http.response 钩子时包一层 http 拦截器
9. 若 webSocket == "session" 且模型 transport == websocket → ws 拦截器（handshake/send/receive 钩子）
```

### 5.1 输出上限拟合 `outputLimit`

```ts
const OUTPUT_TOKEN_FALLBACK = 32_000   // 目录中无输出上限时的回退
const OUTPUT_TOKEN_MAX      = 256_000  // 任何回复都不超过
const OUTPUT_TOKEN_MIN      = 1_024
const ESTIMATE_ERROR        = 0.15     // 估算偏低的保护系数
const WINDOW_HEADROOM       = 0.01     // 1% 窗口余量（chat 模板、工具 schema 计数差异）

outputLimit(limit, inputTokens, headroom = 0):
  requested = min(limit.output > 0 ? limit.output : 32_000, 256_000)
  if inputTokens == undefined || limit.context <= 0: return requested
  room = floor(limit.context * (1 - headroom))
         - inputTokens.measured
         - ceil(inputTokens.estimated * (1 + 0.15))
  return min(requested, max(1_024, room))
```

也就是说，`maxTokens` 不仅受模型目录输出上限约束，还会随"实测 + 估算"的输入量动态收缩，使 **输入 + 请求输出** 不超过窗口的 99%（`OUTPUT_TOKEN_MIN = 1_024` 的下限保护除外，该下限只在自动压缩关闭、窗口余量不足时可达）。压缩请求的预算同理，只是 headroom 为 0（压缩自己另有 16k 预留）。

### 5.2 请求头与亲和性

```ts
// ai.request 的会话亲和头（model-request.ts 的 base）
headers = {
  "x-opencode-session-id": session.id,
  "x-opencode-parent-session-id": parentID?,          // 子代理
  "x-session-affinity": affinity, "X-Session-Id": affinity,
  "x-parent-session-id": parentID?,
  "x-opencode-session": affinity,
}
// SessionModelRequest.provider() 在触发 session.model.request 钩子时注入
providerHeaders = {
  "User-Agent": App.useragent,
  "x-opencode-project": session.projectID,
  "x-opencode-client": app.name,
}
affinity = session.parentID ?? session.fork?.sessionID ?? session.id   // 见 session/affinity.ts
```

`affinity` 让**子代理共享父会话的缓存路由、fork 共享源会话的路由**。`ai.request` 的 `affinity` 字段仅当形如 `ses_<64 hex>` 时才取后 64 位；`cache.ttl` 来自模型配置（未配置则不传）。v2.6.5 起三个身份头（`User-Agent` / `x-opencode-project` / `x-opencode-client`）不再放进基础 `ai.request`，而由共享的 `SessionModelRequest.provider()` 在触发 `session.model.request` 时统一加入，`Generate.text`（HTTP `generate.text` 与 Code Mode `llm()`）也复用该 `provider()`；无状态请求只带一次性 `x-opencode-session` + 这些 provider 注入头，不带会话亲和头与父会话头（父会话 ID 只作为 `model.request` 钩子的 scope 字段）。
:::

## 6. 装配时序图

:::card 装配主线
- `prepareContext` 先 `select`，再 `InstructionState.prepare` 提交指令增量。
- `load` 解析模型并读历史与初始基线。
- `runStep` 依次估算、auto 压缩、预计算、构造 transcript 并尝试。
:::

:::detail 装配时序
```text
prepareContext(sessionID)
   │
   ├─ plugins.awaitActivation
   ├─ SessionContext.select(sessionID) ──────────────┐
   │     ├─ store.get / agent / policy                │  Selection
   │     ├─ mcpTools.flush / registry.snapshot        │
   │     └─ 9 类指令源并行 load                        │
   │                                                  ▼
   ├─ InstructionState.prepare(db, bus, instructions, sessionID)
   │     └─ 读全部源 → 与 current_values 做哈希 diff → 提交 session.instructions.updated
   │        （初始：只建立基线，不产生更新消息；后续变化：渲染 text 并投影为 system 消息）
   │
   └─ SessionContext.load(selection)
         ├─ resolveModel (+ ThinkingSignature.apply)
         ├─ SessionHistory.entriesForRunner(...)  ──▶ { initial, entries }
         └─ attachmentPaths(messages)

runStep:
   estimate = SessionCompaction.estimatePrompt(loaded)
   compaction.compact({ reason: "auto", context: loaded, estimate })
   compaction.precompute(loaded, { estimate })
   transcript = SessionModelRequest.baseTranscript(loaded)
   prepared   = SessionModelRequest.primary({ system, messages, inputTokens: estimate, webSocket: "session" })
   SessionStep.attempt(prepared)
```
:::

## 7. 本章源码索引

:::detail 源码位置
| 内容 | 位置 |
| --- | --- |
| `select` / `load` / 指令排序 | `packages/core/src/session/context.ts` L185–299 |
| 基础提示词模板 | `packages/core/src/session/runner/prompt/system.txt`、`session/system-prompt.ts` |
| `baseTranscript` | `packages/core/src/session/model-request.ts` L135–157 |
| `outputLimit` | `packages/core/src/session/model-request.ts` L105–113 |
| `prepare` 管线 | `packages/core/src/session/model-request.ts` L480–690 |
| `provider()` / 身份头与 HTTP 钩子 | `packages/core/src/session/model-request.ts` L637–690 |
| 模型解析与标题模型 | `packages/core/src/session/runner/model.ts`、`session/context.ts` `selectTitle` |
| 会话亲和 | `packages/core/src/session/affinity.ts` |
:::
