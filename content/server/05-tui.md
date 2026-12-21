---
level: 进阶
minutes: 12
summary: TUI 是 SolidJS + OpenTUI 的独立客户端进程：三种服务连接形态、30 多个 Provider 的运行时树、home/session/plugin 路由与会话标签、Server 驱动的事件同步与乐观更新、插件 Slot 体系和终端/编辑器集成。
tags: [TUI, Solid, OpenTUI, 客户端, 插件]
questions:
  - TUI 启动时如何选择后台服务、standalone 子进程或 --server，各自生命周期是什么？
  - Provider 树、路由、会话标签页和响应式布局如何组织？
  - 数据层如何通过 SSE 与乐观更新同步会话，并支持哪些占位交互？
  - TUI 插件、Slot、内置功能插件与 Server 插件如何区分与组合？
source: OpenCode v2.6.7 (adc7011828)
---
# TUI 架构：Solid + OpenTUI 的终端客户端

:::detail 范围与源码依据
> 对应源码：`packages/cli/src/commands/{commands.ts,handlers/default.ts}`、`packages/cli/src/services/{server-connection.ts,standalone.ts,update-preflight.tsx}`、`packages/cli/src/session-target.ts`、`packages/tui/src/{index.tsx,app.tsx,runtime.tsx}`、`packages/tui/src/context/*`、`packages/tui/src/component/*`、`packages/tui/src/routes/*`、`packages/tui/src/feature-plugins/*`、`packages/tui/src/plugin/*`、`packages/tui/src/config/*`、`packages/client/src/solid/{connection.ts,data.ts,pty.ts}`、`packages/plugin/src/tui/context.ts`

TUI 是一个独立的 **SolidJS + OpenTUI 终端客户端进程**：CLI 的 `default` handler 解析服务连接后动态导入 `@opencode/tui` 的 `run()`；TUI 自身只通过 `@opencode/client` 的 HTTP/SSE 接口访问服务，不直接持有 Core 服务图。本章展开它的启动、Provider 树、路由与标签、键位、数据同步、交互流、插件 Slot、终端/编辑器集成与性能边界。
:::

## 1. 定位、入口与启动路径

:::card TUI 是服务客户端，不是内核
- SolidJS + OpenTUI（`@opentui/solid` + `@opentui/core`）应用；所有业务状态经 `@opencode/client` 的 HTTP/SSE API 读写。
- `/undo`、`/redo`、`/compact` 等命令最终都转成对服务端 API 的调用，状态与历史由 Core/服务端统一负责。
- 单 endpoint 客户端：一次进程只连一个服务；多服务器切换在 Desktop/Rust 侧，TUI 通过多个进程或不同 `--server` 分别连接。
:::

:::card 三种服务连接形态
- **默认后台 service**：`ServerConnection.resolve` 发现/启动/替换 `opencode serve --service`；版本不匹配时有 `UpdatePreflight` 过渡界面。
- **`--standalone`**：spawn 独立子进程 `opencode serve --stdio --port 0`，随机 32 字节 Basic 密码 + stdin 管道租约；**不是进程内服务**。
- **`--server <url|host>`**：显式连接本地或远端服务；loopback 默认 `http://`，其他裸主机默认 `https://`；5 秒健康检查，版本不一致只警告、不接管服务生命周期。
:::

:::card 启动与退出生命周期
- `default` handler：处理目录参数 → `UpdatePreflight` → `ServerConnection.resolve({ mismatch: "replace" })` → 解析 `--session` 是继续还是新建 → 启动 10 分钟更新检查 → 动态导入 TUI 并 `run()`。
- `run()`：读取并解析配置 → `api.file.list` / `api.location.get` 确定 Location → 创建 renderer/clipboard/退出 latch → 渲染 Provider 树 → 等 `destroy` 后打印 epilogue。
- 启动覆盖层：`StartupLoading`（>500ms 显示，保持到 3000ms）、`Reconnecting`（connecting 5s / reconnecting 1s 后显示）、`MigrationOverlay`（每秒轮询 v1 迁移状态，瞬态错误最多 30 次重试）。
:::

:::detail CLI 启动链、连接模式与 renderer 细节
- **根命令参数**（`commands.ts`）：可选 `directory`（存在且是目录时 `process.chdir()`）、`-c/--continue`、`-s/--session <id>`、`-p/--prompt <text>`、全局 `--standalone`、`--server <url|host>`、`--auto`（隐藏别名 `--yolo` / `--dangerously-skip-permissions`）、`--print-logs`；`--server` 与 `--standalone` 互斥。`packages/tui/src/context/args.tsx` 的 `Args` 还支持 `model` / `agent` / `fork`，但 v2.6.7 的根 CLI `default` handler 只转发 `continue`、`sessionID`、`newSessionID`、`prompt`、`auto`，根命令 spec 没有 `--fork/--model/--agent`（这些在 `run`/`mini` 子命令）。
- **`default.ts` 顺序**：处理目录并 `chdir` → 创建 `UpdatePreflight` → `ServerConnection.resolve({ server, standalone, mismatch: "replace", onStart })` → `findSession()` 判断 `--session` 是已有会话（`args.sessionID`）还是用该 ID 新建（`args.newSessionID`）→ 每 10 分钟后台更新检查并连接 `Updater`/`Config`/`Npm` → 动态 `import("@opencode/tui")` → `run({ app, server, args, config, updater, packages, environment, terminalHandoff, log })`；`terminalHandoff: () => preflight.finish()` 允许 TUI 复用 preflight 的 renderer，首帧后 `handoff.complete()`。
- **三种连接模式对照**：

| 模式 | 解析位置 | 实际行为 | TUI 侧特征 |
| --- | --- | --- | --- |
| 默认后台 service | `server-connection.ts` | `Service.ensure()` 发现/启动/替换 `opencode serve --service`；`mismatch: "replace"`；版本不一致走 `UpdatePreflight` | `local=true`；有 `service.reconnect/restart`；无 remote 标记 |
| `--standalone`（或 `service.json.disabled=true`） | `standalone.ts` | `ChildProcess.make(selfCommand(), ["serve","--stdio","--port","0"])`；随机 32 字节 base64url 密码写入 `OPENCODE_PASSWORD`；stdin 管道作所有权租约（EOF 即退出）；stdout 首行 `{url}` | `local=true`；无 `service`/`restart`；无跨重启托管 |
| `--server <url\|host>` | `server-connection.ts` | `inferServerURL()`：仅 loopback 用 `http://`，其他主机默认 `https://`；有 `OPENCODE_PASSWORD` 加 Basic；`server.info()` 5s 健康检查；版本不一致只警告 | `local=false`；无 `service`；`storageKey = sha256(origin+path)`（除非命中已登记 service）；不传终端环境变量；`updater.remote=true` |

- **TUI 启动 `run()` 细节**（`app.tsx`）：先 `Config.Service.get()` 再 `Config.resolve(..., { terminalSuspend: process.platform !== "win32" })`；先 `api.file.list({ location: { directory: process.cwd() } })` 取 Location，失败回退 `api.location.get()`；`localPluginDirectories(process.cwd(), global.config)` 解析本地插件目录；`mediaDirectory = path.join(global.cache, "media")`；若 `input.server.service` 存在则封装 `reconnect`（重新 `Service.ensure()` 并重建 client）与 `restart`；创建 renderer/clipboard/退出 latch/finalizers 并处理 `SIGHUP`；等待 renderer `destroy` 后输出错误与 epilogue。
- **Renderer 配置**：`externalOutputMode: "passthrough"`、`targetFps: 60`、`exitOnCtrlC: false`、`useKittyKeyboard: {}`、`autoFocus: false`、`openConsoleOnError: false`、`useMouse: config.mouse`（默认 true）、`environment` 在 `XDG_RUNTIME_DIR` 存在时设 `{ TMPDIR }`；`OPENCODE_DRIVE` 时改用 `@opencode/simulation/frontend` 的 `Drive` 替代真实 renderer。终端标题受 `config.terminal.title ?? true` 控制：home 为 `OpenCode`，session 经 `isFallbackTitle` 过滤并最长 40 字符截为 `OC | ...`，plugin 路由为 `OC | <name>`。`useTerminalDimensions()` 为每个 renderer 共享单个 resize 监听器。
- **覆盖层与 handoff**：`StartupLoading` 在未就绪 >500ms 才显示、`ready` 后至少保持到 3000ms，文案随插件/会话加载与收尾切换（`OPENCODE_FAST_BOOT` 可跳过）；`Reconnecting` 在全屏半透明遮罩（`zIndex=10000`）显示，有 `restart` 时文案为 `Restarting service…`，否则 `Connection lost…`；`MigrationOverlay` 默认 1 秒间隔轮询 `client.api.experimental.migration.v1.status()`，`Transport`/5xx 瞬态错误最多重试 30 次，`running` 显示进度、`error` 弹 toast；`UpdatePreflight` 是 CLI 侧 split-footer 三阶段过渡页（`Keeping your session safe` → `Starting the new background service` → `Loading OpenCode`）。
- 关联章节：[客户端、自动化与运行形态](open:server-02-clients-automation-runtime)、[HTTP API、事件流与 SDK](open:server-01-http-api-events-sdk)、[Desktop 架构](open:server-06-desktop)。
:::

