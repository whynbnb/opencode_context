---
level: 入门
minutes: 10
summary: 从前身（Go + Bubble Tea 初代）、分叉与 TypeScript 重写，到 v1 的 OpenTUI 与多客户端扩展、v2 的服务化重构，按时间线梳理 OpenCode 的功能里程碑。
tags: [时间线, 里程碑, v1, 前身]
questions:
  - OpenCode 的前身是什么，后来为什么出现 Crush 与 OpenCode 两条线？
  - v1 阶段有哪些关键功能里程碑？
  - v2 相比 v1 的核心架构变化是什么？
source: OpenCode v2.6.7 (adc7011828)
---
# OpenCode 功能里程碑时间线：前身、v0、v1 与 v2

:::detail 范围与源码依据
> 本章是「版本差异」模块的历史附录，按需求把时间线扩展到 **v2.0 之前**：包含 OpenCode 的前身、早期 Go 版本与整个 v1 阶段。正文架构分析仍以 **2.0+** 为准；下列事实对照 `sample/opencode` 的 git 历史（tag、commit 与日期）和官方发布记录，未打 tag 的提交只用于说明过渡节点。当前基线是 `v2.6.7`（`adc7011828`）。
:::

## 1. 时间线总览

:::card 前身与 v0
- 2025-03-21 Kujtim Hoxha 提交 Go + Bubble Tea 原型；2025-04-21 发布首个公开版本 `v0.0.1`。
- 2025-05-30 `f3da73553c` 开始 TypeScript 重写，2025-06-12 `v0.1.0` 形成 Go TUI + TS 后端过渡架构。
- v0.2–v0.15 陆续加入 Agent 权限、桌面/web 包、`opencode attach` 与 ACP 支持。
:::

:::card v1 阶段
- 2025-10-31 `v1.0.0` 用 OpenTUI 重写 TUI；随后加入 Tauri 桌面端与 Agent Skills。
- `v1.2` 会话存储迁移 SQLite；`v1.3` 内嵌 Web UI 与 AI SDK v6；`v1.4–v1.14` 引入 OTLP 与 Effect 化。
- `v1.15–v1.18` 公开 Native API 并并行预研 v2。
:::

:::card v2 阶段
- 2026-09-11 `v2.0.0` 服务化架构重构；2026-10-12 正式发布 OpenCode 2.0。
- `v2.1–v2.4` 持久终端、共享 MCP 连接、后台子代理默认开启、桌面浏览器与视频生成。
- 2026-12-17 `v2.6.0` 桌面端与 Web 迁到 Rune；2026-12-18 `v2.6.4` 落地工具输出截断等修补；2026-12-20 `v2.6.7` 为当前文档对照基线。
:::

