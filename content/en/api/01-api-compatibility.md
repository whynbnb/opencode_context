---
level: deep
minutes: 18
summary: A layer-by-layer look at LLM wire-protocol compatibility: request and streaming differences across OpenAI Chat Completions (completions), Responses, Anthropic Messages, Gemini, Converse and more, plus the Provider / Api / Protocol layering, compatibility switches, models.dev routing and implementation routes for adding a new protocol.
tags: [API compatibility, Chat Completions, Responses, Messages, Gemini, Converse, Protocol adaptation]
questions:
  - How do OpenAI Chat Completions (completions) and OpenAI Responses differ, and how does OpenCode support all kinds of OpenAI-compatible hosts?
  - What are the request and streaming differences among Anthropic Messages, Gemini generateContent / Interactions, Bedrock Converse, Mistral and Cohere?
  - How are Provider, Api, Protocol and Endpoint/Auth/Transport layered, and which API does a model select?
  - How do models.dev api / recommended_api, the compatibility field and the openai-compatible / anthropic-compatible packages work?
  - What code changes are needed to add a new Provider or a brand-new wire protocol, and which switches should compatibility troubleshooting start from?
source: OpenCode v2.6.7 (adc7011828)
---
# API Compatibility Schemes: Protocol Differences and Implementation Routes

You do not have to read the long text first: start with the three visual demos below — see how the same conversation looks in each protocol, how a model selects a protocol, and how compatibility switches change the request.

:::widget apiprotocol

:::widget apiroute

:::widget apicompat

:::detail Scope and source basis
> Corresponding source: `packages/ai/src/{api,apis,provider,model,cache-policy,tool-history,async-tools,tool-updates,effort-updates,provider-error}.ts`, `packages/ai/src/protocols/{shared,openai-chat,open-responses,openai-responses,anthropic-messages,gemini,google-interactions,bedrock-converse,mistral-chat,cohere-chat}.ts`, `packages/ai/src/providers/*.ts`, `packages/ai/src/route/*`, `packages/core/src/{models-dev,model-resolver,aisdk,aisdk-native}.ts`, `packages/schema/src/{model-compatibility,provider,config/provider}.ts`

"API compatibility" here does not mean forwarding requests to a translation service. Instead, `@opencode/ai` encodes and decodes between the **unified `LLMRequest` / `StreamEvent` contract** and each vendor's wire protocol, then layers Provider host bindings and compatibility switches on top:

- `Protocol` only owns "common request → vendor-native body" and "stream frames → common `StreamEvent`"; it deliberately knows nothing about URLs or authentication.
- `Api` binds path, headers, transport and optional compaction capability around a protocol, representing "one protocol deployed on a host".
- A `Provider` package organizes several `Api`s by model, and `ModelResolver` layers credentials, the model catalog, compatibility fields and timeout/encoding/TLS policy on top.
- Third-party compatible gateways and legacy `@ai-sdk/*` packages eventually land on the same `Protocol`/Provider machinery.

So "completions-style compatibility", Responses compatibility and Anthropic Messages compatibility are all the same **layering + different Protocol codecs + different compatibility switches**. For how context assembly and cache breakpoints are produced before reaching this layer, see [Caching and Provider Adaptation](open:11-caching-providers); for model resolution and credentials see [Providers and Model Resolution](open:model-01-providers-models-auth).
:::

## 1. Overview: Four Layers and Built-in Protocols

:::card Four layers
- `Protocol`: `LLMRequest → native body` and `wire stream → StreamEvent` codec; it does not know URL, headers or auth.
- `Api`: protocol + path + headers + transport + optional `compact` capability; `Api.http` uses HTTP transport, while `Api.make` uses a custom function that directly yields events.
- `Provider` package: `apis: { language: [...] }` declares the supported APIs, and **the first list entry is the default**; `Api.with` overrides baseURL, auth, metadataKey, options, capabilities and compatibility for a host.
- `Endpoint` / `Send` / `RequestExecutor` / `Transport`: build the URL, overlay body/query/headers, apply Auth, and handle timeouts/TLS/encoding plus SSE, event-stream or WebSocket transport.
:::

:::card Map of built-in language protocols
- `chat-completions`: the OpenAI Chat Completions dialect, `POST /chat/completions` + SSE `data:` chunks; it covers the most hosts.
- `responses`: the Open Responses baseline and OpenAI / xAI / Meta / OpenRouter Responses extensions, `POST /responses` + semantic event stream.
- `messages`: Anthropic Messages and compatible variants, `POST /messages` + named SSE events.
- `generate-content`: Gemini `:streamGenerateContent` with automatic `continuationToken` resumption; `interactions`: Google's stateful `/interactions` API.
- `converse`: Bedrock Converse with binary AWS event-stream framing; `mistral-chat` and `cohere-chat` keep their own dialects.
- Images, speech, transcription, video, embedding and decision are also separate kinds with their own protocols; this chapter focuses on language model (chat) protocols.
:::

:::card How a model selects an API
- A Provider package's built-in `catalog` groups models by **API name**; a matching model uses the API of its group, and unlisted models fall back to `apis.language[0]`.
- Each model in the models.dev catalog carries an `api` record (protocol key → `base_url` / `sdk` / `capabilities` / `compatibility`) and an optional `recommended_api`.
- Routing prefers the entry for `recommended_api` when available; otherwise it takes the first protocol with an `opencodeai` entrypoint, and only falls back to the AI SDK adapter when there is no native package.
- Built-in providers usually put a chosen protocol first as the default: OpenAI defaults to Responses (4 audio/search models use Chat), the OpenCode gateway defaults to Chat, Google defaults to Gemini, Bedrock defaults to Converse, Azure defaults to Responses.
:::

:::detail Layer interfaces, catalog priority and model definitions
```ts
// Protocol: codec contract (packages/ai/src/route/protocol.ts)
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

// Api: a Protocol deployed on a host (packages/ai/src/api.ts)
interface Http<Name, Compact, Body> extends LanguagePatch, LanguageApi<Name> {
  name: Name                         // e.g. "chat-completions" / "responses" / "messages"
  kind: "language"
  protocol: Protocol<Body, unknown, unknown, unknown>
  path: EndpointPart<Body>          // a string, or computed from body/request (Gemini, Bedrock, Azure)
  headers?: (input: { request: LLMRequest }) => Record<string, string>
  transport: Transport<Body, any, unknown>
  compact: Compact                   // { endpoint?, trigger? }, decides native compaction capability
}
```

- **Protocol vs deployment**: a `Protocol` is the "semantic API contract" that only understands `LLMRequest`; an `Api` owns baseURL, path, headers, auth and transport. That is why DeepSeek, TogetherAI, Cerebras and others can reuse `OpenAIChat.protocol` without copying a parser for each vendor.
- **Provider model selection** (`packages/ai/src/provider.ts`): in `Provider.make({ apis, catalog })`, `Catalog = { [apiName]: { [modelID]: Definition } }`. `model(modelID)` first runs `bundled(catalog, apis, modelID)` to find the model in the catalog by API name and obtain its `api` name; if not found, `select()` takes `apis.language[0]`. Passing an explicit `definition.api` selects another API; `Provider.entrypoint(provider, { api })` forces an API for package entries such as `providers/openai-compatible/responses`.
- **models.dev routing** (`packages/core/src/models-dev.ts`):
  1. Read every protocol entry in the model's `api` record and parse `sdk.opencodeai` (e.g. `@opencode/ai/providers/openai-compatible`) and `sdk.aisdk`; `@opencode/ai/*` entrypoints unknown to this build count as having no package.
  2. `eligible` accepts entries with an `opencodeai` or `aisdk` package for chat models. Except for Vertex (`recommended` false), providers prefer the protocol matching `recommended_api` when eligible, otherwise the first eligible protocol in the `api` record.
  3. When the final package is `@opencode/ai/providers/openai-compatible` / `anthropic-compatible` (the `COMPATIBLE` set), `modelInfo()` injects the original `provider` ID into the model's `settings` so the generic package knows which host it stands in for.
  4. `routeCompatibility()` extracts only a few model-level compatibility signals: `max_tokens_field` → `maxTokensField`, `reasoning_field` → `reasoningField`, `media_input` → `mediaInput`, and `effort_updates` / `system_updates` explicitly true → `supportsEffortUpdates` / `supportsSystemUpdates`.
- **Built-in language API examples**:
  - `openai`: `[Responses, ChatCompletions]`; in the catalog 40 models go through `responses` and 4 (`gpt-5-search-api`, `gpt-audio`, `gpt-audio-1.5`, `gpt-audio-mini`) go through `chat-completions`; unlisted models default to Responses.
  - `opencode`: `[ChatCompletions, Messages, Responses, Gemini, Interactions, MistralChat]`; its bundled catalog groups models by API (Claude under messages, newer Gemini under interactions, Mistral Large under mistral-chat), and unlisted IDs default to Chat Completions.
  - `openai-compatible`: `[ChatCompletions, Responses]`, default Chat; `anthropic-compatible`: only `Messages`, using the `compatibleApi` path without Anthropic's beta transport.
- **Snapshot distribution** (v2.6.7 `models-dev/snapshot.txt`): roughly chat-completions 8982, responses 2005, messages 1572, converse 199, generate-content 97, interactions 57, cohere-chat 19 language-protocol entries. A model may list several APIs, so this describes coverage rather than the number of models.
:::

