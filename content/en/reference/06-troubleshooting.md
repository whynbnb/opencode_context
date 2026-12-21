---
level: 进阶
minutes: 12
summary: Symptom-driven troubleshooting handbook: logs and diagnostic entry points, covering startup, config, models, permissions, context/compaction, sessions/revert, extensions, HTTP/SSE and upgrades.
tags: [Troubleshooting, Diagnosis, Logs, Debugging, Pitfalls]
questions:
  - Where do I look first: logs, debug commands and paths?
  - How do I diagnose config not taking effect, unavailable models, denied permissions, compaction failures or MCP connection problems?
  - Which behaviours are design choices or rule ordering rather than bugs?
source: OpenCode v2.6.7 (adc7011828)
---
# Troubleshooting: Symptoms, Diagnosis and Fixes

:::detail Scope and source
> Reference source: OpenCode v2.6.7 (`adc7011828`). This chapter reorganizes troubleshooting notes scattered across modules as “symptom → cause → diagnosis/fix” and links back to the mechanism chapters; command and flag details live in [CLI Command Reference](open:reference-03-cli), paths and env vars in [Environment Variables, Directories and Paths](open:reference-02-env-paths).
:::

## 1. Logs and Diagnostic Entry Points

:::card Paths and diagnostic commands
- `opencode debug paths` shows the real locations of data / config / state / cache / log / db.
- `opencode debug config` shows config sources and effective values; `opencode debug agents` shows agents.
- `opencode api` verifies service responses and error types directly.
:::

:::card Log location and output
- The shared log lives at `<data>/log/opencode-local.log` (`opencode.log` on non-local channels).
- Over 50 MiB it is trimmed hourly; `--print-logs` or `OPENCODE_PRINT_LOGS=1` also writes stderr.
- `OPENCODE_LOG_LEVEL=DEBUG` raises verbosity (default `INFO`).
:::

:::card Orienting and searching
- Use `opencode service status` for the background service; on hangs or leaks use `opencode debug heap-dump`.
- When unsure which chapter mentions a key or error, use the top-bar “Search all” or `Ctrl/⌘+K`.
- Know the layer first: models §4/§6, permissions §5, config §3, connectivity §2, extensions §8, API §9.
:::

:::detail Full logs and diagnostics table
| Entry point | What to look at |
| --- | --- |
| `opencode debug paths` | Real locations of data / config / state / cache / tmp / bin / log / repos / db. |
| `<data>/log/opencode-local.log` (`opencode.log` on non-local channels) | Shared log file; config decode failures, observers, MCP and service start failures mostly go only here. Trimmed hourly once over 50 MiB. |
| `--print-logs` or `OPENCODE_PRINT_LOGS=1` | Also writes logs to stderr; background service logs need `--standalone` to be visible directly. |
| `OPENCODE_LOG_LEVEL=DEBUG` | Raises log level (default `INFO`), e.g. to trace late MCP responses, watcher and skill skip reasons. |
| `opencode debug config` | Lists loaded config document/directory entries and paths (with effective values); config normalization diagnostics go to the service log. |
| `opencode debug agents` | Lists every current agent (with source and hidden state) to confirm whether a custom agent was loaded. |
| `opencode service status` / `opencode debug heap-dump` | Background service status and address; when stuck or leaking, the running service produces a heap snapshot (defaults to the log directory). |
| `opencode api <operationId \| METHOD path>` | Calls the running service directly to verify responses and error types (e.g. `server.info`, `session.list`). |

- **Global search**: when unsure which chapter mentions a config key or error, use the top-bar “Search all” or `Ctrl/⌘+K` to search the body text (e.g. `OPENCODE_CONFIG_CONTENT`, `keepEnds`).
- **Know the layer first**: model request failures → §4 and §6; permissions → §5; config sources → §3; service connectivity → §2; extensions → §8; API/clients → §9.
:::

## 2. Startup, Service and Connection

:::card Password and 401
- An explicit `--server` or a password-protected background service needs a password.
- Set `OPENCODE_PASSWORD` (legacy alias `OPENCODE_SERVER_PASSWORD`) or store it in `service.json` on the server side.
:::

