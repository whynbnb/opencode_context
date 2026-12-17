# OpenCode 2.x 架构全景 · 交互式文档

长期迭代的静态文档项目：用**交互式 HTML 页面**（由 Markdown 源生成）按模块说明 **OpenCode 2.0+** 的架构。上下文机制只是其中一个模块，其余方面各自成页、相互链接。

- 生成入口：模块首页 **[`docs/index.html`](docs/index.html)**（直接双击用浏览器打开即可，无外部依赖、无需网络）。
- 只覆盖 **2.0+ 架构**；1.0 及更早版本不在范围内。
- 当前对照源码：`opencode v2.6.0`（提交 `853d4fed00`），位于本地 `sample/opencode/`，已在 `.gitignore` 中忽略，不随本仓库分发。

## 模块地图

| # | 模块 | 页面 | 内容 |
| --- | --- | --- | --- |
| 01 | 上下文机制 | [`docs/context.html`](docs/context.html) + 互动演示 [`docs/demo.html`](docs/demo.html) | 12 章：请求解剖、消息投影、执行生命周期、指令系统、工具输出与媒体、度量预算、总结式压缩、后台/原生压缩、缓存与 Provider 适配、配置与可观测性、速查参考；6 个互动组件 |
| 02 | 会话与存储 | [`docs/session.html`](docs/session.html) | 持久事件与事务内投影、会话表、Inbox、Job 后台任务、Undo/Redo 回退、内容寻址 Blob、KV 与数据保留 |
| 03 | 代理与技能 | [`docs/agent.html`](docs/agent.html) | Agent 字段与内置角色、配置/Markdown 加载与权限合并、斜杠命令模板、SKILL.md 技能、子代理派发与回报 |
| 04 | 工具与权限 | [`docs/tools.html`](docs/tools.html) | 工具注册/执行管线/模型策略快照、内置工具、Code Mode、Shell 命令解析、权限规则层叠、审批与保存授权、外部目录/密钥保护、托管策略 |
| 05 | 模型与 Provider | [`docs/model.html`](docs/model.html) | Provider 接入包与内置插件、models.dev 目录、模型 Ref/变体、凭据/OAuth/身份、@opencode/ai 协议适配、错误分类与重试 |
| 06 | 配置与扩展 | [`docs/extend.html`](docs/extend.html) | 配置发现与层叠、JSONC 变量替换、归一化迁移、热重载、Flags、插件来源与钩子域、内置插件、MCP 生命周期与连接池、Formatter |
| 07 | 服务与客户端 | [`docs/server.html`](docs/server.html) | 依赖分层、Effect HttpApi 与 OpenAPI/客户端生成、鉴权/配对/服务发现、`/api/event` SSE、CLI/TUI/Desktop、远程机器、worktree、自动化 |
| M | 文档维护 | [`docs/meta.html`](docs/meta.html) | 仓库结构、构建校验、新增模块/章节/组件、跨模块 `open:` 链接、继续看映射、源码同步清单 |

模块之间通过 `doc.config.json` 的 `relations` 建立有向关系（首页展示关系表、模块页显示「相关模块」），正文用 `open:<章节 slug>|<小节片段>` 跨模块引用，不把内容堆在同一页。

## 阅读方式

1. **模块首页**：模块卡片网格、模块关系表与上下文演示入口；搜索框按标题/摘要/标签/问题/小节标题过滤模块。
2. **模块页**：每章与小节**全部直接展开、不再折叠**；左侧粘性章节目录随滚动高亮，支持难度筛选与搜索；「本章回答」列出本章解决的问题。
3. **上下文互动演示**（`demo.html`，独立页面）：五步流水线、窗口预算计算器、压缩模拟器、前缀与撤销、子代理、按问题找答案；可与 `context.html` 并排摆放、来回切换。
4. **命名窗口复用**：每个页面有稳定的 `window.name`（`opencode-doc-hub` / `opencode-doc-demo` / `opencode-doc-module-<id>`），跨页链接带对应 `target`，重复点击复用同一标签/窗口，不会越点越多；演示页「并排阅读」在屏幕右侧打开上下文模块页。
5. **滚动位置记忆**：各页面用 `sessionStorage["opencode-context-doc-scroll:<page>"]` 记住位置，刷新/返回后恢复（带 hash 的深链优先）。
6. **继续看**：演示组件里的「继续看」按 `continue-links.json` 多对多映射直达 `context.html#…` 小节，被引用小节末尾有「演示里提到」可切回 `demo.html#widget-…`。
7. **打印**：模块页整页打印（全部已展开）；演示页打印前自动展开组件内折叠细节。

## 构建

需要 Node 18+，**无第三方依赖**：

```bash
node build.mjs           # 重新生成 docs/index.html、docs/demo.html 与 8 个模块页
node build.mjs --check   # 校验所有生成产物是否都与 content/ 同步
```

`npm run build` 与 `npm run check` 是同一命令的别名。修改 `content/`、`doc.config.json`、`site/style.css`、`site/app.js`、`continue-links.json` 后请重新构建并提交 `docs/*.html`。

## 目录结构

```text
.
├── .gitignore            # 忽略 sample/、.DS_Store、node_modules
├── README.md
├── CHANGELOG.md          # 文档自身变更记录
├── doc.config.json       # 站点元数据 + 模块清单（id / title / tagline / relations / demo / kind）
├── continue-links.json   # 演示 ↔ 上下文小节的「继续看」多对多映射（构建期解析校验）
├── package.json
├── build.mjs             # 零依赖生成器：front matter、首页、演示页、模块页、校验
├── site/
│   ├── style.css
│   └── app.js            # 页面级逻辑（命名窗口、位置记忆、搜索筛选、深链）+ 6 个互动组件
├── content/
│   ├── 00-start.md       # 模块首页（layout: landing）
│   ├── 00-demo.md        # 上下文互动演示（layout: demo，含 :::widget）
│   ├── context/          # 01-overview.md … 12-reference.md
│   ├── session/ agent/ tools/ model/ extend/ server/   # 各 2 章
│   └── meta/01-maintenance.md
└── docs/
    ├── index.html        # 模块首页
    ├── demo.html         # 上下文互动演示
    ├── context.html session.html agent.html tools.html model.html extend.html server.html meta.html
```

## 长期维护

- **对照源码更新后**：按 [`content/meta/01-maintenance.md`](content/meta/01-maintenance.md) 的同步流程操作——查看 `sample/opencode` 从 `doc.config.json` 记录的 `commit` 到新版本的差异，按模块核对清单更新受影响章节，更新 `doc.config.json` 的 `source.version`、`source.commit`、`docVersion`、`updated`，在 `CHANGELOG.md` 记录，最后 `node build.mjs` 并提交。
- **新增章节**：在对应 `content/<module>/` 下按序号命名（如 `03-xxx.md`），补齐 front matter（`level`、`minutes`、`summary`、`tags`、`questions`）；构建器校验编号连续。
- **新增模块**：在 `content/<id>/` 写 `01-*.md…`，并把模块元数据加入 `doc.config.json` 的 `modules`（`relations` 可互相引用）。
- **新增互动组件**：在 `content/00-demo.md` 写 `:::widget <name>`，在 `build.mjs` 的 `WIDGETS` 白名单和 `site/app.js` 中实现，并在 `continue-links.json` 登记「继续看」来源。
- **Markdown 子集**：标题、段落、列表、表格、引用块、围栏代码块、分隔线、行内格式化、`open:<slug>|<小节片段>` 深链；不支持原始 HTML。
- **可复现构建**：生成产物不写入当前时间，`--check` 可在 CI 中防止忘记重建页面。
