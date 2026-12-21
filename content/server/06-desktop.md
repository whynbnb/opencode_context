---
level: 深入
minutes: 14
summary: OpenCode Rune（packages/desktop）的 Rust/Rune 架构：四层渐进披露与三车道、Kernel/Tick 四阶段、opencode-kit 多服务器与 sidecar、session-view/存储、Psychoscript 插件宿主、终端/浏览器/MCP Apps/Office 引擎，以及更新与性能工程。
tags: [Desktop, Rune, Rust, 多服务器, 插件, 性能]
questions:
  - OpenCode Rune 的总体分层、三车道规则和宿主形态（native/Web/安装器/侧车）是什么？
  - Kernel、Runtime 与每帧 Tick 的四阶段如何组织状态、调度、覆盖层和命令？
  - Desktop 如何连接本地/远程与多个服务器，并管理 sidecar 进程和会话存储？
  - Psychoscript 插件契约、信任边界、热重载与内置插件如何工作？终端/浏览器/Office 的进程边界是什么？
source: OpenCode v2.6.7 (adc7011828)
---
# Desktop 架构：OpenCode Rune 与 Rust 客户端

:::detail 范围与源码依据
> 对应源码：`packages/desktop/ARCHITECTURE.md`、`apps/desktop/README.md`、`Cargo.toml`、`packages/desktop/apps/desktop/src/{lib.rs,main.rs,app.rs,tick.rs,kernel.rs,exports.rs,shell/*,session/*,workspace/*,surfaces/*,dialogs/*,plugin_host/*}`、`packages/desktop/features/*`、`packages/desktop/crates/{opencode-kernel,opencode-runtime,opencode-kit,opencode-servers,opencode-storage,opencode-ui,opencode-pickers,opencode-code-view,session-view,opencode-plugin-spec,opencode-plugin-runtime,terminal,browser-pane,browser-policy,browser-extensions,update-delta,tar-zst,authenticode,win-install,opencode-i18n}/*`、`packages/desktop/plugins/*`、`packages/desktop/apps/{web,installer,desktop-thin,desktop-library}/*`

OpenCode 2.x 的 Desktop 是 **OpenCode Rune**：用上游 `anomalyco/rune` 的 Rust 原生 GPU UI 框架从零重写的客户端（替代旧 SolidJS/Electron 实现），同一套代码编译为原生 macOS/Windows/Linux 应用与 `wasm32`/WebGPU 浏览器版。它不是 Electron/Solid 外壳：自绘窗口、无 DOM、启动不带 Chromium；内置浏览器与 Office 预览都是按需下载的独立 sidecar。本章按分层、内核、连接、会话存储、UI、插件、原生引擎与系统工程展开。
:::

## 1. 定位与总体架构

:::card Rune 与 OpenCode Rune
- 基于上游 `anomalyco/rune`（`rune`、`rune-kit`、`rune-psychoscript`、`rune-update` 等）的 Rust 原生 GPU UI 应用运行时；OpenCode Rune 是 `packages/desktop` 中的完整桌面客户端。
- 自绘渲染（Metal / DX12 / Vulkan / WebGPU + CPU 回退），无 DOM；原生应用与 `wasm32` Web 版共享大部分 `opencode-desktop` 库与业务代码。
- 精确规模（v2.6.7）：workspace members 76（`apps/*` 5、`features/*` 39、`crates/*` 32），另有 4 个 excluded manifest（`apps/browser-engine`、`apps/office-engine`、`crates/office-preview`、`tools/terminal-wasm`）；内置 Psychoscript 插件 18 个；Rust edition 2024、toolchain 1.99.1、Rune pin 唯一 rev。
:::

:::card 渐进披露四层
- Tier 1 `plugins/<id>/`：内置 Psychoscript JS 插件（CommonJS，`plugin.toml` + `init.js` 窗口 half + 可选 `app.js` 进程 half），由 `contract.json` 驱动，热重载无需 Rust 编译。
- Tier 2 `features/<id>/`：39 个互不依赖的 Rust 特性 crate（`opencode-feature-*`），多为 `#![forbid(unsafe_code)]`，入口使用 `&dyn *Host` 对象安全边界。
- Tier 3 `crates/<id>/`：32 个共享库（内核/UI/runtime/客户端/存储/搜索/终端/插件/更新等）；Tier 4 `apps/<id>/`：`desktop`、`web`、`installer`、`desktop-thin`、`desktop-library` 宿主与 workspace 外 sidecar。
:::

:::card 三车道特性规则
- **Lane A（默认）**：`plugins/<id>/` 写对话框、面板、设置页、composer pill、命令、菜单、MCP tools 等，0 ms Rust 编译。
- **Lane B**：`features/<id>/` 写 GPU shader、帧录制、重本地索引、OS 引擎或亚毫秒热路径，仅编译 leaf crate。
- **Lane C**：`crates/<id>/` 写可复用库或可嵌入 Rune app 的 surface。
- 不要把 Lane B Rust 引擎包一层薄 Lane A JS 壳；`contract.json` 只允许新增可复用 UI 原语或通用服务（1.x 只增不改）。脚手架 `scripts/new-feature.sh|ps1` 可生成三车道骨架并自动接线。
:::

:::detail 四层结构、守卫规则与代码规模
| Tier | 目录 | 规模与说明 |
| --- | --- | --- |
| Tier 1 | `plugins/<id>/` | 18 个内置插件；`plugin.toml`、`init.js`（`defineWindow`）、可选 `app.js`（`defineApp`）、本地模块/图标/locales；由 `build.rs` 嵌入为 `.psbc`/`.psbcpack`，debug 可直接从 `plugins/` 读盘热更新 |
| Tier 2 | `features/<id>/` | 39 个 `opencode-feature-*` crate；零兄弟依赖、零 `apps` 依赖；FFI/GPU 白名单为 `egg`、`office`、`open-in`、`updater` |
| Tier 3 | `crates/<id>/` | 32 个 workspace crate（`crates/` 目录 33 个，`office-preview` 被 exclude）；不依赖 `features`/`apps` |
| Tier 4 | `apps/<id>/` | `desktop`（共享库+薄 bin）、`web`、`installer`、`desktop-thin`、`desktop-library`；workspace 外 sidecar `browser-engine`、`office-engine` 与 `tools/terminal-wasm` |

- 依赖方向严格向下：`apps → features → kernel/ui/runtime/servers/platform/session-view/code-view`；`scripts/arch-check.sh` 与 `scripts/guardrails.sh`（14 项）强制分层、根 `src/*.rs <= 10`、单文件 `<= 800` 行（warn）/`<= 1500` 行（error）、`struct App` 有效字段 `<= 94`、内置插件 CommonJS、Rune rev 唯一等；`dialog-size.sh` 约束 `DialogSize` 预设（Normal 480×368 / Large 680×600 / XLarge 880×680）。
- `apps/desktop/src` 下有 793 个 `.rs` 文件，根目录仅 `app.rs`、`exports.rs`、`kernel.rs`、`lib.rs`、`main.rs`、`tick.rs`；`contract.json` version **1.22** 含 tokens 56、enums 88、types 316、contributions 20、services 44、nodes 63、manifest 字段 16，SlotName 19、MenuName 6、Capability 14；i18n 有 64 个 locale。
- **“无自动化测试”政策**：Rust 侧无 `#[test]`/`#[cfg(test)]`/mock/快照/fuzz（`arch-check.sh` 强制），验证靠运行 app（`--fixture`、story、live）、`--snap`/`--tree`/`--script`、headless harness 与 `perf/pre-release.ts`；前端 TUI 的测试体系见 [TUI 架构](open:server-05-tui)。
- 关联章节：[插件扩展与 MCP](open:extend-02-plugins-mcp)、[扩展开发入门](open:extend-03-extension-guide)、[TUI 架构](open:server-05-tui)。
:::

## 2. 宿主形态与构建目标

:::card desktop / web / installer 宿主
- `apps/desktop`（`opencode-desktop`）：共享库 `opencode_desktop`（`src/lib.rs`）加薄原生 bin（`src/main.rs` 仅全局分配器与 `run_native()`）；`spec(init)` 提供 `scenes/fonts/families/setup/poll/on_key`，默认窗口 1280×800。
- `apps/web`（`opencode-web`）：仅 `wasm32` 依赖 `opencode-desktop`（`default-features=false, features=["embed-plugins"]`），不重复 `features/*` 依赖；`src/{lib.rs,web.rs,browser_history.rs}` + `boot.js`/`index.html`/`sw.js`/`warm.js` + PWA manifest + WOFF2 字体；查询参数 `?server/?session/?settings/?debug/?zoom/?theme=` 白名单解析。
- Windows 打包使用 `apps/desktop-thin`（薄 exe）加载 `apps/desktop-library`（`opencode-desktop.dll`），避免 Defender 首扫大 exe；`apps/installer` 是 per-user 安装引导器（内嵌 `.tar.zst`、Electron 兼容参数、注册快捷方式/Apps & features/`opencode://` scheme）。
:::

:::card native 与 wasm32 差异
- 渲染：native 用 Metal/DX12/Vulkan，wasm 用 WebGPU + 2D CPU canvas 回退（`RUNE_CPU_FIRST=only`）；时间：wasm 禁用 `std::time::Instant`/`SystemTime::now`，统一 `rune::time::Instant`/`opencode_platform::wall`。
- HTTP：native 用 `ureq` + `net-trust`（OS 根证书并集）；wasm 用 `ureq_web`（浏览器 `fetch`、`AbortController`、流式 SSE）。存储：native SQLite（写回+草稿日志+profile lease）；wasm `localStorage` + IndexedDB。
- 终端：native 静态 FFI `libghostty-vt`（scrollback 10,000）；wasm 懒加载每会话一个 `terminal.wasm` 实例（scrollback 2,000）。浏览器 sidecar 仅 native；Office 仅 native；第三方 GUI 插件在 v2.6.6 起支持 Web 与远程服务器（HTTP `include=files`）。
- 自动更新、系统托盘、原生菜单、外部打开、本地文件对话框、通知等仅 native；`#[cfg(not(target_arch="wasm32"))]` 门控。
:::

:::card 独立 sidecar 与构建 profile
- sidecar 按需下载并校验：`apps/browser-engine`（CEF 158.1.0，私有 AF_UNIX socket，Mach-port/IOSurface/D3D11/dmabuf 帧传输，15s UI 重连宽限，0 tab 后 300s 退出）、`apps/office-engine`（BetterOffice 布局 + Vello 渲染，stdio 二进制帧 `office-protocol`，GPU 零拷贝 lanes）、`tools/terminal-wasm`（零导入 Ghostty VT wasm cdylib）。
- profile：`dev`/`dev-fast`（热 crate 优化、冷 crate `-O0`）、`release-quick`、`release-thin`、`perf`、`release`（fat LTO + PGO）；`build.rs` 嵌入插件字节码/资产/字体/语言/代码分层；`RUNE_GPU_BACKEND=wgpu` 可切 wgpu，`RUNE_CPU_FIRST` 可走 CPU-first。
:::

