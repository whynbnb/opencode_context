---
level: advanced
minutes: 6
summary: Tool output truncation, media degradation, inline budget, and learned caps.
tags: [tool output, media, truncation, budget]
questions:
  - What does the model see when tool output is too large?
  - What if there are too many images or the model does not support images?
  - Why don't screenshots blow up the history every time?
source: OpenCode v2.6.7 (adc7011828)
---
# Tool Output and Media: Truncation, Degradation, and Adaptive Budgets

:::card Three control layers
- The common cause of an overstuffed context is tool output and inline media.
- Three layers: tool-side pagination, unified output truncation, request-level media budget and learned caps.
:::

:::detail Scope and source
> Corresponding source: `packages/core/src/tool-output.ts`, `session/model-request.ts` (`unsupportedParts` / `boundMedia`), `session/media-limit.ts`, `session/prompt.ts`, `tool/read-filesystem.ts`, `session/runner/step.ts`, `schema/config/compaction.ts`, `schema/config/media.ts`, `schema/config/flag.ts`

The common cause of an overstuffed model context is not conversation text, but **tool output** and **inline media**. OpenCode controls their size at three layers: tool-side pagination → unified output truncation → request-level media budget with learning from per-provider feedback.
:::

## 1. Tool Output Truncation `ToolOutput`

:::card Unified truncation entry
- Every tool result passes through `ToolOutput.truncate` before entering history.
- By default truncation triggers over 2000 lines or 50 KiB.
:::

:::card Head/tail halves and full disk output
- Since v2.6.4 it keeps half from each end, with a marker stating line range and size.
- Full output is first written under tool-output in the global data directory, kept for 7 days.
:::

:::card Idempotency and non-text blocks
- Results already carrying a truncated marker pass through.
- Text blocks merge into one; non-text blocks like files stay in place.
:::

:::card Tool-side pagination
- `read` itself paginates at 2000 lines / 50 KiB and returns a next cursor.
- `grep` truncates over the limit with a narrow-search hint; these form the first gate.
:::

:::detail Truncation algorithm, key points, and tool-side pagination
Every tool execution result (including the error text of `Tool.Error`) passes through `ToolOutput.truncate` before entering the `publisher` and becoming history (see `runner/step.ts`):

```ts
const MAX_LINES = 2_000
const MAX_BYTES = 50 * 1024        // 50 KiB
const RETENTION = 7 days           // retention period of files written to disk
const DIRECTORY = "tool-output"    // located under the global data directory

truncate(result):
  if result.metadata?.truncated != undefined: return result   // idempotent: already processed
  text = join all text blocks with newlines (do not add an extra one if the previous block already ends with a newline)
  limits = state.get()               // can be overridden by config tool_output.max_lines / max_bytes
  if countLines(text) <= limits.maxLines && utf8Bytes(text) <= limits.maxBytes:
      return { ...result, metadata: { ...metadata, truncated: false } }

  file = <global.data>/tool-output/tool_<id>   // full output is written first (failure only logs, never blocks the tool)
  // since v2.6.4, keep half from each end:
  //   head: at most ceil(maxBytes/2) bytes and ceil(maxLines/2) lines
  //   tail: at most floor(maxBytes/2) bytes and floor(maxLines/2) lines
  { start, end, cut } = keepEnds(text, limits.maxBytes, limits.maxLines)
  // cutNote looks like "[lines 1001-2000 of 3000 cut (10 KB); full output saved to <file>]"
  // "part of lines …" when a cut falls inside a line; without a known total only "[10 KB cut; full output saved to …]"
  marker = cutNote(...)
  shown = start without trailing newline + "\n\n" + marker + "\n\n" + end without trailing newline
  // all text blocks merge into one at the first text block's slot; non-text blocks such as file stay in place
  return { ...result, content: text blocks merged into shown, non-text blocks kept in place,
           metadata: { ...metadata, truncated: true, outputPath?: file } }
```

Key points:

