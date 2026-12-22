# Changelog

本文件记录**文档本身**的变更；文档对照的 OpenCode 源码版本见每条记录的 `source`。

格式约定：`docVersion` 遵循语义化版本（major：结构重组 / 生成器不兼容；minor：新增章节或大段机制说明；patch：措辞修正、常量/行号更新）。

## [4.25.0] - 2026-12-22

- **source**: opencode `v2.6.7` (`adc7011828`)
- **added**（一次请求的端到端追踪）:
  - 新增 `reference/07-request-trace`（中英双语）：「一次请求的端到端追踪：从输入到落盘」，7 个阶段 + 总览 + 源码索引，17 张卡片 / 9 个折叠详细，`minutes: 10`。
    - 阶段一：输入入队与事件投影（`session.prompt` → `session.inbox.enqueued` → Inbox 行 → 门铃 → 投递为消息）。
    - 阶段二：唤醒、串行与 Turn 边界（`SessionExecution.wake`、`SessionRunner.drain`、`advanceToStep`）。
    - 阶段三：上下文装配与压缩（`select` / `load`、指令排序、历史边界、预算、自动/溢出/后台/原生压缩）。
    - 阶段四：模型选路、协议编码与发送（Provider/模型/API 选择、`@opencode/ai` 预处理、编码、发送、重试）。
    - 阶段五：流式事件回写（durable / ephemeral 分类、`/api/event` SSE、用量与成本）。
    - 阶段六：工具调用、权限与下一轮（调用管线、`Permission.assert`、结果截断写回、子代理与后台任务）。
    - 阶段七：落盘、收尾与下一次唤醒（投影表、Blob、快照与回退、doorbell 静音、回合结束）。
  - 每阶段都链接到展开讲解的对应章节，不引入新事实来源，只重组已有结论。
- **changed**（入口与元数据）:
  - `00-start` 中英双语在「模块之间怎么联系」与「架构通读」路径加入追踪章节链接（通读路径约 90 → 100 分钟）；README 模块表与目录树更新（参考手册 6 → 7 章）并新增特性条目。
  - `doc.config.json` 更新 `docVersion: 4.25.0`、`updated: 2026-12-22`，补充参考手册 tagline / description / tags；维护指南目录树同步。

## [4.24.0] - 2026-12-22

- **source**: opencode `v2.6.7` (`adc7011828`)
- **changed**（内容瘦身、模块边界与版本演进）:
  - **配置配方页瘦身**：`config/02-examples` 的折叠详细块不再重复卡片里已有的要点，只保留示例与补充说明；合并/精简重复的 JSON 示例（去掉与说明无关的装饰字段），正文由 739 行减到约 671 行，`minutes` 14 → 11。
  - **模块边界审计**：
    - `config/01-overview` §1 只保留「写法 / 位置 / 能配什么」入口表，合并与热重载规则改为指向 `extend/01-config`，不再重复层叠顺序与观察器细节。
    - `reference/04-http-api` 的规模、鉴权、SDK、生成链路的折叠块去掉与卡片重复的条目，只保留标签清单、CLI/SDK 示例与指向 `server/01` 的实现链接；`reference/03-cli` 同样精简重复的别名/服务发现说明。
    - `tools/02-shell-permissions` 补充指向 `security/01-trust-boundaries` 的安全边界链接；`security/01` §7 补充指向 `extend/02-plugins-mcp` 的加载/生命周期链接。
  - **版本差异新增主题演进**：`versions/01-overview` 新增 §4「主题演进：几条能力线的变化」——用 4 张卡片（压缩与上下文、会话与存储、模型/Provider/工具、扩展/配置/服务端）和一张折叠对照表串起 v2.6.3 → v2.6.7 的跨 tag 变化；原 §4/§5 顺延为 §5/§6，`minutes` 7 → 8。
  - **双语与元数据**：中英文结构与链接同步；`doc.config.json` 更新 `docVersion: 4.24.0`、`updated: 2026-12-22`。

## [4.23.0] - 2026-12-22

- **source**: opencode `v2.6.7` (`adc7011828`)
- **changed**（精简 API 兼容页，改为渐进式披露）:
  - **演示面板合并（一个组件、三个视角）**：把原先纵向堆叠的三个组件合并为单个 `apitour` 组件——`协议形态` / `模型选路` / `兼容开关` 通过顶部标签切换，一次只显示一个；保留 `#widget-apiprotocol` / `#widget-apiroute` / `#widget-apicompat` 三个深链锚点（`revealId()` 通过 `revealBeforeHook` 先切标签再滚动），语言切换保留当前标签与开关状态。
    - 协议形态：把流式事件与关键差异收进折叠的 `<details>`，默认只展示「公共 LLMRequest → 编码后的请求」。
    - 模型选路：四层流程改为单行紧凑步骤条，保留 8 个示例预设与结果卡片。
    - 兼容开关：移除重复的「当前生效字段」和重复的重置按钮，减少视觉噪音；保留 5 个开关与实时请求预览。
  - **正文精简为卡片摘要 + 折叠详细**：
    - 章节由 12 节调整为 11 节、29 张卡片减到 20 张；横向对照表与选型直觉、协议细化说明、兼容字段表、接入细节、排障表与延伸阅读移入折叠的详细块，卡片只保留 3–4 条要点。
    - 合并重复卡片：Chat / Messages / Gemini 的宿主与细节、Responses 的基线 + 扩展、Mistral / Cohere / 聚合网关、排障与落地建议；front matter 的 `summary` 缩短、`questions` 由 5 条精简为 3 条、`minutes` 由 18 调整为 15。
  - **文档同步**：`doc.config.json` 更新 `docVersion: 4.23.0`、`updated: 2026-12-22` 与 API 模块描述；README、`00-start`、维护指南（组件表 14 → 12，补充 `apitour` 与深链行为）同步更新。

## [4.22.0] - 2026-12-22

- **source**: opencode `v2.6.7` (`adc7011828`)
- **changed**（为 API 协议兼容页新增 3 个可视化交互演示，降低阅读门槛）:
  - **新增组件（位于 `content/api/01-api-compatibility.md` 章节顶部导语，中英镜像）**：
    - `apiprotocol`：同一段对话（system / user / assistant 工具调用 / tool 结果）在 Chat Completions、Responses、Anthropic Messages、Gemini、Bedrock Converse 五种协议中的字段映射、流式事件序列与关键差异，可切换协议标签对照。
    - `apiroute`：四层流程条（Model.Ref → 选 API → Protocol → Api 部署）与 8 个示例（openai/gpt-5、openai/gpt-audio、anthropic/claude-fable-5、google/gemini-2.5-pro、google/gemini-3.7-flash、opencode/claude-fable-5、openai-compatible 默认与 /responses 子路径），展示 catalog 分组、recommended_api、首个语言 API、包入口强制等选路规则及最终请求端点/鉴权。
    - `apicompat`：OpenAI-compatible 宿主兼容开关面板，可切换 `maxTokensField`、`reasoningField`、`streamUsage`、`requireAssistantAfterTool`、`cacheFormat`，右侧实时预览请求体并高亮生效字段。
  - **生成器与站点**：
    - `build.mjs`：`WIDGETS` 新增 `apiprotocol` / `apiroute` / `apicompat`；允许模块章节使用 `:::widget <name>`（仍禁止嵌套在 `:::card` / `:::detail`）；章节导语中的组件渲染为 `.chapter-lead` 内的可视化演示。
    - `site/app.js`：新增 `initApiProtocol()` / `initApiRoute()` / `initApiCompat()` 与中英文 `I18N.zh` / `I18N.en` 文案，加入 `initWidgets()`（语言切换后自动重建）；`site/style.css`：新增 `apiw-*` 样式（协议切换、分栏流程、开关分组、代码预览高亮、暗色主题与移动端适配）。
    - `content/api/01-api-compatibility.md` 与英文镜像导语补充「先玩演示」提示并嵌入三个 `:::widget` 指令。
  - **文档同步**：`doc.config.json` 更新 `docVersion: 4.22.0`、`updated: 2026-12-22` 与 API 模块描述（说明章节顶部 3 个可视化演示）；README、`00-start`、维护指南（组件表从 11 增至 14，补充模块章节内嵌组件约定与校验说明）同步更新。

## [4.21.0] - 2026-12-22

- **source**: opencode `v2.6.7` (`adc7011828`)
- **changed**（新增「API 协议兼容」独立标签/模块，详细说明不同 LLM API 的兼容方案、差别与实现路线）:
  - **新增模块与章节（卡片优先 + 可折叠详细，中英镜像）**：
    - `content/api/01-api-compatibility.md` / `content/en/api/01-api-compatibility.md`（slug `api-01-api-compatibility`）：12 节、29 张卡片、13 个折叠详细块，说明 Provider / Api / Protocol / Endpoint / Transport 分层与模型 API 选择；OpenAI Chat Completions（completions）与兼容宿主（`maxTokensField`、`reasoningField`、`streamUsage`、`requireAssistantAfterTool`、`prompt_cache_key`、OpenAI/DeepSeek/Groq/Moonshot/Z.AI/Alibaba/OpenRouter 方言）；Open Responses 基线与 OpenAI Responses 扩展（typed `input` items、developer system、语义化流事件、WebSocket channel、`/responses/compact`、hosted/async/namespace tools、stateless 默认）；Anthropic Messages（顶层 system、内容块、具名 SSE 事件、4 断点显式缓存、thinking 签名、beta 头、原生 `context_management`、兼容宿主与变体）；Gemini generateContent 与 Google Interactions（模型嵌入路径、`contents`/`parts`、`thoughtSignature`、`continuationToken` 续传、Interactions 状态与重连）；Bedrock Converse / Mantle 与 Azure 多协议宿主；Mistral、Cohere、OpenRouter、OpenCode 网关、Cloudflare 与 Vertex；`compatibility` / `capabilities` 字段、`openai-compatible` / `anthropic-compatible` 包与旧 AI SDK 桥；编译管线、三条接入路线、协议骨架、横向对照表、排障表与可复制 JSONC 示例。
  - **现有章节与文档同步**：
    - `doc.config.json`：新增 `api` 模块（置于 `model` 之后），后续模块编号与 `eyebrow` 顺延为 07–12；在 `model` / `extend` / `config` 补充指向 `api` 的 relations 与英文说明；更新站点描述；`docVersion: 4.21.0`、`updated: 2026-12-22`。
    - `build.mjs` / `site/app.js`：顶栏新增独立「API 兼容 / API Compatibility」标签（`data-nav="api"`、`data-i18n="nav.api"`），在 `#/m/api` 时高亮该标签，其余模块保持高亮「模块」；新增对应 `I18N` 导航文案。
    - `content/00-start.md` / `content/en/00-start.md`、`README.md` / `README.zh-CN.md`、`content/meta/01-maintenance.md` / `content/en/meta/01-maintenance.md`：同步 12 个技术模块/模块地图/目录树/API 协议兼容模块入口与维护核对清单。
  - 公开文档更新为 12 个模块、54 章、约 453 分钟；`docs/index.html` 重新生成。

