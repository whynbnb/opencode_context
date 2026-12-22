---
layout: landing
tagline: OpenCode 2.x 是一个事件驱动、本地服务化的编码代理。先看模块地图，再按兴趣进入任意模块——上下文机制只是其中一个模块。
---
# OpenCode 2.x 架构全景

## 怎么读这份文档

:::card 先选模块
- 12 个技术模块各自成视图，全部在同一页面内切换，不打开新文档。
- 每个模块的章节默认展示卡片摘要，需要源码级细节时再点「详细」展开。
:::

:::card 版本与参考
- 版本差异以 git tag 为节点，从 v2.6.0 起看每个版本改了什么；[发展时间线](open:versions-05-milestones) 补充前身、v0 与 v1 的功能里程碑。
- 术语表、环境变量与路径、CLI、HTTP API / SDK 与错误分类集中在参考手册，按需跳转。
:::

:::card 演示与速查
- 想动手试，切到「上下文机制」的互动演示，可与章节左右并排阅读。
- 后台任务、子代理与 Shell 有独立的[运行时实验台](#/lab)：联动剧本、Job 生命周期、Shell 沙盘与子代理编排台。
- 只想知道怎么用，先看独立的速查卡视图；每个模块也能按章节与问题过滤。
- 读过的章节会自动标记并显示在模块卡片上，首页「继续上次阅读」可回到上次停下的章节或小节；每章还有可折叠的本节目录。
:::

:::card 原理为主
- 安全边界单独成模块：信任边界、鉴权、密钥脱敏、数据落盘与隐私范围。
- 提示词如何注入、AGENTS.md 如何热更新与缓存如何保持，见 [提示词注入与缓存保持](open:14-prompt-injection-cache)。
- 不同 LLM API（Chat Completions、Responses、Messages、Gemini、Converse 等）的差别、兼容开关与实现路线见 [API 协议兼容](open:api-01-api-compatibility)，章节顶部有一个带 3 个视角的可切换演示面板（协议形态 / 模型选路 / 兼容开关）。
- 这是一份原理导向的架构说明书，只配少量上手说明与配置配方，不写逐步操作教程。
:::

## 阅读路径

不知道从哪开始，可以按角色选一条线性路径；每一步都能点进对应章节或视图，章节底部还有「上一章 / 下一章」（快捷键 `[` / `]`）继续顺着读。

:::card 先上手再理解 · 约 20 分钟
- **适合谁**：第一次接触 OpenCode。
- **建议顺序**：[速查卡](#/cheatsheet) → [上下文总览](open:01-overview) → [互动演示](#/demo) → [请求解剖](open:02-request-assembly)。
:::

:::card 架构通读 · 约 100 分钟
- **适合谁**：想完整理解一次请求怎么走。
- **建议顺序**：先浏览 [一次请求的端到端追踪](open:reference-07-request-trace) → [请求解剖](open:02-request-assembly) → [消息投影](open:03-message-projection) → [执行生命周期](open:04-step-lifecycle) → [事件流与投影](open:session-01-event-store) → [工具注册](open:tools-01-tool-registry) → [@opencode/ai 请求通道](open:model-02-ai-route-retry)。
:::

:::card 配置与权限管理员 · 约 70 分钟
- **适合谁**：要落地项目 / 团队配置。
- **建议顺序**：[可配置项全景](open:config-01-overview) → [配置配方](open:config-02-examples) → [Shell 与权限引擎](open:tools-02-shell-permissions) → [Agent 模型](open:agent-01-agent-model) → [Provider 与模型解析](open:model-01-providers-models-auth) → [安全与信任边界](open:security-01-trust-boundaries)。
:::

:::card 扩展开发者 · 约 55 分钟
- **适合谁**：要写插件、工具或 Provider。
- **建议顺序**：[插件扩展与 MCP](open:extend-02-plugins-mcp) → [扩展开发入门](open:extend-03-extension-guide) → [工具注册](open:tools-01-tool-registry) → [Provider 与模型解析](open:model-01-providers-models-auth) → [HTTP API 与 SDK](open:reference-04-http-api)。
:::

:::card 升级与维护 · 约 50 分钟
- **适合谁**：跟进版本、了解历史与排障。
- **建议顺序**：[发展时间线](open:versions-05-milestones) → [版本节点总览](open:versions-01-overview) → [故障排查](open:reference-06-troubleshooting)。
:::

:::card 安全与隐私评审 · 约 45 分钟
- **适合谁**：评估暴露面与数据边界。
- **建议顺序**：[信任边界](open:security-01-trust-boundaries) → [数据落盘与隐私](open:security-02-data-privacy) → [Shell 与权限引擎](open:tools-02-shell-permissions) → [HTTP API 与事件流](open:server-01-http-api-events-sdk) → [环境变量与路径](open:reference-02-env-paths)。
:::

## 模块之间怎么联系

:::card 一次请求是主线
上下文机制负责装配请求，工具与权限决定能做什么，模型与 Provider 负责发出去。按时间顺序串起整条链路的导读见 [一次请求的端到端追踪](open:reference-07-request-trace)。
:::

:::card 会话与存储是地基
所有模块的状态最终都通过事件投影进 SQLite，或落在 Blob / KV 里。
:::

:::card 代理与扩展决定边界
Agent 选择模型、权限与指令；插件、MCP 与配置决定这些从哪里来；想直接改配置，从「配置手册」查可配置项与配方。
:::

:::card 服务与客户端是外壳
TUI、Desktop、CLI、ACP 与自动化都是本地服务的客户端，共享同一套 HTTP API 与事件流；[PTY 与持久终端](open:server-03-pty)、[TUI 架构](open:server-05-tui)与 [Desktop 架构](open:server-06-desktop)展开客户端与终端执行面。
:::
