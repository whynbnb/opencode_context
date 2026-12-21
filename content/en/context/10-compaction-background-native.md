---
level: deep
minutes: 8
summary: Background precompute swap-in, idle compaction, and provider-native compaction.
tags: [background compaction, idle compaction, native compaction]
questions:
  - Why doesn't compaction have to wait for the summary to finish?
  - What happens when you come back after an hour of idleness?
  - Why does native compaction stop working when you switch models?
source: OpenCode v2.6.7 (adc7011828)
---
# Background Precompute, Idle Compaction, and Native Compaction

:::card Three compaction paths
- **Background precompute**: writes and "holds" the summary in the background near the threshold, swapping it in directly when due without blocking the main flow.
- **Idle compaction**: generates a summary before the cache expires, then swaps it in when the user returns to a cold session.
- **Native compaction**: hands the replacement window to the provider's own context management capability; only the original model and credential can replay it.
:::

:::detail Scope and source
> Corresponding source: `packages/core/src/session/compaction.ts` L94–108, L338–380, L425–594, L713–765, L1140–1170, L1300–1316; `session/history.ts`; `packages/ai/src/text.ts`, `packages/ai/src/route/client.ts`; `packages/schema/src/config/flag.ts`
:::

## 1. Background Summary Precompute (`precompute`)

:::card Core idea
- Writing the summary only after reaching the threshold takes 30–60 seconds, during which the session can only wait idle.
- 2.x writes and holds the summary in the background when **approaching** the threshold, swapping it in directly when it actually becomes due.
- Generation does not block the main flow, and the summary request hits the just-written prompt cache, so the incremental cost is mainly the summary output.
:::

:::card Trigger timing
- `runStep` calls `precompute` (with `estimate`) every round after the compaction check passes.
- It is called once more when the session is about to go idle, carrying the response's cache information.
- It starts when less than `PRECOMPUTE_LEAD`(60k) from `ceiling`; in small windows the lead is capped at half of this cycle's available space.
:::

:::card Summary scope and keepID
- The background summary takes only the prefix before the anchor (`slice(0, anchorIndex)`), hitting the cache.
- `keepID = anchor.id`; on swap-in the anchor and later messages become exactly the `<recent-context>` kept alongside the summary.
- Non-idle summaries get `metadata.keepID` filled by `usePrecomputed`; idle summaries keep `split.keepID` themselves.
- The held summary is not swapped in immediately, or rewriting the prefix would invalidate the cache for every later step.
:::

:::card Pre-start validation
- If a valid, fresh-enough summary already exists, only update the idle window without recomputing.
- After a model switch, wait until the new model has produced at least one response; the anchor's model must exactly match the current one.
- Do not start when less than `CACHE_MARGIN`(30s) remains until cache expiry, to avoid rewriting the prefix alongside the next request.
- Give up when the held summary already covers the same anchor or the failure count reached the limit.
:::

:::card Swap-in and discard
- `heldIndex` checks that the first message is unchanged and the anchor is found by `keepID`.
- Discard directly on native sessions, changed history, or a tail over 40% of the budget; fall back to `summarize` or `compactNatively`.
- If the background summary is unfinished, `Fiber.await` waits for the remainder.
- After failures reach `PRECOMPUTE_MAX_FAILURES = 2`, no new background summary starts for the same history until the next actual compaction.
:::

:::card Swap-in decision chain when due
- When auto-compaction is due, take the held summary and check native, `heldIndex`, tail length and the fiber result in order.
- On success it is published with `metadata.keepID = anchor.id`; any failure falls back to re-summarizing or native compaction.
:::

:::detail Trigger, background task, swap-in, and failure handling
The pain point of automatic compaction is this: summaries only start being written when the threshold is reached, and summary generation takes 30–60 seconds, during which the session can only wait idle. The 2.x solution is to write the summary in the background and "hold" it when **approaching** the threshold, then swap it in directly when it actually becomes due; the generation process does not block the main flow, and the summary request can hit the prompt cache just written.

### 1.1 Trigger