:::detail 宿主装配、native/wasm 差异表与构建细节
- **`apps/desktop` 装配**：`init_features()` 配置 `StoragePort`、`opencode_storage::configure_runner`、keymap、`rune_mcp`、updater、settings、可选 office 与 native `servers::init_sidecar()`；字体包含 Inter Variable + OpenMono + Nerd 图标 PUA 惰性 + CommitMono 按需；`rune_app(spec)` 配置 `AppCompositor`、GPU 后端、`ambient_fps=60` / `reveal_fps=30` / `unfocused_fps=30` / `SETTINGS_UNFOCUSED_FPS=15`、`.resize_sync(On)`、IME/焦点/电源/可见性回调、`tab_visits_controls(true)`、`.trim_c_heap_at_rest(true)`、`.release_gpu_when_minimized(30s)`、`.release_gpu_when_closed()` 等。
- **`run_native()` 顺序要点**：Windows self-trampoline → `askpass` → stdio 控制台清理 → Windows PCA/安装目录处理 → `updater::apply::run_if_asked` → Linux AppImage / mimalloc 配置 → 线程分配器 tag → `launch::trace::begin`/telemetry → `init_features` → `rune::handoff::enter_main` → 写插件类型 CLI 提前返回 → `single_instance` → `storage::start/claimed` → `servers::sidecar::start()` + `launch::head_start()` → macOS GPU prewarm → 外观/主题预热（默认 `oc-2`）→ browser/office engine home → drive 模式提前返回 → 平台/通知/字体/图标 → `windows::launch()`。
- **生命周期回调**：`.on_ready`（`hydrate_deferred_launch`、`storage::presented`、`launch::ready`）、`.on_frame_observed/encoded/drawn`（刷新率、telemetry、motion log、perf、diag capture）、`.on_close`（plugin before quit、browser sidecar shutdown、plugin dispose/aux_windows/embeds、`scheduler.run_close`、`save_on_close`）、`.on_rest(App::rest)`。
- **`apps/web`**：`web.rs` 由 `page_args` 解析白名单 query；Inline JS 处理 pointer、CPU canvas 降级、键盘收起、DPR；`playground` feature 提供 preview 单次 launch 状态机；启动并行预加载 WOFF2 与 `app_bg.wasm`；`visibility(false)` 执行完整 `rest_all`；`scripts/web-clock.ts` 检查禁止 wasm 使用原生时钟，`web-warm.mjs` 生成预热列表。
- **native vs wasm32 对照**：

| 能力 | native | wasm32 / Web |
| --- | --- | --- |
| 渲染 | Metal / DX12 / Vulkan + CPU 回退 | WebGPU + 2D CPU canvas 回退 |
| HTTP/SSE | `ureq` + `net-trust`，原生 SSE reactor | `ureq_web` + `fetch` 流式读取 |
| 存储 | SQLite 写回 + draft journal + lease | `localStorage` + IndexedDB |
| 终端 | 原生 `libghostty-vt`，scrollback 10,000 | 懒加载 `terminal.wasm`，scrollback 2,000 |
| 浏览器 sidecar | CEF 158 sidecar | 无（`EngineStatus::Unsupported`） |
| Office | 可选 `office` feature + 懒下载 sidecar | 仅 native 编译 |
| 插件 | 字节码 + 本地目录 + 热重载 | 仅预编译 `.psbc` + 远程 GUI 插件 `include=files` |
| 系统能力 | 自动更新、托盘、原生菜单、外部打开、本地对话框、通知 | 浏览器对应 API，部分不可用 |

- **Windows 薄壳**：`apps/desktop-thin` 直接挂 `servers::sidecar::trampoline` 零依赖退出，`apps/desktop-library` 导出 `opencode_desktop_app` cdylib（空壳 on 非 Windows）；原因是 Defender 扫描新 exe（30–36 ms/MiB）而库不扫描。
- **sidecar 详情**：`browser-engine` 用 `cef = "=158.1.0"`、`browser-policy`，`cef-dll-sys`，引擎/扩展/CDP ledger/cookies/dmabuf/d3d/cpu transport/preview/wire/helper 等模块；启动需信任校验（Windows publisher/Anomaly CN、macOS team `5NZ4Q7NXJ4` codesign、Linux 构建期 sha256 fail-closed）；`office-engine` v0.5.1 与 `office-protocol`（`PROTOCOL_VERSION` + `OFFICE_ENGINE_REVISION`）通信，`raster/worker/d3d_lane` 支持 DX12/IOSurface/mac/win/swizzle GPU 共享纹理；`tools/terminal-wasm` 独立 workspace、`wasm32-unknown-unknown` 零导入、release `opt-level="z"` + LTO + strip。
- **构建 profile**：`dev`（workspace opt-level 0、热 crate `-O3`、冷 crate `-O0`）、`dev-fast`、`release-quick`、`release-thin`、`perf`、`release`（fat LTO + PGO，25–60 分钟）；`build.rs` 含 `delay_loaded.rs`、`embed_plugins.rs`、`host_chunks.rs`、`web_plugins.rs`，产物含 `.psbc`/`.psbcpack` 与代码分层信息；`Cargo.toml` 中对 Rune 依赖的 rev 必须一致（Rule 11）。
- **文档已知不一致（实现以源码为准）**：`ARCHITECTURE.md` 列出但源码不存在的 `opencode-runtime/server_pool` 与 `opencode-kit/servers/sync`；README 的 “111-story playground” 与 `stories/order.rs` 的 144 条不一致；`features/browser` 注释写 Chromium 156 而 CEF pin 为 158.1.0。
:::

## 3. 内核与逐帧运行时

:::card opencode-kernel：四个正交注册表
- `StateSlots` + 静态 `Slot<T>`（密集索引、每个值包在 `rune::Tracked<T>` 参与响应式订阅/失效）；`OverlayStack` + `OverlayDispatcher`（overlay layer/key band/escape band，启动期 Kahn 拓扑排序）。
- `LifecycleScheduler`（`Phase::{Ingest,Derive,React,Persist}`、`Stage::new`、`Scheduled.after/.after_all/.per_server`、`System`/`SetupFn`/`RestFn`/`VisibilityFn`/`CloseFn`）。
- `CommandRegistry`（命令 id/key/description/slash/when/section/hidden/keybind）与 `Feature<S>` trait；宿主 trait `AppEnv`/`AppFeedback`/`AppOverlays`。
- `KernelBuilder` 接线并 `build()` 时用 Kahn 拓扑排序校验 stage/overlay/key band/escape band/after 边/系统名唯一性，重复或环直接 panic，注册顺序无关（同 stage 无依赖系统按名字字典序）。
:::

:::card opencode-runtime：纯 headless 状态机库
- 无 UI/存储/Rune 渲染依赖，`#![forbid(unsafe_code)]`；含 `catalog`（会话目录查找、成本索引）、`composer_mode`、`detail`、`draft`、`idle`、`pairing`、`pins`、`recent_page`、`saved_list`、`sections`、`server_machine`、`session_cost`、`transcript_edits`、`types`、`window` 与数十个 `machines/*`（archive_trail、aux_window、boot_notice、composer_undo、context_window、deep_link、fork、location_flags、location_missing、memory_reclaim、new_session、pages、plugin_dnd、plugin_warmth、request_reads、resync、rewind、send_failed、send_reason、stop、stream_slice、tab_hibernate、tab_undo、viewed、vm_gc）。
- 注意：架构文档提到的 `server_pool` 在 v2.6.7 源码不存在；多服务器状态机实际在 `opencode-servers` 与 `workspace/servers/runtime.rs`。
- `apps/desktop/src/session/events/edits.rs` 的 `TranscriptEdits` 按 cell id + version 追踪被修改会话，供 `working.sync` 做增量检查。
:::

:::card 每帧 Tick 的四阶段
- `tick.rs` 定义 14 个 stage：**Ingest** `ingest.hydrate → ingest.servers → ingest.local → ingest.dispatch → ingest.session_pre → ingest.pages → ingest.stream`；**Derive** `derive.timeline → derive.search → derive.composer`；**React** `react.panels → react.status → react.shell`；**Persist** `persist.flush`。
- `poll(s, now, tx) -> bool`：`TICK_FRAME` 的 `try_fast_exit`（无变化帧 O(1) 退出）→ preamble 缓存 → `select_poll_cadence`（`PollMode::{Full,Quiet,Drag,SameFrame}` + `skip_mask`）→ 按 resolved schedule_id 缓存 skip flags 逐系统执行 → `run_poll_tail`（内存回收/perf/end_poll）→ `view::pose::poll_timeline`（不受 skip_mask 影响的 sticky-fade）→ 需要时重绘或认证下次 fast exit。
- `poll_stream` 排空 SSE/WS 与 fixture 回放队列，`poll_submit` 处理提交计时器；`setup` 注册存储/窗口/插件初始化，`visibility` 处理显示/隐藏时的 flush 与 wasm `rest_all`。
- 帧率上限：`AMBIENT_FPS=60`、`REVEAL_FPS=30`、`UNFOCUSED_FPS=30`、`SETTINGS_UNFOCUSED_FPS=15`；native 虚拟行冷预算 `(4 MiB, 2048)`。
:::

:::detail Kernel/Runtime/Tick 的关键类型与调度细节
- **`opencode-kernel`**（`crates/opencode-kernel/src/`）：`slots.rs` 的 `StateSlots`/`Slot<T>` 提供 `get/get_mut/untracked/touch/version/cell_id/get_two_mut/get_or_default_untracked`，读写参与 Rune 响应式订阅；`overlay/` 的 `OverlayStack/OverlayDispatcher/OverlayRegistration/OverlayLayer/KeyBand/EscapeBand` 通过 `resolve.rs` 的 Kahn 拓扑排序在启动期校验重复/未声明/环/后向边，运行期零排序，`step(&mut overlays, event)` 推进；`scheduler/` 提供 `run_all_indexed/run_setup/run_rest/run_visibility/run_close/run_per_server`；`commands.rs` 的 `CommandEntry` 含 `id/key/.describe/.slash/.when/.section/.hidden/.titled/.keybind/.bind_id` 等；`host.rs` 的 `AppEnv` 提供 `clock/now_ms/now_minute_ms/now_second_ms/zoom/spellcheck/reduced_motion/is_live/persists/is_headless/waker/active_session_id/panel_root`，`AppFeedback` 提供 `toast_say/succeed/fail`，`AppOverlays` 提供 `on_overlay_opened/closed`。
- **Overlays/Keys/Commands**：视觉层 `overlays::layer::ALL` 底→顶为 `SURFACE_POPOVER → SWITCHER → MEDIA_LIGHTBOX → ACTION_DIALOG → FLOATING_CHROME → DIALOG → ELEVATED_DIALOG → CHROME_POPUP → PLUGIN_TOP → TOAST`，`shell/view/mod.rs` 用 `overlay_dispatcher.render_all` 渲染并用 `El::portal` 挂内联宿主层与辅助插件窗口；按键带 `POPUP → MODAL → MID → LOW`（4 个，编译期断言），页面 Escape 带 `CHROME → SESSION_ACTION → PAGE_POPOVER → FALLBACK`，`shell/input/escape.rs` 先步进 `OverlayStack` 再按 band 执行；快捷键由 `crates/opencode-ui/src/keymap/mod.rs` 的静态 `Bind` 表与 `shell/input/shortcuts.rs` 的 `TABLE` + `Phase::{WindowAccelerator, BeforePlugins, AfterPlugins, Global}` 提供，`shortcuts::validate(&kernel.commands)` 启动期校验每个 `Target::Command` 都有对应 `bind_id`。
- **`kernel.rs::build()`**：注册约 80 个静态 `Slot` 与 50+ `Feature` 实例（含 `annotations`、`composer-input`、`connect`、`files`、`find`、`history`、`inbox`、`mcp`、`mentions`、`narrow`、`notifications`、`panels`、`projects`、`restore`、`review`、`session-menu`、`settings`、`subagents`、`switcher`、`timeline-extras`、`tips`、`workspace-tools`、`windows` 以及条件 `office`/`browser`/`dictation`/`open-in`/`updater`/`diag_viewer` 等），大量 core overlay/escape layer/命令；`App` 实现宿主 trait 并用宏转发到 `App`/`servers::runtime`；`APP_FIELD_CEILING = 94`。
- **`opencode-runtime` 模块细节**：`catalog`（`THRESHOLD=128`、`MAX_SERVERS=8`）、`composer_mode`、`detail`（7 类/5 预设）、`idle`（`AFTER=1s`）、`server_machine`（`CONNECT_TIMEOUT_MS=75_000`）、`types`（`ZOOM_LEVELS`、`ZOOM_MIN/MAX`、`NotifyKind(s)`、`TabStatus`、`TabSummary`、`SendResult`）、`window::life::Life` 等；`transcript_edits` 按 cell id+version 追踪修改，`working.sync` 用 `WorkingStamp` 门控分 `Idle|ActiveOnly|Full` 三模式，避免每 token 全量扫描。
- **Tick 细节**：`poll` 在 `frame-profile` 作用域下运行；`SpanBatch` 仅在 perf monitor 打开时启用；`run_preamble`/`sync_preamble` 计算 `second_ticked`；`select_poll_cadence` 产出 `PollCadenceDecision { mode, interactive_frame, scroll_or_drag, skip_mask }` 并设置线程局部 `CURRENT_POLL_MODE/CURRENT_INTERACTIVE_FRAME/CURRENT_SCROLL_OR_DRAG/CURRENT_FRAME_CHANGED`；被 `should_skip_system` 跳过的系统返回 false；`take_skip_plan` 为每个 resolved schedule_id 缓存 4B skip flags + `fast_exit_ok`；`poll_stream` 处理 `fixture_run.playback`、`demo.*`/`fixture.page` 与统一 `STOP_WAKE_KEY` 的 stop 超时唤醒；`poll_submit` 合并 `queue_timers`/`start_timers`；`setup` 注册 `storage::on_ready`、`listen_outbox`、`windows::peer::set_waker`、icons/turn_diffs/MATH 唤醒、browser/launch/plugin_host 初始化与 `scheduler.run_setup`；`visibility` 调用 `incoming::on_visibility`、`servers::health::on_visibility`、`scheduler.run_visibility` 并在隐藏时 flush placement/draft/restore（180s 冷却 `HIDE_SNAPSHOT_COOLDOWN_SECS`）与 `storage::flush(Hide)`；wasm 额外 `memory_reclaim::resume_visible` / `rest_all`。
- **Feature 双文件模式**：`features/<id>/src/lib.rs` 暴露纯状态机 + `&dyn <Pascal>Host` trait + `poll/view`；`apps/desktop/src/{surfaces,dialogs,session,shell,workspace}/<snake>.rs` 实现 `<Pascal>Host`（`impl_app_slot_methods!` 读 `self.kernel.slots.get(&SLOT)`）与 `Feature<App>::register`（`register_slot`/`register_overlay`/`register_escape_layer`/`add_command`/`schedule`/`add_setup/rest/visibility/close`）；`App` 用 `delegate_app_host_methods!`/`forward_*` 转发到 `App` 或 `servers::runtime`（`active_server`、`switch_server`、`handle_shortcut` 等）。
:::

