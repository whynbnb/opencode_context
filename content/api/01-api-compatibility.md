---
level: 深入
minutes: 18
summary: 逐层拆解不同 LLM 线协议的兼容方案：OpenAI Chat Completions（completions）、Responses、Anthropic Messages、Gemini、Converse 等的请求与流式差异，Provider / Api / Protocol 分层、兼容开关、models.dev 路由与接入新协议的实现路线。
tags: [API 兼容, Chat Completions, Responses, Messages, Gemini, Converse, 协议适配]
questions:
  - OpenAI Chat Completions（completions）与 OpenAI Responses 有什么差别？OpenCode 如何兼容各种 OpenAI-compatible 宿主？
  - Anthropic Messages、Gemini generateContent / Interactions、Bedrock Converse、Mistral 与 Cohere 的请求和流式协议差异是什么？
  - Provider、Api、Protocol、Endpoint/Auth/Transport 如何分层，模型会选中哪一个 API？
  - models.dev 的 api / recommended_api、compatibility 字段与 openai-compatible / anthropic-compatible 包如何工作？
  - 接入一个新 Provider 或全新线协议需要改哪些代码？兼容性排障该从哪些开关入手？
source: OpenCode v2.6.7 (adc7011828)
---
# API 兼容方案：协议差异与实现路线

不用先读长文：先玩下面三个可视化演示——看同一段对话在各协议里的形态、模型如何选中协议、兼容开关怎样改变请求。

:::widget apiprotocol

:::widget apiroute

:::widget apicompat

:::detail 范围与源码依据
> 对应源码：`packages/ai/src/{api,apis,provider,model,cache-policy,tool-history,async-tools,tool-updates,effort-updates,provider-error}.ts`、`packages/ai/src/protocols/{shared,openai-chat,open-responses,openai-responses,anthropic-messages,gemini,google-interactions,bedrock-converse,mistral-chat,cohere-chat}.ts`、`packages/ai/src/providers/*.ts`、`packages/ai/src/route/*`、`packages/core/src/{models-dev,model-resolver,aisdk,aisdk-native}.ts`、`packages/schema/src/{model-compatibility,provider,config/provider}.ts`

这里的"API 兼容"不是把请求转发给某个翻译服务，而是 `@opencode/ai` 在**统一 `LLMRequest` / `StreamEvent` 契约**与各厂商线协议之间做编解码，再叠加 Provider 宿主绑定与兼容性开关：

- `Protocol` 只负责"公共请求 → 厂商原生 body"与"流式帧 → 公共 `StreamEvent`"，刻意不知道 URL 和鉴权；
- `Api` 在协议之外绑定 path、headers、transport 与可选压缩能力，是"某个协议在某个宿主上的部署形态"；
- `Provider` 包把若干 `Api` 按模型组织起来，`ModelResolver` 再叠加凭据、模型目录、兼容字段与超时/编码/TLS 策略；
- 第三方 Compatible 网关与旧 `@ai-sdk/*` 包最终也落到同一套 `Protocol`/Provider 机制上。

因此所谓"completions 类兼容"、Responses 兼容、Anthropic Messages 兼容，本质上是**同一套分层 + 不同 Protocol 编解码 + 不同兼容开关**的组合。上下文装配与缓存断点如何在进入本层之前生成，见 [缓存与 Provider 适配](open:11-caching-providers)；模型解析与凭据见 [Provider 与模型解析](open:model-01-providers-models-auth)。
:::

## 1. 全景：四层模型与内置协议清单

:::card 四层分工
- `Protocol`：`LLMRequest → 原生 body` 与 `wire 流 → StreamEvent` 编解码，不关心 URL、Header 与鉴权。
- `Api`：协议 + path + headers + transport + 可选 `compact` 能力；`Api.http` 走 HTTP 传输，`Api.make` 用自定义函数直接产出事件。
- `Provider` 包：`apis: { language: [...] }` 声明支持的 API，**列表第一个是默认**；`Api.with` 按宿主覆盖 baseURL、auth、metadataKey、options、capabilities、compatibility。
- `Endpoint` / `Send` / `RequestExecutor` / `Transport`：拼 URL、叠加 body/query/header、应用 Auth、超时/TLS/编码与 SSE、事件流或 WebSocket。
:::

:::card 内置语言协议地图
- `chat-completions`：OpenAI Chat Completions 方言，`POST /chat/completions` + SSE `data:` chunk，覆盖的宿主最多。
- `responses`：Open Responses 基线与 OpenAI / xAI / Meta / OpenRouter 等 Responses 扩展，`POST /responses` + 语义化事件流。
- `messages`：Anthropic Messages 及兼容变体，`POST /messages` + 具名 SSE 事件。
- `generate-content`：Gemini `:streamGenerateContent`，带 `continuationToken` 自动续传；`interactions`：Google `/interactions` 状态化接口。
- `converse`：Bedrock Converse，二进制 AWS event-stream；`mistral-chat` 与 `cohere-chat` 各自保留独立方言。
- 图像、语音、转录、视频、Embedding、Decision 也各有 kind 与协议；本章聚焦语言模型（对话）协议。
:::

:::card 模型如何选中一个 API
- Provider 包内置 `catalog` 按 **API 名分组**保存模型定义；命中的模型走分组对应的 API，未收录的模型回落到 `apis.language[0]`。
- models.dev 目录的每个模型有 `api` 记录（协议键 → `base_url` / `sdk` / `capabilities` / `compatibility`）与可选的 `recommended_api`。
- 路由优先取 `recommended_api` 对应的可用入口，否则取第一个带 `opencodeai` entrypoint 的协议；没有原生包时才回退到 AI SDK 适配器。
- 内置 Provider 常把某协议放第一位作为默认：OpenAI 默认 Responses（4 个音频/搜索模型走 Chat）、OpenCode 网关默认 Chat、Google 默认 Gemini、Bedrock 默认 Converse、Azure 默认 Responses。
:::

:::detail 分层接口、目录选择优先级与模型定义
```ts
// Protocol：编解码契约（packages/ai/src/route/protocol.ts）
interface Protocol<Body, Frame, Event, State> {
  id: string
  body: { from: (request: LLMRequest) => Effect<Body, AIError> }
  stream: {
    event: Schema.Codec<Event, Frame>
    initial: (request: LLMRequest) => State
    step: (state: State, event: Event) => Effect<readonly [State, readonly StreamEvent[]], AIError>
    terminal?: (event: Event) => boolean
    onHalt?: (state: State) => Effect<readonly StreamEvent[], AIError>
  }
  nativeKeys: ReadonlyArray<string>
  nativeField?: string
  supportsEffortUpdates?: (request: LLMRequest) => boolean
  toolUpdates?: ToolUpdateEncoding
  asyncTools?: boolean
  namespaces?: boolean
  sanitizer?: LanguageModelSanitizerCompatibility
}

// Api：Protocol 在某个宿主上的部署（packages/ai/src/api.ts）
interface Http<Name, Compact, Body> extends LanguagePatch, LanguageApi<Name> {
  name: Name                         // 例如 "chat-completions" / "responses" / "messages"
  kind: "language"
  protocol: Protocol<Body, unknown, unknown, unknown>
  path: EndpointPart<Body>          // 字符串，或按 body/request 计算路径（Gemini、Bedrock、Azure）
  headers?: (input: { request: LLMRequest }) => Record<string, string>
  transport: Transport<Body, any, unknown>
  compact: Compact                   // { endpoint?, trigger? }，决定原生压缩能力
}
```

- **Protocol 与部署分离**：`Protocol` 是"API 语义契约"，只认 `LLMRequest`；`Api` 才拥有 baseURL、path、headers、auth 与 transport。因此 DeepSeek、TogetherAI、Cerebras 等可以直接复用 `OpenAIChat.protocol`，不需为每家复制解析器。
- **Provider 模型选择**（`packages/ai/src/provider.ts`）：`Provider.make({ apis, catalog })` 中 `Catalog = { [apiName]: { [modelID]: Definition } }`。`model(modelID)` 先用 `bundled(catalog, apis, modelID)` 在 catalog 里按 API 名查找该模型并得到 `api` 名；找不到则 `select()` 取 `apis.language[0]`。显式传 `definition.api` 可指定另一个 API；`Provider.entrypoint(provider, { api })` 用于包入口强制某个 API（如 `providers/openai-compatible/responses`）。
- **models.dev 路由**（`packages/core/src/models-dev.ts`）：
  1. 读取模型 `api` 记录里的每个协议条目，解析 `sdk.opencodeai`（如 `@opencode/ai/providers/openai-compatible`）与 `sdk.aisdk`；本版本不认识的 `@opencode/ai/*` 入口按无包处理。
  2. `eligible` 对聊天模型接受存在 `opencodeai` 或 `aisdk` 的条目；`recommended` 为 false 的 Vertex 除外，其余 Provider 优先选 `recommended_api` 对应且可用的协议，否则取 `api` 记录中第一个可用协议。
  3. 若最终选中的是 `@opencode/ai/providers/openai-compatible` / `anthropic-compatible`（`COMPATIBLE` 集合），`modelInfo()` 会把原始 `provider` ID 注入模型 `settings`，让通用包知道自己正在代替哪家宿主。
  4. `routeCompatibility()` 只抽取少量模型级兼容信号：`max_tokens_field` → `maxTokensField`、`reasoning_field` → `reasoningField`、`media_input` → `mediaInput`，以及明确为 true 的 `effort_updates` / `system_updates` → `supportsEffortUpdates` / `supportsSystemUpdates`。
- **内置语言 API 示例**：
  - `openai`：`[Responses, ChatCompletions]`，catalog 中 40 个模型走 `responses`，4 个（`gpt-5-search-api`、`gpt-audio`、`gpt-audio-1.5`、`gpt-audio-mini`）走 `chat-completions`；未收录模型默认走 Responses。
  - `opencode`：`[ChatCompletions, Messages, Responses, Gemini, Interactions, MistralChat]`，内置目录按 API 分组（如 Claude 走 messages、Gemini 新版走 interactions、Mistral Large 走 mistral-chat），未收录 ID 默认 Chat Completions。
  - `openai-compatible`：`[ChatCompletions, Responses]`，默认 Chat；`anthropic-compatible`：只有 `Messages`，使用不带 Anthropic beta 传输的 `compatibleApi`。
- **快照分布**（v2.6.7 `models-dev/snapshot.txt`）：语言协议条目数量大致为 chat-completions 8982、responses 2005、messages 1572、converse 199、generate-content 97、interactions 57、cohere-chat 19；同一模型可列出多个 API，因此这说明"兼容面"而非模型总数。
:::

