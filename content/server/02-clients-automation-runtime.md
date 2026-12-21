---
level: 入门
minutes: 6
summary: CLI 与后台服务、TUI/Desktop、远程机器、自动化与后台能力。
tags: [CLI, TUI, Desktop, 自动化, Machine]
questions:
  - 终端里启动 opencode 时背后发生了什么？
  - TUI 和 Desktop 是什么关系、各自怎么实现？
  - 自动化（定时/事件触发）能做什么？
  - 远程机器、worktree 与持久终端怎么工作？
source: OpenCode v2.6.7 (adc7011828)
---
# 客户端、自动化与运行形态

:::detail 范围与源码依据
> 对应源码：`packages/cli/src/{index,commands/commands}.ts`、`cli/src/commands/handlers/*`、`packages/tui/src/{app.tsx,index.tsx,feature-plugins/*}`、`packages/desktop/ARCHITECTURE.md`、`packages/core/src/{automation,machine,worktree,pty,persistent-pty,push}.ts`、`packages/schema/src/automation.ts`

OpenCode 2.x 默认把能力放在一个**本地后台服务**（`opencode serve --service`）里，终端界面、桌面应用、脚本与自动化都只是连到它的客户端。这种拆分让同一个会话可以同时被 TUI、Desktop 与 HTTP 客户端观察/操作，也为自动化和远程机器提供了统一入口。
:::

## 1. CLI：一个可脚本化的入口

:::card 全局入口与 flag
- 根命令可带目录、继续/会话/提示参数，默认进入 TUI 客户端。
- `--standalone` 启动私有子进程 `serve --stdio --port 0`（随机 Basic 密码 + stdin 租约）；`--server` 连接指定服务（loopback 默认 http，其他主机默认 https）。
- `--auto` 自动批准未被显式拒绝的权限。
:::

:::card 子命令分组
- 服务：`serve` 与 `service` 管理（密码等密钥会脱敏）。
- 会话与模型：`run`、`mini`、`models`、`stats`、`session` 等。
- 认证与集成：`auth`、`pair`、`mcp`、`plugin`、`machine`。
- 调试与互通：`api`、[acp（ACP 协议服务器）](open:server-04-acp)、`debug`、`upgrade`、`uninstall`。
:::

:::card 按需加载
- 命令通过 `Runtime.handlers` 按需动态导入 handler，启动只加载当前命令所需模块。
- 服务发现与拉起逻辑位于客户端与 CLI 的服务配置模块。
:::

:::detail 全局 flag、子命令表与动态导入
`opencode` 根命令本身可以带目录、`-c/--continue`、`-s/--session`、`-p/--prompt` 直接继续会话或发一条提示，默认进入 TUI 客户端；全局 flag 包括：

- `--standalone`：spawn 私有子进程 `opencode serve --stdio --port 0`，写入随机 32 字节 Basic 密码并以 stdin 管道作租约（不连后台服务，也不是进程内服务）；
- `--server <url|host>`：连接指定服务，而不是自动发现的后台服务；
- `--auto`：自动批准未被显式拒绝的权限（隐藏别名 `--yolo` / `--dangerously-skip-permissions`）。

子命令覆盖了运维与集成的全部面：

| 类别 | 命令 |
| --- | --- |
| 服务 | `serve`（含 `--service` 后台模式）、`service start/restart/status/stop/get/set/unset`（密码等密钥用 `service set`，日志中会脱敏） |
| 会话与模型 | `run`（非交互执行）、`mini`、`models`、`stats`、`reload`、`session list/delete/export/import` |
| 认证与集成 | `auth list/login/logout/export/import/switch`、`pair`、`mcp list/add/auth/logout`、`plugin list/add/check/update/remove`、`machine add/list/remove/update` |
| 调试与互操作 | `api`（按 OpenAPI 操作 id 或 `METHOD path` 调服务）、[acp（以 Agent Client Protocol 服务器运行）](open:server-04-acp)、`debug agents/config/heap-dump/paths`、`upgrade`、`uninstall` |