- **Head and tail halves** (since v2.6.4): `keepEnds` takes at most `ceil(maxBytes/2)` bytes and `ceil(maxLines/2)` lines from the start, and at most `floor(maxBytes/2)` bytes and `floor(maxLines/2)` lines from the end; the removed middle is described by `marker` with its line range, total line count and size (`formatSize`). The two ends never overlap; cut points fall back to whole lines (when that drops no more than half) or complete UTF-8 characters (`splitCharacter` does not split multi-byte sequences), and `\r\n` is not split in half either.
- **Line counting does not split**: `countLines` / `newlinesIn` scan `\n` bytes directly; the empty string is 0 lines, and a trailing newline does not count as an extra line.
- **Non-text blocks (such as file references) stay in place**; all text blocks merge into a single block placed at the first text block, instead of being trimmed block by block; `marker` appears once.
- **Full output written to disk**: located at `<global data>/tool-output/`, named `tool_<id>`; the sweeper runs once at startup, and afterwards, only while files remain, cleans up files older than 7 days every hour (`FileRetention.cleanup`); when the write fails, `outputPath` is omitted and the notice becomes `full output could not be saved: …`.
- **Idempotent marker**: if the tool itself already set `metadata.truncated` (for example `read` pagination, `grep` truncation), unified truncation lets it pass through.
- `execute` and `shell` no longer trim strings themselves (`94330ee312`); everything goes through `ToolOutput`. What the model sees is both ends plus the file path (`metadata.outputPath`), which it can read in pages with `read` or explore with a shell.

### 1.1 Tool-Side Pagination

The `read` tool itself paginates at **`MAX_READ_LINES = 2_000` lines / `MAX_READ_BYTES = 50 KiB`** (`tool/read-filesystem.ts`); when exceeded it returns a `next` cursor and appends `[Output truncated. Continue reading with offset: N]` to the end of the text; when a single line exceeds 50 KiB it only gives an explanation and shows an excerpt of the first 2,000 characters of that line (when read by a Code Mode script it instead errors directly, because scripts require exact file text). `grep` also truncates when the result exceeds `ToolOutput.MAX_BYTES` and appends a "narrow your search" hint. These are the first gate, and `ToolOutput.truncate` is the second. When reading a media file (image, audio, video, PDF), the result text is `<Image|Video|Audio|PDF> read successfully: <path> [<mime>]` (path and mime added in v2.6.4), and the file block carries `name: path`.
:::

## 2. Attachment Ingestion: Size Limits and Image Normalization

:::card Attachment size and formats
- Single attachment limit is 20 MiB; directories return a sorted entry list.
- Text files support start/end line ranges; directory mime is recorded as a directory type.
:::

:::card Image normalization and validation
- Decodable images are compressed or resized by the scaler; other formats pass through.
- Request assembly validates base64 and real format, replacing invalid content with an error notice.
:::

:::detail Attachment ingestion flow and image normalization
`SessionPrompt.materializeAttachment` (`session/prompt.ts`):