## 2. 运行时骨架与 Provider 树

:::card Provider 链就是依赖与生命周期顺序
- `app.tsx` 用 30 多个 Provider 嵌套：外层是日志/退出/路径/存储/生命周期/平台环境，中层是 client/data/location/permission/tabs/terminals，内层是主题/本地选择/对话框/提示/面板/媒体/插件。
- 外层 Provider 先建立连接与持久状态，内层 Provider 再订阅它们；插件 Provider 位于最内层，包裹应用根节点与全局 Slot。
:::

:::card 核心状态分层
- `ClientProvider` 持有连接、事件总线、API、`persistentPty`、媒体缓存与 `restart`；`DataProvider` 用 `@opencode/client/solid` 的 `createData()` 建立响应式投影 store。
- `LocationProvider` 管理当前目录/工作区目标；`SessionTabsProvider` 管理标签页、未读与 attention；`SessionTerminalsProvider` 管理每会话终端；`LocalProvider` 管理 Agent/模型/变体选择与最近/收藏。
- `ConfigProvider` 负责 TUI 配置热重载与写回；`ThemeProvider` 负责主题与终端调色板；`PromptStash/History/Frecency` 负责草稿、历史与最近访问。
:::

:::card 存储与启动环境开关
- 持久存储位于 `<state>/<channel>/tui/<key>[-<serverKey>].json`，用文件锁 + 原子写 + 目录 watch（50ms 合并）在多个 TUI 实例间同步；memory store 仅进程内存在。
- 常见 key：`layout`、`tabs`、`session-terminal-selection`、`system-theme`、`update-notifications`、`go-upsell`、`plugin.<id>.<key>`；本地模型的 `model.json` / `session.json` 位于 `<state>`。
- 环境开关：`OPENCODE_STORY` 打开 Storybook 路由，`OPENCODE_ROUTE` 用 JSON 指定初始路由，`OPENCODE_FAST_BOOT` 跳过初始加载覆盖层。
:::

:::detail Provider 职责、存储机制与默认值
| Provider | 文件（`packages/tui/src/`） | 职责/状态 |
| --- | --- | --- |
| `LogProvider` / `ExitProvider` / `EpilogueProvider` | `context/log.tsx`、`context/exit.tsx`、`context/epilogue.tsx` | 结构化日志；退出回调；退出后的会话/版本提示 |
| `TuiApp/TuiPaths/TuiLifecycle/TuiTerminalEnvironment/TuiStartup` | `context/runtime.tsx` | 应用名/版本/channel/highlights；`cwd/home/state/worktree`；初始路由与 fast boot；平台/终端环境；finalizer 注册 |
| `StorageProvider` | `context/storage.tsx` | JSON 持久 store + 内存 store；文件锁、原子写、目录 watch 热同步 |
| `ClipboardProvider` / `ArgsProvider` | `context/clipboard.tsx`、`context/args.tsx` | 系统剪贴板读写；启动参数与一次性 `takePrompt()` / `takeNewSessionID()` |
| `ConfigProvider` / `Keymap.Provider` / `ToastProvider` | `config/index.tsx`、`context/keymap.tsx`、`ui/toast.tsx` | 配置热重载与 `update()` 写回；OpenTUI keymap 实例、层与模式栈；toast 队列 |
| `RouteProvider` / `ClientProvider` / `PermissionProvider` | `context/route.tsx`、`context/client.tsx`、`context/permission.tsx` | home/session/plugin 路由；API/事件/连接/persistentPty/media/restart；权限模式（`args.auto` → `autoaccept`，否则 `config.session.permissions`） |
| `DataProvider` / `LocationProvider` | `context/data.tsx`、`context/location.tsx` | `createData()` 包装、`session.title.generate()`、`location.sync()`；当前 Location ref/current/error/`set()` |
| `SessionTabsProvider` / `SessionTerminalsProvider` | `context/session-tabs.tsx`、`context/session-terminals.tsx` | 标签列表/当前/最近关闭/unread/attention/busy/持久化；持久终端能力、每会话终端列表与选中项、输入缓冲 |
| `ThemeProvider` / `ClientMcp` / `LocalProvider` | `context/theme.tsx`、`context/client-mcp.tsx`、`context/local.tsx` | 主题/模式/锁定/调色板/syntax；向服务端注册 `tui` client MCP；Agent/模型/变体与 pinned quick slots |
| `PromptStash/History/Frecency/PromptRef` | `prompt/*`、`context/prompt.tsx` | 草稿暂存、历史、frecency、当前 composer ref |
| `DialogProvider` / `EditorContextProvider` / `AttentionProvider` | `ui/dialog.tsx`、`context/editor.ts`、`context/attention.tsx` | 对话框栈；编辑器连接与 selection mention；通知/声音与焦点判断 |
| `UpdateNotificationProvider` / `PanelProvider` / `MediaProvider` / `PluginProvider` | `context/update-notification.tsx`、`context/panel.tsx`、`context/media.tsx`、`plugin/context.tsx` | 客户端/服务端更新通知；右侧插件面板；媒体缓存/viewer/Pip；插件发现/激活/热重载/route/slot |

- **Storage 细节**：`store(key, { initial, perServer, key })` 每次变更在文件锁内重新读取磁盘草稿 → 应用 mutation → 原子写入 → reconcile 到 Solid store；同时 watch 目录，50ms 合并后重载，实现多 TUI 实例同步。`memory(key, { initial })` 进程内共享、热重载存活、退出丢失、可存非 JSON 值。锁目录为 `<state>/<channel>/locks/`。
- **重要默认值/开关**（`config` 解析后）：`mouse=true`、`leader=ctrl+x`（超时 2000ms）、`attention.notifications=false` / `sound=false` / `volume=0.4`、`tabs.mode=auto` / `scope=cwd` / `layout=horizontal`、`session.sidebar=auto`、`session.new_location=launch`、`session.permissions=prompt`、`session.tps=true`、`terminal.copy` 非 Windows `select` / Windows `manual`；Windows 强制 `terminal.suspend=false` 并为 `input.undo` 加 `ctrl+z`。
- **初始路由覆盖**（`context/route.tsx`）：`OPENCODE_STORY` → `{ type: "plugin", id: "opencode.storybook", name: "storybook", data: { story? } }`；`OPENCODE_ROUTE` → `JSON.parse` 后的路由。
- 关联章节：[Plugin Extensions and MCP](open:extend-02-plugins-mcp)、[Session 事件流](open:session-01-event-store)。
:::

## 3. 路由、布局与会话标签页

:::card 三种路由与页面帧
- 路由类型只有 `home`、`session`、`plugin`：home 显示 Logo、更新提示、Prompt、`home.footer` slot 与全局表单浮层；session 以 `sessionID` 为 key 渲染 `SessionFrame`；plugin 由插件 router 注册并用 `PluginBoundary` 隔离崩溃。
- `SessionFrame` 左侧/上方为会话主时间线，右侧按优先级显示：插件面板 > 侧栏 > 选中终端 > 侧栏；侧栏固定宽 `SESSION_SIDEBAR_WIDTH = 42`（`config.session.sidebar` 默认 `auto`）。
- 宽屏判定 `dimensions.width - verticalTabsWidth > 120`；右侧 pane 可拖拽调宽并持久化到 `layout.paneWidth`（兼容旧 `terminalWidth`）；fullscreen 面板隐藏标签并聚焦右侧。
:::