:::card Service status and address
- `opencode service status` prints `stopped` when stopped; `opencode service restart` restarts it.
- Check `<data>/log`; use `opencode debug paths state` to verify the `service.json` path.
- `--standalone` bypasses the background service via a private `serve --stdio --port 0` child process for reproduction (stdin lease, no shared background service).
:::

:::card Version, pairing and leftover processes
- On version mismatch run `opencode upgrade` or `opencode service restart`.
- Remote pairing needs `opencode pair --remote`, plus `-y/--yes` in non-interactive environments; managed policy may disable pairing/tunnels.
- `opencode run` quietly cancels persistent shell jobs it started before exiting.
:::

:::detail Startup, service and connection troubleshooting table
| Symptom | Likely cause and fix |
| --- | --- |
| Message `Server at … requires a password; set OPENCODE_PASSWORD` (401) | An explicit `--server` or a password-protected background service needs the password; set `OPENCODE_PASSWORD` (legacy alias `OPENCODE_SERVER_PASSWORD`) or store it in `service.json` with `opencode service set password` on the server side. |
| Background service fails to start or connect | Run `opencode service status` (prints `stopped` when stopped), `opencode service restart`; check `<data>/log`; verify the `service.json` path with `opencode debug paths state`; `--standalone` can spawn a private `serve --stdio --port 0` child process to bypass the background service for reproduction/diagnosis. |
| Client reports an incompatible background service | `service-probe` asks for an update/restart when the health protocol is incompatible or the version is too old: run `opencode upgrade` or `opencode service restart`. |
| Unsure where the service is or which port it listens on | The background service writes `{ id, version, url, pid, password? }` to `service.json` in the state directory (default `~/.local/state/opencode/service.json`); `opencode debug paths state` prints the directory. |
| First remote access or pairing fails | Remote pairing needs `opencode pair --remote` (first-time internet exposure in a non-interactive environment also needs `-y/--yes`); managed policy `experimental.server.pair` may disable pairing/tunnels. |
| Leftover terminal processes after exit | `opencode run` cancels persistent shell jobs it started quietly before exiting; for manually started or crash-left processes, diagnose with `opencode debug` and check service status. |
:::

## 3. Config, Agents and Prompts

:::card Config not taking effect
- A missing `{env:TOKEN}` becomes an empty string without error; check the name or use `/connect`.
- Confirm the config path is discovered; project config can be disabled by `OPENCODE_DISABLE_PROJECT_CONFIG`.
- Use `opencode debug config` to see loaded entries; files failing JSONC decoding are ignored and logged.
:::

:::card Old fields and permission rules
- Normalization migrates old fields; when old and new coexist the new field wins and records `conflict`.
- Unsupported fields are only diagnosed, not applied.
- Permission rules are **last-match-wins**; top-level `permissions` append after agent rules; managed `policies` evaluate first.
:::

:::card Agents and Markdown files
- `agents.x.instructions` is ignored; use `system` to replace, `instructions` or instruction files to add constraints.
- A custom agent body or `system` replaces the default prompt entirely.
- Check `mode`, `hidden`, `permission.assert` and `experimental.subagent_depth` (default 2) for subagent visibility.
:::

:::card Formatter and hot reload
- With `formatter` unset no formatter runs; set `formatter: true` or declare a `command`.
- File watchers handle hot reload; when disabled use `opencode reload` or `opencode service restart`.
- Formatting triggers only after a successful local write.
:::