## [4.20.0] - 2026-12-22

- **source**: opencode `v2.6.7` (`adc7011828`)
- **changed**（新增会话全文搜索章节与全局记忆说明，并加入阅读进度、续读与章节目录）:
  - **新增章节（卡片优先 + 可折叠详细，中英镜像）**：
    - `content/session/04-session-search.md` / `content/en/session/04-session-search.md`：完整说明 `sqlite_fts` flag 与 `opencode.session.search` / `read` 工具生命周期；FTS5 四列索引（`title` / `summary` / `user_text` / `assistant_text`）、`session_search_source` 抽取视图、`session_search_document` 映射与 compact（contentless） / text（外部内容）两种布局及 SQLite 能力探测；`MessageTypes` 索引范围、64 KiB 截断、助手 text part 合并、额外 ASCII 折叠与消息/part/标题触发器；后台构建的 titles→messages 游标、50 行 / 1 MiB 分块、5ms 让出写锁、BUSY/LOCKED 重试与单行降级/失败处理；列表与全文查询的 scope/directory/subagents 过滤、FTS 语法回退、BM25 权重、每会话 3 条匹配与摘要定位；`read` 的 around/before/after 游标翻页、可见类型、`full` 展开、直接读行跨压缩边界与解码容错；隐私、级联删除与排障。
  - **现有章节补充**：
    - `content/extend/02-plugins-mcp.md` 与英文镜像：在内置插件后补充「全局记忆：home_memory」卡片与详细说明（`<data>/files` 工作区、`memory/projects/<name>/`、`docs/`、`scripts/`、`<config>/skills`、Reference `files` 源与 `core/reference-guidance`、每日维护会话与水位/`pending` 状态、转录截断常量与锁）。
    - `content/session/01-event-store.md`、`session/02-jobs-revert-retention.md`、`tools/01-tool-registry.md`、`security/02-data-privacy.md`、`reference/01-glossary.md`（中英镜像）：补上搜索派生表/索引保留说明、`opencode.session.search` / `read` 与 `interrupt` 的工具表修正、隐私条目与术语表条目。
    - `README.md` / `README.zh-CN.md`、`content/00-start.md`、`content/meta/01-maintenance.md`（中英镜像）同步 4 章会话模块、目录树、维护清单与阅读进度/章节目录说明。
  - **站点功能**：
    - 阅读进度与续读：`localStorage["opencode-context-doc-progress"]` 保存已读章节与最近访问位置；章节头部新增「标记已读 / 已读 ✓」开关，滚动越过章节后自动标记；模块卡片与模块头部显示已读章节数、进度条与剩余分钟；目录项与章节卡片显示勾选；首页新增「继续上次阅读」按钮与全站进度徽标（中英文共享、随语言切换重新应用）。
    - 本节目录：每章自动生成可折叠的 `chapter-outline`，列出全部 H2 小节并直达深链锚点；打印时隐藏。
    - `doc.config.json` 更新 `docVersion: 4.20.0`、`updated: 2026-12-22` 与会话模块描述/标签（新增「会话搜索」/「Session search」）。
  - 公开文档更新为 11 个模块、53 章、约 435 分钟；`docs/index.html` 重新生成约 5689 KiB。

## [4.19.0] - 2026-12-21

- **source**: opencode `v2.6.7` (`adc7011828`)
- **changed**（新增「提示词注入与缓存保持」细化章节，并补齐指令系统与缓存章节的细节）:
  - **新增章节（卡片优先 + 可折叠详细，中英镜像）**：
    - `content/context/14-prompt-injection-cache.md` / `content/en/context/14-prompt-injection-cache.md`：串起提示词注入全链路——`prepareContext` 重读与提交、`system` 数组写入者（baseTranscript / Optimize / Identity / OpenCodeTools / prepare / `applyCachePolicy`）与注入通道对比；AGENTS.md / CLAUDE.md 的全局、项目祖先与配置 `instructions` 发现顺序、512 KiB 上限、`core/cwd-instructions` 覆盖条件与 read 工具 synthetic 补充发现；`ConfigInstructionPlugin` 文件监听、100ms 防抖、`discovery.reload()`、`config.updated` 重抓 URL、`renderUpdate` 的 unified diff/全文选择、事件投影与 `epoch_start` 历史过滤、fork/revert 与无操作静默；`core/date` 的 `toDateString()` 本地时区格式与跨日增量、`<env>`/`core/temp-dir` 各场景文案、MCP/技能/引用/机器/`api/<key>` 等 14 个源的渲染与更新语义；会话侧冻结基线、AI 层 `applyCachePolicy` 的 auto 断点/4 断点预算/显式能力与网关判定、Anthropic/Bedrock/OpenAI 降级与 TTL、`prompt_cache_key`/亲和/保活与 `prompt-cache.tear.ts` 的五条缓存契约及允许重建场景；常见误解与排障。
  - **现有章节补充**：
    - `content/context/05-instructions.md`、`content/context/11-caching-providers.md`（中英镜像）：补上日期 `date.toDateString()` 格式、`core/cwd-instructions` 覆盖条件、`system[2]` 基线位置说明、Provider 缓存断点摘要与指向新章节的深挖卡片；源码列表/索引补充 `config/plugin/instruction.ts`、`cache-policy.ts`、`protocols/utils/cache.ts`、`plugin/warming.ts` 等。
    - `content/00-start.md`、`README.md` / `README.zh-CN.md`、`content/meta` 中英维护指南同步 14 章与目录范围；`doc.config.json` 更新 `docVersion: 4.19.0`、`updated: 2026-12-21`、上下文模块文案与标签。
  - 公开文档更新为 11 个模块、52 章、约 426 分钟；`docs/index.html` 重新生成约 5419 KiB。

## [4.18.0] - 2026-12-21

- **source**: opencode `v2.6.7` (`adc7011828`)
- **changed**（细化后台任务 / 子代理 / Shell 内容，并新增单页内的「运行时实验台」可视化视图 `#/lab`）:
  - **新增运行时实验台视图**：新增 `content/00-lab.md` / `content/en/00-lab.md`（`layout: lab`）与 `#/lab` 路由、顶栏入口与首页入口；`build.mjs` 支持 `layout: lab`、`LAB_WIDGETS`、`routeLab()` 与 `data-kind="lab"` 反链；`site/app.js` 新增 4 个互动组件并在中英文切换、位置记忆与深链中接入 `lab` 视图：
    - `runtimeflow`（全景联动剧本）：6 步联动父会话 → 子代理 → 子会话后台 Shell → `state="running"` 报告与等待列表 → Shell 完成唤醒子会话 → `state="completed"` 最终报告；三栏实时状态（父/子/job 表）+ 步骤轨 + 逐步解说。
    - `jobflow`（Job 生命周期显微镜）：教学模拟后台 Shell 从 `jobs.start()` 落表到运行、结算、合成通知与 doorbell 唤醒；支持 `wait()` 分支（内联返回并跳过通知）与「模拟服务重启」恢复说明（reattach / rehydrate、原 notificationID 保留）；展示 `job` 表字段、recovery JSON 与行删除时机。
    - `shelllab`（Shell 执行沙盘）：6 条预设命令（只读检查、多子命令逐个审批、长命令转后台、项目外目录、无法解析命令、大量输出），逐步呈现 `ShellPermissions` 请求、`once / always / reject` 决策与保存规则、非交互环境、超时转后台 / `background: true`、首尾截断与 `sh_*.out` 7 天保留；`opaque` 请求不提供 always 并提示 `UnverifiableError` 分支。
    - `subagentlab`（子代理编排台）：派生、子会话后台 Shell、`subagent_join` 开关、running/held/completed 状态、带等待列表的合成消息、父会话压缩 `<subagents>` 块、同 `sessionID` 续聊与完整事件日志。
    - `continue-links.json` 新增 `runtimeflow.scenario`、`jobflow.lifecycle`、`shelllab.flow`、`subagentlab.reports`，对应小节末尾自动出现「运行时演示里」反链；`site/style.css` 新增实验台组件样式（浅/深色主题、移动端单列/两列适配）。
  - **新增细化章节（卡片优先 + 可折叠详细，中英镜像）**：
    - `content/session/03-background-jobs.md` / `content/en/session/03-background-jobs.md`：Job 内存注册表与 `job` 表（`notification_id` 主键、`Info` vs `Active`、`COMPLETED_LIMIT=25`、`RecoverySchema` 六类）、`start` 先持久化后 fork、`block` / `background` / `backgroundAll` / `wait` / `collect` / `deliver`、Shell 通知 / 子代理 outbox / `completeBackground` 与 doorbell、重启恢复（`pendingBackground` / `runningBackground` / `unacknowledgedBackground`、Shell handoff + `reattach`、子代理 `rehydrate` held）、caller / quiet / teardown 三种取消、Shell / 子代理 / PTY 边界。
    - `content/agent/03-subagents.md` / `content/en/agent/03-subagents.md`：`subagent` 工具契约与派发序列（深度、primary 拒绝、权限、新建/续聊、模型优先级与 persistent 降级）、继承/不继承矩阵（独立上下文、缓存亲和、跳过空闲压缩）、`SubagentJob` 与 `SubagentReport` 周期（held/recheck、blocking 顺序、持久 Shell 跳过）、合成回报 `state="running"` / 等待列表 / 投递与 `completeBackground`、压缩后的 `<subagents>` 列表、同 `sessionID` 续聊与取消子树。
    - `content/tools/03-shell-execution.md` / `content/en/tools/03-shell-execution.md`：Shell 工具非交互 pipe 执行面、工作目录/兼容 Shell/环境注入、`NON_INTERACTIVE_ENV`、`ShellPermissions.requests` 的解析与 `UnverifiableError` / opaque 分支、默认 2 分钟前台超时转后台与 `background: true` 显式超时停止、持久 Shell / Code Mode / 自动化差异、输出捕获文件与 7 天保留 / `EXITED_LIMIT=25`、`Shell.result` 首尾截断与 `env_secrets` 脱敏、常量表与跨模块边界。
  - **现有内容与配置同步**：`session/02`、`agent/02`、`tools/02`、`context/04` 增加通向新章节的跨模块链接；`doc.config.json` 更新 `docVersion: 4.18.0`、`updated: 2026-12-21`、站点描述与 session/agent/tools 模块文案、标签及关系说明（修正 `wake_on_restart` 旧表述）；`00-start` 中英、`README.md` / `README.zh-CN.md`、`content/meta` 中英维护指南同步 `#/lab` 路由、根文件、11 个组件与 51 章结构。
  - 公开文档更新为 11 个模块、51 章、约 414 分钟；`docs/index.html` 重新生成约 5238 KiB。