`runStep` calls this every round after the compaction check passes:

```ts
compaction.precompute(Effect.succeed(loaded), { estimate })
```

It is called once more when the session is about to become idle (Step `Completed` and `needsContinuation == false`), carrying the cache information from this response:

```ts
compaction.precompute(store.context(sessionID).map(m => ({ ...loaded, messages: m })),
                      { idle: outcome.cache })   // cache = { started, ttl? }
```

```ts
precompute(load, options?):
  settings = state.get()
  if !settings.background || !settings.auto: return
  context  = yield* load
  if context.model.compaction?.type == "native": return   // native compaction does not use summary precompute

  ceiling = calculateCeiling(context.model.limit, settings.buffer)
  estimate = options?.estimate ?? estimatePrompt(context)

  // Size at the start of this compaction cycle: prompt tokens of the first assistant with a measured count
  first = context.messages.find(m => hasMeasuredPrompt(m, context.model.ref))
  cycleStart = first?.type == "assistant" && first.tokens ? promptTokens(first.tokens) : 0

  window = options?.idle ? yield* idleWindow(context, options.idle) : undefined

  // Start threshold: less than PRECOMPUTE_LEAD(60k) from ceiling, but in small windows no more than "half of the space available this cycle",
  // ensuring the summary still covers more than the previous summary (otherwise it repeatedly rewrites the same prefix)
  lead = min(PRECOMPUTE_LEAD, (ceiling - cycleStart) / 2)
  if total(estimate) >= ceiling - lead:
      yield* startSummary(context, window)       // start in the background immediately
      return

  if !window: return
  // Eligible to write an idle summary later (before the cache expires): register a timer
  // On timer fire, reload messages from the store instead of keeping hundreds of thousands of tokens resident in memory
  yield* FiberMap.run(timers, context.session.id, prepareIdle({ ...context, messages: [] }, window))
```

> **"Held summary is not swapped in immediately"**: `precompute` only generates and holds the summary; it does not modify history. If it were swapped in right now, the prefix would be rewritten and the prompt cache of every subsequent step would be invalidated. Source comment: "The summary is held, not applied: swapping it in now would rewrite the prefix and throw away the cache for every step until compaction is actually due."

### 1.2 Background summary task `startSummary`

```ts
startSummary(context, window?, idle = false):
  settings = state.get()
  anchorIndex = context.messages.findLastIndex(m => hasMeasuredPrompt(m, context.model.ref))
  anchor      = context.messages[anchorIndex]
  if anchorIndex <= 0 || anchor?.type != "assistant" || !anchor.tokens: return

  existing = precomputed.get(sessionID)
  exit     = existing?.fiber.pollUnsafe()
  failed   = exit != undefined && Exit.isFailure(exit)
  failures = (existing?.failures ?? 0) + (failed ? 1 : 0)

  if existing:
      index = heldIndex(existing, context)
      // Existing valid and sufficiently fresh summary: only update the idle window, do not recompute
      if index >= 0 && !failed && tailTokens(context, index) <= existing.tailLimit:
          if window: existing.idle = window
          return
      // Already covers the same anchor, or failure count reached the limit: give up
      if index >= 0 && (existing.keepID == anchor.id || failures >= PRECOMPUTE_MAX_FAILURES): return
      // Otherwise (history changed / failed / fell behind) interrupt and replace
      logInfo("background compaction replaced", { reason: index < 0 ? "history changed" : failed ? "failed" : "fell behind" })
      Fiber.interrupt(existing.fiber); precomputed.delete(sessionID)

  // After a model switch the new model has no cache yet; wait until it has produced at least one response before precomputing
  if anchor.model's providerID/id/variant is not exactly the same as context.model.ref: return

  // Do not start when less than CACHE_MARGIN(30s) remains until the prompt cache of the latest response expires:
  // otherwise it would rewrite the entire prefix at the same time as the next request
  expires = window?.expires ?? anchor.time.created + cacheLifetime(context.model.cache?.ttl)
  if now > expires - CACHE_MARGIN: return

  model = yield* selectModel(context, settings.buffer, false)
  usage: Recorded[] = []
  fiber = summarize({ reason:"auto", context: model.context }, model.cap, settings.keep, {
      messages: context.messages.slice(0, anchorIndex),   // only summarize the prefix before anchor (just processed by the provider, can hit cache)
      idle,
      usage: (recorded) => usage.push(recorded),
  }).forkIn(scope)

  precomputed.set(sessionID, {
      idle: window,
      firstID: context.messages[0]?.id,     // used to verify the history is still the same one
      keepID: anchor.id,                    // summary covers before anchor; anchor and later messages are retained
      tailLimit: tailLimit(model.cap),      // floor(cap * PRECOMPUTED_TAIL_SHARE=0.4)
      failures,
      usage,
      fiber,
  })
```