:::detail Config, agents and prompts troubleshooting table
| Symptom | Likely cause and fix |
| --- | --- |
| Wrote `{env:TOKEN}` but config “seems not to take effect” | A missing env var becomes an empty string without error; check the variable name or save credentials with `/connect`. Substitution rules live in [Config System](open:extend-01-config). |
| Config file changed but nothing happens | Confirm the file is in a discovered path (project `.opencode/opencode.json(c)`, ancestor directories, global config, `OPENCODE_CONFIG`, `OPENCODE_CONFIG_CONTENT`); project config can be disabled via `OPENCODE_DISABLE_PROJECT_CONFIG`; use `opencode debug config` to see loaded entries and paths; files failing JSONC decoding are ignored and logged. |
| Old fields do not take effect | Normalization migrates old fields (`snapshot` → `snapshots`, `autoupdate` → `update`, v1 shapes of `permission`/`agent`/`provider`/`mcp`/`plugin`, etc.); when old and new coexist the new field wins and records a `conflict`; unsupported fields (top-level `logLevel`, `server`, `subagent_depth`, `layout` and some `experimental.*`) are only diagnosed, not applied. |
| Permission rules do not behave as expected | Rules are **last-match-wins**: broad rules first, specific rules after; top-level `permissions` are appended after every agent's rules; managed `policies` evaluate first and projects cannot override them. See [Rules and Policies](open:tools-02-shell-permissions). |
| `agents.x.instructions` is ignored | The JSON agent schema has no `instructions` field; use `system` to replace wholesale, top-level `instructions` or instruction files to add constraints, or `agent.transform` in a plugin. |
| Custom agent prompt “lost the default rules” | The body or `system` replaces the default system prompt entirely; to append only, use `instructions` or instruction files. |
| Custom agent missing from the subagent list | Check whether `mode` is `subagent` / `all`, `hidden` is `true`, `permission.assert("subagent", …)` rejects it, and `experimental.subagent_depth` has reached its limit (default 2; at the limit the parent tool list hides `subagent`). |
| Markdown agent / command / skill files not loaded | Files must follow naming and directory conventions (`.opencode/agents/` or `.opencode/agent/`, `commands/` or `command/`, `skills/<name>/SKILL.md`); confirm with `opencode debug agents`; observer skip reasons (e.g. invalid front matter) are written to logs. |
| Formatter never runs | With `formatter` unset no formatter is enabled; explicitly set `formatter: true` or declare a `command` by name; it triggers only after a successful local write. |
| Plugin/config changes are not reloaded | File watchers handle hot reload; setting `OPENCODE_DISABLE_FILEWATCHER` / `OPENCODE_FILEWATCHER_DISABLE` turns that off, so use `opencode reload` or `opencode service restart`. |
:::

## 4. Models, Providers and Quota

:::card Model resolution and free models
- A model must support the required capability; tagged errors state which field or capability is missing.
- Use `opencode models` to list available models.
- When signed out only free models are kept; connect with `/connect` or `opencode auth login`, or set `OPENCODE_DISABLE_FREE_MODELS=1` to disable the fallback.
:::

:::card Window, pricing and cache
- Auto-compaction reads resolved `limit.context` / `limit.input`; cap plugins may rewrite them (e.g. Claude 1M capped to 432k).
- Verify `package` and `modelID` for custom models.
- Variants cannot change `cache`; switching model or credential makes native checkpoints non-replayable.
:::

:::card Retries and quota
- `RateLimit` retries per `retryAfter` (capped 15 min) with exponential backoff; `Provider` 5xx is retryable.
- `Timeout` up to 3 times; unreachable networks have a separate 1-hour budget; certificate failures are not retried.
- `QuotaExceeded` and others do not retry by default; v2.6.4 Claude carries quota window JSON in `reason.body`.
:::

:::card Model catalog and provider config
- Catalog fetch failures: `OPENCODE_MODELS_PATH` for a local file, `OPENCODE_MODELS_URL` for a mirror, `OPENCODE_DISABLE_MODELS_FETCH=1` to forbid online fetch.
- `ProviderConfiguration` fails before sending and is not retryable.
- Fix the provider's `settings` / `options` / credentials per the error.
:::