## 2. OpenAI Chat Completions（completions）兼容路线

:::card 线格式要点
- 端点 `POST {base}/chat/completions`；请求用扁平 `messages` 数组（`system` / `user` / `assistant` / `tool`），流式返回 SSE `data:` JSON chunk，以 `[DONE]` 终止。
- 助手输出在 `choices[0].delta` 中增量到达：`content`、推理字段、`tool_calls[]`（函数名与 JSON 参数字符串分片）；`finish_reason` 在结尾给出。
- 工具定义走 `tools: [{ type: "function", function: { name, description, parameters, strict? } }]`，也支持 `type: "custom"` 自由文本/语法工具；工具结果用 `role: "tool"` + `tool_call_id` 回放。
- 媒体使用 `image_url` / `video_url` / `input_audio` / `file`；采样参数 `temperature`、`top_p`、`frequency_penalty`、`presence_penalty`、`seed`、`stop`。
- 末尾 usage 需要 `stream_options.include_usage: true`（`capabilities.streamUsage` 默认开，个别宿主可关）。
:::

:::card 兼容开关
- `maxTokensField`：`max_completion_tokens` 还是 `max_tokens`；未配置时按 provider / baseURL 探测（DeepSeek、Moonshot、Together、Z.AI、Nvidia、Cerebras、Cloudflare 等用 `max_tokens`）。
- `reasoningField` / `requireReasoning`：回放推理文本的助手消息字段（`reasoning_content` / `reasoning` / `reasoning_text`）；DeepSeek 或显式设置字段时默认每条助手消息都带该字段。
- `streamUsage` 关掉 `stream_options`；`requireFinishReason`（默认 true）要求流必须出现 `finish_reason`；`requireAssistantAfterTool` 在工具结果与下一条 user 之间补一条 assistant。
- `supportsPromptCacheKey` 控制 body 内 `prompt_cache_key`（缺省时取决于 API/Provider 预设的 `cache.affinity`，否则显式 true 才发）；`cacheFormat` 决定显式 `cache_control` 断点布局（`anthropic` 或 `alibaba`）。
- `requireAssistantContent`（内部兼容项，仅工具调用时内容写 `""` 而非 `null`）与 `zaiToolStream` 由特定 Provider 预置，不在通用配置 schema 中暴露。
:::

:::card 宿主方言与扩展方式
- 直接复用：DeepSeek 等只改 `baseURL`/`auth` 与 `compatibility`；Groq、Moonshot、Z.AI、Alibaba、Meta、OpenRouter 等用 `Protocol.extend(OpenAIChat.protocol, { id, nativeKeys, from })` 增加私有选项字段后仍沿用原流解析器。
- 多协议 Provider：同一个 Provider 可同时挂 Chat、Responses、Messages 等（如 Moonshot、Meta、Alibaba、OpenCode 网关），由模型 `recommended_api` 或包入口决定实际协议。
- 通用兼容包：`@opencode/ai/providers/openai-compatible` 默认语言列表第一项即 Chat Completions，`with({ compatibility })` 可按网关微调；需要 Responses 的宿主用 `@opencode/ai/providers/openai-compatible/responses` 包入口。
- 工具名与 schema：`Protocol.make` 对不支持命名空间的协议自动调用 `flattenRequest()`，把 `namespace.tool` 摊平成 `namespace_tool`，并把历史回放里非法字符替换为 `_`。
:::

:::detail 请求 lowering、流式解析与宿主差异
**请求侧（`openai-chat.ts` 的 `fromRequest`）**

- **system**：`request.system` 为空则不发；有缓存提示且模型支持显式标记时，发 `role: "system"` 的内容块数组并附 `cache_control`，否则拼成单条字符串 system 消息。中途 `Message.system(...)` 更新若模型 `capabilities.systemUpdates` 为 false，会被包成 `<system-update>…</system-update>` 放进 user 消息（`wrappedSystemUpdate`）。
- **工具**：`tools` 为空但历史存在工具调用/结果时，发送 `tools: []`（防止 Anthropic-via-LiteLLM、Bedrock 等要求工具字段必须存在的宿主报错）；无工具且无历史则省略。
- **推理回放**：优先从 reasoning part 的 native 元数据里取字段名与 `reasoning_details` / `reasoning_opaque`；结构化 detail 支持 OpenRouter 的 `reasoning.text/summary/encrypted` 与 Kimi 的 `summary/encrypted`，按 `index` 合并 summary 增量并始终同时写 `reasoning_content`。OpenRouter 变体显式保留 `reasoning_details` 回放。
- **工具调用**：普通函数写 `tool_calls[].function.arguments`（JSON 字符串）；自定义工具写 `type: "custom"`，把自由文本按 `OpenAIFreeform` 约定编码为 JSON 参数（可带 `// @options:` 首行与 Lark/Regex 语法）。Gemini 的 OpenAI 兼容层会在工具调用 `extra_content.google.thought_signature` 中携带签名并在回放时原样带回。
- **媒体**：音频要求内联，转成 `input_audio`（base64 或 data URL）；图片/视频/文件按 `image_url`/`video_url`/`file` 发送；工具结果中的图片/音频/文件会作为附件提升为用户消息内容（部分宿主不允许工具消息携带富媒体）。
- **输出上限**：`compatibility.maxTokensField` 优先，否则用 `detectMaxTokensField()` 判断；默认返回 `max_completion_tokens`，上述兼容宿主返回 `max_tokens`。
- **宿主探测**：`detectSupportsStore` 只让 OpenAI/Azure 域名发显式 `store: false`；`detectSupportsStrictMode` 对 Moonshot、Together、Cloudflare AI Gateway、Nvidia 关闭 `strict`；`detectZaiToolStream` 对 Z.AI 新版 GLM 工具请求发 `tool_stream: true`。
- **缓存**：只有 `explicitCache(request)` 声明支持标记时才会给内容附加 `cache_control`；`prompt_cache_key` 仅在 `capabilities.cache.affinity` 显式为 true 时发送，长度按 Unicode 截到 64 字符；TTL 走 `Cache.openAIRequestTTL()`（`24h` → `prompt_cache_retention`，其他 TTL → `prompt_cache_options.ttl`）。

**流式侧（`protocol.stream`）**

```text
SSE data: {...} → OpenAIChatEvent
  choices[0].delta.content            → text-delta
  delta.refusal                       → 标记拒绝并照常输出文本
  delta.reasoning_* / reasoning_details → reasoning-delta（一个响应级推理通道）
  delta.tool_calls[]                  → tool-input-delta（按 index 累积 JSON 参数）
  event.usage / choices[0].usage      → usage（Moonshot 等把 usage 放在 choice 上）
  choices[0].finish_reason            → finish
  event.error                        → classifyProviderFailure(...)
```

- 工具调用 index 缺失时按 `id` 匹配、按批次位置/最新索引回退，容忍兼容宿主的稀疏分片；工具参数流结束后统一 `parseToolInput`（空字符串按 `{}` 处理）。
- `finish_reason` 映射：`stop` / `length` / `content_filter`→`content-filter` / `tool_calls`→`tool-calls`；`error` 与 `network_error` 直接抛 `AIError.Provider`；`incomplete-stream` 在缺少 finish_reason 或未收到终止事件时产生。
- 响应级钩子 `onHalt` 在流结束补发未关闭的推理块、工具调用与 `finish`；`finish` 时会基于用量估算 `usage.cost`（provider 自报优先）。
- 典型方言：DeepSeek 的 `max_tokens` + 强制回放 `reasoning_content`；Groq 的 `reasoning_format: "parsed"`、`reasoning` 字段、`strict: false`；Moonshot 的 `thinking: { type, keep }` 选项与独立 Anthropic/Responses 入口；Z.AI 的 `thinking` / `tool_stream` 与 `max_tokens`；Alibaba 的 `enable_thinking` / `thinking_budget` 与 Qwen 缓存格式（跳过工具定义断点）。
:::

## 3. Responses：Open Responses 基线与 OpenAI 扩展

:::card 与 Chat Completions 的核心差别
- 请求用 `input` item 数组而不是 `messages`：`message`（developer / user / assistant）、`function_call`、`function_call_output`、`custom_tool_call`、`reasoning`、`compaction`、`configuration_update` 等类型化条目。
- system 提示以 **developer message** 放在 `input` 第一条，而不是顶层 `instructions`（源码注释指出 GPT-6.2 模型不会缓存顶层 `instructions`）。
- 流式是语义化事件而非统一 chunk：`response.output_item.added/done`、`response.output_text.delta`、`response.function_call_arguments.delta`、`response.reasoning_summary_text.delta`、`response.completed|incomplete|failed` 等。
- **默认无状态**：`statelessResponses = { native: { store: false, include: ["reasoning.encrypted_content"] } }`，历史由客户端每轮全量回放，加密推理内容原样带回。
:::

:::card OpenAI Responses 扩展
- 传输支持 HTTP SSE 与可复用 WebSocket channel（带 `openai-beta: responses_websockets=2026-02-06` 头、55 分钟轮换）；Azure 仅在原生 `.openai.azure.com/.../openai/v1/responses?api-version=v1` 时启用 WebSocket。
- 原生压缩：`/responses/compact` endpoint 与 `contextManagement` / `compact_threshold` 触发式压缩，流里可出现 `compaction` item。
- 工具增强：`namespaces` 原生命名空间、`asyncTools`（`async: true` 与 `running` 工具结果）、`toolUpdates`（`additional_tools` 增量工具声明）与逐条 `configuration_update` 的 effort 更新。
- Hosted tools 与扩展项：`web_search_call`、`file_search_call`、`code_interpreter_call`、`mcp_call`、`image_generation`、`video_read`、`clock`、持久推理（`reasoning_deadline` / `current_time_reminder`）等。
- 选项面覆盖 `store`、`reasoningEffort`、`reasoningSummary`、`textVerbosity`、`serviceTier`、`include`、`truncation`、`maxToolCalls`、`parallelToolCalls`、`allowedTools`、`topLogprobs`、`metadata`、`safetyIdentifier`。
:::

:::card Open Responses 基线
- `OpenResponses` 是 provider-neutral 的 Responses 子集：统一请求构造（`lowerConversation` / `lowerGeneration`）与流式事件解析，供 openai-compatible（responses 包）、Azure、Bedrock Mantle、OpenCode、OpenRouter、Meta、xAI 等复用。
- 差异通过 `ProviderAdapter` 与 `Protocol.extend` 注入：媒体 lowering、hosted tool 词汇表、错误包装、额外原生字段与控制流。
- 能力门控：`supportsEffortUpdates` 仅当模型 `capabilities.reasoning.updates === true` 时开启；工具增量与异步工具只在 OpenAI Responses 扩展里原生发送，其他宿主会被折叠/摊平。
- 宿主特例示例：Meta Muse 把工具输出中的视频/音频移到下一条 user 消息；xAI 去掉 presence/frequency penalty、增加 `top_k`/`min_p` 并可带 `x_search`/`image_generation` hosted tool。
:::