Key designs:

- **`messages: context.messages.slice(0, anchorIndex)`**: The background summary excludes the latest response round (the anchor itself), because the provider has just written the cache for `[prefix + anchor request]`; a summary request containing only the prefix can directly hit the cache of that prefix, so **the incremental cost is mainly just the summary output**.
- **Summary coverage + `keepID` on swap-in**: `precomputed.keepID = anchor.id`. Because the summary only covers before the anchor, on swap-in the anchor and messages after it become exactly the `<recent-context>` next to the summary (kept as-is). For non-idle background summary (`idle = false`), `summarize` does not carry `keepID`; `usePrecomputed` fills in `metadata.keepID = held.keepID` (i.e. anchor.id) on the result; for idle summary (`idle = true`), `summarize` further cuts out a nearer retained suffix according to `keep` before the anchor and includes `metadata.keepID` in the result; when expanded and merged it overrides `held.keepID`, so the retained suffix starts earlier (also covering the anchor). In both cases, the most recent message pointed to by `metadata.keepID` ends up as `<recent-context>`.
- **`heldIndex` validation**:

```ts
heldIndex(held, context):
  if held.firstID != context.messages[0]?.id: return -1    // start changed (compaction or revert)
  return context.messages.findIndex(m => m.id == held.keepID)   // anchor not found → history changed

tailTokens(context, index) = Token.estimate(
    context.messages.slice(index).map(m => SessionRecentText.messageToText(m)).filter(Boolean).join("\n\n"))

tailLimit(budget) = floor(budget * 0.4)     // PRECOMPUTED_TAIL_SHARE
```

### 1.3 Swapping in the held summary `usePrecomputed`

```ts
usePrecomputed(trigger, held, budget, native):
  context = trigger.context
  index   = heldIndex(held, context)

  // Three cases give up directly: the session switched to native compaction / history changed / tail too long (over 40% of budget)
  if native || index < 0 || tailTokens(context, index) > tailLimit(budget):
      logInfo("background compaction discarded", { reason: ... })
      Fiber.interrupt(held.fiber)
      return undefined            // caller falls back to summarize / compactNatively

  pending     = held.fiber.pollUnsafe() == undefined
  waitStarted = now
  exit        = yield* Fiber.await(held.fiber).onInterrupt(() => Fiber.interrupt(held.fiber))
  // record span attributes: whether it waited, how long, whether it failed
  if Exit.isFailure(exit): return undefined

  // background calls each record cost on completion; the compaction message shows the total cost
  held.usage.forEach(u => addSpent(sessionID, u))
  return { ...exit.value, metadata: { keepID: held.keepID, ...exit.value.metadata } }
```

If the background summary has not finished yet, `Fiber.await` waits for it to complete (since it is already due, usually only the remaining part needs awaiting). When `held.fiber` is interrupted, it is interrupted as well via `onInterrupt`.

### 1.4 Failure count

- `failures` is initialized to the number of failures already present before this anchor (the count from the previous held); if the previous held fiber has already failed, +1.
- After reaching `PRECOMPUTE_MAX_FAILURES = 2`, no new background summary is started for the same piece of history until the next actual compaction clears `precomputed`. Users can continue to trigger automatic/manual compaction normally (`compact` goes through `summarize`).