:::detail Models, providers and quota troubleshooting table
| Symptom | Likely cause and fix |
| --- | --- |
| Model list says “subagent needs a chat model” or resolution fails | The model must support the required capability; tagged errors such as `VariantUnavailableError` / `ModelConfigurationError` / `UnresolvedProviderVariablesError` / `UnsupportedCompactionError` state which field or capability is missing; use `opencode models` to list available models. |
| Only free models appear when signed out | Signed-out defaults keep free models only; connect a Provider with `/connect` or `opencode auth login`, or set `OPENCODE_DISABLE_FREE_MODELS=1` to disable the free-model fallback. |
| Custom window/pricing has no effect | Auto-compaction reads resolved `limit.context` / `limit.input`; Claude / OpenAI cap plugins may rewrite them by sign-in method (e.g. Claude 1M window capped to 432k); also verify `package` and `modelID` for custom models. |
| Model behaviour odd or old cache after changing model settings | Variants cannot change `cache`; switching model or credential makes native compaction checkpoints non-replayable and rewrites the cache prefix, see [Caching and Provider Adaptation](open:11-caching-providers). |
| 429 rate limits, 5xx, timeouts keep retrying | `RateLimit` retries per `retryAfter` (capped 15 min) with exponential backoff; `Provider` 5xx is retryable; `Timeout` up to 3 times; unreachable networks have a separate 1-hour budget; certificate failures are not retried. See [Error Classification](open:reference-05-errors). |
| Persistent quota/credit errors | `QuotaExceeded` (and `Authentication`, `ContentFilter`, `InvalidRequest`, etc.) do not retry by default; v2.6.4 Claude `QuotaExceeded` carries the rejected quota window JSON in `reason.body`; switch models or add quota and retry. |
| Custom/mirrored model catalog fails to fetch | Point to a local catalog file with `OPENCODE_MODELS_PATH`, a mirror with `OPENCODE_MODELS_URL`, or forbid online fetch with `OPENCODE_DISABLE_MODELS_FETCH=1` (old data is kept on failure). |
| Provider configuration error (e.g. Azure missing `resourceName`) | `ProviderConfiguration` fails before sending and is not retryable; fix the provider's `settings` / `options` / credentials per the error. |
:::

## 5. Permissions, Tools and Shell

:::card Permissions and external directories
- Rules are **last-match-wins**; check agent rules, appended top-level rules and managed policy precedence.
- `ask` is not `allow`: non-interactive mode needs `--auto` or explicit approval.
- Access outside the working directory needs an `external_directory` rule; sensitive directories may be denied by defaults/policy.
:::

:::card Environment secrets and shell env
- `env_secrets` is opt-in-only; reserved names (`PATH`, `HOME`, `OPENCODE_SESSION_ID`, `OPENCODE_PASSWORD`, etc.) cannot be stored as secrets.
- Project-scoped secrets override global ones of the same name.
- Tools run in a non-interactive environment (`TERM=dumb`, `PAGER=cat`, `GIT_TERMINAL_PROMPT=0`, etc.); interactive programs need a persistent terminal.
:::

:::card Tool output truncation
- Unified `ToolOutput` limit is 2000 lines / 50 KiB.
- Over-limit output keeps **head and tail halves**; the full text is saved under `<data>/tool-output/` for 7 days.
- The truncation notice includes the full file path.
:::

:::card Formatting and snapshots
- Formatting is the same as §3 and only applies to the local environment.
- Snapshots need Git and the local environment; with `snapshots: false` capture is a no-op.
- `revert.stage` with `files: false` skips all Git snapshots and file restoration, only moving the message boundary.
:::

:::detail Permissions, tools and shell troubleshooting table
| Symptom | Likely cause and fix |
| --- | --- |
| Tool request denied although rules look allowed | Check rule order (last match wins), agent rules vs appended top-level rules, and managed policy precedence; `ask` is not `allow` and needs `--auto` or an explicit approval in non-interactive mode. |
| External directory access blocked | Reading/writing outside the working directory needs an `external_directory` rule; sensitive directories (e.g. `~/.ssh/**`) may be denied by defaults/policy. |
| Environment secrets missing from Shell | `env_secrets` is an opt-in-only flag (must be named explicitly); reserved names (`PATH`, `HOME`, `OPENCODE_SESSION_ID`, `OPENCODE_PASSWORD`, etc.) cannot be stored as secrets; project-scoped secrets override global ones of the same name. |
| Shell command works interactively but hangs as a tool | Tools run in a non-interactive environment (`NON_INTERACTIVE_ENV`: `TERM=dumb`, `PAGER=cat`, `GIT_TERMINAL_PROMPT=0`, etc., v2.6.4); interactive programs should use a persistent terminal or be given non-interactive flags. |
| Tool output truncated / full text missing | Unified `ToolOutput` limit is 2000 lines / 50 KiB; over-limit output keeps **head and tail halves**, the full text is saved under `<data>/tool-output/` for 7 days, and the truncation notice includes the full file path. |
| No formatting after file edits | Same formatter notes as §3; formatting only applies to the local environment. |
| Snapshot missing or revert cannot restore files | Snapshots need Git and the local environment; with `snapshots: false` capture is a no-op; since v2.6.3 `revert.stage` with `files: false` skips all Git snapshots and file restoration and only moves the message boundary. |
:::