:::timeline
- 2025-03-21 | 前身 | TermAI / 初代 Go 原型 | Kujtim Hoxha 提交初始基线 `4b0ea68d7a`：Go + Bubble Tea 的终端编码代理；2025-04-03 加入初版 LSP，早期配置中仍可见 TermAI 名称。
- 2025-04-21 | v0.0.1 | 首个公开版本 | 已有 OpenAI、Anthropic、Gemini、Bedrock、Groq 等 Provider、SQLite 会话、工具调用、LSP 与文件变更跟踪；仓库当时指向 `kujtimiihoxha/opencode`。
- 2025-05-30 | 前身 | 分叉与 TypeScript 重写 | 原 Go 线后由 Kujtim 与 Charm 继续，2025-07-30 更名 Crush；OpenCode 主线保留名称并重写：`f3da73553c` 把 TypeScript/Bun 代码迁入 `packages/opencode` 并移除 `go.mod`。
- 2025-06-12 | v0.1.0 | Go TUI + TypeScript 后端过渡 | `packages/tui` 仍是 Go/Bubble Tea 客户端，服务端已迁到 TypeScript/Bun；6 月初接入 models.dev，6 月 24 日加入 `opencode serve`。
- 2025-08 | v0.2–v0.15 | Agent、桌面与协议扩展 | Agent 级权限（8 月 12 日）、desktop/web 包（9 月 15 日）、`opencode attach`（9 月 17 日）、ACP 支持（10 月 20 日）相继落地，为 1.0 的多客户端形态铺路。
- 2025-10-31 | v1.0.0 | OpenTUI 重写 TUI | 用自研 OpenTUI（Zig + SolidJS）替换 Go + Bubble Tea 界面，仍连接同一 server；引入 Ctrl+P 命令栏、会话侧栏与更紧凑的历史展示。
- 2025-12-21 | v1.0 / v1.1 | 桌面端与 Agent Skills | Tauri 桌面端在 12 月开始随发布分发；Agent Skills 支持（#5921）落地；2026-01-04 的 v1.1.1 补齐 MCP resources。
- 2026-02-14 | v1.2 | 会话存储迁移 SQLite | v1.2.0 发布；2 月 16 日 `db migrate` 支持 JSON → SQLite 迁移（#13874），会话与消息数据进入 SQLite。
- 2026-03-22 | v1.3 | 内嵌 Web UI 与 AI SDK v6 | v1.3.0 发布；随后 WebUI 可内嵌进二进制（#19299，3 月 26 日），并升级到 AI SDK v6（#18433，3 月 27 日）。
- 2026-04-15 | v1.4–v1.14 | Effect 化与 v2 预研 | 4 月加入 OTLP 可观测性（#21387）；拆出独立 `packages/server` 并启动 Effect 风格重构（#22492）；5 月 14 日核心事件系统迁移到 Effect（#27415）。
- 2026-06-05 | v1.15–v1.18 | 公开 Native API 与 v2 并行开发 | v1.16.0 加入公开 native API（#30828）；6–7 月 dev 线并行推进 Effect 插件宿主（#33111）、v2 子代理与 v2 MCP；v1.18.0 于 7 月 14 日发布。
- 2026-09-11 | v2.0.0 | 服务化架构重构 | 单一后台服务、重写 HTTP API、`@opencode/client`、`@opencode/sdk`、Code Mode、后台子代理与后台 Shell、80+ 内置插件与热重载；v1 插件与旧 API 不兼容。
- 2026-10-12 | v2.0 | 2.0 正式发布 | 官方发布 OpenCode 2.0 说明；v1.19 维护线继续，10 月 15 日 v1.19.1 停止 session sharing。
- 2026-10 ~ 11 | v2.1–v2.4 | 能力扩展 | 持久终端与 TUI todo（v2.1）、共享 MCP 连接与 worktree 脚本化运行（v2.2）、后台子代理默认开启（v2.3）、内置桌面浏览器与自动化、视频生成（v2.4）。
- 2026-12-17 | v2.6.0 | 原生桌面与 Web（Rune） | 桌面端从 Electron 迁移到 Rust/Rune，桌面与 Web 使用同一原生界面；随后 v2.6.1、v2.6.3 持续修复。
- 2026-12-18 | v2.6.4 | 上下文与模型修补 | 工具输出首尾截断、音频与转录图像上下文、HTTP 弱 ETag 与 SSE 优化。
- 2026-12-20 | v2.6.7 | 文档对照基线 | 最新 tag `adc7011828`：v2.6.5–v2.6.7 带来空响应续跑、持久 doorbell、无状态 `llm()`、GUI 插件 Web/远程文件与目录监听；正文事实统一校对到该版本。
:::

## 2. 前身与 v0：Go 原型、分叉与 TypeScript 重写

:::card 最初的项目
- 2025-03-21 Kujtim Hoxha 提交 `4b0ea68d7a` 初始基线，随后几天完成初始 agent、工具与 LSP。
- `v0.0.1`（2025-04-21）是 Go 1.24 + Bubble Tea 的终端 TUI，支持多 Provider、SQLite 会话、LSP 与文件变更跟踪。
- 2025-05 起 SST 团队推动 TypeScript/Bun 重写；2025-06-05 接入 models.dev，2025-06-24 新增 `opencode serve`。
:::

