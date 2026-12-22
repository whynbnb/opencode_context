---
level: 入门
minutes: 8
summary: 以 git tag 为分析节点：v2.6.0 起点、后续每个 tag 的一句话结论、按模块整理的升级影响索引与跨 tag 主题演进（校对至 v2.6.7）。
tags: [版本, Tag, 差异, 升级]
questions:
  - 这次同步用哪个版本作为分析基线，为什么以 tag 为节点？
  - v2.6.0 之后出现了哪些 tag，每个版本主要改了什么？
  - 哪些正文章节受版本变化影响，应该从哪里读起？
  - 跨 tag 看，压缩、会话、模型与扩展分别怎样演进？
source: OpenCode v2.6.7 (adc7011828)
---
# 版本节点：从 v2.6.0 到 v2.6.7

:::detail 范围与源码依据
> 对应源码：`sample/opencode` 的 git 历史。本文档以 tag 为分析节点，从 **v2.6.0** 起逐个 tag 对比（`git diff <tag> <tag>`），更早的 tag 不在讨论范围内；正文事实已统一校对到最新 tag **v2.6.7**（`adc7011828`）。
>
> 想看 v2.6.0 之前的历史？见 [发展时间线](open:versions-05-milestones)：把前身、v0 与 v1 的功能里程碑也纳入视野。
:::

## 1. 分析口径：以 tag 为节点

:::card 起点与节点
- 起点为 `v2.6.0`（`9399e28ed5`，2026-12-17），更早的 `v2.5.x` 及之前忽略。
- 节点链：`v2.6.0` → `v2.6.1` → `v2.6.3` → `v2.6.4` → `v2.6.5` → `v2.6.6` → `v2.6.7`。
- 仓库里没有 `v2.6.2` 这个 tag。
:::

:::card 取舍与未打 tag 提交
- 只标记与 8 个技术模块相关的差异与新增功能；桌面端、TUI、性能、CI、站点与数据看板不逐条罗列。
- `origin/dev` 在 `v2.6.7` 之后还有 247 个提交（tip `9605bd3eac`），不构成版本节点；其中架构相关提交 13 条（见 §4）。
- 旧备注里的 MCP OAuth 同源 headers 修复（`b82cfd4a48`）已进入 `v2.6.5`，不再是未打 tag 状态。
:::

:::detail 分析口径说明
- **起点**：`v2.6.0`（`9399e28ed5`，2026-12-17）。更早的 `v2.5.x` 及之前忽略。
- **节点**：`v2.6.0`（`9399e28ed5`）→ `v2.6.1`（`a16cfc2336`）→ `v2.6.3`（`af61279cc0`）→ `v2.6.4`（`a448ad5c1c`）→ `v2.6.5`（`224ee6e2b7`）→ `v2.6.6`（`bd15a6c20e`）→ `v2.6.7`（`adc7011828`）；仓库里**没有 `v2.6.2`** 这个 tag。
- **取舍**：只标记与文档 8 个技术模块（上下文、会话、代理、工具、模型、扩展、配置、服务）相关的**差异与新增功能**；桌面端（Rust/Rune）、终端 UI 快捷键、性能优化、CI、站点与数据看板等细节不逐条罗列。
- **未打 tag 的提交**：`origin/dev` 在 `v2.6.7` 之后领先 247 个提交（tip `9605bd3eac`），不构成版本节点；其中与架构相关的 13 条提交在 §4 列出，尚未写入任何 tag 章节。
- **版本事实核对**：v2.6.7 的 OpenAPI 计数仍为 175 条路径 / 217 个操作 / 33 个标签（实验命名空间 79 路径 / 101 操作）；数据库迁移 79 个（新增 `20261218030000_session_doorbell`）；配置手册的配置项与默认值没有变化，`agent.request` 仍未被请求路径消费，LSP 运行时仍为 TODO。
:::

## 2. 版本节点总览

:::card v2.6.0 → v2.6.1
- 2026-12-17，`a16cfc2336`，距上一节点 33 个提交。
- 仅桌面端修复与小改，内核与服务端无变化。
:::

