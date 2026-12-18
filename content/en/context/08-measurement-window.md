---
level: deep
minutes: 6
summary: Anchor estimates, window ceiling, summary room, and context usage calibration.
tags: [Token, Estimate, Window, Observability]
questions:
  - How is context size estimated?
  - When is automatic compaction triggered?
  - How are the context usage buckets in the UI calculated?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# Measurement and Budgeting: Token Estimation, Window Limits, and Context Usage Analysis

:::card Two essential numbers
- Every decision in context maintenance (whether to compact, how much output to leave, how far to shrink the summary request) depends on two numbers.
- One is **how large the current prompt is**; the other is **how large this model's window is**.
- The former prefers provider measurements and fills gaps by character estimates; the latter comes from the model catalog and can be adjusted by the configured buffer and provider plugins.
:::

:::detail Scope and source
> Source: `packages/core/src/util/token.ts`, `session/compaction.ts` (`estimatePrompt` / `calculateCeiling` / `inputWindow` / `summaryRoom` / `estimatePart` / `estimateMedia`), `session/context-usage.ts`, `session/context-usage-classify.ts`, `session/model-request.ts`, `server/src/handlers/session.ts`

Every decision in context maintenance (whether to compact, how much output to leave, how much to shrink the summary request to) depends on two numbers: **how large the current prompt is**, and **how large this model's window is**. The former prefers measured data from the provider, filling gaps with character estimates; the latter comes from the model catalog and can be adjusted by the configured buffer and provider plugins.
:::

## 1. Character estimate `Token.estimate`

:::card Global character estimator
- The coarsest estimator globally: about one token per 4 characters, `max(0, round(length / 4))`.
- Counts by UTF-16 `length`, so it underestimates high-information-density text such as Chinese.
- Hence the 15% estimation error margin and provider measured-anchor calibration later.
- The usage analysis module is finer: 4.0 chars/token for normal text, 3.5 for dense code/schema/tool I/O.
:::

:::detail Formula and scope
```ts
const CHARS_PER_TOKEN = 4
estimate(text) = max(0, round(length / 4))
```

This is the coarsest estimator globally, used for messages, tool definitions, system prompts, transcript text, and so on. It counts by UTF-16 `length` (which underestimates high-information-density text such as Chinese; hence the 15% estimation error margin and provider measured-anchor calibration later). The context usage analysis module uses finer coefficients instead: 4.0 chars/token for normal text, and 3.5 for dense code/schema/tool I/O (`estimateTokens(chars, cpt)`).
:::

## 2. Current request size `estimatePrompt(context)`

:::card Anchor selection
- A valid anchor must be an `assistant` message from the current provider, with `tokens` and no error.
- `promptTokens` = `input + cache.read + cache.write`.
- Only counts from the current provider are trusted: another provider's count may describe a native window the current model cannot replay, which would severely underestimate.
:::

:::card Measured plus estimated
- The measured part = anchor's `input + cache.read + cache.write + output + reasoning`.
- Everything after the anchor (later user/synthetic messages, local tool results) is re-estimated chunk by chunk.
- The base transcript keeps only the slice from the anchor onward; without an anchor it falls back to full `estimateRequest`.
:::

:::card Degradation consistency
- Before estimating, `unsupportedParts` and `boundMedia` run to match the two degradations in the real main request.
- Unsupported media becomes short text; old media trimmed by the budget becomes fixed explanatory text.
- Approximation: `boundMedia` only sees images after the anchor on the estimation path, so image-heavy sessions may be overestimated.
:::

:::card Per-part estimates
- Text/reasoning use character estimates, `effort` is 0, `tool-call` estimates name plus input JSON.
- `compaction` uses text estimation (an encrypted native checkpoint has no local size and is approximated as empty).
- Media fixed estimates: image 1,500, PDF 2,000; video/audio derived from base64 length.
- `tool-result` estimates text, media and JSON by content type.
:::

:::card Whole-request estimate
- `estimateRequest` = system text + tool definitions + all message estimates.
- Regular tools estimate name, description and inputSchema; tool groups recurse into children.
- `estimateMessage` sums `estimatePart` over every `ContentPart`.
:::

