---
level: 深入
minutes: 8
summary: Shell 工具的非交互执行面、权限请求生成、超时与后台化、输出捕获截断与保留。
tags: [Shell, 权限, 后台任务, 输出捕获, 超时]
questions:
  - Shell 工具和 PTY 到底差在哪，它怎样启动一条命令？
  - 一次 Shell 调用如何生成权限请求，无法解析的命令怎么办？
  - 前台超时、background: true 与持久 Shell 的后台化有什么区别？
  - 超长输出如何截断、完整内容存在哪里、保留多久？
source: OpenCode v2.6.7 (adc7011828)
---
# Shell 执行：解析、权限、后台化与输出

:::detail 范围与源码依据
> 对应源码：`packages/core/src/tool/plugin/shell.ts`、`core/shell.ts`、`shell/{select,parse,permissions,capture,result}.ts`、`tool-output.ts`、`schema/src/shell-persistent.ts`

[Shell 与权限引擎](open:tools-02-shell-permissions) 解释了规则如何求值与审批流；本章沿着 `shell` 工具的一次调用往下走：启动前做什么、命令怎样变成权限请求、前台等待何时转入后台、超长输出如何截断并落盘，以及它和 PTY / 持久终端的边界。
:::

## 1. Shell 工具与执行面

:::card 非交互 pipe，不是 PTY
- Shell 工具启动的是非交互命令：stdout/stderr 合并写入捕获文件，stdin 设为 `ignore`，没有终端模拟与窗口尺寸。
- 交互式终端、持久 PTY 与守护进程 handoff 见 [PTY 与持久终端](open:server-03-pty)；两者共用“非交互环境默认值”与部分进程管理常量，但不是同一条通道。
- Shell 工具的 `persistent: true` 是持久 Shell 作业标记（`ShellPersistent`），不是持久 PTY；它需要 `subagent_join` flag，不能从自动化里启动。
:::

:::card 启动前：目录、Shell 与环境
- 先解析工作目录并校验是目录；配对远程机器跳过启动前的额外 stat，等启动失败时再校验。
- Shell 选择：Shell 工具用 `priority: "compat"`（过滤 fish / nu），交互式 PTY 用 `priority: "config"`；`shell` 配置优先，否则读取 `/etc/shells` 或平台默认。
- 环境由 Location / Session 环境加上注入变量组成：`AGENT=1`、`OPENCODE=1`、`AI_AGENT ||= opencode`、`OPENCODE_SESSION_ID`，以及已安装 ripgrep 的路径。
:::

:::card 非交互环境默认值
- `NON_INTERACTIVE_ENV` 注入 `TERM=dumb`、`NO_COLOR=1`、`COLORTERM=""`、`PAGER=cat`、`GIT_PAGER=cat`、`GH_PAGER=cat`。
- 还注入 `GIT_TERMINAL_PROMPT=0`、`GIT_EDITOR=false`、`GIT_SEQUENCE_EDITOR=false`、`DEBIAN_FRONTEND=noninteractive`、`CARGO_TERM_PROGRESS_WHEN=never`、`PIP_NO_INPUT=1`、`PIP_PROGRESS_BAR=off`、`OPENCODE_TERMINAL=1`。
- 目的是避免分页器、交互提示、ANSI 颜色与进度条把非交互命令挂住或污染输出。
:::

:::detail Shell 创建、钩子与进程启动
`Shell.create`（`packages/core/src/shell.ts`）接收命令、cwd、超时、环境与元数据，随后：

```text
invocation = { command, cwd, timeout, shell, env: { ...baseEnv, ...NON_INTERACTIVE_ENV } }
trigger("shell", "create.before", invocation)       // 插件可改命令、cwd、timeout、env
before(invocation)                                  // Shell 工具在这里附加权限与变量
if local: invocation.cwd = path.resolve(cwdBase, invocation.cwd)

id = Shell.ID.ascending()
storagePath = local ? <data>/shell/<projectID>/<id>.out
                    : remoteStoragePath(target, cwd, projectID, id)
args = ShellSelect.args(invocation.shell, invocation.command)
```