:::card v2.6.1 → v2.6.3
- 2026-12-17，`af61279cc0`，56 个提交。
- 临时目录指令独立、`/goal` 前缀稳定、持久终端、回退快照与 MCP 断连修补。
:::

:::card v2.6.3 → v2.6.4
- 2026-12-18，`a448ad5c1c`，距上一节点 275 个提交。
- 工具输出首尾截断、音频模型与转录图像上下文、HTTP ETag / SSE 压缩 / keep-alive。
:::

:::card v2.6.4 → v2.6.5
- 2026-12-19，`224ee6e2b7`，441 个提交（内核相关约 20 个，其余为桌面端）。
- 空 stop 响应续跑、首字 delta 立即发布、会话唤醒改为持久化 doorbell、Code Mode `llm()` 无状态化、回退 question 引导、Claude 工具别名与 Google AI 默认 Gemini Helium。
:::

:::card v2.6.5 → v2.6.6
- 2026-12-20，`bd15a6c20e`，61 个提交。
- GUI 插件支持 Web 与远程服务器（`include=files` / `revision` + 文件包大小限制）；其余几乎全是桌面端性能与 UI。
:::

:::card v2.6.6 → v2.6.7
- 2026-12-20，`adc7011828`，125 个提交。
- 本地 GUI 插件目录监听任意文件修改并刷新 revision；其余以桌面端 Rune 性能、Web wasm 拆包与 cli-rs/TUI 迭代为主。
:::

:::detail 版本节点总览表
| Tag | 提交 | 日期 | 距上一节点 | 一句话结论 | 详情 |
| --- | --- | --- | --- | --- | --- |
| `v2.6.0` | `9399e28ed5` | 2026-12-17 | 基线 | 本轮差异分析的起点 | 本章 |
| `v2.6.1` | `a16cfc2336` | 2026-12-17 | 33 个提交 | 仅桌面端修复与小改，内核与服务端无变化 | [v2.6.0 → v2.6.1](open:versions-02-v2-6-1) |
| `v2.6.3` | `af61279cc0` | 2026-12-17 | 56 个提交 | 临时目录指令独立、`/goal` 前缀稳定、持久终端、回退快照与 MCP 断连修补 | [v2.6.1 → v2.6.3](open:versions-03-v2-6-3) |
| `v2.6.4` | `a448ad5c1c` | 2026-12-18 | 275 个提交 | 工具输出首尾截断、音频模型与转录图像上下文、HTTP ETag / SSE 压缩 / keep-alive | [v2.6.3 → v2.6.4](open:versions-04-v2-6-4) |
| `v2.6.5` | `224ee6e2b7` | 2026-12-19 | 441 个提交 | 空响应续跑、首字即发、持久 doorbell、无状态 `llm()`、question 引导回退、Claude 工具别名与 Gemini Helium | [v2.6.4 → v2.6.5](open:versions-06-v2-6-5) |
| `v2.6.6` | `bd15a6c20e` | 2026-12-20 | 61 个提交 | GUI 插件支持 Web/远程服务器（文件包与 revision 条件返回）；其余为桌面端 | [v2.6.5 → v2.6.6](open:versions-07-v2-6-6) |
| `v2.6.7` | `adc7011828` | 2026-12-20 | 125 个提交 | 本地 GUI 插件目录文件监听；其余为桌面端/Web/cli-rs | [v2.6.6 → v2.6.7](open:versions-08-v2-6-7) |

提交数来自 `git rev-list --count <old>..<new>`，包含桌面端与发布提交，只用于说明版本规模。
:::

## 3. 按模块看影响

:::card 上下文与执行
- 空 stop 响应自动续跑最多 2 次，仍空则 `empty-response` 失败；首个流式 delta 立即发布，后续 100ms 合批。
- question 工具动态引导回退（只剩 shell/write/edit）；Trinity 模板移除占位符并保留静态提问行。
- 工具输出首尾截断、临时目录指令独立、`/goal` 前缀稳定与 Code Mode `llm()` 无状态化。
:::