:::detail Estimation flow, per-part rules and media coefficients
```ts
type Estimate = { measured: number; estimated: number }

// assistant messages that can serve as an "anchor"
hasMeasuredPrompt(message, modelRef):
  message.type == "assistant"
  && message.model.providerID == modelRef.providerID    // only trust counts from the current provider
  && !message.error
  && message.tokens != undefined
  && promptTokens(message.tokens) > 0

promptTokens(tokens) = tokens.input + tokens.cache.read + tokens.cache.write
```

> Why only trust the current provider? Another provider's count may describe a native window that the current model cannot replay; in that case what is stored in history is the original messages that window represented, while the old count does not include those messages, so using it as an anchor would severely underestimate.

```ts
estimatePrompt(context):
  anchorIndex = index of the last assistant message matching hasMeasuredPrompt
  anchor      = context.messages[anchorIndex]

  // only store "the anchor and after" in the base transcript (content before the anchor is already included in the anchor's measured count)
  base = baseTranscript({ agent, model, tools, initial, messages: messages.slice(max(0, anchorIndex)) })

  // go through the same two degradations as the real main request to get the "media that will actually be sent"
  sent = boundMedia(unsupportedParts(base.messages, capabilities, provider, api))

  // the anchor's own output is already in its usage, but its local tool results were never seen by the provider and must be estimated separately
  unmeasured = sent.filter(m => m.role != "assistant" || m.id != anchor?.id)

  if anchor is not assistant or has no tokens:
      return { measured: 0,
               estimated: estimateRequest({ system: base.system, tools: context.tools.definitions,
                                            messages: unmeasured }) }

  return {
    measured:  tokens.input + tokens.cache.read + tokens.cache.write
               + tokens.output + tokens.reasoning,
    estimated: Σ estimateMessage(m) for m in unmeasured
  }

total(estimate) = estimate.measured + estimate.estimated
estimateContext(context) = total(estimatePrompt(context))
```

Key points:

- **The measured part includes the anchor response's `output` and `reasoning`**: they appear as historical reasoning/text in the next request (subject to replay rules), so they count toward prompt size.
- **Everything after the anchor is re-estimated**: including subsequent user messages, synthetic messages, and tool results executed locally at the anchor (they are `role:"tool"` and not the same message as the anchor assistant); if another assistant appears later, it is part of unmeasured, and its output text/tool calls are estimated chunk by chunk.
- **Degradation consistency**: before estimating, `unsupportedParts` and `boundMedia` are run first; media unsupported by the model becomes short text, and old media trimmed by the budget becomes fixed explanatory text. The comment admits an approximation here: `boundMedia` only sees images "after the anchor" during estimation, so image-heavy sessions may be overestimated.

### 2.1 Per-part estimate `estimatePart`

| Content part | Estimate |
| --- | --- |
| `compaction` | `Token.estimate(text ?? "")` (an encrypted native checkpoint has no locally measurable size; approximated as empty text) |
| `effort` | 0 |
| `text` / `reasoning` | `Token.estimate(text)` |
| `media` | `estimateMedia(mediaType, mediaBytes(media))` |
| `tool-call` | `Token.estimate(name + JSON.stringify(input))` |
| `tool-result` (`content` type) | Each child item: text `Token.estimate(text)`; media/file `estimateMedia(mime, uri.length)` |
| `tool-result` (`json` / `text` / `error`) | Strings use `Token.estimate(str)`, otherwise `Token.estimate(JSON.stringify(value))` |

```ts
const IMAGE_TOKEN_ESTIMATE   = 1_500
const PDF_TOKEN_ESTIMATE     = 2_000
const VIDEO_BASE64_PER_TOKEN = 500     // Gemini video is ~300 tokens/s, 1 Mbit/s ≈ 167 KB base64/s
const AUDIO_BASE64_PER_TOKEN = 650     // 128 kbit/s audio is ~21 KB base64/s

estimateMedia(mime, base64Length):
  image/*             → 1_500
  application/pdf     → 2_000
  video/*             → max(1_500, ceil(base64Length / 500))   // at least one frame
  audio/*             → ceil(base64Length / 650)
  other               → 0
```