:::card 会话标签页与未读模型
- `tabs.mode` 为 `auto|on|off`（默认 `auto`，检测到 `HERDR_ENV=1` 或 `HC_TERMINAL_ID` 时自动关闭）；`scope` 默认 `cwd` 也可 `global`；`layout` 默认 `horizontal` 也可 `vertical`；`indicators` 默认 `status` 也可 `numbers`。
- 仅根会话作为 tab（子会话映射到根）；未读判定：`time.idle !== undefined && (time.viewed === undefined || time.idle > time.viewed)`；`outcome === "failed"` 标 `error` 否则 `activity`。
- attention 状态由权限（`permission`）、表单（`question`）与 busy（running 或非 synthetic pending）驱动；当前聚焦会话 `session.view` 确认已读，失败按 `250ms * 2^n` 退避（上限 5s）。
:::

:::card 响应式布局阈值
- 常量（`ui/layout.ts`）：`SESSION_SIDEBAR_WIDTH = 42`、`SESSION_SIDEBAR_MAX_WIDTH = 72`、`SESSION_CONTENT_MIN_WIDTH = 44`、`SESSION_CONTENT_PREFERRED_WIDTH = 64`、`SESSION_PANEL_SPLIT_MIN_WIDTH = 108`、`SESSION_TABS_COMPACT_WIDTH = 5`、`SESSION_TABS_COMPACT_BREAKPOINT = 12`。
- `width < 44` 时 Home/Session 左右 padding 从 2 降为 1；Home 底栏可见阈值：整体 `height >= 14 && width >= 44`，版本/`/mcps` 提示 `width >= 64`，`/plugins` 提示 `width >= 80`；Prompt footer 按宽度逐步丢弃 extras。
:::

:::detail 路由、标签页实现、布局 clamps 与快捷键
- **路由**（`context/route.tsx`）：`Route = { type: "home"; prompt?; location? } | { type: "session"; sessionID; prompt? } | { type: "plugin"; id; name; data? }`；`navigate()` 用 Solid `reconcile`。`home` 路由 `--prompt` 在 model/agent ready 后自动 `submit()` 一次；`plugin` 路由找不到页面时显示 `PluginRouteMissing` 并可返回 home。
- **会话标签页**（`context/session-tabs.tsx`、`session-tabs-model.ts`、`component/session-tabs*.tsx`）：perServer store key `tabs` 结构 `{ global, cwd }`，reconcile key `sessionID`；多个 TUI 通过同一 JSON 文件共享标签，删除/重排用 `cancelledTabs` 处理竞态；最近关闭栈上限 25、历史栈上限 100；快捷键 `session.tab.select.1..10`（`<leader>1..0` / `ctrl+1..0`）、`next/previous`、`next_unread/previous_unread`、`close`（`<leader>w`）、`reopen`（`ctrl+shift+t`）。其它 tab 在连接后延迟 `TAB_PREFETCH_DELAY = 300ms` 预取消息/pending/权限/表单；`createSessionRetention({ keep, limit: 3 })` 回收非当前 tab 缓存；`createProgramStatus()` 调 `renderer.setProgramStatus()` 上报根汇总与每会话 `working/blocked/done/error`。
- **布局函数**：`sessionTabsFitVertically(total, width=42)` 当 `total >= width + 64` 为真；`clampSessionTabsWidth()` 限制 `5..72` 且保留内容最小 44；`clampSessionPaneWidth()` 保留等分并在必要时按最小宽度收缩。旧字段 `terminalWidth` 兼容读取。
- **Home/会话页**：Home（`routes/home.tsx`）含 Logo、更新提示、Prompt、`home.footer` slot 与全局 MCP elicitation 的 `FormPrompt` 浮层；会话页（`routes/session/index.tsx`）时间线与右侧面板/终端切换，`session.panel` slot 承载插件面板，拖拽宽度持久化 `layout.paneWidth`。
:::

## 4. 键位、命令面板、Slash 与对话框

:::card 命令即一切
- 键位、命令面板、slash 与快捷键提示共用一个 `KeymapCommand` 注册表（`id/title/description/group/enabled/bind/palette/slash/suggested/run`）。
- 使用 `@opentui/keymap`：层 `{ mode, enabled, target, priority, commands, bindings }` + 输入模式栈（`base/global/composer/modal/autocomplete/menu/form`）+ leader（默认 `ctrl+x`，超时 `leader.timeout` 默认 2000ms）。
- 全局快捷键处理会跳过输入框聚焦与浮层打开状态；`app.exit` 仅在无聚焦 composer 或 composer 文本为空时启用。
:::

:::card Slash 与命令面板
- 命令面板快捷键 `ctrl+p,ctrl+shift+p,super+k`，聚合插件/会话命令、设置项；输入类似 session ID 时在线查询会话跳转；支持 `suggested` 置顶与快捷键 footer。
- TUI 内置 slash（如 `/agents`、`/cd`、`/compact`、`/connect`、`/diff`、`/editor`、`/fork`、`/models`、`/new`、`/open`、`/redo`、`/restart`、`/settings`、`/status`、`/terminal`、`/timeline`、`/undo`、`/usage`、`/worktrees` 等）直接由 TUI 处理；其它同名命令经服务端 `session.command` 执行。
- `config.keybinds` 可按命令 ID 覆盖默认绑定（字符串/数组/对象/`false`/`"none"`）；`config/v1/keybind.ts` 负责 v1 键位名迁移。
:::

:::card 对话框与设置
- `DialogProvider` 统一管理 `replace()` / `clear()` / stack，打开时 push `"modal"` keymap mode。
- 主要对话框：模型/Agent/变体/会话列表/Open/Status/Config/Help/Theme/MCP/Usage/Pair/Debug/Highlights/Integration/Update/Rename/ShellOutput/Skill/Stash/Workspaces/Worktree/Fork/Timeline/Export/Question/GoUpsell 等；插件可注册自己的对话框。
- 设置对话框（`dialog-config.tsx`）聚合各设置页并提供 `Experiments` 入口；`DialogHelp` 提示按命令面板查看当前上下文可达命令。
:::