:::card 会话与存储
- 持久化 doorbell 取代分散的唤醒状态（`session_v2.doorbell` + 迁移 79），`wake`/`poke` 分离，停止/回退静音，孤立/Code Mode 子树回收。
- `Job.completeBackground` 不再转移 `wake_on_restart`；并发删除会话时 inbox/子代理回报返回类型化 `NotFoundError`。
- `revert.stage` 的 `files: false` 跳过 Git 快照（v2.6.4）。
:::

:::card 工具、模型与 Provider
- Code Mode `llm()` 走无状态 `Generate.text`（`respond` 工具、tool_choice 回退、`retryOneShot`、变体偏好 low→minimal→none）。
- Claude Agent 接受裸工具名（`toolAliases`）；Google AI plan 默认 `gemini-helium`；内置目录刷新新增 Gemini Helium 等模型。
- 音频对话模型/转录图像上下文、Copilot 图像模型、Claude 配额窗口 JSON 保留。
:::

:::card 扩展、服务端与配置
- GUI 插件 Web/远程文件包（`Plugin.GuiFile`、16 层/512 文件/2 MiB/16 MiB 限制、`revision` 条件返回）与本地目录监听热更新。
- MCP OAuth 仅同源请求携带配置 headers；`session.permission.list` 不启动空闲 Location；HTTP 弱 ETag / SSE gzip / keep-alive。
- 配置编辑对不存在路径不写回；配置项与默认值无变化；Tear 模型测试新增 5 组。
:::

:::detail 按模块影响与正文位置
| 模块 | v2.6.0 → v2.6.7 的关键变化 | 正文位置 |
| --- | --- | --- |
| 上下文机制 | 空 stop 响应续跑（最多 2 次，连续 3 条空 stop 失败）、首字 delta 立即发布、question 引导回退（只剩 shell/write/edit；Trinity 保留静态提问行）、工具输出首尾截断、临时目录指令独立、`/goal` 持久提醒、Code Mode `llm()` 无状态化 | [执行生命周期](open:04-step-lifecycle)、[系统提示词](open:06-system-prompt)、[请求解剖](open:02-request-assembly)、[工具输出与媒体](open:07-limits-media-tools)、[指令系统](open:05-instructions)、[v2.6.5](open:versions-06-v2-6-5) |
| 工具与权限 | shell 非交互环境默认值、`read` 媒体路径与 mime、Code Mode `llm()` 走 `Generate.text` 与 `retryOneShot`；PTY/持久终端与 Shell 工具的分界见 PTY 章 | [工具注册、执行与快照](open:tools-01-tool-registry)、[Shell 与权限引擎](open:tools-02-shell-permissions)、[PTY 与持久终端](open:server-03-pty) |
| 会话与存储 | 持久 doorbell 取代 `wake_on_restart` 转移；`wake`/`poke` 分离与 `Silenced`、revert commit 清铃、`abandonSubtrees` 回收、`Job.completeBackground` 简化；空响应续跑与首字即发属于执行生命周期 | [事件流与投影](open:session-01-event-store)、[后台任务、回退与数据保留](open:session-02-jobs-revert-retention)、[执行生命周期](open:04-step-lifecycle) |
| 模型与 Provider | Claude Agent 裸工具名（`toolAliases`）、Google AI plan 默认 Gemini Helium、内置目录刷新（Gemini Helium/GLM 5.3 Fast/Kimi K3.1 Pro Fast/Muse Ember 1.1）、音频/转录图像上下文、Copilot 图像模型、Claude 配额用量窗口 | [Provider 与模型解析](open:model-01-providers-models-auth)、[@opencode/ai 请求通道与重试](open:model-02-ai-route-retry)、[v2.6.4](open:versions-04-v2-6-4)、[v2.6.5](open:versions-06-v2-6-5) |
| 配置与扩展 | MCP OAuth 同源 headers、Entra `{tenantid}` 模板、监听器稳健性、本地 GUI 插件目录监听（忽略 `.git/node_modules/target`）、Web/远程 GUI 插件文件包与 `revision`、配置编辑空操作保护、Tear 模型测试 | [配置系统](open:extend-01-config)、[插件扩展与 MCP](open:extend-02-plugins-mcp)、[配置配方](open:config-02-examples)、[v2.6.6](open:versions-07-v2-6-6)、[v2.6.7](open:versions-08-v2-6-7) |
| 服务与客户端 | `session.permission.list` 不启动空闲 Location、目录 JSON GET 弱 ETag/304、`/api/event` gzip 压缩、keep-alive 60s、GUI 插件 `include=files` / `revision`、OpenAPI 计数保持 175/217、ACP/PTY/TUI/Desktop 新章节 | [HTTP API、事件流与 SDK](open:server-01-http-api-events-sdk)、[客户端、自动化与运行形态](open:server-02-clients-automation-runtime)、[PTY 与持久终端](open:server-03-pty)、[ACP 协议服务器](open:server-04-acp)、[TUI 架构](open:server-05-tui)、[Desktop 架构](open:server-06-desktop) |