`mediaBytes(media)` only counts inline payloads: base64 uses the string length, bytes use `ceil(len/3)*4`, and remote/reference types return 0.

### 2.2 Whole-request estimate `estimateRequest`

```ts
estimateRequest({ system, tools, messages }):
  Σ Token.estimate(part.text) for system
  + Σ estimateTool(t) for tools
  + Σ estimateMessage(m) for messages

estimateTool(tool):
  regular tool: Token.estimate(tool.name + tool.description + JSON.stringify(tool.inputSchema))
  tool group:   Token.estimate(tool.name + (tool.description ?? "")) + Σ estimateTool(child)
```

`estimateMessage` sums `estimatePart` over each `ContentPart`.
:::

## 3. Window model

:::card Input window
- When both `input` and `context` exist, take the smaller; otherwise take whichever exists; return 0 if neither.
- An unknown window becomes "no window limit" (`+∞`) in `calculateCeiling`, never auto-compacting.
- With an unknown window only provider rejection triggers overflow compaction; the compaction request budget uses `UNKNOWN_WINDOW = 200_000`.
:::

:::card Auto-compaction threshold
- Reserve 15% of the window by default, and at least 16k when the window is ≥ 2×16k.
- Examples: a 128k window reserves 19.2k and triggers at 108.8k; 200k reserves 30k and triggers at 170k.
- `compaction.buffer` overrides the default reserve (a percentage string like `"20%"` or a token count).
- Legacy `compaction.reserved` maps to `buffer`, and `preserve_recent_tokens` maps to `keep.tokens`.
:::

:::card Summary room
- `summaryRoom` = `max(0, inputWindow - min(16k, output))`.
- When 32k ≤ window < ~106.7k the reserve is always 16k, so `ceiling == summaryRoom`.
- Then auto-compaction always takes the "send only the history before the retained suffix" path: send unchanged if it fits, otherwise degrade to a text transcript.
:::

:::card Why keep a reserve margin
- A buffer lies between the trigger threshold and the summary available room, so crossing the threshold often still fits the whole conversation unchanged into the summary request.
- This reuses the prompt cache; the source comment notes single steps grew up to ~22k tokens at p99 in real sessions.
:::

:::detail Window computation, threshold derivation and summary room
### 3.1 Input window `inputWindow(limit)`

```ts
inputWindow(limit):
  return (limit.input && limit.context) ? min(limit.input, limit.context)
       : limit.input || limit.context || 0
```

The model catalog may only provide `context`, or both `input` and `context` (and some catalogs or user overrides report `input` larger than `context`). The context window must hold both input and output, so the effective input window takes the smaller of the two; when unknown it returns 0, which `calculateCeiling` interprets as "no window limit" (`+∞`, never auto-compacts, and only provider rejection can trigger overflow compaction; the compaction request budget is scaled using `UNKNOWN_WINDOW = 200_000`).

### 3.2 Auto-compaction threshold `calculateCeiling`

```ts
const RESERVE_SHARE = 0.15       // reserve 15% of the window by default
const RESERVE_MIN   = 16_000     // reserve at least 16k; fall back to 15% when the window is too small

calculateCeiling(limit, buffer?):
  window = inputWindow(limit)
  if window <= 0: return +∞

  // buffer config: a percentage string "20%" / "12.5%", or a token count directly
  tokens = typeof buffer == "string" ? round(window * parseFloat(buffer) / 100) : buffer
  // a buffer exceeding the window (e.g. set for a larger model) is invalid; fall back to default
  if tokens != undefined && tokens < window: return window - tokens

  reserve = max(floor(window * RESERVE_SHARE),
                window >= 2 * RESERVE_MIN ? RESERVE_MIN : 0)
  return window - reserve
```

Intuitive effect of the defaults:

| Window | Reserve | Auto-compaction trigger point (ceiling) |
| --- | --- | --- |
| 24k | 15% = 3.6k (no 16k when `window < 2×RESERVE_MIN`) | 20.4k |
| 32k | max(4.8k, 16k) = 16k (`window >= 2×RESERVE_MIN`, takes 16k) | 16k |
| 128k | max(19.2k, 16k) = 19.2k | 108.8k |
| 200k | max(30k, 16k) = 30k | 170k |
| 1M (Claude 432k after caps) | see below | 367.2k |

> The source comment explains why 15% and at least 16k: "Above RESERVE_MIN, the margin between it and `summaryRoom` absorbs a large step past the trigger, so the whole conversation still goes out unchanged and reuses the cache. Single steps grew by up to ~22k tokens at p99 in real sessions."
>
> In other words: a buffer is left between the trigger threshold and the "summary available room", so when crossing the threshold the whole conversation often still fits unchanged into the summary request, reusing the prompt cache.

Config `compaction.buffer` overrides the default reserve (for example `"20%"` means compact at an 80% ceiling); legacy config keys `compaction.reserved` map to `buffer` in `config/normalize.ts`, and `preserve_recent_tokens` maps to `keep.tokens`.

### 3.3 Summary room `summaryRoom`

```ts
// the minimum space reserved for summary generation itself is RESERVE_MIN (or the model output limit, whichever is smaller)
summaryRoom(limit, output = RESERVE_MIN) = max(0, inputWindow(limit) - min(RESERVE_MIN, output))
```