:::card 前身分流：Crush 与 OpenCode
- 2025 年中出现方向与品牌争议：原 Go 线由 Kujtim 与 Charm 继续，2025-07-30 更名 Crush。
- SST（后更名 Anomaly）保留 OpenCode 名称并完成 TypeScript 重写；两条线是不同延续。
- 前身关键词：Go + Bubble Tea、多 Provider 终端 agent、早期 LSP。
:::

:::card v0 里程碑
- 早期：初版 LSP（2025-04-03）、自定义命令（2025-05-09）、MCP 与 models.dev（2025-06）。
- 中期：`opencode serve`（2025-06-24）、自动格式化与 hooks（2025-06-26）、新消息格式与 AI SDK v5（2025-07）。
- 后期：Agent 级权限（2025-08-12）、desktop/web 包（2025-09-15）、`opencode attach`（2025-09-17）、ACP（2025-10-20）。
:::

:::detail 前身与 v0 细节
### 2.1 最初的项目（2025-03 ~ 2025-06）

- 2025-03-21，Kujtim Hoxha 在 `4b0ea68d7a` 提交 `initial`，随后几天完成初始 agent、工具与 LSP；这是今天 `anomalyco/opencode` 仓库历史中保留的起点。
- 2025-04-21 发布 `v0.0.1`（`54edc4ec31`）：Go 1.24 + Bubble Tea 的终端 TUI，多 Provider、SQLite 会话、LSP 集成、文件变更跟踪与外部编辑器支持；自定义命令在 2025-05-09（#133）加入这一阶段。
- 2025-05 起，Dax Raad 与 SST 团队参与并推动把后端改写为 TypeScript/Bun：2025-05-30 的 `f3da73553c`（`sync`）把已有的 `js/` 代码迁到 `packages/opencode/` 并删除 `go.mod`，2025-06-03 的 `v0.0.55` 已是 Bun workspace。README 当时还保留旧的 Go 说明，说明改写尚未完全切流。
- 2025-06-05 接入 models.dev（`db2bb32bcf`），用统一模型目录替代手写 Provider 清单；2025-06-12 发布 `v0.1.0`，`packages/tui` 仍是 Go TUI，`packages/opencode` 已经是 TS 后端，形成“Go 客户端 + TS 服务端”的过渡架构。2025-06-24 新增 `opencode serve`（`4b26b43855`）。

### 2.2 前身分流：Crush 与 OpenCode

- 2025 年中，围绕项目方向、仓库归属与品牌出现公开争议：原始 Go 项目由 Kujtim Hoxha 与 Charm 团队继续，2025-07-30 以 **Crush** 名称重新发布；Dax Raad 所在的 SST（后更名 Anomaly）一侧保留 **OpenCode** 名称并完成 TypeScript 重写。两条线是不同延续，不是同一版本的升级关系。
- 本章与后续章节描述的 OpenCode 2.x 架构，均指 `anomalyco/opencode`（原 `sst/opencode`）这条主线；本地 `sample/opencode` 的 git 历史同时包含 2025-03 的 Go 提交与 2025-05-30 `sync` 之后的 TypeScript 包，因此早期 tag 可用来追溯前身。
- 对前身阶段只需要记住三个关键词：**Go + Bubble Tea**、**多 Provider 终端 agent**、**早期 LSP**。它们奠定了后来 v1/v2 仍然保留的产品方向：终端优先、Provider 无关、LSP 开箱即用。

### 2.3 v0 阶段的功能里程碑