## 4. 服务器连接、多服务器与本地 Sidecar

:::card opencode-kit：可复用 HTTP/SSE/WS 客户端
- `Server` 持有 `base`/`auth`（Basic `opencode:<pw>`）/`media_refs`/`remote_files`/`scope`（`ServerKey` 隔离 per-server 元数据）；认证来源优先 `OPENCODE_SERVER_PASSWORD`、其次 `local_service::password_for_base`，再其次连接链接密码；`Debug` 隐藏 userinfo；`DEFAULT_SERVER = "http://127.0.0.1:4096"`（`OPENCODE_SERVER_URL` 可覆盖）。
- 请求：GET/写默认 15s；`admission_timeout(body_bytes) = 15s + body/256KiB`；`get_ready` 对 503 做 0.25→4s 退避 5 次；`write_bytes` 校验 prompt 返回的 `data.id` 与发送 id 一致，否则保留 outbox 重试；`SseStreamFilter` 与 native SSE reactor 共享单线程 poller。
- 本地服务发现：读取 `service.json`（`XDG_STATE_HOME/opencode/service.json` → `OPENCODE_CONFIG_DIR/service.json` → `XDG_CONFIG_HOME/opencode/service.json`）；`OPENCODE_SERVER_URL` 显式设置优先，否则优先注册服务（250ms TCP + `/api/info` 探测），再 `DEFAULT_SERVER`；只对同 loopback 端口注入注册密码。
:::

:::card 多服务器管理
- `opencode-servers` 是纯 headless 多服务器状态机：`controllers`（`Slot::{Absent,Starting,Live,Unauthorized}`，按首次列出顺序）、`health`（每 server `/api/info` 探测，`SERVER_HEALTH_POLL_MS=10_000`）、`plugin_server`（`PLUGIN_CONNECT_TIMEOUT_MS=120_000`）、`sidecar`（`ConnectMode::{Initial,Reconnect}`，多调用者共享 attempt）、`registry`（`ServerConn::{Sidecar,Http,Plugin}`）、`home`/`home_load`、`tabs`（跨 server 混合窗口标签 schema `WindowDoc`/`SessionTab`）、`settings`、`migration/{window,global}`。
- `workspace/servers/runtime.rs`：每个 server 的 `SharedServerPeer`（共享事件流+会话副本）随首个窗口创建、最后成员离开销毁；每个窗口为每 server 持有一个 `Half`，同一时刻只 checkout 一个 server 到 `s.sessions`/`s.source` 平面；`with_server` 临时 checkout，`switch` 切换页面 server，`turn_scope` 保证每帧从页面 server 开始，`Checkout::snap` 保存非活动 server 的标签标记与标题；`per_server` 系统负责 parked/background server 轮询。
:::

:::card Desktop 的本地 Sidecar 生命周期
- `servers/sidecar/`：`cli.rs` 解析/暂存/校验 `opencode` CLI 到 `<data>/cli/<version>-<arch>-<fingerprint>/`；`probe.rs` 读取 `service.json` 并以 `/api/info` 探测，判断 `ServiceState::{Ready,Waiting,Failed}` 与 `PtyMode`；`service.rs` 复用 `packages/client/src/promise/service.ts` 语义（已运行则 adopt + 后台 verify/upgrade，否则 `opencode serve --service` detached spawn 并等注册+`/api/info`；关闭期限 10s、日志 flush 1.5s）；`process.rs` 负责 detached spawn/liveness/优雅与强制终止；`trampoline.rs` 在 Windows 用短命复制自身打破父进程归组（`--spawn-detached`，stdin 门控 `START_TOKEN/ACK_TOKEN/ABORT_TOKEN`）；`pty_handoff.rs` 负责持久 PTY 交接。
- 禁用本地 server：`--no-local-server`、`OPENCODE_NO_LOCAL_SERVER` 或 Settings `disable_local_server`；禁用时 `servers::runtime::bind_remote_only()`，`launch::Phase::Unlisted`。
- 连接状态 `Link::{Connecting,Online,Reopening,Suspect,Slow,Offline,Intercepted,SignedOut,...}`，`QUIET=2.0s`、`SUSPECT_FOR=47.0s`（45s idle + 2s）；401 后 controller 进入 `Unauthorized` 直到重新登录。
:::

:::detail opencode-kit 模块、多服务器状态机与 sidecar 细节
- **`opencode-kit` 模块**（`crates/opencode-kit/src/`）：`async_task`、`client`（含 `browser_rpc/`、`mcp/`、`plugins.rs`、`jobs.rs`、`automations.rs`、`transcription.rs`、`voice.rs` 等）、`browser_rpc`、`mcp`、`integration`、`json`(lenient)、`local_service`、`machine_path`、`mention`、`model`、`pairing`、`path`、`persistent_pty`、`plain_error`、`project`、`prompt`、`pty`、`quote`、`servers`、`session_ops`、`wire_error`。
- **客户端与连接**（`client/`）：`client.rs` 的 `Server` 组合连接池（`OnceLock<(String, ureq::Agent)>`）与 `flight::TransportState`；`worker.rs` 每窗口串行 fetch 队列 + 串行 write 队列，仅有工作时借用共享 task pool；每个 server 的 `/api/event` 只读一次（`hub::EventHub` 广播/coalesce/fanout/filter）；常量 `CONNECT_TIMEOUT=2s`、`RECONNECT_DELAY_MS=1000`、`SEQUENCE_HANDOFF_MS=250`、`SESSION_INDEX_LIMIT=500`、`SESSION_INDEX_PATH="/api/session?parentID=null&archived=false&order=desc&limit=500"`；`Incoming` 枚举包含零 DOM 快路径 `Event`/`Delta`/`StepStreamed`/`PartLifecycle`/`UsageUpdated`/`ToolProgress`/`ToolEvent`/`StreamDown`/`Unanswered`；`hub/coalesce.rs` 合并重复工具进度与流式增量，`hub/filter.rs` 提供 `SseStreamFilter`。
- **SSE/WS**：`sse/mod.rs` 帧解析 `FRAME_LIMIT=32 MiB`，2s 握手到 `server.connected`，非法 JSON 触发重连/resync；`sse/dial.rs` native TLS + gzip 增量解码；`sse/framing/*` 借用式零分配解析 + SWAR/并行；`sse_reactor/` native 单 `1 MiB` 栈 poller 线程（`READ_BUF=16 KiB`、gzip scratch 8 KiB，归零退出）；`web.rs` wasm 用 `fetch` + streamed reader + `JsFuture`，`auth.rs` 检测 SSO/代理拦截，`backoff.rs` 读取 `Retry-After`，`lifecycle.rs` 处理 `pagehide`/`pageshow` 暂停恢复；`streams.rs::verify` 在网络变化/唤醒后校验 stream（wasm no-op）。
- **缓存/去重**：`etag_cache.rs` native LRU 64 entries / 4 MiB / entry 1 MiB / header 512 B，仅条件 GET `If-None-Match` → 304 后共享，跳过 `/api/experimental/env-secret`、`/api/credential`、`/api/pair`、`/api/fs/read`、`/api/experimental/machine/file` 等敏感/文件路由；`flight.rs` 并发 GET singleflight，写/失效/重连/位置恢复后重新开始。
- **`opencode-servers` 细节**：`controllers.rs` 的 `Attempt` 隔离陈旧回调；`health.rs` 的 `Health::{Probe,Checking,Incompatible,Starting,Auth,Stopped}` 与 `Input::{Staged{stage}, Endpoint{http,managed}}`；`plugin_server.rs` 的 `PluginStage::{Stopped,Starting,Auth,Failed,Incompatible}` 与 `PluginStatus`；`sidecar.rs` 的 `State::{Connecting,Ready,Reconnecting,Failed,Disposed}` 与共享 attempt；`home_load.rs` 常量 `HOME_SESSIONS_STALE_MS=30_000`、`FETCH/CONNECT_TIMEOUT_MS=30_000/15_000`、`PLACEHOLDER_DELAY_MS=250`、`REVEAL_MS=200`；`settings.rs` 的 `SERVER_RETRY_TIMEOUT_MS=35_000`；`migration` 迁移旧 `opencode.window.<id>.dat`/`tabs.json`/`ui.json`/`servers.json` 到混合 server 结构。
- **Sidecar 细节**（`workspace/servers/sidecar/`）：`cli.rs` 暂存常量 `STAGE_HASH_CHUNK=64 KiB`、`STAGE_SAMPLE_THRESHOLD=256 KiB`、`STAGE_FINGERPRINT_BYTES=6`，候选回退 PATH/login-shell PATH/`~/.opencode/bin`/`~/.bun/bin`/`~/.local/bin`；`service.rs` 对应 `SHUTDOWN_DEADLINE_MS=10_000`、`SHUTDOWN_LOG_FLUSH_MS=1_500`，已运行服务 adopt + 后台 verify/upgrade，否则 detached spawn `opencode serve --service`；`probe.rs` 的 `Decision`/`ServiceState`/`PtyMode` 与错误 `ERR_CLI_NOT_FOUND`/`ERR_INCOMPATIBLE_PROTOCOL`/`ERR_START_FAILED`；`trampoline.rs` 用 stdin 的 `START_TOKEN=b'G'`/`ACK_TOKEN=b'K'`/`ABORT_TOKEN=b'A'` 门控，仅继承 stderr，等待 ACK 后退出，只用 std + 4 个 kernel32 调用；`version_notice.rs` 通过 `VERSION_NOTICE` 槽提示版本不匹配；`shell_env.rs` 探测登录 shell PATH。
- **发现与认证细节**（`local_service.rs`）：`service.json` 支持 `url`+`password` 或 CLI 配置 `hostname`+`port`+`password`（host 仅接受 localhost/127.0.0.1/::1/0.0.0.0/::）；`OPENCODE_DESKTOP_SERVER_CHANNEL=local` 时用 `service-local.json`，`OPENCODE_RUNE_SERVICE_FILE` 可改文件名；`discover_with_service` 优先显式 `OPENCODE_SERVER_URL`，否则注册服务（`reachable` 250ms TCP + `/api/info` 识别），再 `DEFAULT_SERVER`，都不可达时回退注册候选；`registered()` 提供快速路径；`remember_page_password` 记录 wasm `?password=` 到进程内 `PAGE_PASSWORDS`。
:::