## [4.17.0] - 2026-12-21

- **source**: opencode `v2.6.7` (`adc7011828`)
- **changed**（基线同步 v2.6.4 → v2.6.7 并新增 ACP / PTY / TUI / Desktop 架构章节）:
  - **版本同步**：新增 `content/versions/06-v2-6-5.md`、`07-v2-6-6.md`、`08-v2-6-7.md`（中英镜像），分别覆盖 v2.6.5（441 提交：空 stop 响应续跑、首字 delta 立即发布、持久 doorbell、无状态 Code Mode `llm()`、question 引导回退、Claude 工具别名、Google AI 默认 Gemini Helium、MCP OAuth 同源 headers、权限列表不启动空闲 Location、配置编辑空操作、5 组 Tear 模型）、v2.6.6（61 提交：GUI 插件支持 Web/远程服务器，`Plugin.GuiFile`、16 层/512 文件/2 MiB/16 MiB 限制与 `revision` 条件返回）与 v2.6.7（125 提交：本地 GUI 插件目录监听任意文件修改并刷新 revision）。重写 `versions/01-overview`（节点链到 v2.6.7、影响索引、v2.6.7 后 `origin/dev` 247 提交与 13 条架构备注）；同步 `versions/05-milestones` 的基线与链接；修正 `versions/04` 的版本规模措辞。
  - **新增章节（每章卡片优先 + 可折叠详细，中英镜像）**：
    - `content/server/03-pty.md`：PTY 三层执行面、普通 PTY 内存会话/2 MiB 缓冲/WebSocket 与 60 秒一次性票据、持久 PTY 守护进程 `opencode-pty`/controller-observer/协议 v9/120 秒 handoff、Shell 工具非 PTY 的 pipe/子进程与持久 Shell 作业、安全与保留。
    - `content/server/04-acp.md`：`opencode acp` 入口与私有 standalone 服务、stdio NDJSON（32 MiB 上限）、协议方法与能力协商、会话 new/load/resume/fork/list/close/delete 与回放、模型/effort/mode 配置项、slash 命令、prompt 事件折叠、工具/diff/权限/elicitation、additionalDirectories 与 MCP、并发取消/5 秒 drain、Rust `cli-rs/crates/acp` 与 P-WIRE 偏差。
    - `content/server/05-tui.md`：Solid + OpenTUI 客户端入口与三种连接形态（含 `--standalone` 私有子进程）、30+ Provider 树、home/session/plugin 路由与会话标签、键位与 slash、`createClientConnection`/`createData` 事件同步与乐观更新、时间线与交互流、TUI 插件与 Slot/Client MCP、持久终端/编辑器/剪贴板/媒体/主题、测试与性能。
    - `content/server/06-desktop.md`：OpenCode Rune 的 Rust/Rune 架构（四层渐进披露/三车道/76 workspace members/18 内置插件）、native 与 wasm32 宿主差异、`opencode-kernel`/`opencode-runtime`/Tick 四阶段、`opencode-kit`/多服务器/本地 sidecar、会话与 `opencode-storage`/`session-view`、UI/主题/i18n、Psychoscript 插件契约与宿主分层、终端/浏览器/MCP Apps/Office 引擎、更新/诊断/性能工程。
  - **现有章节同步**：全站技术章节 `source:` 与源码位置升级为 `OpenCode v2.6.7 (adc7011828)`；`context/06` 与 `context/02` 移除 question 动态引导并更新 Trinity 模板/字节数、行号与 `provider()` 头部说明；`context/04` 加入空响应续跑与 `EmptyResponse`；`session/01`/`02` 写入持久 doorbell、`wake_on_restart` 弃用、revert 清铃与 `completeBackground` 变化；`server/01` 更新 OpenAPI 计数（仍 175/217/33）与 `plugin.gui`/权限列表说明；`server/02` 修正 `--standalone` 子进程、TUI 路由/Desktop 链接与 PTY 口径；`tools/01`/`02` 补 Code Mode `llm()` 与 Shell 工具/PTY 分界；`extend/01`/`02`/`03` 补 GUI 插件文件包/目录监听、MCP OAuth 同源 headers 与 `provider()`；`model/01`/`02` 补 Gemini Helium/内置目录、Claude 工具别名与 `retryOneShot`；`security/01`/`02` 补 PTY 票据/终端 API 边界、OAuth/GUI 插件边界与 Shell 输出文件区分；`reference/01`–`06`、`config/02`、`agent/01` 同步基线版本与 PTY/ACP 链接；`README` 中英、`00-start`、维护指南（检查清单/目录说明）与 `doc.config.json` 模块文案同步。
  - `docVersion` 升至 `4.17.0`（`updated: 2026-12-21`，`source: 2.6.7 / adc7011828 / v2.6.7`；公开文档 11 个模块、48 章、约 390 分钟；`docs/index.html` 重新生成约 4972 KiB）。

## [4.16.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **changed**（全站内容改为卡片优先 + 详细折叠）:
  - 构建器新增 `:::card [标题]` 与 `:::detail [标题]` 指令：相邻 `:::card` 自动合并为 `.card-grid`（`.info-card`），默认展示精简的分段摘要；`:::detail` 生成 `<details class="section-detail">`，默认折叠，`<summary>` 显示本地化的「详细 / Details」按钮与标题；章节头新增「展开全部详细 / 收起全部详细」批量切换按钮（`data-details-toggle`），折叠块与按钮状态在切换时同步。
  - 约束与校验：`:::card` 仅允许段落与列表（禁止标题、围栏代码、表格、引用块、分隔线）；`:::detail` 允许表格、代码块、引用块、`###` 以下标题与列表（禁止 `##` 与 `:::timeline`）；两个指令仅用于模块章节与首页 landing 且不可嵌套；中英文同章的 `card` / `detail` 指令序列必须完全一致，否则构建失败；所有既有 H2/H3 标题保持不变，`open:` 链接、continue-links 与锚点继续有效。
  - 全站 41 章（中英共 82 篇）按该原则改造：每节默认 1–6 张摘要卡片，源码级讲解、完整表格、伪代码、文件路径、常量表与源码索引全部保留在默认折叠的 `:::detail` 中；首页落地页（`00-start.md`）的阅读指南、6 条阅读路径与模块关系也改为卡片布局；`versions/05-milestones` 的时间线保持可见，其余长文与表格折叠。
  - 样式与交互：`site/style.css` 新增暖纸墨色 `.card-grid` / `.info-card` / `.section-detail` / `.detail-btn` / `.detail-toggle-all` 样式，适配暗色主题、移动端单列与打印（打印前自动展开全部折叠块并隐藏按钮）；`site/app.js` 新增批量展开/收起与状态同步；深链进入折叠块内部时会自动打开祖先 `<details>`，全站搜索仍索引折叠内容；更新模块视图提示文案（卡片摘要、点「详细」展开）。
  - 文档与维护说明同步：README 中英、首页、演示页说明、维护指南（§4.3 / §4.7 / §9 与校验清单）更新卡片优先约定与 `:::card` / `:::detail` 语法；`docVersion` 升至 4.16.0（`docs/index.html` 重新生成）。

## [4.15.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **added**（OpenCode 功能里程碑时间线：前身、v0、v1 与 v2）:
  - 版本差异模块新增第 5 章 `content/versions/05-milestones.md`（中英镜像 `content/en/versions/05-milestones.md`），按时间线梳理 OpenCode 的功能里程碑：前身（TermAI / 初代 Go + Bubble Tea 原型）、与 Charm Crush 的分流、TypeScript/Bun 重写（`f3da73553c`）、v0 阶段、v1（OpenTUI 重写、SQLite 迁移、WebUI 内嵌、Effect 化与 v2 预研）与 v2（单后台服务、重写 API、Code Mode、插件化、Rune 原生桌面等）。
  - 构建器新增 `:::timeline` 指令（仅模块章节，支持 `- 日期 | 阶段 | 标题 | 说明` 条目），生成 `.milestone-timeline` 语义化时间线；`site/style.css` 新增暖纸墨色时间线样式、移动端单列与打印防截断规则。
  - `versions/01-overview` 顶部加入指向时间线的入口；首页阅读路径「升级与维护」与首页说明加入时间线链接；`doc.config.json` 的 versions 模块描述与 `00-start` 同步更新。
  - 术语与范围说明更新：README 中英、`00-start` 与维护指南注明时间线是 v2.0 之前历史背景的附录，架构事实仍以 2.0+ / v2.6.4 为准；维护指南补充 `:::timeline` 语法说明。
  - `docVersion` 升至 4.15.0（`docs/index.html` 重新生成）。