配置手册的配置项与默认值没有变化，因此只需把文案里的版本号更新为 v2.6.7；Agent 模块的 `agent.request` 在 v2.6.7 请求路径仍未消费，LSP 运行时仍为 TODO。
:::

## 4. 主题演进：几条能力线的变化

:::card 压缩与上下文
- v2.6.3：临时目录指令独立出来；`/goal` 从临时插入改为持久消息，压缩后前缀稳定。
- v2.6.4：工具输出超限时首尾各半截断，完整内容写盘。
- v2.6.5：空 stop 响应自动续跑（最多 2 次）、首个流式 delta 立即发布、question 引导回退与 Trinity 静态提问行。
:::

:::card 会话与存储
- v2.6.3：持久终端按 Location 解析配置 shell；仅消息边界的回退跳过快照。
- v2.6.4：`revert.stage` 的 `files: false` 跳过 Git 快照。
- v2.6.5：持久化 doorbell 取代分散的 `wake_on_restart`；`wake`/`poke` 分离、停止/回退静音、孤立子树回收；`session.permission.list` 不再唤醒空闲 Location。
:::

:::card 模型、Provider 与工具
- v2.6.4：音频对话模型与转录图像上下文、Copilot 图像模型、配额用量窗口。
- v2.6.5：Claude Agent 接受裸工具名（`toolAliases`）；Google AI 默认模型改为 `gemini-helium`；内置目录刷新。
- v2.6.5：Code Mode `llm()` 改为无状态 `Generate.text`，不再解析会话历史。
:::

:::card 扩展、配置与服务端
- v2.6.4：MCP OAuth 接受 Entra `{tenantid}` 模板；监听器稳健性；弱 ETag/304、SSE gzip、keep-alive 提高到 60 秒。
- v2.6.5：MCP OAuth 仅同源请求携带配置 headers；配置编辑空操作保护；Tear 模型测试与并发删除竞态。
- v2.6.6–v2.6.7：GUI 插件支持 Web/远程文件包与本地目录监听，其余以桌面端为主。
:::

:::detail 主题演进对照表
| 主题 | 跨 tag 关键变化 | 细节与正文 |
| --- | --- | --- |
| 压缩与上下文 | 临时目录指令独立、`/goal` 持久化（v2.6.3）；工具输出首尾截断（v2.6.4）；空响应续跑、首字即发、question 引导回退（v2.6.5） | [v2.6.3](open:versions-03-v2-6-3)、[v2.6.4](open:versions-04-v2-6-4)、[v2.6.5](open:versions-06-v2-6-5)、[执行生命周期](open:04-step-lifecycle) |
| 会话与存储 | 持久终端配置 shell、仅消息边界回退（v2.6.3）；`revert.stage` 跳过快照（v2.6.4）；持久 doorbell 与 `wake`/`poke` 分离（v2.6.5） | [v2.6.3](open:versions-03-v2-6-3)、[v2.6.5](open:versions-06-v2-6-5)、[后台任务、回退与数据保留](open:session-02-jobs-revert-retention) |
| 模型、Provider 与工具 | 音频/转录与图像上下文、配额窗口（v2.6.4）；Claude 工具别名、Gemini Helium 默认值、Code Mode `llm()` 无状态化（v2.6.5） | [v2.6.4](open:versions-04-v2-6-4)、[v2.6.5](open:versions-06-v2-6-5)、[Provider 与模型解析](open:model-01-providers-models-auth) |
| 扩展、配置与服务端 | Entra 模板与监听器稳健性、弱 ETag/304、SSE gzip、keep-alive 60 秒（v2.6.4）；MCP OAuth 同源 headers、配置编辑空操作保护（v2.6.5）；GUI 插件远程文件包与目录监听（v2.6.6–v2.6.7） | [v2.6.4](open:versions-04-v2-6-4)、[v2.6.5](open:versions-06-v2-6-5)、[v2.6.6](open:versions-07-v2-6-6)、[v2.6.7](open:versions-08-v2-6-7) |
:::