:::detail 请求 lowering、事件映射、压缩与传输细节
**请求侧**

- `lowerConversation()` 把公共消息降级为 `input` 条目：
  - system / system 更新 → `{ type: "message", role: "developer", content: "..." }`；effort 更新 → `configuration_update`；工具增量 → `additional_tools`（仅 OpenAI 扩展支持，其余适配器折叠成顶层）。
  - user → `{ type: "message", role: "user", content: [...] }`，内容块 `input_text` / `input_image` / `input_file` / `input_video` / `input_audio`（图片带 `detail`，音频带 `audio_url`，PCM 额外带 `format.sample_rate`）。
  - assistant → 文本按 item id / phase 分成 `message`（`output_text`）；推理汇总成 `reasoning` item（`summary` + `encrypted_content`）；工具调用 → `function_call` 或 `custom_tool_call`（`status: "completed"`）。
  - tool → `function_call_output` 或 `custom_tool_call_output`；工具输出可以是字符串或 `input_text`/媒体内容数组，保留图片/PDF 为原生输入。
  - `compaction` part → `compaction` item；异步运行中的工具结果在 `asyncTools` 开启时不产出条目，等待最终结果。
- `lowerGeneration()` 统一映射 `max_output_tokens`、采样参数、`store`、`metadata`、`safety_identifier`、`top_logprobs`、`prompt_cache_key`、`include`、`reasoning: { effort, summary }`、`text.verbosity`、`service_tier`、`max_tool_calls`、`parallel_tool_calls`、`truncation`。
- 工具定义：`type: "function"`（顶层 `name/description/parameters/strict`）、`type: "custom"`（`format: text|grammar`）、`namespace`（OpenAI 扩展）以及各 hosted tool 定义；`allowedTools` 会生成 `tool_choice: { type: "allowed_tools", mode, tools }`。
- 媒体适配接口（OpenAI 扩展）：视频通过 Files API 引用时发 `input_video_reference`；内联音频发 `input_audio`（PCM 带采样率）。OpenAI 扩展的 `reasoning` 还支持 `mode` / `context` 与 `experimental.persistentReasoning`。

**流式侧**

```text
response.output_item.added       → 建立 item（message / function_call / custom / reasoning / compaction）
response.output_text.delta       → text-delta
response.reasoning_summary_text.delta / reasoning_text.delta → reasoning-delta
response.function_call_arguments.delta → tool-input-delta
response.output_item.done        → 完成工具调用/推理 item
response.completed / incomplete  → finish（reason: stop / length / content-filter / tool-calls）
response.failed / error          → AIError（classifyProviderFailure）
```

- 事件解析先经过 `normalize()`：为缺少 `id` 的 item 补 ID（部分网关会漏发，Bedrock Mantle 在 `output_item.done` 用 `item_id`），并容忍无类型 keep-alive 帧。
- 用量语义是"包含式总数"：`input_tokens` 已含缓存读写，`output_tokens` 已含推理；映射到公共 `Usage` 时再派生非缓存输入与明细。
- `response.incomplete` 的 `incomplete_details.reason` 映射到 `length`、`content-filter` 或 `unknown`；`response.completed` 若存在工具调用则 finish 标为 `tool-calls`。
- `providerFailure()` 从 `error`、`response.error` 或事件顶层提取消息与状态码，再交由 `classifyProviderFailure` 分类。
- **压缩**：`ResponsesCompaction.make()` 构造 `/responses/compact` 请求（只保留 `model/input/instructions/previous_response_id/service_tier/reasoning/text/include/parallel_tool_calls/tools/prompt_cache_*` 等线格式）；先 `foldToolUpdates(stripEffortUpdates(request))`、把 system 作为 developer message，保持与普通请求相同前缀以便命中缓存。解析 `response.compaction` 输出（compaction / reasoning / user / assistant / developer 项）。`ResponsesCheckpoint` 另提供 `mechanism: "trigger"` 的 checkpoint 请求。xAI 只声明 endpoint compact，并拒绝 `contextManagement` 自动压缩。
- **传输**：`OpenResponsesChannel.transport` 支持可复用 WebSocket channel（`rotateAfterMs` 默认 55 分钟，xAI 24 小时）与 HTTP SSE；OpenAI 在 WS 头加 `openai-beta`，xAI 在 `store: false` 时禁用 `previous_response_id` 续链而每步全量发送。
:::

## 4. Anthropic Messages 兼容路线

:::card 线格式要点
- 端点 `POST /messages`：官方宿主路径带 `?beta=true`，固定 header `anthropic-version: 2023-06-01`，并按请求体自动附加 `anthropic-beta`。兼容宿主走不带 beta 查询参数的普通路径。
- **system 在顶层** `system: [{ type: "text", text, cache_control? }]`，不进 `messages`；`messages` 仅交替 user/assistant，内容为块数组：`text`、`image`、`document`、`video`、`tool_use`、`tool_result`、`thinking`、`redacted_thinking`、`server_tool_use`、服务端工具结果、`compaction`。
- `max_tokens` 必填（默认 `32000`）；工具定义用 `input_schema`；工具选择支持 `auto`/`any`/`none`/`tool` 与 `disable_parallel_tool_use`。
- 流式是**具名 SSE 事件**：`message_start`、`content_block_start`、`content_block_delta`（`text_delta` / `input_json_delta` / `thinking_delta` / `signature_delta`）、`content_block_stop`、`message_delta`、`message_stop`、`ping`、`error`。
:::

:::card 高级能力与 beta 头
- 显式缓存：内容块 / 工具 / system 可带 `cache_control: { type: "ephemeral", ttl? }`，最多 4 个断点，分配顺序是 `tools → system → messages`；TTL 支持 `5m` / `1h`。
- 中途更新：支持 `systemUpdates`（在 user/tool 之后的 system 消息可携带 `output_config.effort`）与原生工具增删（`tool_addition` / `tool_removal` 内容块）；按模型能力或 Claude 版本（Opus 5+ / 5.1+）开启。
- 推理：`thinking` 支持 `enabled`（必填预算且必须小于 `max_tokens`，最小 1024）、`adaptive`、`disabled`；`block_binding` / `redacted_thinking` 保真回放；每轮 effort 通过 `output_config.effort` 更新。
- 原生压缩：`context_management.edits` 中的 `compact_20260112`（可带 `trigger` 阈值、`pauseAfterCompaction`、`instructions`），流与历史里会出现 `compaction` 块。
- beta 头由 `requiredBetaHeaders()` 按 body 内容计算：始终带 `interleaved-thinking-2025-05-14`，另有 `compact-2026-01-12`、`mid-conversation-output-config-2026-07-01`、`inline-tools-2026-09-15`、`fast-mode-2026-02-01`、`thinking-binding-controls-2026-08-01`。
:::

:::card 兼容宿主与变体
- `@opencode/ai/providers/anthropic-compatible` 只负责绑定 baseURL 与 `x-api-key`/bearer 鉴权，使用 `AnthropicMessages.compatibleApi()`（普通 HTTP+SSE，不带 Anthropic 专属 beta 传输），必填 `baseURL`。
- 变体通过 `Protocol.extend` 或 `compatibleApi({ protocol })` 实现：Z.AI 允许 `thinking: { type: "enabled" }` 不带预算；Moonshot / Alibaba 关闭 `requireSignature`；Meta 预置 `thinking: { type: "adaptive", display: "omitted" }`。
- 部署差异：Anthropic Vertex 用 `:streamRawPredict` 路径、去掉 body 的 `model` 并改带 `anthropic_version: "vertex-2023-10-16"`；Bedrock Mantle 走 `/anthropic/v1` 且对 Opus 5.0 关闭 effort 更新；Azure Foundry 使用 `services.ai.azure.com/anthropic/v1` 并以 `x-api-key` 代替 `api-key`。
:::

:::detail 请求 lowering、流式状态机、缓存与用量
**请求侧（`fromRequest`）**

- **system**：过滤空文本后写成 `text` 块数组，可在每块附 `cache_control`。
- **消息**：user 媒体块中图片/文档/视频按 base64、URL 或 `file_id` 发送；assistant 文本与 tool_use 合并为一条 assistant 消息，工具结果合并为一条 user 消息的连续 `tool_result` 块（相邻工具结果的 user 消息会合并），错误结果带 `is_error: true`；工具结果的富内容（文本/图片/文档/视频）保留为块数组而非 JSON 字符串。
- **工具选择**：未声明任何工具（且没有 `tool_addition`）时省略 `tool_choice`（Anthropic 拒绝无工具时的 tool_choice）；`cache_control` 在每个工具 / 文本块 / system 块上按 4 个断点预算顺序分配，超额会调用 `warnDropped` 记录告警。
- **推理签名**：回放历史 `thinking` 时，若模型需要签名而块内无签名，`requireSignature` 决定报错还是丢弃（未配置时按模型/Provider 探测，兼容宿主常设 false）；`block_binding.prefix_mismatch_behavior` 在支持模型上默认 `drop_block`。
- **预算与选项**：`fitThinking()` 将 `budget_tokens` 夹在 `[1024, max_tokens)` 区间；`output_config` 同时承载 `effort` 与 JSON Schema 输出格式；`context_management.edits` 从 native 选项解码后转成蛇形字段。
- **beta 头**：`transport().prepare()` 根据最终 body 计算所需 beta，与请求已有 `anthropic-beta` 合并（去重、逗号分隔）。

**流式与用量**

- `mapFinishReason()`：`end_turn` / `stop_sequence` / `pause_turn` → `stop`；`max_tokens` / `model_context_window_exceeded` → `length`；`tool_use` → `tool-calls`；`refusal` → `content-filter`。
- `mapUsage()` 把 Anthropic 的**非重叠**计数相加：`inputTokens = input_tokens + cache_read_input_tokens + cache_creation_input_tokens`；若有 `iterations`（服务端工具循环）则逐迭代求和；`outputTokens` 包含 thinking，并保留 `output_tokens_details.thinking_tokens` 明细。
- `content_block_start` 处理 `compaction`（暂存到 `state.compactions[index]`，结束后作为 compaction part 发出）、`tool_use`/`server_tool_use`、`thinking` 与 `redacted_thinking`（整块到达，无 delta）；未知块类型被忽略以向前兼容。
- 中途 system 消息与工具增删只在满足位置约束（前一个非 system 消息是 user 或 tool）时原生发送，否则折叠/延后到下一个 assistant 之前。
- 错误事件 `error` 与 HTTP 错误统一交给 `classifyProviderFailure`；`message_delta` 的 `stop_details` 保留内容过滤类别。
:::