- `opencode · shell` 的 `prepare` 在 `before` 回调中设置 `AGENT`、`OPENCODE`、`AI_AGENT`、`OPENCODE_SESSION_ID`，若 ripgrep 已安装则把它所在目录追加到 `PATH`（已存在的 `rg` 仍然优先）。
- `shell` 参数由 `compatibleShell = shellSelect.resolve({ priority: "compat" })` 解析；`ShellSelect` 更新时工具注册会刷新描述里的 shell 名称。
- 本地目标优先交给进程守护进程的 `createPipe`（同机且 daemon 可用时），否则在服务进程里 spawn。spawn 使用 `stdin: "ignore"`，非 Windows 平台 `detached: true`，并设置 `forceKillAfter` 为 `STOP_GRACE`（3 秒）。
- 本地命令的输出由 `createLocalCapture` 直接写入 `<data>/shell/<projectID>/<shellID>.out`（创建时 mode `0600`，目录确保 `0700`）；远程命令由目标环境自己写文件，并用 `EnvironmentPath` 给跨环境路径加前缀。终端状态只在捕获输出完整关闭后报告。
- `Shell.stop` 先发送 SIGTERM，3 秒后升级 SIGKILL；用户中断工具调用时，`cancelled()` 最多等 `INTERRUPT_WAIT = 500ms` 读回已产生的输出，再把调用结算为中断错误。
:::

## 2. 从命令到权限请求：扫描与不可解析分支

:::card 扫描生成两类权限请求
- `ShellPermissions.requests` 调 `ShellParse.scan(command, program, cwd, { home, path })`，先拆子命令，再把目录参数解析为同一机器上的绝对路径。
- 项目外目录生成 `external_directory` 请求；可解析出子命令时生成 `shell` 请求，每个子命令带自己的 `resource` 与可保存前缀 `save`。
- `once: true`（工具的一次性模式）会清空所有请求的 `save`，因此不能 “Allow always”；请求随后由 Shell 工具逐个 `permission.assert`。
:::

:::card 无法解析的命令
- 解析失败时，如果当前策略里存在任何 `shell` 的 deny 规则，直接抛 `UnverifiableError`，不启动命令。
- 否则生成两个请求：`external_directory: *` 与原始命令 `shell: <command>`；两者 `save` 都是 `undefined`，永远不能保存为 “Always”。
- 扫描失败原因会放进请求元数据，便于 UI/日志解释是哪类动态结构导致无法静态验证。
:::

:::card 权限失败如何影响调用
- 被拒绝时抛 `ToolFailure`（权限错误原样进入工具结果），命令不会 spawn；带反馈的拒绝以 `CorrectedError` 交还给 Step。
- 权限检查发生在 `shell.create` 的 `prepare` 回调里，因此在慢命令启动前完成；用户中断也会在权限等待期间立刻结束调用。
- 规则优先级、保存授权与托管策略仍由权限引擎决定，见 [Shell 与权限引擎](open:tools-02-shell-permissions)。
:::

:::detail `requests()` 的返回形状与示例
```ts
// 可解析命令：
[
  { action: "external_directory", resources: ["/work/shared"], save: ["/work/shared/*"] }, // 仅当有项目外目录
  { action: "shell",
    resources: ["rm -rf dist", "npm run build"],
    save: ["rm -rf dist*", "npm run build*"] } // 每个子命令一项；once 时 save 全部为 undefined
]

// 不可解析且没有 shell deny 规则：
[
  { action: "external_directory", resources: ["*"], save: undefined },
  { action: "shell", resources: ["echo $(cat .env)"], save: undefined,
    metadata: { reason: "…" } }
]

// 不可解析但存在任意 shell deny 规则：
throw UnverifiableError("Portable shell scanner cannot analyze command: …")
```

