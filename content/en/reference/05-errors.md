---
level: 进阶
minutes: 9
summary: Error classification, retry ownership, HTTP API error types and CLI exit behaviour as a reference for troubleshooting and retry strategy.
tags: [Errors, Retry, HTTP status, Exit codes, Troubleshooting]
questions:
  - What are the AIError.reason values when a model request fails, and which can be retried?
  - How does each layer (@opencode/ai, ModelRetry, the Step recovery loop, HTTP API, CLI) handle an error?
  - What are the HTTP API status codes and TaggedError names?
  - What are the exit code and output when opencode run fails?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# Error Classification, HTTP Errors and Exit Behaviour

> Reference source: OpenCode v2.6.4 (`a448ad5c1c`). Model errors are defined in `packages/ai/src/schema/errors.ts` and `packages/ai/src/provider-error.ts`, retry in `packages/core/src/model-retry.ts`, HTTP errors in `packages/protocol/src/errors.ts`, and CLI exit in `packages/cli/src/index.ts` and `run/noninteractive.ts`.

## 1. AIError.reason Classification

`@opencode/ai` normalizes provider error texts and codes into the 17 tags of `AIError.reason`; each reason carries fields such as `message`, the raw response `body`, HTTP context `http` and provider `code`.

| reason | Meaning | Retryable by default (`isRetryable`) | Upper-layer handling |
| --- | --- | --- | --- |
| `RateLimit` | Throttled (429), optionally with `retryAfterMs` and rate-limit header details | Yes (can be turned off by `x-should-retry: false`) | Wait for `retryAfter` and retry, capped at 15 minutes |
| `QuotaExceeded` | Credits or plan quota exhausted (v2.6.4 Claude includes quota window JSON) | No (only `x-should-retry: true`; `FreeLimitGoActiveError` never retries) | User switches model or adds quota |
| `ContextOverflow` | Request exceeds the model context window | No | Step triggers overflow compaction and rebuilds the request |
| `PayloadTooLarge` | Request body exceeds the provider size limit | No | Tighten media/payload before retrying or compact |
| `MediaLimit` | Too many images/PDFs/audio/video attachments | No | Tighten the request media budget and retry |
| `InvalidReasoning` | Provider rejected reasoning state/signature | No | Session layer degrades replayed reasoning and retries |
| `InvalidRequest` | Request rejected (bad parameters, unknown model, etc.) | No | Fix the request or configuration |
| `Authentication` | Credentials missing, invalid or unauthorized | No | User handles credentials/sign-in |
| `ContentFilter` | Blocked by provider content policy | No | Rewrite input; v2.6.4 transcription path also does not retry |
| `Provider` | Provider failure/overload/unknown error; `problem` is `internal`, `incomplete-stream` or `unknown` | Yes (unless `x-should-retry: false`) | Retry with backoff |
| `InvalidOutput` | Response could not be decoded | No | Retrying does not help; report as failure |
| `Timeout` | Header/chunk/total timeout or job poll timeout | Yes, except `scope: "poll"` | Counted up to `MAX_TIMEOUT_RETRIES = 3` |
| `Network` | Connection failure/interruption; carries `delivery` and `recovery` | Depends on delivery: `rejected` no, `accepted` only read phase | Reconnect, resend or continue according to `delivery`/`recovery` |
| `Unsupported` | Route does not implement the operation (e.g. no native compaction endpoint) | No | Decided locally, no network request |
| `ProviderConfiguration` | Provider settings missing/conflicting (before sending) | No | Fix configuration |
| `Incomplete` | One-shot call received an incomplete answer (`finish !== stop`) | Only by `x-should-retry`, default no | Keeps `partial` for the caller to judge |
| `JobIncomplete` | Queued job still running, cancelled or expired | Only by `x-should-retry`, default no | Read `state` and `jobId` |

## 2. Retry Ownership and Step Recovery

- **Transport retry `ModelRetry`** (only transport failures inside one `llm.stream`): normal backoff starts at 2 s, caps each delay at 10 s with jitter, and allows up to 10 retries (about 84 s total wait); with `retryAfterMs` it uses `max(backoff, retryAfter)`, capped at 15 minutes. Unreachable-network errors (`ENOTFOUND` / `EAI_AGAIN` / `ENETUNREACH` / `EHOSTUNREACH` / `ENETDOWN`) use a separate budget: 2 s start, 30 s cap, up to a 1-hour window, not consuming the normal quota; `ECONNREFUSED` is not unreachable and follows normal network handling. `Timeout` counts up to 3; certificate failures not retried.
- **One-shot calls** (`ai.text`, images, decisions and other stateless generation): `ONE_SHOT_RETRIES = 3`, retrying only errors the provider provably did not execute (`RateLimit`, HTTP 503/529, clearly not-sent network failures or `x-should-retry: true`) to avoid double billing.
- **Session Step recovery loop** (above `ModelRetry`): `ContextOverflow` triggers overflow compaction and rebuild; media limits trigger media downgrade; signature/state errors such as `InvalidReasoning` have dedicated recovery; over-long output has a continuation branch; see [Step Lifecycle](open:04-step-lifecycle) and [Background Jobs, Revert and Data Retention](open:session-02-jobs-revert-retention) for the branches and caps.
- **Preserved error fields**: `message` prefers the provider's explanatory text, otherwise appends up to 2000 characters of response body preview; the complete raw response stays in `reason.body` (since v2.6.4 Claude `QuotaExceeded` also carries quota window JSON), so plugins and UI need not parse text.