## 5. Gemini generateContent 与 Google Interactions

:::card Gemini generateContent
- 路径把模型嵌在 URL 中：`/models/{model}:streamGenerateContent?alt=sse`；请求体使用 `contents: [{ role: "user" | "model", parts: [...] }]`，而不是 messages/input。
- `systemInstruction` 独立顶层；part 类型有 `text`（`thought?: boolean`、`thoughtSignature?`）、`inlineData`、`fileData`、`functionCall`、`functionResponse`。
- 工具走 `tools[].functionDeclarations[]`（使用 `parametersJsonSchema` 直接接受 JSON Schema），`toolConfig.functionCallingConfig.mode` 为 `AUTO`/`NONE`/`ANY`（指定工具时带 `allowedFunctionNames`）。
- `generationConfig` 包含 `maxOutputTokens`、采样参数、`stopSequences` 与 `thinkingConfig`（`thinkingBudget` 会被夹到输出上限之内，另有 `thinkingLevel` / `includeThoughts`）。
- SSE 返回可能因输出上限或连接中断被切成多段：响应带 `continuationToken` 且 `finishReason: "CONTINUATION"`，自定义 transport 会自动带 token 重发原 body 继续。
:::

:::card Google Interactions
- 更"状态化"的 Google 接口：`POST /interactions`，请求为 `input` step 数组：`user_input` / `model_output` / `thought` / `function_call` / `function_result` / `system_input`（含 `added_tools`/`removed_tools`）。
- 支持 `store` 与 `previous_interaction_id` 续接，或使用 `continuation_token` 在无状态/续传模式下继续；响应事件是 `interaction.created`、`interaction.status_update`、`interaction.completed`。
- 终态 `requires_action` 表示需要客户端执行工具；`requires_continuation` 表示需要带 token 再发请求；`failed` / `cancelled` 抛错。传输层在无进展时最多重连 3 次。
- 与 Gemini 共用 Gemini JSON Schema sanitizer，且 `native` 选项名走 `thinkingLevel`、`thinkingSummaries`、`previousInteractionId`、`store`、`serviceTier`、`safetySettings`。
:::

:::card 两个 Google 路由的共同适配点
- **thoughtSignature 回放**：Gemini 3+ 的推理/工具调用签名必须原样带回；缺失签名的历史工具调用用 sentinel `skip_thought_signature_validator` 兜底；并行调用中只要有一个签名即可（`lowerToolCall` 逻辑）。
- **函数调用 ID**：Gemini 1.x/2.x 忽略或拒绝显式 `functionCall.id`，因此模型 ID 小于 3 时省略 ID；3+ 保留并由 `functionResponse.id` 对应。
- **工具结果媒体**：Gemini 2.5 及更早不接受嵌套在 `functionResponse.parts` 的媒体（也不支持嵌套 fileData 的视频），会拆成独立的 user 文本+媒体 turn；Gemini 3+ 可嵌套在 `functionResponse.parts`。
- **system 更新与连续性**：中途 system 更新包成 `<system-update>` 用户文本；若紧接着 functionResponse turn，则另起 user turn（Gemini 拒绝在工具响应 turn 中加入额外 part）；并行工具结果合并进同一 `functionResponse` user turn。
- **缓存与用量**：Gemini 使用隐式缓存（显式 `cachedContent` 可作为 native 选项传入）；用量读取 `promptTokenCount` / `candidatesTokenCount` / `thoughtsTokenCount` / `cachedContentTokenCount` / `toolUsePromptTokenCount` 等字段并归一化。
:::

:::detail 路径、body、续传与 Vertex 细节
**路径与认证**

- `Google` Provider：baseURL `https://generativelanguage.googleapis.com/v1beta`，鉴权头 `x-goog-api-key`，环境变量依次读取 `GOOGLE_GENERATIVE_AI_API_KEY`、`GEMINI_API_KEY`、`GOOGLE_API_KEY`。
- `Google Vertex` Provider：Gemini 路径按模型模式区分：普通模型用 `/models/{model}:streamGenerateContent?alt=sse`，以 `endpoints/` 开头的 tuned endpoint 直接用 `/{model}:streamGenerateContent?alt=sse`；Anthropic Messages 用 `/{model}:streamRawPredict` 并带 `anthropic_version`；Mistral 也用 `:streamRawPredict` 并移除 `prompt_cache_key`；Gemini 的 `labels` native 字段与 `serviceTier` 头部（`x-vertex-ai-llm-shared-request-type`）由 Vertex patch 注入。
- Vertex 位置映射：`global` → `aiplatform.googleapis.com`，`eu`/`us` → `aiplatform.<loc>.rep.googleapis.com`，其他区域 → `<loc>-aiplatform.googleapis.com`；认证支持 Express Mode `apiKey`、`accessToken` 或 Application Default Credentials。

**Gemini 请求细节**

- `nativeField` 为 `generationConfig`：未知的 native 字段会被合并进 `generationConfig`（`Protocol.withNative`），已显式映射的键优先。
- `thinkingConfig`：`budgetTokens`/`thinkingBudget` 会经 `fitThinkingBudget` 限制在小于 `maxOutputTokens` 的范围（源码注释：Gemini 接受大于输出的预算，但那样答案会为空）；支持 `thinkingLevel` 与 `includeThoughts`。
- callback/图片输出按 `inlineData` 回放为 model 角色的媒体 part，保留多轮图像编辑的上下文。
- 流式解析把 `thought` 文本作为推理块，`functionCall` 增量聚合成工具调用，`functionResponse` 不需要客户端回放为工具结果块而是普通消息；`promptFeedback.blockReason` 映射为 `content-filter`。
- `mapFinishReason`：`STOP` → `stop`（有工具调用则 `tool-calls`）、`MAX_TOKENS` → `length`、安全过滤 → `content-filter`；`MALFORMED_FUNCTION_CALL` / `UNEXPECTED_TOOL_CALL` / `NO_IMAGE` / `TOO_MANY_TOOL_CALLS` / `MISSING_THOUGHT_SIGNATURE` / `MALFORMED_RESPONSE` 归为错误。

**Google Interactions 细节**

- 流式帧解析跟踪 `interaction.id`、`continuation_token` 与状态：`completed` 但 `status === "requires_continuation"` 时用 token 续发；`store=true` 时续发可带 `previous_interaction_id` 并不重复 `input`；每次收到 `NextRequest` 标记就开启下一段流；连续 3 次无进展重连后放弃并把最后的错误归类上报。
- `toolUpdates` 支持原生 `system_input` 的 `added_tools` / `removed_tools`；`tool_choice` 支持 `auto` / `any` / `none` 与 `{ allowed_tools: { mode: "any", tools: [...] } }`；工具参数支持 `arguments_delta` 流式拼装。
- `mapUsage` 读取 `total_input_tokens` / `total_cached_tokens` / `total_output_tokens` / `total_thought_tokens` / `total_tokens` 并把多段续传的用量累加。
:::

## 6. Bedrock Converse / Mantle 与 Azure 多协议宿主

:::card Bedrock：Converse 与 Mantle 两条路线
- **Converse**：`POST https://bedrock-runtime.{region}.amazonaws.com/model/{modelId}/converse-stream`；身份优先用 bearer token（`AWS_BEARER_TOKEN_BEDROCK` 或 `apiKey`），否则 SigV4 签名（支持静态 credentials、profile 与 AWS 默认链）。请求体用 `messages` / `system` / `toolConfig` / `inferenceConfig` / `additionalModelRequestFields` / `serviceTier` 等，流式响应用 AWS 二进制 event-stream 帧。
- **Mantle**：同一 Provider 还挂载 Responses、Chat Completions、Anthropic Messages 三种协议，默认基址 `https://bedrock-mantle.{region}.api.aws`，分别用 `/v1` 与 `/anthropic/v1` 前缀，SigV4 服务名为 `bedrock-mantle`；`metadataKey` 分别标记为 `bedrock` 与 `mantle`，避免 native 元数据串用。
- 区域在构造 Provider 时解析（`region` → `credentials.region` → `AWS_REGION` → `AWS_DEFAULT_REGION` → `us-east-1`），并与签名区域保持一致；可用 `baseURL` 覆盖各 API 的默认地址。
- 模型按包入口（`@opencode/ai/providers/amazon-bedrock/mantle/{responses,chat,messages}`）或目录路由选择具体协议；Mantle Messages 对 Opus 5.0 关闭 effort 更新（5.1+ 才支持）。
:::

:::card Azure OpenAI 与 Foundry
- Azure OpenAI 的 OpenAI 协议（Responses、Chat、Images、Embedding）挂在 `https://{resourceName}.openai.azure.com/openai/v1` 或自定义 `baseURL`；`api-version` 默认 `v1`，也支持 deployment 风格 `/deployments/{model}` 路径与 `useDeploymentBasedUrls`。
- 默认用 `api-key` 头发送资源密钥（`AZURE_OPENAI_API_KEY`）；`apiKey: false` 时移除 `Authorization` 并让调用方自带凭据（例如 Microsoft Entra ID token）。
- Claude 模型通过 Azure AI Foundry 的 Anthropic Messages 端点 `https://{resourceName}.services.ai.azure.com/anthropic/v1`，使用 `x-api-key`（Foundry 拒绝 `api-key`）。
- Azure 的 Responses API 只在原生 `.openai.azure.com` 且路径/查询符合 `openai/v1/responses?api-version=v1` 时允许 WebSocket channel（55 分钟轮换，去掉 `api-version` 查询参数）。
:::

:::detail Converse 线格式、事件流与 Azure 路径规则
**Bedrock Converse 请求与流**