## 5. 会话、时间线与存储

:::card 会话模型与事件摄入
- `opencode-kit::model`：`SessionInfo`（`size_of == 136` 锁）、`SessionCold`/`SessionRare`/`SessionMetadata`、`Project`、`Message`/`Assistant`、`Transcript`（`messages`、`cold: Packing`、`append_proofs`、`structural_rev`、`index`）、`Parts`/`Part`（`<= 40`，box 冷 payload）、`Pending`、`Inbox`/`Delivery`、`job`、`automation`、`catalog`（`Model <= 128`）、`plugin`、`cold_chunks`（`Hot`/`Tiered` packing + zstd，`COLD_CHUNK_TARGET_BYTES = 64 KiB`）、`parse/*`（零 DOM 并行解析）、interner（`InternedStr/Dir/ToolName`/`PackedTokens`）、`secret`、`reasoning`、`prose`、`turn`、`compaction`、`attachment` 等。
- `session/events/`：`incoming.rs` 排空 SSE/WS 与 fixture 队列、`begin_frame_slice`、`on_visibility/on_focus/on_power`；`react.rs` 把事件应用到 transcripts/sessions/running/stops/requests/inboxes；`edits.rs` 的 `TranscriptEdits` 按 cell id + version 追踪被改会话；`tool_progress.rs`/`child_summary.rs`/`invalidate.rs` 分工处理。
- `session/pages/`：页面加载/缓存/冷打包与近顶解包状态机（`machines/poll/worker/ready/sync/shown/bridge/cache_ref/cold_pack`），`cold_pack` 委托 `opencode-feature-cold-pack`；`session/composer/` 处理附件/mention/slash/建议/历史/撤销/secret/行评论/dropzone/free_limit/dictation；`session/inbox/` 处理 prompt 队列、outbox、失败重试、stop、archive、move。
:::

:::card session-view 与时间线
- `crates/session-view` 是虚拟化会话时间线库，基于 `opencode-ui`、无桌面 shell 假设；核心 `TimelineHost` trait（约 150+ 个带默认实现的方法：`transcript`/`transcript_version`/`transcript_changed_from`/`expanded`/`working_state`/`media_store`/`find_*`/`subagent_*`/`timeline_detail`/`turn_diffs`/`code_block*`/`secret_*`/`record_cache_lookup` 等）与 `ViewState` + `delegate_view_state!` 宏；入口 `timeline_area`/`read_only`/`overlays`/`poll`/`poll_math`。
- 子模块覆盖投影/行构建/行高缓存（`stamp_cache KEPT=8`、`group_hash`）、Markdown 与流式表格增量格式化（`table_fmt/*`）、工具分组/详情/diff/execute/script/媒体、composer、dock（permission/question/secret/knobs）、disclosure、line_reveal、working、jump、recall、fold、follow、subagent_card、turn_diff 等；模块级缓存管理 `trim_caches_at_rest/active`、`trim_diff_caches`、`forget_sessions`。
- `features/{history,review,files,find,switcher,workspace-tools,projects,automations,inbox,composer-input,mentions,session-menu,subagents,timeline-extras,panels,narrow,settings,connect,mcp,tips,restore,windows,notifications}` 提供可见功能；`opencode-search` 提供 headless 全文/模糊/模型/路径搜索；SQLite FTS5 用于本地消息全文搜索。
:::

:::card opencode-storage：单存储引擎
- 设计：进程级单存储；native 每进程一个 SQLite（`<data>/opencode.sqlite`），wasm `localStorage` + IndexedDB；调用方不接触路径，经 `opencode_platform::StoragePort` 或 `opencode_storage::with_storage` runner 使用。
- 读：`Storage::open` 一次读事务水合首帧（`BootPacket`/`BootSource::held`），其余按需加载（`Lookup::Pending`）；`BOOT_NAMESPACES` 7 个（`opencode.settings`、`opencode.global.dat`、`plugin.file`、`plugin.browser`、`plugin.updater`、`rune.dev`、`rune.plugins`）+ 所有 `opencode.window.<id>.dat`；`LAZY_PLUGIN_NAMESPACES=["plugin.terminal"]` 首帧后懒加载。
- 写：内存立即更新 + `write_behind`（state/window frame 合并 2s，docs/previews/caches 5s，outbox 与 plugin enable/trust 为 Tier 0 `synchronous=FULL`）；draft journal（native `native/journal/`，kill 安全）；`commit_soon` 把当前批次交 OS 但不 fsync；`flush` 在 hide/close/quit/session end/`UpdateRestart` 触发；`holds_profile()`/lease 防止多实例争用。
:::

:::detail 会话功能、搜索、存储细节与 projects/worktree
- **会话可见功能 crate**：`features/history`（消息导航、Jump dialog、Rewind `/undo`/`/redo`、Fork dialog，`RewindState`/`UndoRewind`/`ForkModal`）；`features/review`（从 server 读取 `git|branch|turn` 当前 diff，UI 外解析为 `opencode_code_view` 状态；`ReviewPane`/`Cache`/`folders.rs`/`mobile.rs`/`focus.rs`/`chrome.rs`/`reclaim.rs`；`REVIEW_KEY="review:changes"`、`SPLIT_MIN_PANE_W=680.0`，非活动重 diff `bg-drop`）；`features/files`（workspace 文件树、markdown/html/delimited/image/video/pdf/table/mermaid/frontmatter 预览、`code_paths.rs`、文件监听、`cache_budget.rs`、搜索与 path index）；`features/find`（`Cmd+F` 增量 transcript 搜索）；`features/switcher`（命令/文件/session 调色板、共享 session 搜索、project/worktree/branch 切换器；v2.6.7 新增统一 Search dialog：All/Sessions/Projects/Commands/Archived 标签）；`features/workspace-tools`（new_worktree 分支选择、每文件夹 `rune` client MCP hub、本地/远程搜索、home session）；`features/automations`；`features/projects`（Project 跟踪、跨 server Home、会话 JSON 导入、sidebar organize/recent）；`features/restore`（窗口状态、草稿、附件、boot previews、离线 transcript 副本）；`features/tips`、`features/windows`、`features/plugins`、`features/settings` 等。
- **搜索**：`crates/opencode-search` 为 headless 全文/模糊排序/模型搜索/路径索引/文件排名/tokenizer/URL query 库（`#![forbid(unsafe_code)]`、零 UI/Rune/DB/网络依赖）；本地 FTS5 由 `opencode-storage/native/search/*` + `features/workspace-tools/fulltext.rs` + `features/files/search.rs` 使用，v2.6.7 改为流式 FTS5 搜索并跳过 warm snippet_zstd BLOB 读（`#73877`）。
- **会话页/工具**：`session/timeline/` 有 `find/question/fork/rewind/message_nav/subagents/todos/tool_open/auto_accept/shell_fold/short_group`；`session/meta/` 有 `catalog/flags/status/viewed/turn_diffs/context_window/cost/open/state/title_change`；`session/inbox/queue/` 负责 prompt 队列条、拖拽/编辑/改写、持久 outbox 回执；`session/inbox/send_failed/` 与 branches/moves/snap/trail 处理失败/分支/移动；会话媒体在 `session/media.rs`。
- **存储细节**（`crates/opencode-storage/src/`）：`Storage::flush(FlushReason, deadline)`、`close_with`、`trim_cold`/`evict_cold_state`、`WRITER_THREAD="opencode-storage"`、`write_trouble()`（`DiskFull`/`Failed`）+ `TROUBLE_GEN`、`holds_profile()`/lease（native `native/lease.rs`，`IN_USE` 消息）；子系统 `native/{dbfile,schema,sql,writer/*,boot/*,import/*,seed/*,search/*,journal/*,lease}`、`web/{idb,coalesce}`、`outbox/{lock,native,web}`、`plugins/{native}`、`cache/{bytes,trim}`、`chunk.rs`、`boot_packet.rs`、`stores.rs`（`StateStore/DocumentStore/WindowStore/PluginStore/OutboxStore/PreviewStore/CacheStore`）、`model.rs`；key 构造 `window_namespace(id) = "opencode.window.<safe>.dat"`、`draft_document(window, tab_key) = "<win>:draft:<tab>"`、`plugin_namespace(id) = "plugin.<id>"`、`PROMPT_HISTORY_DOCUMENT`；native seed 从旧 `official` 文件夹首次 seed/导入 legacy 文件/LevelDB Local Storage（`crates/leveldb-ro`）；SQLite 细节 `CACHE_SIZE_KIB=-512` + idle `PRAGMA shrink_memory`，FTS5 writer 仅在 `IdleHeapStep::Collect` 和 `Cmd::ShrinkMemory` 清 hash map。
- **Project/Worktree/Workspace**：server 端 `/api/project`、`/api/worktree`（create 600s / remove 120s）；`opencode-kit::project` 零 DOM 解析 bytes（`parse_projects_wire_bytes`、`parse_worktrees_pair_bytes`、`parse_active_session_ids_bytes`）；`App::list_worktrees`、`create_worktree`/`start_in_new_worktree`；`features/projects` + `features/workspace-tools::new_worktree`；会话页 `location` 卡读取分支（`view/location.rs`）。
:::

## 6. UI 基础、渲染与主题

:::card 设计系统与组件库
- `crates/opencode-ui`（`#![forbid(unsafe_code)]`）：palette、themes（默认 `oc-2`，来源优先级 `Bundled < Host < Custom < Plugin`）、style、dialog（`DialogSize` 预设）、focus、scroller、odometer、sheet、popover、popup、portal、prompt_history、toast、panel_chrome、provider_mark、keymap（静态 `Bind` 表）、widgets、find_bar、keycap、tooltip、`drop_off_ui`（串行 `bg-drop` 队列）等。
- `crates/opencode-pickers`：composer agent/model/preset/effort/speed/project pickers（`Pickers` 状态 + `PickerHost` trait + cache/parse_stream/presets/manage/go_badge/drawer/flyout/dialog）；会话选择先记住待选 agent/model，随下一条 prompt 先 switch 再发（与服务端 `reconcile` 对应）。
- `crates/opencode-code-view`：虚拟化语法高亮代码/差异查看器（`CodeViewer`/`DiffViewer`/`ExpandMode`/`SharedFileDiffs`/`PreparedDiffDoc`），128 行 chunk 高亮、增量 `SyntaxSessionPool`、diff overview/find/notes/tabs 等。
:::

