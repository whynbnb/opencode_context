[English](README.md) | **简体中文**

# OpenCode 2.x 架构全景 · 交互式文档（单页应用）

长期迭代的静态文档项目：用**单页交互式 HTML**（由 Markdown 源生成）按模块说明 **OpenCode 2.0+** 的架构。上下文机制只是其中一个模块，其余方面各自成视图、相互链接；所有切换都在同一个页面内完成，不跳转新文档/新标签。

- **中英双语**：顶栏 `EN` / `中文` 按钮在中文与英文之间就地切换（同一份 HTML，不重新加载、不改变 hash）；英文内容在 `content/en/` 镜像维护，详见[阅读方式](#阅读方式单页路由)第 10 条与[长期维护](#长期维护)。

- 唯一入口：**[`docs/index.html`](docs/index.html)**（直接双击用浏览器打开即可，无外部依赖、无需网络）。
- **运行时实验台**：同一单页内的独立可视化视图（`#/lab`），用 4 个互动沙盘演示后台任务、子代理与 Shell；会话与存储、代理与技能、工具与权限模块下新增对应细化章节。
- **提示词注入与缓存契约**：上下文机制最后一章串起 AGENTS.md 的发现监听与热更新、日期/环境等指令注入，以及保持缓存前缀稳定的 Provider 断点与缓存契约。
- **会话搜索与全局记忆**：会话与存储补充 SQLite FTS5 会话全文搜索索引、后台构建与 `opencode.session.*` 工具；配置与扩展说明 `home_memory` 个人工作区与每日维护会话。
- **API 协议兼容**：顶栏独立标签与模块（`#/m/api`）系统说明不同 LLM 线协议的兼容方案——OpenAI Chat Completions（completions）与兼容宿主、Open Responses / OpenAI Responses、Anthropic Messages、Gemini generateContent / Interactions、Bedrock Converse / Mantle、Azure 多协议宿主、Mistral、Cohere 与聚合网关，附横向对照表、兼容开关与接入实现路线，章节顶部是一个可切换的交互式演示面板（协议形态、模型选路、兼容开关三个视角）。
- **端到端请求追踪**：参考手册新增一章，按时间顺序串起一次回合——客户端输入与 Inbox 投影、唤醒与 Turn 边界、上下文装配与压缩、模型选路与协议编码、流式事件回写、工具调用与权限，直到落盘与收尾；每个阶段都链接到展开讲解的章节。
- **阅读进度与续读**：章节可手动标记已读（滚过章节也会自动标记），模块卡片显示进度，首页可一键继续上次阅读；每章提供可折叠的本节目录。
- 只覆盖 **2.0+ 架构**；版本差异模块另附一条历史时间线（前身、v0、v1）作为背景，架构事实仍以 2.0+ 为准。
- 当前对照源码：`opencode v2.6.7`（提交 `adc7011828`），位于本地 `sample/opencode/`，已在 `.gitignore` 中忽略，不随本仓库分发。版本差异以 git tag 为分析节点，从 `v2.6.0` 起（`v2.6.1`、`v2.6.3`、`v2.6.4`、`v2.6.5`、`v2.6.6`、`v2.6.7`），更早的 tag 忽略；发展时间线单独梳理前身、v0 与 v1 阶段作为历史背景。

## 模块地图（同一 HTML 内的视图）

| # | 模块 | 路由 | 内容 |
| --- | --- | --- | --- |
| 01 | 上下文机制 | `#/m/context` + 演示 `#/demo` | 14 章：总览、请求解剖、消息投影、执行生命周期、指令系统、系统提示词逐段分析与加载机制、工具输出与媒体、度量预算、总结式压缩、后台/原生压缩、缓存与 Provider 适配、配置与可观测性、速查参考、提示词注入与缓存保持（AGENTS.md 热更新、日期/环境注入、Provider 缓存断点与契约）；6 个互动组件 |
| 02 | 会话与存储 | `#/m/session` | 4 章：持久事件与事务内投影、会话表、Inbox；Job 完整生命周期（注册表、持久行、block / background / wait、合成通知、doorbell、重启恢复与取消）；Undo/Redo 回退、内容寻址 Blob、KV 与数据保留；会话全文搜索（FTS5 布局、抽取与触发器、后台构建、查询排序、游标读取与 `opencode.session.*` 工具） |
| 03 | 代理与技能 | `#/m/agent` | 3 章：Agent 字段与内置角色、配置/Markdown 加载与权限合并、斜杠命令模板、SKILL.md 技能、子代理派发与回报；SubagentJob 周期、`state="running"` 回报、压缩后的 `<subagents>` 列表、续聊与取消 |
| 04 | 工具与权限 | `#/m/tools` | 3 章：工具注册/执行管线/模型策略快照、内置工具、Code Mode（含无状态 `llm()`）；Shell 命令解析、权限规则层叠、审批与保存授权、外部目录/密钥保护、托管策略；Shell 工具执行全流程（非交互环境、超时转后台、持久 Shell、输出捕获与截断） |
| 05 | 模型与 Provider | `#/m/model` | Provider 接入包与内置插件、models.dev 目录、模型 Ref/变体、凭据/OAuth/身份、@opencode/ai 协议适配、错误分类与重试 |
| 06 | API 协议兼容 | `#/m/api` | 1 章 + 顶部 1 个可切换演示面板（协议形态、模型选路、兼容开关三个视角）：OpenAI Chat Completions（completions）与兼容宿主、Open Responses / OpenAI Responses、Anthropic Messages、Gemini generateContent / Interactions、Bedrock Converse / Mantle、Azure 多协议宿主、Mistral、Cohere 与聚合网关的请求/流式差异；Provider / Api / Protocol / Endpoint 分层与模型选路；models.dev 路由、openai-compatible / anthropic-compatible 包与 compatibility / capabilities 字段；编译管线、接入新协议步骤、横向对照与排障 |
| 07 | 配置与扩展 | `#/m/extend` | 3 章：配置发现与层叠、JSONC 变量替换、归一化迁移、热重载、Flags、插件来源与钩子域、内置插件（含 `home_memory` 个人工作区与每日维护会话）、MCP 生命周期与连接池、Formatter；扩展开发入门（最小可运行插件、Effect 写法、变换域与钩子回调速查、自定义工具与 Provider 包示例、HTTP/`@opencode/client`/`@opencode/sdk` 调用与调试） |
| 08 | 配置手册 | `#/m/config` | 2 章：可配置项全景（模型与 Provider、Agent 身份与提示词、权限与策略、压缩与媒体、工具环境、MCP 与插件、运行时开关）及默认值/默认关闭清单；可直接套用的 JSONC / Markdown 配方（权限边界、自定义 Agent、OpenAI 兼容网关与模型覆盖、压缩调优、MCP 与插件、公司身份与 Flags） |
| 09 | 服务与客户端 | `#/m/server` | 6 章：依赖分层、Effect HttpApi 与 OpenAPI/客户端生成、鉴权/配对/服务发现、`/api/event` SSE；CLI 与后台服务、远程机器、worktree、自动化；PTY 与持久终端（守护进程/票据/handoff）；ACP 协议服务器；TUI 架构（Solid + OpenTUI）；Desktop 架构（Rust/Rune） |
| 10 | 版本差异 | `#/m/versions` | 8 章：tag 节点总览与按模块影响索引、`v2.6.0 → v2.6.1`、`v2.6.1 → v2.6.3`、`v2.6.3 → v2.6.4`、`v2.6.4 → v2.6.5`、`v2.6.5 → v2.6.6`、`v2.6.6 → v2.6.7` 的差异与新功能（只保留与架构模块相关的部分），并附一条从前身、v0、v1 到 v2 的可视化功能里程碑时间线（第 5 章） |
| 11 | 参考手册 | `#/m/reference` | 7 章：中英术语表、环境变量/目录/配置发现、CLI 命令与参数速查、HTTP API 路由与 `@opencode/client`/`@opencode/sdk` 示例、`AIError`/HTTP 错误分类与重试/退出行为、按现象梳理的故障排查手册，以及从用户输入到落盘的一次请求端到端追踪 |
| 12 | 安全与隐私 | `#/m/security` | 2 章：信任边界与访问控制（回环服务鉴权、配对/远程隧道、远程机器、CORS、工具权限、密钥/凭据脱敏、插件与 MCP 信任）；数据落盘、保留清理、外发数据（Provider/MCP/遥测）、导出脱敏与备份清理建议 |

仓库内的维护指南（`content/meta/01-maintenance.md`，英文镜像在 `content/en/meta/01-maintenance.md`）只面向维护者，**不会渲染进单页文档**（没有导航入口、首页卡片、路由或搜索索引）。

模块之间通过 `doc.config.json` 的 `relations` 建立有向关系（首页展示关系表、模块视图显示「相关模块」），正文用 `open:<章节 slug>|<小节片段>` 跨模块引用，不把内容堆在同一屏。

**卡片优先的章节**：每章默认渲染简洁的分段摘要卡片（`.card-grid` / `.info-card`），源码级讲解、表格、伪代码、文件路径与源码索引收进默认折叠的 `:::detail`，由「详细 / Details」按钮展开；章节头的「展开全部详细」可批量展开或收起本章所有详细块。首页落地页的阅读路径与模块关系也采用同样的卡片布局。

## 阅读方式（单页路由）

1. **首页 `#/hub`**：模块卡片网格、模块关系表、上下文演示与运行时实验台入口；搜索框按标题/摘要/标签/问题/小节标题过滤模块。
2. **模块视图 `#/m/<module>`**：每章与小节**直接展开**，默认展示**卡片摘要**；源码级细节通过每节的「详细 / Details」按钮按需展开（或点章节头的「展开全部详细」批量展开）。左侧粘性章节目录随滚动高亮，支持难度筛选与搜索；「本章回答」列出本章解决的问题，可折叠的「本节目录」可直接跳到每个 H2 小节。指向折叠块内部内容的深链会自动展开对应详细块。每章头部有「标记已读」开关；滚动读过该章后也会自动标记。
3. **上下文互动演示 `#/demo`**：五步流水线、窗口预算计算器、压缩模拟器、前缀与撤销、子代理、按问题找答案；只显示 context 模块的问题入口。
4. **运行时实验台 `#/lab`**：独立视图里的 4 个可视化沙盘——父会话 → 子代理 → 后台 Shell 的联动剧本、Job 生命周期显微镜（通知、`wait` 竞争、重启恢复）、Shell 执行沙盘（解析 → 权限 → 执行 → 输出/转后台）与子代理编排台（outstanding Shell、`subagent_join`、压缩列表、续聊）。所有沙盘都是教学模拟，并通过「继续看」连到新章节。
5. **同页并排阅读 `#/split`**：在演示视图点「并排阅读」（或在上下文模块视图点同名按钮），左栏为演示、右栏为上下文机制章节，两栏各自独立滚动；窄屏自动改为上下分栏；点「退出并排」回到演示视图。全程不打开新窗口或新标签。
6. **滚动位置记忆**：每个视图（`hub` / `demo` / `lab` / 各模块）与并排的两栏分别把滚动位置存入 `sessionStorage`，切换、刷新、前进后退后自动恢复；带锚点的深链优先定位。
7. **路由与深链**：`#/m/context/h-…`、`#/m/context/ch-…`、`#/demo/widget-…`、`#/lab/widget-…`、`#/hub/modules` 可收藏/刷新；旧的纯锚点 `#ch-…`、`#h-…`、`#widget-…` 会自动映射到对应视图并规范化为 `#/…` 路由。
8. **继续看**：演示与运行时实验台组件里的「继续看」按 `continue-links.json` 多对多映射直达对应章节小节，被引用小节末尾有「演示里提到」或「运行时演示里」可切回 `#/demo/widget-…` 或 `#/lab/widget-…`。
9. **打印**：模块视图整页打印时卡片与所有折叠的详细内容都会自动展开；演示与实验台视图打印前自动展开组件内折叠细节。
10. **中英文切换**：顶栏 `EN` / `中文` 按钮在中文与英文之间切换，选择存入 `localStorage["opencode-context-doc-lang"]`（刷新后保持）；切换时 `site/app.js` 用 `docs/index.html` 末尾的 `<template data-lang="en" data-view-key="…">` 就地替换各 `.spa-view` 的内容并重新初始化互动组件（6 个上下文演示组件 + 4 个运行时实验台组件 + 1 个 API 演示面板组件 + 速查卡）——不重新加载页面、不改变 hash，当前锚点与滚动位置（并排时两栏各自的 `scrollTop`）保持不变；导航、标题、搜索占位、分栏条、主题/打印按钮文案与组件文案随 `I18N[lang]` 更新。英文视图与中文共享同一组锚点 id（英文按标题顺序复用中文标题 id），深链在两种语言下都有效。
11. **速查卡 `#/cheatsheet`**：独立于模块章节的视图：三步上手 + 4 组 15 张主题卡片（跑起来、每天都会用、安全边界、定制与排障）。每张卡片底部用「继续看」直达详细章节小节，被引用的小节末尾会出现「速查卡提到」反链；搜索框可过滤主题卡片。
12. **版本差异 `#/m/versions`**：以 git tag 为分析节点，逐版（`v2.6.0 → v2.6.1 → v2.6.3 → v2.6.4 → v2.6.5 → v2.6.6 → v2.6.7`）只标记与架构模块相关的差异与新增功能，并给出按模块整理的正文索引；模块内还附一条可视化功能里程碑时间线，覆盖前身（初代 Go agent / TermAI）、与 Crush 的分流、TypeScript 重写、v0、v1 与 v2。
13. **全站搜索 `Ctrl/⌘+K` 或顶栏「全站搜索」按钮**：覆盖全部章节标题与正文的搜索浮层（中英文各自索引），按相关度排序（标题命中优先），结果带高亮关键词的上下文片段，支持空格分隔多关键词，`↑`/`↓` 选择、`Enter` 在当前页面直达对应章节/小节锚点、`Esc` 关闭；旁边的输入框（`/`）仍只过滤当前视图（模块卡片、章节卡片、速查卡与本地目录）。
14. **阅读路径、连续翻章与问题索引**：首页落地页按角色给出阅读路径（首次上手、架构通读、配置与权限管理员、扩展开发者、升级与维护、安全与隐私评审）并直接链接到章节；每章底部都有「上一章 / 下一章」（按全站阅读顺序，快捷键 `[` / `]`）；首页还有按模块分组、可折叠的全站问题索引，所有章节问题同样可被全站搜索命中。悬停小节标题可点右侧按钮复制本节深链（`.anchor-copy`）；按 `?` 打开快捷键面板（`/`、`Ctrl/⌘+K`、`[`、`]`、`t`、`Esc`）。
15. **阅读进度与续读**：已读状态与上次阅读的章节/小节存入 `localStorage["opencode-context-doc-progress"]`（中英文共享）。首页模块卡片与模块头部显示已读章数、进度条与剩余分钟数，目录项与章节卡片带勾选标记，首页顶部提供「继续上次阅读」直接回到上次的章节/小节。进度仅保存在当前浏览器。

## 构建

需要 Node 18+，**无第三方依赖**：

```bash
node build.mjs           # 重新生成单页 docs/index.html（全部视图 + #doc-data 内嵌其中）
node build.mjs --check   # 校验 docs/index.html 是否与 content/ 同步
```

`npm run build` 与 `npm run check` 是同一命令的别名。修改 `content/`（中文源）、`content/en/`（英文镜像）、`doc.config.json`、`site/style.css`、`site/app.js`、`continue-links.json` 后请重新构建并提交 `docs/index.html`。

双语构建校验：`content/en/` 必须镜像中文的根文件与每章文件名；英文每篇的标题层级序列（`##`/`###`/`####` 的数量与顺序）与 `:::card` / `:::detail` 指令序列必须与中文完全一致，否则构建失败；`doc.config.json` 的 `en` 必须补齐全部模块文案与 relations；`continue-links.json` 的英文构建要求每个来源带 `labelEn`、每个目标带 `labelEn` 与 `sectionEn`。

## 目录结构

```text
.
├── .gitignore            # 忽略 sample/、.DS_Store、node_modules
├── README.md / README.zh-CN.md  # 英文（默认）/ 中文 README
├── LICENSE               # 文档、生成器与站点代码的 MIT 许可
├── CHANGELOG.md          # 文档自身变更记录
├── doc.config.json       # 站点元数据 + 模块清单（id / title / tagline / relations / demo / kind）+ en 英文覆盖
├── continue-links.json   # 演示/实验台/速查卡 ↔ 章节小节的「继续看」多对多映射（构建期解析校验）
├── package.json
├── build.mjs             # 零依赖生成器：front matter、单页全部视图、卡片/详细指令、校验
├── site/
│   ├── style.css         # 主题、单页视图、并排分栏、互动组件、打印
│   └── app.js            # 单页 hash 路由、位置记忆、搜索筛选、深链 + 12 个互动组件
├── content/
│   ├── 00-start.md       # 首页视图（layout: landing）
│   ├── 00-demo.md        # 上下文互动演示视图（layout: demo，含 :::widget）
│   ├── 00-lab.md         # 运行时实验台：后台任务、子代理、Shell（layout: lab，含 :::widget）
│   ├── 00-cheatsheet.md  # 独立速查卡视图（layout: cheatsheet，含 :::widget cheatsheet）
│   ├── context/          # 01-overview.md … 14-prompt-injection-cache.md
│   ├── session/          # 4 章：事件存储、Job/回退/Blob/KV、后台任务生命周期、会话全文搜索（FTS5）
│   ├── agent/ model/ extend/ config/   # agent 3 章（子代理）；model/extend/config 为 2/3/2 章
│   ├── api/              # 1 章 + 1 个可切换演示面板：Chat Completions、Responses、Messages、Gemini、Converse 等 API 协议兼容与差异
│   ├── tools/            # 3 章：工具注册、Shell/权限引擎、Shell 执行
│   ├── server/           # 6 章：HTTP API/SSE、客户端与自动化、PTY 与持久终端、ACP、TUI 架构、Desktop 架构
│   ├── versions/         # 版本差异：01-overview … 04-v2-6-4、06-v2-6-5 … 08-v2-6-7（以 git tag 为节点）+ 05-milestones 时间线
│   ├── reference/        # 参考手册：术语表 + 环境变量/路径 + CLI + HTTP API/SDK + 错误 + 故障排查 + 端到端请求追踪（7 章）
│   ├── security/         # 安全与隐私：信任边界 + 数据落盘/隐私（2 章）
│   ├── meta/01-maintenance.md  # 仅供维护者，不渲染进文档
│   └── en/               # 英文镜像：00-start.md、00-demo.md、00-lab.md、00-cheatsheet.md 与 12 个文档模块及维护指南的同名章节（content/en/<module>/NN-*.md）
└── docs/
    └── index.html        # 唯一构建产物（单页应用，提交入库）
```

## 范围、限制与归属

- **范围**：架构分析只覆盖 **OpenCode 2.0+**（1.x 及更早版本不在架构分析范围内）；正文事实对照 `opencode v2.6.7`（提交 `adc7011828`）。版本差异以 git tag 为分析节点、从 `v2.6.0` 起，只列与架构模块相关的变化（桌面端、性能、CI、站点与数据看板细节默认不逐条记录，除非用来解释架构边界）。`content/versions/05-milestones.md` 的发展时间线是历史附录，把前身、v0 与 v1 作为背景纳入视野。
- **定位**：这是一份**原理导向的架构说明书**，只配少量使用说明（速查卡、配置配方、参考手册）；刻意不写成安装或操作手册——安装方式与平台要求不在范围内，任务型操作步骤只保留在速查卡里。
- **可验证性**：`node build.mjs` 会校验中英标题结构一致、章节 `source:` 与 `doc.config.json` 对齐、每个技术模块章节都有「源码索引 / Source Index」小节、`json` / `jsonc` 代码块语法、`open:` 链接、继续看映射与标题锚点。配置片段与代码示例只做语法校验与源码对照，不在 CI 中对真实 OpenCode 服务执行。
- **归属与许可**：这是**非官方文档**；OpenCode 是独立项目，由其作者维护并采用 MIT 许可（见其上游 `LICENSE`）。项目名称与商标归各自所有者。`sample/opencode/` 下的本地对照源码已在 `.gitignore` 中忽略，不随本仓库分发。文档内容、生成器与站点代码采用 [`LICENSE`](LICENSE) 中的 MIT 许可。

## 长期维护

- **对照源码更新后**：按 [`content/meta/01-maintenance.md`](content/meta/01-maintenance.md) 的同步流程操作——拉取 tag，以 `doc.config.json` 记录的 tag 为起点逐个对比新 tag（`git diff <旧tag> <新tag>`），在 `content/versions/` 按 tag 记录与架构模块相关的差异与新增功能，按模块核对清单更新受影响章节，更新 `doc.config.json` 的 `source.version`、`source.commit`、`source.tag`、`docVersion`、`updated`，在 `CHANGELOG.md` 记录，最后 `node build.mjs` 并提交。
- **新增章节**：在对应 `content/<module>/` 下按序号命名（如 `03-xxx.md`），补齐 front matter（`level`、`minutes`、`summary`、`tags`、`questions`，技术模块还需 `source: OpenCode v2.6.7 (adc7011828)` 且与 `doc.config.json` 对齐）；每个 `##` 小节用简洁的 `:::card` 摘要卡片 + 默认折叠的 `:::detail` 承载源码级内容；结尾包含「源码索引 / Source Index」H2 小节；并在 `content/en/<module>/` 写**同名**英文译文（标题层级与 `:::card` / `:::detail` 指令序列均与中文一致，`level` 写 `beginner` / `advanced` / `deep`）；构建器校验编号连续、双语标题与指令结构、源码元数据与 JSONC 代码块语法。
- **新增模块**：在 `content/<id>/` 写 `01-*.md…`（并在 `content/en/<id>/` 写英文镜像），把模块元数据加入 `doc.config.json` 的 `modules`（`relations` 可互相引用），并在 `en.modules` 补齐英文文案与关系说明。
- **新增互动组件**：在 `content/00-demo.md` / `content/00-lab.md`（或模块章节，如 API 章节）与英文镜像的相同位置写 `:::widget <name>`，在 `build.mjs` 的 `WIDGETS` 白名单（`LAB_WIDGETS` 决定继续看反链指向实验台）和 `site/app.js` 中实现（中英文文案分别放进 `I18N.zh` / `I18N.en`），需要时在 `continue-links.json` 登记「继续看」来源（英文目标补 `labelEn` / `sectionEn`）。
- **双语同步**：英文源与中文源在文件名、标题层级、`:::card` / `:::detail` 指令布局、`:::widget` 位置上必须一致；模块文案在 `doc.config.json` 的 `en` 块；`continue-links.json` 每个来源带 `labelEn`、每个目标带 `sectionEn` 与 `labelEn`。
- **Markdown 子集**：标题、段落、列表、表格、引用块、围栏代码块、分隔线、行内格式化、`open:<slug>|<小节片段>` 深链，以及卡片优先章节使用的 `:::card [标题]` / `:::detail [标题]`（不可嵌套，以单独一行 `:::` 结束）；不支持原始 HTML。
- **可复现构建**：生成产物不写入当前时间，`--check` 可在 CI 中防止忘记重建页面。