- `BedrockConverseBody`：`modelId`、`messages`（user/assistant 内容块：`text`、`image`、`audio`、`video`、`document`、`toolResult`、`toolUse`、`reasoningContent`、`cachePoint`）、`system`（文本或 cachePoint 块）、`inferenceConfig`（`maxTokens` / `temperature` / `topP` / `stopSequences`）、`toolConfig`（`toolSpec` 与 `toolChoice`：auto/any/tool）、`additionalModelRequestFields`、`serviceTier`、`guardrailConfig`、`outputConfig`（结构化输出 JSON Schema）、`requestMetadata`。
- `nativeField` 为 `additionalModelRequestFields`：未声明的 native 选项合并到该字段；`serviceTier` 选项转为顶层 `serviceTier: { type }`，`guardrailConfig` / `outputConfig` 也由 native 选项映射；models.dev 的速度档位在 `converse` 上除 priority/flex 外会通过 body 覆盖写入 `additionalModelRequestFields.service_tier`。
- 流帧来自 `BedrockEventStream` 二进制解析（`:event-type` 映射到 JSON 键）：`messageStart`、`contentBlockStart`（可含 toolUse 起点）、`contentBlockDelta`（`text` / `toolUse.input` / `reasoningContent.text|signature|redactedContent`）、`contentBlockStop`、`messageStop`、`metadata`（usage）、`exception`。
- 推理：`reasoningContent.reasoningText.signature` 与 `redactedContent` 以 base64 往返；结束后分别以 native metadata 的 `signature` / `redactedData` 存回，下一轮回放为对应块。
- 终止：`malformed_model_output` / `malformed_tool_use` 直接报错；停用原因映射后 finish，工具调用优先标 `tool-calls`；用量字段 `inputTokens`/`outputTokens`/`cacheReadInputTokens`/`cacheWriteInputTokens`。
- 缓存：`cachePoint` 块由 `BedrockCache` 生成；`capabilities.cache.explicit` 默认 true，断点与 TTL 遵循 Bedrock 规则（应用推理 profile ARN 等非 Claude 发布 ID 可用模型 `targets` 扩展）。
- 鉴权与签名：`BedrockAuth` 要求 SigV4 不接受 `apiKey`、bearer 模式需要 token；`BaseURL` 可用 Effect 在构造期读取 region 并校验；Mantle 独立使用 `service: "bedrock-mantle"`。

**Azure 路径与细节**

- `root` 由 `baseURL` 或 `https://{resourceName}.openai.azure.com/openai` 构造；`proxy` 判断自定义 baseURL 是否不属于 `.openai.azure.com`：
  - deployment 模式：`{root}/deployments/{modelID}` 并在 query 加 `api-version`；
  - 原生 host：`{root}/v1` + `api-version` 查询（代理/自定义 host 不补 `/v1`，只透传用户 query）。
- `key(header)` 会先移除 `authorization` 再按 `api-key` 或 `x-api-key` 注入密钥；Messages 端点位于 `https://{resourceName}.services.ai.azure.com/anthropic/v1`（或自定义 baseURL 直接使用），同样带 `api-version` 之外的 `queryParams`。
- `responses` 自定义 `Api.http` 复用 `OpenAIResponses.protocol` 与 compaction endpoint，但把 transport 换成带启用条件的 WebSocket channel：仅当 URL 协议为 `https:`、host 以 `.openai.azure.com` 结尾、pathname 以 `/openai/v1/responses` 结尾且 `api-version=v1` 时启用；执行时还会删除 `api-version` 查询参数。
- 旧 `@ai-sdk/azure` 包在主包迁移时由 `AISDKNative` 按 `shape`（`completions` 或 `useCompletionUrls`）改写为 `@opencode/ai/providers/azure/chat`，否则落到 `azure/responses`。
:::

## 7. 其他原生协议与聚合网关

:::card Mistral Chat 与 Cohere Chat
- **Mistral Chat** 虽共享 `/chat/completions` 路径，但保留独立协议：`thinking` 内容块、`document_url` / `input_audio`、`tool_choice: "any"`、工具 ID 清洗 `MistralToolID`、`prompt_cache_key`、`prompt_mode: "reasoning"` 等；SSE 以 `[DONE]` 终止，缺少 `finish_reason` 被视为 incomplete-stream。
- **Cohere Chat v2** 端点 `/chat`（base `https://api.cohere.com/v2`）：首条 system 消息内联；SSE 事件是 `message-start`、`content-start/delta/end`、`tool-plan-delta`、`tool-call-start/delta/end`、`message-end`；未知事件类型被忽略以保持向前兼容。
- Mistral 支持 `reasoning_effort`、`safe_prompt`、文档页/图限制、`parallel_tool_calls`；Cohere 支持 `thinking: { type, tokenBudget }`，usage 读取 `tokens.input_tokens/output_tokens/reasoning_tokens` 与 `cached_tokens`。
- 两者都只覆盖文本/部分媒体与函数工具，没有命名空间/异步工具等 Responses 级扩展，均由 `Protocol.make` 做协议级归一。
:::

:::card 聚合网关与多格式提供商
- **OpenRouter**：在 OpenAI Chat 与 Open Responses 上扩展 `openrouter-chat` / `openrouter-responses` 协议，透传 `provider` 路由、`models`、`plugins`、`debug`、`user`、`usage`、`reasoning`、`web_search_options`；Chat 侧把 `reasoning_details` 原样回放并默认随 `usage.include` 汇总用量。
- **OpenCode 推理网关**：一个 Provider 同时提供 OpenAI Chat、Anthropic Messages、OpenAI Responses、Gemini、Google Interactions、Mistral Chat 六种语言协议，按模型目录推荐选择；各协议使用独立的路径前缀与鉴权头，例如 Anthropic 用 `/inference/anthropic/v1` + `x-api-key`，Google 用 `/inference/google/v1beta` + `x-goog-api-key`，OpenAI 系共用 `/inference/openai/v1`。
- **Cloudflare AI Gateway**：Chat 与决策走 REST 网关端点；Responses 与 Messages 为保留请求形状（system 块、`minimal` effort 等）走 provider-native passthrough 端点；模型 ID 前缀 `openai/` → Responses、`anthropic/` → Messages、`workers-ai/` → Chat（附加 Workers AI 兼容），其余走 Chat。
- **Google Vertex / Bedrock Mantle**：多协议绑定在同一 Provider 下，分别通过 publisher 路径/方法（`:streamRawPredict` 等）或 Mantle 前缀区分，并各自调整签名、头部与模型版本门槛。
- 这些网关的共同实现套路是：`Api.http` 复用既有 Protocol，用 `Protocol.extend` 改 body/options，用 `with()` 改 baseURL/auth/headers/metadataKey，必要时自定义 transport。
:::

:::detail 网关路径、网关选项与协议扩展点
**Mistral Chat 与 Cohere Chat**

- Mistral：`fromRequest` 使用 `MistralOptions` 解析 `safePrompt`、`documentImageLimit`、`documentPageLimit`、`parallelToolCalls`、`reasoningEffort`、`promptMode`、`promptCacheKey`；工具定义强制 `strict: false`；流解析用 `ToolStream` 管理跨分片的参数与自动生成缺失的工具 ID（`MistralToolID`）。Vertex 上的 Mistral 去掉 `prompt_cache_key` 并使用 `:streamRawPredict`。
- Cohere：`fromRequest` 把 system 放在首条消息（多段时转为内容数组），中途 system 更新包成 `<system-update>` 用户文本；工具结果支持文件时把 `image_url` 放进 tool 消息（Command A+ 实际接受）；`finish_reason` 映射中 `TIMEOUT` 归为 provider 错误；`UnknownEvent` 把未知 `type` 转为 no-op，仅保留已知事件解析。
- 两者均复用 `Lifecycle` 与 `ToolStream` 将块级流事件生成统一的 `text-delta` / `reasoning-delta` / `tool-input-*` / `finish`。

**OpenRouter**

- `Providers/openrouter.ts` 定义 `OpenRouterOptions`（`debug`、`models`、`plugins`、`provider`、`reasoning`、`usage`、`user`、`web_search_options`）。
- Chat 协议是 `Protocol.extend(OpenAIChat.protocol, { id: "openrouter-chat", nativeKeys: [...options, "promptCacheKey"], from })`：`from` 调用 `OpenAIChat.fromRequest(request, { cacheControl, replayReasoningDetails: compatibility.reasoningField === "reasoning_content", assistant })`，其中 assistant 回调把 reasoning 文本与 `reasoning_details` 按 OpenRouter 习惯重组；`bodyOptions()` 加入 `usage`（默认 `{ include: true }`）、`provider`、`plugins`、`models`、`reasoning`（`fitReasoning` 把 `max_tokens` 夹到输出限制以内且不低于 1024）等。
- Responses 协议是 `Protocol.extend(OpenResponses.protocol, { id: "openrouter-responses", nativeKeys: SharedOptions, from })`，只追加共享路由选项；API 能力设 `{ cache: { affinity: true, explicit: gatewayCache(modelID) } }`，由 `gatewayCache()` 按上游 ID 判断：Anthropic 风格设 true，Qwen/Alibaba 用 `QWEN` 目标（不含工具断点）。

**OpenCode 网关**

```ts
// providers/opencode.ts：同一 Provider 下的多协议绑定
const anthropic = { baseURL: "https://opencode.ai/inference/anthropic/v1", auth: Provider.apiKey(env, { header: "x-api-key" }) }
const google = { baseURL: "https://opencode.ai/inference/google/v1beta", auth: Provider.apiKey(env, { header: "x-goog-api-key" }) }
Provider.make({
  id: "opencode",
  baseURL: "https://opencode.ai/inference/openai/v1",
  auth: Provider.apiKey("OPENCODE_API_KEY"),
  catalog: opencodeCatalog,                    // 按 chat-completions / messages / responses / generate-content / interactions / mistral-chat 分组
  apis: {
    language: [
      OpenAIChat.api,
      AnthropicMessages.api.with({ ...anthropic, metadataKey: "anthropic" }),
      OpenAIResponses.api.with({ metadataKey: "openai", options: (id) => mergeRequestOptions(statelessResponses, { native: openAIDefaultOptions(id) }) }),
      Gemini.api.with({ ...google, metadataKey: "google" }),
      GoogleInteractions.api.with({ ...google, metadataKey: "google" }),
      MistralChat.api.with({ metadataKey: "mistral" }),
    ],
  },
})
```

- 未收录的模型 ID 走 `apis.language[0]` 即 Chat Completions；内置模型按 `recommended_api` 或分组键选择协议，`metadataKey` 保证每家协议的 native 元数据（如 thinking signature、openai options）落回正确命名空间。
- 图像、语音、转录、视频、决策等 kind 也各自绑定协议与路径；例如语音模型统一走 OpenAI speech 但放开 `language` 参数，决策走 System One（`/inference/systemone/v1`）与 OpenAI decisions。

**Cloudflare AI Gateway 与 model 分发**