| 日期 | 版本/节点 | 里程碑 | 依据 |
| --- | --- | --- | --- |
| 2025-04-03 | v0.0.1 | 初版 LSP 支持 | `cfdd687216` |
| 2025-05-09 | v0.0.41 | 自定义命令与命名参数 | `a58e607c5f` |
| 2025-06-03 | v0.1.0 | MCP 支持 | `37c34fd39c` |
| 2025-06-05 | v0.1.0 | models.dev 模型目录 | `db2bb32bcf` |
| 2025-06-12 | v0.1.0 | TS/Bun 工作区与 Go TUI 并存 | tag `v0.1.0` |
| 2025-06-24 | v0.1.131 | `opencode serve` 本地服务 | `4b26b43855` |
| 2025-06-26 | v0.1.147 | 自动格式化与 hooks 雏形 | `8034ce8a57` |
| 2025-07-07 | v0.2.0 | 新消息格式与 AI SDK v5 | `f884766445` |
| 2025-07-13 ~ 08-07 | v0.3–v0.4 | TUI 重排、导出命令与脚本化 API | tags `v0.3.0`–`v0.4.0` |
| 2025-08-12 | v0.4.34 | Agent 级权限 | `10735f93ca` |
| 2025-08-22 | v0.5.15 | slash commands 与自定义命令体系 | `133fe41cd5` |
| 2025-09-15 | v0.9.1 | 新增 desktop/web 应用包 | `725104572e` |
| 2025-09-17 | v0.9.9 | `opencode attach` 连接远程 server | `40c206c2f9` |
| 2025-10-20 | v0.15.10 | ACP（Agent Client Protocol）支持 | `f3f21194ae` |
| 2025-10-31 | v0.15.31 | 1.0 发布前最后一个 0.x tag | tag `v0.15.31` |
:::

## 3. v1：OpenTUI、多客户端与 Effect 化（2025-10 ~ 2026-09）

:::card v1 功能里程碑
- `v1.0.0` 用 OpenTUI（Zig + SolidJS）重写 TUI；`v1.1.1` 分发 Tauri 桌面端、MCP resources 与 Agent Skills。
- `v1.2` 支持 `db migrate` 迁移到 SQLite；`v1.3` 内嵌 WebUI 与 AI SDK v6；`v1.4` 加入 OTLP 并拆出 `packages/server` 开启 Effect 化。
- `v1.15` 核心事件系统迁到 Effect；`v1.16` 公开 native API；`v1.18` 并行开发 v2；`v1.19.6` 是 1.x 最后一个 tag。
:::

:::card v1 的定位与迁移
- v1 完成两次关键迁移：TUI 从 Go/Bubble Tea 迁到 OpenTUI，核心走向独立 server + 多客户端。
- v1 插件体系投入不足，v2 将其提升为核心机制并改为不兼容的新 API。
- 升级 v1 → v2：插件需重写、旧 server API 与客户端契约被重写、终端设置迁移到全局 `cli.json`。
:::

:::card v1 后期的 v2 预研
- 2026-04-15 起拆出 `packages/server`，Effect 风格服务与事件系统开始出现。
- 2026-05-14 核心事件系统迁到 Effect；随后公开 native API、出现 v2 Effect 插件宿主、v2 子代理工具与 v2 MCP。
- 预研在 `dev` 分支并行推进，`v1.18.x`、`v1.19.x` 继续发布补丁；2026-09-11 `v2.0.0` 成为主线。
:::

:::detail v1 细节
### 3.1 v1 功能里程碑

