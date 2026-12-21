---
level: deep
minutes: 8
summary: The shell tool's non-interactive execution plane, permission request generation, timeouts and backgrounding, output capture and retention.
tags: [Shell, Permissions, Background Jobs, Output Capture, Timeout]
questions:
  - How is the shell tool different from a PTY, and how does it start a command?
  - How does one shell call generate permission requests, and what happens to unparseable commands?
  - How do foreground timeout, background: true and persistent shells differ when moving to the background?
  - How is oversized output truncated, where does the full content live, and for how long?
source: OpenCode v2.6.7 (adc7011828)
---
# Shell Execution: Parsing, Permissions, Backgrounding and Output

:::detail Scope and source
> Corresponding source: `packages/core/src/tool/plugin/shell.ts`, `core/shell.ts`, `shell/{select,parse,permissions,capture,result}.ts`, `tool-output.ts`, `schema/src/shell-persistent.ts`

[Shell and Permission Engine](open:tools-02-shell-permissions) explains how rules are evaluated and how approvals flow. This chapter follows a single `shell` tool call downwards: what happens before launch, how the command becomes permission requests, when foreground waiting moves to the background, how oversized output is truncated and written to disk, and how it differs from PTYs and persistent terminals.
:::

## 1. The shell tool and its execution plane

:::card Non-interactive pipe, not a PTY
- The shell tool starts non-interactive commands: stdout/stderr merge into a capture file, stdin is `ignore`, and there is no terminal emulation or window size.
- Interactive terminals, persistent PTYs and daemon handoff live in [PTY and Persistent Terminals](open:server-03-pty); they share the non-interactive defaults and some process constants, but are a different channel.
- `persistent: true` on the shell tool is a persistent-shell job marker (`ShellPersistent`), not a persistent PTY; it requires the `subagent_join` flag and cannot be started inside automations.
:::

:::card Before launch: directory, shell and environment
- Resolve and validate the working directory as a directory; paired remote machines skip the extra pre-launch stat and validate on spawn failure instead.
- Shell selection: the shell tool uses `priority: "compat"` (filtering fish / nu), while interactive PTYs use `priority: "config"`; `shell` config wins, otherwise `/etc/shells` or platform defaults.
- The environment combines Location / Session environment with injected variables: `AGENT=1`, `OPENCODE=1`, `AI_AGENT ||= opencode`, `OPENCODE_SESSION_ID`, plus the directory of an installed ripgrep.
:::

:::card Non-interactive environment defaults
- `NON_INTERACTIVE_ENV` injects `TERM=dumb`, `NO_COLOR=1`, `COLORTERM=""`, `PAGER=cat`, `GIT_PAGER=cat`, `GH_PAGER=cat`.
- It also injects `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=false`, `GIT_SEQUENCE_EDITOR=false`, `DEBIAN_FRONTEND=noninteractive`, `CARGO_TERM_PROGRESS_WHEN=never`, `PIP_NO_INPUT=1`, `PIP_PROGRESS_BAR=off`, `OPENCODE_TERMINAL=1`.
- The goal is to keep pagers, interactive prompts, ANSI colours and progress bars from hanging non-interactive commands or polluting output.
:::

:::detail Shell creation, hooks and process launch
`Shell.create` (`packages/core/src/shell.ts`) receives the command, cwd, timeout, environment and metadata, then:

```text
invocation = { command, cwd, timeout, shell, env: { ...baseEnv, ...NON_INTERACTIVE_ENV } }
trigger("shell", "create.before", invocation)       // plugins may change command, cwd, timeout, env
before(invocation)                                  // shell tool adds permissions and variables here
if local: invocation.cwd = path.resolve(cwdBase, invocation.cwd)

id = Shell.ID.ascending()
storagePath = local ? <data>/shell/<projectID>/<id>.out
                    : remoteStoragePath(target, cwd, projectID, id)
args = ShellSelect.args(invocation.shell, invocation.command)
```

- The `prepare` callback of the shell tool sets `AGENT`, `OPENCODE`, `AI_AGENT`, `OPENCODE_SESSION_ID` and, if ripgrep is installed, appends its directory to `PATH` (an existing `rg` still wins).
- `shell` comes from `compatibleShell = shellSelect.resolve({ priority: "compat" })`; when `ShellSelect` updates, the tool registration reloads to refresh the shell name in descriptions.
- Local targets prefer the process daemon's `createPipe` (same host with an available daemon), otherwise spawn inside the server process. Spawn uses `stdin: "ignore"`, `detached: true` on non-Windows, and `forceKillAfter` set to `STOP_GRACE` (3 seconds).
- Local commands capture output straight to `<data>/shell/<projectID>/<shellID>.out` via `createLocalCapture` (created mode `0600`, directory ensured `0700`); remote commands let the target environment write the file and prefix cross-environment paths through `EnvironmentPath`. Terminal status is reported only after capture has fully closed.
- `Shell.stop` sends SIGTERM first and escalates to SIGKILL after 3 seconds; when the user interrupts a tool call, `cancelled()` waits at most `INTERRUPT_WAIT = 500ms` to read existing output before settling the call as an interrupt error.
:::