### 1.5 Full decision chain for swap-in (when automatic compaction is due)

```text
compact({reason:"auto"})
  → due() passes
  → held = precomputed.take(session)
  → usePrecomputed(selected, held, budget, native)
        ├─ native session → discard held, use compactNatively
        ├─ heldIndex < 0 (first message changed / keepID not found) → discard, re-summarize as needed
        ├─ tailTokens > 40% budget → discard, summarize again (from scratch)
        ├─ await fiber fails → return undefined → summarize
        └─ success → Result{ text, metadata: { keepID: anchor.id, ... } } → publish
```
:::

## 2. Idle Compaction (`idle_compaction`)

:::card Eligibility
- Requires `auto` and `background` enabled; not a subagent session; not native compaction.
- The latest assistant anchor must carry measurable `tokens` and match the current model.
- Input must be at least 200k tokens; requires the opt-in flag `idle_compaction` (disabled in all environments by default).
- Does not trigger while background jobs are outstanding.
:::

:::card Idle window
- Cache TTL comes from the response TTL or model cache config; with no signal, assume 1 hour.
- TTL under 30 minutes does not schedule an idle summary.
- Triggers at 90% of the TTL, about 10% before cache expiry.
:::

:::card Timed trigger
- `prepareIdle` sleeps until `window.start`, then reloads the session and history from the store.
- Verifies the session is not archived, location/model are unchanged, and the anchor is still `window.id`.
- Calls `startSummary` with `idle=true`, retaining `split.keepID`.
:::

:::card Cold-start recovery
- When the user returns, `drain` calls `compaction.resume` before promoting new input.
- Swaps in only when an idle window exists, cache expiry has passed, and the summary is ready.
- Re-validates the anchor; on success publishes Started + Ended uninterruptibly and cleans up spent.
:::

:::card Design intent
- A summary generated during idle (cache already cold) does not immediately replace history.
- Only when the user returns and the cache has long expired is it quietly swapped in before the first input enters history.
- This neither breaks the cache nor prevents the new request from starting on compacted history; failure falls back to regular auto/manual compaction.
:::

:::detail Eligibility, window, timed trigger, and cold-start recovery
### 2.1 Eligibility `idleAnchor`

```ts
idleAnchor(context):
  settings = state.get()
  if !settings.auto || !settings.background || context.session.parentID: return   // subagent sessions do not
  if context.model.compaction?.type == "native": return
  anchor = context.messages.findLast(m => m.type == "assistant")
  if !anchor?.tokens || !hasMeasuredPrompt(anchor, context.model.ref): return
  if anchor.model's providerID/id/variant does not exactly match the current model.ref: return
  if promptTokens(anchor.tokens) < 200_000: return          // worth it only with at least 200k input
  if !(yield* flags.enabled("idle_compaction")): return     // opt-in flag, disabled in all environments by default
  if (yield* SessionBackground.outstanding(jobs, store, sessionID)).length > 0: return  // do not wrap up while background jobs are pending
  return anchor.id
```

### 2.2 Window `idleWindow`

```ts
idleWindow(context, request /* { started, ttl? } */):
  lifetime = request.ttl ?? context.model.cache?.ttl
  ttl      = cacheLifetime(lifetime ?? "1h")     // without a cache signal, count as 1 hour of inactivity
  if ttl < 30min: return                          // cache too short (e.g. default 5m) → do not schedule
  id = idleAnchor(context)
  if !id: return
  start   = lifetime ? request.started : now      // with a TTL signal, count from response start time; otherwise from idle time
  return { id,
           start:   start + ttl * 0.9,            // trigger at 10% before cache expiry
           expires: start + ttl }
```

### 2.3 Timed trigger `prepareIdle`

```ts
prepareIdle(context, window):
  sleep(max(0, window.start - now))
  session = store.get(context.session.id)
  if !session || session.time.archived: return
  if session.location or session.model differs from context: return
  messages = store.context(session.id)            // reload history (avoid keeping it resident in memory)
  current  = { ...context, session, messages }
  if idleAnchor(current) != window.id: return     // anchor changed (e.g. user sent a new message) → give up
  startSummary(current, window, true)             // idle=true
```