## 3. HTTP API Error Types and Status Codes

Protocol-layer errors carry `httpApiStatus` and are mapped to JSON error responses by server middleware:

| Status | Typical TaggedError | Trigger |
| --- | --- | --- |
| 400 | `InvalidRequestError`, `InvalidCursorError`, `FormInvalidAnswerError`, `RpcError` | Invalid request parameters/cursor/form answer or RPC input error |
| 401 | `UnauthorizedError` | Missing or wrong Basic auth / session credential |
| 403 | `ForbiddenError` | Permission or policy denies it |
| 404 | `SessionNotFoundError`, `MessageNotFoundError`, `AgentNotFoundError`, `ModelNotFoundError`, `ProviderNotFoundError`, `FileNotFoundError`, `PluginNotFoundError`, `SkillNotFoundError`, `McpServerNotFoundError`, `PermissionNotFoundError`, `PermissionSavedNotFoundError`, `FormNotFoundError`, `PtyNotFoundError`, `ShellNotFoundError`, `WorktreeNotFoundError`, `ProjectNotFoundError`, `LocationNotFoundError`, `IntegrationNotFoundError` and others | Target resource does not exist |
| 409 | `ConflictError`, `SessionBusyError`, `FormAlreadySettledError` | Resource conflict, busy session or already-settled form |
| 422 | `UnsupportedModelError` | Model does not support the requested capability/route |
| 500 | `UnknownError`, `RpcInternalError`, `CommandExecutionError` | Unexpected exception, RPC internal error or custom command failure |
| 501 | `PtyFeatureUnsupportedError` | PTY capability unsupported on this platform/environment |
| 502 | `SkillLoadError`, `ProviderRequestError` | Skill load failure or provider request failure |
| 503 | `ServiceUnavailableError` | Dependent service unavailable |

- There are also non-HTTP tagged errors from model resolution (`VariantUnavailableError`, `UnsupportedPackageError`, `ModelConfigurationError`, `ModelInitializationError`, `UnresolvedProviderVariablesError`, `UnsupportedCompactionError`), see [Providers and Model Resolution](open:model-01-providers-models-auth).
- Schema decode errors are normalized by `schema-error` middleware and unexpected exceptions by `defect-response`; CORS and caching middleware are covered in [HTTP API, Event Stream and SDK](open:server-01-http-api-events-sdk).

## 4. CLI Errors and Exit Behaviour

- **`opencode run` non-interactive mode**: the exit code is decided by this prompt's outcome — read the first idle marker after this prompt (or the whole turn's outcomes when background jobs belong to this run); when `session.execution.failed` / `interrupted` or a failed outcome exists, `process.exitCode = 1` and the error is printed in default or `--format json` form; success exits 0. If the prompt was not promoted (`Prompt was not promoted`) or the session ended without recording an outcome, an `unknown` error is reported.
- **Persistent shell cleanup**: whether it succeeds or fails, `run` calls `stopPersistentShells()` before leaving to cancel persistent terminal jobs it started quietly, avoiding leftover background processes.
- **Process exit and signals**: the CLI entry aggregates command failures through `process.exitCode`; receiving a termination signal (exit code 130) with the service terminated maps to 143; stdout/stderr streams are ended before exiting to avoid truncating pipe output. Startup failure reasons always go to stderr so the background service launcher can capture them.
- **Diagnostics**: `opencode debug config` shows effective config sources, `opencode debug agents` lists agents, `opencode debug paths` shows data/config/log paths, and `opencode debug heap-dump` produces a heap snapshot; logs are described in [Environment Variables, Directories and Paths](open:reference-02-env-paths).

## 5. Source Index

- AI errors and classification: `packages/ai/src/schema/errors.ts`, `packages/ai/src/provider-error.ts`, `packages/ai/src/route/executor.ts`
- Retry and session recovery: `packages/core/src/model-retry.ts`, `packages/core/src/session/runner/*`, `packages/core/src/session/runner/retry.ts`
- HTTP errors: `packages/protocol/src/errors.ts`, `packages/server/src/middleware/*`
- CLI exit: `packages/cli/src/index.ts`, `packages/cli/src/run/noninteractive.ts`, `packages/cli/src/util/error.ts`