:::detail 键位系统、默认绑定、Slash 列表与命令时序
- **Keymap 实现**（`context/keymap.tsx`、`config/keybind.ts`、`config/v1/keybind.ts`）：`createDefaultOpenTuiKeymap(renderer)`；别名展开 `enter→return`、`esc→escape`、`pgdown→pagedown`、`pgup→pageup`；`createTextareaBindings()` 绑定 `input.*`；`config.keybinds` 覆盖支持字符串/数组/对象/`false`/`"none"`；`app.tsx` 用 `appBindingCommands`、`sessionTabBindingCommands`、`pinnedSessionBindingCommands`、`appGlobalBindingCommands` 控制不同条件下生效的命令绑定；媒体查看器打开时暂停部分全局/标签绑定。
- **默认键位摘录**：`leader = ctrl+x`；`command.palette.show = ctrl+p,ctrl+shift+p,super+k`；`app.exit = ctrl+c,ctrl+d,<leader>q`；`session.new = <leader>n`；`session.list = <leader>l`；`open.menu = ctrl+o`；`session.tab.next/previous = ctrl+tab,alt+down / ctrl+shift+tab,alt+up`；`session.tab.next_unread/previous_unread = alt+shift+down / alt+shift+up`；`session.tab.close = <leader>w`；`session.tab.reopen = ctrl+shift+t`；`session.timeline = <leader>g`；`session.find = <leader>f,super+f`；`session.compact = <leader>c`；`session.undo/redo = <leader>u / <leader>r`；`session.export = <leader>x`；`session.rename = ctrl+r`；`session.delete = ctrl+d`；`session.interrupt = escape`；`session.background = ctrl+b`；`session.queued_prompts = <leader>q`；`model.list/agent.list = <leader>m / <leader>a`；`prompt.editor = <leader>e`；`prompt.queue = <leader>return`；`messages.copy = <leader>y`；`session.sidebar.toggle = <leader>b`；`terminal.toggle = <leader>t`；`pane.focus.left/right = <leader>left / <leader>right`；`opencode.status = <leader>s`。
- **选中与终端优先级**：Selection 的按键 intercept 优先级 101，位于 app 绑定与终端原始转发之前；终端 pane 的按键拦截优先级 100；终端聚焦且不在 leader 序列时直接转发给终端。
- **斜杠命令解析**：`prompt/parse.ts` 的 `parseSlashHead()` 按空白切分，`KeymapCommand.slash` 标记 TUI 命令；`/goal` 通过服务端 command 体系（`feature-plugins/prompt/goal.tsx` 展示目标状态），`/btw` 调 `session.generate` 弹答案对话框；`!` 在空输入进入 shell mode（回车走 `session.shell`），`esc` 或空输入退格退出；队列输入可用 `<leader>return` 设 `delivery: "queue"`，可用 `session.inbox.update` 改回或取消。
- **对话框与面板清单**：`DialogModel`（含登录后 `openAfterSignIn`）、`DialogAgent`、`DialogVariant`、`DialogSessionList`、`DialogOpen`（`DialogOpenKey` 单例）、`DialogStatus`、`DialogConfig`、`DialogHelp`、`DialogThemeList`、`DialogMcp`、`DialogUsage`、`DialogPair`、`DialogDebug`、`DialogHighlights`、`DialogIntegration`、`DialogUpdate`、`DialogSessionRename`、`DialogShellOutput`、`DialogSkill`、`DialogStash`、`DialogWorkspaces`、`DialogWorkspaceFileChanges`、`DialogWorktreeName`、`DialogImagePreview`、`DialogExecute`、`DialogFork`、`DialogMessage`、`DialogTimeline`、`DialogExportOptions`/`DialogExportResult`、queued prompts 选择框、`DialogGoUpsell`；插件自带 `DialogPlugins`（`/plugins`）等；`DialogProvider` 维护 stack 与 `zIndex`。
- **命令面板**（`component/command-palette.tsx`）：`command.palette.show` 默认 `ctrl+p,ctrl+shift+p,super+k`；搜索阈值 `filterThreshold=0.7`；聚合 `Keymap.useCommands()` 中 `palette` 可达命令、设置项（`setting:<id>` 直达）与会话 ID 在线匹配；`suggested` 置顶。
- **Windows 差异**：`Config.resolve()` 在 Windows 强制 `terminal.suspend=false`（`"none"`）并给 `input.undo` 增加 `ctrl+z`。
:::

## 5. 数据与同步：HTTP、SSE 与乐观更新

:::card 一条事件流驱动 Solid store
- `ClientProvider` 调 `@opencode/client/solid` 的 `createClientConnection(api, options)`；事件流来自 `api.event.subscribe()`（`/api/event` SSE）。
- 关键常量：连接超时 `2_000ms`、重连间隔 `1_000ms`、空闲 watchdog `45_000ms`（服务端每 15s keepalive comment）、事件合批 `flushInterval = 10ms`（`batch()` 应用）、连接历史最多 50 条。
- 首条事件必须是 `server.connected`，否则连接失败并重连；`event.ts` 的 `useEvent()` 在 `on/listen` 时注入 `{ directory: event.location?.directory }` 供 TUI 过滤当前目录事件。
:::

:::card 数据投影与按需读取
- `DataProvider` 用 `createData()` 建立 store：`session`（info/missing/family/active/message/pending/permission/form）、`project`、`location[...]`（vcs/agent/command/config/integration/mcp/model/provider/skill/shell/flags 等）与 `job/jobTree`。
- `locationKey(ref) = JSON.stringify([directory, workspaceID])`；`location.sync/syncInfo` 并发拉取各类目录资源并缓存；消息分页 `messagePageLimit = 20`，`bridgePageLimits = [20, 40, 140]`，`loadMore()` 以 `limit: 200` 循环到 cursor 结束。
- 失活/重连：连接断开时 sync 全量失效；`server.connected` 重拉 running active 会话、Location、VCS、project、flags、jobs；事件触发的同 key 刷新用 `settle(key, load)` 延迟 `settleMs = 150ms` 合并。
:::

:::card 乐观写入与发送顺序
- `session.create` 可预生成 ID 并立即 `remember()` 临时记录；失败且未被服务端确认时回滚。
- `session.prompt` 预生成 `SessionMessage.ID`，同步 `admitLocal()` 一行 pending/inbox（`outbox` 标记未确认）；发送链 `sending` 按 session 串行化，服务端 `session.inbox.enqueued` echo 用同 ID upsert 或 HTTP 响应确认，失败只回滚本次未确认行。
- `session.compact` 同样预生成 ID 乐观加入；权限/表单回复对 `PermissionNotFoundError`/`FormNotFoundError`/`FormAlreadySettledError` 幂等收敛；`sequence()` 让 shell/command 等请求排在前序 prompt/compact 之后（`SEQUENCE_HANDOFF_MS = 250ms`）。
:::

:::card Location 与工作区选择
- 启动先 `api.file.list` 取 Location，失败回退 `api.location.get()`；`LocationProvider` 仅对 `LocationNotFoundError` 阻断 composer，其它错误按 `@opencode/util/retry` 重试，`server.connected` 时重新 `sync(ref())`。
- Home 每次 effect 将 `route.location ?? data.location.default()` 设为当前 Location；`/cd` 无会话时 `location.get` + `location.set`，有会话时 `session.move`；新会话目录 `config.session.new_location` 默认 `"launch"`，`"inherit"` 继承当前会话/项目。
:::

:::detail 连接管理、Data store 事件清单、乐观协议与 Location 细节
- **连接管理**（`context/client.tsx`、`packages/client/src/solid/connection.ts`）：`createClientConnection(api, options)`；断线时先调 `options.reconnect(signal)`（managed service 下 CLI 的 `service.reconnect()` 重新 `Service.ensure()` 并重建 API/headers/url/persistentPty）；成功且为首次 attempt 立即继续，否则等待 `reconnectDelay`；`resync(reason)` 强制中断当前流并立即重连；`ClientProvider` 还维护 `media = createMediaCache(() => api)`、`persistentPty = createPersistentPtyClient(api, { url })`、`restart`（仅 service 存在时）。
- **Data store**（`packages/client/src/solid/data.ts`）：`createData()` 包装 `withMediaRefs(client.api)`（仅 transcript 可读 `media:<hash>`）；API 含 `session.sync/list/get/family/status/pending.sync/list/status/message.sync/loadMore/permission.sync/reply/form.sync/reply/cancel`、`location.sync/syncInfo`（并发拉 flags/VCS/agent/command/integration/MCP/model/provider/reference/skill/shell/global forms）、`project.sync`、`job.sync`、`shell.*`；`SessionNotFoundError` → `markDeleted`，`MessageNotFoundError` 忽略；`omitToolFileData` 在无预览时把工具结果中的 `data:` 文件负载置空以节省内存，打开预览后 `message.restoreFiles()` 按需恢复；`DataProvider` 额外提供 `session.title.pending/generate()`（`session.update({ title: "" })` 后主动 invalidate + sync）。
- **事件处理 switch 分组**：连接 `server.connected`；会话元数据 `session.created/deleted/renamed/archived/unarchived/moved/viewed/usage.updated/agent.selected/model.selected/permissions/metadata.updated`；Inbox/执行 `session.inbox.*`、`session.execution.*`；流式 `session.step.*`、`session.text.*`、`session.reasoning.*`、`session.tool.*`、`session.retry.scheduled`、`session.compaction.*`、`session.revert.*`、`session.shell.*`、`session.synthetic`、`session.instructions.updated`；交互 `permission.*`、`form.*`；目录/资源 `provider.updated/model.updated/agent.updated/command.updated/skill.updated/integration.updated/config.updated/mcp.status.changed/mcp.resources.changed/reference.updated/vcs.branch.updated/worktree.resolved/project.updated/experimental.job.updated/websearch.updated/location.shutdown`；插件 `plugin.updated`（由 `PluginProvider` 订阅）。
- **乐观协议**：session 创建时 `remember()` + `registerSession()`，相关 sync 标 complete 防止挂载后拉空，失败且未被 echo 确认则回滚，`creating` Map 让依赖请求 gate 在创建 promise 上；prompt 发送链 `sending` 按 session 串行（`sendAdmission()` 等前一个 POST settle + gate + create），`pending.sync()` 合并仍在途的 outbox 行防止旧快照覆盖新输入；`pending.status()` 计算 `starting | steering | stranded | queued`；权限/表单回复本地移除与事件移除双保险，`PermissionNotFoundError` 视为幂等成功，`FormNotFoundError`/`FormAlreadySettledError` 也幂等收敛并重同步；`session.shell`/`session.command` 的 POST 可能保持到执行结束，因此用 `SEQUENCE_HANDOFF_MS = 250ms` 处理长请求链。
- **Location**：`DataProvider` 默认初始 `{ directory: props.directory }`，`location.syncInfo()` 可能规范化为 canonical directory；`LocationProvider` 若 ref 与默认 Location 相同则传 `undefined` 给 sync 避免重复；仅 `LocationNotFoundError` 置 `error` 阻断 composer；`newSessionLocation(mode, launchDirectory, current, unavailable)` 处理 Location 失效回退；`/worktrees` → `DialogWorkspaces`；会话级 `location` 与当前 Location 可不同，`DialogOpen`/会话跳转会 `location.set(session.location)`。
:::