- `parsed.commands` 为空会回退为整条原始命令；`input.once` 为真同样强制 `save: undefined`，并保证至少生成一个 shell 请求。
- 目录解析使用 `access.resolve({ path: directory, base: target, kind: "directory" })`，由 `FileAccess.externalDirectoryRequest([target, ...directories])` 决定是否需要外部目录请求；若解析出的目录都在项目内，请求列表里不会出现 `external_directory`。
- 配对远程机器的权限判断仍使用同一套资源字符串；`permission.assert` 返回后 `prepare` 才返回最终 cwd / target，随后才创建 Shell 并启动。
- 不可解析的原因来自 `ShellParse.scan`（命令替换、复合命令、动态命令名、heredoc、动态执行等）；只要策略里存在任何 `shell` deny 规则，就无法保证命令不违反它，因此直接拒绝。
:::

## 3. 超时、后台化与等待语义

:::card 前台等待与默认超时
- 默认前台等待 `DEFAULT_TIMEOUT_MS = 120000`（2 分钟），可通过 `timeout` 调整，前台等待上限 `MAX_TIMEOUT_MS = 600000`（10 分钟）。
- 前台超时不会杀命令：超时后 `jobs.background(job.id)` 把任务转入后台，清除 Shell 自身的超时定时器，并返回带超时说明的后台结果。
- 这要求任务有 Job 包装（`startJob`），且在 `timeoutBackgrounds` 为真时实现“等待 → 转入后台”的竞速。
:::

:::card `background: true` 与显式超时
- `background: true` 立即返回：工具先 `jobs.background(job.id)`，再注册 `notifyWhenDone`，结果包含 `shellID`、PID、输出文件路径与“不要轮询”的提示。
- 在后台模式下，显式 `timeout`（毫秒）会真正停止命令，而不是再把它转入后台；不传 timeout 则不设超时。
- 超时或停止后命令仍留在可观察的注册表与输出文件里，直到保留策略清理。
:::

:::card 持久 Shell、Code Mode 与自动化
- `persistent: true` 的持久 Shell 标记隐含后台运行，且没有超时；需要 `subagent_join` flag，自动化里禁止启动。
- Code Mode 的 Shell 输入没有 `background` / `timeout`：默认一直运行到退出；开启 `codemode_shell_timeout` 后超时会停止命令并让调用抛错（默认 10 分钟，最大 2 小时）。
- 自动化没有接收完成通知的会话：命令超时会停止并使调用失败，不创建可转入后台的 Job；持久 Shell 同样不能在自动化中启动。
:::

:::detail 超时与后台化的控制流
```text
ShellTool.start:
  persistent = subagent_join.enabled && ShellPersistent.isMarked(input)
  background = input.background === true || persistent
  stops = background || context.codemode === true
  codeModeTimeout = context.codemode === true && codemode_shell_timeout.enabled

  timeout =
    codeModeTimeout ? min(requested || 10min, 2h)
    : stops         ? (requested ?? 0)                  // 后台/Code Mode：显式 timeout 会停止命令
    :                 min(requested || 2min, 10min)      // 前台：超时后转后台
  timeoutBackgrounds = !stops && context.automation === undefined

  // prepare 钩子把 invocation.timeout 设为 0（前台由工具自己计超时）或 final（真正停止）
  final = persistent ? 0 : prepared.timeout
  invocation.timeout = timeoutBackgrounds ? 0 : final

  startJob(jobs, shell, { sessionID, info, background: persistent, timeout: () => final })
    // 唯一的例外：自动化不创建 Job

ShellTool.wait:
  if data.background:
     jobs.background(job.id) → notifyWhenDone() → backgroundResult(info, now)
  else:
     race(
       jobs.block({ id: job.id, sessionID }),
       timeout(finalTimeout.value) 当 timeoutBackgrounds 且 timeout > 0
     )
     超时 → jobs.background(job.id) → shell.timeout(id, 0)
            → notifyWhenDone() → backgroundResult(info, now, timeout)
     完成 → shell.release(info.id) → 读取最终输出
```

要点：

