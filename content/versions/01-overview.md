---
level: 入门
minutes: 6
summary: 以 git tag 为分析节点：v2.6.0 起点、后续每个 tag 的一句话结论，以及按模块整理的升级影响索引。
tags: [版本, Tag, 差异, 升级]
questions:
  - 这次同步用哪个版本作为分析基线，为什么以 tag 为节点？
  - v2.6.0 之后出现了哪些 tag，每个版本主要改了什么？
  - 哪些正文章节受版本变化影响，应该从哪里读起？
source: OpenCode v2.6.4 (a448ad5c1c)
---
# 版本节点：从 v2.6.0 到 v2.6.4

:::detail 范围与源码依据
> 对应源码：`sample/opencode` 的 git 历史。本文档以 tag 为分析节点，从 **v2.6.0** 起逐个 tag 对比（`git diff <tag> <tag>`），更早的 tag 不在讨论范围内；正文事实已统一校对到最新 tag **v2.6.4**（`a448ad5c1c`）。
>
> 想看 v2.6.0 之前的历史？见 [发展时间线](open:versions-05-milestones)：把前身、v0 与 v1 的功能里程碑也纳入视野。
:::

## 1. 分析口径：以 tag 为节点

:::card 起点与节点
- 起点为 `v2.6.0`（`9399e28ed5`，2026-12-17），更早的 `v2.5.x` 及之前忽略。
- 节点链：`v2.6.0` → `v2.6.1` → `v2.6.3` → `v2.6.4`。
- 仓库里没有 `v2.6.2` 这个 tag。
:::

:::card 取舍与未打 tag 提交
- 只标记与 8 个技术模块相关的差异与新增功能；桌面端、TUI、性能、CI、站点与数据看板不逐条罗列。
- `dev` 分支在 `v2.6.4` 之后还有 57 个提交，不构成版本节点；其中与内核相关的只有 1 条 MCP 修复。
:::

:::detail 分析口径说明
- **起点**：`v2.6.0`（`9399e28ed5`，2026-12-17）。更早的 `v2.5.x` 及之前忽略。
- **节点**：`v2.6.0` → `v2.6.1`（`a16cfc2336`）→ `v2.6.3`（`af61279cc0`）→ `v2.6.4`（`a448ad5c1c`）；仓库里**没有 `v2.6.2`** 这个 tag。
- **取舍**：只标记与文档 8 个技术模块（上下文、会话、代理、工具、模型、扩展、配置、服务）相关的**差异与新增功能**；桌面端（Rust/Rune）、终端 UI 快捷键、性能优化、CI、站点与数据看板等细节不逐条罗列。
- **未打 tag 的提交**：`dev` 分支在 `v2.6.4` 之后还有 57 个提交，不构成版本节点；其中与内核相关的只有 1 条 MCP 修复（见本章末尾备注）。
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

:::detail 版本节点总览表
| Tag | 提交 | 日期 | 距上一节点 | 一句话结论 | 详情 |
| --- | --- | --- | --- | --- | --- |
| `v2.6.0` | `9399e28ed5` | 2026-12-17 | 基线 | 本轮差异分析的起点 | 本章 |
| `v2.6.1` | `a16cfc2336` | 2026-12-17 | 33 个提交 | 仅桌面端修复与小改，内核与服务端无变化 | [v2.6.0 → v2.6.1](open:versions-02-v2-6-1) |
| `v2.6.3` | `af61279cc0` | 2026-12-17 | 56 个提交 | 临时目录指令独立、`/goal` 前缀稳定、持久终端、回退快照与 MCP 断连修补 | [v2.6.1 → v2.6.3](open:versions-03-v2-6-3) |
| `v2.6.4` | `a448ad5c1c` | 2026-12-18 | 275 个提交 | 工具输出首尾截断、音频模型与转录图像上下文、HTTP ETag / SSE 压缩 / keep-alive | [v2.6.3 → v2.6.4](open:versions-04-v2-6-4) |

提交数来自 `git rev-list --count <old>..<new>`，包含桌面端与发布提交，只用于说明版本规模。
:::

## 3. 按模块看影响

:::card 上下文与工具
- `ToolOutput` 由前缀截断改为首尾各半截断；`core/temp-dir` 从 `core/environment` 拆成独立指令。
- `/goal` 提醒改为持久注入，压缩后前缀保持稳定；shell 管道命令注入非交互环境默认值。
- `read` 媒体结果带上路径与 mime；持久终端省略 `command` 时解析配置的 shell；Code Mode 持久 REPL 提示。
:::