## 6. Context, Compaction and Media

:::card Overflow and compaction threshold
- Overflow compaction is allowed once per logical Step; still overflowing is terminal (`StepFailedError`).
- The trigger point is resolved `limit.context`/`limit.input` minus reserved budget (max of 15% or 16000) and the output cap.
- The threshold is further rewritten by cap plugins.
:::

:::card Precompute and native compaction
- Precompute stops after `PRECOMPUTE_MAX_FAILURES = 2` failures.
- `idle_compaction` is an opt-in-only flag; `warming` is off by default.
- Native compaction needs route support or falls back to a local summary.
:::

:::card Context usage and media
- Inspect buckets via `experimental.session.contextUsage`.
- Estimates are character/media-constant based, not an exact tokenizer; incremental estimates depend on the last anchor-reported value.
- `MAX_ATTACHMENT_BYTES = 20 MiB`; unsupported parts degrade via `unsupportedParts`.
:::

:::card Instruction updates and model switching
- Editing `AGENTS.md` appends an “instruction update” notice to the end of messages; compaction starts a new epoch and old notices are not replayed.
- Local summaries are portable after switching models; provider-specific state only replays with the same model and credential.
- Native windows act as boundaries only when model/credential match.
:::

:::detail Context, compaction and media troubleshooting table
| Symptom | Likely cause and fix |
| --- | --- |
| Still overflowing after compaction and failing | Overflow compaction is allowed once per logical Step: if the rebuilt request still overflows, the remaining content (e.g. the latest turn) cannot be solved by compaction and the second failure is terminal (`StepFailedError`). |
| Changed the model window but the auto-compaction threshold did not move | The trigger point is resolved `limit.context`/`limit.input` minus reserved budget (max of 15% or 16000) and the output cap, further rewritten by cap plugins; see [Measurement and Budget](open:08-measurement-window). |
| Background precompute not working or failing repeatedly | Precompute stops after `PRECOMPUTE_MAX_FAILURES = 2` failures; idle compaction is the opt-in-only flag `idle_compaction`; `warming` is off by default; native compaction needs route support or falls back to a local summary. |
| Context usage differs from expectations | Inspect buckets (system, tools, instructions, messages, agents, etc.) via API `experimental.session.contextUsage`; estimates are character/media-constant based, not an exact tokenizer; incremental estimation after the anchor depends on the last anchor-reported value. |
| Images/PDFs fail to send or media limit errors | `MAX_ATTACHMENT_BYTES = 20 MiB`; over-limit goes through media downgrade/budget (`MediaLimit` or `PayloadTooLarge` tighten and retry); unsupported parts degrade via `unsupportedParts`; if still rejected check thresholds and `media.image` config in [Tool Output and Media](open:07-limits-media-tools). |
| Every step changes after editing `AGENTS.md` | Editing instruction files does not rewrite the system prefix; it appends an “instruction update” notice to the end of messages and enters a new epoch after compaction where old notices are not replayed; avoid frequently changing sources that belong to the baseline if you want a stable prefix. |
| Old session behaves differently after switching models | Local summaries are portable; provider-specific state (encrypted reasoning, signatures, call IDs) only replays with the same model and credential, otherwise it degrades to text or is dropped; native windows act as boundaries only when model/credential match. |
:::

## 7. Sessions, Revert and Background Jobs

:::card Undo / Redo states
- Calling `revert.stage` while a session runs returns `BusyError`; interrupt and wait for idle first.
- `stage` only restores files and writes the revert mark; the next input or `/compact` triggers `commit` for actual history deletion.
- `clear` restores files using the recorded `snapshot` and `files` and clears `revert`; `commit` deletes messages with `seq >= boundary` irreversibly.
:::

:::card File restoration and snapshots
- If Undo did not restore files, check `files: false` and whether `snapshots` is disabled.
- Also confirm the environment is local and the project is a Git repository; non-Git projects make snapshots a no-op.
- Deleting a compaction checkpoint falls back to an earlier boundary.
:::