When `idle=true`, `summarize` retains `split.keepID` (because after idling the user may have sent only a small additional segment, and these messages must be included as recent on swap-in), and includes `keepID` in the result.

### 2.4 Cold-start recovery `resume`

The user comes back after a while and sends a message; before promoting the new input, `drain` calls `compaction.resume(sessionID, context.load(selected))`:

```ts
resume(sessionID, load):
  FiberMap.remove(timers, sessionID)
  held = precomputed.get(sessionID)
  // Must have an idle window and have passed expires (the cache has expired, so swapping in loses no warm cache)
  if !held?.idle || now < held.idle.expires: return false
  ready = held.fiber.pollUnsafe()
  if !ready || Exit.isFailure(ready): return false
  context = yield* load
  if (yield* idleAnchor(context)) != held.idle.id: return false    // anchor changed

  model = yield* selectModel(context, settings.buffer, false)
  trigger = { reason: "auto", context: model.context }
  precomputed.delete(sessionID)
  result = yield* usePrecomputed(trigger, held, model.cap, false)
  if !result: return false

  // publish Started + Ended uninterruptibly, and clean up spent
  uninterruptible(publish(Compaction.Started, { reason:"auto" }) *> publish(trigger, result))
    .ensuring(() => spent.delete(sessionID))
  return true
```

Design intent: a summary generated during idle time (when the cache is already cold) does **not** immediately replace history; only when the user returns and the cache has long expired is it quietly swapped in before the first input enters history, so it neither breaks the cache (already cold) nor lets the new request start running on compacted history. If swap-in fails, the caller calls `recordStep` and delivers the input as usual, handled by regular automatic/manual compaction.
:::

## 3. Native Compaction

:::card Native compaction config
- When the model config is `compaction: { type: "native" }` (`Provider.Compaction` union: `summary` | `native`), compaction is delegated to the provider's context management.
- Locally no summary text is generated; instead the provider-returned **replacement window** is saved.
- The replacement window consists of replacement messages plus an optional encrypted checkpoint item.
:::

:::card Execution flow
- Fails with `NOTHING_TO_COMPACT` when there is no serializable message.
- `prepare` passes `webSocket: "session"` and still goes through the compaction hook and output limit calculation.
- Reuses the same size-shrink and retry loop as summary via `deliver`.
:::

:::card Two protocol mechanisms
- `trigger`: appends a compaction trigger at the end of the conversation, gets back a checkpoint item, then supplements the latest user messages within the keep budget.
- `endpoint`: submits the current window to the provider's context management endpoint and gets back the replaced window.
- Later requests replay the `native.messages` replacement window as a whole; if neither is supported it fails with `provider.unsupported-operation`.
:::

:::card Replayability constraints
- Native checkpoints are bound to model/account and are not portable across models.
- Under non-`"latest"` boundaries, `latestCompaction` accepts only local summaries or native rows matching the model.
- `replayable` checks `sameCredential` and `NativeWindow` decoding; on failure it reads recursively from an earlier boundary.
- The `"local"` boundary ignores native windows; the old field `providerContext` is upgraded to `native` on read.
:::

:::card Path switching for native sessions
- `precompute` and `idleAnchor` bail out of the summary path for native models.
- `usePrecomputed` bails out based on the `native` boolean passed by the caller.
- `Compaction.Ended` carries `model` and `credentialID`; with a native window it writes them from `trigger`.
:::

:::detail `compactNatively`, protocol shapes, and native window constraints
When the model config is `compaction: { type: "native" }` (`Provider.Compaction` union: `summary` | `native`, see `packages/schema/src/provider.ts`), compaction is delegated to the provider's own context management capability; locally no summary text is generated, instead the **replacement window** returned by the provider is saved (replacement messages + optional encrypted checkpoint item).

### 3.1 `compactNatively`