:::card 模型与 Provider
- 支持音频输入的聊天模型可承担转录并接受图像上下文。
- GitHub Copilot 支持图像模型。
- Claude 配额错误保留用量窗口。
:::

:::card 会话、配置与扩展
- `revert.stage` 传 `files: false` 时跳过 Git 快照捕获、恢复与差异，`snapshot` 记为空。
- MCP OAuth 发现接受 Entra `{tenantid}` 模板。
- 目录与技能监听在启动、重订阅时更稳健。
:::

:::card 服务端与配置范围
- 目录类 JSON GET 支持弱 ETag 与 304；`/api/event` 在客户端显式接受 gzip 时压缩；HTTP keep-alive 提高到 60 秒。
- 配置手册的配置项与默认值没有变化，只更新版本文案；`agent.request` 仍未消费。
:::

:::detail 按模块影响与正文位置
| 模块 | v2.6.0 → v2.6.4 的关键变化 | 正文位置 |
| --- | --- | --- |
| 上下文机制 | `ToolOutput` 由前缀截断改为**首尾各半**截断；`core/temp-dir` 从 `core/environment` 拆成独立指令（远程机器上移除）；`/goal` 提醒改为持久注入，压缩后前缀保持稳定 | [工具输出与媒体](open:07-limits-media-tools)、[指令系统](open:05-instructions)、[v2.6.1 → v2.6.3](open:versions-03-v2-6-3) |
| 工具与权限 | shell 管道命令注入非交互环境默认值；`read` 媒体结果带上路径与 mime；持久终端省略 `command` 时解析配置的 shell；Code Mode 持久 REPL 提示 | [Shell 与权限引擎](open:tools-02-shell-permissions)、[工具注册、执行与快照](open:tools-01-tool-registry) |
| 模型与 Provider | 支持音频输入的聊天模型可承担转录并接受图像上下文；GitHub Copilot 支持图像模型；Claude 配额错误保留用量窗口 | [Provider 与模型解析](open:model-01-providers-models-auth)、[@opencode/ai 请求通道与重试](open:model-02-ai-route-retry)、[v2.6.3 → v2.6.4](open:versions-04-v2-6-4) |
| 会话与存储 | `revert.stage` 传 `files: false` 时跳过 Git 快照捕获、恢复与差异，`snapshot` 记为空 | [后台任务、回退与数据保留](open:session-02-jobs-revert-retention) |
| 配置与扩展 | MCP OAuth 发现接受 Entra `{tenantid}` 模板；目录与技能监听启动、重订阅更稳健 | [插件扩展与 MCP](open:extend-02-plugins-mcp)、[配置系统](open:extend-01-config) |
| 服务与客户端 | 目录类 JSON GET 支持弱 ETag 与 304；`/api/event` 在客户端显式接受 gzip 时压缩；HTTP keep-alive 提高到 60 秒 | [HTTP API、事件流与 SDK](open:server-01-http-api-events-sdk)、[客户端、自动化与运行形态](open:server-02-clients-automation-runtime) |

配置手册的配置项与默认值没有变化，因此只需把文案里的版本号更新为 v2.6.4；Agent 模块的 `agent.request` 在 v2.6.4 请求路径仍未消费。
:::

## 4. 备注：v2.6.4 之后的 dev 提交

:::card dev 分支状态
- `dev` 在 `v2.6.4` 之后领先 57 个提交，未打 tag，除 1 条内核修复外都是桌面端改动。
- 该 MCP 修复：同源地址的 OAuth 请求携带服务器配置的 `headers`，跨源不携带；尚未进入任何 tag。
:::

:::detail v2.6.4 之后的 dev 提交
`dev` 在 `v2.6.4` 之后领先 57 个提交（未打 tag），除 1 条内核修复外都是桌面端改动：MCP OAuth 发往**同源**地址的请求现在会携带该服务器配置的 `headers`（跨源仍不携带），改动在 `packages/core/src/mcp/oauth.ts` 的 `loggedFetch`（`b82cfd4a48`）。它尚未进入任何 tag，等下一个 tag 发布后再归入对应版本。
:::

## 5. 源码索引

:::detail 源码位置
- 对照仓库：`sample/opencode` 的 git 历史（本地参考，不随本仓库分发）
- 节点查看：`git -C sample/opencode tag --sort=creatordate`、`git -C sample/opencode rev-list --count <oldTag>..<newTag>`
- 对比命令：`git -C sample/opencode diff --stat <oldTag> <newTag> -- packages/core/src packages/schema/src packages/ai/src packages/server/src packages/protocol/src packages/plugin/src`
:::