:::card Background jobs and Blobs
- Service restarts recover from the `job` table and `session_v2.doorbell` (old `wake_on_restart` is migrated and cleared at startup); results wake the parent through synthetic admission that rings the doorbell atomically.
- Deleting a Blob still referenced by messages or inbox rows returns `InUseError`.
- The 5-second collector cleans it after references drop to zero.
:::

:::card Database and exports
- Non-default channels use `opencode-<channel>.db`; override with `OPENCODE_DB` or force `opencode.db` with `OPENCODE_DISABLE_CHANNEL_DB=1`.
- `opencode session export --sanitize` redacts transcripts and file data.
- `opencode auth export` prints JSON including secrets, so store it carefully.
:::

:::detail Sessions, revert and background jobs troubleshooting table
| Symptom | Likely cause and fix |
| --- | --- |
| Undo reports busy or has no effect | Calling `revert.stage` while a session runs returns `BusyError`; interrupt and wait for idle first; `stage` only restores files and writes the revert mark, while actual history deletion happens when the next input or `/compact` triggers `commit`. |
| Files were not restored after Undo | Confirm `files: false` was not passed, `snapshots` is not disabled, the environment is local and the project is a Git repository; non-Git projects make snapshots a no-op. |
| Messages did not return after Redo / old messages vanished | `clear` restores files using the recorded `snapshot` and `files` and clears `revert`; `commit` deletes messages and inbox rows with `seq >= boundary` irreversibly, and deleting a compaction checkpoint naturally falls back to an earlier boundary. |
| Background subagent/long command results lost | Service restarts recover from the `job` table and `session_v2.doorbell` (old `wake_on_restart` is migrated and cleared at startup); results wake the parent through synthetic admission that rings the doorbell atomically; persistent shells started by `run` are quietly cancelled when it exits. |
| Deleting a Blob returns `InUseError` | Blobs still referenced by messages or inbox rows cannot be deleted; remove/revert the content referencing them, or wait for the 5-second collector after references drop to zero. |
| Unexpected database file or channel-suffixed `.db` | Channels other than `latest`/`dev`/`beta`/`next`/`prod` default to `opencode-<channel>.db`; override with `OPENCODE_DB` (file or `:memory:`), or force `opencode.db` with `OPENCODE_DISABLE_CHANNEL_DB=1`. |
| Exported session contains sensitive data | Add `--sanitize` to `opencode session export` to redact transcripts and file data; `opencode auth export` prints JSON including secrets, so store it carefully. |
:::

## 8. MCP, Plugins and File Watching

:::card MCP timeouts and catalog
- `timeout.startup` / `catalog` / `execution` are optional in schema.
- Runtime defaults are 30 s / 30 s / 12 h (10 min for calls attached to an existing session).
- Check `opencode mcp list` first, then logs.
:::

:::card MCP OAuth and environment
- Remote OAuth credentials live in the global credential table tied to an integration; retry with `opencode mcp auth` / `logout`.
- Issuers accept Microsoft Entra templates containing `{tenantid}`.
- Local MCP `environment` does not automatically inherit the whole shell environment; check config and command path.
:::

:::card Plugin loading and hooks
- Plugins must export `define({ id, effect/setup })` (or the `@opencode/plugin` Promise API).
- Organization policy `plugin.use` can reject loading; check network and `~/.cache/opencode/npm` on npm install failures.
- `effect` must be a peerDependency and not bundled as a second copy; the host provides only public subpaths, so private `effect/internal/*` fails.
:::

:::card File watching and intranets
- `OPENCODE_FILEWATCHER_DISABLE` or `OPENCODE_DISABLE_FILEWATCHER` disables watching; `watcher.ignore` appends ignored directories.
- Try `OPENCODE_DISABLE_FFF=1` for file search misbehaviour.
- On intranets use catalog variables, `OPENCODE_DISABLE_AUTOUPDATE=1` and `{env:VAR}` / `{file:path}` to inject URLs.
:::