```ts
export const model: ProviderPackage.Model<Settings, ...> = (modelID, settings) => {
  const provider = cloudflareAIGateway(settings)
  const native = settings.baseURL === undefined
  if (modelID.startsWith("openai/"))
    return provider.model(native ? modelID.replace(/^openai\//, "") : modelID, { api: "responses" })
  if (modelID.startsWith("anthropic/"))
    return provider.model(native ? modelID.replace(/^anthropic\//, "").replaceAll(".", "-") : modelID, { api: "messages" })
  if (modelID.startsWith("workers-ai/"))
    return provider.model(modelID.slice("workers-ai/".length), { api: "chat-completions", compatibility: CloudflareShared.workersAICompatibility })
  return provider.model(modelID, { api: "chat-completions" })
}
```

- 原生模式下 Responses 与 Messages 需要各自的 passthrough baseURL 与 `cf-aig-authorization` 头（由 code 内 `passthrough()` / `gatewayAuth` 处理）；自定义 `baseURL` 时所有模型都留在 REST 网关上并通过 `cf-aig-*` headers 传递元数据、缓存 TTL、cache key 等设置。

**Google Vertex 的路径分支**

- `google-vertex/messages.ts` 导出 `/messages` 变体；主 `googleVertex` Provider 的 `mistral` 沿用 `MistralChat.protocol` 的流帧但路径为 `/{model.id}:streamRawPredict`，`responses` 可用 `statelessResponses` 与 OpenAI 选项，`chat` 与 `interactions` 也各有 entrypoint 子路径；`labels` 与 service tier header 通过 `Protocol.extend` 与 `headers` 注入，不改变协议核心。
:::

## 8. 兼容层配置：compatibility、capabilities 与兼容包

:::card 兼容字段的归属
- **`compatibility`**（`ProviderCompatibility` / `Model.Compatibility`）：线协议方言开关；Provider 级作为默认、模型级覆盖（浅合并）。Provider 级不允许放模型版本特性（`supportsThinkingBlockBinding` / `supportsEffortUpdates` / `supportsSystemUpdates` 只在模型级）。
- **`capabilities`**：模型能接受什么，例如工具 strict/choice/freeform/updates/async、推理 effort/updates/blockBinding、缓存 implicit/explicit/affinity、systemUpdates、store、streamUsage、serviceTier。
- `ModelResolver` 把 `compatibility` 中与能力相关的 6 个键（`CAPABILITY_KEYS`: supportsPromptCacheKey、streamUsage、supportsEffortUpdates、supportsSystemUpdates、supportsThinkingBlockBinding、cacheFormat）翻译进 `capabilities`，其余字段保留为 `LanguageModelCompatibility` 传给 Provider 包；模型级配置 `capabilities` 只暴露 `tools`/`freeform`/`input`/`output`/`temperature`/`reasoning` 等子集。
- 配置写法：`providers.<id>.compatibility`（所有模型默认）、`providers.<id>.models.<modelID>.compatibility`（模型覆盖），或 `import { Model } from "@opencode/schema"` 的兼容 schema；老配置里的 `options.includeUsage: false` 会被映射成 `streamUsage: false`（compatibility 里显式值优先）。
:::

:::card 兼容开关速查
- `maxTokensField`：Chat 输出上限字段（`max_tokens` / `max_completion_tokens`）；`reasoningField` / `requireReasoning`：Chat 推理回放字段与强制非空。
- `requireAssistantAfterTool` / `requireAssistantContent`：Chat 工具消息之间的 assistant 间隔与空内容形态；`streamUsage` / `requireFinishReason`：Chat 的 `stream_options` 与缺少 finish_reason 的严格度。
- `supportsPromptCacheKey` / `cacheFormat`：是否发送 body 内 `prompt_cache_key` 与显式缓存标记布局（`anthropic` 三目标或 `alibaba` 去掉工具）；`cache.ttl` 由模型 `cache` 配置传入。
- `requireSignature`：Anthropic Messages 回放历史 thinking 块时是否要求签名；`supportsThinkingBlockBinding` / `supportsEffortUpdates` / `supportsSystemUpdates`：Anthropic/Bedrock/Responses 的版本特性开关。
- `mediaInput`（decision 路由）：System One 决策协议读取媒体的位置（`assets` / `state` / `root`）；`sanitizer` / `requireAssistantContent` / `zaiToolStream` 等属于内部 `LanguageModelCompatibility`，由 Provider 预置而非用户配置 schema 字段。
- 缺省探测：Chat 有 provider/baseURL/modelID 启发式；Anthropic/Responses 有 `claudeVersion()` 与 GPT-6+ 版本判断；Gemini/Interactions 有 `gemini-2.5`、`gemini-<3` 模型族正则。显式 `compatibility` / `capabilities` 永远优先于探测。
:::

:::card 两个通用兼容包与旧 SDK 桥
- `@opencode/ai/providers/openai-compatible`：`requireBaseURL: true`、`idFromSettings: true`（settings 的 `provider` 可替换实际宿主 ID）、`auth: Provider.apiKey([])`；语言 API 为 `[ChatCompletions, Responses]`，另有 `responses` / `images` / `embeddings` / `speech` / `transcriptions` / `decisions` 子路径入口，decision 用 System One 并声明 `mediaInput: "root"`。
- `@opencode/ai/providers/anthropic-compatible`：`requireBaseURL: true`、`idFromSettings: true`，鉴权支持 `x-api-key` 与 bearer，仅提供 Messages（走 `compatibleApi` 普通 SSE）。
- 两者在 `models-dev.ts` 的 `COMPATIBLE` 集合中：路由把真实 `provider` ID 写进模型 `settings`，使一个通用包能正确区分多个宿主并保留各自 metadata/凭据语义。
- 旧 `@ai-sdk/*` 与 `ai-sdk:` 前缀通过 `AISDKNative` 重写到原生入口（如 `@ai-sdk/openai-compatible` → `@opencode/ai/providers/openai-compatible`、`@ai-sdk/anthropic` → `anthropic`、`@ai-sdk/google` → `google`、`@ai-sdk/azure` 依据 `shape` 选 `azure/chat` 或 `azure/responses`）；没有映射的包仍可由 `AISDK` 适配器以 `LanguageModelV3` 方式运行，经 `mapBodyToProviderOptions` 与 `fetch` 拦截接入统一执行器。
:::

:::detail 兼容字段表、能力翻译与配置样例
| 字段 | 生效协议 | 作用 | 缺省行为 |
| --- | --- | --- | --- |
| `reasoningField` | Chat | 助手消息回放推理文本的字段名（`reasoning_content` / `reasoning` / `reasoning_text` 或自定义） | 取流中观察到的字段，否则 `reasoning_content`；未配置且未要求时可能省略 |
| `requireReasoning` | Chat | 每条历史助手消息都带推理字段，即使为空 | 有 `reasoningField`、DeepSeek 宿主或模型 ID 含 deepseek 时为 true |
| `maxTokensField` | Chat | 输出上限字段名 | 按 provider/baseURL 探测，非兼容宿主默认 `max_completion_tokens` |
| `requireFinishReason` | Chat | 流结束必须出现 `finish_reason` | true；否则报 `incomplete-stream` |
| `requireAssistantAfterTool` | Chat | 工具结果后、下一条 user 前插入 assistant | 仅 Mistral 模型族（mistral/devstral/codestral/pixtral/mixtral）默认 true |
| `supportsPromptCacheKey` | Chat / Responses / Mistral | 是否接受 body 内 `prompt_cache_key` | 仅显式为 true 时发送 body key（头级 affinity 不受限） |
| `streamUsage` | Chat | 是否发送 `stream_options.include_usage` | true；旧配置 `includeUsage:false` 会映射为 false |
| `cacheFormat` | Chat / Anthropic / 网关 | 显式 `cache_control` 断点目标集（`anthropic` = tools+system+messages；`alibaba` = system+messages） | 继承 API / models.dev 能力；无显式能力时不放标记 |
| `requireSignature` | Messages | 历史无签名 thinking 块是丢弃还是报错 | 按 Provider/模型探测；兼容宿主通常 false |
| `supportsThinkingBlockBinding` | Messages / Converse | 是否支持 `block_binding.prefix_mismatch_behavior` | 按 Claude 版本（≥5.1）或 `capabilities.reasoning.blockBinding` 判断 |
| `supportsEffortUpdates` | Messages / Responses / Bedrock Mantle | 是否支持逐条消息 effort 更新（`configuration_update` / system 消息） | 按模型能力/版本（Opus 5+、Claude 5.1+、GPT-6+、Claude 5.1+ on Mantle）判断 |
| `supportsSystemUpdates` | Messages / Chat / Gemini | 是否原生接受中途 system 消息（否则包成 `<system-update>` 文本） | 模型能力 `systemUpdates`；Messages 按模型 ID 探测 |
| `mediaInput` | Decision（System One） | 决策协议读取媒体的位置 | `assets` / `state` / `root` 由目录或配置决定 |

**能力与兼容的翻译（`model-resolver.ts`）**

```ts
const CAPABILITY_KEYS = [
  "supportsPromptCacheKey", "streamUsage", "supportsEffortUpdates",
  "supportsSystemUpdates", "supportsThinkingBlockBinding", "cacheFormat",
] as const

// compatibility → AI 包 capabilities
// cacheFormat "anthropic" → explicit targets [tools, system, messages]
// cacheFormat "alibaba"   → explicit targets [system, messages]
// supportsPromptCacheKey  → cache.affinity
// supportsEffortUpdates  → reasoning.updates
// supportsThinkingBlockBinding → reasoning.blockBinding
// supportsSystemUpdates  → systemUpdates
// streamUsage            → streamUsage
// 其余字段（reasoningField/maxTokensField/requireSignature 等）经 Struct.omit 保留并作为 LanguageModelCompatibility 传给 Provider 包
```

**配置样例（`opencode.jsonc`）**

```jsonc
{
  "providers": {
    "corp-gateway": {
      "name": "Corp Gateway",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "https://llm.corp.example/v1",
        "apiKey": "{env:CORP_GATEWAY_API_KEY}"
      },
      "compatibility": {
        "maxTokensField": "max_tokens",
        "reasoningField": "reasoning_content",
        "streamUsage": false,
        "supportsPromptCacheKey": true
      },
      "models": {
        "corp-reasoner": {
          "name": "Corp Reasoner",
          "compatibility": { "requireReasoning": true },
          "capabilities": {
            "tools": true,
            "input": ["text", "image"],
            "output": ["text"],
            "temperature": false
          },
          "limit": { "context": 200000, "output": 32000 }
        }
      }
    },
    "corp-anthropic": {
      "name": "Corp Anthropic",
      "package": "@opencode/ai/providers/anthropic-compatible",
      "settings": {
        "baseURL": "https://claude.corp.example/v1",
        "apiKey": "{env:CORP_ANTHROPIC_KEY}"
      },
      "compatibility": { "requireSignature": false, "cacheFormat": "anthropic" }
    }
  }
}
```

