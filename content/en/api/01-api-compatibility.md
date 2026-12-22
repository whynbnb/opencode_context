---
level: deep
minutes: 15
summary: A layer-by-layer look at LLM wire-protocol compatibility: request and streaming differences across the five main language protocols, the Provider / Api / Protocol layering, compatibility switches and model routing.
tags: [API compatibility, Chat Completions, Responses, Messages, Gemini, Converse, Protocol adaptation]
questions:
  - How do the main LLM wire protocols (Chat Completions, Responses, Messages, Gemini, Converse) differ?
  - How are Provider, Api and Protocol layered, and which API does a model select?
  - How do compatibility switches and the openai-compatible / anthropic-compatible packages work, and how do you troubleshoot incompatibilities?
source: OpenCode v2.6.7 (adc7011828)
---
# API Compatibility Schemes: Protocol Differences and Implementation Routes

Start with the small switchable panel below for three views — protocol shapes, model routing and compatibility switches — then unfold the source details after the key points.

:::widget apitour

:::detail Scope and source basis
> Corresponding source: `packages/ai/src/{api,apis,provider,model,cache-policy,tool-history,async-tools,tool-updates,effort-updates,provider-error}.ts`, `packages/ai/src/protocols/{shared,openai-chat,open-responses,openai-responses,anthropic-messages,gemini,google-interactions,bedrock-converse,mistral-chat,cohere-chat}.ts`, `packages/ai/src/providers/*.ts`, `packages/ai/src/route/*`, `packages/core/src/{models-dev,model-resolver,aisdk,aisdk-native}.ts`, `packages/schema/src/{model-compatibility,provider,config/provider}.ts`

"API compatibility" here does not mean forwarding requests to a translation service. Instead, `@opencode/ai` encodes and decodes between the **unified `LLMRequest` / `StreamEvent` contract** and each vendor's wire protocol, then layers Provider host bindings and compatibility switches on top:

- `Protocol` only owns "common request → vendor-native body" and "stream frames → common `StreamEvent`"; it deliberately knows nothing about URLs or authentication.
- `Api` binds path, headers, transport and optional compaction capability around a protocol, representing "one protocol deployed on a host".
- A `Provider` package organizes several `Api`s by model, and `ModelResolver` layers credentials, the model catalog, compatibility fields and timeout/encoding/TLS policy on top.
- Third-party compatible gateways and legacy `@ai-sdk/*` packages eventually land on the same `Protocol`/Provider machinery.

So "completions-style compatibility", Responses compatibility and Anthropic Messages compatibility are all the same **layering + different Protocol codecs + different compatibility switches**. For how context assembly and cache breakpoints are produced before reaching this layer, see [Caching and Provider Adaptation](open:11-caching-providers); for model resolution and credentials see [Providers and Model Resolution](open:model-01-providers-models-auth).
:::

## 1. Overview: Four Layers and the Protocol Map

:::card Four layers
- `Protocol`: only encodes/decodes `LLMRequest ⇄ native body` and wire stream ⇄ `StreamEvent`; it does not know URL or auth.
- `Api`: protocol + path + headers + transport (+ optional `compact`), i.e. "a protocol deployed on a host".
- `Provider` package: organizes several `Api`s by model; the first entry in `apis.language` is the default.
- `Endpoint` / `Auth` / `Transport`: build the URL, apply auth, and handle timeouts/TLS/encoding plus SSE / WebSocket transport.
:::

:::card Map of built-in language protocols
- `chat-completions`: `POST /chat/completions` + SSE `data:` chunks; it covers the most hosts.
- `responses`: the Open Responses baseline + OpenAI extensions, `POST /responses`, semantic event stream.
- `messages`: `POST /messages`, top-level `system` + content blocks + named SSE events.
- `generate-content` / `interactions`: Gemini with the model in the path and resumption support; Google's stateful API.
- `converse` / `mistral-chat` / `cohere-chat`: Bedrock binary event-stream framing plus two separate dialects.
:::

:::card How a model selects an API
- A Provider's `catalog` groups models by API name; a matching model uses its group, while unlisted models fall back to `apis.language[0]`.
- The models.dev catalog's `api` record and `recommended_api` decide routing; without a recommendation it takes the first available protocol.
- Package entrypoints (such as `openai-compatible/responses`) can force an API; config has no separate `api` field.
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
- **Other kinds**: images, speech, transcription, video, embedding and decision also have their own kinds and protocols; this chapter focuses on language model (chat) protocols.
:::

:::detail Comparison table across the five protocols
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

**Selection intuition**