:::detail MCP, plugins and file watching troubleshooting table
| Symptom | Likely cause and fix |
| --- | --- |
| MCP times out or its tool catalog never appears | `timeout.startup` / `catalog` / `execution` are optional in schema; runtime defaults are 30 s / 30 s / 12 h (10 min for calls attached to an existing session); check `opencode mcp list` first, then logs. |
| MCP OAuth sign-in or refresh fails | Remote OAuth credentials live in the global credential table tied to an integration; retry with `opencode mcp auth` / `logout`; issuers accept Microsoft Entra templates containing `{tenantid}` (v2.6.4); only same-origin OAuth requests carry the server's configured headers (v2.6.5); late unknown responses only log debug (v2.6.3). |
| MCP server command not found or missing env vars | Local MCP `environment` does not automatically inherit the whole shell environment; check the config `environment` field and command path. |
| Plugin fails to load or hooks never run | Plugins must export `define({ id, effect/setup })` (or the `@opencode/plugin` Promise API); organization policy `plugin.use` can reject loading; check network and `~/.cache/opencode/npm` cache when npm auto-install fails; `effect` must be a peerDependency and not bundled as a second copy or the host instance diverges and loading fails. |
| Plugin fails with an Effect internal-module error | The host only provides public Effect subpaths; importing private paths such as `effect/internal/*` fails with an error naming the path. |
| File changes do not hot-reload / search misbehaves | Check whether `OPENCODE_FILEWATCHER_DISABLE` or `OPENCODE_DISABLE_FILEWATCHER` is set; `watcher.ignore` appends ignored directories; try `OPENCODE_DISABLE_FFF=1` if the file search backend misbehaves. |
| Model catalog/skills/updates fail on intranet | Control the catalog with `OPENCODE_MODELS_PATH` / `OPENCODE_MODELS_URL` / `OPENCODE_DISABLE_MODELS_FETCH`; disable auto-update checks with `OPENCODE_DISABLE_AUTOUPDATE=1`; `{env:VAR}` / `{file:path}` substitution can inject intranet URLs. |
:::

## 9. HTTP API, SSE and Clients

:::card 401/403 and 404/409
- 401 needs Basic auth (username `opencode`, password from service config or `OPENCODE_PASSWORD`); 403 is a permission/policy denial.
- 404 is usually a missing resource ID or directory parameter (location-level routes use `location[directory]`).
- 409 is commonly `SessionBusyError` or an already-settled form; wait or interrupt and retry.
:::

:::card Cache and CORS
- GETs such as `/api/config` carry weak ETags; returning 304 on matching `If-None-Match` is expected.
- Drop `If-None-Match` to get the full response.
- `opencode serve --cors <origin>` adds allowed origins (repeatable); by default only local/Web clients are allowed.
:::

:::card SDK and session persistence
- `@opencode/sdk` uses an in-memory database by default; pass a persistent `database: { path: "./sessions.db" }` to recover after restart.
- Requests failing after configuring `instances`: a `configure` failure or plugin ID collision blocks capability acquisition with no fallback to a shared instance.
:::

:::card SSE and CLI result
- The event stream is `/api/event`; explicit request compression needs `gzip + Z_SYNC_FLUSH`.
- Server `keepAliveTimeout` is 60 s and `headersTimeout` 65 s; event types come from `EventManifest`.
- On failure `opencode run` sets `process.exitCode = 1`; use `--format json` for structured errors and `--standalone` for background service issues.
:::