## [4.14.1] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **changed**（维护指南不进入公开文档）:
  - `meta` 模块（`content/meta/01-maintenance.md` 及英文镜像）继续保留在仓库中并参与构建校验，但不再渲染进 `docs/index.html`：移除顶栏「维护指南」导航、首页 hero 入口、首页「关于这份文档」卡片、首页页脚与模块页脚中的维护指南链接，以及对应视图、路由、模板、`#doc-data` 模块/章节数据、问题索引与章节顺序；模块与章节计数恢复为 11 个技术模块、40 章。
  - 首页阅读路径「升级与维护」去掉维护指南链接；README 中英模块表移除 `#/m/meta` 行并注明维护指南仅在仓库内；维护指南目录注释同步。
  - `docVersion` 升至 4.14.1（`docs/index.html` 重新生成）。

## [4.14.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **added**（来源可追溯性、构建校验、许可与可访问性补齐）:
  - **统一源码追溯**：全部 80 个技术模块章节（中英文）front matter 新增 `source: OpenCode v2.6.4 (a448ad5c1c)`，构建器校验其必须存在且包含 `doc.config.json` 的 `source.version` 与 `source.commit` 前 10 位，并在章节头渲染 `.chapter-source` 徽标；为 16 个缺少源码索引的章节（session / agent / tools / model / extend 01–02 / server / versions，中英共 32 篇）补齐「源码索引 / Source Index」H2 小节（版本章节列提交区间、对比命令与核心文件），`context/13` 的「源码地图」更名为「源码索引（按目录）」，`reference/01` 增补术语出处索引；构建器强制每个技术模块章节包含源码索引小节（`meta` 豁免）。
  - **JSONC 语法校验**：`build.mjs` 新增 `stripJsoncComments()` 与 `validateJsoncBlocks()`，对所有 `json` / `jsonc` 围栏代码块按 JSONC 规则（去注释与尾逗号）做 `JSON.parse` 语法校验，错误带 `文件:行号` 报出。
  - **复制小节深链**：每个小节标题右侧新增 `.anchor-copy` 按钮（悬停/聚焦显示，触摸设备常显，打印隐藏），复制由相邻 `a.anchor` 规范路由拼出的绝对 URL，带 ✓/✕ 与 title 反馈。
  - **快捷键面板**：顶栏新增 `?` 按钮与 `#shortcut-help` 面板（`role="dialog"`，`Esc` 或点击遮罩关闭），`?` 开关面板、`t` 切换主题；面板列出 `/`、`Ctrl/⌘ K`、`[` / `]`、`t`、`?`、`Esc` 并随语言切换；输入框聚焦、全站搜索打开时跳过全局快捷键。
  - **许可与范围说明**：新增根目录 `LICENSE`（MIT）；README 中英新增「范围、限制与归属 / Scope, limitations and attribution」章节，说明 2.0+ 架构范围、非安装/操作手册定位、校验边界、非官方归属与 MIT 许可；README 目录树补上 `LICENSE`；新增章节说明补上 `source` 字段与源码索引要求；中英文维护指南 §2/§3/§4.2 同步补充验证项、front matter 示例与快捷键/复制链接实现说明；文档正文 `context/13` 与 `reference/01` 增加源码索引。
  - `docVersion` 升至 4.14.0（`docs/index.html` 重新生成，约 3,356 KiB）。

## [4.13.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **added**（阅读路径、连续翻章与全站问题索引）:
  - `content/00-start.md` 与英文镜像新增「阅读路径 / Reading Paths」H2：6 条角色化路径（先上手再理解、架构通读、配置与权限管理员、扩展开发者、升级与维护、安全与隐私评审），每条给出「适合谁 / 建议顺序（`open:` 直达章节或 `#/cheatsheet`、`#/demo`）/ 约需时间」。
  - 构建期 `build.mjs` 为每个 `.chapter-doc` 追加 `.chapter-nav`：按全站章节顺序给出「上一章 / 下一章」链接（模块徽标、模块名、章节序号与标题，`data-chapter-nav="prev|next"`，title 提示 `[` / `]` 快捷键）；支持当前模块视图用 `[` / `]` 翻章（`site/app.js` 键盘监听，输入框聚焦、筛选后隐藏章节与搜索浮层打开时跳过）。
  - 首页新增 `#questions` 全站问题索引（`<details>` 折叠）：由构建期按模块分组渲染所有章节 `questions`，条数、模块分组标题与链接直达各章节，`site/app.js` 全站搜索同时命中问题文本。
  - `build.mjs` 新增中英文文案（`prevChapter`、`nextChapter`、`questions*` 等），`site/style.css` 新增 `.chapter-nav*`、`.hq-*` 样式（两列→单列响应式、打印隐藏）；README 中英「阅读方式」新增第 13 条；中英文维护指南 §2 补充实现说明；`docVersion` 升至 4.13.0（`docs/index.html` 重新生成，约 3,225 KiB）。

## [4.12.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **added**（扩展开发入门，`extend` 模块第 3 章，中英镜像）:
  - `content/extend/03-extension-guide.md` 与英文镜像：最小可运行 Promise 插件（`.opencode/plugin/echo-tool.ts`，注册 `echo` 工具 + `session.context` 钩子 + 清理函数）、Effect 插件等价写法（`ctx.model.transform` 裁剪高成本模型 + `session.retry` 重试决策）、插件加载/配置/CLI 管理/热重载说明。
  - 变换域与钩子回调速查表：transform 域（agent/tool/model/provider/command/skill/mcp/integration/reference/websearch/vcs/worktree）的 editor 常用方法；运行期钩子（`session.*`、`tool.execute.*`、`permission.evaluate`、`shell.create.before`、`aisdk.*`、`push.send`）的字段与可修改项；`ctx.storage` / `ctx.event` / `ctx.permission` / `ctx.session` 能力。
  - 自定义工具完整示例（`word_count`，含 Schema、progress、metadata、options.permission / codemode）与 ToolContext / Result / 失败约定；自定义 Provider 两档示例（配置 OpenAI 兼容网关，及封装内置 `deepseek` 接入包的 `model(modelID, settings)` 模块）；CLI / curl / `@opencode/client`（含 SSE 订阅）/ 内嵌 `@opencode/sdk`（传入插件与持久数据库）调用示例。
  - 调试与内嵌测试、常见陷阱（effect peerDependency 与私有子路径、插件 id 冲突、同步 transform 回调、工具可能被裁剪、工具输出截断与敏感信息、`--auto` 风险、插件无沙箱）。
  - README 中英模块地图第 06 行改为 3 章并描述新章，目录树注明 extend 为 3 章；`doc.config.json` 更新 `extend` 描述；`docVersion` 升至 4.12.0（`docs/index.html` 重新生成）。

## [4.11.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **added**（安全与隐私模块 `security`，Module 11，2 章中英镜像）:
  - `01-trust-boundaries` 信任边界与访问控制：资产/信任边界总览表；本地服务默认回环监听与通道端口、始终存在的服务密码、Basic 认证（SHA-256 + timingSafeEqual）、`service.json` 0600、配对会话 HMAC Cookie（400 天，轮换密码即吊销）、一次性配对码（5 分钟）、媒体/文件票据（1 小时）、WebSocket 专用票据；远程访问（`service set hostname 0.0.0.0` 提示、`pair --remote` 显式同意与随机不可猜隧道路由、`experimental.server.pair` 策略与服务端 403）；远程机器（`ocjoin_` 加入串、Ed25519 home key 与加密握手、不复用服务密码）；CORS 默认允许源与 WebSocket Origin 校验；工具权限关键边界（默认 ask、最后匹配、保存授权只放宽、托管策略优先、无法解析命令、外部目录、无人值守、`--auto` 风险）；密钥/凭据/脱敏（credential 表 0600、env_secrets 只写存储与多变体脱敏、`debug config` 打码、导出明文提醒、OTLP 显式 opt-in）；插件/MCP/提示词信任边界；加固清单。
  - `02-data-privacy` 数据落盘与隐私：逐项数据位置表（SQLite 表、配置、tool-output/shell 7 天、Blob、快照、repos、日志 50→25 MiB、service.json、machine/home-key、npm 缓存）；保留/清理/删除表（会话不自动过期、`uninstall` 保留 data/config/state、轮换密码）；外发数据（Provider 收到完整装配上下文、MCP、WebSearch、models.dev 目录、OTLP 默认关闭、`share` 已不消费、远程配对边界）；导出与脱敏（`session export --sanitize`、`auth export` 明文、`debug config`、`env_secrets` 脱敏、日志与 heap-dump 敏感）；备份/迁移/清理建议。
  - `doc.config.json` 新增 `security` 模块与 `en.modules.security` 及 6 条 relations、顶层中英文描述；`00-start` 改为 11 个技术模块并新增安全与隐私入口；README 中英模块地图新增第 11 行、目录树新增 `security/`、英文镜像模块数改为 12；中英文维护指南 §1 目录树与 §8 核对清单新增安全与隐私行；`docVersion` 升至 4.11.0（`docs/index.html` 重新生成，约 2.9 MB）。

## [4.10.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **added**（排障梳理与故障排查章节，参考手册第 6 章）:
  - 新增 `content/reference/06-troubleshooting.md` 与英文镜像：按「日志与诊断入口 → 启动/服务/连接 → 配置/Agent/提示词 → 模型/Provider/配额 → 权限/工具/Shell → 上下文/压缩/媒体 → 会话/回退/后台任务 → MCP/插件/文件监听 → HTTP API/SSE/客户端 → 升级/迁移/版本差异 → 源码索引」10 个 H2 共 11 节，按“现象 → 常见原因与诊断/处理”表格整理；包含 `opencode debug paths/config/agents/heap-dump`、日志路径与 `--print-logs`/`OPENCODE_LOG_LEVEL`、`service status`、401 密码、`{env:VAR}` 空串、权限最后匹配、模型配额/重试、溢出压缩只允许一次、快照与 `files: false`、MCP/插件/Effect 私有路径、SDK 内存库、ETag 304、`--format json` 退出码等条目。
  - 速查卡「定制与排障」组新增「排查顺序 / Troubleshooting order」卡片（`cheat-troubleshoot`），4 条要点并附「继续看」；`continue-links.json` 新增 `cheatsheet.troubleshoot` 来源（4 个目标：故障排查 §1/§2/§3/§6），卡片由 14 张增至 15 张。
  - 散落的排错入口统一回链：`config/02` §10 顶部与 `context/13` §5 FAQ 末尾各加一条指向「故障排查」的提示（中英文同步）。
  - README 中英参考手册行改为 6 章并提及故障排查，速查卡计数同步为 15；中英文维护指南目录树与卡片计数同步；`docVersion` 升至 4.10.0（`docs/index.html` 重新生成，约 2,877 KiB）。