:::card 渲染栈与主题/i18n
- Rune 自绘 GPU 渲染：Metal（macOS 默认）/DX12（Windows）/Vulkan（Linux，GLES 回退）/WebGPU（wasm，CPU canvas 回退）；Windfoil GPU 矢量字形；`cpu-boot` 保留 CPU-first 启动与无 GPU 回退；`partial-damage`/`retained-paint`/`uber-shaders`/`layer-effects`/`virtual-list`；`rune::NativeSurface` 导入 OS 共享纹理（browser/office 零拷贝）。
- 主题：`oc-2` 默认，35+ 内置主题（v2.6.4 新增 11 个并校准 WCAG 2.2）；自定义主题 JSON 从配置目录 `themes` 与活动项目 `.opencode/themes` 加载；插件可 `ctx.AddTheme`。
- i18n：`crates/opencode-i18n` 分层 `locales/{official,intl,rune,fill}/<id>.json`，编译期 codegen 为静态 catalog，`t!`/`plural!` 编译期 key 校验，64 locale、RTL，支持日期/数字/相对时间格式化。
:::

:::card Storybook、驱动与无障碍
- Storybook：`stories/` 使用 `STORY_LIST`/`SCENE_LIST` 链接段收集，`order.rs` 规范顺序（144 条），`stories(playground)` 绑定 `⌘⇧D`，支持 `--fixture`/`--snap`/`--tree`/`--script`/`--scene`；`demo.rs`/`demo_script.rs` 提供演示脚本。
- `crates/rune-drive`：`OPENCODE_DRIVE` 启用 simulation frontend endpoint，headless 墙钟运行时 + WebSocket `ui.*` 协议（`ui.state`/`ui.snapshot`/`ui.captureImage`），可选 native MP4 录制。
- Knobs：`⌥⇧⌘K` 调参层（`rune-knobs`、`--knob name=value`、`--preset`、`session-view::KNOB_GROUPS`）；无障碍基于 `rune` 的 `accessibility`（native a11y tree、UIA/AT-SPI/AX）与 `session-view::assistive()`，`tab_visits_controls(true)`。
:::

:::detail 设计系统模块、主题/i18n 与 Storybook/驱动细节
- **`opencode-ui` 模块**：`palette`、`themes`（`Bundled < Host < Custom < Plugin`，`assets/themes.json`/`theme.json`，`prune_except` 释放预览 token 内存）、`dialog`（`DialogSize`）、`focus`、`scroller`、`odometer`、`sheet`、`popover/{list,motion,nav,pin,slide}`、`popup/{menu,state,search,submenu,trigger,view,native}`、`portal`、`prompt_history`、`toast`、`panel_chrome`、`provider_mark`、`keymap/{base,mod,overrides,sequence,view}`、`widgets`、`compact_comment`、`drum`、`find_bar`、`go_meter`、`inline`、`keycap`、`metrics_cache`、`model_paint`、`one_line`、`readability`、`roll`、`secret_bar`、`tab`、`terminal_font`、`theme_swatch`、`tooltip`、`video_overlay`、`virtual_key`、`drop_off_ui`。
- **`session-view` 细节**：`TimelineHost` 方法清单（见上）与 `ViewState`/`delegate_view_state!`；`timeline/` 子模块包括 `projection/*`（assemble/host/iter）、`row_build/*`、`row_height/*`（`text_scan` + `TextAppendProof`）、`stamp_cache`、`group_hash`、`user_markdown`/`markdown`、`parts`/`parts_ui`、`pose`/`spec`/`span`/`span_project`、`stream_prefix`/`tail/{settled}`、`turn_cache`/`turn_of`、`wrap`/`chunks`/`lru`、`dividers`/`attachments`/`chrome`/`delivery`/`fork_origin`/`notice_hash`/`rhythm`/`shell_shape`/`sig`；`turns/*`、`tools/*`、`composer/*`、`dock/*`、`activity/*`、`disclosure/*`、`line_reveal/*`、`working/*`、`jump/*`、`recall/*`、`fold/*`、`table_fmt/*`、`images/*`、`video/*`、`genui/*`、`diagram/*`、`compaction.rs`、`copied.rs`、`arrivals.rs`、`experiments.rs`、`knobs.rs`、`title.rs` 等；缓存管理导出 `trim_caches_at_rest/active`、`trim_diff_caches`、`forget_sessions`。
- **渲染栈**：rune 特性 `animated, cpu-boot, desktop-shell, devtools, hunspell, json, layer-effects, media, partial-damage, retained-paint, text-edit, text-full, uber-shaders, virtual-list` + 平台特性；`AppCompositor` 把 Office Vello 场景/egg pins/lodger 画入 effect slots；`NativeSurface` 导入 browser/office 共享纹理。
- **主题与 i18n**：`shell/appearance/custom_themes.rs` 读取 `$OPENCODE_CONFIG_DIR/themes`（或 XDG/`~/.config/opencode/themes`）与 `.opencode/themes`；`opencode-i18n` 分层目录 `locales/official/<id>.json`（Desktop catalog + `plugin.<id>.`）、`locales/intl/<id>.json`（ICU number/date/relative）、`locales/rune/<id>.json`（`rune.` 新键最高优先）、`locales/fill/<id>.json`（机器翻译补齐）；`include!(concat!(env!("OUT_DIR"), "/i18n.rs"))` 静态 catalog，`set_locale`/`detect`/`date`/`names`；`bundle_i18n`/`bundle_assets` 可外置。
- **Storybook/驱动/测试脚手架**：`stories/` 的 `STORY_LIST`/`SCENE_LIST` 经 `rune_register::register!` 链接段收集；`order.rs` 144 条；`stories(playground)` 绑定 `⌘⇧D`；CLI `--fixture`/`--snap`/`--tree`/`--script`/`--scene`；`rune-drive` 协议来自 `packages/protocol/src/simulation.ts`，模块 `capture/host/inspect/keys/manifest/protocol/server`；`harness-log` 在 `HARNESS_OPEN_EXTERNAL_LOG`/debug/headless/drive 下记录外部打开而不执行；`--plugin-index` 打印插件状态与贡献。
- **无障碍**：native a11y tree 覆盖 UIA/AT-SPI/AX；`session-view` 的 `assistive()` 与 `TimelineHost` 按需构建读屏树；v2.6.4–v2.6.7 有大量 a11y/focus 修复（见 CHANGELOG）。
:::

## 7. Psychoscript 插件体系

:::card 契约与规范
- `crates/opencode-plugin-spec` 的 `contract.json` 是单一事实源（`contract=1.22`）；`--write` 生成 `plugins/opencode.d.ts`、`plugins/types/*.d.ts`、`plugin.schema.json`、`docs/api.md` 与 `src/generated/*.rs`，`--check` 校验无漂移。
- 插件目录仅包含 `plugin.toml`、`*.js/.jsx/.ts/.tsx`、`*.json`、`*.html`、`*.css`、`*.wgsl`、`icons/**/*.svg`（深度 ≤3）；不读取其他文件、不加载原生代码；单文件 <2 MiB，ES2021，CommonJS 强制（内置插件禁止 ESM），`.ts/.tsx` 可零构建转译。
- 两种 half：`plugin.defineWindow((ctx)=>...)`（`init.js`，每窗口一次）与 `plugin.defineApp((ctx)=>...)`（`app.js`，每进程一次），通过 `Contracts.Provide/Use` 共享；`ctx.GetService("Name")` 可访问 44 个类型化服务。
:::

:::card 插件宿主、信任与生命周期
- `plugin_host/` 分 `runtime/`（VM/boot/app half/生命周期/休眠/热重载/信任/sidecar/precompile/prebaked）、`ui/`（surfaces/nodes/panels/editors/overlays/slots/native/…）、`bridge/`（commands/requests/contrib/ctx/cx/stores）、`services/`（`ctx.GetService` host bindings）、`native/`（host 渲染的 `diffView`/`codeView`/`fileTree`/`terminalSurface`/`browserSurface` 等）。
- 信任：外部插件（Override/User/Package）首次运行弹 *Enable plugin*，显示来源与精确 capabilities（14 位 bitmask：process/network/workspace-write/terminal/server-write/server-rpc/servers/secrets/embeds/windows/microphone/clipboard-read/power/shaders），记录文件 SHA-256 到 `PluginRecord`，文件/能力变化重新询问；内置与 `--plugin-dir` 免问；Tier 顺序 `Dev > Override > Bundled > User > Package`。
- 生命周期：`plugin-boot` 首帧后延迟加载/按需 adoption/原生流水线批量编译/父目录 watcher；`plugin-dormancy` 让空闲 VM 休眠（active 窗口 20s cadence、45s 冷阈值、每 sweep 最多睡 1 个 VM）；debug/`--plugin-hot` 下热重载。
:::

:::card 内置插件与 v2.6.4–v2.6.7 演进
- 18 个内置插件：`browser`、`btw`、`context`、`debug`、`details`、`file`、`goal`、`media`、`microsoft-office`、`pairing`、`review`、`rune-ui`、`sources`、`ssh`、`terminal`、`updater`、`usage`、`wsl`（Windows only）；部分含 `app.js`（pairing/ssh/updater/wsl）。
- v2.6.4：GUI 插件 SDK 大扩展（零构建 TS/JSX、新 slots/menus、9 个 UI 节点与 Shaders 服务、跨插件 Contracts、64 MiB 数据文件、远程/Web `/api/fs/*`、二进制 process streams 等）。
- v2.6.6：第三方 GUI 插件支持 OpenCode Web 与远程 `opencode serve`（`include=files` + 条件 `revision`，按 server 作用域发现/secrets/刷新/重连）；v2.6.7：加固远程插件宿主与 app-half 作用域，修复重复下载；本地 GUI 插件目录任意文件编辑触发 `plugin.updated`（详见 [v2.6.6](open:versions-07-v2-6-6) 与 [v2.6.7](open:versions-08-v2-6-7)）。
:::