- `startJob` 用 `id = shellID`、`recovery.kind = "shell"`、`notificationID` 创建 Job；`run` 等待 `finished(shell, info)` 并用 `Deferred` 把最终输出交给 `notify`。`cancel` 钩子会 `shell.stop(id, "killed")` 并释放保留；中断处理器在 `handoffPrepared(id)` 为真时不杀命令，以便下一服务接管。
- `notifyWhenDone` 在 shell 服务上 `watch`，不依赖调用方 Location 的生命周期：即使 Location 关闭，输出仍会通过合成通知送回会话。
- 后台模式下调用方收到的结果只是“已在后台运行”的句柄（`shellID`、`pid`、`fullOutputPath`、`status: "running"`），真正的退出码与输出会在完成通知里返回。
- 结果提示会随 `backgroundInstruction(wait)` / `backgroundParameter(wait)` 变化：`wait` 工具可用时（`subagent_join` 关闭且相关 flag 开启）提示模型“没别的事就调用 wait”，否则要求“没别的事就结束回答，完成时会自动恢复你”。
- 用户中断前台调用时，`cancel` 先中断命令；若服务正在 handoff 守护进程命令则保留它，让下一服务恢复调用；否则释放并取消 Job 或直接停止 Shell。
:::

## 4. 输出捕获、截断与保留

:::card 捕获文件与保留
- 输出合并 stdout/stderr 写入 `<data>/shell/<projectID>/<shellID>.out`；本地文件创建即 `0600`，目录确保 `0700`。
- 输出捕获文件保留 `RETENTION = 7 天`；内存只保留最近退出的 `EXITED_LIMIT = 25` 个进程，且被调用方 `release` 前不计入驱逐。
- 清理由每小时一次的 `cleanup`（并发 8）执行，跳过仍在运行的 pipe；持久终端回放不在这个目录。
:::

:::card 预览截断：首尾各保留一半
- 结果读取使用 `tool_output` 配置的 `max_lines`（默认 2000）与 `max_bytes`（默认 50 KiB），并以 `MAX_RESULT_BYTES = 64 MiB` 为硬上限。
- 输出不超过限制时整段读取；超过时只读头部约一半与尾部约一半，中间插入 `cutNote`，并给出完整输出文件路径。
- `Shell.result` 直接执行这套首尾截断（不像其他工具结果那样再由 `ToolOutput` 另存一份完整预览）；`truncated: true` 会随结果返回。
:::

:::card 环境密钥脱敏与结果元数据
- 开启 `env_secrets` flag 时，捕获读取经过 `redactor`：运行时 `output()` 与最终 `result` 都会对密钥值脱敏，并保留窗口边界避免半个密钥泄漏。
- 结果元数据包含 `exitCode`、`signal`、`truncated`、`fullOutputPath`、`pid`、`wallTimeSeconds` 等字段。
- 命令没有输出时给出 `(no output, exit code 0)` 或 `(no output)`；被信号结束时按 shell 约定换算 128 + 信号编号。
:::

:::detail 输出读取与截断实现细节
`Shell.result`（`packages/core/src/shell.ts`）大致流程：

```text
limits = config("tool_output") ?? { MAX_LINES: 2000, MAX_BYTES: 50 KiB }
maxBytes = min(limits.max_bytes, MAX_RESULT_BYTES)

written = store.size()
if written <= maxBytes + 3: all = store.read(0, written)
size = 正在运行时去掉末尾不完整 UTF-8 字符后的字节数，否则 written
newlines = store.newlines() ?? countNewlines(store, size)

if whole 长度与行数都在限制内:
    output = redactor.text(whole 文本)
    return { output, truncated: false, ...killed }
else:
    // 头：最多 ceil(maxBytes/2) 字节、ceil(maxLines/2) 行
    // 尾：从 size - floor(maxBytes/2) 起，最多 floor(maxLines/2) 行
    ends = ToolOutput.keepEnds(head, tail, tailFrom, size, maxBytes, maxLines)
    note = ToolOutput.cutNote(ends, totalLines, `full output saved to ${info.file}`)
    output = [startText, note, endText] 过滤空串后以空行连接
    return { output, truncated: true, ...killed }
```