## 2. From command to permission requests: scanning and the opaque branch

:::card Scanning produces two request kinds
- `ShellPermissions.requests` calls `ShellParse.scan(command, program, cwd, { home, path })` to split subcommands, then resolves directory arguments to absolute paths on the same machine.
- Directories outside the project produce `external_directory` requests; when subcommands parse, each produces a `shell` resource with its own saveable prefix `save`.
- `once: true` clears `save` on all requests so “Allow always” is impossible; the shell tool then calls `permission.assert` for each request in order.
:::

:::card Unparseable commands
- On parse failure, if the current policy contains any `shell` deny rule, fail immediately with `UnverifiableError` and never start the command.
- Otherwise emit two requests: `external_directory: *` and `shell: <raw command>`; both have `save: undefined` and can never be saved as “Always”.
- The scan failure reason is stored in request metadata so UI/logs can explain which dynamic construct prevented static verification.
:::

:::card How permission failure affects a call
- Denial throws a `ToolFailure` (permission error passes through into the tool result) before anything is spawned; a denial with feedback becomes `CorrectedError` for the Step.
- Permission checks run in `shell.create`'s `prepare` callback, before a slow command starts; a user interrupt during permission waiting ends the call immediately.
- Rule precedence, saved grants and managed policies still belong to the permission engine; see [Shell and Permission Engine](open:tools-02-shell-permissions).
:::

:::detail Return shapes and examples of `requests()`
```ts
// Parseable command:
[
  { action: "external_directory", resources: ["/work/shared"], save: ["/work/shared/*"] }, // only when outside dirs exist
  { action: "shell",
    resources: ["rm -rf dist", "npm run build"],
    save: ["rm -rf dist*", "npm run build*"] } // one per subcommand; with once all save values become undefined
]

// Unparseable with no shell deny rule:
[
  { action: "external_directory", resources: ["*"], save: undefined },
  { action: "shell", resources: ["echo $(cat .env)"], save: undefined,
    metadata: { reason: "…" } }
]

// Unparseable with any shell deny rule:
throw UnverifiableError("Portable shell scanner cannot analyze command: …")
```

- Empty `parsed.commands` falls back to the raw command; `input.once` also forces `save: undefined` for every request and guarantees at least one shell request.
- Directory resolution goes through `access.resolve({ path: directory, base: target, kind: "directory" })`; `FileAccess.externalDirectoryRequest([target, ...directories])` decides whether an external-directory request is needed (none when all directories are inside the project).
- Paired remote machines use the same resource strings for permission checks; `prepare` returns the final cwd / target only after every `permission.assert` resolves, and only then creates and starts the shell.
- Scan failure reasons come from `ShellParse.scan` (command substitution, compound commands, dynamic command names, heredoc, dynamic execution, etc.); any `shell` deny rule makes it impossible to prove the command does not violate it, so it is rejected directly.
:::

## 3. Timeout, backgrounding and waiting semantics

:::card Foreground waiting and the default timeout
- The default foreground wait is `DEFAULT_TIMEOUT_MS = 120000` (2 minutes), adjustable via `timeout`, with a foreground cap of `MAX_TIMEOUT_MS = 600000` (10 minutes).
- A foreground timeout does not kill the command: `jobs.background(job.id)` moves it into the background, clears the shell's own timeout timer and returns a background result with a timeout note.
- This requires a Job wrapper (`startJob`) and a race between waiting and the timeout when `timeoutBackgrounds` is true.
:::

:::card `background: true` and explicit timeouts
- `background: true` returns immediately: the tool first calls `jobs.background(job.id)`, then registers `notifyWhenDone`, returning `shellID`, PID, output file path and a “do not poll” instruction.
- In background mode, an explicit `timeout` (milliseconds) really stops the command instead of moving it to the background again; omitting timeout leaves it unbounded.
- After timeout or stop, the command remains observable in the registry and output file until retention cleans it up.
:::