:::detail 插件契约、宿主分层、内置清单与 GUI 插件细节
- **契约**：`contract.json`（1.22）经 `cargo run -p opencode-plugin-spec -- --write` 生成类型与 Rust 代码；`version.rs` 的 `ContractVersion{major,minor}`/`Compat::{Supported, NewerMinor, Unsupported}`，1.x 只加不减、deprecated 保留整个 1.x 线；`plugin.toml` 字段：`id`（`^[a-z][a-z0-9-]{0,63}$`）、`name`、`version`、`contract`、`description`、`entry`（默认 `init.js`）、`app`（可选 `app.js`）、`os`、`channels`、`capabilities`、`authors`、`homepage`、`license`、`stores`（global|session）、`settings_search`。
- **契约规模**：tokens 56、enums 88、types 316、contributions 20、services 44、nodes 63（含引擎原生节点 `terminalSurface`/`terminalTabLabel`/`browserSurface`/`codeView`/`diffView`/`fileTree`/`panelSidebar`/`openInButton`/`officePages`/`officeSheet`/`genUi`）、manifest 字段 16；SlotName 19（`window.top/bottom/right/overlay`、`titlebar.end`、`sidebar.header/section/footer`、`home.main`、`new-session.composer.after`、`session.header/location.menu/panel.end/panel.new/panel.new.list/message.footer/message.menu`、`composer.before/toolbar`），MenuName 6（`session.panel/session.row/session.message/composer.add/server.add/server.row`），Capability 14；UI 节点 63（box/row/col/frame/text/rich/icon/image/video/shader/canvas/button/switch/field/listbox/select/tabs/slider/table/tree/chart/dialog/splitPane/code/markdown/virtualList/terminalSurface/browserSurface/codeView/diffView/fileTree/panelSidebar/officePages/officeSheet/genUi/embed/perfChart 等）；`ui.canvas` 限制 2048 shapes/16384 复杂度预算/SVG d 32 KiB，`ui.table` 64 列×2000 行，`ui.tree` 深度 32/2000 可见节点。
- **服务与 half**：44 个 `ctx.GetService` 服务（`Sessions, Models, Server, Servers, Http, Process, Store, Contracts, Console, Toast, Popover, Dialog, Tabs, Menu, Layout, Links, Commands, Theme, App, System, Notifications, Workspace, Diff, Terminal, Browser, Composer, Office, Updater, Diagnostics, Power, Qr, Askpass, Images, Video, Audio, I18n, WebSocket, Plugins, Embeds, Windows, Timeline, Comments, Shaders, Secrets`）；`defineWindow` 每窗口一次，`defineApp` 每进程一次且所有窗口共享、每 tick 至多 poll 一次；`AppHalf`/`OriginKey` 保证字节码与来源快照匹配。
- **宿主分层**：`plugin_host/mod.rs` 的 `PluginHost`/`WindowPluginHost`/`AppPluginHost` 与 `Half`/`Plugin`/`Contribs`（按 script version/props/theme/`cx::Dep` memoization，未变帧不进 VM）；`runtime/` 有 `vm.rs`（模块/palette/host nodes/`invoke_in_vm`）、`engine.rs`（`#[rune::split("psychoscript")]` wasm 懒加载）、`boot.rs`/`boot/adapter.rs`、`lifecycle.rs`、`dormant.rs`（`PLUGIN_POLL_STATE`、`ActiveSleep`、`RECORDS=("rune.dev","plugins.contributions")`）、`hot.rs`（监听 `.js/.jsx/.ts/.tsx/.toml/.json/.svg`，后台重读/编译/预热 VM）、`trust.rs`（SHA-256 信任、CAP token）、`sources.rs`（内嵌表/`--plugin-dir` 扫描/Tier）、`sources_host/`、`sidecar.rs`（`SidecarGuiMachine`: `Unstarted,Unavailable,Fetching,Synced,RetryWait,Failed,ResyncQueued`，`MAX_RETRIES=4`，退避 1/2/4/8s；native 本地读盘，remote/wasm 用 `include=files` + `revision`）、`precompile.rs`、`prebaked.rs`（`prebaked_en.json` VERSION=4、18 内置插件）、`psbc_web.rs`、`redraw.rs`、`memory.rs`；`ui/` 的 `surfaces.rs`、`nodes.rs`、`panels.rs`、`editors.rs`、`code_node.rs`、`canvas.rs`、`shader.rs`、`overlays.rs`、`slots.rs`、`window_slots.rs`（`RetainedRegion` 仅用于插件 `window.bottom`/`window.right`）、`titlebar_pill*.rs`、`tooltip.rs`、`dnd.rs`、`dep_stamps.rs`、`inspector.rs`、`office_nodes.rs` 等；`bridge/` 的 `commands.rs`（`NativeFlag` 让 Command Palette 零唤醒）、`requests.rs`、`contrib.rs`、`ctx.rs`、`cx.rs`、`console.rs`、`server_sources.rs`、`servers.rs`、`stores.rs`、`shared.rs`；`services/` 的 host bindings 与 `native/` 原生节点渲染。
- **信任与安装来源**：`CapabilitySet(u16)` 14 位；内置管理 API（`Updater`/`Plugins.UpdateAsync`/`Plugins.CheckUpdatesAsync`）仅保留给内置插件；`shaders` 高影响能力（WGSL 64 KiB、16 live shaders、64 uniform blocks、每插件 16 窗口 shader/filter、64 floats/block、4 aux textures）；第三方默认拒绝，首次运行弹 *Enable plugin* 列出来源与 capabilities，`PluginRecord` 记文件 SHA-256，文件/能力变化重新询问；`--plugin-dir`、`<data>/plugins/<id>/`、`<config>/plugins-override/<id>/` 三种来源，`<data>` 在 Windows `%APPDATA%\rune-opencode`、macOS `~/Library/Application Support/rune-opencode`、Linux XDG；`Tier` 顺序 `Dev > Override > Bundled > User > Package`，`Tier::needs_trust()` 对 Override/User/Package 为 true；第三方插件不可占用内置 id；`--plugin-hot` 原地重载、Settings › Extensions › Plugins 可 Reload/开关。
- **18 个内置插件职责**：`browser`（会话内嵌浏览器标签/地址栏/元素拾取/agent tools，stores history/preferences/extensions）、`btw`（`/btw` 一次性旁问）、`context`（上下文窗口分解/增长/账本）、`debug`（debug bar/console/heap snapshots，local/Beta）、`details`（会话头部 MCP/plugins/skills/automations）、`file`（Files tabs/目录树/打开文件）、`goal`（`/goal` 活性/暂停/达成）、`media`（Session media 面板）、`microsoft-office`（只读 Word/Excel/PPT 预览，`ui.officePages`/`officeSheet`）、`pairing`（QR 配对/远程访问/保持屏幕常亮，含 `app.js`）、`review`（Review tab/文件树/单文件 diff）、`rune-ui`（生成式 UI 的 ui 代码块渲染原生 frame/row/charts/facts/status）、`sources`（每轮 web search 与打开页面，experiment）、`ssh`（SSH OpenCode servers/隧道/登录提示，含 `app.js`）、`terminal`（会话终端 tabs/Toggle/New terminal）、`updater`（标题栏 Update pill/Settings > Updates/What's new，含 `app.js`）、`usage`（OpenCode Go 配额与 Console 预算）、`wsl`（Windows only，WSL distro 中的 servers，含 `app.js`）。
- **v2.6.4–v2.6.7 插件变更**：v2.6.4 扩展 GUI 插件 SDK（零构建 `.js/.jsx/.ts/.tsx`、嵌套 SVG/HTML/CSS/WGSL 资产、`window.top`/`composer.before`/`composer.toolbar`/`titlebar.end` slots 与 `alwaysInTitlebar`、`session.row`/`composer.add` menus、`ctx.AddMentionProvider`、SHA-256 信任、9 个 UI 节点与 `Shaders` 服务、跨插件 `Contracts.Register/List/RegistryChanged`、64 MiB 数据文件、远程/Web `/api/fs/*`、二进制 process streams、Images/Audio/System/Windows/Theme/Sessions/Composer/Editor/Server 新 API）；v2.6.5 修复冷启动 GUI 插件同步竞争/sidecar 发现超出活动位置/WSL 重复 sidecar；v2.6.6 第三方实验性 GUI 插件可在 Web 与远程 `opencode serve` 运行（按 server 作用域发现/secrets/刷新/重连，`#73679`/`#73713`），内置插件改预烘焙元数据；v2.6.7 加固远程插件宿主与 app-half 作用域（`#73809/#73856/#73886/#73901`）并修复下载/信任边界/重复下载（`#73904/#73971`）。
- **`opencode-plugin-runtime`**：App-independent，模块 `askpass/audio/bindings/boot/capabilities/catalogs/chunk/console/contracts/contribs/dormant(VERSION=4)/flyout/generated/*/hot/*/i18n/icons/images/js/js_resource/machines/native_icons/open_path/power/process/{service,worker}/qr/redraw/secrets/server_sources/sidecar_gui/sources/memory/svg/tasks/theme/{color,resolve,tokens,v1}/ui_nodes/{controls,data_display}/video/watcher/websocket/{connect,machine,native}`；`contracts::Hooks::invoke_in_vm` 跨 VM 调用，`process/` 受监督子进程管理器，`sources/memory.rs` 供远程/Web GUI 插件组装内存源，`dormant` 定义 `Record/Wait/Why/Asleep/RecordsEvent/parse_records`。
- **`opencode-plugin-spec` 文档**：`docs/writing-a-plugin.md` 说明仅允许的目录文件与 2 MiB 单文件限制；`plugin.toml`、`opencode.d.ts`、`plugin.schema.json` 与 Rust 生成物由 `--write` 生成、`--check` 防漂移；`ARCHITECTURE.md` 中关于 `plugins/usage` modal 示例的注释与实际插件内容不完全一致，以源码为准。
:::

## 8. 原生引擎：终端、浏览器、MCP Apps 与 Office

:::card 终端（Ghostty-VT）
- `crates/terminal`：核心为 `libghostty-vt v1.4.0`（`core::VtCore` + FFI `ghostty/{callbacks,encode,refs,render,search}`）；`types.rs` 中 `RenderedCell==16`、`Grapheme==4` 等尺寸锁；`pty.rs` 的 `TerminalSession` 在离主线程 worker 运行（`DEFAULT_SCROLLBACK_LINES` native 10,000 / wasm 2,000、`MAX_PERSIST_SCROLLBACK=2,000`、`COALESCE_BUDGET`）。
- `persistent_pty.rs` / `persistent_pty_web.rs`：先 `/snapshot` 恢复 checkpoint，再 WebSocket 以 `cursor` 重放并发送输入/size 帧；**服务端拥有权威 grid**，emulator 只接受 `attached`/`resized` 宣布的 canonical size 并自行回答终端查询；每次 attachment 不自动重连（失败留在 pane 直到重挂）；wasm `pagehide` 关闭 WebSocket 并在 `pageshow` 重新取 ticket 重连（`MAX_PENDING_STREAM_BYTES=8 MiB`、`CONNECT_TIMEOUT=10s`）。
- `publish.rs` 的 `Publish`/`Handoff` 状态机只在 UI 读完上次 snapshot 时提取新帧；隐藏/不绘制的终端零唤醒；视觉输出在压力下合并到 16–33 ms 窗口（`RENDER_HOLD_TIMEOUT=1s`、`FOREGROUND_ECHO_WINDOW=150ms`、`PRESSURE_ENTER_US=18_000`/`EXIT_US=12_000`、`MAX_ACTIVE_LAG_US=250_000`）；`features/terminal-surface` 用 `RetainedRegion` 包 live grid（`IDLE_DETACH_SECS=90s`、`MAX_MOUNTED_BG_WORKSPACES=4`），处理 tabs/重命名/find/链接/粘贴守卫/窄屏/主题同步。
:::

:::card 内嵌浏览器（CEF sidecar）
- `features/browser`（`#![forbid(unsafe_code)]`）：`BrowserPane`、`BrowserHost`/`BrowserRpcHost`、链接路由、持久化、可见 tab 轮询、residency、扩展、cookie 导入、音频/评论/右键菜单/快捷键/预览/activity；`rpc/` 是 `experimental.browser` v4 纯 Rust 驱动（`agent_tabs/effects/exec/frames/hold/idle_prune/pending_previews/reconcile/router/session/stamp/start_gate/suppression/tunnel/workers`），按 session 命名空间隔离开关，零 App 字段与零插件 VM 唤醒。
- `crates/browser-pane`：纯 Rust 客户端（`engine` feature 启用真实 sidecar 交互，否则 mock tab + `EngineStatus::Unsupported`）；安装/发现/后台拉取引擎、`address/audio/cookies/device/ended/find/frame_crop/framing/tools::diagnostics`、`wire` 行分隔 JSON over 私有 Unix socket（Windows 也用 AF_UNIX）；帧传输 Mac Mach-port/IOSurface、Windows D3D11 共享纹理、Linux dmabuf + BGRA 回退；`ENGINE_REVISION` 与 `scripts/guardrails/engine-revision` 保护。
- `crates/browser-policy`（URL/`file://` 工作区物理 containment、CDP allow-list 22 方法、下载安全、app links、preview proxy、osc8）与 `crates/browser-extensions`（MV3 CRX3 校验、SPKI 32 字符 ID、有界 ZIP 解包、SHA-256 tree digest、manifest 兼容分类、权限审查、显式安装状态机、拒绝版本降级）共享给 `browser-pane` 与 `apps/browser-engine`；`leveldb-ro` 只读 Chromium Local Storage 用于 cookie 导入。
:::