| Tag | 日期 | 提交 | 功能里程碑 |
| --- | --- | --- | --- |
| `v1.0.0` | 2025-10-31 | `b9a39b816c` | OpenTUI（Zig + SolidJS）重写 TUI；Ctrl+P 命令栏、会话侧栏、压缩历史显示；旧 TUI 随后移除 |
| `v1.1.1` | 2026-01-04 | `dc25669b6e` | 桌面端（Tauri）分发、MCP resources、Agent Skills 支持（2025-12-21，#5921） |
| `v1.2.0` / `v1.2.6` | 2026-02-14 / 02-16 | `ffc000de8e` / `fdad823edc` | v1.2.0 发布；v1.2 系列以 `db migrate` 支持 JSON → SQLite（#13874），会话时间线重做 |
| `v1.3.0` | 2026-03-22 | `eb3bfffad4` | v1.3.0 发布；随后 WebUI 可内嵌进二进制（#19299，3 月 26 日）、AI SDK v6（#18433，3 月 27 日）、带 Git 快照的 review 模式回归（#18900，3 月 25 日） |
| `v1.4.0` | 2026-04-08 | `98325dcdc6` | 新增 OTLP 可观测性（#21387）；4 月 15 日拆出独立 `packages/server`（#22492），开启 Effect 化重构 |
| `v1.15.0` | 2026-05-15 | `2662a4f955` | 5 月 14 日核心事件系统迁移到 Effect（#27415）；v1.15 系列增强 diff viewer、native LLM 路由等 |
| `v1.16.0` | 2026-06-05 | `6cb74317a6` | 公开 native API（#30828）；核心出现 v2 会话上下文 epoch（#30789） |
| `v1.18.0` | 2026-06 ~ 07-14 | `32696c425f` | dev 线并行开发 v2：Effect 插件宿主（#33111）、v2 子代理（#34320）、v2 MCP（#34513）；v1.18.0 于 7 月 14 日发布 |
| `v1.19.0` | 2026-10-11 ~ 10-15 | `733b2c627e` | v1 维护线继续；10 月 15 日 v1.19.1 停止 session sharing（#55718） |
| `v1.19.6` | 2026-11-17 | `f4e363c829` | 1.x 最后一个 tag（后续由 v2 主线接替） |

- **v1 的定位**：v1 完成了两次关键迁移——TUI 从 Go/Bubble Tea 迁到 OpenTUI，核心从“本地进程 + 内嵌逻辑”逐步走向“独立 server + 多客户端（TUI / Desktop / Web / SDK）”。
- **v1 的插件体系**：v1 已提供 hooks 与插件（如自定义工具、session hooks），但官方 2.0 发布说明指出 v1 插件系统没有得到足够投入；v2 才把插件提升为核心机制并改为不兼容的新 API。
- **v1 与 v2 的不兼容点**（升级前需要知道）：v1 插件需重写，旧 server API 与客户端契约被重写，终端设置从分层的 `tui.json(c)` 迁移到全局 `cli.json`（自动迁移）。

### 3.2 v1 后期的 v2 预研

- 2026-04-15 起，`packages/server` 从主包拆出，Effect 风格的服务与事件系统开始出现。
- 2026-05-14，`Add Effect-native core event system (#27415)` 把核心事件系统迁到 Effect；2026-06-04 公开 native API，6 月 21 日出现 v2 Effect 插件宿主（#33111），6 月 28 日接入 v2 子代理工具（#34320），6 月 30 日接入 v2 MCP（#34513）。
- 这些预研在 `dev` 分支并行推进，同时 `v1.18.x`、`v1.19.x` 继续发布修复与安全补丁；直到 2026-09-11 `v2.0.0` tag 打上，2.0 才成为主线。
:::

## 4. v2：服务化与插件化重构（2026-09 ~ 2026-12）

:::card v2 架构变化
- 一个本地服务、多个界面：默认启动单一鉴权后台 service，TUI/Web/Desktop/CLI/脚本连接同一进程。
- `@opencode/client` 自动发现服务，`@opencode/sdk` 可把同一引擎嵌入程序。
- HTTP API 与数据层重写，源码拆分为 `core`、`schema`、`ai`、`server`、`protocol`、`plugin` 等包。
:::