:::detail HTTP API, SSE and clients troubleshooting table
| Symptom | Likely cause and fix |
| --- | --- |
| API returns 401 / 403 | 401 needs Basic auth (username `opencode`, password from service config or `OPENCODE_PASSWORD`); 403 is a permission/policy denial; verify connectivity and auth with `opencode api server.info`. |
| API returns 404 / 409 | 404 is usually a missing Session / Location / resource ID or missing directory parameter (location-level routes use `location[directory]`); 409 is commonly `SessionBusyError` (session busy) or an already-settled form — wait or interrupt and retry. |
| API cache returns 304 or an empty response | GETs such as `/api/config` carry weak ETags and return 304 on a matching `If-None-Match` (v2.6.4); this is expected, drop `If-None-Match` to get the full response. |
| Browser client blocked by CORS | `opencode serve --cors <origin>` adds allowed CORS origins (repeatable); by default only local/Web clients are allowed, and `etag`/`vary` are exposed. |
| Sessions lost after restarting the SDK host | `@opencode/sdk` uses an in-memory database by default; pass a persistent `database: { path: "./sessions.db" }` to recover sessions after restart. |
| Requests fail after configuring SDK `instances` | An instance `configure` failure or plugin ID collision with host plugins blocks capability acquisition (no fallback to a shared instance); fix config and the next request can retry construction. |
| SSE disconnects or delivers no events | The event stream is `/api/event`; if a browser/proxy explicitly compresses requests it must support `gzip + Z_SYNC_FLUSH`; server `keepAliveTimeout` is 60 s and `headersTimeout` 65 s; subscribed event types come from `EventManifest`. |
| CLI gets no result or exits non-zero | On failure `opencode run` sets `process.exitCode = 1` and reports the error on stderr or as JSON; use `--format json` for structured errors; `--standalone` distinguishes background service/version issues. |
:::

## 10. Upgrades, Migration and Release Diffs

:::card Upgrades and config migration
- Old fields migrate during normalization; conflicts prefer the new field and record `conflict`; unsupported fields are diagnosed but not applied.
- Check changes per module in [Release Diffs](open:versions-01-overview) before upgrading.
- The node overview and per-module impact index list only architecture-relevant changes.
:::

:::card Upgrade/rollback and uninstall
- `opencode upgrade [target]` (alias `update`, target with or without a leading `v`).
- If direct downgrade is unsupported, handle it manually per installation method; data and config survive upgrades and uninstalls.
- `opencode uninstall` keeps `data`, `config`, `state`; `--dry-run` previews and `-f/--force` skips confirmation.
:::

:::card Database and credentials
- Different channels may use different `opencode-<channel>.db` files.
- Old credentials are imported by startup migration.
- After credential/Provider changes old native checkpoints are non-replayable and fall back to a replayable boundary automatically.
:::

:::detail Upgrades, migration and release diffs troubleshooting table
| Symptom | Likely cause and fix |
| --- | --- |
| Config warnings or behaviour changes after upgrading | Old fields are migrated during normalization (conflicts prefer the new field and record `conflict`); unsupported fields are diagnosed but not applied; check changes per module in [Release Diffs](open:versions-01-overview) before upgrading. |
| Upgrading to a specific version / rolling back | `opencode upgrade [target]` (alias `update`, target with or without a leading `v`); if downgrading directly is unsupported, handle it manually per installation method; data and config survive upgrades and uninstalls. |
| Want to keep data while uninstalling | `opencode uninstall` by default only removes the program and cache and stops background services/persistent terminals, keeping `data`, `config`, `state`; use `--dry-run` to preview and `-f/--force` to skip confirmation. |
| Want to know whether a version affects me | Read the node overview and per-module impact index in the `versions` module; only architecture-relevant changes are listed, desktop/performance/CI details are omitted. |
| Database/models unusable after upgrading | Different channels may use different `opencode-<channel>.db` files (see [Environment Variables, Directories and Paths](open:reference-02-env-paths)); old credentials are imported by startup migration; after credential/Provider changes old native checkpoints are non-replayable and fall back to a replayable boundary automatically. |
:::

## 11. Source Index

:::detail Source locations
- Diagnostics and logs: `packages/cli/src/commands/handlers/debug/{paths,config,agents,heap-dump}.ts`, `packages/util/src/observability/logging.ts`, `packages/client/src/service-probe.ts`
- Config and agent diagnostics: `packages/core/src/config.ts`, `packages/core/src/config/discovery.ts`, `packages/core/src/config/plugin/*`
- Errors and retry: `packages/ai/src/provider-error.ts`, `packages/core/src/model-retry.ts`, `packages/protocol/src/errors.ts`
- Context/session/extensions: `packages/core/src/session/*`, `packages/core/src/tool-output.ts`, `packages/core/src/snapshot.ts`, `packages/core/src/mcp/*`, `packages/core/src/filesystem/watcher.ts`
- Service and clients: `packages/server/src/middleware/*`, `packages/cli/src/services/{server-connection,updater}.ts`, `packages/sdk/README.md`
:::