:::card MCP Apps 沙箱与 Office 预览
- `features/mcp-apps`（native，wasm 零大小 no-op）：实验性 `io.modelcontextprotocol/ui` 在隔离 `ContextKind::Private` 的 browser-pane tab 中渲染绑定已完成 MCP tool call（及 Code Mode `execute` 内层 call）的交互视图；静态回环 wrapper 页承载 opaque-origin `srcdoc` iframe + JSON-RPC 2.0 bridge；可移到原生瞬态 `"mcp-app"` 侧栏 tab 保持存活。
- `server.rs` 懒启动仅 `127.0.0.1:0` 的临时 HTTP/1.1 + SSE wrapper server：每个视图 128-bit CSPRNG token 恒定时间校验、关闭/重试/驱逐/session forget/窗口关闭立即吊销；严格 `Host` 防 DNS rebinding；拒绝跨站 `Sec-Fetch-Site`/`Origin`（含 `Origin: null`）；`/doc`/`/msg` 需 `X-OpenCode-Mcp-App: 1`；`/host` 100% 静态可信 HTML + `CSP: frame-ancestors 'none'`；上限 `MAX_HEADER_BYTES=8 KiB`、`MAX_SHORT_CONNS=64`、`MAX_SSE_CONNS=32`、`MAX_OUTBOUND_QUEUE=256`、`MAX_INBOUND_QUEUE=512`、`READ_TIMEOUT=5s`、`WRITE_TIMEOUT=15s`。
- `features/office`（可选 `office` feature、native）：`OfficeHost`、`MAX_BYTES = office_protocol::MAX_BIN_BYTES = 512 MiB`；`OfficeCompositor` + `blit.wgsl` 把页/表位图绘入 Rune effect slots，Windows DX12 shared-fence / macOS IOSurface Mach-port 零回读 `NativeSurface`；`gpu_lane/*`、`registry/*`、`sheet/*`、`pages.rs`、`engine/{download,installer,process,trust,unpack}`；启动零 I/O/零线程，首次打开或 `--office-check` 才懒下载 `office-engine` sidecar（`office-preview` 基于 BetterOffice 布局 + Vello 显示列表、`office-protocol` 二进制帧）。
:::

:::detail 终端/浏览器/MCP Apps/Office 的进程边界、常量与安全
- **终端细节**：`crates/terminal/src/pty.rs` 的 `TerminalSession`/`StreamHandle`/`PersistedTerminal`/`RestoreState`/`SessionStatus`/`TerminalConfig`/`Screen`/`SharedState`（`COALESCE_BUDGET/MAX_BYTES`）；`connection.rs` 的持久 PTY attach/sizing 状态机（`SIZE_DEBOUNCE=100ms`，`Failure::{Disconnected,Failed,Outdated}`）；`publish.rs` 的 `Publish/Handoff`；`compress.rs` 空闲 scrollback 压缩；`marks.rs` shell integration prompt marks；`wasm/*` 的 `WasmVtCore`/`LoadStatus`/`FrameCap`；`features/terminal-surface` 的 `grid/draw/find/host/input/integration/links/machines/memory/menu/mount/narrow/ops/osc8/paste/persist/poll/rename/retained/side_ops/streams/touch_keys/calls/idle_detach`，`BLINK_IDLE_SECS`/`CursorBlink`/`Bell`/`FocusClaim`/`ScreenFocus` 状态机；与 server 连接经 `opencode-kit::persistent_pty`（`/api/experimental/persistent-pty/*`、`/snapshot`、WebSocket）+ `pty_handoff.rs` 交接（详见 [PTY 与持久终端](open:server-03-pty)）。
- **浏览器细节**：`apps/browser-engine` 是 excluded CEF sidecar（`cef = "=158.1.0"`、`cef-dll-sys`、`browser-policy`），私有 AF_UNIX socket；模块 `engine/{dispatch,emulation,extensions,frames,guards,lifecycle,nav,open_tab,picks,profile_cookies,sign_in_gate,software_mode}`、`extensions/*`、`cdp_ledger`、`cookies`、`dmabuf_frames`、`d3d_frames`、`cpu_transport`、`preview`、`wire`、`handlers`、`helper/{notifications,passkeys,playback}`、`permissions.rs`、`input_fps.rs`、`media_gate.rs`、`clipboard_gate.rs`、`passkeys.rs`、`find.rs`、`favicon.rs`、`downloads.rs`、`linux_sandbox.rs` 等；15s UI 重连宽限、0 tab 后 300s 退出、主线程事件驱动不轮询；`browser-pane/src/installer.rs` 的 `ENGINE_REVISION` 与 `docs/releasing.md` 描述的 release 流（CEF runtime + wrapper + legacy combined）配合信任校验（Windows publisher、macOS team、Linux sha256）。
- **MCP Apps 细节**：`protocol.rs` 的 `MCP_APP_PROTOCOL="2026-01-26"`、`MCP_APP_INITIAL_HEIGHT=160`、`MCP_APP_MAX_HEIGHT=640`、`MAX_DOC_BYTES=8 MiB`、`MAX_MSG_BYTES=1 MiB`、`McpAppCall { server, resource_uri, content, structured_content, meta }`；JSON-RPC 经 `POST /api/experimental/mcp/:server/app/{resource,call}`；`bridge.rs` 的 `handle_inbound`、`machine.rs` 的 `Placement`、`state.rs`（`McpAppEntry`/`ViewKey`/`McpApps`）、`host.rs`（`McpAppsHost`）与 `apps/desktop/src/surfaces/mcp_apps/adapter.rs`（`MCP_APPS` 槽、`McpAppsFeature`）；`/doc`、`/events`、`/msg` 需 `Sec-Fetch-Site: same-origin` 与 `X-OpenCode-Mcp-App: 1`（`/doc`、`/msg`）；`SSE_REAP_TIMEOUT=250ms`。
- **Office 细节**：`features/office` 32 MiB 全局 host bitmap 上限（`MAX_TOTAL_BITMAP_BYTES`），`Doc::bytes` 保留供 sidecar 崩溃恢复；`crates/office-preview` 是 excluded 独立 sidecar（`shared` 依赖 `BetterOffice` 布局 + Vello `PageScene` 显示列表；`fonts/FontPacks`、`cjk`/`system_cjk`、lazy 16 MiB decoded-RGBA LRU、进程级 WeakBlob 共享字体）；`crates/office-protocol` 含 `PROTOCOL_VERSION`/`Hello` 握手/JSON+raw bytes 帧/`gpu.rs`（`AdapterLuid/GPU_LANE_VERSION/MACOS_GPU_POOL_SLOTS/MAX_GPU_POOL_BYTES/MAX_GPU_POOL_SLOTS`）/`links.rs`/`mach.rs`/`cjk.rs`；`engine::{mod,download,installer,process,source,trust,unpack}` 状态 `Idle/Downloading/Verifying/Starting/Ready/Failed`，升级/剥离/版本校验与 `tar-zst`/`authenticode` 解包；内置插件 `plugins/microsoft-office` 用 `ui.officePages`/`ui.officeSheet`，`plugins/file` 按扩展名调用。
- **共享边界**：终端与浏览器/Office 的帧传输都经 `rune::NativeSurface` 零拷贝表面；sidecar 二进制都经按需下载/信任校验（见 [信任边界](open:security-01-trust-boundaries)）；`browser_rpc` 通过 `opencode-kit::client/browser_rpc` 在远程 tunnel/本机间复用多路复用 WebSocket 流（`stream_mux`/`stream_wire`/`tunnel`）。
:::

## 9. 系统集成、更新、诊断与性能工程

:::card 通知、更新与安装
- `features/notifications`：系统通知（macOS Notification Center、Windows toast、Linux `org.freedesktop.Notifications`、wasm Notification API）；触发条件为 agent 完成（默认关）、permission asked（默认开）、question/MCP 输入（默认开）、run 失败（默认关）；仅对可见 session 且窗口未聚焦发送；`CAP=40`、`ASKED=500`、`CLEARED_OS_CAP=1024`，同 id 替换去重；支持可操作 permission/question toast（`actions.rs`）与插件通知（`extensions.rs`/`plugin.rs`，`strip_bidi`）。
- `features/updater` + `rune-update`：双协议 feed（`anoma.ly/release` + `opencode.ai/update`，默认 `https://opencode.ai/update`），渠道 `latest`（`ai.opencode.desktop`）/`dev`（`ai.opencode.desktop.dev`）/beta；`--apply-update` / Linux `--install-linux`/`--uninstall-linux` 由 out-of-process updater 执行（`apply.rs` 委托 `rune_update::apply::run_if_asked_with`）；`OPENCODE_DISABLE_AUTOUPDATE` 与 Nix 上禁用自动更新。
- 增量与校验：`crates/update-delta`（`ocpatch-v1`，`MAGIC=b"OCPTCH01"`，`bidiff`/`bipatch` + Zstd，逐文件 size+SHA-256 校验，补丁 >=75% 目标大小则丢弃，失败回退完整 `.tar.zst`/legacy ZIP）；`crates/tar-zst`（纯 Rust 流式 `.tar.zst`，路径遍历/符号链接链 confinement，8 MiB zstd window）；`crates/authenticode`（Windows `WinVerifyTrust` + publisher 匹配）；`crates/win-install`（Windows per-user 安装/URL scheme/快捷方式/回执，`Product`/`InstallLocation`/`InstallLock` 等）；`plugins/updater` 提供标题栏 Update pill、Settings > Updates、What's New。
:::

:::card 诊断、导出与语音听写
- `features/diag`：`.runecap` v1 捕获（内置 `diag.save_capture/open_capture/inspect_capture`，native only），`PrivacyPolicy::Strict` 在摄入期排除 prompt/标签/路径/secure 输入/IME 键盘事件/外部网络载荷等，编码在 transient `"runecap-encode"` worker 线程，`DEFAULT_CAPTURE_MAX_BYTES = 512 KiB`，BLAKE3 打包（`RUNECAP\0` + 68 字节头）；`--inspect-socket` v2（Unix socket / Windows named pipe，newline-delimited JSON-RPC 2.0：`hello/windows/tree/snap/input/wait/clock/tree.diff/action/capture.save`，revision-fenced，`-32007 ERR_STALE_REVISION`）；`motion_log`（`motion.jsonl`）与 `viewer`（离线 `.runecap` 时间旅行抽屉）。
- `features/export-logs`：生成严格匿名化 `opencode-debug-<UTC>.zip`（结构化诊断 `perf.json/system.json/settings.json/plugins.json/servers.json/browser.json/crash.json/updater.json`、脱敏最近 24h 日志、`manifest.json`）；常量 `WINDOW_MS=24h`、`MAX_FILE=10 MiB`、`MAX_PERF_TRACE_BYTES=4 MiB`、`MAX_ARCHIVE_BYTES=50 MiB`、`MAX_DOWNLOAD_PERF_TRACES=10`；`redact/` 提供 `Redactor`，`zip.rs` 自写 PKZIP 2.0 writer；wasm 空实现。
- `features/dictation` + `crates/hex-client`：经 Hex 听写，composer mic 或 `⇧⌘M`，长按 `HOLD=0.3s` 为 push-to-talk，`Esc` 丢弃，`Send` 边说边发送；未安装 Hex 时 mic 隐藏且快捷键忽略；`PREPARING_AFTER=0.25s`、`FAKE_TRANSCRIBE=0.6s`、`SOURCE="OpenCode"`；`hex-client` 通过 `local-api.json` 发现与 `dictate`/`stream` 客户端接入。
:::