## 2. OpenAI Chat Completions (completions) Compatibility Route

:::card Wire format essentials
- Endpoint `POST {base}/chat/completions`; requests use a flat `messages` array (`system` / `user` / `assistant` / `tool`), and streaming returns SSE `data:` JSON chunks terminated by `[DONE]`.
- Assistant output arrives incrementally in `choices[0].delta`: `content`, reasoning fields and `tool_calls[]` (function name plus JSON argument string fragments); `finish_reason` appears at the end.
- Tools go out as `tools: [{ type: "function", function: { name, description, parameters, strict? } }]` and also support `type: "custom"` free-text/grammar tools; tool results replay as `role: "tool"` with `tool_call_id`.
- Media uses `image_url` / `video_url` / `input_audio` / `file`; sampling uses `temperature`, `top_p`, `frequency_penalty`, `presence_penalty`, `seed`, `stop`.
- Final usage requires `stream_options.include_usage: true` (`capabilities.streamUsage` defaults to on; a few hosts can turn it off).
:::

:::card Compatibility switches
- `maxTokensField`: `max_completion_tokens` or `max_tokens`; when unset it is detected from provider / baseURL (DeepSeek, Moonshot, Together, Z.AI, Nvidia, Cerebras, Cloudflare and others use `max_tokens`).
- `reasoningField` / `requireReasoning`: the assistant field that replays reasoning text (`reasoning_content` / `reasoning` / `reasoning_text`); DeepSeek or an explicit field defaults to including that field on every assistant message.
- `streamUsage` turns off `stream_options`; `requireFinishReason` (default true) requires a `finish_reason` in the stream; `requireAssistantAfterTool` inserts an assistant message between tool results and the next user message.
- `supportsPromptCacheKey` controls the body's `prompt_cache_key` (when unset it follows the API/Provider preset `cache.affinity`, otherwise only explicit true sends it); `cacheFormat` selects the explicit `cache_control` breakpoint layout (`anthropic` or `alibaba`).
- `requireAssistantContent` (internal compatibility flag: write `""` instead of `null` when an assistant message only carries tool calls) and `zaiToolStream` are preset by specific Providers and are not exposed in the generic config schema.
:::

:::card Host dialects and extension patterns
- Direct reuse: DeepSeek and similar hosts only change `baseURL`/`auth` and `compatibility`; Groq, Moonshot, Z.AI, Alibaba, Meta, OpenRouter and others use `Protocol.extend(OpenAIChat.protocol, { id, nativeKeys, from })` to add private option fields while keeping the original stream parser.
- Multi-protocol Providers: one Provider can mount Chat, Responses and Messages together (Moonshot, Meta, Alibaba, the OpenCode gateway, etc.), with the actual protocol chosen by the model's `recommended_api` or the package entrypoint.
- Generic compatible packages: `@opencode/ai/providers/openai-compatible` has Chat Completions as the first language API and `with({ compatibility })` tunes a gateway; hosts needing Responses use the `@opencode/ai/providers/openai-compatible/responses` package entrypoint.
- Tool names and schemas: `Protocol.make` automatically calls `flattenRequest()` for protocols without native namespaces, flattening `namespace.tool` into `namespace_tool` and replacing illegal characters in replayed history with `_`.
:::

:::detail Request lowering, stream parsing and host differences
**Request side (`fromRequest` in `openai-chat.ts`)**

- **system**: omitted when `request.system` is empty; with cache hints on a model that supports explicit markers, it sends a `role: "system"` content-block array with `cache_control`; otherwise it joins the text into one system message. Mid-conversation `Message.system(...)` updates are wrapped as `<system-update>…</system-update>` user text (`wrappedSystemUpdate`) when `capabilities.systemUpdates` is false.
- **tools**: when `tools` is empty but history contains tool calls/results, it sends `tools: []` (to avoid hosts like Anthropic-via-LiteLLM and Bedrock requiring the field whenever tool history exists); it is omitted when there are no tools and no history.
- **reasoning replay**: the field name, `reasoning_details` and `reasoning_opaque` come first from reasoning-part native metadata. Structured details support OpenRouter's `reasoning.text/summary/encrypted` and Kimi's `summary/encrypted`; summary deltas merge by `index` and always write `reasoning_content` alongside. The OpenRouter variant explicitly keeps `reasoning_details` replay.
- **tool calls**: regular functions write `tool_calls[].function.arguments` (a JSON string); custom tools write `type: "custom"` and encode free text into JSON arguments under the `OpenAIFreeform` convention (optional `// @options:` first line plus Lark/Regex grammar). Gemini's OpenAI-compatible surface carries signatures in tool-call `extra_content.google.thought_signature` and replays them unchanged.
- **media**: audio must be inline and becomes `input_audio` (base64 or data URL); images/videos/files use `image_url`/`video_url`/`file`. Images/audio/files inside tool results are hoisted into user message content as attachments (some hosts reject rich media inside tool messages).
- **output limit**: `compatibility.maxTokensField` wins; otherwise `detectMaxTokensField()` decides, returning `max_completion_tokens` by default and `max_tokens` for the compatible hosts above.
- **host detection**: `detectSupportsStore` sends explicit `store: false` only on OpenAI/Azure hosts; `detectSupportsStrictMode` turns off `strict` for Moonshot, Together, Cloudflare AI Gateway and Nvidia; `detectZaiToolStream` sends `tool_stream: true` for newer Z.AI GLM tool requests.
- **caching**: `cache_control` is attached to content only when `explicitCache(request)` says markers are supported; `prompt_cache_key` is sent only when `capabilities.cache.affinity` is explicitly true, clamped to 64 Unicode characters; TTL goes through `Cache.openAIRequestTTL()` (`24h` → `prompt_cache_retention`, other TTLs → `prompt_cache_options.ttl`).

**Stream side (`protocol.stream`)**

```text
SSE data: {...} → OpenAIChatEvent
  choices[0].delta.content            → text-delta
  delta.refusal                       → mark refusal while still emitting text
  delta.reasoning_* / reasoning_details → reasoning-delta (one response-wide reasoning channel)
  delta.tool_calls[]                  → tool-input-delta (accumulate JSON arguments by index)
  event.usage / choices[0].usage      → usage (Moonshot etc. put usage on the choice)
  choices[0].finish_reason            → finish
  event.error                        → classifyProviderFailure(...)
```

- When tool-call indexes are missing, matching falls back to `id`, batch position or the latest index to tolerate sparse fragments from compatible hosts; after the tool-argument stream ends, `parseToolInput` parses them uniformly (empty string becomes `{}`).
- `finish_reason` mapping: `stop` / `length` / `content_filter`→`content-filter` / `tool_calls`→`tool-calls`; `error` and `network_error` throw `AIError.Provider`; `incomplete-stream` is produced when finish_reason is missing or no terminal event arrived.
- The response-level `onHalt` hook emits unclosed reasoning blocks, tool calls and `finish` at stream end; on finish, `usage.cost` is estimated from usage (provider-reported cost wins).
- Typical dialects: DeepSeek's `max_tokens` plus forced `reasoning_content` replay; Groq's `reasoning_format: "parsed"`, `reasoning` field and `strict: false`; Moonshot's `thinking: { type, keep }` option with separate Anthropic/Responses entrypoints; Z.AI's `thinking` / `tool_stream` and `max_tokens`; Alibaba's `enable_thinking` / `thinking_budget` and Qwen cache format (skipping tool-definition breakpoints).
:::

## 3. Responses: Open Responses Baseline and OpenAI Extensions

:::card Core differences from Chat Completions
- Requests use an `input` item array instead of `messages`: typed entries such as `message` (developer / user / assistant), `function_call`, `function_call_output`, `custom_tool_call`, `reasoning`, `compaction` and `configuration_update`.
- The system prompt goes first in `input` as a **developer message**, not in top-level `instructions` (a source comment notes that GPT-6.2 models never cache top-level `instructions`).
- Streaming is semantic events rather than uniform chunks: `response.output_item.added/done`, `response.output_text.delta`, `response.function_call_arguments.delta`, `response.reasoning_summary_text.delta`, `response.completed|incomplete|failed`, and more.
- **Stateless by default**: `statelessResponses = { native: { store: false, include: ["reasoning.encrypted_content"] } }`, so history is fully replayed by the client every turn and encrypted reasoning is carried back verbatim.
:::

:::card OpenAI Responses extensions
- Transport supports HTTP SSE and a reusable WebSocket channel (with the `openai-beta: responses_websockets=2026-02-06` header and 55-minute rotation); Azure enables WebSocket only on the native `.openai.azure.com/.../openai/v1/responses?api-version=v1` URL.
- Native compaction: the `/responses/compact` endpoint plus `contextManagement` / `compact_threshold` trigger compaction, and `compaction` items can appear in the stream.
- Tool enhancements: native `namespaces`, `asyncTools` (`async: true` and `running` tool results), `toolUpdates` (`additional_tools` incremental declarations), and per-message effort updates via `configuration_update`.
- Hosted tools and extension items: `web_search_call`, `file_search_call`, `code_interpreter_call`, `mcp_call`, `image_generation`, `video_read`, `clock`, persistent reasoning items (`reasoning_deadline` / `current_time_reminder`) and more.
- Options cover `store`, `reasoningEffort`, `reasoningSummary`, `textVerbosity`, `serviceTier`, `include`, `truncation`, `maxToolCalls`, `parallelToolCalls`, `allowedTools`, `topLogprobs`, `metadata`, `safetyIdentifier`.
:::

