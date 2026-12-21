---
level: deep
minutes: 10
summary: Triggers, summary template, retained suffix splitting, deliver shrinking, and five-level transcript degradation.
tags: [Compaction, Summary, Shrink, Retry]
questions:
  - What does the compaction summary look like and how is it validated?
  - What if the compaction request itself is too long and gets rejected?
  - Which recent messages are kept unchanged?
source: OpenCode v2.6.7 (adc7011828)
---
# Summarizing Compaction: Trigger, Summary, Shrinking, and Landing

:::card Summarizing compaction
- The default 2.x mechanism (when `compaction.type` is `"summary"` or unconfigured).
- Has the model compress old conversation into a fixed-structure Markdown checkpoint.
:::

:::card Retention and landing
- Keeps the recent `keep` tokens verbatim, referenced by `metadata.keepID` rather than copied and stored.
- Writes the result as a completed `compaction` message that becomes the boundary for subsequent history reads.
:::

:::detail Scope and overview
> Source: `packages/core/src/session/compaction.ts` (main body L286–1138), `session/compaction-background.ts`, `session/compaction-subagents.ts`, and `buildPrompt` / `SUMMARY_TEMPLATE` / `deliver` / `flattenAndDropOldest` in `session/compaction.ts`

Summarizing compaction is the default compaction mechanism in 2.x (when the model's `compaction.type` is `"summary"` or unconfigured). It does three things:

1. Have the model compress old conversation into a **fixed-structure Markdown checkpoint** (Objective / Requirements / Decisions / Work State / Next Move / Relevant Files / Important Context);
2. Keep **the recent `keep` tokens of verbatim text** beside the summary (`<recent-context>`), referenced via `metadata.keepID` rather than copied and stored;
3. Write the result into history as a completed `compaction` message; from then on history reads start only from this message until the next compaction.
:::

## 1. Settings and constants

:::card Default settings
- `auto: true`: auto-compaction switch; manual `/compact` is not subject to it.
- `keep: 15_000`: recent conversation tokens kept verbatim beside the summary.
- `background: true`: pre-write summaries near the threshold; unset `buffer` uses 15% / at least 16k.
:::

:::card Shrinking and window constants
- `SHRINK_STEPS`: `0.85 / 0.7 / 0.5 / 0.35`, shrinking the retry target after each rejection.
- Default reserve 15%, minimum `16_000`; unknown windows assume `200_000`.
- Summary output tries for `32_000`; transcripts degrade through five levels.
:::

:::card Estimates and background summary
- Transcript clips keep 1000 characters per side; images/PDFs estimate 1500/2000 tokens.
- Background summary starts `60_000` tokens out; assumed cache lifetime 5 min with a 30k margin.
- Held-summary tail share is at most 40%; precompute stops after 2 cumulative failures.
:::

:::detail Default settings and constants table
```ts
// State defaults (overridable via config.compaction, see config/plugin/observers.ts)
Settings = {
  auto: true,          // auto-compaction switch (manual /compact is not subject to it)
  buffer: undefined,   // window reserve: percentage string or token count; when unset, 15% / at least 16k (see previous chapter)
  keep: 15_000,        // number of recent conversation tokens kept verbatim beside the summary
  background: true,    // pre-write the summary in the background when approaching the threshold
}
```

| Constant | Value | Meaning |
| --- | --- | --- |
| `SHRINK_STEPS` | `[0.85, 0.7, 0.5, 0.35]` | After the provider reports "too long/too large", the next retry target is reduced to this ratio of the first rejected request size |
| `RESERVE_SHARE` | `0.15` | Default reserve share of the window |
| `RESERVE_MIN` | `16_000` | Minimum reserve tokens; also the space kept at minimum for summary output |
| `UNKNOWN_WINDOW` | `200_000` | Assumed size of the compaction request when the model window is unknown |
| `SUMMARY_OUTPUT_FLOOR` | `32_000` | Upper limit the summary output tries to keep even when estimated room is tight (floor semantics: try to give 32k) |
| `TRANSCRIPT_LEVELS` | `[0, 1, 2, 3, 4]` | The five levels of transcript degradation: full → clip outputs → remove outputs and clip inputs → user text only → omit |
| `TRANSCRIPT_CLIP` | `2_000` | Clipped content keeps the first and last 1000 characters each, with the omitted character count marked in the middle |
| `IMAGE_TOKEN_ESTIMATE` | `1_500` | Image estimate |
| `PDF_TOKEN_ESTIMATE` | `2_000` | PDF estimate |
| `VIDEO_BASE64_PER_TOKEN` / `AUDIO_BASE64_PER_TOKEN` | `500` / `650` | Audio/video estimated by base64 length |
| `PRECOMPUTE_LEAD` | `60_000` | How many tokens from the ceiling the background summary starts |
| `CACHE_LIFETIME` | `5 min` | Assumed prompt cache lifetime when TTL is unconfigured |
| `CACHE_MARGIN` | `30_000` | Do not start a background summary when less than this remains before cache expiry |
| `PRECOMPUTED_TAIL_SHARE` | `0.4` | Maximum share of the retained tail when swapping in a held summary |
| `PRECOMPUTE_MAX_FAILURES` | `2` | After 2 cumulative failures, no new background summaries are started (the count carries over with the held summary entry until cleared by the next compaction) |
:::

## 2. Trigger and master control `compact(trigger)`

:::card Triggers and gating
- `Trigger` has three forms: `auto`, `overflow`, `manual`.
- With auto compact off, only manual can compact, not even `overflow`.
- `auto` confirms `due()` once more before it actually runs.
:::

:::card Master control flow
- Cancel the idle summary timer, then take and remove any held summary.
- Select the summary model and budget; `overflow` starts at 85% of the rejected size.
- Dispatch in order: held summary → native compaction → `summarize`.
:::

:::card Publishing and accounting
- Non-manual compaction publishes `Started` before waiting for anything.
- `publish` emits `Ended` / `Failed`, optionally with subagent and background lists.
- Every model call records usage; failed compactions are billed too.
:::

:::card Event projection to messages
- `started` projects to a running compaction message.
- `ended` updates or appends a completed message and advances the instruction epoch.
- `failed` only marks failure; history reads do not treat it as a boundary.
:::

:::detail Master control and event projection source
```ts
type Trigger =
  | { reason: "auto";     context: Loaded; estimate?: Estimate }
  | { reason: "overflow"; context: Loaded; estimate?: Estimate }   // provider just rejected for being too long
  | { reason: "manual";   context: Loaded; inputID: MessageID }    // /compact control item
```

```ts
compact(trigger):
  settings = state.get()
  context  = trigger.context
  FiberMap.remove(timers, context.session.id)       // cancel the pending idle summary timer for this session

  // 1. when auto-compaction is off, only manual can compact (not even overflow)
  if trigger.reason != "manual" && !settings.auto: return { status: "skipped" }

  // 2. for auto, confirm once more that it is "actually due" (the runner calls every step; it skips the vast majority of the time)
  if trigger.reason == "auto":
      ceiling = calculateCeiling(context.model.limit, settings.buffer)
      if !due(context, ceiling, trigger.estimate): return { status: "skipped" }

  // 3. take any background held summary that exists for this session (taking removes it)
  held = precomputed.get(context.session.id); precomputed.delete(context.session.id)
  native = context.model.compaction?.type == "native"

  // 4. choose the summary model: prefer the compaction agent's own model, otherwise keep the session model
  model = selectModel(context, settings.buffer, native)
          // → { context: Loaded after using that model, cap: target size }
          // cap = calculateCeiling(model.limit, buffer), or scaled by UNKNOWN_WINDOW for unknown windows
          // native compaction does not go through the compaction agent model

  // 5. overflow's first target: 85% of the first rejected estimate, and no more than cap
  budget = trigger.reason == "overflow"
         ? min(model.cap, floor(total(trigger.estimate ?? estimatePrompt(context)) * SHRINK_STEPS[0]))
         : model.cap

  selected = model.context === context ? trigger : { ...trigger, context: model.context }

  // 6. publish Started for non-manual (auto compaction shows as running before waiting for anything;
  //    manual compaction's Started is already published by the runner when delivering the /compact item)
  if trigger.reason != "manual":
      bus.publish(SessionEvent.Compaction.Started, { sessionID, reason: "auto" })

  // 7. execute: swap in a held summary if possible, otherwise dispatch by native / summary
  result =
    held ? usePrecomputed(selected, held, budget, native)
         : native ? compactNatively(selected, budget, settings.keep)
                  : summarize(selected, budget, settings.keep)

  // 8. publish Ended / Failed
  match result:
    success(r) → publish(result.native === undefined ? selected : trigger, r)
    failure(f) → publish(selected, f)
```

`publish(trigger, outcome)` is responsible for landing the result as a durable event:

```ts
publish(trigger, outcome):
  reason = trigger.reason == "manual" ? "manual" : "auto"
  usage  = spent.get(sessionID)                   // cumulative cost of this compaction (may include multiple attempts and background calls)

  if outcome is failure:
      bus.publish(Compaction.Failed, { sessionID, reason, inputID?,
                                       error, ...usage })
      return { status: "failed", error }

  // when the compaction_jobs flag is enabled, collect subagent and background job lists at "landing time"
  lists = flags.enabled("compaction_jobs")
        ? { subagents: collectSubagents(store, jobs, sessionID),    // running first + up to 10 most recent idle, max 20
            background: collectBackground(jobs, sessionID) }        // this session's own background jobs, max 20
        : {}
  metadata = merge lists and outcome.metadata (including keepID)

  bus.publish(Compaction.Ended, {
      sessionID, reason, model: context.model.ref, credentialID,
      native: outcome.native, text: outcome.text, ...usage
  }, { metadata })
  return { status: "completed" }
```

`Spent` accounting: whenever a model call ends (whether success, failure, or interruption), `spend()` records usage and publishes `session.usage.recorded` (source: `"compaction"`), so failed compactions are also billed and displayed; `ensuring` cleans up the session's cumulative table when compaction ends. Background summaries collect into an independent `usage` array, merged into `spent` only when swapped in.

### 2.1 Event projection to messages

`session.compaction.started` → `SessionMessage.CompactionRunning` (`status: "running"`, id is `inputID ?? event id`).

`session.compaction.ended` → update the running compaction message if one exists, otherwise append a `CompactionCompleted`:

```ts
{ type: "compaction", status: "completed", id, reason,
  model, credentialID, native, summary: event.text,
  cost, tokens, metadata: { ...running.metadata, ...event.metadata },
  time }
```

Then `projector.ts` calls `InstructionState.advanceEpoch(db, sessionID, event.durable.seq)` for the same event (see the instructions chapter). From the next history read onward, this completed row is the new boundary.

`session.compaction.failed` → updates the running row to `status: "failed"` (or appends a failed row); history reads do not treat it as a boundary.
:::

## 3. Prompt for the summary request

:::card Summary template
- Fixed structure: Objective, Requirements, Decisions, Work State, Next Move, Relevant Files, Important Context.
- Work State splits into Completed / Active / Blocked; Relevant Files lists at most 15 items.
:::

:::card Summary rules
- Use single-line hyphen bullets per section; no prose paragraphs or nested lists.
- Keep exact file paths, symbols, commands, error strings, URLs and identifiers.
- Carry over only unresolved user requests in the original wording; never mention summarization.
:::

:::card First-time vs update prompt
- First time: summarize the conversation into a structured handoff summary.
- Update: consolidate into one summary where newer history takes precedence over the old checkpoint.
- Do not replay old wrapper tags; omit instructions and setup the model already receives.
:::

:::card Validation and NUDGE
- The reply must contain at least one template heading line.
- If it misses the template, append a `NUDGE` and retry once.
- If still invalid, fail with template-mismatch or empty-summary errors.
:::

:::detail Prompt template, rules and validation
### 3.1 Summary template `SUMMARY_TEMPLATE`

```markdown
## Objective
- [one or two brief sentences describing what the user is trying to accomplish]

## Requirements
- [constraints, preferences, requirements, and scope boundaries stated by the user, or "(none)"]

## Decisions
- [decisions already made and why, or "(none)"]

## Work State
Break the objective into smaller goals and report which are completed, which are being worked on, and which are blocked.
### Completed
### Active
### Blocked

## Next Move
1. [ordered list of next actions, or "(none)"]

## Relevant Files
... Include at most 15, most important first ...
- `[file or directory path]`: [brief reason it matters]

## Important Context
- [facts the next agent cannot continue without and cannot easily find on its own; or "(none)"]
```

### 3.2 Rules `SUMMARY_RULES`

- Keep each section concise, using single-line hyphen bullets; no prose paragraphs or nested lists;
- Prefer short references over detail; information the next agent can recover from code or the listed files may be omitted;
- Keep exact file paths, symbols, commands, error strings, URLs, identifiers;
- Carry over only user questions/requests that are **still unanswered or still need action**; do not repeat ones already resolved by newer history; keep the original wording;
- Preserve important process state (uncommitted / committed / pushed / in review / merged);
- Do not mention the summarization process or the fact that "the context was compacted".

### 3.3 First time vs update `buildPrompt(update, legacy, jobs)`

- **First time** (no preceding completed compaction in history):

```text
You MUST summarize the conversation above into a structured summary that will be given to another agent to resume the work.
(shared)
```

- **Update** (a summary already exists and is being rolled forward):

```text
Update the existing checkpoint in the conversation above into one consolidated summary.
[legacy: if the old summary contains a "## Additional Context" heading, append an instruction requiring a rewrite in the new format instead of carrying old details forward]
Newer history always takes precedence over the existing checkpoint. Preserve previous information unless newer history clearly contradicts, supersedes, resolves, or makes it stale. If something is no longer relevant to continuing the work, you may remove it.
Incorporate newer requirements, decisions, progress, and context. Reconcile Work State and Next Move: move completed work out of Active, remove resolved blockers and answered questions, and preserve unresolved or pending work.
Return only the updated Markdown sections. Do not reproduce the `<conversation-checkpoint>`, `<summary>`, `<recent-context>`, ... wrapper tags from the previous checkpoint.
(shared)
```

- **shared** contains one key constraint:

```text
Summarize only what the user and the assistant said and did. Leave out instructions and setup the assistant was given rather than told by the user: repository conventions, instruction files such as AGENTS.md, and environment details like the session ID. The next agent receives current versions of all of these separately.
```

Plus the template, rules, "Do not continue the task or call tools.", and "Return only the structured summary in the requested format. Do not include a preamble, explanation, or other commentary."

(When `jobs` is true, mention the `<subagents>` / `<background-work>` wrapper tags and the phrase "this session's ID", because in that case the checkpoint lists the session ID and so on.)

### 3.4 Validation and NUDGE

`headings = lines in SUMMARY_TEMPLATE starting with "##"`; `filled(text)` checks whether the reply contains any of those heading lines. If the first reply does not fill the template, follow up with one more:

```text
The previous response did not fill in the required summary template. Do not call tools. Return the summary as text using the exact section headings from the template.
```

If still unsatisfied, fail: `compaction.failed`, with message `"Compaction summary did not match the required template"` (reply text exists but the format is wrong) or `"Compaction produced no summary"` (empty reply).
:::

## 4. `summarize`: split the retained suffix, prepare the request, deliver

:::card `summarize` overview
- Split the retained suffix to get `keepID`, then build the first or update prompt.
- Non-idle background summaries keep no recent tail; idle ones may keep it.
- `prepare` builds the request, then `deliver` performs shrinking delivery.
:::

:::card Retained suffix split
- Skip textless messages and accumulate `Token.estimate + 1` from newest backwards.
- A single message over `keep` is summarized along with the rest.
- When all fits, keep only the latest task input; for one exchange, decide by the old summary.
:::

:::card Rolling compaction example
- The summary request sends the whole conversation plus the prompt at the end, reusing the cached prefix.
- New requests start with `<conversation-checkpoint>` as one user message.
- The kept tail beside the summary is superseded by the new summary on the next roll.
:::

:::card Summary stream and output fitting
- Aggregates `text-delta`; non-background runs publish `session.compaction.delta` to the UI.
- On `finish`, record usage first, then branch on finish reason.
- Before sending, `fitOutput` tightens `maxTokens` to preserve output room.
:::

:::detail summarize source and retained suffix splitting
```ts
summarize(trigger, budget, keep, background?):
  context  = trigger.context
  messages = background?.messages ?? context.messages     // background summary only covers messages before the anchor
  split    = splitConversation(messages, keep)
  if split == undefined: fail NOTHING_TO_COMPACT ("Nothing to compact yet")

  // a non-idle background summary does not keep recent (it only handles old history before the anchor);
  // an idle summary may only add one extra reply, so keepID is kept so the recent conversation is carried in when swapped in
  keepID = (background && !background.idle) ? undefined : split.keepID

  previous = messages[0] is completed compaction ? messages[0] : undefined
  prompt   = buildPrompt(previous != undefined,
                         previous?.summary.includes("## Additional Context") ?? false,
                         flags.enabled("compaction_jobs"))

  prepared = prepare(context, messages, budget)
      // = requests.compaction({ session, agent: context.agent.id, model: context.model,
      //      tools: context.tools, system, messages: transcript(context, messages),
      //      inputTokens: { measured: budget, estimated: 0 } })
      // → runs session.compaction hook; maxTokens = outputLimit(limit, budget)

  measured = trigger.reason == "overflow" ? undefined : measuredPrompt({ ...context, messages })

  send = (request, size?) =>
      prompted = { ...request, messages: [...request.messages, Message.user(prompt)] }
      prompted = fitOutput(prompted, context.model.limit,
                           size && { ...size, estimated: size.estimated + Token.estimate(prompt) })
      reply = stream(context, prompted, prepared, background)
      if filled(reply.text): return reply
      nudged = fitOutput after appending Message.user(NUDGE)
      retry  = stream(context, nudged, prepared, background)
      if filled(retry.text): return retry
      fail { type: "compaction.failed", message: ... }

  overhead = Token.estimate(prompt) + Token.estimate(NUDGE)
  fit = trigger.reason == "overflow"
      ? budget
      : max(budget, summaryRoom(context.model.limit, prepared.request.maxTokens))
  result = deliver(trigger, prepared, budget - overhead, send, {
      fit: fit - overhead,
      history: withoutTail(prepared.request, keepID),   // the request after removing the retained tail (old history)
      measured,
      text: trigger.reason == "overflow",               // never resend unchanged on overflow
  }, background)

  if !keepID: return result
  return { ...result, metadata: { keepID, ...result.metadata } }   // the hook may supply its own metadata
```

### 4.1 Retained suffix split `splitConversation`

```ts
splitConversation(messages, keep):
  // serializable messages (types with empty recent-text are ignored: compaction, system, idle, etc.)
  entries = messages.flatMap(m => { const text = messageToText(m); return text ? [{ message:m, text }] : [] })
  if entries is empty: return undefined
  return { keepID: entries[recentStart(entries, keep, previousCompaction(messages))]?.message.id }

recentStart(entries, keep, previous):
  // accumulate from newest backwards; each message size = Token.estimate(text) + 1 (separator and rounding margin)
  // a single message that by itself exceeds keep is summarized along with the rest
  start = oldestToDrop(entries, e => Token.estimate(e.text) + 1, keep)
  if start > 0: return start

  // everything fits in keep: keep only the most recent "single input" (user or automation synthetic),
  // instead of copying the entire conversation next to the summary
  latestInput = entries.findLastIndex(e => isTaskInput(e.message))
  if latestInput > 0: return latestInput

  // only one exchange:
  //   if a summary already exists and carries recent-context → keep everything, summarize only content before the old summary
  //   otherwise summarize everything, keep nothing
  return (previous && SessionRecentText.kept(previous)) ? 0 : entries.length
```

Here `isTaskInput(message)` = `type === "user"` or `synthetic && metadata.source === "automation"`.

### 4.2 Example: shape of rolling compaction

The comment at the top of the source gives the full illustration:

```text
First:  [E1 … E8][E9 E10]                  →  [S1 + "E9 E10"]
Again:  [S1 + "E9 E10"][E11 … E18][E19]    →  [S2 + "E19"]      S2 covers the whole current conversation

E = one conversation exchange (a user message and all replies after it); S = summary;
[S + "…"] = a checkpoint: summary + the latest keep tokens of messages, referenced by the keepID of its first message, serialized as text when sent

The summary request sends the entire conversation (including the tail kept beside the summary), then appends the summary prompt at the end:
  [system][S1 + "E9 E10"][E11 … E18][E19][prompt]   + one more NUDGE if the reply misses the template
This preserves the prefix of a normal request, so the summary request can reuse the prompt cache

Subsequent new requests start with the checkpoint as one user message:
  <conversation-checkpoint>
    <summary>S2</summary>
    <recent-context>E19</recent-context>
  </conversation-checkpoint>
  [new messages…]
```

### 4.3 Summary generation stream `stream`

- Call `llm.stream(request, prepared.options)`, aggregating `text-delta` into `text`;
- When not background, publish each text delta as an ephemeral `session.compaction.delta` to the UI;
- On `finish`, first record `spend(sessionID, record(event.usage, cost), background?.usage)`, then branch by finish reason:
  - `unknown` → AIError `Provider(problem: "incomplete-stream")`;
  - `error` → `"Compaction generation failed"`;
  - `length` → `compaction.failed: "Compaction summary reached the output token limit"`;
  - `content-filter` → content filter error;
  - others (`stop`, etc.) → success.
- Provide `prepared.context ?? Context.empty()` (WebSocket connection pool and plugin tap).

### 4.4 Output limit fitting `fitOutput`

`prepare` computes `maxTokens` from the input estimate at `budget`; but `deliver` may send a request larger than `budget` (for example, sending the whole conversation unchanged after exceeding the threshold). To avoid squeezing out output room, it tightens again before sending:

```ts
fitOutput(request, limit, size?):
  if request.maxTokens == undefined: return request
  input = size ?? { measured: 0, estimated: estimateRequest(request) }
  maxTokens = min(request.maxTokens,
                  max(outputLimit(limit, input),                            // by the normal margin
                      min(SUMMARY_OUTPUT_FLOOR,                             // but at least try for
                          outputLimit(limit, { measured: total(input), estimated: 0 }))))  // margin when no estimation error is left
  return maxTokens == request.maxTokens ? request : { ...request, maxTokens }
```
:::

## 5. `deliver`: shrinking retry loop with feedback

:::card deliver shrinking strategy
- While not rejected, send unchanged as much as possible to reuse the prompt cache.
- After rejection, shrink the target per `SHRINK_STEPS` and re-trim the transcript from scratch.
- Size/media limits switch to text without consuming a rejection; other errors use the retry policy.
:::

:::card Five-level degraded transcript
- Full → clip outputs → remove outputs and clip inputs → user text only → omit.
- Degrade from the oldest exchange per level; the newest exchange is never fully omitted.
- The transcript carries no tool definitions and is wrapped as one user message after `lead`.
:::

:::card Hook-supplied summary
- The `session.compaction` hook can return `result` directly in its event.
- `deliver` short-circuits to `fromHook` before entering the loop.
- It records usage and returns the summary without calling the model.
:::

:::detail deliver shrinking loop and five-level degradation
This is the most complex part of compaction and the one that best embodies engineering conservatism: **as long as the provider has not rejected, send unchanged as much as possible to reuse cache; once rejected, progressively degrade the transcript to plain text and shrink the target.**

```ts
deliver(trigger, prepared, target, send, shrink = { fit: target, history: prepared.request }, background?):
  context = trigger.context
  // when the hook supplies the summary directly (session.compaction hook returns result), do not call the model
  if prepared.event.result: return fromHook(context, prepared.event.result, background)

  policy   = SessionRunnerRetry.policy(context.session.id)
  rejections = 0
  rejected   = undefined      // size of the first rejected request
  asText     = shrink.text ?? false
  fit        = shrink.fit

  loop:
    measured  = rejections == 0 ? shrink.measured : undefined

    // 1. try sending unchanged (when not degraded to text)
    unchanged = asText ? undefined
      : (measured ? total(measured) : estimateRequest(prepared.request)) <= fit
          ? prepared.request                                   // whole conversation estimated to fit
          : estimateRequest(shrink.history) <= target
              ? shrink.history                                // old history after removing the retained tail fits
              : undefined

    // 2. otherwise textualize history and shorten the oldest exchanges level by level
    request = unchanged
           ?? flattenAndDropOldest(shrink.history, context, target)
           ?? (rejections > 0 ? undefined
               : asText ? flattenAndDropOldest(shrink.history, context, +∞)  // textualized but doesn't fit → keep all, let the provider decide
                        : shrink.history)                                    // even textualizing fails → still send unchanged (cache first)
    if request == undefined:
        fail compaction.failed: "The compaction request cannot be reduced further without losing the latest exchange or checkpoint"

    size = (request === prepared.request) ? measured : undefined
    attempt = send(request, size)          // resultified, does not throw AIError
    if success: return attempt.value
    cause = attempt.failure
    if cause is not AIError: fail cause      // invalid template or other unusable replies; never retried

    error    = toSessionError(cause)
    tooLarge = cause.reason._tag == "PayloadTooLarge"

    // 3a. size/media limit: degrade the "unchanged conversation/old history" to text without consuming a rejection count
    if (tooLarge || reason == "MediaLimit")
       && (request === prepared.request || request === shrink.history):
        asText = true; continue

    // 3b. too long / too large: shrink the target one step per SHRINK_STEPS, re-trim the transcript from scratch
    if tooLarge || reason == "ContextOverflow":
        step = SHRINK_STEPS[rejections]
        if step == undefined: fail error                   // give up once rejected again after the four shrinks 85/70/50/35 are used up
        rejected ??= size ? total(size) : estimateRequest(request)
        if size || request === shrink.history: asText = true   // if character estimation still says it fits, send as text only from now on
        target = floor(rejected * step); fit = target; rejections++
        continue

    // 3c. other provider errors: follow the session retry policy (backoff, rewritable by plugins)
    decision = policy({ cause, error, agent, model, hook: prepared.retry, retry: cause.isRetryable })
    if !decision.retry: fail error
    sleep(decision.delay)
```

Key explanations:

- **"Fits" has two rulers**:
  - For the **unchanged request**, if there is a new `measured` anchor (a measured value produced by the current model/variant/agent), use it; otherwise use `estimateRequest`; the comparison target is the whole request including the retained tail (`fit`).
  - For the **old history after removing the tail** (`shrink.history`, `withoutTail(request, keepID)`), the comparison target is `target` (that is, budget minus prompt overhead).
- **Character estimation may say it fits while the provider rejects**: once rejected, and if it had previously been judged to fit because of `size` (measured) or `shrink.history`, set `asText = true`, and do not trust sending unchanged thereafter.
- **When `flattenAndDropOldest` returns `undefined`**: if it has already been rejected before (`rejections > 0`), fail directly; otherwise, if in the `asText` state, allow generating a "complete but plain-text" transcript under target `+∞` and trying once more; otherwise send `shrink.history` unchanged (under the summary path this is the old history after removing the retained tail; under the native path it is `prepared.request`).
- `target` is the budget after subtracting the estimated overhead of the summary prompt and NUDGE (`budget - overhead`).

### 5.1 `flattenAndDropOldest`: five-level degraded transcript

```ts
flattenAndDropOldest(request, context, target):
  previous = is the first history entry a completed compaction ? it : undefined
  // find in the request messages the end position end of the previous compaction / previous native window
  summary = previous and not native ? previous : undefined
  // the summary is kept and used as lead; a native window as lead stays as-is from the provider
  lead    = summary
          ? toLLMMessages([{ ...summary, metadata: { ...summary.metadata, recent: "" } }], model)  // summary only, without recent
          : request.messages.slice(0, end)
  recent  = summary ? SessionRecentText.kept(summary) : ""

  // each "conversation exchange" = one user message and all messages after it until the next user message
  exchanges =
    [ ...(recent ? [TRANSCRIPT_LEVELS.map(level => level == OMITTED ? "" : recent)] : []) ]
    + group(request.messages.slice(end)).map(group =>
          TRANSCRIPT_LEVELS.map(level =>
              group.map(m => flattenMessage(m, level)).filter(Boolean).join("\n"))
          .filter(renders => renders[0]))
  if exchanges is empty: return undefined

  note(omitted) = omitted ? `[${omitted} older exchange(s) omitted]\n\n` : ""
  room = target
       - estimateRequest({ system: request.system, tools: [], messages: lead })   // the transcript no longer carries tool definitions
       - Token.estimate(note(exchanges.length))                                    // reserve for the longest notice
  if room < 0: return undefined

  levels = exchanges.map(() => 0)
  total  = Σ size(renders[0])                           // size(text) = text ? Token.estimate(text)+1 : 0
  newest = exchanges.length - 1
  for level in [1,2,3,4]:
      for index in 0..exchanges.length-1 (starting from oldest):
          if total <= room: break
          if index == newest && !exchanges[index][level]: continue   // the newest exchange is never fully omitted
          total += size(exchanges[index][level]) - size(exchanges[index][levels[index]])
          levels[index] = level                                  // first lower all old exchanges by one level, then consider the next level

  if total > room: return undefined

  omitted = number of exchanges whose renders are empty in levels
  text = non-empty renders joined in order with "\n\n"
  return { ...request, tools: [],
           messages: [...lead, Message.user(note(omitted) + text)] }
```

The specific behavior of `flattenMessage(message, level)` at each level:

| Level | Name | Rule |
| --- | --- | --- |
| 0 | Full | Keep everything: `[User]: text` / `[Assistant]: text` / `[Assistant tool call]: name(input)` / `[Tool result]: content` / `[Tool error]: content`; media become `[<mediaType> omitted]`; `system` is skipped |
| 1 | `OUTPUTS_CLIPPED` | Tool outputs clipped to the first and last 1000 characters each (`TRANSCRIPT_CLIP = 2000`), middle `[… N characters omitted …]`; user text and inputs stay intact; split by Unicode code points without breaking surrogate pairs |
| 2 | `OUTPUTS_REMOVED` | Tool outputs become `[Tool result omitted]` / `[Tool error omitted]`; tool call inputs clipped to the first and last 1000 characters each |
| 3 | `USER_ONLY` | Non-user roles omitted entirely; user text clipped to the first and last 1000 characters each |
| 4 | `OMITTED` | The whole exchange is omitted (if the newest exchange would render empty, skip omitting it, so it may return undefined meaning it does not fit) |

Additional details:

- The transcript **does not include tool definitions** (`tools: []`): the summary does not need tools, and once removed they no longer share the cached prefix, so there is no value in keeping them.
- The transcript excludes reasoning, media bytes, and instruction updates (`flattenMessage` only handles text / media / tool-call / tool-result).
- The `recent` part of the previous summary participates as **the oldest "exchange"** in shrinking, but is either kept whole (levels 0–3 render identically) or omitted (level 4).
- Lowering "all exchanges by one level, then the next level" in level order ensures **detail loss starts from the oldest history**, leaving dropping an entire exchange as the last resort.
- The returned request wraps the transcript as a **single `user` message**, preceded by `lead` (the old summary or native window).

### 5.2 Hook supplying the summary directly `fromHook`

The `session.compaction` hook can directly provide `result: { summary, native?, metadata?, tokens? }` in its returned event. In that case `deliver` short-circuits before entering the loop:

```ts
fromHook(context, supplied, background?):
  usage = supplied.tokens && { tokens: supplied.tokens,
                               cost: calculateCost(context.model.cost, supplied.tokens) }
  spend(context.session.id, usage, background?.usage)
  return { text: supplied.summary, native: supplied.native, metadata: supplied.metadata }
```
:::

## 6. Full flow pseudocode (compact version)

:::card Flow at a glance
- Before each Step: gate checks → swap in a held summary → native or summary compaction.
- Three failure classes: media limit switches to text, overflow shrinks by ratio, others retry.
- Publishing writes the completed message and advances the epoch; the next read starts there.
:::

:::detail Full flow pseudocode
```text
Before each Step: compact({reason:"auto"})
   ├─ settings.auto?  due()?            ──no──▶ skip
   ├─ held = precomputed.take(session)  ──yes──▶ usePrecomputed(...) ──▶ publish
   ├─ native? ──yes──▶ compactNatively(...) ──▶ publish
   └─ summarize(...)
        ├─ splitConversation → keepID (first message of the most recent keep tokens)
        ├─ buildPrompt(first time/update)
        ├─ prepare → requests.compaction (goes through compaction hook)
        └─ deliver
             ├─ hook gave result → fromHook
             ├─ compute unchanged / degraded transcript flattenAndDropOldest
             ├─ send → [unchanged conversation][user: summary prompt] → stream
             │        └─ reply lacks template headings → add NUDGE and try again
             ├─ failure classification:
             │    MediaLimit/PayloadTooLarge → switch to text and retry
             │    ContextOverflow/PayloadTooLarge → target × 0.85/0.7/0.5/0.35 and retry from scratch
             │    other → retry policy / fail
             └─ success → Result{ text, metadata.keepID? }
   ▼
publish → bus: session.compaction.ended { text, metadata{subagents?,background?,keepID?}, usage }
   ├─ projector: advance epoch (initial_values ← current_values)
   └─ message-updater: write/update completed compaction message (with native?)
   ▼
Next history read: boundary at that message → <conversation-checkpoint>…</conversation-checkpoint>
```
:::

## 7. Source index for this chapter

:::detail Source locations
| Content | Location |
| --- | --- |
| Settings / types / constants | `session/compaction.ts` L57–204 |
| `SUMMARY_TEMPLATE` / `SUMMARY_RULES` / `buildPrompt` / `NUDGE` | `session/compaction.ts` L205–284 |
| `state` defaults, `selectModel` | `session/compaction.ts` L304–336 |
| `compact` master control | `session/compaction.ts` L382–423 |
| `summarize` | `session/compaction.ts` L627–711 |
| `deliver` / `flattenAndDropOldest` | `session/compaction.ts` L767–954 |
| `stream` / `prepare` / `fromHook` / `spend` / `publish` | `session/compaction.ts` L956–1119 |
| `splitConversation` / `recentStart` / `oldestToDrop` / `flattenMessage` / `clip` | `session/compaction.ts` L1189–1298 |
| `estimatePrompt` / `calculateCeiling` / `fitOutput` | `session/compaction.ts` L1318–1430 |
| Event structures | `packages/schema/src/session-event.ts` L613–662 |
| Message projection | `session/message-updater.ts` `session.compaction.*` branches |
| Subagent/background lists | `session/compaction-subagents.ts`, `session/compaction-background.ts` |
:::