## 6. 会话时间线、Composer 与交互流

:::card Prompt 提交与流式展示
- `Prompt` 使用 OpenTUI `TextareaRenderable` + extmarks 追踪 files/agents/skills/pasted；粘贴图片/文本，默认 compact 粘贴摘要，`@` 触发文件/Agent/Skill/引用/目录补全。
- 提交流程：防重入 → 同步 plainText（处理 IME 最后一字）→ 退出词 → 解析 TUI slash → 服务端同名命令走 `session.command` → 新会话先 `session.create` 乐观导航 → 切换 Agent/Model → 有编辑器上下文先 `session.synthetic` → 有 revert 先 commit → `session.prompt`（默认 `delivery: "steer"`）。
- 时间线由 SSE 增量投影成 parts/rows；`session.verbosity`（`low/medium/high`）、`session.grouping`（`auto/none`）、`session.thinking`（`show/hide`）控制折叠与展示；`TRANSCRIPT_TAIL_ROWS = 40` 初始仅挂载尾部，`TRANSCRIPT_BACKFILL_CHUNK = 60` 增量回填。
:::

:::card 工具、Diff、权限与表单
- 工具渲染器覆盖 Shell/Read/Write/Glob/Grep/WebFetch/WebSearch/Edit/ApplyPatch/TodoWrite/Question/Skill/Diagnostics/Subagent/Execute 与通用工具；输出经 `collapseToolOutput` / `collapseShellOutput` 折叠。
- PatchDiff 按 hunk 拆分，超过 `VIRTUAL_MIN_LINES = 3000` 时按 `VIRTUAL_CHUNK_LINES = 128` 虚拟化；diff viewer 是内置插件 `opencode.diffs`，通过 `session.panel` slot 或 plugin route 呈现。
- PermissionPrompt：`mode=autoaccept` 时对非 `metadata.required` 请求自动回复 `once`；否则展示 once/always/reject、Edit diff 预览、拒绝输入框与 `always` 保存范围；FormPrompt 支持多 tab/条件字段/校验并按 form id 保留草稿。
:::

:::card 会话操作与统计
- `/undo`：找到最后一条非空 user 消息；若为 pending 输入则取消并恢复；否则恢复提示词后依次 `session.interrupt()` → `experimental.session.wait()` → `session.revert.stage({ messageID })` 并把输入填回 composer；`/redo` 调 `session.revert.clear` 并清理恢复状态。
- `/compact` 调 `session.compact` 并乐观插入；Find/Timeline/Fork 分别打开 `session.find`、`DialogTimeline`、`DialogFork`；`escape` 需连按两次（5 秒内）才中断执行。
- 通知插件 `opencode.notifications` 监听权限/表单/执行事件，按会话/子代理区分系统通知与声音；`/stats` 打开 `opencode.stats` 插件路由，通过 `experimental.session.stats` 拉取年度统计并渲染终端海报。
:::

:::detail 提交、行渲染、权限/表单、Undo/Redo、通知与统计细节
- **Composer 细节**（`component/prompt/index.tsx`、`prompt/*`）：`!` 空输入进入 shell mode；`slash` 先匹配 TUI Keymap slash 并 `run(input)`；非 TUI slash 且 `data.location.command` 有同名命令时走 `session.command({ sessionID, name, text, files, agents, skills, delivery })`；新会话先 `data.session.create()` 预生成 ID + 乐观记录 + `route.navigate` 并等待 `created.request` + `session.environment` gate；必要时 `session.switchAgent` / `session.switchModel`；失败且用户尚未输入新内容则恢复草稿与 extmarks 并 toast；`parseSlashHead()` 按空白切分，slash 带 `arguments: true` 保留参数；常见 slash 集合含 `agents, btw, cd, clear, connect, debug, diff, editor, exit, find, fork, help, highlights, mcps, models, new, open, pair, plugins, redo, reload, rename, restart, sessions, settings, skills, stats, status, terminal, themes, timeline, undo, update, usage, variants, worktrees`；服务端自定义/内置 command 由 `data.location.command` 提供（`/goal` 等）。
- **时间线与折叠**（`routes/session/index.tsx`、`routes/session/grouping/*`、`rows.ts`、`mount-budget.ts`）：折叠组按 `rowWeight()` 计 1；向上滚动/跳转按预算增量挂载并保留视口锚点，resize 时只保留视口附近 rows（Find 打开时例外）；`ScrollBox` 用 `layoutMode: "list"` 与 sticky bottom，`Jump to latest` 回到底部；`scrollAnchors` 按 session 保存当前锚点；消息导航（`session.message.next/previous`、`first/last` 等）通过 anchors 定位并临时插入底部 slack；`session.find` 受 `experimental["session-find"]` 控制，匹配已加载的 prompt/assistant text；`/undo`/`/redo` 处理见卡片；`/compact` 可折叠摘要与 `CompactionQueued` 状态由 `session.compaction.*` 更新；用量阈值提示由 `useUsageAlerts` 计算。
- **工具渲染**：`tool-display.ts` 统一 canonical 名称（`bash→shell`、`task→subagent`、`apply_patch→patch`）；`collapseToolOutput(output, maxLines, maxChars)` 保留头部并在溢出时追加 `…`，`collapseShellOutput()` 对 shell 命令保留前 2 行，无输入时保留尾部并显示 `(N earlier lines)`，Execute 预览用 `collapseToolOutput(output, 4, 4 * max(20, width - 6))`；`component/patch-diff.tsx` 大文件超过 `VIRTUAL_MIN_LINES = 3000` 时按 `VIRTUAL_CHUNK_LINES = 128` 虚拟化并用整文件 tree-sitter highlight 切片；diff 配置 `diffs.source` 默认 `"branch"`、`diffs.wrap`（`word|none`）、`tree`、`single`、`fullscreen`、`view`（`auto|split|unified`）；`session.fork` 打开 `DialogFork` 后调 `session.fork`。
- **权限与表单**（`routes/session/permission.tsx`、`routes/session/form.tsx`、`feature-plugins/system/notifications.ts`）：`PermissionProvider.mode = args.auto ? "autoaccept" : config.session.permissions`（默认 `"prompt"`）；`autoaccept` 对非 `metadata.required === true` 自动 `reply("once")`，失败从 `autoApproved` 移除并 toast；权限提示展示来源工具输入/元数据与 Edit diff（宽度 >120 自动 split），`RejectPrompt` 可填写拒绝原因，`always` 展示 `permissionAlwaysLines()` 的保存范围；表单用独立 keymap mode `"form"`，支持 boolean/string+options/external/条件 `when`/多 tab/校验，草稿按 form id 存内存，Home 展示 sessionID `"global"` 的全局 elicitation，回复走 `session.form.reply/cancel`；`opencode.notifications` 监听 `form.created/replied/cancelled`、`permission.asked/replied`、`session.execution.started/succeeded/interrupted/failed`，子代理不弹系统通知但可有声音，`provider.free-limit/go-limit/go-access` 不弹普通失败通知，失败同时 toast `Session failed`；Attention（`attention.ts`）默认 `notifications=false`、`sound=false`、`volume=0.4`、`sound_pack="opencode.default"`，内置事件 `default/question/permission/error/done/subagent_done`，按 `when: "blurred" | "focused" | "always"` 判断焦点，标题/消息限制 80/240 并清理 ANSI/控制字符。
- **Undo/Redo 与压缩**：`/undo` 若最后一条非空 user 消息仍在 pending 输入则取消并恢复；否则 `restorePrompt()` 后 `session.interrupt()` → `experimental.session.wait()` → `session.revert.stage({ messageID })` 填回 composer；`/redo` 调 `session.revert.clear({ sessionID })` 并恢复 prompt 状态；`session.revert.staged/cleared/committed` 事件驱动隐藏/恢复消息与文件；`/compact` 调 `data.session.compact({ sessionID, model? })` 乐观插入 compaction pending，流式摘要由 `session.compaction.started/delta/ended/failed` 更新。
- **统计**（`feature-plugins/system/stats.tsx`、`stats-data.ts`）：`statsMetrics()` 返回 `tokens`（`TokenUsage.total`）、`best streak`、`active days`、`sessions`；`statsNumber()` 用 `Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })`；调用 `experimental.session.stats({ from: 当年 1 月 1 日, timezone, tools: "none" })`；`DialogUsage` 查询 usage limits 与 model usage。
:::