- `keepEnds` 会在 UTF-8 字符边界切割；如果切割落在行中间，`cutNote` 会写 `part of lines …`；完整提示形如 `[lines 1001-2000 of 2640 cut (68 KB); full output saved to /…/sh_….out]`。
- `killed` 来源：本地 spawn 捕获到信号但没有退出码时由错误原因给出；进程守护进程失联/停止时是 `Command was killed`；shell 状态变成 `timeout` 时 `output()` 返回 `timeout: true` 并按超时重试提示模型调大 `timeout`。
- 远程目标由 `createFileStore` 读取；遇到 transient 文件错误时按 100/200/400/800ms 重试，且不会超过 `MAX_REMOTE_READ_BYTES = 64 MiB + 3`。
- 输出清理同样按 7 天扫描远程目录（每次最多 250 个候选、10 秒超时），并跳过正在运行的 pipe 对应文件。
:::

## 5. 与其他模块的边界

:::card 三条执行面各司其职
- Shell 工具：非交互 pipe 子进程，产出工具结果或后台 Job，不提供终端输入、尺寸、重放。
- 普通 PTY：交互式终端会话，内存回放与 WebSocket/票据属于 `server/03-pty`。
- 持久 PTY / 持久 Shell：由守护进程管理；Shell 工具的 `persistent` 只是持久 Shell 作业标记，与持久终端不同。
:::

:::card 与 Job、权限、上下文的关系
- 权限请求由 `ShellPermissions` 生成、`Permission.assert` 求值；拒绝会作为工具错误进入模型可见结果。
- 前台超时转后台、`background: true`、持久 Shell 都通过 `Job` 等待与通知；完成后由合成消息与 doorbell 唤醒会话。
- 超大输出的预览进入上下文；完整文件保留 7 天，模型默认只看到截断后的首尾与提示。
:::

:::detail 跨模块对照
| 问题 | 归属 | 详见 |
| --- | --- | --- |
| 命令如何拆分子命令与外部目录请求 | Shell 解析与权限引擎 | [Shell 与权限引擎](open:tools-02-shell-permissions)、[Shell 执行](open:tools-03-shell-execution) |
| 前台等待如何转入后台、通知怎样唤醒 | Job 生命周期 | [后台任务：Job 生命周期、通知与恢复](open:session-03-background-jobs) |
| 子代理里的 Shell 如何影响回报 | 子代理回报与阻挡项 | [子代理：派发、后台协作与回报](open:agent-03-subagents) |
| 交互式终端、持久终端与 handoff | PTY 与守护进程 | [PTY 与持久终端](open:server-03-pty) |
| 输出文件、工具输出与保留策略 | 数据保留 | [后台任务、回退与数据保留](open:session-02-jobs-revert-retention) |
| `shell` 配置、`tool_output` 限额与 flags | 配置手册 | [配置手册](open:config-01-overview) |

- 关键常量：`DEFAULT_TIMEOUT_MS = 120000`、`MAX_TIMEOUT_MS = 600000`、`CODEMODE_TIMEOUT_MS = 600000`、`CODEMODE_MAX_TIMEOUT_MS = 7200000`、`STOP_GRACE = 3s`、`INTERRUPT_WAIT = 500ms`、`EXITED_LIMIT = 25`、`RETENTION = 7 days`、`MAX_LINES = 2000`、`MAX_BYTES = 50 KiB`、`MAX_RESULT_BYTES = 64 MiB`。
:::

## 6. 源码索引

:::detail 源码位置
- 对应源码：`packages/core/src/tool/plugin/shell.ts`、`packages/core/src/shell.ts`、`packages/core/src/shell/{select,parse,permissions,capture,result}.ts`、`packages/core/src/tool-output.ts`、`packages/core/src/shell-persistent` 相关 schema（`packages/schema/src/shell-persistent.ts`）
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