- `package` 指向 `/responses` 子路径（`@opencode/ai/providers/openai-compatible/responses`）时，包入口会强制使用 Responses 协议；默认通用包入口则走 Chat Completions。配置无单独的 `api` 字段，协议由 Provider 目录推荐、包入口或内置 Provider 的 API 顺序决定。
- 旧版 v1 配置的 `@ai-sdk/openai-compatible` 会在迁移时被映射为原生 `openai-compatible`，`interleaved` / `includeUsage` 等旧选项会被翻译到 `compatibility`。
:::

## 9. 请求执行管线与接入新协议

:::card 一次请求的编译顺序
- `resolveRequestOptions()`：`applyAsyncTools` 折叠异步工具历史 → `normalizeToolHistory` 修复缺失/错配的工具结果并延后乱序 system 更新 → 合并 model options 与生成参数；按 `capabilities` 去掉模型不支持的 `temperature` / `topP` / `topK`。
- `prepareRequest()`：代理字符清理 → `restoreClasses` 恢复 Message/ToolEntry 类型 → 工具去重与 schema 投影（`ToolSchemaProjection`）→ 工具增量计划/折叠（`planToolUpdates` / `mapToolUpdates`）→ `applyEffortUpdates` → `applyCachePolicy` 注入缓存断点 → API 默认 headers。
- `compile()`：校验 baseURL 与强制 `tool_choice` 名称 → `protocol.body.from(resolved)` 生成厂商 body → `Protocol.withNative` 合并未知 native 键 → `Endpoint` 渲染 URL 并叠加 query/header/body overlay → `Auth` 生成最终请求 → `transport.execute`。
- 响应侧：`protocol.stream.event` 解码帧 → `initial/step/terminal` 状态机产出 `StreamEvent` → `requireTerminalEvent` 保证必须出现 `finish`（否则 `incomplete-stream`）→ `priced()` 在 `step-finish` / `finish` 上按模型价格估算 `usage.cost`（provider 自报优先）。
- 编译期错误（缺少 baseURL、非法 tool_choice、本地 `file:` 引用未读入、不支持的压缩等）都在发请求前失败，错误类型统一为 `AIError`。
:::

:::card 三条接入路线
- **复用协议加 Provider**：只需 `Provider.make({ id, baseURL, auth, apis: { language: [OpenAIChat.api.with({ compatibility, capabilities })] } })`；差异少时用 `with({ path, headers, options, metadataKey, baseURL })`，需要按模型 ID 改写时用函数形式的 `options` / `capabilities` / `compatibility`。
- **扩展现有协议**：`Protocol.extend(base, { id, nativeKeys, from, stream, supportsEffortUpdates, toolUpdates })` 只改请求构造或流式事件，保留父协议解码；Responses 系列通过 `ProviderAdapter` 注入 `lowerMedia` / `lowerToolChanges` / hosted tools；Anthropic 兼容宿主用 `AnthropicMessages.compatibleApi()` 去掉 beta 传输。
- **全新线协议**：实现 `Protocol.make({ id, body: { from }, stream, nativeKeys, nativeField?, ... })`；用 `Api.http({ name, kind: "language", protocol, path, transport, headers, compact })` 定义部署；在 Provider 的 `apis.language` 中登记并导出 `model(modelID, settings)` 包入口（`Provider.entrypoint` 或手写 `(id, settings) => provider.model(id, { api })`），更新 `providers.ts` 与 `packages/ai/package.json` 的 `exports`；若接入 models.dev，则让模型 `api` 记录的协议键与 `sdk.opencodeai` 指向新入口。
:::

:::card 测试、压缩与错误边界
- `compileRequest`（`@opencode/ai/testing`）可只编译不发送，核对 `{ api, protocol, model, body, metadata }`；`@opencode/ai/testing` 与 HTTP recorder 录制/回放各协议流帧，适合验证兼容开关。
- 原生压缩能力由 `Api.compact` 声明：目前语言协议里 Responses 系列声明 `endpoint`（OpenAI 还带 `trigger`），其他协议没有声明；Provider 策略 `compaction.type: "native"` 会在 `ModelResolver` 校验阶段报 `UnsupportedCompactionError`，需改用 summary 或改用支持压缩的模型。
- 错误统一由各协议调用 `classifyProviderFailure()`（并带 `reportedCode` / `providerErrorMessage`）归类为 `RateLimit` / `ContextOverflow` / `Provider` / `Network` 等；重试策略与 `retryAfter` 见 [@opencode/ai 请求通道与重试](open:model-02-ai-route-retry)。
- 不要在协议层做上下文预算或压缩代码判断：窗口、overflow 收缩、媒体预算、指令增量都在上下文装配层完成，本层只负责线格式与流式归一。相关边界见 [执行生命周期](open:04-step-lifecycle) 与 [缓存与 Provider 适配](open:11-caching-providers)。
:::

:::detail 编译管线伪代码、协议骨架与接入步骤
```text
// packages/ai/src/route/client.ts → compile/streamRequestWith 伪代码
resolveRequestOptions(request)            // applyAsyncTools → normalizeToolHistory → merge generation/options; drop unsupported sampling
prepareRequest(request)                   // sanitize → restore classes → dedupe/tool schema projection
                                          // → planToolUpdates/mapToolUpdates → applyEffortUpdates → applyCachePolicy → API headers
compile(request):
  requireBaseURL(request)
  body = Protocol.withNative(api.protocol, resolved, api.protocol.body.from(resolved))
  prepared = api.transport.prepare({ body, request, endpoint, auth, encodeBody, middleware, webSocket })
streamRequestWith(runtime):
  compiled = compile(request)
  stream = api.protocol.stream:
    for each frame from api.transport.execute(prepared):
      event = decode(api.protocol.stream.event, frame)
      [state, out] = api.protocol.stream.step(state, event)
      emit out (optionally raw stream events when request.includeRaw)
    onHalt(state) emits remaining reasoning/tool/finish
  requireTerminalEvent(stream)            // must see finish
  priced(events)                          // estimate cost from usage when provider didn't report it
```

**最小协议骨架**

```ts
// 包内协议文件（例如 packages/ai/src/protocols/my-protocol.ts）示意
import { Effect, Schema } from "effect"
import { Api } from "../api.js"
import { Framing } from "../route/framing.js"
import { Protocol } from "../route/protocol.js"

type Body = { model: string; input: unknown[]; stream: true }
const Event = Schema.Struct({
  type: Schema.String,
  delta: Schema.optional(Schema.String),
  done: Schema.optional(Schema.Boolean),
})

export const protocol = Protocol.make({
  id: "my-protocol",
  nativeKeys: ["myOption"],
  body: {
    from: (request) => Effect.succeed({ model: request.model.id, input: [], stream: true as const }),
  },
  stream: {
    event: Protocol.jsonEvent(Event),
    initial: () => ({ finish: false }),
    step: (state, event) =>
      Effect.succeed([
        { ...state, finish: state.finish || event.done === true },
        // 实际实现在这里调用 Lifecycle / ToolStream 产出 text-delta、tool-input-* 等 StreamEvent
        event.delta ? [] : [],
      ] as const),
    terminal: (event) => event.done === true,
    onHalt: () => Effect.succeed([]),
  },
})

export const api = Api.http({
  name: "my-protocol",
  kind: "language",
  protocol,
  path: "/generate",
  framing: Framing.sse,
})
```

**接入清单**

1. 已有协议能覆盖时优先 `Provider.make` + `with()`，不要复制协议文件；仅当字段/流语义差异无法用兼容开关表达时才 `Protocol.extend`。
2. 新协议至少提供：请求 lowering（system/消息/工具/媒体/采样/缓存/native）、流式事件状态机（增量文本、推理、工具增量、finish、usage）、错误分类（`classifyProviderFailure`）、结束保证（`terminal` / `onHalt` 产出 `finish`）。
3. 如果协议有专有能力（命名空间、异步工具、工具更新、effort 更新、原生压缩、WebSocket），在 `Protocol` 上设置对应标志与 `Api.compact`，并让 `capabilities`/`compatibility` 控制开启条件。
4. 为 `providers.ts`、`package.json` 的 `exports`、`providers/catalog`（若有）和 models.dev 路由入口补齐导出；必要时在 `core/aisdk-native.ts` 增加旧 AI SDK 包映射。
5. 用 `compileRequest` 与录制/回放 cassette 覆盖：请求 shape、工具增量、reasoning 回放、缓存标记、finish/usage、错误分类。
:::

## 10. 横向差异对照

:::card 选型直觉
- **Chat Completions**：兼容面最广，绝大多数第三方网关与自建兼容层都从它开始；缺少命名空间/异步工具/工具增量等高级能力时会在编译期折叠为普通消息与扁平工具。
- **Responses**：OpenAI 新模型与支持 Responses 的网关首选；语义化 item、WebSocket、原生压缩、hosted tools 最完整，但第三方实现差异要靠 Open Responses 基线与 Adapter 兜底。
- **Messages**：Claude / Anthropic 风格网关；块级内容、显式 4 断点缓存、thinking 签名与 beta 头是核心差异，兼容宿主往往需要关闭签名校验或去掉 beta 传输。
- **Gemini / Interactions**：Google 原生路线；路径带模型、`thoughtSignature` 回放与 `continuationToken` 续传是关键；Interactions 适合需要保存会话状态或 hosted tools 的场景。
- **Converse / Mistral / Cohere**：紧贴厂商或云平台的协议（Bedrock 多模型/签名、Azure 多协议宿主、Mistral 独立思考块、Cohere v2 事件流），直接接对应内置 Provider 最省事，自己复刻收益不大。
:::