## [4.9.1] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **changed**（定位说明，按“原理说明书 + 少量使用说明，不写操作手册”取舍）:
  - `content/00-start.md` 与英文镜像「怎么读这份文档」新增「原理为主 / Principles first」一条：说明文档以原理导向为主，只配少量上手说明（速查卡）与配置配方（配置手册），不写逐步操作教程；不新增任务型操作指南章节。
  - `docVersion` 升至 4.9.1（`docs/index.html` 重新生成）。

## [4.9.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **added**（首次启动与升级/卸载说明，忽略安装方式与平台要求）:
  - 速查卡「跑起来（第一次用）」新增「首次启动与升级 / First run and upkeep」卡片（中英文 `I18N`）：首次运行按需拉起本地后台服务并通过 `service.json` 共享；`--standalone` 使用进程内私有服务；`opencode service start|status|stop` 管理后台服务；`opencode upgrade [版本]`（别名 `update`）与 `opencode uninstall`（只移除程序与缓存，保留会话数据、配置与状态）；`opencode debug paths` 查看目录。
  - `continue-links.json` 新增 `cheatsheet.first-run` 来源（4 个目标：参考手册的目录与环境变量、全局参数、子命令地图，以及服务与客户端模块的 CLI 入口），速查卡主题卡片由 13 张增至 14 张，被引用小节出现「速查卡提到」反链。
  - README 中英与中英文维护指南的速查卡卡片计数同步为 14；`docVersion` 升至 4.9.0（`docs/index.html` 重新生成，约 2,799 KiB）。

## [4.8.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **added**（参考手册模块 `reference`，Module 10，5 章中英镜像）:
  - `01-glossary` 术语表：按「会话、存储与组织 / 上下文与模型 / 代理、工具与扩展 / 服务与运行时」四组收录 54 条中英术语，一句话定义 + `open:` 直达详解章节。
  - `02-env-paths` 环境变量、目录与路径：XDG 目录表（config/data/state/cache/tmp/log/bin/repos/db）、配置发现来源（系统目录、macOS MDM、Windows 组策略、全局/显式/项目/覆盖层/内联/`.claude` 兼容）、`OPENCODE_*` 环境变量表、service.json/日志路径与保留、`opencode debug paths`。
  - `03-cli` CLI 命令速查：根命令全局参数（`--standalone`、`--server`、`--auto`、`--print-logs`）、子命令地图、`run`/`mini`/`serve`/`stats`/`api`/`auth`/`mcp`/`plugin`/`machine`/`pair`/`session`/`service`/`debug`/`upgrade`/`uninstall` 的高频 flag、退出与信号行为。
  - `04-http-api` HTTP API 与 SDK 速查：33 个 OpenAPI 标签、175 路径 / 217 操作（79 条路径在 `/api/experimental` 下）、常用路由域表、Basic 鉴权与 `opencode api` 示例、`@opencode/client` 与 `@opencode/sdk` 最小代码示例、生成链路与一致性检查。
  - `05-errors` 错误分类与退出行为：`AIError.reason` 17 类及其默认可重试性与上层处理、`ModelRetry` 与 Step 恢复归属、`protocol/src/errors.ts` 的 HTTP 状态码→TaggedError 对照表、CLI `run` 退出码/信号/持久 shell 清理。
- **changed**:
  - `doc.config.json` 新增 `reference` 模块（位于 `versions` 之后、`meta` 之前）与 `en.modules.reference` 及 6 条 relations；顶层中英文描述加入参考手册；`docVersion` 升至 4.8.0（`docs/index.html` 重新生成，约 2,795 KiB）。
  - `content/00-start.md` 与英文镜像更新为 10 个技术模块并新增参考手册入口；`README.md` / `README.zh-CN.md` 模块地图新增第 10 行、目录树新增 `reference/`、英文镜像模块数改为 11；中英文维护指南 §1 目录树与 §8 核对清单新增参考手册行。

## [4.7.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)
- **added**（全站全文搜索）:
  - 顶栏新增「全站搜索」按钮（`.gsearch-btn`，`#global-search-open`）与搜索浮层 `#global-search`（`role="dialog"`）：`Ctrl/⌘+K` 或点击打开，`↑/↓` 选择结果、`Enter` 在当前页面跳转到对应章节/小节锚点、`Esc` 或点击遮罩关闭；输入框支持空格分隔多关键词（AND），结果按相关度排序（标题命中优先，概览条目略降权），前 40 条带 `<mark>` 关键词高亮与上下文片段，无结果/空查询给出示例词芯片。
  - `site/app.js` 新增 `gsBuildIndex()`：在页面加载后直接从当前语言已渲染的模块视图 DOM 构建索引（每章一条概览 + 每个 `.doc-section` 一条，含模块、章节、小节标题、锚点与正文文本），不增加 `docs/index.html` 体积；中英文各自索引，语言切换时清空缓存重建。搜索范围覆盖全部 32 章正文（含配置键、环境变量、命令等文本）。
  - 样式新增 `.gsearch-*` 浮层、结果条目、高亮与键盘提示，沿用暖纸墨色与浅/深主题变量；窄屏隐藏按钮文字与 `⌘K` 提示；打印时隐藏浮层。
  - `I18N.zh` / `I18N.en` 补齐全站搜索文案；README 中英「阅读方式」新增第 12 条；中英文维护指南 §2 补充全站搜索实现说明；`docVersion` 升至 4.7.0（`docs/index.html` 重新生成，约 2,574 KiB）。

## [4.6.0] - 2026-12-18

- **source**: opencode `v2.6.4` (`a448ad5c1c`)；以 git tag 为分析节点，从 `v2.6.0`（`9399e28ed5`）起对比 `v2.6.0 → v2.6.1 → v2.6.3 → v2.6.4`（无 `v2.6.2` tag），更早的 tag 忽略。此前记录的 `853d4fed00` 实际位于 `v2.6.1` 与 `v2.6.3` 之间，本轮起按真实 tag 提交对齐。
- **added**（版本差异模块 `versions`，Module 09）:
  - 新增 `content/versions/` 与 `content/en/versions/` 共 4 章（中英镜像）：`01-overview`（tag 节点总览与按模块影响索引）、`02-v2-6-1`（仅桌面端维护）、`03-v2-6-3`（临时目录指令、`/goal` 压缩前缀、持久终端、回退快照、MCP）、`04-v2-6-4`（工具输出首尾截断、非交互 shell 环境、音频模型与转录图像上下文、Copilot 图像模型、HTTP/SSE 优化）；只记录与架构模块相关的差异与新增功能，略去桌面端、性能、CI 等细节。
  - `doc.config.json` 新增 `versions` 模块与 `en` 文案/relations、相关模块关系，`source` 更新为 `v2.6.4` / `a448ad5c1c`，`docVersion` 升至 4.6.0，`updated` 2026-12-18。
- **changed**（正文同步到 v2.6.4）:
  - 上下文：`ToolOutput` 截断改为首尾各半（`keepEnds` / `cutNote` / 文本块合并；`execute`、`shell` 不再各自裁剪），更新 `context/01`、`context/07`、`context/13`、`config/01` 中英文；指令顺序新增 `core/temp-dir`（从 `core/environment` 拆出，远程机器 cwd 时移除），更新 `context/05`；`claude-agent` 设置 `CLAUDE_CODE_DISABLE_ARTIFACT=1`（`context/06`）。
  - 工具：`read` 媒体结果带路径与 mime、shell 非交互环境默认值 `NON_INTERACTIVE_ENV`、Code Mode 持久 REPL 提示（`tools/01`、`tools/02`）；持久终端解析配置 shell 与 `quiet` 取消（`server/02`、`tools/02`）。
  - 模型：音频对话模型与转录图像上下文、GitHub Copilot 图像模型、Claude 配额错误保留用量窗口（`model/01`、`model/02`）。
  - 会话 / 扩展 / 服务：`revert.stage` 的 `files: false` 跳过 Git 快照（`session/02`）；MCP OAuth 接受 Entra `{tenantid}` 模板与 watcher 稳健性（`extend/01`、`extend/02`）；HTTP 弱 ETag/304、SSE `gzip + Z_SYNC_FLUSH`、keep-alive 60s（`server/01`）；OpenAPI 计数保持 175 路径 / 217 操作。
  - 版本号与模块数同步：`00-start`、`config/01`、`config/02`、`agent/01`、`context/01`、`context/13` 中英文；`README.md`、`README.zh-CN.md`、中英文维护指南（tag 节点同步流程与 `versions` 核对项）；`docs/index.html` 重新生成（约 2,555 KiB）。