:::card Persistent shells, Code Mode and automation
- A `persistent: true` persistent-shell marker implies backgrounding and has no timeout; it needs the `subagent_join` flag and is rejected inside automations.
- Code Mode shell input has no `background` or `timeout`: by default it runs until exit; with `codemode_shell_timeout` enabled a timeout stops the command and throws (default 10 minutes, max 2 hours).
- Automations have no session to receive completion notices: a timeout stops the command and fails the call without creating a backgroundable Job; persistent shells are likewise rejected in automations.
:::

:::detail Control flow of timeout and backgrounding
```text
ShellTool.start:
  persistent = subagent_join.enabled && ShellPersistent.isMarked(input)
  background = input.background === true || persistent
  stops = background || context.codemode === true
  codeModeTimeout = context.codemode === true && codemode_shell_timeout.enabled

  timeout =
    codeModeTimeout ? min(requested || 10min, 2h)
    : stops         ? (requested ?? 0)                  // background/Code Mode: explicit timeout stops
    :                 min(requested || 2min, 10min)      // foreground: timeout moves to background
  timeoutBackgrounds = !stops && context.automation === undefined

  // prepare hook sets invocation.timeout to 0 (foreground timing handled by the tool) or final (real stop)
  final = persistent ? 0 : prepared.timeout
  invocation.timeout = timeoutBackgrounds ? 0 : final

  startJob(jobs, shell, { sessionID, info, background: persistent, timeout: () => final })
    // the one exception: automation creates no Job

ShellTool.wait:
  if data.background:
     jobs.background(job.id) → notifyWhenDone() → backgroundResult(info, now)
  else:
     race(
       jobs.block({ id: job.id, sessionID }),
       timeout(finalTimeout.value) when timeoutBackgrounds and timeout > 0
     )
     timeout → jobs.background(job.id) → shell.timeout(id, 0)
               → notifyWhenDone() → backgroundResult(info, now, timeout)
     finished → shell.release(info.id) → read final output
```

Key points:

- `startJob` creates a Job with `id = shellID`, `recovery.kind = "shell"` and a `notificationID`; `run` waits for `finished(shell, info)` and hands the final output to `notify` via a `Deferred`. Its `cancel` hook calls `shell.stop(id, "killed")` and releases retention; the interrupt handler leaves the command alone when `handoffPrepared(id)` is true so the next server can take it over.
- `notifyWhenDone` watches on the shell service without depending on the caller's Location lifetime: even if the Location closes, output still reaches the session through a synthetic notice.
- The caller of a backgrounded command only receives a handle (`shellID`, `pid`, `fullOutputPath`, `status: "running"`); the real exit code and output arrive with the completion notice.
- Result wording varies with `backgroundInstruction(wait)` / `backgroundParameter(wait)`: when `wait` is offered (`subagent_join` off and related flags on), the model is told to call `wait` when it has nothing else to do; otherwise it is told to end its response and will be resumed automatically on completion.
- When the user interrupts a foreground call, `cancel` interrupts the command first; if the server is handing off a daemon command it keeps it for the next server to recover the call; otherwise it releases and cancels the Job or stops the shell directly.
:::

## 4. Output capture, truncation and retention

:::card Capture files and retention
- Merged stdout/stderr is written to `<data>/shell/<projectID>/<shellID>.out`; local files are created `0600` and the directory is ensured `0700`.
- Capture files are retained for `RETENTION = 7 days`; memory keeps only the `EXITED_LIMIT = 25` most recent exited processes, and a retained shell does not count against eviction until the caller `release`s it.
- Cleanup runs hourly via `cleanup` (concurrency 8) and skips pipes still running; persistent terminal replay is not in this directory.
:::

:::card Preview truncation: keep half from each end
- Result reads use `tool_output` config `max_lines` (default 2000) and `max_bytes` (default 50 KiB), capped by `MAX_RESULT_BYTES = 64 MiB`.
- Output within limits is read whole once; otherwise only roughly half from the head and half from the tail are read, with a `cutNote` in the middle and the full output file path.
- `Shell.result` performs this head/tail truncation directly (unlike other tool results, which `ToolOutput` saves a full copy for); `truncated: true` accompanies the result.
:::

:::card Secret redaction and result metadata
- With the `env_secrets` flag on, capture reads pass through `redactor`: both streaming `output()` and final `result` redact secret values, keeping window boundaries so half a secret never leaks.
- Result metadata includes `exitCode`, `signal`, `truncated`, `fullOutputPath`, `pid`, `wallTimeSeconds`, etc.
- Empty output yields `(no output, exit code 0)` or `(no output)`; signal exits convert to the shell convention 128 + signal number.
:::

:::detail How output reading and truncation work
Rough flow of `Shell.result` (`packages/core/src/shell.ts`):