CLI 命令通过 `Runtime.handlers` 按需动态导入具体 handler，启动路径只加载当前命令所需模块；`service.json` 的发现/拉起逻辑在 `packages/client/src/service*.ts` 与 `cli/src/services/service-config.ts`（见 [HTTP API、事件流与 SDK](open:server-01-http-api-events-sdk)）。
:::

## 2. TUI 与 Desktop

:::card TUI
- 基于 `@opentui/solid` 的 Solid 应用，通过 `@opencode/client` 连服务；路由分为 home、session 与 plugin。
- 支持特性插件、Slot、主题 token 与键位配置；`/undo`、`/redo`、`/compact` 等命令最终转为 Core/HTTP 调用。
- 完整架构见 [TUI 架构](open:server-05-tui)。
:::

:::card Desktop
- 独立的 Rust/Rune 工作区，包含原生桌面应用、WebGPU 浏览器版与 Windows 安装引导。
- 按渐进披露分四层：plugins、features、crates、apps；通过 `service.json` 发现本地服务，支持多服务器与远程机器。
- 完整架构见 [Desktop 架构](open:server-06-desktop)。
:::

:::detail TUI 与 Desktop 实现
- **TUI**（`packages/tui`）：基于 `@opentui/solid` 的 Solid 应用，使用 `@opencode/client` 连服务；路由分为 `home`、`session` 与 `plugin`，`feature-plugins` 目录承载 home / prompt / sidebar / system 等特性插件与 storybook 测试条目（仅 `OPENCODE_STORY` 启用）；支持特性插件、Slot、主题 token、键位配置与乐观更新。TUI 中的 `/undo`、`/redo`、`/compact` 等命令最终都转成对 Core/HTTP 的调用（如 `/undo` 调 `revert.stage` 并等待空闲）。详见 [TUI 架构](open:server-05-tui)。
- **Desktop**（`packages/desktop`，OpenCode Rune）：独立的 Rust/Rune 工作区，包含原生桌面应用、WebGPU 浏览器版本与 Windows 安装引导。它按"渐进披露"分四层：`plugins/`（内置 Psychoscript JS 插件，可热重载）、`features/`（互不依赖的 Rust 特性 crate，如 composer-input、files、history、inbox、mcp、review、settings、subagents、terminal-surface、workspace-tools…）、`crates/`（内核/UI 基础、存储、会话时间线 `session-view`、终端、HTTP/SSE 客户端 `opencode-kit`、插件运行时与契约）、`apps/`（desktop / web / installer 等宿主）。它通过 `service.json` 发现本地服务，并支持多服务器与远程机器。详见 [Desktop 架构](open:server-06-desktop)。
:::

## 3. 远程机器与工作区

:::card Machine
- 把另一台已配对电脑抽象成 `Machine`，提供加密传输、多路复用与 worker 协议。
- 工具路径可写成 `gpu:/work/train.py` 在远程机器上解析与执行。
- `machine` 工具负责端口转发，远程路径大小写规则纳入权限评估。
:::

:::card Workspace 与 Worktree
- `workspace` 表记录远端/工作区绑定。
- `worktree` 服务为项目创建受管理的 Git 工作树，支持多分支隔离会话。
:::

:::card PTY 与 Push
- 普通 PTY 是 Location 级内存终端：每终端按 JS 字符串保留约 2 MiB 输出与最近退出 25 个，重连需重新申请 60 秒一次性票据。
- 持久 PTY 由机器级 `opencode-pty` 守护进程管理（2 MiB 字节回放、controller/observer）；只有显式 handoff（120 秒窗口）才能跨服务重启接管。
- `push` 在事件到达时经插件钩子编辑或丢弃后发送通知，并在处理完成后清理；PTY 细节见 [PTY 与持久终端](open:server-03-pty)。
:::