## [4.5.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **changed**（界面视觉与代码高亮重做）:
  - `site/style.css` 整体改为暖纸墨色的编辑排版风格：移除蓝紫/青绿渐变（阅读进度条、品牌标、hero 径向光晕、主按钮、列表圆点、预算条、widget 渐变背景），强调色统一为单一赭红（浅色 `#b5451f` / 深色 `#e58a60`），辅色改为低饱和森林绿；顶栏与并排浮条去掉毛玻璃，卡片改为平铺细边框、紧凑圆角与克制的悬停效果（不再位移上浮），标签由全圆胶囊改为小圆角方标；标题使用衬线字体栈、眉标/编号/代码使用等宽字体栈，`--font-mono` / `--font-serif` 统一管理。
  - `build.mjs` 重写零依赖代码高亮器：按语言分派 tokenizer，支持 `ts/tsx/js/jsx`（关键字、字面量、内置类型、类/类型名、函数调用、属性、运算符、标点、注释、字符串/模板字符串）、`json/jsonc`（键区分于字符串值、注释、数字、字面量）、`yaml`（映射键、字符串、数字、布尔、锚点/别名、注释）、`bash/sh`（命令、子命令关键字、`-flag`、变量、字符串、注释、运算符）、`sql`（关键字大小写不敏感、函数调用、字符串、数字、注释）、`md/markdown`（标题、列表、引用、行内代码、加粗、链接）；token 类扩展为 `tok-comment/string/number/literal/keyword/type/function/property/operator/punct/variable/flag/meta`，配色改为低饱和暗色代码画布（珊瑚关键字、鼠尾草绿字符串、琥珀数字、金色类型、青绿函数、蓝灰属性）；打印样式同步覆盖全部 token 类。
  - 中英文维护指南更新支持的语言清单与 token/配色变量说明。
  - `docVersion` 升至 4.5.0（`docs/index.html` 重新生成，约 2,455 KiB）。

## [4.4.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **added**（独立速查卡视图 `#/cheatsheet`）:
  - 新增根级页面 `content/00-cheatsheet.md` / `content/en/00-cheatsheet.md`（`layout: cheatsheet`）：三步上手（`opencode` / `/connect` / `/models` / 提任务与批准）、`/init` 与 `/review` 提示、使用说明；速查卡是独立视图，不混入模块章节，也不加入模块地图卡片。
  - `site/app.js` 新增 `cheatsheet` 组件与 `I18N.zh.cheatsheet` / `I18N.en.cheatsheet`：4 组 13 张主题卡片（跑起来、每天都会用、安全边界、定制与排障），覆盖启动与 CLI 参数、登录与选模型、提任务/权限审批/撤销、斜杠命令与自定义命令、Agent 与子代理、上下文与压缩、提示词与规则文件、权限规则、密钥目录与组织策略、实验性 Flags、配置文件与热重载、MCP 与插件、会话与 worktree；每张卡片底部通过 `continueHtml("cheatsheet.<topic>")` 显示「继续看」chips，直达详细章节小节。
  - `continue-links.json` 新增 12 个 `cheatsheet.*` 来源、42 个目标（中英文 `label` / `labelEn` / `section` / `sectionEn` 齐全），覆盖配置手册、配置系统、Agent、权限、上下文、模型、扩展、会话与服务章节；被命中的小节末尾自动追加 `data-kind="cheatsheet"` 的反向链接（「速查卡提到」/「In the cheatsheet」），点击跳回 `#/cheatsheet/cheat-<topic>` 对应卡片；原有演示反链保留为 `data-kind="demo"`。
  - 构建器 `build.mjs`：新增 `routeCheatsheet()`、`layout: cheatsheet`（允许 `:::widget`、`WIDGETS` 加入 `cheatsheet`）、根目录与英文镜像校验允许 `00-cheatsheet.md`，新增 `cheatsheet` 视图（中文 `.spa-view` + 英文 `<template data-view-key="cheatsheet">`）与顶部导航「速查卡 / Cheatsheet」。
  - 页面交互：路由 `#/cheatsheet` 与 `#/cheatsheet/<anchor>`、视图滚动位置记忆、主题搜索过滤（按卡片 `data-search`）、中英文就地切换时保持速查卡状态并重新渲染卡片。
  - `site/style.css`：速查卡分组与卡片网格、行内代码、继续看 chips、打印样式。
  - README（中英文）阅读方式新增第 10 条速查卡说明与目录树 `00-cheatsheet.md`；中英文维护指南补充速查卡路由、根目录文件、组件约定、继续看来源与反链约定。
- **changed**:
  - 文档版本升至 4.4.0（`docs/index.html` 重新生成，约 1,975 KiB）。

## [4.3.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **added**（配置手册模块：可配置项全景与配方）:
  - 新增第 8 个技术模块 `config`（配置手册，`#/m/config`，2 章，中英文同步）：
    - `content/config/01-overview.md` / `content/en/config/01-overview.md`《可配置项全景：什么可以配、在哪里配》：三层配置写法（JSONC 文档、Markdown/约定目录、环境变量与运行期开关）；八类可配置内容总览；`Config.Info` 全部顶层键逐项速查表（取值、未配置时默认、指向详章）；`permissions` 与 `policies` 规则的作用与顺序；内置 Agent（build / general / explore / plan / compaction / title / summary）的身份与提示词一览、`system` 与 `instructions` 的区别、`identities` 公司身份；LLM/Provider 配置与公共 `settings` 字段；上下文压缩、工具输出、媒体与 `warming`；默认值与默认关闭清单（opt-in-only 与 localOnly flags）；源码索引。
    - `content/config/02-examples.md` / `content/en/config/02-examples.md`《配置配方：常见场景的使用例子》：最小起步、全局权限与组织策略（有序规则、"最后匹配者生效"）、Markdown 自定义 Agent 与 `agents` 覆盖内置 Agent、`instructions` 追加指令、`commands` 模板文件（`$1` / `$ARGUMENTS` / `` !`cmd` ``）、技能来源、`references`、OpenAI 兼容网关 Provider 配置、覆盖/禁用已有模型与别名模型、推理变体与模型级设置、`identities` 与 `websearch`、压缩/工具输出/媒体/保活调优、MCP 与插件、工具环境与客户端行为、`experimental` 开关与 `OPENCODE_FLAGS`、常见坑与调试清单、源码索引。
  - `doc.config.json`：新增 `config` 模块（含 `en` 文案与关系说明），`server` 眉标顺延为 Module 08；`context` / `agent` / `tools` / `model` / `extend` 增加指向 `config` 的关系说明（中英文）；站点描述与版本更新。
  - 首页与既有章节交叉链接：`00-start.md`（8 个技术模块 + 配置手册入口）、`extend/01-config`、`agent/01-agent-model`、`tools/02-shell-permissions`、`model/01-providers-models-auth`、`context/12-config-observability` 中英文均加入指向配置手册两章的 `open:` 链接。
  - `README.md` / `README.zh-CN.md` 模块地图新增 07 配置手册、目录树加入 `config/`（共 9 个模块）；中英文维护指南目录树与模块核对清单新增「配置手册」行。
- **changed**:
  - 文档版本升至 4.3.0（`docs/index.html` 重新生成，约 1,922 KiB）。

## [4.2.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **added**（默认系统提示词逐段分析与提示词加载机制）:
  - 新增第 06 章《系统提示词：默认提示词的逐段分析与加载机制》（中英文同步 `content/context/06-system-prompt.md` / `content/en/context/06-system-prompt.md`）：`system.txt` 全文与逐段分析（开场身份、`# Harness` 的 Markdown / `<system-update>` / `<background-result>` / 并行调用四条协议规则、`# Communication`、`# Working in codebases`、`${OPENCODE_TOOL_GUIDANCE}` 占位符，以及“没有写进默认提示词”的内容）；按工具集合注入的四条引导（`shell` / `write` / `edit` / `question`）与固定顺序；`full_codemode` 下 `PARALLEL_TOOLS_LINE` → `CODEMODE_PARALLEL_LINE` 的替换条件；`OptimizePlugin` 五个模型规则插件（OpenAI / Anthropic / Arcee / Meta / Kimi）的精确匹配条件、`override` / `append` / `after-first-line` 三种合并模式与 9 个 `plugin/system-prompt/*.txt` 模板的逐文件内容分析；完整加载机制（构建期 `.txt` / `.md` text loader 内联、`baseTranscript` → Optimize → Identity → OpenCodeTools → `prepare` 的 `system` 数组写入顺序、四类请求入口、内置 agent `system` / `instructions` 与自定义 agent Markdown 加载、Claude Agent provider 的提示词路径、Provider 协议序列化与缓存边界、`context-usage` 的提示词分解）；附源码索引与常见问题。
  - 上下文模块章节顺延：原 06–12 章重命名为 07–13（`07-limits-media-tools` … `13-reference`），`open:` 链接、`continue-links.json` 的 `chapter` 字段、维护指南目录与 README 同步更新；README 模块地图与 `doc.config.json` 描述更新为 13 章。
  - `continue-links.json` 为 `pipeline.assemble` 与 `prefix.rewrite` 增加指向新章节的「继续看」目标（中英文齐全），对应小节自动获得「演示里提到」反向链接。
  - 总览、请求解剖、指令系统、缓存与 Provider 适配、速查参考、代理模型等章节补充系统提示词章节的交叉链接；`system` 数组示意图加入 `# Your Model`（`IdentityPlugin`）并更新索引编号说明。
- **changed**:
  - 文档版本升至 4.2.0。

## [4.1.1] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **changed**:
  - `README.md` 改为英文默认版本（开头附 `English | 简体中文` 语言切换），原中文 README 移至 `README.zh-CN.md`（开头指向 `README.md`），两份内容对齐。
  - 中英文维护指南中的目录树与新增模块步骤同步注明 `README.md`（英文默认）与 `README.zh-CN.md`。
  - 文档版本升至 4.1.1（`docs/index.html` 重新生成以同步版本徽标）。