```text
limits = config("tool_output") ?? { MAX_LINES: 2000, MAX_BYTES: 50 KiB }
maxBytes = min(limits.max_bytes, MAX_RESULT_BYTES)

written = store.size()
if written <= maxBytes + 3: all = store.read(0, written)
size = when running, written minus any trailing incomplete UTF-8 character; otherwise written
newlines = store.newlines() ?? countNewlines(store, size)

if whole fits both byte and line limits:
    output = redactor.text(whole as UTF-8)
    return { output, truncated: false, ...killed }
else:
    // head: up to ceil(maxBytes/2) bytes and ceil(maxLines/2) lines
    // tail: from size - floor(maxBytes/2), up to floor(maxLines/2) lines
    ends = ToolOutput.keepEnds(head, tail, tailFrom, size, maxBytes, maxLines)
    note = ToolOutput.cutNote(ends, totalLines, `full output saved to ${info.file}`)
    output = non-empty [startText, note, endText] joined by blank lines
    return { output, truncated: true, ...killed }
```

- `keepEnds` cuts on UTF-8 character boundaries; if a cut lands mid-line, `cutNote` writes `part of lines …`; a full note looks like `[lines 1001-2000 of 2640 cut (68 KB); full output saved to /…/sh_….out]`.
- `killed` comes from a signal without an exit code on local spawn, or `Command was killed` when a daemon is lost/stopped; shell status `timeout` makes `output()` return `timeout: true` and prompts the model to raise `timeout`.
- Remote targets read via `createFileStore`, retrying transient file errors at 100/200/400/800ms and staying within `MAX_REMOTE_READ_BYTES = 64 MiB + 3`.
- Cleanup also sweeps remote directories by 7-day retention (at most 250 candidates and 10 seconds per pass), skipping files belonging to running pipes.
:::

## 5. Boundaries with other modules

:::card Three execution planes with distinct jobs
- The shell tool: non-interactive pipe subprocesses producing tool results or background Jobs; no terminal input, sizing or replay.
- Regular PTYs: interactive terminal sessions whose in-memory replay and WebSocket/tickets belong to `server/03-pty`.
- Persistent PTYs / persistent shells: managed by the daemon; `persistent` on the shell tool is only a persistent-shell job marker, distinct from persistent terminals.
:::

:::card Relationship with Job, permissions and context
- Permission requests are generated by `ShellPermissions` and evaluated by `Permission.assert`; denial enters the model-visible tool result as an error.
- Foreground timeout-to-background, `background: true` and persistent shells all use `Job` waiting and notices; completion wakes the session through synthetic messages and the doorbell.
- Only the preview enters context; the full file is kept for 7 days, and the model normally sees just the head/tail preview and note.
:::

:::detail Cross-module map
| Question | Owner | See |
| --- | --- | --- |
| How commands split into subcommands and external-directory requests | Shell parsing and permission engine | [Shell and Permission Engine](open:tools-02-shell-permissions), [Shell Execution](open:tools-03-shell-execution) |
| How foreground waiting moves to background and notices wake sessions | Job lifecycle | [Background Jobs: Job Lifecycle, Notifications and Recovery](open:session-03-background-jobs) |
| How a shell inside a subagent affects reports | Subagent reports and blockers | [Subagents: Dispatch, Background Collaboration and Reports](open:agent-03-subagents) |
| Interactive terminals, persistent terminals and handoff | PTY and daemon | [PTY and Persistent Terminals](open:server-03-pty) |
| Output files, tool output and retention | Data retention | [Background Jobs, Revert, and Data Retention](open:session-02-jobs-revert-retention) |
| `shell` config, `tool_output` limits and flags | Configuration Handbook | [Configuration Handbook](open:config-01-overview) |

- Key constants: `DEFAULT_TIMEOUT_MS = 120000`, `MAX_TIMEOUT_MS = 600000`, `CODEMODE_TIMEOUT_MS = 600000`, `CODEMODE_MAX_TIMEOUT_MS = 7200000`, `STOP_GRACE = 3s`, `INTERRUPT_WAIT = 500ms`, `EXITED_LIMIT = 25`, `RETENTION = 7 days`, `MAX_LINES = 2000`, `MAX_BYTES = 50 KiB`, `MAX_RESULT_BYTES = 64 MiB`.
:::

## 6. Source Index

:::detail Source locations
- Corresponding source: `packages/core/src/tool/plugin/shell.ts`, `packages/core/src/shell.ts`, `packages/core/src/shell/{select,parse,permissions,capture,result}.ts`, `packages/core/src/tool-output.ts`, `packages/core/src/shell-persistent` related schema (`packages/schema/src/shell-persistent.ts`)
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