:::card 插件与 Code Mode
- 80+ 内置能力以内部插件实现并支持热重载；插件可变换注册表、挂接生命周期钩子。
- Code Mode 把 MCP 与 OpenAPI 端点转为脚本函数在 `@opencode/codemode` 解释器中组合调用。
- 子代理与 Shell 可后台运行（v2.3 起子代理默认后台）；上下文按总览的装配与压缩规则处理。
:::

:::card v2 功能里程碑
- `v2.0.0`（2026-09-11）服务化重构；2026-10-12 正式发布 2.0。
- `v2.1–v2.4` 持久终端、共享 MCP 连接、后台子代理默认开启、桌面浏览器与视频生成。
- `v2.5` 远程 MCP 单连接复用、更严格 `plugin.use`；`v2.6.0` 桌面与 Web 迁到 Rune、自动压缩对齐官方 Provider；`v2.6.7` 为当前基线。
:::

:::detail v2 细节与里程碑表
### 4.1 v2 的架构变化

- **一个本地服务，多个界面**：2.0 默认在后台启动单一 service（本地回环、带鉴权），TUI、Web、Desktop、CLI 与脚本都连接同一进程；`@opencode/client` 自动发现服务，`@opencode/sdk` 可把同一引擎嵌入程序。
- **API 与数据层重写**：HTTP API 按新契约重写，会话、事件、权限与插件状态集中在服务端；2.x 源码拆分为 `packages/core`、`schema`、`ai`、`server`、`protocol`、`plugin` 等包（本仓库正文即按这些包展开）。
- **插件成为一等公民**：80+ 内置能力以内部插件实现并支持热重载；插件可以变换注册表、挂接模型请求/工具执行等生命周期钩子——详见 [配置系统](open:extend-01-config)、[插件扩展与 MCP](open:extend-02-plugins-mcp) 与 [扩展开发入门](open:extend-03-extension-guide)。
- **Code Mode 与后台任务**：MCP 与 OpenAPI 端点可转为脚本函数在 `@opencode/codemode` 解释器中组合调用；子代理与 Shell 命令可以后台运行（默认行为在 v2.3 改为子代理后台开启），上下文按 [上下文总览](open:01-overview) 的装配与压缩规则处理。

### 4.2 v2 功能里程碑

| Tag | 日期 | 功能里程碑 |
| --- | --- | --- |
| `v2.0.0` | 2026-09-11 | 2.0 发布线开始：单一后台服务、重写 HTTP API、`@opencode/client`/`@opencode/sdk`、Code Mode、后台子代理与 Shell、80+ 内置插件 |
| 官方 2.0 说明 | 2026-10-12 | 正式发布 OpenCode 2.0；同时 v1.19 继续维护（10 月 15 日 v1.19.1 停止 session sharing） |
| `v2.1.0` | 2026-10-20 | Windows 持久终端、TUI todo 列表、长时命令改进 |
| `v2.2.0` / `v2.2.6` | 2026-10-27 / 11-06 | 共享 MCP 连接、GUI 插件主题与插槽、worktree 中的脚本化运行、自动归档运行 |
| `v2.3.0` | 2026-11-13 | 后台子代理默认开启、更安静的 transcript、跳回较早 prompt |
| `v2.4.0` | 2026-11-23 | 内置桌面浏览器、Automations、视频生成、新 TUI 外观 |
| `v2.5.0` | 2026-12-09 | 远程 MCP 单连接复用、Copilot Auto tiers、全服务主页搜索、更严格的 `plugin.use` 策略 |
| `v2.6.0` | 2026-12-17 | 桌面端与 Web 迁移到 Rust/Rune（Electron → Rune）、自动压缩对齐官方 Provider、默认两层子代理、MCP server skills 与网关 |
| `v2.6.4` | 2026-12-18 | 工具输出首尾截断、音频与转录图像上下文、HTTP 弱 ETag / SSE 压缩 / keep-alive；详见 [v2.6.0 → v2.6.4](open:versions-04-v2-6-4) |
| `v2.6.5–v2.6.7` | 2026-12-19 ~ 12-20 | 当前对照基线：空响应续跑、持久 doorbell、无状态 `llm()`、GUI 插件 Web/远程文件与本地目录监听；详见 [版本节点总览](open:versions-01-overview) |
:::