## [4.1.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **added**（中英文双语切换）:
  - 全站英文翻译：`content/en/` 镜像全部 27 个 Markdown 源文件（首页、演示页、8 个模块共 25 章），标题层级、代码块、表格与 `:::widget` 位置与中文源一一对应；英文 front matter 使用 `beginner` / `advanced` / `deep`。
  - `build.mjs` 双语构建：同时解析 `content/`（中文，默认语言）与 `content/en/`（英文），英文按标题出现顺序复用中文标题锚点 id，因此 `ch-<slug>`、`h-<hash>`、`widget-<name>` 与全部深链在两种语言下完全一致；校验英文源文件名镜像、标题层级序列一致、`doc.config.json` 的 `en` 模块文案齐全、`continue-links.json` 的 `labelEn` / `sectionEn` 齐全并命中英文标题。
  - `doc.config.json` 新增顶层 `en` 覆盖（站点 title/description 与每个模块的 title/eyebrow/tagline/description/tags/relations 英文文案）；`continue-links.json` 15 个来源与 69 个目标补齐 `labelEn`、`sectionEn`。
  - 单页内语言切换：`docs/index.html` 默认渲染中文视图，并在末尾用 `<template data-lang="en" data-view-key="…">` 内嵌 10 个英文视图；顶栏新增 `EN` / `中文` 按钮（`#lang-toggle`），选择存入 `localStorage["opencode-context-doc-lang"]`（首屏内联脚本避免默认语言闪烁）。切换时就地替换各 `.spa-view` 的 `innerHTML`、重建数据索引、重置筛选、重新初始化 6 个互动组件，并更新导航、搜索占位、分栏条、主题/打印按钮、`<title>` 与 meta description；不刷新页面、不改变 hash，当前锚点与滚动位置（并排时两栏各自的 `scrollTop`）保持不变。
  - `site/app.js` 新增 `I18N`（zh / en）界面与组件文案字典；`setLanguage()` / `swapViewsForLanguage()` / `applyChrome()` / `initWidgets()` 负责切换与重绘；难度筛选与并排按钮改为 document 级事件委托，`data-level` 使用 `beginner` / `advanced` / `deep` 稳定键，界面标签随语言显示（入门/进阶/深入 ↔ Beginner/Advanced/Deep dive）。
  - `site/style.css` 新增语言按钮样式与 `.lang-pending` 首屏隐藏规则。
  - 维护指南、`README.md` 同步补充双语目录、校验与新增章节/组件/模块时的双语维护步骤。
- **changed**:
  - `docs/index.html` 由约 747 KiB 增至约 1,556 KiB（中文视图 + 英文 `<template>` + 双语 `#doc-data`）。
  - 文档版本升至 4.1.0。

## [4.0.2] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **fixed**（按 `sample/opencode` 源码逐章复核并修正正文事实错误）:
  - 上下文机制：通用重试上限由 4 次更正为 **10 次**（`Timeout` 最多 3 次、不可达网络 1 小时独立预算、证书失败不重试；演示页流水线文案与速查表同步）；`SessionRunnerRetry` 重试状态由 `session.retry.scheduled` 投射，已有输出时的 `freshAssistant` 重试保留部分输出并在速查表不变量中区分。
  - 请求装配与投影：`SubagentDepth` 隐藏 `subagent` 的条件写反、REPL mode 伪代码、`session.model` 授权错误范围；压缩结束时 `advanceEpoch` 使用 `event.durable.seq` 并把 `current_values` 复制为新的 `initial_values`；fork 指令状态优先复用父会话边界状态；`model-switched` 的变体映射；媒体表 `blob_v2`；`Step.Started` 同 ID 行原位重开；`advanceToStep` 中 inbox 控制项按 `item.type` 判定、`experimental.idle` 触发条件、非 `Continue`/非 steer 才重置配额、`EMPTY_NOTICE` 的 `repl.isEmpty` 条件；子代理报告 `metadata.state` 为原 job 状态。
  - 指令系统：源 key `core/reference-guidance`、`core/machines/v2`，`api/<key>` 在 `core/agent` 之前；`Instructions.make` 返回单元素列表及 `changed`/`removed` 解码失败语义；cwd 指令与 fork 指令状态细节；无状态时 `preview` 行为。
  - 媒体、预算与压缩：`TrimMedia` 不清理媒体学习值（仅压缩完成时 `clearSession`），补齐 `nextCap` 的 reuse 分支、`{ mime }` 修正范围、`read` 超长行摘录、`tool_` ID 结构；32k 窗口触发点为 16k（补 24k 行）；`BucketID` 去掉不存在的 `tools` 桶并标注 15 个类别；`summaryRoom` 降级路径与指令纪元过滤措辞；`PRECOMPUTE_MAX_FAILURES` 为累计计数；`deliver` 兜底、四次缩减与 `shrink.history` 说明；`"local"` 边界仅用于 `compactNatively`，上下文用量自行筛选边界；`publish` 用 `trigger` 归属原生窗口；原生窗口列表消息与 `usePrecomputed` 的 `native` 参数。
  - 缓存与观测：`x-opencode-session-id` 为 `session.id` 而非 affinity；OpenAI caps 未登录时 Sol/Terra 仍走 `cap(id)`，补齐 `standardInput` 匹配与最小档位规则；原生压缩也可使用 stateful WebSocket；hosted 与本地工具结果的重放条件；后台摘要换入时机；`GET /api/experimental/flag` 只返回 5 个 UI 标志；速查表子代理列表截断规则、`session/runner/model.ts` 职责与 `"local"` 说明。
  - 会话与代理：`event` 载荷行仅在 Bus `persist`（`events.persist`）开启时写入（同步服务端事件来源说明）；ephemeral 事件列表去掉不存在的 `session.context.updated`；`session.inbox.delivery.changed` 只更新 `delivery`；`experimental.part_rows` 默认开启；`Job.Info` 去掉 `recovery` 并修正子代理报告的调用归属（`SubagentReport.prepare` / `SubagentCompletion.deliver`）；`session_asset` 由 `SessionAsset` 维护；`EventLogger`、插件 KV 命名空间与数据库通道后缀；`agent.system` 整体替换默认系统提示；`agent.request` 在 v2.6.0 请求路径尚未消费；Markdown agent 的 ID 规则、`mode` 只扫一层、正文覆盖 `system`；模型策略方向、解析顺序含 `lastModel`；命令占位符吸收剩余参数；`skill` 工具只收技能 ID；`subagent_join` 只等待非持久后台工作；`hidden` 只影响清单。
  - 工具与模型：`FileMutation` 快照/撤销仍是 TODO；`read` 规范等价名恢复与 “Did you mean”；`wait`/`cancel` 的 `full_codemode` 条件；`execute` 由权限策略而非 `full_codemode` 决定；Location 关闭用 `CancelledError`、删/移会话用 `DeclinedError`；`PermissionSaved` 无 HTTP add；`once` 模式保留子命令资源；精确保留环境变量名；托管策略与集成文档分层；配置 `disabled: true`；凭据选择以 identity token 优先；`@opencode/ai` 文件列表、`ai.compact` 的 `mechanism: "trigger"`、请求准备顺序、`reason.body` 完整保留、one-shot 重试范围、成本归属（`ai/cost.ts` 与 `session/usage.ts`）与 `requestTTL`。
  - 配置与服务：显式文件仅为 `OPENCODE_CONFIG` 一层（不存在 `--config`）；`{file:}` 跳过 `//` 注释而行内 `{env:}` 仍生效；变量展开先于 JSONC 解析；热重载观察器分工；Flags 优先级（env > `experimental.<key>` > `all_flags` > 通道默认）；`opencode debug config` 输出条目而非诊断；`.claude` 与 `.agents` 开关范围；npm 缓存路径与插件 revision；`sdk` 钩子、`session.prompt` 触发时机；内置插件 `guarded` 集合；MCP 超时默认、`pending` 状态、`Failed` 才带重试退避、`NeedsAuth` 可带错误、连接池回退仅限进程生命周期；`HttpApiGroup` 为 33 个；Location 参数为 `location[directory]`；服务发现文件命名与 `service set password` 写入位置；`PushWatcher` 为事件驱动；Automation 存储态 `to` 必填（创建输入可省略）。
- **changed**:
  - 维护指南 §8 表格与 §9 中无法被行内代码语法正确渲染的 `` !`cmd` `` 与三反引号写法改为可正常渲染的表述。
  - 文档版本升至 4.0.2。

## [4.0.1] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **fixed**:
  - 顶部导航高亮：在首页点「模块」或浏览模块（`#/hub/modules`）时高亮「模块」；同视图内切换锚点时也会刷新导航高亮。
  - 浏览器后退/前进：同一视图内跳转锚点后按后退，可回到跳转前的滚动位置（把出口历史条目的滚动位置写入 `history.state.scroll`，`popstate` 时恢复）；并排模式下重复进入 `#/split` 不再重新套用路由。
  - 路由规范化：尾部多余 `/` 的路由可正常解析并在启动时规范化为无斜杠形式；未知模块路由（如 `#/m/nope`）回退到首页时把 URL 规范化为 `#/hub`。
  - 并排模式打印：打印时取消双栏固定高度布局，演示视图与上下文视图改为前后顺序分页输出。
  - 首页 hero 徽标把模块总数与章节总数对齐（包含维护模块的 1 章，共 8 个模块 / 25 章）。
  - 清理单页改造遗留：`doc.config.json` 的 `demo` 标记由 `"demo.html"` 改为 `true`，构建器校验该字段必须为布尔值，同步维护指南、元数据描述与注释；移除生成器中未使用的 `DEMO_FILE` 常量、未使用的参数与过时注释。
- **changed**:
  - 文档版本升至 4.0.1。

## [4.0.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **changed**:
  - 整体改为**单页面应用**：全部视图（hub、上下文演示、8 个模块）与 `#doc-data` 都生成进唯一的 `docs/index.html`，不再产出 `demo.html` / `<module>.html`，也不再用命名窗口或 `target` 打开新标签/新文档。
  - 新增 hash 路由：`#/hub`、`#/demo`、`#/m/<module>`、`#/split`，锚点写作 `#/m/context/ch-…` / `h-…`、`#/demo/widget-…` 等；旧的纯锚点（`#ch-…`、`#h-…`、`#widget-…` 等）自动映射到所在视图并规范化为新路由。
  - 「并排阅读」改为同页 `#/split` 左右分栏：左栏上下文演示、右栏上下文机制章节，各自独立滚动并可分别记忆位置；点「继续看」/「演示里提到」只在对应分栏内定位；窄屏自动改为上下分栏。
  - 滚动位置记忆按视图保存在 `sessionStorage`（hub / demo / module-<id>；并排时为 demo 与 module-context 两个滚动容器）；搜索与难度筛选只作用于当前视图，并排时禁用搜索。
  - 生成器的 `open:` 链接、演示卡片、继续看与反向链接全部输出单页路由；`build.mjs --check` 只校验 `docs/index.html`；维护指南、README、首页/演示文案同步更新；文档版本升至 4.0.0。