:::card Open Responses baseline
- `OpenResponses` is a provider-neutral subset of Responses: shared request construction (`lowerConversation` / `lowerGeneration`) and stream event parsing, reused by openai-compatible (responses package), Azure, Bedrock Mantle, OpenCode, OpenRouter, Meta, xAI and others.
- Differences are injected via `ProviderAdapter` and `Protocol.extend`: media lowering, hosted-tool vocabularies, error wrapping, extra native fields and control flow.
- Capability gating: `supportsEffortUpdates` is enabled only when model `capabilities.reasoning.updates === true`; tool updates and async tools are sent natively only by the OpenAI Responses extension, while other hosts fold or flatten them.
- Host special cases: Meta Muse moves video/audio in tool output to the following user message; xAI drops presence/frequency penalties, adds `top_k`/`min_p` and can include `x_search` / `image_generation` hosted tools.
:::

:::detail Request lowering, event mapping, compaction and transport details
**Request side**

- `lowerConversation()` lowers common messages into `input` items:
  - system / system updates → `{ type: "message", role: "developer", content: "..." }`; effort updates → `configuration_update`; tool increments → `additional_tools` (only the OpenAI extension supports them; other adapters fold them into the top level).
  - user → `{ type: "message", role: "user", content: [...] }` with `input_text` / `input_image` / `input_file` / `input_video` / `input_audio` items (images carry `detail`, audio carries `audio_url`, PCM adds `format.sample_rate`).
  - assistant → text is split into `message` items (`output_text`) by item id / phase; reasoning is assembled into `reasoning` items (`summary` + `encrypted_content`); tool calls become `function_call` or `custom_tool_call` (`status: "completed"`).
  - tool → `function_call_output` or `custom_tool_call_output`; output can be a string or an `input_text`/media content array, keeping images/PDF as native inputs.
  - `compaction` parts → `compaction` items; async tools with a running result produce no entry while `asyncTools` is enabled, waiting for the final result.
- `lowerGeneration()` maps `max_output_tokens`, sampling, `store`, `metadata`, `safety_identifier`, `top_logprobs`, `prompt_cache_key`, `include`, `reasoning: { effort, summary }`, `text.verbosity`, `service_tier`, `max_tool_calls`, `parallel_tool_calls` and `truncation`.
- Tool definitions: `type: "function"` (top-level `name/description/parameters/strict`), `type: "custom"` (`format: text|grammar`), `namespace` (OpenAI extension) plus each hosted tool definition; `allowedTools` generates `tool_choice: { type: "allowed_tools", mode, tools }`.
- Media adapter hooks (OpenAI extension): videos referenced through the Files API send `input_video_reference`; inline audio sends `input_audio` (PCM with sample rate). The OpenAI extension's `reasoning` also supports `mode` / `context` and `experimental.persistentReasoning`.

**Stream side**

```text
response.output_item.added       → create item (message / function_call / custom / reasoning / compaction)
response.output_text.delta       → text-delta
response.reasoning_summary_text.delta / reasoning_text.delta → reasoning-delta
response.function_call_arguments.delta → tool-input-delta
response.output_item.done        → finish tool call / reasoning item
response.completed / incomplete  → finish (reason: stop / length / content-filter / tool-calls)
response.failed / error          → AIError (classifyProviderFailure)
```

- Event parsing passes through `normalize()` first: it mints IDs for items lacking `id` (some gateways drop them; Bedrock Mantle uses `item_id` in `output_item.done`) and tolerates untyped keep-alive frames.
- Usage semantics are inclusive totals: `input_tokens` already includes cache read/write and `output_tokens` already includes reasoning; the public `Usage` derives non-cached input and breakdowns afterwards.
- `response.incomplete`'s `incomplete_details.reason` maps to `length`, `content-filter` or `unknown`; a `response.completed` with tool calls finishes as `tool-calls`.
- `providerFailure()` pulls message and status from `error`, `response.error` or the top level of the event, then hands them to `classifyProviderFailure`.
- **Compaction**: `ResponsesCompaction.make()` builds `/responses/compact` requests (keeping only wire fields like `model/input/instructions/previous_response_id/service_tier/reasoning/text/include/parallel_tool_calls/tools/prompt_cache_*`); it first runs `foldToolUpdates(stripEffortUpdates(request))` and sends system as a developer message so the prefix matches normal requests for caching. It parses `response.compaction` output (compaction / reasoning / user / assistant / developer items). `ResponsesCheckpoint` separately provides checkpoint requests via `mechanism: "trigger"`. xAI declares only endpoint compaction and rejects automatic `contextManagement` compaction.
- **Transport**: `OpenResponsesChannel.transport` supports a reusable WebSocket channel (`rotateAfterMs` default 55 minutes, 24 hours for xAI) and HTTP SSE; OpenAI adds the `openai-beta` header on WS, and xAI disables `previous_response_id` continuation when `store: false` and sends the full history each step.
:::

## 4. Anthropic Messages Compatibility Route

:::card Wire format essentials
- Endpoint `POST /messages`: the official host path carries `?beta=true`, the fixed header `anthropic-version: 2023-06-01`, and `anthropic-beta` headers added from the request body. Compatible hosts use the plain path without the beta query parameter.
- **system is top-level** in `system: [{ type: "text", text, cache_control? }]` and never enters `messages`; `messages` only alternates user/assistant content-block arrays: `text`, `image`, `document`, `video`, `tool_use`, `tool_result`, `thinking`, `redacted_thinking`, `server_tool_use`, server tool results and `compaction`.
- `max_tokens` is required (default `32000`); tool definitions use `input_schema`; tool choice supports `auto`/`any`/`none`/`tool` plus `disable_parallel_tool_use`.
- Streaming uses **named SSE events**: `message_start`, `content_block_start`, `content_block_delta` (`text_delta` / `input_json_delta` / `thinking_delta` / `signature_delta`), `content_block_stop`, `message_delta`, `message_stop`, `ping` and `error`.
:::

:::card Advanced capabilities and beta headers
- Explicit caching: content blocks / tools / system can carry `cache_control: { type: "ephemeral", ttl? }` with at most 4 breakpoints allocated in `tools → system → messages` order; TTL supports `5m` / `1h`.
- Mid-conversation updates: `systemUpdates` allows system messages after user/tool messages carrying `output_config.effort`, and native tool add/remove content blocks (`tool_addition` / `tool_removal`); enabled by model capability or Claude version (Opus 5+ / 5.1+).
- Reasoning: `thinking` supports `enabled` (a required budget below `max_tokens`, minimum 1024), `adaptive` and `disabled`; `block_binding` / `redacted_thinking` replay faithfully; per-turn effort updates via `output_config.effort`.
- Native compaction: `compact_20260112` edits in `context_management.edits` (optional `trigger` threshold, `pauseAfterCompaction`, `instructions`), with `compaction` blocks appearing in the stream and history.
- `requiredBetaHeaders()` computes beta headers from the body: always `interleaved-thinking-2025-05-14`, plus `compact-2026-01-12`, `mid-conversation-output-config-2026-07-01`, `inline-tools-2026-09-15`, `fast-mode-2026-02-01`, `thinking-binding-controls-2026-08-01`.
:::