```ts
compactNatively(trigger, budget, keep):
  context = trigger.context
  if context.messages contains no serializable message (SessionRecentText.messageToText all empty):
      fail NOTHING_TO_COMPACT

  prepared = prepare(context, context.messages, budget, "session")
      // pass webSocket: "session"; still goes through the compaction hook and output limit calculation

  toResult(window, usage):
      spend(sessionID, usage && record(usage, cost))
      return { text: "",
               native: { messages: JSON.parse(JSON.stringify(window)) } }   // no schema encoder: metadata may contain undefined

  send(request):
      // mechanism 1: trigger — append a compaction trigger to the end of the conversation, the provider returns a checkpoint item
      if ai.canCompact(request, { mechanism: "trigger" }):
          // read the original local transcript (boundary = "local", ignoring old native windows)
          history  = SessionHistory.load(db, sessionID, "local")
          retained = recentUserMessages(history, model, keep)
          response = llm.compact(request, { ...prepared.options, mechanism: "trigger" })
          return toResult([...retained, Message.assistant(response.checkpoint)], response.usage)

      // mechanism 2: endpoint — submit the current window to the provider's context management endpoint and get back the replaced window
      if ai.canCompact(request):
          response = llm.compact(request, { mechanism: "endpoint", ... })
          return toResult(response.replacement, response.usage)

      fail { type: "provider.unsupported-operation",
             message: "Native compaction is not supported for <provider>/<api>" }

  return deliver(trigger, prepared, budget, send)     // reuse the same size-shrink/retry loop as summary
```

Protocol shapes of the two mechanisms (comment at source L713–724):

```text
endpoint:  [window]                      →  [U U][item]      the provider decides for itself which messages to keep
trigger:   [window][compaction_trigger]  →  [item]
                                         →  [U U][item]      we additionally append the latest user messages within the keep token budget

Subsequent new requests start with the replacement window:
           [U U][item][new messages…]

window = all messages from the last compaction onward
item   = an encrypted compaction item that can only be replayed by the model that generated it
U      = a user message or automation task
```

`recentUserMessages` is used to supplement retained user messages under the trigger mechanism:

```ts
recentUserMessages(messages, model, keep):
  users = messages.filter(m => m.type == "user"
                           || (m.type == "synthetic" && m.metadata?.source == "automation"))
                 .map(m => ({ ...m, skills: undefined }))      // skill text is not the user's own words; drop it
  sendable = boundMedia(unsupportedParts(toLLMMessages(users, model.ref),
                                         model.capabilities, provider, api.name))
  return sendable.slice(oldestToDrop(sendable, estimateMessage, keep))   // fill keep tokens from newest backwards
```

Note that native compaction's `native.messages` is replayed **as a whole as the replacement window** (`toLLMMessages`'s compaction branch directly returns `[...window]`; when `compaction_jobs` is enabled and there is a subagent/background task list, a user message containing lists such as `<subagents>` and explanations is appended at the end), no longer merely rendered as a text summary.

### 3.2 Replayability constraints of native windows

Native checkpoints are non-portable state bound to the model/account, therefore:

- Under boundaries other than `"latest"`, the database query `latestCompaction` only treats **local summaries without a native window**, or native rows whose `model.providerID/id` matches the target, as boundary candidates;
- After obtaining the boundary row, `replayable()` further checks `sameCredential` and that `NativeWindow` decodes successfully;
- If `messageEntries` finds that the boundary's first row (i.e. that checkpoint) is not replayable, it recursively reads from an earlier compaction (back to the previous replayable boundary or the original transcript);
- The updated storage is compatible with the old field `providerContext` (upgraded to `native` on read), but SQL filtering recognizes both fields;
- The `"local"` boundary (currently only used when `compactNatively`'s trigger mechanism reads history) **always ignores native windows**, yielding the raw message sequence; the context usage module does not use `"local"`; it filters boundaries itself and still recognizes native windows for the same model that decode successfully;
- After a session switches to native compaction, `precompute` and `idleAnchor` directly check `context.model.compaction?.type === "native"` and give up the summary path, while `usePrecomputed` gives up based on the `native` boolean passed by the caller;
- The `Compaction.Ended` event carries `model` and `credentialID`; on successful compaction, `compact` calls `publish` deliberately passing `result.native === undefined ? selected : trigger` (uses `trigger` when there is a native window), and `publish` writes `ref` and `credentialID` from `trigger.context.model` — because if the window supplied by a hook was not generated by the compaction agent's model, it belongs to the session model (code comment: a window a hook supplied for a summary was not written by the compaction agent's model, so it belongs to the session's model).
:::

## 4. Comparison of the Three Compaction Paths

:::card Trigger and model
- Summary-style (foreground/background) is triggered by per-step `auto`, overflow `overflow`, and manual; the model is the compaction agent or the session model.
- Idle summary additionally needs the `idle_compaction` flag, ≥200k input, and cache TTL ≥30m.
- Native compaction uses `auto`/`overflow`/`manual`, performed by the session model via provider capability.
:::

:::card Artifact and portability
- Summary-style produces `summary` text, `metadata.keepID`, and the subagent/background list.
- Idle summary is the same plus an idle window; native produces the `native.messages` replacement window (possibly with an encrypted item).
- Summaries are portable across models (plain text); native windows are not portable.
:::

:::card Boundary, precompute, and shrink
- Summary-style is recognized by all Boundaries; native only when the model matches and decodes, with `"latest"` recognizing all and `"local"` none.
- Summary-style supports precompute (near threshold or idle timer); idle summary swaps in on cold recovery; native does not support precompute.
- All three shrink via `deliver` + `flattenAndDropOldest` five-level transcript.
:::

:::detail Full comparison table of the three paths
| Dimension | Summary-style (foreground/background) | Idle summary | Native compaction |
| --- | --- | --- | --- |
| Trigger | per-step `auto`, overflow `overflow`, manual | `idle_compaction` flag + ≥200k input + cache TTL ≥30m | same as left (`auto`/`overflow`/`manual`) |
| Model | compaction agent model (configurable) or session model | same as left | the session model itself (provider capability) |
| Artifact | `summary` text + `metadata.keepID` + subagent/background list | same as left, with an idle window | `native.messages` replacement window (may include an encrypted item) |
| History boundary | recognized by all Boundaries | same as left | model/credential boundaries recognized only when the model matches and decodes; `"latest"` recognizes all; `"local"` does not |
| Cross-model portability | yes (plain text) | yes | no |
| Precompute | supported (near threshold or idle timer) | timer-triggered, swapped in on cold recovery | not supported |
| Size shrink | `deliver` + `flattenAndDropOldest` five-level transcript | same as left | same as left (without a keep tail, the history window is `prepared.request`) |
:::

## 5. Source Index for This Chapter

:::detail Source locations
| Content | Location |
| --- | --- |
| `precompute` / `idleWindow` / `prepareIdle` / `startSummary` | `session/compaction.ts` L425–556 |
| `usePrecomputed` / `heldIndex` / `tailTokens` / `tailLimit` | `session/compaction.ts` L558–594, L1157–1170 |
| `idleAnchor` / `resume` | `session/compaction.ts` L338–380 |
| `compactNatively` / `recentUserMessages` | `session/compaction.ts` L713–765, L1300–1316 |
| `cacheLifetime` / TTL constants | `session/compaction.ts` L190–194, L1175–1181 |
| Native boundary filtering | `session/history.ts` L29–126, L274–292 |
| Native window decoding | `session/history.ts` `NativeWindow` / `upgradeMessage` |
| provider compaction config | `packages/schema/src/provider.ts` L38–44, `model-resolver.ts` L660 |
| `canCompact` / `compact` | `packages/ai/src/text.ts`, `packages/ai/src/route/client.ts` |
| Lazy deletion flags | `packages/schema/src/config/flag.ts` (`idle_compaction`, `compaction_jobs`) |
| `resume` call site | `session/runner/llm.ts` around L232 |
:::