## [3.0.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **added**:
  - 多模块结构：站点从「上下文机制」单一主题扩展为 7 个技术模块（上下文机制、会话与存储、代理与技能、工具与权限、模型与 Provider、配置与扩展、服务与客户端）+ 文档维护模块，各自成页、由 `doc.config.json` 的 `modules` 定义，并通过 `relations` 与正文 `open:` 链接互相引用。
  - 新增 12 个章节：`session/`（事件流与投影；后台任务、回退与保留）、`agent/`（Agent 模型；Commands、Skills 与子代理编排）、`tools/`（工具注册/执行/快照；Shell 与权限引擎）、`model/`（Provider 与模型解析；@opencode/ai 请求通道与重试）、`extend/`（配置系统；插件与 MCP）、`server/`（HTTP API、事件流与 SDK；客户端、自动化与运行形态）。
  - 页码与页面产物：`docs/index.html` 改为模块首页（模块卡片 + 关系表 + 演示入口），`docs/demo.html` 为上下文互动演示，`docs/<module>.html` 为 8 个模块页（上下文 12 章 + 各模块 2 章 + 维护 1 章）。
- **changed**:
  - 演示页从首页拆出为 `demo.html`；「继续看」改为指向 `context.html`，反向链接改为 `demo.html#widget-…`；按问题入口只取 context 模块章节的问题。
  - 命名窗口改为按页面区分：`opencode-doc-hub`、`opencode-doc-demo`、`opencode-doc-module-<id>`；滚动位置记忆按 hub / demo / 各模块分别存储。
  - 章节锚点规则：context 模块保留旧的 `<NN-name>` slug 以兼容既有锚点，其他模块使用 `<module>-<NN-name>`；`open:` 链接支持跨模块解析（同模块为 `#…`，跨模块为 `<module>.html#…`）。
  - 维护指南移至 `content/meta/01-maintenance.md` 并重写；README、生成器校验与 `--check` 同步更新；文档版本升至 3.0.0。

## [2.5.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **added**:
  - 独立深入章节页 `docs/chapters.html`：13 章全部直接展开、不再折叠；左侧粘性章节目录（随滚动高亮当前章）、搜索与难度筛选；章节页仍有「演示里提到」反向链接与源码 / 打印支持。
  - 双页面并列阅读：演示页卡片、按问题按钮与「继续看」通过命名窗口 `opencode-doc-chapters` 复用同一个章节页标签/窗口；「并排阅读」按钮在屏幕右侧打开独立窗口；章节页链接通过命名窗口 `opencode-doc-demo` 切回演示页对应位置。
  - 滚动位置记忆：两页各自用 `sessionStorage` 记住 `scrollY`，刷新 / 返回后恢复（带 hash 深链优先）。
- **changed**:
  - 演示页不再内嵌折叠章节与手风琴，只保留章节卡片目录（指向 `chapters.html#ch-<slug>`）；按问题入口与「继续看」改为在章节页定位。
  - 生成器同时输出 `docs/index.html` 与 `docs/chapters.html`（`--check` 同时校验）；`app.js` 按 `body[data-page]` 拆分页面逻辑；维护指南与 README 同步；文档版本升至 2.5.0。

## [2.4.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **added**:
  - 「继续看」导航：首页 5 个演示组件（流水线、窗口预算、压缩过程、前缀与撤销、子代理）的主面板与细节折叠条都可一键跳到对应深入章节的具体小节；一个来源可配置多个目标，同一目标可被多个来源引用（多对多）。
  - `continue-links.json`：声明式多对多映射（15 个来源、69 条跳转，指向 47 处章节 / 小节）；构建器解析并校验，同时在 26 个被引用小节末尾生成反向链接「演示里提到」，可跳回首页演示。
- **changed**:
  - 流水线阶段原先硬编码的章节按钮改为注册表驱动的「继续看」芯片；生成器 `docData` 新增 `continueLinks`，`app.js` 新增 `continueHtml()` 渲染辅助函数；维护指南与 README 同步；文档版本升至 2.4.0。

## [2.3.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **added**:
  - 首页新增「子代理」互动区域（`:::widget subagent`）：父子两栏 + 按钮演示「派生子代理 → 子代理做一轮工作 → 空闲回报 → 父会话压缩」，展示子会话独立历史/工具/压缩、父上下文只增加一条合成报告，以及压缩后保留 `<subagents>` 列表；细节（权限、模型优先级、深度限制、缓存亲和、回报协议）收在折叠条里。
  - 第 4 章新增「5. 子代理（Subagent）的上下文」深入小节（派发伪代码、`<background-result>` 回报、父会话压缩后的 `<subagents>` 列表）并加入按问题导航。
- **changed**:
  - 生成器 `WIDGETS` 白名单新增 `subagent`；维护指南与 README 同步（现在共 6 个互动组件）；文档版本升至 2.3.0。

## [2.2.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **added**:
  - 首页新增「前缀与撤销」互动区域（`:::widget prefix`）：「前缀机制」标签页用可点的分段条演示 system / 指令基线 / tools / 历史前缀 / 最新消息在追加消息、修改 AGENTS.md、压缩落地时哪些可复用、哪段被重写；「Undo / Redo 的影响」标签页用两张卡片与可展开细节说明 staged、clear、commit 三阶段对消息、工作区文件、上下文大小与缓存前缀的影响。
  - 第 5 章「指令系统」补充 Undo / Redo 三阶段说明（stage / clear / commit）并新增问题入口；维护指南补充新组件约定与白名单。
- **changed**:
  - 生成器 `WIDGETS` 白名单新增 `prefix`；文档版本升至 2.2.0。

## [2.1.2] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **changed**:
  - 在首页「压缩模拟器」的状态条下方新增可展开的说明「什么是『预备摘要』？」，解释 held summary 的含义：接近触发点时后台预写、先扣住不换入以避免改写前缀缓存，真正到期（或手动 `/compact`、冷恢复）时再换入生成 checkpoint；也说明了它可能被丢弃的条件与计费事实。

## [2.1.1] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **changed**:
  - 在首页「窗口预算」计算器的「公式与 overflow 收缩」折叠条里，补充解释什么是「被 provider 拒绝 overflow」：本地估算认为放得下、但 provider 真实计数/上限更严格时，请求在产生任何输出前被以 `ContextOverflow`（或 `PayloadTooLarge`）拒绝；随后同一 Step 内触发一次 overflow 压缩，摘要目标从被拒估计的 85% 起逐级收缩。
  - 为该说明增加醒目的提示块样式（`.overflow-explain`）。

## [2.1.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)（内容事实未变，继续精简呈现）
- **changed**:
  - 进一步减少首屏与默认可见文字：首页改为「4 句要点（2 列卡片）」，去掉长引用块说明与重复的组件标题行。
  - 五步流水线的要点与源码收进「细节与源码」折叠条；预算计算器的指标由 6 个减为 4 个，公式说明与 overflow 档位收进「公式与 overflow 收缩」折叠条；压缩模拟器日志与按钮文案缩短；按问题进入默认只显示 6 个问题。
  - 章节内的小节改为**全部默认折叠**；移除与小节折叠重复的「小节快捷条」；「本章回答」与「导语与源码对照」各自折叠；卡片摘要压缩为 2 行、标签在卡片上最多显示 3 个，章节详情内仍保留完整标签与问题。
  - 全部章节的 front matter `summary` 缩短为一句话；维护指南（第 13 章）同步新的内容模型与组件约定。

## [2.0.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)（内容未变，但阅读结构与交互方式重构）
- **changed**:
  - 从"上来平铺全部细节的单页长文"改为**由浅入深的交互式文档**：单文件侧栏长文移除，替换为「首屏概览 → 互动演示 → 按需展开章节」。
  - 章节改为**卡片 + 折叠手风琴**：默认只显示一句话摘要；点击卡片才展开正文；章内每个 `##` 小节默认折叠（首个除外），只留一句自动生成的预览；支持难度筛选、搜索、`展开全部 / 折叠全部`、`展开本章全部小节`、章节内小节快捷条。
  - 新增 4 个互动组件：五步上下文流水线（可点击切换阶段并直达章节）、上下文预算计算器（窗口/预留/输出/已用 → 触发点、`maxTokens`、摘要空间、overflow 收缩档位）、压缩模拟器（发送消息 / 手动压缩 / overflow → 后台预计算、held 摘要换入、checkpoint 与缓存状态）、按问题进入（从章节元数据自动生成，点击展开对应章节）。
  - 新增哈希深链展开：`#ch-<slug>`、`#h-<hash>` 自动展开所在的章节与小节；支持 `open:<chapter>|<heading>` 链接语法与打印前自动全部展开。
  - 章节源文件重编号为 `01`–`13`，并加入 front matter 元数据（`level`、`minutes`、`summary`、`tags`、`questions`）；新增 `content/00-start.md` 交互式首页（`layout: landing` 与 `:::widget` 指令）。
  - 生成器 `build.mjs` 支持 front matter、landing 布局、小节预览提取、卡片/折叠 HTML、`doc-data` 数据注入、`open:` 链接解析与新校验（唯一 landing、widget 白名单、front matter 语法）。
  - 维护指南（第 13 章）同步更新交互组件约定与源码同步流程。

## [1.0.0] - 2026-12-17

- **source**: opencode `v2.6.0` (`853d4fed00`)
- **added**:
  - 建立文档仓库结构：`content/*.md` 内容源 + 零依赖生成器 `build.mjs` → `docs/index.html`（含侧栏目录、锚点、主题切换、目录搜索、代码复制、打印样式）。
  - 13 章正文：总览、请求解剖、消息投影与历史边界、执行生命周期、指令系统与纪元、工具输出与媒体预算、度量与窗口、总结式压缩、后台预计算/空闲压缩/原生压缩、Prompt Cache 亲和与 Provider 适配、配置/Flags/事件/可观测性、参考速查（常量/不变量/全流程伪代码/源码地图/FAQ）、文档维护指南。
  - `.gitignore` 忽略本地对照源码 `sample/`。
  - `doc.config.json` 记录文档版本与对照源码版本/提交。