When `32k ≤ window < ~106.7k`, 15% of the window is less than 16k, so the reserve is always 16k and thus `ceiling == summaryRoom`; at this point auto-compaction always takes the path of "sending only the history before the retained suffix" (`deliver`'s `fit` uses `summaryRoom`): when it fits, `shrink.history` is sent unchanged; when it does not fit, it degrades to a text transcript (`window < 32k` computes the reserve as 15%, so `ceiling` is greater than `summaryRoom`).
:::

## 4. When to decide "it's time to compact" `due`

:::card Skip immediately after compaction
- Return false when the last message is a completed compaction (`compaction` with `completed`).
- This lets the runner first rebuild the request from the new history instead of compacting again right away.
:::

:::card Wait for a native-window measurement
- An encrypted native window cannot be sized locally; wait until it produces a response with `tokens`.
- If the latest measured anchor predates the most recent native checkpoint, the new window has not been measured yet, so do not trigger.
:::

:::card Threshold comparison
- `due` ultimately checks `total(estimate ?? estimatePrompt(context)) >= ceiling`.
:::

:::card Stricter measurement
- `measuredPrompt` requires the anchor's `model.id` and `model.variant` to match the current ones, and `agent` to match as well.
- If model, reasoning variant or agent changes, the old measured value is no longer the size of an unchanged request.
- It is used in the compaction request `deliver` to decide "does it fit when sent unchanged".
:::

:::detail `due` and `measuredPrompt` implementation
```ts
due(context, ceiling, estimate?):
  messages = context.messages
  last = messages.at(-1)
  // a compaction has just completed: let the runner first rebuild the request from the new history; do not compact again immediately
  if last?.type == "compaction" && last.status == "completed": return false

  // an encrypted native window cannot be sized locally; must wait for it to produce a response with tokens before deciding;
  // if the latest measured anchor predates the most recent native checkpoint (meaning the new window has not been measured), do not trigger
  measured = index of the last hasMeasuredPrompt
  if measured < index of the last isNativeCompaction: return false

  return total(estimate ?? estimatePrompt(context)) >= ceiling
```

The companion `measuredPrompt(context)` is stricter: it requires the anchor's `model.id` and `model.variant` to match the current ones, and `agent` to match as well — if any of model/reasoning variant/agent changes, the request shape changes, and the old measured value cannot be used as the size of an unchanged request (used in the compaction request `deliver` to decide "does it fit when sent unchanged").
:::

## 5. Context usage analysis (for UI / API)

:::card Two read entry points
- `get` returns an aggregated view: window, cache, media, prompt, buckets and up to the latest 200 steps.
- `raw` returns a lightweight index of system segments, tools and message fragments in provider wire order.
- It is the **observability** implementation beyond runtime budgeting, and the best window into "what the model actually sees".
:::

:::card Boundary selection and prompt source
- `loadAndPrepare` does not force reading only after the boundary; it tries every completed compaction as a candidate start point.
- It decodes and checks replayability, then takes the first feasible window, also applying instruction epoch and native window filtering.
- `prompt.system` prefers a real `select()` (`live`); when unavailable it restores and infers from the instruction baseline (`estimated`).
:::

:::card 15 usage buckets
- Buckets are `baseline`, `agents_global`, `agents_local`, `mcp`, `skills`, `cm_catalog`, `codemode`, `files`, `shell`, `chat`, `reasoning`, `compaction`, `media`, `agents`, `notices`.
- System segments map by instruction source key; tool definitions all go into `cm_catalog`.
- User, synthetic, system notice, assistant and compaction content are classified by their own rules.
:::

:::card Calibrating with measurements
- `attributeEpoch` walks only up to the last step event so buckets match `lastStep`.
- If the prompt delta between steps is within 0.3–3.0× the estimate and not the first step, the delta calibrates and is distributed proportionally.
- When delta < 0 and the reasoning bucket has amount, reasoning is scaled proportionally.
- When not the first step and the model has not switched, `cacheRead / prompt < 0.5` counts as a cache miss.
:::

:::card Distance to compaction
- `resolveWindowLimits` combines `compaction.buffer` to compute `limit`, `compactionTrigger` and `reserve`.
- The UI can draw "how far it is from auto-compaction" from these numbers.
:::

:::detail Aggregated view, read paths, bucket rules and calibration algorithm
`session/context-usage.ts` provides `get` (aggregated view) and `raw` (index in wire order). It is the **observability** implementation beyond runtime budgeting, and the best window into understanding "what the model actually sees".

### 5.1 Two read paths

```ts
SessionContextUsage.get({ sessionID, topItems = 12, includeText = false }):
  p = loadAndPrepare(sessionID, includeText)
  limits = resolveWindowLimits(p.model)
  attr   = attributeEpoch(p.items, p.prompt, topItems)

  return {
    sessionID, throughSeq,
    compacted: compactionCount > 0, compactionCount,
    estimatedTotal: Σ bucket.tokens,
    window: { measured: lastStep.prompt, ...limits, lastOutput, lastReasoning, model },
    cache:  { last: { input, cacheRead, cacheWrite },
              session: { input, cacheRead, cacheWrite }, misses },
    media:  { count, bytes, dims? },
    prompt: { source: "live" | "estimated", system: [...], tools: [...] },
    buckets: [{ id, tokens, count, items: [{ label, tokens, chars, ref, … }] }],   // descending by tokens
    steps:   up to the most recent 200 { seq, messageID, modelKey, prompt, input, output, reasoning,
                                         cacheRead, cacheWrite, delta, primary, label }
  }

SessionContextUsage.raw({ sessionID, includePrompt }):
  // lightweight; returns system segments, tools, and each message fragment's title/kind/chars/tokens/offset in provider wire order
  // includes text when includePrompt is set
```

`loadAndPrepare`'s logic corresponds closely to `SessionHistory`, but makes two differences to keep "raw quantities readable":

1. **It does not force reading only after the boundary**: it collects the sequence numbers of all completed compaction rows as candidate start points, decodes each start point and checks whether it can be replayed (matches the current model or is a local summary), and takes the first feasible window;
2. **It likewise applies instruction epoch and native window filtering**, and additionally computes `prompt.system`: preferentially through the mounted `SessionContext.Service` by doing a real `select()` to get the current tools/instructions list (`source: "live"`); when not in the current Location or the service is unavailable, it restores text from `instruction_state.initial_values` + blobs and infers heuristically (`source: "estimated"`). The base prompt also reflects rewrites by `OptimizePlugin.apply` for specific models (by id/name/family).

### 5.2 Bucket classification

`BucketID` is defined in `schema/session-context-usage.ts` (`context-usage-classify.ts` maps messages into these buckets), 15 in total:

`baseline`, `agents_global`, `agents_local`, `mcp`, `skills`, `cm_catalog`, `codemode`, `files`, `shell`, `chat`, `reasoning`, `compaction`, `media`, `agents`, `notices`.

Sources of classification:

- system segments map by instruction source key (`core/codemode → cm_catalog`, `core/mcp-guidance → mcp`, `core/instructions / core/cwd-instructions → agents_local / agents_global` depending on whether the path lies under the global config or home); tool definitions all go into `cm_catalog`, labeled `Tool definitions (N)`.
- user messages are bucketed by skill text, user text, attachment text, and media respectively (`skills` / `chat` / `files` / `media`); media carries `bytes` and optional width/height `dim`.
- synthetic messages by `metadata.source` (`subagent → agents`, `codemode`, `shell`) or `metadata.instruction.paths` (projected to `agents_local/global`), otherwise `notices`.
- system update notices route to the corresponding bucket by `metadata.instructionSources`.
- assistant content: text `chat`, reasoning `reasoning`, tool calls/results by `classifyToolCall` (an `execute` call involving only files or only shell goes to `files`/`shell` respectively; mixed goes to `codemode` and marks `isCm` and the in/out direction; `skill`/`subagent`/`task`/file tools/shell tools each have their own mapping).
- compaction messages go to `compaction` (a native window is estimated by its content parts, summary text at 4.0 chars/token, and the `<recent-context>` part weighted at 3.1 chars/token).

### 5.3 Calibrating estimates with provider measurements

`attributeEpoch` is not content with static estimation:

```text
Walk items (only up to the last step event, so buckets match lastStep):
  accumulate pending fragments of type=wire as pendingEvs, media stats, and pending classification counts
  on type=step (an assistant with tokens):
      delta = this prompt - previous prompt (across model switches or on the first step, delta = prompt)
      if delta < 0 and the reasoning bucket has amount: scale reasoning proportionally (meaning the provider dropped old thinking on the new user turn)
      estSum = total estimate of pendingEvs
      ratio  = delta / estSum; if 0.3 ≤ ratio ≤ 3.0 and not the first step → adopt delta for calibration
      distribute delta proportionally to pendingEvs (the last one absorbs the rounding remainder), commit to buckets
      record the step's primary bucket (the one with the most tokens among pending fragments), label, delta, etc.
      count cache miss: when not the first step and the model has not switched, cacheRead / prompt < 0.5 counts as one miss
  if there are no step events (not measured yet): commit the static estimates of pending fragments as-is
```

`resolveWindowLimits(modelRef)` then combines with the currently configured `compaction.buffer` to compute and return:

```ts
{ limit: inputWindow(info.limit),
  compactionTrigger: round(calculateCeiling(...)),
  reserve: limit - compactionTrigger }
```

The UI can use these numbers to draw "how far it is from auto-compaction".
:::

## 6. Source index for this chapter

:::detail Source locations
| Content | Location |
| --- | --- |
| `Token.estimate` | `packages/core/src/util/token.ts` |
| `estimatePrompt` / `estimatePart` / `estimateMedia` / `estimateRequest` | `session/compaction.ts` L1318–1475 |
| `calculateCeiling` / `summaryRoom` / `inputWindow` | `session/compaction.ts` L1354–1382 |
| `hasMeasuredPrompt` / `measuredPrompt` | `session/compaction.ts` L1384–1406 |
| `due` | `session/compaction.ts` L596–605 |
| Output limit `outputLimit` | `session/model-request.ts` L106–114 |
| Context usage `get` / `raw` | `session/context-usage.ts` L807–1033 |
| Usage calibration `attributeEpoch` | `session/context-usage.ts` L595–788 |
| Classification rules | `session/context-usage-classify.ts` |
| HTTP endpoints | `packages/server/src/handlers/session.ts` (`session.contextUsage`, `session.contextRaw`) |
:::