:::detail 主要协议横向对照表
| 维度 | Chat Completions | Responses（基线 + 扩展） | Anthropic Messages | Gemini / Interactions | Bedrock Converse |
| --- | --- | --- | --- | --- | --- |
| 端点 | `POST /chat/completions` | `POST /responses`（可 `/responses/compact`） | `POST /messages`（官方 `?beta=true`） | `:streamGenerateContent?alt=sse` / `POST /interactions` | `POST /model/{modelId}/converse-stream` |
| 系统提示 | `role: "system"` 消息（或块数组） | `input` 首条 `developer` message | 顶层 `system` 块数组 | `systemInstruction` / `system_instruction` | 顶层 `system`（可带 `cachePoint`） |
| 工具定义 | `tools.function` / `custom`，`strict?` | `tools.function` / `custom` / `namespace` + hosted tools | `tools.input_schema` | `functionDeclarations` / `tools.function` | `toolConfig.toolSpec` |
| 工具结果 | `role: "tool"` + `tool_call_id`（富媒体提升到 user） | `function_call_output`（字符串或内容数组） | user 消息内 `tool_result` 块（可带富媒体） | `functionResponse`（媒体按版本处理） | `toolResult` 块（支持图片/文档） |
| 推理回放 | 助手消息上的 `reasoning_*` / `reasoning_details` / `reasoning_opaque` | `reasoning` item + `encrypted_content`，或 `summary` | `thinking` + `signature` / `redacted_thinking` | `thought` + `thoughtSignature` | `reasoningContent`（signature / redactedContent） |
| 流式帧 | SSE `data:` chunk + `[DONE]` | 语义化 SSE 事件（`response.*`）或 WebSocket channel | 具名 SSE 事件（`message_*` / `content_block_*`） | SSE JSON（`candidates` / `interaction.*`） | AWS 二进制 event-stream 帧 |
| 用量语义 | `prompt_tokens` / `completion_tokens`（含 `prompt_tokens_details`） | `input_tokens` / `output_tokens`（含缓存/推理明细） | `input_tokens` 非缓存 + 独立 cache read/write 字段，多迭代求和 | `promptTokenCount` / `candidatesTokenCount` / `thoughtsTokenCount` / `cachedContentTokenCount` | `inputTokens` / `outputTokens` / `cacheRead/WriteInputTokens` |
| 缓存 | 隐式（`prompt_cache_key` + TTL 可选），或网关式 `cache_control` | 隐式（`prompt_cache_key`，`include` / 无显式断点或上游标记） | 显式 `cache_control`，最多 4 断点，5m/1h | 隐式缓存 + 可选 `cachedContent` | 显式 `cachePoint` 块 |
| 原生压缩 | 无（`Api.compact` 未声明） | OpenAI：`/responses/compact` endpoint + `contextManagement`/trigger；其他宿主的支持视协议/适配而定 | `context_management.edits`（`compact_20260112`，beta 头） | Gemini：`continuationToken` 续传；无断点压缩 API | 无（Provider 层走 summary） |
| 特殊能力 | 工具流 `tool_stream`、parallel_tool_calls、service_tier、freeform | 命名空间、async tools、工具增量、effort 更新、hosted tools、WebSocket | 中途 system/工具增删、effort 更新、thinking block binding、server tools | thoughtSignature、长响应续传、Google Interactions store/previous id | 多模型托管（Claude/OpenAI/开放权重）、SigV4/bearer、guardrail |

> 表中"无原生压缩"仅指 `Api.compact` 未声明；所有 Provider 仍可通过模型设置 `compaction.type: "summary"`（默认）在上下文层压缩。Responses 的 `contextManagement` 与 Anthropic 的 `context_management` 属于协议内高级能力，具体启用条件与 Provider 支持见第 3、4、6 节。
:::

## 11. 排障与落地建议

:::card 常见不兼容症状与开关
- `400 max_tokens` 字段被拒或旧模型不接受 `max_completion_tokens`：设 `compatibility.maxTokensField` 为 `max_tokens`（或反之）；部分宿主同时拒绝 `stream_options` 时设 `streamUsage: false`。
- 工具调用回放报错、缺 assistant 间隔或空 content 不被接受：试 `requireAssistantAfterTool`、`requireAssistantContent`；工具名含 `.` 等字符时由 `flattenRequest` 自动替换为 `_`。
- 历史消息顺序错误 / 工具调用缺结果：`normalizeToolHistory` 会补空结果的工具错误消息，并把 tool 与下一条消息之间的 system 更新延后；协议层需要确保工具结果与工具调用在同一轮可对应。
- 推理文本丢失或被拒：Chat 配置 `reasoningField` / `requireReasoning`；OpenRouter/Kimi 需要 `reasoning_details` 透传；Anthropic thinking 报签名错误时检查 `requireSignature` 与模型版本能力。
- 缓存不命中：先确认模型 `capabilities.cache`（implicit / explicit / affinity）与 `cacheFormat`；Gemini 只用最后一个缓存断点，自动策略在长工具循环里会避免每步在尾部建缓存；`supportsPromptCacheKey` 为 false 时不会发 body 的 `prompt_cache_key`。
- 原生压缩不可用或启动时报错：确认所选 API 声明了 `compact.endpoint` / `trigger`（仅 Responses 系列具备）；否则把 Provider/模型 `compaction` 设为 `{ "type": "summary" }`。
:::

:::card 落地路线建议
- 接入第三方兼容网关：优先 `providers.<id>.package: "@opencode/ai/providers/openai-compatible"` 并写 `compatibility`；需要 Responses 时换成 `@opencode/ai/providers/openai-compatible/responses`；Anthropic 风格用 `anthropic-compatible`。
- 接入官方厂商：优先用内置 Provider 插件与包（`openai`、`anthropic`、`google`、`amazon-bedrock`、`azure`、`openrouter` 等），让 models.dev 的 `recommended_api`、目录能力与内置 `compatibility` 决定协议，不要再手工复刻。
- 只在以下情况写代码：新协议或新认证方式（写 `Protocol.make` + `Api.http` + Provider 包）；现有协议的私有字段/流差异（`Protocol.extend`）；特殊宿主路由（自定义 Provider 包的 `model()` 分发，如 Cloudflare 的模型前缀）。
- 版本升级时重点复核：模型 `recommended_api` 是否变化、models.dev 是否新增协议键或 `capability` 字段、Provider 包是否换了 `metadataKey`/`baseURL`、以及旧 AI SDK 映射是否被新入口替代。
:::

:::card 相关阅读
- 模型、Provider 目录、凭据与变体：[Provider 与模型解析](open:model-01-providers-models-auth)
- 请求通道、错误分类与重试：[`@opencode/ai` 请求通道与重试](open:model-02-ai-route-retry)
- 缓存断点、窗口上限与 Provider 适配：[缓存与 Provider 适配](open:11-caching-providers)
- 接入实例与配置写法：[扩展开发入门](open:extend-03-extension-guide)、[配置配方](open:config-02-examples)
- 工具定义与执行结果如何进入请求：[工具注册、执行与快照](open:tools-01-tool-registry)
:::

:::detail 排障速查表与可复制配置
| 现象 | 最可能原因 | 处理 |
| --- | --- | --- |
| 400 `Unsupported parameter: max_completion_tokens` | 宿主只认 `max_tokens` | `compatibility.maxTokensField: "max_tokens"` |
| 流没有 usage / 宿主 400 拒绝 `stream_options` | 某些 OpenAI-compatible 实现不支持 `include_usage` | `compatibility.streamUsage: false`，或模型 `capabilities.streamUsage` 由目录设为 false |
| 回放下一条 user 前报 tool 消息顺序错误 | 宿主要求在 tool 结果后追加 assistant | `compatibility.requireAssistantAfterTool: true` |
| 助手消息带 tool_calls 且 `content: null` 被拒 | 宿主要求空字符串 | 由 Provider 兼容项 `requireAssistantContent: true`（内部配置）处理 |
| 推理字段丢失或回放失败 | 宿主字段名不同或要求每条都带 | `reasoningField: "reasoning_content"` / `"reasoning"`，必要时 `requireReasoning: true` |
| Claude 历史 thinking 报 signature 错误 | 兼容网关不返回/不校验签名 | `requireSignature: false`（仅对不校验签名的兼容宿主） |
| 显式缓存未生效 | 缺少 `cache_control` 或断点超过 4 个 | 检查 `cacheFormat` 与 `capabilities.cache.explicit`，减少手写断点；注意 `maxBreakpoints` |
| 启动报 `Provider compaction is not supported by …` | 该模型 API 未声明 `compact` | 改 `compaction: { "type": "summary" }`，或换 OpenAI Responses 模型 |
| 404 或路径错误 | baseURL 已包含版本前缀又被 path 拼接，或 Azure deployment 模式不匹配 | 检查 `settings.baseURL`、Azure `useDeploymentBasedUrls` / `api-version`、Anthropic 宿主是否应使用 `/v1/messages` |

```jsonc
{
  "providers": {
    "gateway-chat": {
      "name": "Gateway Chat",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "https://gateway.example/v1",
        "apiKey": "{env:GATEWAY_API_KEY}"
      },
      "compatibility": {
        "maxTokensField": "max_tokens",
        "reasoningField": "reasoning_content",
        "streamUsage": false,
        "requireAssistantAfterTool": true
      },
      "models": {
        "gw-coder": {
          "name": "GW Coder",
          "limit": { "context": 128000, "output": 16000 },
          "capabilities": { "tools": true, "input": ["text", "image"], "output": ["text"] }
        }
      }
    },
    "gateway-responses": {
      "name": "Gateway Responses",
      "package": "@opencode/ai/providers/openai-compatible/responses",
      "settings": { "baseURL": "https://gateway.example/v1", "apiKey": "{env:GATEWAY_API_KEY}" },
      "models": {
        "gw-responses-model": {
          "name": "GW Responses Model",
          "limit": { "context": 200000, "output": 32000 }
        }
      }
    }
  }
}
```
:::

## 12. 源码索引

:::detail 源码位置
- 协议与 Api：`packages/ai/src/{api,apis,apis.ts,model,provider,provider-package}.ts`、`packages/ai/src/route/{protocol,endpoint,send,auth,client,executor,transport/http,transport/websocket-pool}.ts`
- 协议实现：`packages/ai/src/protocols/{openai-chat,open-responses,openai-responses,anthropic-messages,gemini,google-interactions,bedrock-converse,bedrock-event-stream,mistral-chat,cohere-chat,openai-freeform,shared}.ts`、`protocols/utils/{open-responses-options,responses-compaction,responses-checkpoint,responses-hosted-tools,bedrock-auth,bedrock-cache,bedrock-media,claude-model,cache,tool-stream,lifecycle,media-input,mistral-tool-id}.ts`
- Provider 暴露与兼容开关：`packages/ai/src/providers/{openai,openai-compatible,openai-compatible/responses,anthropic,anthropic-compatible,google,google-vertex,google-vertex/messages,amazon-bedrock,amazon-bedrock/mantle/*,azure,opencode,openrouter,deepseek,groq,moonshot,meta,xai,alibaba,zai,zai-coding-plan,cloudflare-ai-gateway}.ts`、`packages/ai/src/cache-policy.ts`、`packages/ai/src/{tool-history,async-tools,tool-updates,effort-updates,provider-error,cost}.ts`
- 目录、路由与配置：`packages/core/src/{models-dev,model-resolver,model,aisdk,aisdk-native}.ts`、`packages/core/src/v1/config/migrate.ts`、`packages/schema/src/{model-compatibility,model,provider,config/provider}.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