## 7. 插件、Slot 与客户端扩展

:::card TUI 插件是客户端进程内的 Solid 扩展
- `Plugin.define({ id, setup(context) })`，`setup` 返回 cleanup；`Plugin.Context` 提供 `options/location/app/renderer/client/data/attention/theme/themeMode`、`markdown.registerCodeBlockRenderer/registerInlineMathRenderer`、`keymap.layer/dispatch/shortcuts/commands/pending/active/mode`、`storage.store/memory`、`ui.dialog/toast/format/path/router/panel/tabs/model` 与 `slot(value)`。
- 插件可注册 `home`、`session`、`plugin` 路由中的 plugin route、slot、命令/键位层、Markdown 代码块渲染器与数学渲染器，并在 App 根的 `<Slot path="app" />` 挂载全局命令/返回 `null`。
- `PluginBoundary` 隔离插件路由/slot/dialog 崩溃，只 toast 并卸载对应边界；裸文本输出被拒绝并报错。
:::

:::card 发现、组合与热重载
- 插件来源合并：本地 `localPluginDirectories(cwd, global.config)`（全局配置目录 `plugins` + 仓库根到 cwd 的每级 `.opencode/plugins`）→ 服务端清单中 `state.status === "active"`、`features.tui === true` 且 source 为 `package`/`local` 的入口 → TUI 配置 `config.data.plugins` 显式条目（字符串或 `{ package, options }`；`-` 前缀禁用并支持通配符）。
- 生命周期操作串行 `enqueue()`，按 resolve → compare → swap 合并；结构变化全量重建，非结构变化仅替换变更插件；失败保留上一可用版本并记录状态/toast。
- `createSourceWatcher()` 监听插件目录、本地 entrypoint 与符号链接目标，100ms 合并后 `reconcile()`；`plugin.updated` 与 `server.connected` 刷新服务端插件清单。
:::

:::card 内置功能插件与 Client MCP
- 内置插件（`feature-plugins/*`）：`opencode.home.footer`、`opencode.prompt.footer`、`opencode.btw`、`opencode.sidebar.{context,limit,mcp,todo,footer}`、`opencode.notifications`、`opencode.plugins`、`opencode.stats`、`opencode.merman`、`opencode.latex`、`opencode.diffs`、仅 `OPENCODE_STORY` 加载的 `opencode.storybook`。
- Client MCP（`experimental["client-mcp"]`）：TUI 通过 `/api/experimental/client-mcp` WebSocket 以客户端名 `"tui"` 注册，向模型暴露 `tui_open_terminal` / `tui_write_terminal` 工具。
- **TUI 插件 vs Server 插件**：Server 插件运行在 `opencode serve`/Core，能力是 tools/hooks/provider/event/RPC/permission/shell；TUI 插件运行在每个客户端进程，能力是 Solid/OpenTUI UI、路由、slot、keymap、dialog/toast、主题/存储与客户端 MCP。同一包可同时导出两端入口。
:::

:::detail 插件来源、Slot 语义、内置插件与 Client MCP 细节
- **来源与解析**（`plugin/context.tsx`、`discovery.ts`、`source.ts`、`watch.ts`）：本地目录解析规则为全局配置目录 `plugins` + 仓库根（找 `.git`/`.hg`）到 cwd 每一级的 `.opencode/plugins`，只保留存在的目录并发现其下目录/符号链接目录；`config.data.plugins` 中以 `-` 开头禁用匹配（通配），匹配内置 ID（`*`、`opencode.*`、精确/通配）则启用/禁用，其他作为外部 npm/Git/本地路径；本地路径不存在但声明为本地源时先 watch 以便修复后自动重载；插件状态 `active | inactive | failed | unsupported`；`plugins.list()/server()/registered()/route(id,name)/slots.resolved()/markdown()/inlineMath()/activate/deactivate()`；生命周期操作 trace 超过 5s 记录 stalled 警告。
- **Slot 路径与 Placement**（`plugin/structure.ts`、`plugin/render.tsx`、`packages/plugin/src/tui/context.ts`）：公开路径 `app`、`home.footer`、`home.footer.status`、`prompt.footer`、`prompt.footer.status`、`prompt.footer.file`、`session.composer.top`（`{ sessionID }`）、`session.panel`（`PanelInput`：name、sessionID、width、presentation、focused、focus、close、toggleFullscreen）、`sidebar.content`（`{ sessionID }`）、`sidebar.footer`（`{ sessionID }`）；Placement：`prepend/append`（目标内部首/尾）、`before/after`（目标外相邻）、`replace`（接管目标，最后启用者胜，祖先 replace 优先于后代）；路径不存在时 additive claim 退化到最近存活祖先的 `append`，replace 丢失目标则被抑制；`<Slot>` 挂载时 `slots.register(path)` 引用计数，子路径必须以 `祖先.` 开头，只允许目录插件挂载 slot；`SlotParent` 上下文强制嵌套合法。
- **内置插件清单与职责**：`opencode.home.footer`（Home 底栏 MCP 状态、失败提示、版本，响应式阈值）、`opencode.prompt.footer`（live 计数、成本/上下文/cache%、目标/Agent/命令提示）、`opencode.btw`（`/btw` 调 `session.generate` 弹答案）、`opencode.sidebar.{context,limit,mcp,todo,footer}`、`opencode.notifications`、`opencode.plugins`（`/plugins` 与插件对话框：TUI/Server 插件列表、启用/禁用、更新/检查）、`opencode.stats`、`opencode.merman`、`opencode.latex`、`opencode.storybook`（仅 `OPENCODE_STORY`）、`opencode.diffs`。`feature-plugins/prompt/goal.tsx` 不是独立 `Plugin.define`，由 `PromptFooter` 组合展示目标状态并调用 `goal` RPC/命令。
- **Diff Viewer 插件**：`context.ui.slot({ append: "session.panel", render })` 仅在 panel name 为 `ROUTE` 时渲染 `DiffViewer`；`context.ui.router.register({ name: ROUTE, render })` 在无 session 时以 plugin route 全屏渲染；`context.ui.slot({ append: "app", ... })` 注册 `/diff`（`diff.open`）；内部键位层含 `diff.close/down/up/page.*/next_hunk/previous_hunk/next_file/previous_file/mark_reviewed/toggle_file_tree/switch_source/toggle_view/toggle_fullscreen/help` 等；文件菜单 push `"menu"` mode，面板与全屏由 `PanelProvider` 管理。
- **Client MCP**（`context/client-mcp.tsx`）：开关 `config.experimental["client-mcp"] === true`；`connectClientMcp()` 连接 `/api/experimental/client-mcp` WebSocket，客户端名 `"tui"`，工具名 `tui_<tool>`（`tui_open_terminal`、`tui_write_terminal`）；flag/url/headers/directory 变化时重建并监听 `server.connected` 重同步；`open_terminal` 解析调用的会话，确认已打开在本 TUI（当前路由或 tabs 中存在根会话），刷新终端、选择/新建终端但不抢焦点；`write_terminal` 向选中/最新/新建终端写入文本（换行由调用者附带）。
- **Storybook 与 mini**：`feature-plugins/system/storybook/index.tsx` 仅当 `process.env.OPENCODE_STORY` 存在时加入内置；`OPENCODE_STORY=1` 打开 index，其他值打开指定 story；注册 route `opencode.storybook` 与 `app.storybook` 命令；现有 stories 含 `mermanLayoutsStory`、`sessionTabsStory`、`sessionLocationMissingStory`、`oneCellSpinnerStory`、`linkClicksStory`、`highlightsStory`、`todoStory`、`mediaStory`、`jobsStory`；`packages/tui/src/mini` 是 `opencode mini` 的独立极简交互界面，与完整 TUI 共享部分 util/theme/plugin API，但入口/渲染路径不同。
- **TUI vs Server 插件表**：运行位置（客户端进程 vs `opencode serve`/Core）；入口（`./tui` 或本地 `tui` 入口 vs `Host.resolve()` 的 `server`/`index`）；能力（UI/路由/slot/keymap/dialog/toast/存储/client MCP vs tools/hooks/provider/event/RPC/permission/shell）；发现（本地目录/配置 `plugins`/服务端 `features.tui` vs 服务端 `plugin.list`）；生命周期（`PluginProvider` reconcile + watcher + 崩溃边界 vs 服务端热更新 + `plugin.updated`）；只有 TUI 入口的包由 TUI 自己加载，不由服务端加载。
:::