## 5. 如何用这条时间线读文档

:::card 按目标选择读法
- 只想理解当前架构：直接从 [上下文总览](open:01-overview) 读起；时间线只解释“为什么会变成现在这样”。
- 跟进 v2.6.x 细节：从 [版本节点总览](open:versions-01-overview) 按 tag 进入差异章节（`v2.6.0 → v2.6.1 → v2.6.3 → v2.6.4 → v2.6.5 → v2.6.6 → v2.6.7`），每小节只保留架构相关差异。
:::

:::card 迁移评估与口径
- 做 v1 → v2 迁移评估：先看 §4.1 架构变化与 §3.1 不兼容点，再对照配置系统、HTTP API 与 SDK、安全与信任边界。
- `v0.x`/`v1.x` 里程碑是历史背景；涉及可执行事实时以 `v2.6.7` 的 2.x 章节为准。
:::

:::detail 阅读路径原文
- **只想理解当前架构**：直接从 [上下文总览](open:01-overview) 读起；本章的时间线只解决“为什么会变成现在这样”，不替代 2.0+ 各模块的原理分析。
- **跟进 v2.6.x 细节**：从 [版本节点总览](open:versions-01-overview) 按 tag 进入差异章节：[v2.6.0 → v2.6.1](open:versions-02-v2-6-1)、[v2.6.1 → v2.6.3](open:versions-03-v2-6-3)、[v2.6.3 → v2.6.4](open:versions-04-v2-6-4)、[v2.6.4 → v2.6.5](open:versions-06-v2-6-5)、[v2.6.5 → v2.6.6](open:versions-07-v2-6-6)、[v2.6.6 → v2.6.7](open:versions-08-v2-6-7)；每个小节只保留与架构模块相关的差异。
- **做 v1 → v2 迁移评估**：先看 §4.1 的架构变化与 §3.1 的不兼容点，再对照 [配置系统](open:extend-01-config)、[HTTP API 与 SDK](open:reference-04-http-api) 和 [安全与信任边界](open:security-01-trust-boundaries)。
- **口径说明**：`v0.x`/`v1.x` 的里程碑是历史背景，其中 v1 的插件钩子、配置字段与 API 不代表 2.x 当前实现；涉及可执行事实时以 `v2.6.7` 的 2.x 章节为准。
:::

## 6. 源码索引

:::detail 源码位置
- 对照仓库：`sample/opencode` 的完整 git 历史（本地参考，不随本仓库分发）
- 前身与 v0：`git -C sample/opencode log --reverse`（起点 `4b0ea68d7a`）、`git -C sample/opencode show v0.0.1:README.md`、`git -C sample/opencode tag --sort=creatordate`（`v0.0.1`、`v0.1.0`、`v0.15.31`）
- v1：`git -C sample/opencode log --oneline v1.0.0..v1.19.6`、`git -C sample/opencode show v1.0.0:packages/tui/go.mod`（旧 Go 包仍留在树上）、`git -C sample/opencode log --oneline --grep="Effect-native core event system"`
- v2：`git -C sample/opencode log --oneline v2.0.0..v2.6.7`、`git -C sample/opencode show -s v2.0.0`，以及本仓库 `content/versions/02-v2-6-1.md`、`03-v2-6-3.md`、`04-v2-6-4.md`、`06-v2-6-5.md`、`07-v2-6-6.md`、`08-v2-6-7.md` 的逐 tag 对比
- 说明：GitHub 发布说明与官方 2.0 博客用于校准“正式发布”等对外节点；仓库内可复核的事实（tag 日期、提交号、文件树与 CHANGELOG）优先。
:::