:::card 性能工程与周边 crates
- 帧节流与 fast-exit：`PollCadence` + skip flags + preamble 缓存 + `try_certify_fast_exit`；`tick.rs` 4 阶段 + 每阶段系统 skip；`WorkingStamp` 门控 `working.sync`；`features/tick-cadence` 提供 `IdleGates`/`IdleActivity`/`WakeEffect`/`CadenceWake`/`PreambleCache` 等状态机。
- 存储/时间线/冷打包：SQLite 写回 2s/5s + draft journal + boot packet + `trim_cold`；`features/cold-pack` 增量 cooldown 冷 transcript 分块（`COLD_CHUNK_TARGET_BYTES=64 KiB`，zstd，calm tick 至多 1 块，近顶/滚动按需 unpack）；`session-view` 虚拟化与增量 Markdown/流式表格缓存；wasm 代码分割（`rune::split("psychoscript")`、v2.6.7 初始包按功能拆分）与 `apps/web` 预热 `warm.wasm`。
- 内存与发布门禁：`AGENTS.md` 约束 OS 私有内存 active ≤200 MB / idle ~100 MB；分配器按平台（Windows System、macOS System、Linux mimalloc 3.3 定制）；64-bit `size_of` 编译期锁；`MediaStore`/`MdStore` 预算与 `bg-drop` 后台释放；`perf/pre-release.ts` 发布前性能门禁（`--thorough`/`--quick`，退出码 1 回归/2 不确定，禁止共享 CI 跑 Strobe）。
- 周边 crates：`opencode-platform`（wall/telemetry/askpass/web_fetch/host/storage）、`project-icon`（项目图标缓存）、`rune-parts`（生成式 UI 大纲 checker 与 `view` feature）、`otlp-lite`（本地 OTLP/HTTP trace 导出到 `127.0.0.1:27686`）、`net-trust`（HTTPS/wss 证书校验 + body 大小限制）、`ureq-web`（wasm fetch 兼容层）、`leveldb-ro`、`harness-log`、`opencode-kit` 的 `etag_cache`/`flight` 等。
:::

:::detail 系统集成、更新链路、诊断、性能与周边细节
- **通知细节**：`features/notifications` 的 `Note { id: "req-<id>" | "run-<id>" }` 同 id 替换去重；`actions.rs` 的 `Ask/Choice/Outcome/WaitState` 处理可操作 permission/question toast；`extensions.rs` 的 `EXT_CAP` 插件通知（`strip_bidi`）；`plugin.rs` 的 `PLUGIN_CAP`/`post_plugin_os`；`workspace/system/notifications.rs` 平台接线，`rune_notify` 为底层；`preview.rs`/`events.rs`。
- **更新细节**：`features/updater` 的 `config.rs`（`AnomalyFeed` 双协议、`DEFAULT_SERVICE_URL="https://opencode.ai/update"`、`TEAM_BUNDLE_ID` stable `ai.opencode.desktop` / beta `anomaly.opencode-rune.beta` / dev `ai.opencode.desktop.dev`、`MAC_SIGNING_TEAM="5NZ4Q7NXJ4"`、`LEGACY_ENV_PREFIX="OPENCODE_UPDATE"`、`HELPER_PREFIX="opencode-update-helper-"`）、`config_os.rs`、`apply.rs`、`host.rs`（`Updater`/`Polled`/`arm_relaunch_on_quit`/`handoff_quit`/`installs_on_quit`/`diagnostic_snapshot`/`finish_quit`/`poll`/`poll_owed`）、`requests.rs`/`state.rs`/`store.rs`/`transport.rs`/`windows.rs`（`EXPECTED_PUBLISHER`）、`policy`/`dialog`/`machine`/`platform::{Platform,Report,StageStep}`；`update-delta` 的 `FORMAT_NAME`/`MAGIC`、`from_sha256`/`to_sha256` fail-closed、`K=3` 先前未吊销版本；`authenticode` 的 `LEGACY_PUBLISHER`/`CLEAN_PUBLISHER`/`ACCEPTED_PUBLISHERS`/`publisher_matches`；`win-install` 的 `Product`（`STABLE_ID/DEV_ID/LOCAL_ID/DLL/EXE/OPENCODE_SCHEME/PUBLISHER/HOMEPAGE`）、`InstallLocation/InstallLock/RECEIPT/StageReceipt/acquire_install_lock/close_running/replace_root_dir/settle_identity` 等；发布渠道 `latest`/`dev`/dry-run，`staging_percentage` 灰度，feed `https://opencode.ai/update/api/<channel>/desktop/opencode/<slug>`，`plugins/updater` 的 `app.js` 在 macOS 零窗口保活。
- **诊断/导出细节**：`features/diag` 的 `.runecap` 零 DOM 流式计数 + 保留 `perf_observations`/`frame_intervals` 优先的区间保持裁剪，保存到 sibling `.part` + 原子 rename（Windows 重试 `ERROR_ACCESS_DENIED`/`ERROR_SHARING_VIOLATION`），非 `.runecap` 扩展共存时不覆盖；`on_frame_drawn` 仅 `Cell<u64>` 计数 + `FrameHandoff` 枚举，Rewind（`crate::glitch`）默认关、开启后 60s / 最多 24 MB、`⌘⇧⌥R`；`--inspect-socket` 的 Unix socket/Windows 单 ACE TokenUser DACL + `PIPE_REJECT_REMOTE_CLIENTS`；`export-logs` 的 `archive.rs`/`diagnostics.rs`/`redact/`/`trace_sanitize.rs`/`zip.rs`/`crash.rs`/`window.rs`/`updater.rs`/`perf_export.rs`，`generate` 结果由 OS 文件管理器 reveal + toast；`features/tab_profile` 在 `frame-profile` feature 下。
- **性能细节**：`features/tick-cadence` 的 `PollCadence`/`Gate`/`IdleGates`/`IdleActivity`/`WakeEffect`/`CadenceWake`/`BgServerCadence`/`BrowserDormancy`/`CadenceCertState`/`PreambleCache`/`DockFaceSnap`/`SecondClock`/`LineRevealQuiet`/`TimelineQuiet`/`QuietStamp`/`SlashPollStamp`、`SKIP_*` 位掩码、`QUIET_DYNAMIC_CLEAR_MASK`、perf `PerfPollClock` 4 Hz；`features/cold-pack` 的 `ColdChunk`/`ColdPackTiming`/`IneligibleReason` 与 `opencode-kit::model::cold_chunks`；`session-view` 的 `TextAppendProof`/`validated_through`/`table_fmt::stream_cache`/`TRIM_EPOCH`/`stamp_cache KEPT=8`/`group_hash`；`opencode-storage` 的 `commit_soon`/`trim_cold`/`boot packet`/`lease`；`opencode-kit` 的 `EtagCache`/`flight`/SSE 单 poller/gzip 增量（解压后有上限、Range 默认不压缩）/`/api/fs` 负缓存（120s 404 / 300s location，祖先前缀匹配）；`client-mcp` 连接 10s 宽限保活最近 2 个（#72720）；内存分配器与 `size_of` 锁、`MediaStore` 预算（`REST_PIXEL_BUDGET=4 MiB`、`REF_BYTES_BUDGET=24 MiB`、`PARKED_REF_BYTES_BUDGET=1 MiB`）、`bg-drop`、`RetainedRegion` 仅用于高频叶岛（perf panel、终端 grid、插件边缘槽）、`shell/memory_reclaim/*`；`perf/pre-release.ts` 检查 `update.full_dll_hashes > 0` 或 worse 序列；`--alloc-sites` + procwatch heap dump、`rune --profile-tabs`、knobs `⌥⇧⌘K`。
- **字典与边界**：`opencode-platform` 的 `wall`（`wall_ms`/headless `--clock`）、`telemetry`（launch/session/stream span）、`askpass`（`SSH_ASKPASS` 回环 helper）、`web_fetch`（未认证 GET 缓存图片/favicon）、`host`（`PlatformPaths/PlatformInfo`）、`storage`（`StoragePort`/`DocLookup`）；`project-icon` 按目录+mtime 缓存、每 2 分钟复查、repo/server/程序化图标；`rune-parts` 的 `CATALOG`/`PartSpec`/`Tone`/`parse_outline`/`check_outline`/`BudgetProfile`/`Node`/`Part` 与 `view`；`otlp-lite` 的 `MOTEL="127.0.0.1:27686"`、`/v1/traces`、单后台线程、span 只放 id/计数/大小/时间；`net-trust` 的 `webpki-roots ∪ OS` 根证书、`order_socket_addrs` IPv4 优先、`body.rs` 限流；`ureq-web` 的 wasm fetch、`omit_credentials`、`AbortController` 超时；`opencode-i18n` 64 locale、`opencode-platform` 的 wasm stubs 等。
- **文档/源码差异记录**：`ARCHITECTURE.md` 的 `opencode-runtime/server_pool` 与 `opencode-kit/servers/sync` 在 v2.6.7 不存在；README 的 “111-story playground” 与 `order.rs` 144 条不一致；`apps/desktop/README.md` 写默认服务路径 `~/.config/opencode/service.json`，实际 `local_service.rs` 顺序为 `XDG_STATE_HOME/opencode/service.json` → `OPENCODE_CONFIG_DIR/service.json` → `XDG_CONFIG_HOME/opencode/service.json`；`features/browser/src/lib.rs` 注释写 Chromium 156 而 Cargo pin 为 CEF 158.1.0；`plugins/usage` 是否作为 `writing-a-plugin.md` 的 modal 示例与插件内容不完全对应。以上均以源码为准，未改动上游仓库。
:::

## 10. 源码索引

:::detail 源码位置
- 架构与构建：`packages/desktop/{ARCHITECTURE.md,README.md,AGENTS.md,Cargo.toml,rust-toolchain.toml}`、`packages/desktop/scripts/{new-feature.sh,new-feature.ps1,guardrails.sh,arch-check.sh}`、`packages/desktop/docs/{releasing.md,memory-and-performance.md,fast-builds.md,diagnostic-capture.md}`
- 宿主与内核：`packages/desktop/apps/desktop/src/{lib.rs,main.rs,app.rs,tick.rs,kernel.rs,exports.rs}`、`apps/desktop/src/{shell,session,workspace,surfaces,dialogs,stories}/*`、`apps/web/src/*`、`apps/installer/src/*`、`apps/desktop-thin`、`apps/desktop-library`、`crates/{opencode-kernel,opencode-runtime,opencode-servers,opencode-storage,opencode-ui,opencode-pickers,opencode-code-view,session-view,opencode-i18n}/*`
- 连接/插件/引擎：`crates/{opencode-kit,opencode-plugin-spec,opencode-plugin-runtime}/*`、`apps/desktop/src/plugin_host/*`、`features/{plugin-boot,plugin-dormancy}/*`、`plugins/*`、`crates/{terminal,browser-pane,browser-policy,browser-extensions}/*`、`features/{terminal-surface,browser,mcp-apps,office}/*`、`crates/{office-preview,office-protocol,update-delta,tar-zst,authenticode,win-install,opencode-platform,rune-parts,rune-drive,project-icon,otlp-lite,net-trust,ureq-web,leveldb-ro,harness-log}/*`
- 特性 crates：`features/{annotations,automations,browser,cold-pack,composer-input,connect,diag,dictation,egg,export-logs,files,find,history,inbox,mcp,mcp-apps,mentions,narrow,notifications,office,open-in,panels,plugin-boot,plugin-dormancy,projects,restore,review,session-menu,settings,subagents,switcher,tab-preview,terminal-surface,tick-cadence,timeline-extras,tips,updater,windows,workspace-tools}/*`
- 版本演进依据：`git -C sample/opencode log --oneline v2.6.4..v2.6.7 -- packages/desktop`、`packages/desktop/CHANGELOG.md`（上游）与 [版本差异](open:versions-01-overview)
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