- Single attachment limit `MAX_ATTACHMENT_BYTES = 20 MiB` (data URLs, files, and directory listings are all subject to it).
- When reading a `file:` URI, if the target is a directory it returns a sorted entry list (directories first, in `name/` form), with mime recorded as `application/x-directory`.
- Text files may carry `start`/`end` query parameters to take only the specified line range (1-based, inclusive) before base64 encoding.
- **Image normalization**: mimes that can be decoded by the scaler (`image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/bmp`) are compressed/resized via `Image.Service.normalize` (controlled by `config/media`'s `auto_resize`, `max_width`, `max_height`, `max_base64_bytes`); HEIC / AVIF and the like are passed through directly. When the scaler is unavailable, the original content is kept.
- `media:` references (stored references read by the client when `media_blob` is enabled) are read back from the blob table as original bytes and re-ingested, without normalizing again.
- Image validation: during request assembly, `unsupportedMedia` checks whether the base64 is valid and whether the actually sniffed format is still an image; otherwise it is replaced with explicit `ERROR: Cannot read ...` text to tell the model and the user.
:::

## 3. Model Capability Degradation: `unsupportedParts`

:::card Immediate degradation of unsupported media
- Before sending, traverse media parts and file items and check model capabilities.
- Unsupported or invalid content becomes a text error notice, or the MIME is corrected.
:::

:::card Structural sharing and design intent
- Unchanged arrays and messages keep their original object references.
- Original media stays unchanged and is degraded per request, avoiding permanent history poison.
:::

:::detail unsupportedParts algorithm and design intent
Before the request is sent, `SessionModelRequest.prepare` calls `unsupportedParts(messages, capabilities, provider, api)`, using `replaceMedia` to traverse all `media` parts and file items in tool results:

```ts
unsupportedMedia(media, capabilities, provider, api):
  declared = essence(media.mime)          // strip case/parameter differences
  modality = image | audio | video | pdf  // determined by mime prefix, otherwise returns undefined (not handled)
  label    = media.name ? `"name"` : modality

  // inline image data validation
  if modality == "image" && inline:
      if data is empty or invalid base64 → "ERROR: Cannot read <label> (the image data is empty or not valid base64). Inform the user."
      detected = sniff the actual type
      if detected is not an image       → "ERROR: Cannot read <label> (unsupported image format: …). Inform the user."
      if detected exists                → mime = detected

  // capability check
  unsupported =
      capabilities.input does not include this modality
      || (audio && api not in {generate-content, interactions, responses})
      || (video && api not in {generate-content, interactions})
      || (provider == "xai" && image && mime not in {png, jpeg, webp})   // xAI rejects GIF etc.

  if unsupported:
      return `ERROR: Cannot read <label> (this model does not support <modality> input). Inform the user.`

  // PDF encryption check
  if modality == "pdf" && Pdf.needsPassword(bytes):
      return `ERROR: Cannot read "…" (the PDF is password protected). Inform the user and ask for a copy without a password.`

  if mime != declared: return { mime }      // fix the MIME type
```

When a string is returned, the media part is replaced with a plain `TextPart` error notice; when `{ mime }` is returned, the MIME is corrected (for inline `data:` URIs, rewrite the MIME in the `data:` prefix; for file items without a data URI, also rewrite `item.mime`). `replaceMedia` achieves **structural sharing** through `mapChanged`: arrays/messages with no changes keep their original object references.

> Design intent: do not let "some model does not support some media" become **permanent history poison** — the original media stored in the database stays unchanged, but every request to a different model immediately degrades it into text the model can understand, avoiding failure on every subsequent round.
:::

## 4. Media Budget `boundMedia` (Default Threshold + Hysteresis)

:::card Default thresholds and targets
- Images trigger at 25 MiB and trim down to 15 MiB.
- Audio/video trigger at 60 MiB / 4 items and trim to 30 MiB / 2 items.
:::

:::card Hysteresis and cache friendliness
- Trimming starts only over trigger and goes to target in one pass.
- A fixed cut point keeps the cache prefix fixed; remote media use no inline budget.
:::

:::detail boundMedia algorithm, hysteresis, and removal notices
After `unsupportedParts`, `model-request.ts` calls `boundMedia(messages, mediaLimits?.bounds(sessionID, model))`:

```ts
const IMAGE_BYTES_TRIGGER = 25 MiB     // start trimming when exceeded
const IMAGE_BYTES_TARGET  = 15 MiB     // trim down to no more than this
const AUDIO_VIDEO_TRIGGER = { bytes: 60 MiB, count: 4 }
const AUDIO_VIDEO_TARGET  = { bytes: 30 MiB, count: 2 }
```

Core algorithm `bound(messages, matches, trigger, target)` (scans in message order, oldest to newest):

```ts
sizes = inline base64 byte sizes of all matching media (string length is the size)
if sizes is empty: return messages

cut = 0; kept = 0
for index in 0..sizes.length-1:
    kept += sizes[index]
    if kept <= trigger.bytes && (index + 1 - cut) <= trigger.count ?? ∞:
        continue
    while kept > target.bytes || (index + 1 - cut) > target.count ?? ∞:
        kept -= sizes[cut++]

if cut == 0: return messages

// replace the first cut trimmed matching media with "removal notice" text
replaceMedia(messages, media => position < cut ? removedNote(media) : pass)
```

**The meaning of hysteresis**: trimming only starts when the retained amount exceeds `trigger`, and then trims down to `target` in one go, so as new media arrives the "cut point" moves only once every `trigger - target`, instead of shifting one slot on every request. The replacement strings are part of a stable prefix — **as long as the cut point does not move, the provider's prompt cache prefix does not move**. This is exactly the cache-friendly design applied to media.

Removal notices (`removedNote`):

- Image: `[This image was removed to reduce the request size and is no longer visible. Do not make claims about its contents from memory. If needed, retrieve it again with an available tool or ask the user to attach it again.]`
- PDF / audio-video / others: `[This PDF was removed ... Do not make claims about its contents from memory. If needed, read <name> again or ask the user to attach it again.]`

Note: media referenced remotely/by the platform (whose `source.type` is not `base64`/`bytes`) count as 0 bytes and do not occupy the inline budget; when `trigger.count` is unset, they are kept even if in the trimmed prefix (trimming them would not help solve the byte problem).
:::

## 5. Learned Media Limits `MediaLimit`

:::card Learning caps from rejections
- Parses count limits or payload byte limits from provider rejection text.
- Route-level caps are shared across sessions; session-level handles halving and temporary limits.
:::

:::card Recovery flow and lifecycle
- Errors are caught before durable output, caps are recorded, and TrimMedia retries.
- A Step retries at most 4 times; learned state is in memory and session values clear after compaction.
:::

:::detail Learned media limit algorithm and recovery flow
The fixed 25 MiB / 60 MiB budgets do not necessarily match a given provider/model's actual limits (such as "at most 5 images", "payload too large"). The `MediaLimit` service **learns online** stricter caps from provider rejection results:

```ts
routeKey(resolved) = `${providerID}/${modelID}/${baseURL}`

// Two scopes:
//   - route-level (shared across sessions): count limits explicitly given by the provider that are not "per turn/message"
//   - session-level: fallback halving, per-turn/per-message limits, payload byte limits

recordCountFailure(sessionID, resolved, message, sentCounts):
  parsed = parseMediaCountLimit(message)
      // determine the kinds from pdf/video/audio/image keywords in the error text (if none match, all 4 kinds)
      // use several regexes to extract numbers from "max 5 images", "at most 2 pdfs", "N > 3", etc.
  for kind in parsed.kinds (and sentCounts[kind] > 0):
      prev = min(routeCap, sessionCap)   // take whichever existing cap is stricter
      if prev < sent and (max == undefined or max >= prev):
          cap reuses prev (no halving)        // another session has already lowered the cap below this sent amount
      else if explicit limit max and max < sent and max < prev:  cap = max
      else if sent count <= 1:               cap = (max == 0 && prev > 0 ? 0 : undefined)
      else:                                  cap = max(1, floor(min(sent, prev) / 2))   // halve
      if cap is not stricter: unchanged
      if the error message contains "per turn|per message" or has no explicit max → record at session-level; otherwise at route-level
  return whether any cap was tightened (true → caller may retry)

// turn the count cap into a window: trigger = cap; target = cap <= 1 ? cap : max(1, floor(cap * 0.75))
// keep ~25% headroom so that subsequent rounds keep the prompt cache as stable as possible

recordPayloadFailure(sessionID, resolved, sentBytes):
  if sentBytes <= 0: return false
  prevTrigger = the session's existing totalBytes.trigger
  trigger = prevTrigger == undefined ? sentBytes - 1 : min(prevTrigger - 1, sentBytes - 1)
  if trigger < 0: return false
  session.totalBytes = { trigger, target: floor(trigger / 2) }
  return true

clearSession(sessionID)   // clears the session-level learned values for this session after compaction completes (TrimMedia only decrements the retry count, does not clear learned values)
```

When **no durable output has been produced yet**, `Step.attempt` catches a `MediaLimit` or `PayloadTooLarge` error:

1. Compute the current request's media statistics `measureMedia(request.messages)` (count of each type and total inline bytes);
2. `recoverMedia`: `MediaLimit` goes to `recordCountFailure`, `PayloadTooLarge` goes to `recordPayloadFailure`;
3. Returns `true` → `Outcome.TrimMedia` → `mediaRecoveries--` in `runStep` (initially `MAX_MEDIA_RECOVERIES = 4`) and reassembles the request to retry; the new budget will trim more old media in `boundMedia`.

This learned state is **in-process memory state** (a Map from `Layer.sync`), not persisted; route-level count caps are shared across multiple sessions, while session-level caps are only cleared after compaction completes (`mediaLimits.clearSession`: on successful manual/automatic compaction, on swapping in a held summary, and in the `Outcome.Compacted` branch); `TrimMedia` only decrements the retry count and does not clear learned caps.
:::

## 6. Cooperation with Compaction

:::card Cleanup and degradation after compaction
- Successful compaction clears session-level learned media limits.
- Compaction requests also run media validation and budgeting; if still over limit they degrade to a plain-text transcript.
- Retained-suffix serialization keeps text and media placeholders only, without media bytes.
:::

:::detail Interaction between media budgeting and compaction
Media budgeting and compaction interact at several points:

- After `compaction.compact` succeeds (manual or automatic), `runner/llm.ts` calls `mediaLimits.clearSession(sessionID)`, because after history is compacted the old "sent too much" limit may be overly strict.
- The `Outcome.Compacted` branch likewise clears learned limits.
- The summary compaction request itself also passes through `prepare` → `boundMedia` and `unsupportedParts` (using `context.model`), so old media will not overstuff the compaction request; when `deliver` encounters `PayloadTooLarge`/`MediaLimit`, it further degrades the whole conversation into a plain-text transcript and retries (see the "Summary Compaction" chapter).
- During compaction, `serializeToolContent` of the retained-suffix serialization `recent-text.ts` only keeps text and `[Attached mime: name]` placeholders, without media bytes; in `flattenMessage`, media is rendered as `[<mediaType> omitted]`.
:::

## 7. Constants Quick Reference

:::card Truncation and attachments
- Tool results and `read` pages both cap at 2000 lines / 50 KiB, with disk files kept 7 days.
- Single attachment limit is 20 MiB.
:::

:::card Media budgets and retries
- Images trigger at 25 MiB, target 15 MiB; audio/video trigger at 60 MiB / 4 items, target 30 MiB / 2 items.
- A Step retries media trimming at most 4 times; retained-suffix tool output caps at 1250 characters.
:::

:::detail Constants quick reference table
| Constant | Value | Purpose |
| --- | --- | --- |
| `ToolOutput.MAX_LINES` | 2 000 | Maximum lines per tool result |
| `ToolOutput.MAX_BYTES` | 50 KiB | Maximum UTF-8 bytes per tool result |
| `ToolOutput.RETENTION` | 7 days | Retention period of full-output files written to disk |
| `ReadTool MAX_READ_LINES` | 2 000 | Maximum lines per `read` page |
| `ReadTool MAX_READ_BYTES` | 50 KiB | Maximum bytes per `read` page |
| `MAX_ATTACHMENT_BYTES` | 20 MiB | Single attachment limit |
| `IMAGE_BYTES_TRIGGER / TARGET` | 25 MiB → 15 MiB | Inline image budget |
| `AUDIO_VIDEO_TRIGGER` | 60 MiB / 4 | Inline audio/video budget trigger |
| `AUDIO_VIDEO_TARGET` | 30 MiB / 2 | Inline audio/video budget target |
| `MAX_MEDIA_RECOVERIES` | 4 | Maximum media trimming retries within a single Step |
| `TOOL_OUTPUT_MAX_CHARS` (recent text) | 1 250 | Character limit per tool output in `recent-context` |
:::

## 8. Source Index for This Chapter

:::detail Source locations
| Content | Location |
| --- | --- |
| Unified tool output truncation and disk write | `packages/core/src/tool-output.ts` |
| Attachment ingestion and image normalization | `packages/core/src/session/prompt.ts` |
| `unsupportedParts` / `replaceMedia` | `packages/core/src/session/model-request.ts` L330 / L249 |
| `boundMedia` / `bound` / `measureMedia` | `packages/core/src/session/model-request.ts` L375 / L412 / L362 |
| Learned media limits | `packages/core/src/session/media-limit.ts` |
| Media statistics constants | `packages/core/src/session/compaction.ts` L178–184 (estimation side) |
| Media recovery wiring | `packages/core/src/session/runner/llm.ts` around L441, `runner/step.ts` around L267 |
| Tool-side pagination | `packages/core/src/tool/read-filesystem.ts`, `tool/plugin/read.ts`, `tool/plugin/grep.ts` |
| Config | `packages/schema/src/config/media.ts`, `config/tool_output` (see `config/plugin/observers.ts`) |
:::