## 5. 备注：v2.6.7 之后的 dev 提交

:::card dev 分支状态
- `origin/dev` 在 `v2.6.7` 之后领先 247 个提交（tip `9605bd3eac`），未打 tag，其中架构相关 13 条。
- 包含 LiteLLM 目录增强、移除 idle compaction、移除 `env_secrets` 实验与独立 `webfetch` 工具、ACP 配额错误分类等；这些尚未进入任何 tag，未写入版本章节。
:::

:::detail v2.6.7 之后的 dev 提交
`origin/dev` 领先 `v2.6.7` 247 个提交（未打 tag，tip `9605bd3eac`），与架构模块相关的 13 条提交（仅作备注，尚未进入任何 tag）：

1. `31fbdf3332` `fix(ai): send a provider identity's token on Amazon Bedrock` — `amazon-bedrock.ts` 支持 identity token。
2. `d8ca687219` `feat(core): enrich LiteLLM models from models.dev` — `plugin/provider/{discovery,litellm}.ts`。
3. `53dcaef96d` `feat(core): ship identity sign-in status` — 清理 identity flag 相关接口与类型。
4. `8193043734` `refactor(core): remove idle compaction` — 移除 idle compaction 分支、flag 与测试。
5. `2a8a5a6baf` `fix(schema): keep identifier order when a millisecond overflows the counter` — `schema/src/identifier.ts` 与 cli-rs `id.rs`。
6. `ea60307c66` `fix(ai): keep OpenAI Chat history valid for strict templates and reused tool indexes`。
7. `cc331f082d` `refactor: remove the env_secrets experiment` — 移除 flag/服务/指令源/API，并新增清理迁移。
8. `bad3ac130f` `fix(core): keep MCP OAuth sign-ins through refused, misnamed and scoped refreshes`。
9. `3124a17573` `feat(ai): support decisions on Azure OpenAI and Google Vertex AI`。
10. `e7d1671fb7` `fix(cli): stop opencode run waiting on inbox items that never wake the session`。
11. `aa41bc49e2` `feat(core): offer Persistent on Responses models that support disabled effort`。
12. `21fca10890` `refactor(core): remove standalone webfetch tool`。
13. `a5dcc7b583` `fix(acp): classify exhausted quota separately from internal errors`。

其中 `8193043734`（移除 idle compaction）、`cc331f082d`（移除 env_secrets）、`21fca10890`（移除独立 webfetch 工具）会在下一个 tag 落地后影响本仓库多个章节，届时按维护指南同步。
:::

## 6. 源码索引

:::detail 源码位置
- 对照仓库：`sample/opencode` 的 git 历史（本地参考，不随本仓库分发）
- 节点查看：`git -C sample/opencode tag --sort=creatordate`、`git -C sample/opencode rev-list --count <oldTag>..<newTag>`
- 对比命令：`git -C sample/opencode diff --stat <oldTag> <newTag> -- packages/core/src packages/schema/src packages/ai/src packages/server/src packages/protocol/src packages/plugin/src`
- 新增节点统计：`v2.6.4..v2.6.5` 441 个提交、`v2.6.5..v2.6.6` 61 个、`v2.6.6..v2.6.7` 125 个
:::