:::detail 远程机器、Workspace/Worktree、PTY 与 Push
- **Machine**（`packages/core/src/machine/*`，`machines` flag）：把另一台已配对电脑抽象成 `Machine`，提供加密传输（Noise / X25519 握手、Iroh 绑定）、多路复用与 worker 协议；工具路径可以写成 `gpu:/work/train.py` 这样在远程机器上解析与执行，`machine` 工具负责端口转发。服务端 `machine.file.*` / `machine.link` / `machine.update` 等 HTTP 接口暴露给客户端；权限评估会把远程机器的路径大小写规则纳入 `Permission.evaluateOptions`（见 [Shell 与权限引擎](open:tools-02-shell-permissions)）。
- **Workspace / Worktree**：`workspace` 表记录远端/工作区绑定；`worktree` 服务为项目创建受管理的 Git 工作树（`Worktree.Service` 校验源目录、目标目录与策略，记录在 `worktree` 表），让一个项目可以同时开多个隔离分支会话。
- **PTY 与持久终端**：`pty` 是 Location 级内存终端服务（每次连接申请 60 秒一次性 `ticket`，`/api/pty` + WebSocket，输出缓冲按 JS 字符串约 2 MiB、退出保留 25 个）；`persistent-pty` 由独立 Rust 守护进程 `opencode-pty` 管理（`/api/experimental/persistent-pty/*`，2 MiB 字节回放、controller/observer、`takeover` 与 20 秒 keepalive），只有在显式 handoff（`.pty-handoff` sidecar / `OPENCODE_PTY_HANDOFF`，120 秒票据窗口）时新服务才能接管仍在运行的终端；未传 `command` 时按会话 Location 解析配置 shell（失败回退 `$SHELL` 体系，v2.6.3 起）；`opencode run` 退出时会以 `quiet` 取消本次启动的**持久 shell 作业**（不是持久 PTY，v2.6.4）。完整职责、票据、守护进程协议与 Shell 工具分界见 [PTY 与持久终端](open:server-03-pty)。
- **Push**：`push` 模块支持向手机等设备发送通知（`push` 插件钩子可在发送前编辑或丢弃通知），`PushWatcher` 随服务启动并订阅总线事件（表单创建、权限请求、会话投递等），在事件到达时经 `push.send` 钩子编辑或丢弃后发送，并在权限已回复、表单已处理或会话归档/删除时清理通知。
:::

## 4. 自动化（Automation）

:::card 触发与调度
- 支持一次性、周期、cron 与 MCP 事件触发；`automations: false` 可整体关闭。
- 通过 KV Leader 租约保证同一时刻只有一个调度实例。
- 支持暂停/恢复/手动触发；错过与过期分别记录状态。
:::

:::card 三类动作
- prompt：投递到现有会话，或每次运行派生不回报父会话的子会话。
- code：受限 Code Mode 脚本，无模型调用、无 fetch，32 KB 输出上限。
- shell：直接运行固定命令，不经过模型。
:::

:::card 权限与超时约束
- `timeout` 仅对 code / shell 动作生效，超时会被停止并记为 `failed`。
- 脚本内静态 `tools.<path>(...)` 调用在创建时一次性做权限校验。
- 自动化在无人值守上下文运行，`ask` 权限必须由 `Unattended` 规则结算。
:::

:::detail 自动化类型定义、调度、动作与权限
`packages/core/src/automation.ts` + `packages/schema/src/automation.ts` 让项目可以按计划或事件自动执行动作；配置 `automations: false` 可整体关闭（默认开启）。