## 8. 终端、编辑器、剪贴板、媒体与主题

:::card 持久终端集成
- `SessionTerminalsProvider` 在首次 `server.connected` 调 `server.info()` 检测 `capabilities.persistentPty !== false`（旧服务缺字段按支持）；监听 `persistent-pty.added/removed/updated` 刷新每会话终端列表；选中终端按 `sessionID` 持久化到 `session-terminal-selection`（perServer）。
- `newTerminal(sessionID)` 以会话 Location 的 directory、`args: []`、`env: {}`、标题 `"Terminal"` 调 `experimental.persistentPty.create`；输入在 pane 未挂载前先缓冲，挂载后 `attachWriter` 排空。
- `TerminalPane` 先 `GET /snapshot` 把 checkpoint 与尺寸写入 `EmbeddedTerminalRenderable`，再以 `cursor = snapshot.info.output.tail`、`takeover: true`、`input_protocol=1` 连接持久 PTY WebSocket；controller 断开可被 `promote_latest` 提升，observer 只读。
:::

:::card 编辑器上下文与剪贴板/链接/媒体
- `/editor` 或 `<leader>e` 用 `$VISUAL || $EDITOR` 打开临时 Markdown 文件，`renderer.suspend()` 让出终端，返回后读回内容并重建 mention；`discoverEditorConnection()` 读取 `~/.claude/ide/*.lock` 匹配编辑器 WebSocket，Zed 走本地 SQLite 轮询（`ZED_TERM` / `TERM_PROGRAM=zed`）。
- Clipboard 基于 `@opentui/core` 的 `createClipboard()`，读取偏好 `["image/png","text/plain"]`，写入替换 NUL；`terminal.copy` 非 Windows 默认 `select`（选中即复制）、Windows 默认 `manual`；Selection 按键优先级 101，终端 pane 优先级 100。
- 链接用 OSC 8 hyperlink 与 `clickedLink()` 打开；MediaProvider 管理 `<global.cache>/media` 缓存、viewer/PiP 与终端图像协议（Kitty/Sixel/Blocks），受 `rich_media` flag 与 `session.image_preview` 控制。
:::

:::card 主题与界面本地化
- 主题默认 `opencode`（新外观）与 `opencode-classic`，兼容 `opencode2` → `opencode`，`system` 根据终端调色板生成；`config.theme.mode` 为 `system|dark|light`，启动 `waitForThemeMode(1000)` 探测，失败回退 `dark`。
- 主题 token 覆盖 hue/categorical/source/text/background/border/scrollbar/diff/find/syntax/markdown，`surface(name)` 为同一主题在 raised surface 上的绝对视图；`generateSyntax()` 创建 SyntaxStyle。
- TUI 没有完整 i18n 词条系统（界面文案为英文，`util/locale.ts` 只负责数字/日期/大小写/字宽/字素格式化）；Desktop 的 `opencode-i18n` 是独立实现。
:::

:::detail 终端消费、编辑器协议、剪贴板/媒体常量与主题细节
- **TerminalPane 细节**（`context/session-terminals.tsx`、`component/terminal-pane.tsx`）：连接后解码消息：`attached` 检查 `inputProtocol === 1`（旧服务报错提示重启），按 `info.size` resize 并记录 controller；`resized` 更新 canonical size 并用 `ESC c` + checkpoint 重绘；`replay_complete` 进入 ready 并 flush pending 输入；`exited` 标记退出；`controller_changed` 更新控制权；`title_changed`/`foreground_process_changed` 由 schema 解析；点击/尺寸变化发送 `persistentPtyFrame(size)`（type 0 control），键盘输入发送 `persistentPtyFrame(size, data)`（type 1 input）；每 16ms `renderer.intermediateRender()` 节流重绘；`keymap.intercept("key", ..., { priority: 100 })` 在终端聚焦且不在 leader 序列时转发键盘事件；由 `ClientMcp` 打开的终端不抢焦点。`--server` 远端服务下，持久终端运行在服务端主机，TUI 仅作为 WebSocket 渲染端，本地环境变量不会注入。
- **Composer 面板**：`routes/session/composer/*` 标签顺序固定 `subagents`, `shell`, `jobs`, `terminals`；打开时 push keymap mode `"composer"`，左右切 tab，Esc/Ctrl+C 关闭；`busyTab()` 默认有 subagent 开 subagents、有 scripts/images/videos 开 jobs、有 shells 开 shell，否则 subagents；Prompt footer 显示 live 计数并可打开对应 tab（`session.child.first`）。
- **编辑器**（`editor.ts`、`editor-zed.ts`、`context/editor.ts`）：连接编辑器 WebSocket（JSON-RPC，MCP 协议版本 `2025-11-25`），支持 `selection_changed`、`at_mentioned`、`initialize` 等；端口来自 `CLAUDE_CODE_SSE_PORT` 或 `OPENCODE_EDITOR_SSE_PORT`，否则自动发现 lock 文件；断线指数退避重连（上限 10s），Zed 选择轮询 1s；选择上下文作为 synthetic prompt 随下一次提交注入，带 pending/sent 标签；`sessions route` 在会话目录变化时 `editor.reconnect(info.location.directory)`。
- **剪贴板/链接/媒体常量**：`createClipboard()` 适配 host 与 terminal clipboard，`destination: "all-available"`，NUL 替换，空文本返回 `undefined`；`terminal.copy` 非 Windows `select` / Windows `manual`；`Selection.copyOnSelectRelease()` 在 mouseup 处理，manual 右键复制，console 内 Ctrl+Y 也复制并 toast；`<Link>` 渲染 OSC 8 并 `openUrl()`，全局 mouseup 用 `clickedLink()` 检测纯左键，Ctrl/Alt/Shift 修饰点击不拦截；MediaProvider `MEDIA_VIEWER_Z_INDEX = 2500`、PiP `2000`、对话框 `3000`，缩略图帧率 Kitty 15 / Sixel 10 / Blocks 12，最多 4 个 poster player，`POSTER_GRACE_MS = 2000`；远端渲染时禁用视频声音；`MediaHost` 挂 App 根层，路由切换自动关闭 viewer。
- **主题细节**（`context/theme.tsx`、`packages/theme/src/tui/*`）：默认 `opencode`/`opencode-classic`，`opencode2` 映射 `opencode`，`system` 由 `generateSystem(colors, mode)` 生成；v1 迁移 `migrateV1()`/`migrateV1NewDesigns()`；自定义主题发现 `discoverThemes(configDirectories(config, cwd))` 读取 `themes/*.json`，`SIGUSR2` 触发重载（刷新延迟 `[250, 1000]ms`）；`mode` 支持 `lock()/unlock()`，终端调色板经 `CliRenderEvents.PALETTE` 与 `renderer.getPalette({ size: 16 })` 探测并缓存 `system-theme`；`SyntaxStyle` 延迟到 `renderer.idle()` 后销毁；自定义主题解析失败发 error → `ThemeErrorToast` 并回退 `opencode`；`config.experimental["new-designs"]` 默认开启，`dialog-experiments.tsx` 的 `experiments` 注册表承载实验开关；`DevToolsBar` 在调试/本地 channel 显示，`config.debug.devtools/timing/turn_tokens` 控制调试。
- **更新通知**：`UpdateNotificationProvider` 接收 CLI updater 状态与服务端 `installation.update-available/updated` 事件；去重键 `${source}:${version}`（最多 100 条）；客户端更新优先于服务端通知；`--server` 时 `remote=true`，远程更新只显示可关闭通知不提供本地重启；本地安装写入 epilogue 的 `updatedVersion` 并提示运行 `opencode`。
:::