:::card Compatible hosts and variants
- `@opencode/ai/providers/anthropic-compatible` only binds baseURL and `x-api-key`/bearer auth and uses `AnthropicMessages.compatibleApi()` (plain HTTP+SSE without Anthropic's beta transport); `baseURL` is required.
- Variants use `Protocol.extend` or `compatibleApi({ protocol })`: Z.AI allows `thinking: { type: "enabled" }` without a budget; Moonshot / Alibaba turn off `requireSignature`; Meta presets `thinking: { type: "adaptive", display: "omitted" }`.
- Deployment differences: Anthropic on Vertex uses the `:streamRawPredict` path, strips `model` from the body and adds `anthropic_version: "vertex-2023-10-16"`; Bedrock Mantle serves `/anthropic/v1` and turns off effort updates for Opus 5.0; Azure Foundry uses `services.ai.azure.com/anthropic/v1` with `x-api-key` instead of `api-key`.
:::

:::detail Request lowering, stream state machine, caching and usage
**Request side (`fromRequest`)**

- **system**: filters empty text and writes a `text` block array with per-block `cache_control`.
- **messages**: user media blocks (image/document/video) are sent as base64, URL or `file_id`; assistant text and tool_use combine into one assistant message; tool results merge into consecutive `tool_result` blocks of one user message (adjacent tool-result user messages are merged), with error results carrying `is_error: true`; rich tool-result content (text/image/document/video) is kept as a block array rather than JSON text.
- **tool choice**: omitted when no tools are declared (and no `tool_addition`) because Anthropic rejects tool_choice without tools; `cache_control` is allocated across tools / text blocks / system blocks in 4-breakpoint budget order, and exceeding it calls `warnDropped`.
- **reasoning signatures**: when replaying historical `thinking`, if the model needs a signature and the block lacks one, `requireSignature` decides between failing and dropping it (detected from model/provider when unset; compatible hosts often set false); `block_binding.prefix_mismatch_behavior` defaults to `drop_block` on supporting models.
- **budget and options**: `fitThinking()` clamps `budget_tokens` into `[1024, max_tokens)`; `output_config` carries both `effort` and the JSON Schema output format; `context_management.edits` are decoded from native options and converted to snake_case fields.
- **beta headers**: `transport().prepare()` computes required betas from the final body and merges them with existing `anthropic-beta` headers (deduplicated, comma-separated).

**Streaming and usage**

- `mapFinishReason()`: `end_turn` / `stop_sequence` / `pause_turn` → `stop`; `max_tokens` / `model_context_window_exceeded` → `length`; `tool_use` → `tool-calls`; `refusal` → `content-filter`.
- `mapUsage()` sums Anthropic's **non-overlapping** counts: `inputTokens = input_tokens + cache_read_input_tokens + cache_creation_input_tokens`; with `iterations` (server tool loops) it sums per iteration; `outputTokens` includes thinking and keeps the `output_tokens_details.thinking_tokens` breakdown.
- `content_block_start` handles `compaction` (buffered in `state.compactions[index]` and emitted as a compaction part at the end), `tool_use`/`server_tool_use`, `thinking` and `redacted_thinking` (arriving whole without deltas); unknown block types are ignored for forward compatibility.
- Mid-conversation system messages and tool additions/removals are sent natively only when position constraints hold (the previous non-system message is user or tool); otherwise they are folded or deferred before the next assistant message.
- Error events `error` and HTTP errors go through `classifyProviderFailure`; `stop_details` on `message_delta` preserves content-filter categories.
:::

## 5. Gemini generateContent and Google Interactions

:::card Gemini generateContent
- The model is embedded in the path: `/models/{model}:streamGenerateContent?alt=sse`; the request body uses `contents: [{ role: "user" | "model", parts: [...] }]` instead of messages/input.
- `systemInstruction` is a separate top-level field; part types are `text` (`thought?: boolean`, `thoughtSignature?`), `inlineData`, `fileData`, `functionCall` and `functionResponse`.
- Tools go through `tools[].functionDeclarations[]` (with `parametersJsonSchema`, accepting JSON Schema directly); `toolConfig.functionCallingConfig.mode` is `AUTO`/`NONE`/`ANY` (with `allowedFunctionNames` for a forced tool).
- `generationConfig` holds `maxOutputTokens`, sampling, `stopSequences` and `thinkingConfig` (`thinkingBudget` is clamped below the output cap, plus `thinkingLevel` / `includeThoughts`).
- SSE responses can be split across requests when hitting the output cap or dropping a connection: responses carry `continuationToken` and `finishReason: "CONTINUATION"`, and the custom transport resends the original body with the token to continue.
:::

:::card Google Interactions
- A more stateful Google interface: `POST /interactions` with `input` as a step array: `user_input` / `model_output` / `thought` / `function_call` / `function_result` / `system_input` (including `added_tools`/`removed_tools`).
- Supports `store` and `previous_interaction_id` continuation, or `continuation_token` in stateless/resumed mode; response events are `interaction.created`, `interaction.status_update` and `interaction.completed`.
- Terminal status `requires_action` means the client must execute tools; `requires_continuation` means another request with the token is needed; `failed` / `cancelled` throw. The transport reconnects at most 3 times without progress.
- Shares the Gemini JSON Schema sanitizer with Gemini, and its `native` option names are `thinkingLevel`, `thinkingSummaries`, `previousInteractionId`, `store`, `serviceTier` and `safetySettings`.
:::

:::card Shared adaptations of both Google routes
- **thoughtSignature replay**: Gemini 3+ reasoning/tool-call signatures must be carried back verbatim; historical tool calls missing signatures fall back to the sentinel `skip_thought_signature_validator`; parallel calls only need one signature (`lowerToolCall` logic).
- **function call IDs**: Gemini 1.x/2.x ignore or reject explicit `functionCall.id`, so IDs are omitted for model IDs below 3; 3+ keep them matched by `functionResponse.id`.
- **tool-result media**: Gemini 2.5 and earlier do not accept media nested in `functionResponse.parts` (nor nested fileData video), so they are split into a separate user text+media turn; Gemini 3+ can nest them in `functionResponse.parts`.
- **system updates and continuity**: mid-conversation system updates are wrapped as `<system-update>` user text; if they follow a functionResponse turn they start a new user turn (Gemini rejects extra parts in a tool-response turn); parallel tool results merge into one `functionResponse` user turn.
- **caching and usage**: Gemini uses implicit caching (explicit `cachedContent` can be passed as a native option); usage reads `promptTokenCount` / `candidatesTokenCount` / `thoughtsTokenCount` / `cachedContentTokenCount` / `toolUsePromptTokenCount` and normalizes them.
:::

:::detail Paths, bodies, continuation and Vertex details
**Paths and auth**

- `Google` Provider: baseURL `https://generativelanguage.googleapis.com/v1beta`, auth header `x-goog-api-key`, env vars read in order `GOOGLE_GENERATIVE_AI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`.
- `Google Vertex` Provider: Gemini paths depend on the model mode: regular models use `/models/{model}:streamGenerateContent?alt=sse`, tuned endpoints starting with `endpoints/` use `/{model}:streamGenerateContent?alt=sse` directly; Anthropic Messages uses `/{model}:streamRawPredict` with `anthropic_version`; Mistral also uses `:streamRawPredict` and drops `prompt_cache_key`; Vertex patches inject Gemini's `labels` native field and the `serviceTier` header (`x-vertex-ai-llm-shared-request-type`).
- Vertex location mapping: `global` → `aiplatform.googleapis.com`, `eu`/`us` → `aiplatform.<loc>.rep.googleapis.com`, other regions → `<loc>-aiplatform.googleapis.com`; auth supports Express Mode `apiKey`, `accessToken` or Application Default Credentials.

**Gemini request details**

- `nativeField` is `generationConfig`: unknown native fields merge into `generationConfig` (`Protocol.withNative`), with explicitly mapped keys taking precedence.
- `thinkingConfig`: `budgetTokens`/`thinkingBudget` pass through `fitThinkingBudget` to stay below `maxOutputTokens` (a source comment notes Gemini accepts a budget above the output limit, but then the answer is empty); supports `thinkingLevel` and `includeThoughts`.
- Generated images replay as model-role `inlineData` media parts, preserving prior outputs for multi-turn image editing.
- The stream parser emits `thought` text as reasoning blocks, accumulates `functionCall` deltas into tool calls, and does not require replaying `functionResponse` as tool-result blocks; `promptFeedback.blockReason` maps to `content-filter`.
- `mapFinishReason`: `STOP` → `stop` (`tool-calls` when tools were called), `MAX_TOKENS` → `length`, safety filtering → `content-filter`; `MALFORMED_FUNCTION_CALL` / `UNEXPECTED_TOOL_CALL` / `NO_IMAGE` / `TOO_MANY_TOOL_CALLS` / `MISSING_THOUGHT_SIGNATURE` / `MALFORMED_RESPONSE` are classified as errors.

**Google Interactions details**

- The stream parser tracks `interaction.id`, `continuation_token` and status: when `completed` has `status === "requires_continuation"` it resumes with the token; with `store=true`, resumption may send `previous_interaction_id` and omit `input`; each `NextRequest` marker starts the next stream segment; after 3 consecutive reconnects without progress it gives up and classifies the last error.
- `toolUpdates` supports native `system_input` `added_tools` / `removed_tools`; `tool_choice` supports `auto` / `any` / `none` and `{ allowed_tools: { mode: "any", tools: [...] } }`; tool arguments stream via `arguments_delta`.
- `mapUsage` reads `total_input_tokens` / `total_cached_tokens` / `total_output_tokens` / `total_thought_tokens` / `total_tokens` and accumulates usage across continued segments.
:::

## 6. Bedrock Converse / Mantle and Azure Multi-Protocol Hosts

:::card Bedrock: Converse and Mantle routes
- **Converse**: `POST https://bedrock-runtime.{region}.amazonaws.com/model/{modelId}/converse-stream`; auth prefers a bearer token (`AWS_BEARER_TOKEN_BEDROCK` or `apiKey`), otherwise SigV4 signing (static credentials, profile or the AWS default chain). The body uses `messages` / `system` / `toolConfig` / `inferenceConfig` / `additionalModelRequestFields` / `serviceTier` and more, with AWS binary event-stream framing for the response.
- **Mantle**: the same Provider also mounts Responses, Chat Completions and Anthropic Messages, default base `https://bedrock-mantle.{region}.api.aws`, with `/v1` and `/anthropic/v1` prefixes and SigV4 service `bedrock-mantle`; `metadataKey` is marked `bedrock` or `mantle` respectively so native metadata never mixes.
- Region resolution happens when the Provider is constructed (`region` → `credentials.region` → `AWS_REGION` → `AWS_DEFAULT_REGION` → `us-east-1`) and stays consistent with the signing region; `baseURL` can override each API's default address.
- Models select a concrete protocol via package entrypoints (`@opencode/ai/providers/amazon-bedrock/mantle/{responses,chat,messages}`) or catalog routing; Mantle Messages turns off effort updates for Opus 5.0 (supported from 5.1+).
:::

:::card Azure OpenAI and Foundry
- Azure OpenAI's OpenAI protocols (Responses, Chat, Images, Embedding) mount at `https://{resourceName}.openai.azure.com/openai/v1` or a custom `baseURL`; `api-version` defaults to `v1`, and deployment-style `/deployments/{model}` paths with `useDeploymentBasedUrls` are also supported.
- By default the resource key (`AZURE_OPENAI_API_KEY`) is sent in the `api-key` header; with `apiKey: false` the `Authorization` header is removed so the caller can supply its own credential (for example a Microsoft Entra ID token).
- Claude models go through Azure AI Foundry's Anthropic Messages endpoint `https://{resourceName}.services.ai.azure.com/anthropic/v1` using `x-api-key` (Foundry rejects `api-key`).
- Azure's Responses API enables the WebSocket channel only for native `.openai.azure.com` hosts whose path/query match `openai/v1/responses?api-version=v1` (55-minute rotation, removing the `api-version` query parameter).
:::

:::detail Converse wire format, event stream and Azure path rules
**Bedrock Converse request and stream**

- `BedrockConverseBody`: `modelId`, `messages` (user/assistant content blocks: `text`, `image`, `audio`, `video`, `document`, `toolResult`, `toolUse`, `reasoningContent`, `cachePoint`), `system` (text or cachePoint blocks), `inferenceConfig` (`maxTokens` / `temperature` / `topP` / `stopSequences`), `toolConfig` (`toolSpec` and `toolChoice`: auto/any/tool), `additionalModelRequestFields`, `serviceTier`, `guardrailConfig`, `outputConfig` (structured output JSON Schema) and `requestMetadata`.
- `nativeField` is `additionalModelRequestFields`: undeclared native options merge into that field; the `serviceTier` option becomes top-level `serviceTier: { type }`, and `guardrailConfig` / `outputConfig` are also mapped from native options; models.dev speed tiers on `converse` other than priority/flex write `additionalModelRequestFields.service_tier` through a body overlay.
- Stream frames come from `BedrockEventStream` binary parsing (header `:event-type` mapped to JSON keys): `messageStart`, `contentBlockStart` (may carry the start of a toolUse), `contentBlockDelta` (`text` / `toolUse.input` / `reasoningContent.text|signature|redactedContent`), `contentBlockStop`, `messageStop`, `metadata` (usage) and `exception`.
- Reasoning: `reasoningContent.reasoningText.signature` and `redactedContent` round-trip as base64; at block end they are stored back as native metadata `signature` / `redactedData` and replayed as the corresponding block next turn.
- Termination: `malformed_model_output` / `malformed_tool_use` throw directly; stop reasons map to finish, preferring `tool-calls` when tools were called; usage fields are `inputTokens`/`outputTokens`/`cacheReadInputTokens`/`cacheWriteInputTokens`.
- Caching: `cachePoint` blocks are generated by `BedrockCache`; `capabilities.cache.explicit` defaults to true, and breakpoints/TTL follow Bedrock rules (application inference profile ARNs and similar non-Claude release IDs can opt in with model `targets`).
- Auth and signing: `BedrockAuth` rejects `apiKey` with SigV4 and requires a token in bearer mode; `BaseURL` can be an Effect that reads region and validates at construction time; Mantle signs independently with `service: "bedrock-mantle"`.

**Azure paths and details**

- `root` comes from `baseURL` or `https://{resourceName}.openai.azure.com/openai`; `proxy` checks whether a custom baseURL is not on `.openai.azure.com`:
  - deployment mode: `{root}/deployments/{modelID}` with `api-version` in the query;
  - native host: `{root}/v1` + `api-version` query (proxy/custom hosts do not append `/v1` and only pass through user query).
- `key(header)` removes `authorization` first and then injects the key as `api-key` or `x-api-key`; the Messages endpoint lives at `https://{resourceName}.services.ai.azure.com/anthropic/v1` (or a custom baseURL as given), with `queryParams` carried alongside `api-version`.
- The `responses` custom `Api.http` reuses `OpenAIResponses.protocol` and the compaction endpoint but swaps in a WebSocket channel with an enable condition: only when the URL protocol is `https:`, the host ends with `.openai.azure.com`, the pathname ends with `/openai/v1/responses` and `api-version=v1`; execution also removes the `api-version` query parameter.
- During migration, the legacy `@ai-sdk/azure` package is rewritten by `AISDKNative` into `@opencode/ai/providers/azure/chat` when `shape` is `completions` or `useCompletionUrls` is set, otherwise into `azure/responses`.
:::

## 7. Other Native Protocols and Aggregating Gateways

:::card Mistral Chat and Cohere Chat
- **Mistral Chat** shares the `/chat/completions` path but keeps a separate protocol: `thinking` content blocks, `document_url` / `input_audio`, `tool_choice: "any"`, tool ID normalization `MistralToolID`, `prompt_cache_key`, `prompt_mode: "reasoning"` and more; SSE terminates with `[DONE]` and a missing `finish_reason` is treated as incomplete-stream.
- **Cohere Chat v2** uses endpoint `/chat` (base `https://api.cohere.com/v2`): the first system message is inlined; SSE events are `message-start`, `content-start/delta/end`, `tool-plan-delta`, `tool-call-start/delta/end` and `message-end`; unknown event types are ignored for forward compatibility.
- Mistral supports `reasoning_effort`, `safe_prompt`, document page/image limits and `parallel_tool_calls`; Cohere supports `thinking: { type, tokenBudget }` and reads usage from `tokens.input_tokens/output_tokens/reasoning_tokens` plus `cached_tokens`.
- Both cover text/partial media and function tools only, without Responses-level extensions such as namespaces or async tools; `Protocol.make` normalizes each at the protocol level.
:::

:::card Aggregating gateways and multi-format providers
- **OpenRouter**: extends OpenAI Chat and Open Responses with `openrouter-chat` / `openrouter-responses` protocols, passing through `provider` routing, `models`, `plugins`, `debug`, `user`, `usage`, `reasoning` and `web_search_options`; the Chat side replays `reasoning_details` verbatim and aggregates usage via `usage.include`.
- **OpenCode inference gateway**: one Provider serves six language protocols (OpenAI Chat, Anthropic Messages, OpenAI Responses, Gemini, Google Interactions, Mistral Chat), selected by model catalog recommendations; each protocol uses its own path prefix and auth header, e.g. Anthropic at `/inference/anthropic/v1` + `x-api-key`, Google at `/inference/google/v1beta` + `x-goog-api-key`, and OpenAI-family protocols sharing `/inference/openai/v1`.
- **Cloudflare AI Gateway**: Chat and decisions use the REST gateway endpoints; Responses and Messages use provider-native passthrough endpoints to preserve request shapes (system blocks, `minimal` effort, etc.); model ID prefixes dispatch `openai/` → Responses, `anthropic/` → Messages, `workers-ai/` → Chat (with Workers AI compatibility), and everything else → Chat.
- **Google Vertex / Bedrock Mantle**: multi-protocol bindings inside one Provider, separated by publisher paths/methods (`:streamRawPredict` etc.) or Mantle prefixes, each adjusting signing, headers and model-version gates.
- The shared implementation pattern for these gateways is: reuse an existing Protocol through `Api.http`, use `Protocol.extend` to change body/options, `with()` to change baseURL/auth/headers/metadataKey, and a custom transport when needed.
:::

:::detail Gateway paths, options and protocol extension points
**Mistral Chat and Cohere Chat**

- Mistral: `fromRequest` decodes `MistralOptions` (`safePrompt`, `documentImageLimit`, `documentPageLimit`, `parallelToolCalls`, `reasoningEffort`, `promptMode`, `promptCacheKey`); tools force `strict: false`; the stream parser uses `ToolStream` to manage arguments across fragments and auto-generate missing tool IDs (`MistralToolID`). Mistral on Vertex drops `prompt_cache_key` and uses `:streamRawPredict`.
- Cohere: `fromRequest` puts system in the first message (as a content array when there are multiple parts) and wraps mid-conversation system updates as `<system-update>` user text; tools with image results put `image_url` inside the tool message (Command A+ accepts it in practice); `TIMEOUT` in finish reasons classifies as a provider error; `UnknownEvent` turns unknown `type` values into no-ops while known events are parsed strictly.
- Both reuse `Lifecycle` and `ToolStream` to turn block-level stream events into unified `text-delta` / `reasoning-delta` / `tool-input-*` / `finish`.

**OpenRouter**

- `providers/openrouter.ts` defines `OpenRouterOptions` (`debug`, `models`, `plugins`, `provider`, `reasoning`, `usage`, `user`, `web_search_options`).
- The Chat protocol is `Protocol.extend(OpenAIChat.protocol, { id: "openrouter-chat", nativeKeys: [...options, "promptCacheKey"], from })`: `from` calls `OpenAIChat.fromRequest(request, { cacheControl, replayReasoningDetails: compatibility.reasoningField === "reasoning_content", assistant })`, where the `assistant` callback regroups reasoning text and `reasoning_details` in OpenRouter's style; `bodyOptions()` adds `usage` (default `{ include: true }`), `provider`, `plugins`, `models`, `reasoning` (`fitReasoning` clamps `max_tokens` below the output limit and at least 1024) and more.
- The Responses protocol is `Protocol.extend(OpenResponses.protocol, { id: "openrouter-responses", nativeKeys: SharedOptions, from })`, adding shared routing options; the API capability sets `{ cache: { affinity: true, explicit: gatewayCache(modelID) } }`, where `gatewayCache()` decides from the upstream ID: Anthropic-style IDs set true, Qwen/Alibaba use `QWEN` targets (without tool breakpoints).

**OpenCode gateway**

```ts
// providers/opencode.ts: multi-protocol binding in one Provider
const anthropic = { baseURL: "https://opencode.ai/inference/anthropic/v1", auth: Provider.apiKey(env, { header: "x-api-key" }) }
const google = { baseURL: "https://opencode.ai/inference/google/v1beta", auth: Provider.apiKey(env, { header: "x-goog-api-key" }) }
Provider.make({
  id: "opencode",
  baseURL: "https://opencode.ai/inference/openai/v1",
  auth: Provider.apiKey("OPENCODE_API_KEY"),
  catalog: opencodeCatalog,                    // grouped by chat-completions / messages / responses / generate-content / interactions / mistral-chat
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

- Unlisted model IDs take `apis.language[0]`, Chat Completions; bundled models choose by `recommended_api` or grouping key, and `metadataKey` routes native metadata (thinking signatures, OpenAI options) back to the right namespace.
- Image, speech, transcription, video and decision kinds also bind their own protocols and paths; for example all speech models use OpenAI speech with `language` allowed, and decisions use System One (`/inference/systemone/v1`) plus OpenAI decisions.

**Cloudflare AI Gateway and model dispatch**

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

- In native mode Responses and Messages need their own passthrough baseURL and `cf-aig-authorization` header (handled by `passthrough()` / `gatewayAuth` in code); with a custom `baseURL`, all models stay on the REST gateway and pass settings such as metadata, cache TTL and cache key via `cf-aig-*` headers.

**Google Vertex path branches**

- `google-vertex/messages.ts` exports the `/messages` variant; the main `googleVertex` Provider's `mistral` keeps `MistralChat.protocol`'s stream framing but uses path `/{model.id}:streamRawPredict`; `responses` can use `statelessResponses` and OpenAI options, and `chat` and `interactions` each have entrypoint subpaths; `labels` and the service tier header are injected through `Protocol.extend` and `headers` without changing the protocol core.
:::

## 8. Compatibility Configuration: compatibility, capabilities and Compatible Packages

:::card Ownership of compatibility fields
- **`compatibility`** (`ProviderCompatibility` / `Model.Compatibility`): wire-protocol dialect switches; Provider-level values act as defaults and model-level values override them (shallow merge). Provider-level compatibility cannot carry model-version features (`supportsThinkingBlockBinding` / `supportsEffortUpdates` / `supportsSystemUpdates` are model-only).
- **`capabilities`**: what the model accepts, such as tools strict/choice/freeform/updates/async, reasoning effort/updates/blockBinding, cache implicit/explicit/affinity, systemUpdates, store, streamUsage and serviceTier.
- `ModelResolver` translates 6 compatibility keys (`CAPABILITY_KEYS`: supportsPromptCacheKey, streamUsage, supportsEffortUpdates, supportsSystemUpdates, supportsThinkingBlockBinding, cacheFormat) into `capabilities` and keeps the remaining fields as `LanguageModelCompatibility` passed to the Provider package; model-level config `capabilities` only exposes a subset such as `tools`/`freeform`/`input`/`output`/`temperature`/`reasoning`.
- Config locations: `providers.<id>.compatibility` (defaults for all models), `providers.<id>.models.<modelID>.compatibility` (model override), or the compatibility schema from `@opencode/schema`. The old `options.includeUsage: false` maps to `streamUsage: false` (explicit compatibility values win).
:::

:::card Compatibility switches at a glance
- `maxTokensField`: Chat output-limit field (`max_tokens` / `max_completion_tokens`); `reasoningField` / `requireReasoning`: Chat reasoning replay field and forced non-empty value.
- `requireAssistantAfterTool` / `requireAssistantContent`: assistant separator between tool messages and empty-content shape in Chat; `streamUsage` / `requireFinishReason`: Chat `stream_options` and strictness when `finish_reason` is missing.
- `supportsPromptCacheKey` / `cacheFormat`: whether to send body `prompt_cache_key` and the explicit cache-marker layout (`anthropic` with three targets or `alibaba` without tools); `cache.ttl` comes from the model `cache` config.
- `requireSignature`: whether Anthropic Messages requires a signature when replaying historical thinking blocks; `supportsThinkingBlockBinding` / `supportsEffortUpdates` / `supportsSystemUpdates`: version features for Anthropic/Bedrock/Responses.
- `mediaInput` (decision routes): where the System One decision protocol reads media (`assets` / `state` / `root`); `sanitizer` / `requireAssistantContent` / `zaiToolStream` and similar belong to the internal `LanguageModelCompatibility`, preset by Providers rather than user config schema fields.
- Defaults: Chat has provider/baseURL/modelID heuristics; Anthropic/Responses have `claudeVersion()` and GPT-6+ version checks; Gemini/Interactions have model-family regexes (`gemini-2.5`, `gemini-<3`). Explicit `compatibility` / `capabilities` always win over detection.
:::

:::card Two generic compatible packages and the legacy SDK bridge
- `@opencode/ai/providers/openai-compatible`: `requireBaseURL: true`, `idFromSettings: true` (the `provider` setting can replace the actual host ID), `auth: Provider.apiKey([])`; language APIs are `[ChatCompletions, Responses]`, with `responses` / `images` / `embeddings` / `speech` / `transcriptions` / `decisions` subpath entrypoints; decision uses System One with `mediaInput: "root"`.
- `@opencode/ai/providers/anthropic-compatible`: `requireBaseURL: true`, `idFromSettings: true`, auth supports `x-api-key` and bearer, and it only serves Messages (through `compatibleApi` plain SSE).
- Both are in `models-dev.ts`'s `COMPATIBLE` set: routing writes the real `provider` ID into model `settings`, letting one generic package serve multiple hosts while preserving their metadata/credential semantics.
- Legacy `@ai-sdk/*` packages and the `ai-sdk:` prefix are rewritten by `AISDKNative` to native entrypoints (e.g. `@ai-sdk/openai-compatible` → `@opencode/ai/providers/openai-compatible`, `@ai-sdk/anthropic` → `anthropic`, `@ai-sdk/google` → `google`, `@ai-sdk/azure` picks `azure/chat` or `azure/responses` by `shape`); packages without a mapping can still run through the `AISDK` adapter as `LanguageModelV3`, wired into the unified executor through `mapBodyToProviderOptions` and fetch interception.
:::

:::detail Compatibility field table, capability translation and config sample
| Field | Protocol(s) | Effect | Default behaviour |
| --- | --- | --- | --- |
| `reasoningField` | Chat | Assistant-message field for reasoning replay (`reasoning_content` / `reasoning` / `reasoning_text` or custom) | The field observed in the stream, else `reasoning_content`; may be omitted unless required |
| `requireReasoning` | Chat | Include the reasoning field on every historical assistant message, even when empty | True when `reasoningField` is set, on DeepSeek hosts, or when the model ID contains deepseek |
| `maxTokensField` | Chat | Output-limit field name | Detected from provider/baseURL; defaults to `max_completion_tokens` on non-compatible hosts |
| `requireFinishReason` | Chat | Require `finish_reason` at stream end | True; otherwise raises `incomplete-stream` |
| `requireAssistantAfterTool` | Chat | Insert an assistant message after tool results and before the next user message | True only for Mistral model families (mistral/devstral/codestral/pixtral/mixtral) |
| `supportsPromptCacheKey` | Chat / Responses / Mistral | Whether body-level `prompt_cache_key` is accepted | Body key is sent only when true (header-level affinity is unaffected) |
| `streamUsage` | Chat | Whether to send `stream_options.include_usage` | True; legacy `includeUsage:false` maps to false |
| `cacheFormat` | Chat / Anthropic / gateways | Explicit `cache_control` breakpoint target set (`anthropic` = tools+system+messages; `alibaba` = system+messages) | Inherits API / models.dev capability; no markers when there is no explicit capability |
| `requireSignature` | Messages | Drop or fail on historical thinking blocks without a signature | Detected from Provider/model; compatible hosts usually false |
| `supportsThinkingBlockBinding` | Messages / Converse | Whether `block_binding.prefix_mismatch_behavior` is supported | Determined by Claude version (≥5.1) or `capabilities.reasoning.blockBinding` |
| `supportsEffortUpdates` | Messages / Responses / Bedrock Mantle | Whether per-message effort updates are supported (`configuration_update` / system messages) | Determined by model capability/version (Opus 5+, Claude 5.1+, GPT-6+, Claude 5.1+ on Mantle) |
| `supportsSystemUpdates` | Messages / Chat / Gemini | Whether mid-conversation system messages are accepted natively (otherwise wrapped as `<system-update>` text) | Model capability `systemUpdates`; Messages also detects by model ID |
| `mediaInput` | Decision (System One) | Where the decision protocol reads media | `assets` / `state` / `root` from catalog or config |

**Capability and compatibility translation (`model-resolver.ts`)**

```ts
const CAPABILITY_KEYS = [
  "supportsPromptCacheKey", "streamUsage", "supportsEffortUpdates",
  "supportsSystemUpdates", "supportsThinkingBlockBinding", "cacheFormat",
] as const

// compatibility → AI package capabilities
// cacheFormat "anthropic" → explicit targets [tools, system, messages]
// cacheFormat "alibaba"   → explicit targets [system, messages]
// supportsPromptCacheKey  → cache.affinity
// supportsEffortUpdates  → reasoning.updates
// supportsThinkingBlockBinding → reasoning.blockBinding
// supportsSystemUpdates  → systemUpdates
// streamUsage            → streamUsage
// Remaining fields (reasoningField/maxTokensField/requireSignature etc.) stay through Struct.omit as LanguageModelCompatibility
```

**Configuration sample (`opencode.jsonc`)**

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

- When `package` points to the `/responses` subpath (`@opencode/ai/providers/openai-compatible/responses`), the package entrypoint forces the Responses protocol; the default generic package entrypoint uses Chat Completions. Config has no separate `api` field: the protocol is decided by Provider catalog recommendations, package entrypoints or the built-in Provider's API order.
- Legacy v1 configs using `@ai-sdk/openai-compatible` migrate to native `openai-compatible`, and old options such as `interleaved` / `includeUsage` are translated into `compatibility`.
:::

## 9. Request Execution Pipeline and Adding a New Protocol

:::card Compilation order of one request
- `resolveRequestOptions()`: `applyAsyncTools` folds async tool history → `normalizeToolHistory` repairs missing/mismatched tool results and defers misplaced system updates → merge model options and generation parameters; drop `temperature` / `topP` / `topK` unsupported by the model according to `capabilities`.
- `prepareRequest()`: surrogate sanitization → `restoreClasses` restores Message/ToolEntry classes → tool deduplication and schema projection (`ToolSchemaProjection`) → tool update planning/folding (`planToolUpdates` / `mapToolUpdates`) → `applyEffortUpdates` → `applyCachePolicy` injects cache breakpoints → API default headers.
- `compile()`: validate baseURL and forced `tool_choice` names → `protocol.body.from(resolved)` builds the vendor body → `Protocol.withNative` merges unknown native keys → `Endpoint` renders the URL and applies query/header/body overlays → `Auth` produces the final request → `transport.execute`.
- Response side: `protocol.stream.event` decodes frames → `initial/step/terminal` state machine yields `StreamEvent`s → `requireTerminalEvent` guarantees a `finish` (else `incomplete-stream`) → `priced()` estimates `usage.cost` from model prices on `step-finish` / `finish` (provider-reported cost wins).
- Compile-time errors (missing baseURL, illegal tool_choice, unread local `file:` reference, unsupported compaction, etc.) fail before any network request, all as `AIError`.
:::

:::card Three integration routes
- **Reuse a protocol and add a Provider**: just `Provider.make({ id, baseURL, auth, apis: { language: [OpenAIChat.api.with({ compatibility, capabilities })] } })`; for small differences use `with({ path, headers, options, metadataKey, baseURL })`, and function-valued `options` / `capabilities` / `compatibility` when behaviour depends on model ID.
- **Extend an existing protocol**: `Protocol.extend(base, { id, nativeKeys, from, stream, supportsEffortUpdates, toolUpdates })` changes only request construction or stream events while keeping the parent decoder; Responses-family hosts use a `ProviderAdapter` for `lowerMedia` / `lowerToolChanges` / hosted tools; Anthropic-compatible hosts use `AnthropicMessages.compatibleApi()` to drop the beta transport.
- **Brand-new wire protocol**: implement `Protocol.make({ id, body: { from }, stream, nativeKeys, nativeField?, ... })`; define a deployment with `Api.http({ name, kind: "language", protocol, path, transport, headers, compact })`; register it in the Provider's `apis.language` and export a `model(modelID, settings)` package entrypoint (`Provider.entrypoint` or a hand-written `(id, settings) => provider.model(id, { api })`), updating `providers.ts` and `packages/ai/package.json`'s `exports`; for models.dev integration, align the protocol key in the model `api` record and `sdk.opencodeai` with the new entrypoint.
:::

:::card Testing, compaction and error boundaries
- `compileRequest` (`@opencode/ai/testing`) compiles without sending, so you can inspect `{ api, protocol, model, body, metadata }`; `@opencode/ai/testing` and the HTTP recorder record/replay each protocol's stream frames and are useful for verifying compatibility switches.
- Native compaction is declared by `Api.compact`: among language protocols today the Responses family declares `endpoint` (OpenAI also `trigger`) and others declare nothing; a Provider policy `compaction.type: "native"` fails with `UnsupportedCompactionError` at `ModelResolver` validation, so use summary compaction or a supporting model instead.
- Errors are classified uniformly by each protocol calling `classifyProviderFailure()` (with `reportedCode` / `providerErrorMessage`) into `RateLimit` / `ContextOverflow` / `Provider` / `Network` and so on; retry policy and `retryAfter` live in [@opencode/ai Request Channel and Retry](open:model-02-ai-route-retry).
- Do not make context-budget or compaction decisions in the protocol layer: window limits, overflow shrinking, media budgets and instruction increments happen during context assembly; this layer only owns wire format and stream normalization. Related boundaries are in [Step Lifecycle](open:04-step-lifecycle) and [Caching and Provider Adaptation](open:11-caching-providers).
:::

:::detail Compilation pipeline pseudocode, protocol skeleton and integration checklist
```text
// packages/ai/src/route/client.ts → compile/streamRequestWith pseudocode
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

**Minimal protocol skeleton**

```ts
// Sketch of a package-internal protocol file (e.g. packages/ai/src/protocols/my-protocol.ts)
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
        // Real implementations call Lifecycle / ToolStream here to emit text-delta, tool-input-* and other StreamEvents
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

**Integration checklist**

1. If an existing protocol can cover it, prefer `Provider.make` + `with()` instead of copying a protocol file; use `Protocol.extend` only when field/stream semantic differences cannot be expressed with compatibility switches.
2. A new protocol must provide at least: request lowering (system/messages/tools/media/sampling/cache/native), a stream event state machine (incremental text, reasoning, tool fragments, finish, usage), error classification (`classifyProviderFailure`) and end guarantees (`terminal` / `onHalt` produce `finish`).
3. If the protocol has special capabilities (namespaces, async tools, tool updates, effort updates, native compaction, WebSocket), set the corresponding flags on `Protocol` and `Api.compact`, and gate them through `capabilities`/`compatibility`.
4. Complete exports in `providers.ts`, `packages/ai/package.json`'s `exports`, `providers/catalog` (if any) and models.dev route entrypoints; add legacy AI SDK package mappings in `core/aisdk-native.ts` when needed.
5. Cover request shape, tool deltas, reasoning replay, cache markers, finish/usage and error classification with `compileRequest` and recorded/replayed cassettes.
:::

## 10. Side-by-Side Differences

:::card Selection intuition
- **Chat Completions**: the broadest compatibility surface; almost every third-party gateway and self-built compatibility layer starts here. Advanced capabilities such as namespaces, async tools and tool increments are folded into ordinary messages and flat tools at compile time when absent.
- **Responses**: the first choice for newer OpenAI models and Responses-capable gateways; semantic items, WebSocket, native compaction and hosted tools are the most complete, while third-party differences rely on the Open Responses baseline and adapters.
- **Messages**: Claude / Anthropic-style gateways; block content, explicit 4-breakpoint caching, thinking signatures and beta headers are the key differences, and compatible hosts often need signature checks disabled or the beta transport removed.
- **Gemini / Interactions**: the native Google route; model-in-path URLs, `thoughtSignature` replay and `continuationToken` resumption are key; Interactions fits scenarios needing stored session state or hosted tools.
- **Converse / Mistral / Cohere**: protocols tightly bound to vendors or cloud platforms (Bedrock multi-model/signing, Azure multi-protocol hosts, Mistral's separate thinking blocks, Cohere v2 event streams); using the corresponding built-in Provider is easiest and re-implementing them rarely pays off.
:::

:::detail Comparisons across the main protocols
| Dimension | Chat Completions | Responses (baseline + extensions) | Anthropic Messages | Gemini / Interactions | Bedrock Converse |
| --- | --- | --- | --- | --- | --- |
| Endpoint | `POST /chat/completions` | `POST /responses` (plus `/responses/compact`) | `POST /messages` (official `?beta=true`) | `:streamGenerateContent?alt=sse` / `POST /interactions` | `POST /model/{modelId}/converse-stream` |
| System prompt | `role: "system"` message (or block array) | First `developer` message in `input` | Top-level `system` block array | `systemInstruction` / `system_instruction` | Top-level `system` (may carry `cachePoint`) |
| Tool definition | `tools.function` / `custom`, `strict?` | `tools.function` / `custom` / `namespace` + hosted tools | `tools.input_schema` | `functionDeclarations` / `tools.function` | `toolConfig.toolSpec` |
| Tool result | `role: "tool"` + `tool_call_id` (rich media hoisted to user) | `function_call_output` (string or content array) | `tool_result` blocks inside a user message (rich content allowed) | `functionResponse` (media handling varies by version) | `toolResult` blocks (images/documents allowed) |
| Reasoning replay | `reasoning_*` / `reasoning_details` / `reasoning_opaque` on assistant messages | `reasoning` item + `encrypted_content`, or `summary` | `thinking` + `signature` / `redacted_thinking` | `thought` + `thoughtSignature` | `reasoningContent` (signature / redactedContent) |
| Streaming frames | SSE `data:` chunks + `[DONE]` | Semantic SSE events (`response.*`) or WebSocket channel | Named SSE events (`message_*` / `content_block_*`) | SSE JSON (`candidates` / `interaction.*`) | AWS binary event-stream frames |
| Usage semantics | `prompt_tokens` / `completion_tokens` (with `prompt_tokens_details`) | `input_tokens` / `output_tokens` (with cache/reasoning details) | non-cached `input_tokens` plus separate cache read/write fields, summed across iterations | `promptTokenCount` / `candidatesTokenCount` / `thoughtsTokenCount` / `cachedContentTokenCount` | `inputTokens` / `outputTokens` / `cacheRead/WriteInputTokens` |
| Caching | Implicit (`prompt_cache_key` + optional TTL), or gateway `cache_control` | Implicit (`prompt_cache_key`, `include`; no explicit breakpoints, or upstream markers) | Explicit `cache_control`, at most 4 breakpoints, 5m/1h | Implicit caching + optional `cachedContent` | Explicit `cachePoint` blocks |
| Native compaction | None (`Api.compact` not declared) | OpenAI: `/responses/compact` endpoint + `contextManagement`/trigger; other hosts depend on protocol/adapter support | `context_management.edits` (`compact_20260112`, beta header) | Gemini: `continuationToken` resumption; no breakpoint compaction API | None (Provider layer uses summary) |
| Special capabilities | Tool streaming `tool_stream`, parallel_tool_calls, service_tier, freeform | Namespaces, async tools, tool increments, effort updates, hosted tools, WebSocket | Mid-conversation system/tool changes, effort updates, thinking block binding, server tools | thoughtSignature, long-response continuation, Google Interactions store/previous id | Multi-model hosting (Claude/OpenAI/open weights), SigV4/bearer, guardrails |

> "No native compaction" in the table only means `Api.compact` is not declared; every Provider can still compact at the context layer through the model setting `compaction.type: "summary"` (the default). Responses `contextManagement` and Anthropic `context_management` are advanced in-protocol capabilities; see sections 3, 4 and 6 for their enable conditions and Provider support.
:::

## 11. Troubleshooting and Adoption Advice

:::card Common incompatibility symptoms and switches
- `400 max_tokens` field rejected, or an older model rejects `max_completion_tokens`: set `compatibility.maxTokensField` to `max_tokens` (or the reverse); if a host also rejects `stream_options`, set `streamUsage: false`.
- Tool-call replay errors, missing assistant separators or rejected empty content: try `requireAssistantAfterTool` and `requireAssistantContent`; `flattenRequest` already replaces characters such as `.` in tool names with `_`.
- Wrong message order / tool calls missing results: `normalizeToolHistory` adds error tool-result messages for missing results and defers system updates between tools and the next message; the protocol layer must keep tool results matched to tool calls in the same turn.
- Reasoning text lost or rejected: configure `reasoningField` / `requireReasoning` for Chat; OpenRouter/Kimi need `reasoning_details` passthrough; for Anthropic thinking signature errors check `requireSignature` and model-version capabilities.
- Cache misses: first confirm the model `capabilities.cache` (implicit / explicit / affinity) and `cacheFormat`; Gemini uses only the last cache breakpoint, and the automatic policy avoids writing a tail cache every step in long tool loops; when `supportsPromptCacheKey` is false the body `prompt_cache_key` is not sent.
- Native compaction unavailable or failing at startup: confirm the selected API declares `compact.endpoint` / `trigger` (only the Responses family currently does); otherwise set Provider/model `compaction` to `{ "type": "summary" }`.
:::

:::card Adoption route advice
- For third-party compatible gateways: prefer `providers.<id>.package: "@opencode/ai/providers/openai-compatible"` plus `compatibility`; switch to `@opencode/ai/providers/openai-compatible/responses` when Responses is needed; Anthropic-style hosts use `anthropic-compatible`.
- For official vendors: prefer built-in Provider plugins and packages (`openai`, `anthropic`, `google`, `amazon-bedrock`, `azure`, `openrouter`, etc.) and let models.dev `recommended_api`, catalog capabilities and built-in `compatibility` choose the protocol instead of re-implementing it.
- Write code only when: adding a new protocol or auth scheme (`Protocol.make` + `Api.http` + Provider package); a private field/stream difference in an existing protocol (`Protocol.extend`); or special host routing (custom Provider package `model()` dispatch, such as Cloudflare's model prefixes).
- On version upgrades, re-check: whether model `recommended_api` changed, whether models.dev added protocol keys or capability fields, whether Provider packages changed `metadataKey`/`baseURL`, and whether legacy AI SDK mappings were replaced by native entrypoints.
:::

:::card Related reading
- Models, Provider catalog, credentials and variants: [Providers and Model Resolution](open:model-01-providers-models-auth)
- Request channel, error classification and retry: [@opencode/ai Request Channel and Retry](open:model-02-ai-route-retry)
- Cache breakpoints, window caps and Provider adaptation: [Caching and Provider Adaptation](open:11-caching-providers)
- Integration examples and config syntax: [Extension Development Guide](open:extend-03-extension-guide), [Configuration Recipes](open:config-02-examples)
- How tool definitions and execution results enter requests: [Tool Registration, Execution and Snapshots](open:tools-01-tool-registry)
:::

:::detail Troubleshooting table and copy-paste config
| Symptom | Most likely cause | Action |
| --- | --- | --- |
| 400 `Unsupported parameter: max_completion_tokens` | Host only accepts `max_tokens` | `compatibility.maxTokensField: "max_tokens"` |
| Stream has no usage / host rejects `stream_options` with 400 | Some OpenAI-compatible implementations do not support `include_usage` | `compatibility.streamUsage: false`, or let the catalog set model `capabilities.streamUsage` to false |
| Tool message order error before the next user replay | Host requires an assistant after tool results | `compatibility.requireAssistantAfterTool: true` |
| Assistant with tool_calls and `content: null` rejected | Host requires an empty string | Handled by the Provider compatibility flag `requireAssistantContent: true` (internal config) |
| Reasoning field lost or replay fails | Host uses a different field name or requires it on every message | `reasoningField: "reasoning_content"` / `"reasoning"`, plus `requireReasoning: true` when needed |
| Historical Claude thinking reports signature errors | Compatible gateway does not return or validate signatures | `requireSignature: false` (only for compatible hosts that skip signature validation) |
| Explicit caching has no effect | Missing `cache_control` or more than 4 breakpoints | Check `cacheFormat` and `capabilities.cache.explicit`, reduce manual breakpoints; mind `maxBreakpoints` |
| Startup reports `Provider compaction is not supported by …` | The model API does not declare `compact` | Change to `compaction: { "type": "summary" }` or use an OpenAI Responses model |
| 404 or path errors | baseURL already contains a version prefix and path joins again, or Azure deployment mode mismatch | Check `settings.baseURL`, Azure `useDeploymentBasedUrls` / `api-version`, and whether an Anthropic host should use `/v1/messages` |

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

## 12. Source Index

:::detail Source locations
- Protocols and Api: `packages/ai/src/{api,apis,apis.ts,model,provider,provider-package}.ts`, `packages/ai/src/route/{protocol,endpoint,send,auth,client,executor,transport/http,transport/websocket-pool}.ts`
- Protocol implementations: `packages/ai/src/protocols/{openai-chat,open-responses,openai-responses,anthropic-messages,gemini,google-interactions,bedrock-converse,bedrock-event-stream,mistral-chat,cohere-chat,openai-freeform,shared}.ts`, `protocols/utils/{open-responses-options,responses-compaction,responses-checkpoint,responses-hosted-tools,bedrock-auth,bedrock-cache,bedrock-media,claude-model,cache,tool-stream,lifecycle,media-input,mistral-tool-id}.ts`
- Provider exposure and compatibility flags: `packages/ai/src/providers/{openai,openai-compatible,openai-compatible/responses,anthropic,anthropic-compatible,google,google-vertex,google-vertex/messages,amazon-bedrock,amazon-bedrock/mantle/*,azure,opencode,openrouter,deepseek,groq,moonshot,meta,xai,alibaba,zai,zai-coding-plan,cloudflare-ai-gateway}.ts`, `packages/ai/src/cache-policy.ts`, `packages/ai/src/{tool-history,async-tools,tool-updates,effort-updates,provider-error,cost}.ts`
- Catalog, routing and config: `packages/core/src/{models-dev,model-resolver,model,aisdk,aisdk-native}.ts`, `packages/core/src/v1/config/migrate.ts`, `packages/schema/src/{model-compatibility,model,provider,config/provider}.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