```ts
type Info = {
  id: "aut_…"
  name: string
  projectID / directory
  trigger:
    | { type: "at", at: string, tz?: string }         // 一次性：时刻 / 本地时间 / "in 10 minutes"
    | { type: "every", every: string, tz?: string }   // 周期："1 hour"
    | { type: "cron", cron: string, tz?: string }     // cron 表达式
    | { type: "event", server, event, args? }         // 已连接 MCP 服务器推送的事件
  action:
    | { type: "prompt", prompt, to: Target }          // 发给现有会话，或派生 subagent 子会话（创建输入里 to 可省略，默认发给创建者）
    | { type: "code", code, args? }                   // 受限 Code Mode 脚本（无模型调用、无 fetch）
    | { type: "shell", command }                      // 固定 shell 命令
  status: "active" | "paused" | "done"
  nextDueAt?, runCount, lastRunAt?, lastOutcome?: "fired" | "late" | "skipped" | "disabled" | "failed" | "expired"
  timeout?, state?: Json, expires?
}
```

- **触发与调度**：`Automation` 服务通过 `LeaderLease`（KV 租约）保证同一时刻只有一个服务实例在调度；支持 `pause` / `resume` / `run` 手动触发；到期但错过的运行记为 `late`/`skipped`，过期记为 `expired`。
- **Prompt 动作**：`to.session` 把提示词投递到指定会话；`to.subagent` 每次运行创建一个子会话，ID 由 `runSessionID(id, run) = ses_<automationID>_<run>` 决定（重试采用同一子会话），这类运行会话（`isRunSession`，前缀 `ses_aut_`）完成时不向父会话回报、也不唤醒父会话。
- **Code 动作**：在一个受限的 Code Mode 运行时里执行脚本（无模型、无 `fetch`，有 32 KB 输出上限），脚本里静态写出的 `tools.<path>(...)` 调用在创建自动化时一次性通过权限校验（以无人值守模式运行，见 [Shell 与权限引擎](open:tools-02-shell-permissions)）；脚本接收 `{ state, now, runs, args }`（事件触发还有 `event`），可返回新的 `state`、`done: true` 与最多一次 `send`（向创建会话发消息，或派生不回报的子代理）。
- **Shell 动作**：直接运行固定命令，不经过模型；`timeout` 只对 code / shell 动作生效，超时会被停止并记为 `failed`。
- **定时与权限**：自动化在无人值守上下文运行，`ask` 类权限请求必须由 `Unattended` 规则结算，否则直接拒绝（见权限章节）。自动化也会随项目移动而迁移 `project_id`（见事件投影中的 `Worktree.Event.Resolved` 处理）。
:::

## 5. 一条请求经过的客户端路径

:::card 请求路径与分层定位
- TUI/Desktop/CLI 经 HTTP 连本地或远程后台服务，Core 服务图在服务内部。
- `run`/`api`/SDK 走同一 HTTP API 与 `/api/event`；自动化在服务内部直接调用。
- 排查按层定位：客户端 → 协议/鉴权 → Core。
:::

:::detail 一条请求经过的客户端路径
```text
用户
  ├─ TUI / Desktop / CLI ──HTTP──▶ opencode serve (本地或远程后台服务)
  │                                  └─ Core 服务图（Session / Agent / Tool / Provider / …）
  ├─ opencode run / api / SDK ─────▶ 同一个 HTTP API 与 /api/event 事件流
  └─ Automation（定时/事件） ───────▶ 在服务内部直接调用 Session / Code Mode / Shell
```

因此排查问题时可以按这条链路分层定位：客户端问题看 TUI/Desktop 或 HTTP 客户端；协议与鉴权问题看 `server/` 与 `protocol/`；会话、工具、模型、上下文问题都在 Core 里——对应本页与其它模块的章节。
:::

## 6. 源码索引

:::detail 源码位置
- 对应源码：`packages/cli/src/{index,commands/commands}.ts`、`cli/src/commands/handlers/*`、`packages/tui/src/{app.tsx,index.tsx,feature-plugins/*}`、`packages/desktop/ARCHITECTURE.md`、`packages/core/src/{automation,machine,worktree,pty,persistent-pty,push}.ts`、`packages/schema/src/automation.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