## 9. 测试、性能与工程边界

:::card 测试与 Storybook
- `packages/tui/test/` 约 268 个测试文件，测试命令 `bun test --timeout 30000 --only-failures --parallel=2 --no-isolate`，`bunfig.toml` 预加载 `@opentui/solid/preload` 与 `test/preload.ts`。
- 覆盖 `test/{ui,context,feature-plugins,mini,util}/*` 与会话/prompt/插件/插件 slot/storybook 测试；`dialog-experiments.tsx` 的 `experiments` 注册表是临时实验入口约定。
- Storybook 只在 `OPENCODE_STORY` 下加载，使用 fixture-driven 全屏生产组件模拟，自行接管 Escape 返回 storybook index。
:::

:::card 性能手段
- 时间线尾部挂载预算 `TRANSCRIPT_TAIL_ROWS = 40`、回填 `TRANSCRIPT_BACKFILL_CHUNK = 60`；大 diff 虚拟化 `VIRTUAL_MIN_LINES = 3000` / `VIRTUAL_CHUNK_LINES = 128`；其它 tab 延迟 `300ms` 预取；`createSessionRetention({ keep, limit: 3 })` 回收缓存。
- `omitToolFileData` 丢弃工具结果大 `data:` 负载，预览时按需 `restoreFiles()`；SSE `flushInterval = 10ms` 合批；事件触发的资源同步 `settleMs = 150ms` 合并。
- 首帧后 `afterFrame()` 延迟 50ms 执行 `afterPaint()`（调色板探测）与 `warmHighlighter()`（tree-sitter markdown/markdown_inline 预热）；`useTerminalDimensions()` 共享 resize 监听；`ThemeProvider` 延迟 palette 探测。
:::

:::card 与 Desktop/Web 的边界与共享
- 共同点：都通过同一个 HTTP/SSE API 与 `/api/event`，共享 `/undo` `/redo` `/compact` 等服务端语义与 `service.json` 发现。
- 不同点：TUI 是 SolidJS + OpenTUI 终端客户端，使用 `@opencode/client/solid` 的 `createClientConnection` 与 `createData`；Desktop/Web 是 Rust/Rune，使用独立 `opencode-kit` HTTP/SSE 客户端、独立状态机与存储（SQLite/localStorage）、支持多服务器/原生浏览器/富插件。
- 插件模型完全不同：TUI 插件是进程内 Solid/OpenTUI 扩展（slot/route/keymap API）；Desktop 插件是 Psychoscript JS/Rust 运行时（contract/UI 节点）；两者只在“同一包可同时导出 server/tui/gui 入口”层面组合。
:::

:::detail 测试目录、性能常量、对比表与文档修正口径
- **测试**：`packages/tui/test/` 目录分布包括 UI 组件（dialog layout/pane resize/link/select-controller/layout）、context（session-tabs/storage/media/theme/program-status/local/retention）、feature-plugins（home/prompt footer、sidebar、storybook、diff viewer 文件树）、mini 与根级会话/prompt/插件（plugin-slot-output、plugin-structure、plugin-markdown、startup-prompt、session-history-interactions、session-timeline、session-find、compact-admission、session-redo-prompt、new-session-id、prompt-cursor 等）；`AGENTS.md` 规定临时实验放 `src/component/dialog-experiments.tsx` 的 `experiments` 注册表并由 `config.experimental` 控制。
- **性能脚本与 DevTools**：`perf/transcript-resize.tsx` 性能脚本；`DevTools` 注册（`devtools/index.ts`）含 `theme-performance` 等计时；`DevToolsBar` 显示；调试配置 `config.debug.devtools/timing/turn_tokens`。
- **TUI vs Desktop/Web 对照**：

| 维度 | TUI | Desktop / Web（Rune） |
| --- | --- | --- |
| 技术栈 | SolidJS + OpenTUI | Rust / Rune + WebGPU/wasm |
| 服务客户端 | `@opencode/client/solid`（`createClientConnection` + `createData`） | `opencode-kit`（HTTP/SSE/WS、service.json 发现、多服务器原语） |
| 多服务器 | 单 endpoint（多进程或不同 `--server`） | 支持多服务器、Home across servers、远程机器 |
| 存储 | JSON 文件 + 文件锁 + 内存 store | SQLite 写回/草稿日志（wasm localStorage/IndexedDB） |
| 插件 | 进程内 Solid/OpenTUI 插件（slot/route/keymap） | Psychoscript JS 插件 + Rust feature crate |
| 终端 | 持久 PTY WebSocket + `EmbeddedTerminalRenderable` | Ghostty-VT 终端 surface + 持久 PTY + sidecar handoff |
| 富媒体/浏览器 | 终端协议自适应（Kitty/Sixel/Blocks） | 原生窗口、内置 CEF 浏览器、MCP Apps、Office 预览 |

- **现有文档修正点**：`server/02`、`reference/03-cli`、`reference/06-troubleshooting`、`reference/02-env-paths` 中把 `--standalone` 描述为“进程内私有服务”应为“启动私有 `serve --stdio --port 0` 子进程 + 随机 Basic 密码 + stdin 租约”；TUI 路由漏写的 `plugin` 路由已在本章补齐；`mini` 是独立入口，不应与完整 TUI 混写；TUI 没有全局轮询，只有 MigrationOverlay/ShellOutput 等局部轮询。
- **不确定项/边界**：根 CLI 未透传 `--fork/--model/--agent`（仅 TUI `Args`/编程式入口支持，文档不应宣称根命令可用）；服务端插件清单的 options 是否全部传给 TUI 入口需结合 `PluginInfo` 字段确认；`opencode.prompt.goal` 不是独立 `Plugin.define`，由 `PromptFooter` 组合；TUI 与 Desktop 只共享协议/服务端语义，不共享前端 store。
:::

## 10. 源码索引

:::detail 源码位置
- 入口与 CLI：`packages/cli/src/commands/{commands.ts,handlers/default.ts}`、`packages/cli/src/services/{server-connection.ts,standalone.ts,update-preflight.tsx}`、`packages/cli/src/session-target.ts`、`packages/tui/src/{index.tsx,app.tsx,runtime.tsx}`
- 运行时与上下文：`packages/tui/src/context/{client,event,data,route,location,permission,session-tabs,session-tabs-model,session-terminals,local,theme,keymap,args,storage,prompt,editor,attention,update-notification,panel,media,runtime,log,exit,epilogue}.tsx`、`packages/tui/src/config/*`、`packages/tui/src/ui/*`
- 路由与交互：`packages/tui/src/routes/{home,session}/*`、`packages/tui/src/component/{prompt,session-frame,session-tabs*,terminal-pane,patch-diff,command-palette,dialog-*,reconnecting,startup-loading,migration-overlay}.tsx`、`packages/tui/src/prompt/*`、`packages/tui/src/util/*`
- 插件与内置：`packages/tui/src/plugin/*`、`packages/tui/src/feature-plugins/{home,prompt,sidebar,system}/**`、`packages/plugin/src/tui/context.ts`、`packages/theme/src/tui/*`、`packages/client/src/solid/{connection.ts,data.ts,pty.ts}`
- 测试与资源：`packages/tui/test/**`、`packages/tui/perf/*`、`packages/tui/src/mini/*`、`packages/tui/src/devtools/*`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