- **Chat Completions**: the broadest compatibility surface; almost every third-party gateway and self-built compatibility layer starts here. Advanced capabilities such as namespaces, async tools and tool increments are folded into ordinary messages and flat tools at compile time when absent.
- **Responses**: the first choice for newer OpenAI models and Responses-capable gateways; semantic items, WebSocket, native compaction and hosted tools are the most complete, while third-party differences rely on the Open Responses baseline and adapters.
- **Messages**: Claude / Anthropic-style gateways; block content, explicit 4-breakpoint caching, thinking signatures and beta headers are the key differences, and compatible hosts often need signature checks disabled or the beta transport removed.
- **Gemini / Interactions**: the native Google route; model-in-path URLs, `thoughtSignature` replay and `continuationToken` resumption are key; Interactions fits scenarios needing stored session state or hosted tools.
- **Converse / Mistral / Cohere**: protocols tightly bound to vendors or cloud platforms (Bedrock multi-model/signing, Azure multi-protocol hosts, Mistral's separate thinking blocks, Cohere v2 event streams); using the corresponding built-in Provider is easiest and re-implementing them rarely pays off.
:::

## 2. OpenAI Chat Completions (completions) Compatibility Route

:::card Wire format essentials
- `POST /chat/completions` with a flat `messages` array (`system` / `user` / `assistant` / `tool`).
- Streaming returns SSE `data:` JSON chunks terminated by `[DONE]`; usage needs `stream_options.include_usage`.
- Tools are `tools[].function` definitions; results replay as `role: "tool"` + `tool_call_id`.
:::

:::card Most-used compatibility switches
- `maxTokensField`: switch between `max_completion_tokens` and `max_tokens`; detected from the host when unset.
- `reasoningField` / `requireReasoning`: how historical assistant messages replay reasoning text.
- `streamUsage` turns off `stream_options`; `requireAssistantAfterTool` inserts an assistant after tool results.
:::

:::detail Request lowering, stream parsing and host dialects
**Request side (`fromRequest` in `openai-chat.ts`)**

- **system**: omitted when `request.system` is empty; with cache hints on a model that supports explicit markers, it sends a `role: "system"` content-block array with `cache_control`; otherwise it joins the text into one system message. Mid-conversation `Message.system(...)` updates are wrapped as `<system-update>…</system-update>` user text (`wrappedSystemUpdate`) when `capabilities.systemUpdates` is false.
- **tools**: when `tools` is empty but history contains tool calls/results, it sends `tools: []` (to avoid hosts like Anthropic-via-LiteLLM and Bedrock requiring the field whenever tool history exists); it is omitted when there are no tools and no history. Tool definitions support `type: "function"` (with `strict?`) and `type: "custom"` freeform/grammar tools.
- **reasoning replay**: the field name, `reasoning_details` and `reasoning_opaque` come first from reasoning-part native metadata. Structured details support OpenRouter's `reasoning.text/summary/encrypted` and Kimi's `summary/encrypted`; summary deltas merge by `index` and always write `reasoning_content` alongside. The OpenRouter variant explicitly keeps `reasoning_details` replay.
- **tool calls**: regular functions write `tool_calls[].function.arguments` (a JSON string); custom tools write `type: "custom"` and encode free text into JSON arguments under the `OpenAIFreeform` convention (optional `// @options:` first line plus Lark/Regex grammar). Gemini's OpenAI-compatible surface carries signatures in tool-call `extra_content.google.thought_signature` and replays them unchanged.
- **media**: audio must be inline and becomes `input_audio` (base64 or data URL); images/videos/files use `image_url`/`video_url`/`file`. Images/audio/files inside tool results are hoisted into user message content as attachments (some hosts reject rich media inside tool messages).
- **sampling and options**: `temperature`, `top_p`, `frequency_penalty`, `presence_penalty`, `seed` and `stop` map through unchanged; `requireFinishReason` (default true) requires a `finish_reason` in the stream; `supportsPromptCacheKey` controls the body's `prompt_cache_key` (when unset it follows the API/Provider preset `cache.affinity`, otherwise only explicit true sends it); `cacheFormat` selects the explicit `cache_control` breakpoint layout (`anthropic` or `alibaba`).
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
- `requireAssistantContent` (internal compatibility flag: write `""` instead of `null` when an assistant message only carries tool calls) and `zaiToolStream` are preset by specific Providers and are not exposed in the generic config schema.

**Host dialects and extension patterns**

- Direct reuse: DeepSeek and similar hosts only change `baseURL`/`auth` and `compatibility`; Groq, Moonshot, Z.AI, Alibaba, Meta, OpenRouter and others use `Protocol.extend(OpenAIChat.protocol, { id, nativeKeys, from })` to add private option fields while keeping the original stream parser.
- Multi-protocol Providers: one Provider can mount Chat, Responses and Messages together (Moonshot, Meta, Alibaba, the OpenCode gateway, etc.), with the actual protocol chosen by the model's `recommended_api` or the package entrypoint.
- Generic compatible packages: `@opencode/ai/providers/openai-compatible` has Chat Completions as the first language API and `with({ compatibility })` tunes a gateway; hosts needing Responses use the `@opencode/ai/providers/openai-compatible/responses` package entrypoint.
- Tool names and schemas: `Protocol.make` automatically calls `flattenRequest()` for protocols without native namespaces, flattening `namespace.tool` into `namespace_tool` and replacing illegal characters in replayed history with `_`.
:::

## 3. Responses: Open Responses Baseline and OpenAI Extensions

:::card Core differences from Chat Completions
- Requests use an `input` item array (`message` / `function_call` / `reasoning` / `compaction`, etc.) instead of `messages`.
- The system prompt is the first `developer` message in `input`, not top-level `instructions` (for caching).
- Streaming is semantic events (`response.output_text.delta`, `response.completed`, etc.) and defaults to `store: false`.
:::

:::card Two implementation lines: baseline + extensions
- `OpenResponses` is the provider-neutral baseline reused by openai-compatible, Azure, OpenRouter, xAI and others.
- The OpenAI extension adds WebSocket, `/responses/compact`, namespaces, async tools, tool updates and hosted tools.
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

**Extensions and host adaptation**

- The OpenAI Responses extension supports HTTP SSE and a reusable WebSocket channel (with the `openai-beta: responses_websockets=2026-02-06` header and 55-minute rotation); Azure enables WebSocket only on the native `.openai.azure.com/.../openai/v1/responses?api-version=v1` URL.
- The OpenAI extension's option surface covers `store`, `reasoningEffort`, `reasoningSummary`, `textVerbosity`, `serviceTier`, `include`, `truncation`, `maxToolCalls`, `parallelToolCalls`, `allowedTools`, `topLogprobs`, `metadata` and `safetyIdentifier`; hosted tools and extension items include `web_search_call`, `file_search_call`, `code_interpreter_call`, `mcp_call`, `image_generation`, `video_read`, `clock`, persistent reasoning (`reasoning_deadline` / `current_time_reminder`) and more.
- `OpenResponses` is a provider-neutral subset of Responses: shared request construction (`lowerConversation` / `lowerGeneration`) and stream event parsing, reused by openai-compatible (responses package), Azure, Bedrock Mantle, OpenCode, OpenRouter, Meta, xAI and others; differences are injected via `ProviderAdapter` and `Protocol.extend` (media lowering, hosted-tool vocabularies, error wrapping, extra native fields and control flow).
- Capability gating: `supportsEffortUpdates` is enabled only when model `capabilities.reasoning.updates === true`; tool updates and async tools are sent natively only by the OpenAI Responses extension, while other hosts fold or flatten them.
- Host special cases: Meta Muse moves video/audio in tool output to the following user message; xAI drops presence/frequency penalties, adds `top_k`/`min_p` and can include `x_search` / `image_generation` hosted tools.
:::

## 4. Anthropic Messages Compatibility Route

:::card Wire format essentials
- `POST /messages`: the official host adds `?beta=true` and `anthropic-version`; system is a top-level block array and never enters `messages`.
- `messages` only alternates user/assistant content-block arrays; `max_tokens` is required (default `32000`) and tools use `input_schema`.
- Streaming uses named SSE events: `message_start`, `content_block_delta` (text / input_json / thinking / signature), `message_stop` and more.
:::

:::card Advanced capabilities and compatible hosts
- Explicit `cache_control` with at most 4 breakpoints (tools → system → messages); TTL supports `5m` / `1h`.
- Supports thinking (`enabled` / `adaptive`), signature replay, mid-conversation system updates and native compaction `compact_20260112`.
- `anthropic-compatible` uses `compatibleApi()` without beta; variants adjust via `Protocol.extend`.
:::

:::detail Request lowering, stream state machine, caching and usage
**Request side (`fromRequest`)**

- **system**: filters empty text and writes a `text` block array with per-block `cache_control`.
- **messages**: user media blocks (image/document/video) are sent as base64, URL or `file_id`; assistant text and tool_use combine into one assistant message; tool results merge into consecutive `tool_result` blocks of one user message (adjacent tool-result user messages are merged), with error results carrying `is_error: true`; rich tool-result content (text/image/document/video) is kept as a block array rather than JSON text.
- **tool choice**: omitted when no tools are declared (and no `tool_addition`) because Anthropic rejects tool_choice without tools; `cache_control` is allocated across tools / text blocks / system blocks in 4-breakpoint budget order, and exceeding it calls `warnDropped`; supports `auto`/`any`/`none`/`tool` plus `disable_parallel_tool_use`.
- **reasoning signatures**: when replaying historical `thinking`, if the model needs a signature and the block lacks one, `requireSignature` decides between failing and dropping it (detected from model/provider when unset; compatible hosts often set false); `block_binding.prefix_mismatch_behavior` defaults to `drop_block` on supporting models.
- **budget and options**: `fitThinking()` clamps `budget_tokens` into `[1024, max_tokens)`; `output_config` carries both `effort` and the JSON Schema output format; `context_management.edits` are decoded from native options and converted to snake_case fields.
- **beta headers**: `requiredBetaHeaders()` computes them from the body: always `interleaved-thinking-2025-05-14`, plus `compact-2026-01-12`, `mid-conversation-output-config-2026-07-01`, `inline-tools-2026-09-15`, `fast-mode-2026-02-01`, `thinking-binding-controls-2026-08-01`; `transport().prepare()` merges required betas with existing `anthropic-beta` headers (deduplicated, comma-separated).

**Streaming and usage**

- `mapFinishReason()`: `end_turn` / `stop_sequence` / `pause_turn` → `stop`; `max_tokens` / `model_context_window_exceeded` → `length`; `tool_use` → `tool-calls`; `refusal` → `content-filter`.
- `mapUsage()` sums Anthropic's **non-overlapping** counts: `inputTokens = input_tokens + cache_read_input_tokens + cache_creation_input_tokens`; with `iterations` (server tool loops) it sums per iteration; `outputTokens` includes thinking and keeps the `output_tokens_details.thinking_tokens` breakdown.
- `content_block_start` handles `compaction` (buffered in `state.compactions[index]` and emitted as a compaction part at the end), `tool_use`/`server_tool_use`, `thinking` and `redacted_thinking` (arriving whole without deltas); unknown block types are ignored for forward compatibility.
- Mid-conversation system messages and tool additions/removals are sent natively only when position constraints hold (the previous non-system message is user or tool); otherwise they are folded or deferred before the next assistant message.
- Error events `error` and HTTP errors go through `classifyProviderFailure`; `stop_details` on `message_delta` preserves content-filter categories.

**Advanced capabilities and compatible hosts**

- Mid-conversation updates: `systemUpdates` allows system messages after user/tool messages carrying `output_config.effort`, and native tool add/remove content blocks (`tool_addition` / `tool_removal`); enabled by model capability or Claude version (Opus 5+ / 5.1+).
- Reasoning: `thinking` supports `enabled` (a required budget below `max_tokens`, minimum 1024), `adaptive` and `disabled`; `block_binding` / `redacted_thinking` replay faithfully; per-turn effort updates via `output_config.effort`.
- Native compaction: `compact_20260112` edits in `context_management.edits` (optional `trigger` threshold, `pauseAfterCompaction`, `instructions`), with `compaction` blocks appearing in the stream and history.
- Content block list: `text`, `image`, `document`, `video`, `tool_use`, `tool_result`, `thinking`, `redacted_thinking`, `server_tool_use`, server tool results and `compaction`.
- `@opencode/ai/providers/anthropic-compatible` only binds baseURL and `x-api-key`/bearer auth and uses `AnthropicMessages.compatibleApi()` (plain HTTP+SSE without Anthropic's beta transport); `baseURL` is required.
- Variants use `Protocol.extend` or `compatibleApi({ protocol })`: Z.AI allows `thinking: { type: "enabled" }` without a budget; Moonshot / Alibaba turn off `requireSignature`; Meta presets `thinking: { type: "adaptive", display: "omitted" }`.
- Deployment differences: Anthropic on Vertex uses the `:streamRawPredict` path, strips `model` from the body and adds `anthropic_version: "vertex-2023-10-16"`; Bedrock Mantle serves `/anthropic/v1` and turns off effort updates for Opus 5.0; Azure Foundry uses `services.ai.azure.com/anthropic/v1` with `x-api-key` instead of `api-key`.
:::

## 5. Gemini generateContent and Google Interactions

:::card Gemini generateContent essentials
- The model is in the path: `/models/{model}:streamGenerateContent?alt=sse`, and the body uses `contents[].parts[]`.
- `systemInstruction` is a separate top-level field; `functionCall` / `functionResponse` pair up and `thoughtSignature` is supported.
- When output is truncated it returns a `continuationToken`; the transport resends with the token automatically.
:::

:::card Google Interactions and shared adaptations
- `POST /interactions` is a stateful API: `input` step array + `store` / `previous_interaction_id` continuation.
- Terminal `requires_action` means the client must execute tools; `requires_continuation` means another request with the token.
- Both routes share the schema sanitizer and handle `thoughtSignature` replay plus older-Gemini function ID / media limits.
:::

:::detail Paths, bodies, continuation and Vertex details
**Paths and auth**

- `Google` Provider: baseURL `https://generativelanguage.googleapis.com/v1beta`, auth header `x-goog-api-key`, env vars read in order `GOOGLE_GENERATIVE_AI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`.
- `Google Vertex` Provider: Gemini paths depend on the model mode: regular models use `/models/{model}:streamGenerateContent?alt=sse`, tuned endpoints starting with `endpoints/` use `/{model}:streamGenerateContent?alt=sse` directly; Anthropic Messages uses `/{model}:streamRawPredict` with `anthropic_version`; Mistral also uses `:streamRawPredict` and drops `prompt_cache_key`; Vertex patches inject Gemini's `labels` native field and the `serviceTier` header (`x-vertex-ai-llm-shared-request-type`).
- Vertex location mapping: `global` → `aiplatform.googleapis.com`, `eu`/`us` → `aiplatform.<loc>.rep.googleapis.com`, other regions → `<loc>-aiplatform.googleapis.com`; auth supports Express Mode `apiKey`, `accessToken` or Application Default Credentials.

**Gemini request details**

- Part types are `text` (`thought?: boolean`, `thoughtSignature?`), `inlineData`, `fileData`, `functionCall` and `functionResponse`.
- Tools go through `tools[].functionDeclarations[]` (with `parametersJsonSchema`, accepting JSON Schema directly); `toolConfig.functionCallingConfig.mode` is `AUTO`/`NONE`/`ANY` (with `allowedFunctionNames` for a forced tool).
- `generationConfig` holds `maxOutputTokens`, sampling, `stopSequences` and `thinkingConfig` (`thinkingBudget` is clamped below the output cap, plus `thinkingLevel` / `includeThoughts`).
- `nativeField` is `generationConfig`: unknown native fields merge into `generationConfig` (`Protocol.withNative`), with explicitly mapped keys taking precedence.
- `thinkingConfig`: `budgetTokens`/`thinkingBudget` pass through `fitThinkingBudget` to stay below `maxOutputTokens` (a source comment notes Gemini accepts a budget above the output limit, but then the answer is empty); supports `thinkingLevel` and `includeThoughts`.
- Generated images replay as model-role `inlineData` media parts, preserving prior outputs for multi-turn image editing.
- The stream parser emits `thought` text as reasoning blocks, accumulates `functionCall` deltas into tool calls, and does not require replaying `functionResponse` as tool-result blocks; `promptFeedback.blockReason` maps to `content-filter`.
- `mapFinishReason`: `STOP` → `stop` (`tool-calls` when tools were called), `MAX_TOKENS` → `length`, safety filtering → `content-filter`; `MALFORMED_FUNCTION_CALL` / `UNEXPECTED_TOOL_CALL` / `NO_IMAGE` / `TOO_MANY_TOOL_CALLS` / `MISSING_THOUGHT_SIGNATURE` / `MALFORMED_RESPONSE` are classified as errors.
- SSE responses can be split across requests when hitting the output cap or dropping a connection: responses carry `continuationToken` and `finishReason: "CONTINUATION"`, and the custom transport resends the original body with the token to continue.

**Google Interactions details**

- The request is an `input` step array: `user_input` / `model_output` / `thought` / `function_call` / `function_result` / `system_input` (including `added_tools`/`removed_tools`); supports `store` and `previous_interaction_id` continuation, or `continuation_token` in stateless/resumed mode; response events are `interaction.created`, `interaction.status_update` and `interaction.completed`.
- Terminal status `requires_action` means the client must execute tools; `requires_continuation` means another request with the token is needed; `failed` / `cancelled` throw.
- The stream parser tracks `interaction.id`, `continuation_token` and status: when `completed` has `status === "requires_continuation"` it resumes with the token; with `store=true`, resumption may send `previous_interaction_id` and omit `input`; each `NextRequest` marker starts the next stream segment; after 3 consecutive reconnects without progress it gives up and classifies the last error.
- `toolUpdates` supports native `system_input` `added_tools` / `removed_tools`; `tool_choice` supports `auto` / `any` / `none` and `{ allowed_tools: { mode: "any", tools: [...] } }`; tool arguments stream via `arguments_delta`.
- Its `native` option names are `thinkingLevel`, `thinkingSummaries`, `previousInteractionId`, `store`, `serviceTier` and `safetySettings`; `mapUsage` reads `total_input_tokens` / `total_cached_tokens` / `total_output_tokens` / `total_thought_tokens` / `total_tokens` and accumulates usage across continued segments.

**Shared adaptations**

- **thoughtSignature replay**: Gemini 3+ reasoning/tool-call signatures must be carried back verbatim; historical tool calls missing signatures fall back to the sentinel `skip_thought_signature_validator`; parallel calls only need one signature (`lowerToolCall` logic).
- **function call IDs**: Gemini 1.x/2.x ignore or reject explicit `functionCall.id`, so IDs are omitted for model IDs below 3; 3+ keep them matched by `functionResponse.id`.
- **tool-result media**: Gemini 2.5 and earlier do not accept media nested in `functionResponse.parts` (nor nested fileData video), so they are split into a separate user text+media turn; Gemini 3+ can nest them in `functionResponse.parts`.
- **system updates and continuity**: mid-conversation system updates are wrapped as `<system-update>` user text; if they follow a functionResponse turn they start a new user turn (Gemini rejects extra parts in a tool-response turn); parallel tool results merge into one `functionResponse` user turn.
- **caching and usage**: Gemini uses implicit caching (explicit `cachedContent` can be passed as a native option); usage reads `promptTokenCount` / `candidatesTokenCount` / `thoughtsTokenCount` / `cachedContentTokenCount` / `toolUsePromptTokenCount` and normalizes them.
:::

## 6. Bedrock Converse / Mantle and Azure Multi-Protocol Hosts

:::card Bedrock: Converse and Mantle routes
- Converse: `POST .../model/{modelId}/converse-stream`, body with `messages` / `system` / `toolConfig` / `inferenceConfig`; responses use AWS binary event-stream framing.
- Auth: prefers a bearer token (`AWS_BEARER_TOKEN_BEDROCK` or `apiKey`), otherwise SigV4 signing.
- Mantle: the same Provider also mounts Responses / Chat / Messages at `bedrock-mantle.{region}.api.aws`.
:::

:::card Azure: OpenAI and Foundry
- Azure OpenAI mounts at `https://{resourceName}.openai.azure.com/openai/v1`, uses `api-key` by default and `api-version` defaults to `v1`.
- Claude goes through Foundry's Anthropic Messages endpoint `services.ai.azure.com/anthropic/v1` using `x-api-key`.
- Responses enables WebSocket only on native `.openai.azure.com` + `openai/v1/responses?api-version=v1`.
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
- **Mantle**: the same Provider also mounts Responses, Chat Completions and Anthropic Messages, default base `https://bedrock-mantle.{region}.api.aws`, with `/v1` and `/anthropic/v1` prefixes; `metadataKey` is marked `bedrock` or `mantle` respectively so native metadata never mixes; models select a concrete protocol via package entrypoints (`@opencode/ai/providers/amazon-bedrock/mantle/{responses,chat,messages}`) or catalog routing, and Mantle Messages turns off effort updates for Opus 5.0 (supported from 5.1+).
- **Region resolution**: resolved when the Provider is constructed (`region` → `credentials.region` → `AWS_REGION` → `AWS_DEFAULT_REGION` → `us-east-1`) and stays consistent with the signing region; `baseURL` can override each API's default address.

**Azure paths and details**

- `root` comes from `baseURL` or `https://{resourceName}.openai.azure.com/openai`; `proxy` checks whether a custom baseURL is not on `.openai.azure.com`:
  - deployment mode: `{root}/deployments/{modelID}` with `api-version` in the query;
  - native host: `{root}/v1` + `api-version` query (proxy/custom hosts do not append `/v1` and only pass through user query).
- `key(header)` removes `authorization` first and then injects the key as `api-key` or `x-api-key`; the Messages endpoint lives at `https://{resourceName}.services.ai.azure.com/anthropic/v1` (or a custom baseURL as given), with `queryParams` carried alongside `api-version`.
- With `apiKey: false` the `Authorization` header is removed so the caller can supply its own credential (for example a Microsoft Entra ID token); Azure OpenAI's OpenAI protocols (Responses, Chat, Images, Embedding) mount at `https://{resourceName}.openai.azure.com/openai/v1` or a custom `baseURL`, and deployment-style `/deployments/{model}` paths with `useDeploymentBasedUrls` are also supported.
- The `responses` custom `Api.http` reuses `OpenAIResponses.protocol` and the compaction endpoint but swaps in a WebSocket channel with an enable condition: only when the URL protocol is `https:`, the host ends with `.openai.azure.com`, the pathname ends with `/openai/v1/responses` and `api-version=v1`; execution also removes the `api-version` query parameter.
- During migration, the legacy `@ai-sdk/azure` package is rewritten by `AISDKNative` into `@opencode/ai/providers/azure/chat` when `shape` is `completions` or `useCompletionUrls` is set, otherwise into `azure/responses`.
:::

## 7. Other Native Protocols and Aggregating Gateways

:::card Mistral, Cohere and aggregating gateways
- Mistral Chat keeps its own protocol (`thinking` blocks, tool ID normalization, etc.); Cohere Chat v2 uses `/chat` with its own SSE events.
- OpenRouter extends Chat / Responses with routing options and `reasoning_details` replay; the OpenCode gateway mounts six language protocols in one Provider.
- Cloudflare AI Gateway dispatches by model ID prefix: `openai/` → Responses, `anthropic/` → Messages, everything else → Chat.
- Shared pattern: reuse an existing `Protocol` + `Protocol.extend` + `with()`, and a custom `transport` when needed.
:::

:::detail Gateway paths, options and protocol extension points
**Mistral Chat and Cohere Chat**

- **Mistral Chat** shares the `/chat/completions` path but keeps a separate protocol: `thinking` content blocks, `document_url` / `input_audio`, `tool_choice: "any"`, tool ID normalization `MistralToolID`, `prompt_cache_key`, `prompt_mode: "reasoning"` and more; SSE terminates with `[DONE]` and a missing `finish_reason` is treated as incomplete-stream.
- **Cohere Chat v2** uses endpoint `/chat` (base `https://api.cohere.com/v2`): the first system message is inlined; SSE events are `message-start`, `content-start/delta/end`, `tool-plan-delta`, `tool-call-start/delta/end` and `message-end`; unknown event types are ignored for forward compatibility.
- Mistral supports `reasoning_effort`, `safe_prompt`, document page/image limits and `parallel_tool_calls`; Cohere supports `thinking: { type, tokenBudget }` and reads usage from `tokens.input_tokens/output_tokens/reasoning_tokens` plus `cached_tokens`.
- Both cover text/partial media and function tools only, without Responses-level extensions such as namespaces or async tools; `Protocol.make` normalizes each at the protocol level.
- Mistral: `fromRequest` decodes `MistralOptions` (`safePrompt`, `documentImageLimit`, `documentPageLimit`, `parallelToolCalls`, `reasoningEffort`, `promptMode`, `promptCacheKey`); tools force `strict: false`; the stream parser uses `ToolStream` to manage arguments across fragments and auto-generate missing tool IDs (`MistralToolID`). Mistral on Vertex drops `prompt_cache_key` and uses `:streamRawPredict`.
- Cohere: `fromRequest` puts system in the first message (as a content array when there are multiple parts) and wraps mid-conversation system updates as `<system-update>` user text; tools with image results put `image_url` inside the tool message (Command A+ accepts it in practice); `TIMEOUT` in finish reasons classifies as a provider error; `UnknownEvent` turns unknown `type` values into no-ops while known events are parsed strictly.
- Both reuse `Lifecycle` and `ToolStream` to turn block-level stream events into unified `text-delta` / `reasoning-delta` / `tool-input-*` / `finish`.

**OpenRouter**

- `providers/openrouter.ts` defines `OpenRouterOptions` (`debug`, `models`, `plugins`, `provider`, `reasoning`, `usage`, `user`, `web_search_options`).
- The Chat protocol is `Protocol.extend(OpenAIChat.protocol, { id: "openrouter-chat", nativeKeys: [...options, "promptCacheKey"], from })`: `from` calls `OpenAIChat.fromRequest(request, { cacheControl, replayReasoningDetails: compatibility.reasoningField === "reasoning_content", assistant })`, where the `assistant` callback regroups reasoning text and `reasoning_details` in OpenRouter's style; `bodyOptions()` adds `usage` (default `{ include: true }`), `provider`, `plugins`, `models`, `reasoning` (`fitReasoning` clamps `max_tokens` below the output limit and at least 1024) and more.
- The Responses protocol is `Protocol.extend(OpenResponses.protocol, { id: "openrouter-responses", nativeKeys: SharedOptions, from })`, adding shared routing options; the API capability sets `{ cache: { affinity: true, explicit: gatewayCache(modelID) } }`, where `gatewayCache()` decides from the upstream ID: Anthropic-style IDs set true, Qwen/Alibaba use `QWEN` targets (without tool breakpoints).
- Passes through `provider` routing, `models`, `plugins`, `debug`, `user`, `usage`, `reasoning` and `web_search_options`; the Chat side replays `reasoning_details` verbatim and aggregates usage via `usage.include`.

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
- Each protocol uses its own path prefix and auth header, e.g. Anthropic at `/inference/anthropic/v1` + `x-api-key`, Google at `/inference/google/v1beta` + `x-goog-api-key`, and OpenAI-family protocols sharing `/inference/openai/v1`; one Provider serves six language protocols (Chat, Messages, Responses, Gemini, Interactions, Mistral Chat).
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

- Chat and decisions use the REST gateway endpoints; Responses and Messages use provider-native passthrough endpoints to preserve request shapes (system blocks, `minimal` effort, etc.); model ID prefixes dispatch `openai/` → Responses, `anthropic/` → Messages, `workers-ai/` → Chat (with Workers AI compatibility), and everything else → Chat.
- In native mode Responses and Messages need their own passthrough baseURL and `cf-aig-authorization` header (handled by `passthrough()` / `gatewayAuth` in code); with a custom `baseURL`, all models stay on the REST gateway and pass settings such as metadata, cache TTL and cache key via `cf-aig-*` headers.

**Google Vertex path branches**

- `google-vertex/messages.ts` exports the `/messages` variant; the main `googleVertex` Provider's `mistral` keeps `MistralChat.protocol`'s stream framing but uses path `/{model.id}:streamRawPredict`; `responses` can use `statelessResponses` and OpenAI options, and `chat` and `interactions` each have entrypoint subpaths; `labels` and the service tier header are injected through `Protocol.extend` and `headers` without changing the protocol core.
- The shared implementation pattern for these gateways is: reuse an existing Protocol through `Api.http`, use `Protocol.extend` to change body/options, `with()` to change baseURL/auth/headers/metadataKey, and a custom transport when needed.
:::

## 8. Compatibility Configuration: compatibility, capabilities and Compatible Packages

:::card compatibility vs capabilities
- `compatibility`: wire-protocol dialect switches; Provider-level values are defaults and model-level values override them (shallow merge) (`maxTokensField`, `reasoningField`, `requireSignature`, etc.).
- `capabilities`: what the model accepts, such as tools, reasoning, cache, `streamUsage` and `systemUpdates`.
- `ModelResolver` translates 6 capability-related compatibility keys into `capabilities` and passes the remaining fields to the Provider package as `LanguageModelCompatibility`.
:::

:::card Two generic compatible packages
- `openai-compatible`: `requireBaseURL`, `idFromSettings`; language APIs are `[ChatCompletions, Responses]`, and the `/responses` subpath forces Responses.
- `anthropic-compatible`: only serves Messages through the plain HTTP+SSE `compatibleApi`.
- Both belong to the `COMPATIBLE` set, so routing injects the real `provider` ID into model `settings`; legacy `@ai-sdk/*` packages are rewritten to native entrypoints by `AISDKNative`.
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

**Supplementary: ownership, internal compatibility and default detection**

- `compatibility` (`ProviderCompatibility` / `Model.Compatibility`): wire-protocol dialect switches; Provider-level values act as defaults and model-level values override them (shallow merge). Provider-level compatibility cannot carry model-version features (`supportsThinkingBlockBinding` / `supportsEffortUpdates` / `supportsSystemUpdates` are model-only).
- Config locations: `providers.<id>.compatibility` (defaults for all models), `providers.<id>.models.<modelID>.compatibility` (model override), or the compatibility schema from `@opencode/schema`. The old `options.includeUsage: false` maps to `streamUsage: false` (explicit compatibility values win).
- The 6 capability-related keys in `compatibility` (`CAPABILITY_KEYS`) are translated into `capabilities` and the rest stay as `LanguageModelCompatibility` passed to the Provider package; model-level config `capabilities` only exposes a subset such as `tools`/`freeform`/`input`/`output`/`temperature`/`reasoning`.
- Other compatibility flags: `requireAssistantContent` (internal: write `""` instead of `null` when an assistant message only carries tool calls) and `zaiToolStream` are preset by specific Providers; `mediaInput` (decision routes) decides where the System One decision protocol reads media (`assets` / `state` / `root`).
- Defaults: Chat has provider/baseURL/modelID heuristics; Anthropic/Responses have `claudeVersion()` and GPT-6+ version checks; Gemini/Interactions have model-family regexes (`gemini-2.5`, `gemini-<3`). Explicit `compatibility` / `capabilities` always win over detection.
- `openai-compatible`: `requireBaseURL: true`, `idFromSettings: true` (the `provider` setting can replace the actual host ID), `auth: Provider.apiKey([])`; language APIs are `[ChatCompletions, Responses]`, with `responses` / `images` / `embeddings` / `speech` / `transcriptions` / `decisions` subpath entrypoints; decision uses System One with `mediaInput: "root"`.
- `anthropic-compatible`: `requireBaseURL: true`, `idFromSettings: true`, auth supports `x-api-key` and bearer, and it only serves Messages (through `compatibleApi` plain SSE).
- Legacy `@ai-sdk/*` packages and the `ai-sdk:` prefix are rewritten by `AISDKNative` to native entrypoints (e.g. `@ai-sdk/openai-compatible` → `@opencode/ai/providers/openai-compatible`, `@ai-sdk/anthropic` → `anthropic`, `@ai-sdk/google` → `google`, `@ai-sdk/azure` picks `azure/chat` or `azure/responses` by `shape`); packages without a mapping can still run through the `AISDK` adapter as `LanguageModelV3`, wired into the unified executor through `mapBodyToProviderOptions` and fetch interception.
:::

## 9. Request Execution Pipeline and Adding a New Protocol

:::card Compilation order of one request
- `resolveRequestOptions()`: folds async tools, repairs tool history, merges options, and drops unsupported sampling according to capabilities.
- `prepareRequest()`: tool deduplication and schema projection, tool updates and effort updates, cache breakpoints and default headers.
- `compile()`: `protocol.body.from` builds the vendor body → merge native fields → render URL → sign → `transport.execute`.
- Streaming responses are normalized into `StreamEvent`s by the `initial/step/terminal` state machine; a missing `finish` raises `incomplete-stream`.
:::

:::card Three integration routes
- **Reuse a protocol and add a Provider**: `Provider.make` + `with()` for baseURL / auth / compatibility, fitting most compatible gateways.
- **Extend an existing protocol**: `Protocol.extend` changes request construction or stream events while keeping the parent decoder.
- **Brand-new wire protocol**: `Protocol.make` + `Api.http` + a Provider package entrypoint, plus updates to `providers.ts` and `package.json` exports.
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

**Compilation details**

- `resolveRequestOptions()`: `applyAsyncTools` folds async tool history → `normalizeToolHistory` repairs missing/mismatched tool results and defers misplaced system updates → merge model options and generation parameters; drop `temperature` / `topP` / `topK` unsupported by the model according to `capabilities`.
- `prepareRequest()`: surrogate sanitization → `restoreClasses` restores Message/ToolEntry classes → tool deduplication and schema projection (`ToolSchemaProjection`) → tool update planning/folding (`planToolUpdates` / `mapToolUpdates`) → `applyEffortUpdates` → `applyCachePolicy` injects cache breakpoints → API default headers.
- `compile()`: validate baseURL and forced `tool_choice` names → `protocol.body.from(resolved)` builds the vendor body → `Protocol.withNative` merges unknown native keys → `Endpoint` renders the URL and applies query/header/body overlays → `Auth` produces the final request → `transport.execute`.
- Response side: `protocol.stream.event` decodes frames → `initial/step/terminal` state machine yields `StreamEvent`s → `requireTerminalEvent` guarantees a `finish` (else `incomplete-stream`) → `priced()` estimates `usage.cost` from model prices on `step-finish` / `finish` (provider-reported cost wins).
- Compile-time errors (missing baseURL, illegal tool_choice, unread local `file:` reference, unsupported compaction, etc.) fail before any network request, all as `AIError`.
- **Integration route details**: when reusing a protocol, use `with({ path, headers, options, metadataKey, baseURL })` for small differences and function-valued `options` / `capabilities` / `compatibility` when behaviour depends on model ID; when extending a protocol, Responses-family hosts use a `ProviderAdapter` for `lowerMedia` / `lowerToolChanges` / hosted tools, and Anthropic-compatible hosts use `AnthropicMessages.compatibleApi()` to drop the beta transport; for a brand-new protocol, register it in the Provider's `apis.language` and export a `model(modelID, settings)` package entrypoint (`Provider.entrypoint` or a hand-written `(id, settings) => provider.model(id, { api })`), updating `providers.ts` and `packages/ai/package.json`'s `exports`, and for models.dev align the protocol key in the model `api` record and `sdk.opencodeai` with the new entrypoint.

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

**Testing, compaction and error boundaries**

- `compileRequest` (`@opencode/ai/testing`) compiles without sending, so you can inspect `{ api, protocol, model, body, metadata }`; `@opencode/ai/testing` and the HTTP recorder record/replay each protocol's stream frames and are useful for verifying compatibility switches.
- Native compaction is declared by `Api.compact`: among language protocols today the Responses family declares `endpoint` (OpenAI also `trigger`) and others declare nothing; a Provider policy `compaction.type: "native"` fails with `UnsupportedCompactionError` at `ModelResolver` validation, so use summary compaction or a supporting model instead.
- Errors are classified uniformly by each protocol calling `classifyProviderFailure()` (with `reportedCode` / `providerErrorMessage`) into `RateLimit` / `ContextOverflow` / `Provider` / `Network` and so on; retry policy and `retryAfter` live in [@opencode/ai Request Channel and Retry](open:model-02-ai-route-retry).
- Do not make context-budget or compaction decisions in the protocol layer: window limits, overflow shrinking, media budgets and instruction increments happen during context assembly; this layer only owns wire format and stream normalization. Related boundaries are in [Step Lifecycle](open:04-step-lifecycle) and [Caching and Provider Adaptation](open:11-caching-providers).
:::

## 10. Troubleshooting and Adoption Routes

:::card Common symptoms and switches
- `max_tokens` / `max_completion_tokens` rejected → `maxTokensField`; `stream_options` rejected → `streamUsage: false`.
- Tool message order rejected → `requireAssistantAfterTool`; reasoning replay lost → `reasoningField` / `requireReasoning`.
- thinking signature rejected → `requireSignature: false`; cache misses → check `cacheFormat` and `capabilities.cache`.
- Native compaction fails at startup → only Responses declares `compact`; otherwise use `compaction.type: "summary"`.
:::

:::card Adoption route advice
- Third-party compatible gateways: use `openai-compatible` (or `/responses`, `anthropic-compatible`) and write `compatibility`.
- Official vendors: prefer built-in Provider packages and let models.dev `recommended_api` and catalog capabilities choose the protocol.
- Write code only for a new protocol, private fields or special host dispatch; on upgrades re-check `recommended_api` and protocol keys.
:::

:::detail Troubleshooting table, copy-paste config and further reading
**Additional checks**

- Tool-call replay errors, missing assistant separators or rejected empty content: try `requireAssistantAfterTool` and `requireAssistantContent`; `flattenRequest` already replaces characters such as `.` in tool names with `_`.
- Wrong message order / tool calls missing results: `normalizeToolHistory` adds error tool-result messages for missing results and defers system updates between tools and the next message; the protocol layer must keep tool results matched to tool calls in the same turn.
- Cache misses: Gemini uses only the last cache breakpoint, and the automatic policy avoids writing a tail cache every step in long tool loops; when `supportsPromptCacheKey` is false the body `prompt_cache_key` is not sent.
- Adoption route: for official vendors, prefer built-in Provider plugins and packages (`openai`, `anthropic`, `google`, `amazon-bedrock`, `azure`, `openrouter`, etc.) and let models.dev `recommended_api`, catalog capabilities and built-in `compatibility` choose the protocol instead of re-implementing it; write code only when adding a new protocol or auth scheme (`Protocol.make` + `Api.http` + Provider package), for a private field/stream difference in an existing protocol (`Protocol.extend`), or for special host routing (custom Provider package `model()` dispatch, such as Cloudflare's model prefixes).
- On version upgrades, re-check: whether model `recommended_api` changed, whether models.dev added protocol keys or capability fields, whether Provider packages changed `metadataKey`/`baseURL`, and whether legacy AI SDK mappings were replaced by native entrypoints.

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

**Further reading**

- Models, Provider catalog, credentials and variants: [Providers and Model Resolution](open:model-01-providers-models-auth)
- Request channel, error classification and retry: [@opencode/ai Request Channel and Retry](open:model-02-ai-route-retry)
- Cache breakpoints, window caps and Provider adaptation: [Caching and Provider Adaptation](open:11-caching-providers)
- Integration examples and config syntax: [Extension Development Guide](open:extend-03-extension-guide), [Configuration Recipes](open:config-02-examples)
- How tool definitions and execution results enter requests: [Tool Registration, Execution and Snapshots](open:tools-01-tool-registry)
:::

## 11. Source Index

:::detail Source locations
- Protocols and Api: `packages/ai/src/{api,apis,apis.ts,model,provider,provider-package}.ts`, `packages/ai/src/route/{protocol,endpoint,send,auth,client,executor,transport/http,transport/websocket-pool}.ts`
- Protocol implementations: `packages/ai/src/protocols/{openai-chat,open-responses,openai-responses,anthropic-messages,gemini,google-interactions,bedrock-converse,bedrock-event-stream,mistral-chat,cohere-chat,openai-freeform,shared}.ts`, `protocols/utils/{open-responses-options,responses-compaction,responses-checkpoint,responses-hosted-tools,bedrock-auth,bedrock-cache,bedrock-media,claude-model,cache,tool-stream,lifecycle,media-input,mistral-tool-id}.ts`
- Provider exposure and compatibility flags: `packages/ai/src/providers/{openai,openai-compatible,openai-compatible/responses,anthropic,anthropic-compatible,google,google-vertex,google-vertex/messages,amazon-bedrock,amazon-bedrock/mantle/*,azure,opencode,openrouter,deepseek,groq,moonshot,meta,xai,alibaba,zai,zai-coding-plan,cloudflare-ai-gateway}.ts`, `packages/ai/src/cache-policy.ts`, `packages/ai/src/{tool-history,async-tools,tool-updates,effort-updates,provider-error,cost}.ts`
- Catalog, routing and config: `packages/core/src/{models-dev,model-resolver,model,aisdk,aisdk-native}.ts`, `packages/core/src/v1/config/migrate.ts`, `packages/schema/src/{model-compatibility,model,provider,config/provider}.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
