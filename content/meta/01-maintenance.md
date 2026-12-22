---
level: 入门
minutes: 5
summary: 多模块仓库结构、构建校验、新增模块与源码同步流程。
tags: [维护, 构建, 贡献, 模块]
questions:
  - 如何更新这份文档？
  - 如何新增一个模块、章节或交互组件？
  - 源码升级后要核对哪些符号与常量？
  - 跨模块链接、单页路由与滚动记忆是怎么实现的？
---
# 文档维护指南（长期迭代）

> 本仓库是长期维护的 OpenCode 2.x **多模块交互式架构文档**。`sample/opencode` 仅作为本地对照源码（已在 `.gitignore` 中忽略），文档正文、生成器、交互脚本与构建产物都在版本控制中。

## 1. 仓库结构

```text
.
├── .gitignore                # 忽略 sample/（本地对照源码）、node_modules、.DS_Store
├── README.md / README.zh-CN.md  # 英文（默认）/ 中文 README
├── CHANGELOG.md              # 文档自身的变更记录
├── doc.config.json           # 站点元数据 + 模块清单（title / tagline / relations / kind / demo …）+ en 英文覆盖
├── continue-links.json       # 演示/实验台/速查卡 ↔ 章节小节的多对多「继续看」映射（构建期解析校验）
├── package.json              # scripts: build / check
├── build.mjs                 # 零依赖生成器（Markdown → 单页 docs/index.html）
├── site/
│   ├── style.css             # 浅色/深色主题、单页视图、并排分栏、14 个互动组件、打印
│   └── app.js                # 单页路由（hash → 视图）/ 位置记忆 / 搜索筛选 / 深链 / 中英切换 + 14 个互动组件
├── content/                  # 中文源（默认语言）
│   ├── 00-start.md           # 模块首页（layout: landing）
│   ├── 00-demo.md            # 上下文机制互动演示视图（layout: demo，含 :::widget 指令）
│   ├── 00-lab.md             # 运行时实验台：后台任务、子代理、Shell（layout: lab，含 :::widget 指令）
│   ├── 00-cheatsheet.md      # 独立速查卡视图（layout: cheatsheet，含 :::widget cheatsheet）
│   ├── context/              # 模块：上下文机制（01-overview … 14-prompt-injection-cache）
│   ├── session/              # 模块：会话与存储（事件投影、Job 生命周期/通知/恢复、回退/Blob/KV/保留、会话全文搜索/FTS5）
│   ├── agent/                # 模块：代理与技能（Agent、Commands/Skills、子代理派发/周期/回报）
│   ├── tools/                # 模块：工具与权限（工具注册、Shell 与权限引擎、Shell 执行/后台化/输出）
│   ├── model/                # 模块：模型与 Provider
│   ├── api/                  # 模块：API 协议兼容（Chat Completions、Responses、Messages、Gemini、Converse 等线协议差异与实现路线）
│   ├── extend/               # 模块：配置与扩展
│   ├── config/               # 模块：配置手册（可配置项全景 + 配方）
│   ├── server/               # 模块：服务与客户端（HTTP API/SSE、客户端与自动化、PTY 与持久终端、ACP、TUI、Desktop）
│   ├── versions/             # 模块：版本差异（以 git tag 为节点，从 v2.6.0 起的逐版差异与新功能；01-overview、02/03/04、06/07/08 版本章节与 05-milestones 时间线）
│   ├── reference/            # 模块：参考手册（术语表、环境变量与路径、CLI、HTTP API/SDK、错误、故障排查）
│   ├── security/             # 模块：安全与隐私（信任边界与访问控制、数据落盘与隐私）
│   ├── meta/                 # 模块：文档维护（kind: meta，仅保留在仓库并参与校验，不渲染进公开文档）
│   └── en/                   # 英文镜像：00-start.md、00-demo.md、00-lab.md、00-cheatsheet.md 与各模块同名 NN-*.md（标题结构须与中文一致）
└── docs/
    └── index.html            # 单页应用：中文视图 + 英文 <template> + #doc-data 都在这一个 HTML 里
```

## 2. 单页模型与路由

整个站点只有一个 HTML 文档，所有视图静态渲染在 `docs/index.html` 的 `<section class="spa-view">` 中，由 `site/app.js` 按 hash 路由切换显示，**不打开新标签/新文档**：

| hash 路由 | 视图 | 说明 |
| --- | --- | --- |
| `#/hub`（或空 hash） | `hub` | 卡片式落地页 + 模块卡片网格 + 关系表 + 演示入口；搜索框过滤模块卡片 |
| `#/demo` | `demo` | 上下文互动演示：4 句要点、6 个互动组件、按问题入口、context 章节卡片目录 |
| `#/lab` | `lab` | 运行时实验台：4 个教学模拟组件（联动剧本、Job 生命周期、Shell 沙盘、子代理编排台），各自「继续看」直达细化章节小节 |
| `#/cheatsheet` | `cheatsheet` | 独立速查卡（不混入模块章节）：三步上手 + 4 组 15 张主题卡片（`:::widget cheatsheet`），每张卡片底部用「继续看」直达详细章节小节；搜索框过滤主题卡片 |
| `#/m/<module>` | `module` | 左侧粘性目录 + 章节直接展开（默认卡片摘要，`:::detail` 折叠由「详细」按钮展开）；带难度筛选与搜索 |
| `#/split` | `split` | 同页左右并排阅读：左 `demo`、右 `module-context`，各自独立滚动 |

- 路由后缀可带视图内锚点：`#/m/context/ch-05-instructions`、`#/m/context/h-d7218c57`、`#/demo/widget-pipeline`、`#/lab/widget-runtimeflow`、`#/cheatsheet/cheat-agents`、`#/hub/modules`；尾部多余的 `/` 会被忽略并规范化。
- **旧式纯锚点兼容**：`#ch-…`、`#h-…`、`#widget-…`、`#chapters`、`#modules` 等不带 `/` 的 hash 会按"元素属于哪个 `.spa-view`"映射到对应视图与锚点，并 `replaceState` 成规范路由；未知模块（如 `#/m/nope`）回退到首页时也会把 URL 规范化成 `#/hub`。
- **导航**：全局点击拦截 `a[href^="#"]` → `history.pushState` + `applyRoute()`；`popstate` / `hashchange` 处理浏览器前进后退与手动改 hash。同视图切换锚点平滑滚动（距离超过 2.5 个视口高度时改为即时定位），切换视图/深链一律即时定位；顶部导航高亮随路由更新（首页的 `#/hub/modules` 高亮「模块」）。
- **视图状态**：`body[data-page]` 取 `hub` / `demo` / `lab` / `module` / `split`，模块视图带 `body[data-module]`；只有当前视图的 `.spa-view` 不带 `hidden`。
- **滚动位置记忆**：`sessionStorage["opencode-context-doc-scroll:<key>"]`，key 为 `hub`、`demo`、`lab`、`module-<id>`（并排时是 `demo` 与 `module-context` 两个滚动容器）；离开视图前保存，回到无锚点的视图时恢复；并排的两栏刷新后各自恢复 `scrollTop`。此外，`pushState` 前会把当前滚动位置写入当前历史条目的 `history.state.scroll`，因此同一视图内跳转锚点后按浏览器后退能回到跳转前的阅读位置。
- **阅读进度与续读**：`localStorage["opencode-context-doc-progress"]` 保存 `{ read: { [chapterSlug]: timestamp }, last: { module, slug, href, ts } }`；章节滚动越过末尾或点击 `.read-toggle` 时标为已读，模块卡片/头部、目录项、章节卡片与首页徽标由 `refreshProgressUI()` 同步；首页 `#resume-link` 指向最近访问的章节/小节。语言切换会重建视图 DOM，`applyChrome()` 随后重新应用进度状态。
- **本节目录**：每章 `<details class="chapter-outline">` 由构建期按 H2 小节生成，链接复用 `#/m/<module>/<sectionId>` 深链；默认折叠，不参与 `:::card`/`:::detail` 校验。
- **中英文切换**：顶栏 `#lang-toggle` 在中文与 English 之间切换，选择存入 `localStorage["opencode-context-doc-lang"]`。默认语言（中文）视图直接渲染在 DOM 中；`docs/index.html` 末尾用 `<template data-lang="en" data-view-key="…">` 内嵌英文视图，切换时 `swapViewsForLanguage()` 就地替换各 `.spa-view` 的 `innerHTML` 并重新初始化组件（不重新加载页面、不改 hash）；当前锚点与滚动位置（并排时两栏各自的 `scrollTop`）保持不变。`<html lang>`、标题、导航、搜索占位、分栏条与控件 aria 文案随 `I18N[lang]` 更新；首屏若存了英文，head 内联脚本先隐藏 body（`.lang-pending`），切换完成即移除。
- **并排阅读**：演示页 `#side-by-side-btn` 与上下文模块页的「并排阅读」链接都导航到 `#/split`；`body[data-page="split"]` 时 `.spa-main` 变成两列 grid，两个 `.spa-view` 成为独立滚动容器；在并排中点左侧「继续看」只在右栏定位，点右栏「演示里提到」只在左栏定位，不改变路由；`#exit-split-btn` 回到 `#/demo`。窄屏（≤820px）自动改为上下两行。
- 顶部固定栏（品牌、导航高亮、全站搜索按钮 `Ctrl/⌘+K`、当前视图过滤框 `/`、主题切换、快捷键帮助 `?`、打印）、阅读进度条、回到顶部、代码块复制、小节标题右侧的「复制本节链接」按钮（`.anchor-copy`，由 `site/app.js` 读取相邻 `a.anchor` 的规范路由拼成绝对 URL）、打印前自动展开 `<details>`（演示组件内部仍可能有折叠细节）；并排模式与 `#/lab` 视图下当前视图过滤框禁用、失焦（实验台没有可筛选卡片），进度条/回到顶部/难度筛选在并排模式隐藏。
- **快捷键与帮助面板**：`?` 打开 `#shortcut-help` 面板（`Esc` 或点击遮罩关闭）；`t` 切换主题；全局快捷键处理会跳过输入框聚焦与浮层打开状态。
- **问题索引、阅读路径与翻章**：首页 `#questions` 由构建期按模块分组生成所有章节的 `questions`（`<details>` 折叠，链接直达章节卡片）；`00-start.md` 手写角色化「阅读路径」表；构建期为每章在 `/doc-sections` 之后追加 `.chapter-nav`（全站章节顺序的上一章/下一章，带 `data-chapter-nav`）；`site/app.js` 的键盘监听在模块视图按 `[` / `]` 跳转上一章/下一章（输入框聚焦或搜索浮层打开时忽略）。
- **全站搜索**：#global-search-open 按钮或 Ctrl/⌘+K 打开 `#global-search` 浮层，在 `site/app.js` 里直接从当前语言的已渲染 `.spa-view[data-view="module"]` DOM 构建索引（每章一条概览 + 每个 `.doc-section` 一条，记录模块、章节、小节标题、锚点与 `.section-body` 文本），不额外写入 `docs/index.html`；语言切换时清空 `gsIndexCache` 并按新 DOM 重建。查询按空格拆词做 AND 匹配，按标题命中权重排序，取前 40 条渲染带 `<mark>` 的片段；`↑/↓` 选择、`Enter` 调用 `navigateHref()` 在当前页面跳到 `#/m/<module>/<anchor>`、`Esc` 关闭。旁边的 `#chapter-search`（`/` 聚焦）仍只过滤当前视图的卡片与本地目录。

## 3. 构建与预览

```bash
# 重新生成单页 docs/index.html（零依赖，需要 Node 18+）
node build.mjs          # 或 npm run build

# 校验 docs/index.html 是否与内容同步（CI 可用）
node build.mjs --check
```

生成器会校验并在失败时报出 `文件:行号`：

- 根目录只允许 `00-start.md`（`layout: landing`，恰有一个）、`00-demo.md`（`layout: demo`，恰有一个）、`00-lab.md`（`layout: lab`，恰有一个）与 `00-cheatsheet.md`（`layout: cheatsheet`，恰有一个）；其他内容必须放在 `doc.config.json` 的 `modules[].id` 对应目录中；
- 每个模块目录至少一章，文件匹配 `NN-name.md` 且编号从 `01` 连续；章节 slug 全局唯一（`context` 模块保留 `<NN-name>` 旧 slug 以兼容既有锚点，其余模块为 `<module>-<NN-name>`）；
- 全部视图（hub、cheatsheet、demo、lab、各模块）与 `#doc-data` 一起写入 `docs/index.html`，构建产物只有这一个文件；
- `doc.config.json` 中模块 `id` 唯一且合法、`relations` 引用的模块存在、最多一个模块声明 `"demo": true`；
- 每个文件以 `# 一级标题` 开头；front matter 语法合法；围栏代码块成对；表格列数一致；
- `:::widget <name>` 可出现在 `layout: demo` / `lab` / `cheatsheet` 的文件，或任意模块章节中（位于导语、章节头或小节正文，不可嵌套于 `:::card` / `:::detail`），且 `name` 在 `build.mjs` 的 `WIDGETS` 白名单内；`LAB_WIDGETS`（`runtimeflow` / `jobflow` / `shelllab` / `subagentlab`）决定「继续看」反链指向 `#/lab/widget-…`；API 章节的三个演示 `apiprotocol` / `apiroute` / `apicompat` 属于模块内嵌组件，不参与 `continue-links.json`；
- `:::timeline` 只能出现在模块章节中，每项一行 `- 日期 | 阶段 | 标题 | 说明`，以单独一行 `:::` 结束，用于渲染 `.milestone-timeline` 时间线；
- `:::card [标题]` 与 `:::detail [标题]` 仅用于模块章节与首页 landing，不可嵌套；`:::card` 内只允许段落与列表（不允许标题、代码块、表格、引用块、分隔线），`:::detail` 内允许段落/列表/表格/代码块/引用块及 `###` 以下标题（不允许 `##` 与 `:::timeline`）；每个块必须以单独一行 `:::` 结束且非空；中英文同章的 `card` / `detail` 指令序列必须完全一致；
- 其他 `:::` 指令报错；`open:` 链接指向的章节与小节标题必须存在；
- `continue-links.json` 的来源 id 形如 `<widget>.<name>`，目标章节（context 模块）与小节片段必须存在，同一来源内不重复指向同一锚点；
- 技术模块每章的 front matter 必须声明 `source:` 且包含 `doc.config.json` 的 `source.version` 与 `source.commit` 前 10 位（章节头显示为源码徽标）；每章必须包含标题匹配 `源码索引` / `Source Index` 的 H2 小节（`meta` 模块豁免）；
- 所有标记为 `json` / `jsonc` 的围栏代码块会按 JSONC 规则（去 `//`、`/* */` 注释与尾逗号）做 `JSON.parse` 语法校验，非法即报 `文件:行号` 失败；
- **双语校验**：`content/en/` 必须镜像中文的根文件与每章文件名；英文 front matter 的 `level` 取 `beginner` / `advanced` / `deep`；英文每篇的标题层级序列必须与中文完全一致（英文按出现顺序复用中文标题锚点 id，切换语言后深链不变）；`doc.config.json` 的 `en` 必须为每个模块提供 title / tagline / description / tags 与全部 relations 文案；`continue-links.json` 的英文构建要求每个来源带 `labelEn`、每个目标带 `labelEn` 与 `sectionEn`，且 `sectionEn` 必须命中英文标题。

## 4. 内容模型

### 4.1 模块配置（`doc.config.json`）

```jsonc
{
  "modules": [
    {
      "id": "session",
      "title": "会话与存储",
      "eyebrow": "Module 02 · Session",
      "tagline": "一句话说明模块价值",
      "description": "模块视图首屏的完整导语。",
      "tags": ["事件溯源", "SQLite", "回退"],
      "relations": [
        { "module": "context", "note": "历史边界与 checkpoint 落在 session_message 表" }
      ]
    }
    // … meta 模块加 "kind": "meta"（仅参与校验，不渲染进公开文档）
    // context 模块加 "demo": true（仅作为"有演示视图"的布尔标记）
  ]
}
```

- 模块卡片、`docData.modules`、模块视图 hero、相关模块与首页关系表全部由这份配置生成；
- `relations` 是**有向**的：想双向展示就在两边都写；`note` 说明两个模块在哪里交叉；
- **英文覆盖**：顶层 `en` 对象提供 `title` / `description` 与 `modules.<id>` 的 `title` / `eyebrow` / `tagline` / `description` / `tags` / `relations.<module>` 文案；中文仍是基准字段，缺任一英文字段构建失败。

### 4.2 Front matter（章节）

```yaml
---
level: 入门 | 进阶 | 深入     # 徽标与难度筛选
minutes: 6                  # 预计阅读分钟数
summary: 一句话摘要…         # 卡片 / 章节头 / 搜索结果，必须能独立说明本章价值
tags: [关键词, 关键词]
questions:                   # 本章回答的问题；演示页「按问题找答案」取 context 模块的问题
  - 问题一？
source: OpenCode v2.6.7 (adc7011828)   # 技术模块必填，随 doc.config.json 的 source 更新
---
```

`questions` 会进入 `#doc-data` 并用于演示页的场景入口与章节页「本章回答」标签。`content/en/` 的英文 front matter 字段相同，`level` 写 `beginner` / `advanced` / `deep`（构建器统一归一化，界面标签随语言显示为 入门/进阶/深入 或 Beginner/Advanced/Deep dive）。

### 4.3 章节渲染（卡片优先 + 详细折叠）

- 章节正文以卡片式分段信息为主：`:::card 标题` … `:::` 渲染为 `.info-card`（相邻卡片自动合并为 `.card-grid`），默认只展示摘要；`:::detail 标题` … `:::` 渲染为 `<details class="section-detail">`，默认折叠，`<summary>` 里是本地化的「详细 / Details」按钮；每个章节头部的「展开全部详细」可批量展开/收起本章所有 `:::detail`；
- 第一个 `# ` 是章节标题；每个 `## ` 渲染为 `<section class="doc-section" id="h-…">`，`###` / `####` 在所属小节内部；
- 模块视图里每章是 `<article class="chapter-doc" id="ch-<slug>">`，章节编号是模块内序号（`01`、`02`…）；
- 标题锚点 id 由中文源决定：`h-` + `sha1(章节 slug + "\0" + 标题文本)` 前 8 位；章节 id 为 `ch-<slug>`；英文译文按标题出现顺序复用同一组 id（不按英文文本重新哈希），因此两种语言的锚点、章节 id 与深链完全一致；anchor 不随章节顺序变化，但改 slug（文件名）会变；
- 左侧目录、筛选条、导语、「本章回答」、「演示里提到」均由生成器自动生成。

### 4.4 首页与演示页 Markdown

- `content/00-start.md`：`layout: landing`，`tagline` 进首页 hero；正文渲染在模块卡片之前；生成器随后自动追加模块网格、关系表与演示入口；
- `content/00-demo.md`：`layout: demo`，`title` / `tagline` 进演示视图 hero；用单独一行 `:::widget <name>` 嵌入互动组件（白名单：`pipeline`、`budget`、`compaction`、`prefix`、`subagent`、`scenarios`）；生成器随后自动追加 context 章节卡片目录；
- `content/00-lab.md`：`layout: lab`，`title` / `tagline` 进实验台 hero；用 `:::widget <name>` 嵌入 `runtimeflow`、`jobflow`、`shelllab`、`subagentlab`（教学模拟，不执行真实命令），组件中调用 `continueHtml("<widget>.<name>")` 附「继续看」，不需要自动追加章节目录；
- `content/00-cheatsheet.md`：`layout: cheatsheet`，`title` / `tagline` 进速查卡 hero；正文是手写的三步上手与使用说明，`:::widget cheatsheet` 渲染 `I18N[lang].cheatsheet` 里的 4 组 15 张主题卡片（每张卡片以 `continueHtml("cheatsheet.<topic>")` 附「继续看」）；速查卡是独立视图，不进模块地图、不进 `doc.config.json` 的 `modules`；
- 模块章节（如 `content/api/01-api-compatibility.md`）可在章节导语或小节中写 `:::widget <name>` 嵌入可视化演示；widget 渲染在 `.chapter-lead` / `.section-body` 内，隐藏视图时也会随语言切换重建 DOM 并由 `initWidgets()` 重新初始化，打印时由 CSS 隐藏；
- 英文对应文件为 `content/en/00-start.md`、`content/en/00-demo.md`、`content/en/00-lab.md` 与 `content/en/00-cheatsheet.md`，标题层级须与中文一致，`:::widget` 指令同名同位。

### 4.5 链接、深链与 `open:` 语法

- **视图内锚点**：`revealId()` 处理 `#ch-…` / `#h-…` / `#widget-…`——若目标被筛选隐藏先清空筛选，逐层打开祖先 `<details>`，再滚动；点击平滑滚动（超长距离即时），切换视图与深链即时定位（`behavior: "instant"`）；
- **路由链接**：生成器用 `routeHub(anchor)` / `routeDemo(anchor)` / `routeModule(module, anchor)` 输出 `#/hub/…`、`#/demo/…`、`#/m/<module>/…`；所有内部链接都没有 `target`，由 SPA 点击拦截在当前页切换。Markdown 正文不需要手写路由，`open:` 语法由构建期解析并跨模块定位：

```markdown
[看看触发条件](open:09-compaction-summary|触发与总控)        # → #/m/context/h-…
[查看会话表](open:session-01-event-store|投影后的会话表)     # → #/m/session/h-…
[工具有哪些](open:tools-01-tool-registry)                 # → #/m/tools/ch-tools-01-tool-registry
```

  `open:<slug>` 解析为 `ch-<slug>`；`open:<slug>|<小节标题片段>` 在该章 `toc` 中按包含匹配找锚点（找不到构建失败）；无论同模块还是跨模块都解析为 `#/m/<module>/<anchor>`，由 SPA 路由切换/滚动。

### 4.6 「继续看」与反向链接（`continue-links.json`）

- 演示组件与速查卡里的「继续看」集中登记在 `continue-links.json`，来源 id 为 `<widget>.<name>`，目标为章节 slug + 可选小节片段；构建器解析成 `#/m/<module>/<anchor>`，写入 `#doc-data.continueLinks`；
- 多对多：一个来源可指向多处，多个来源可指向同一处；被命中的小节末尾自动追加 `.continue-from`（`data-kind="demo"` 为「演示里提到」，链接到 `#/demo/widget-<widget>`；`data-kind="lab"` 为「运行时演示里」，链接到 `#/lab/widget-<widget>`；`data-kind="cheatsheet"` 为「速查卡提到」，链接到 `#/cheatsheet/cheat-<name>`）；
- 新增演示细节时：在 `continue-links.json` 增加来源/目标，组件里调用 `continueHtml("<widget>.<name>")`；
- **英文映射**：每个来源带 `labelEn`，每个目标在中文 `section` 旁写 `sectionEn`（在英文标题中按包含匹配）并带 `labelEn`；英文构建缺少这些字段会直接失败；
- 校验：未知章节/小节、空 `targets`、重复目标、非法来源 id 均导致构建失败。

### 4.7 Markdown 子集

支持：`#`–`####` 标题、段落、无序/有序列表（最多两层缩进）、表格（行内代码里的 `|` 安全，也支持 `\|`）、引用块（多段、可含简单列表）、围栏代码块（零依赖高亮：`ts/tsx/js/jsx`、`json/jsonc`、`yaml`、`bash/sh`、`sql`、`md/markdown`，token 类为 `tok-*`，配色在 `site/style.css` 的 `--tok-*` 变量）、分隔线、行内代码/加粗/斜体/删除线/链接，以及 `open:`、`:::widget`（demo / lab / cheatsheet 布局与模块章节）、`:::timeline`（`- 日期 | 阶段 | 标题 | 说明`，仅模块章节）、`:::card` 与 `:::detail`（卡片摘要 + 可折叠详细；仅模块章节与 landing，不可嵌套）。**不支持原始 HTML**（会被转义）。

## 5. 交互组件约定

十四个组件位于 `site/app.js`（六个在上下文演示视图，四个在运行时实验台 `#/lab`，三个在 API 协议兼容模块章节内嵌，`cheatsheet` 在独立速查卡视图；均为 `[data-widget]` 容器）：

| 组件 | 容器 | 初始化 | 说明 |
| --- | --- | --- | --- |
| 五步流水线 | `[data-widget="pipeline"]` | `initPipeline()` | 输入 → 装配 → 度量 → 压缩 → 调用恢复；每阶段含一句话、`continueHtml("pipeline.<key>")` 与「细节与源码」折叠 |
| 预算计算器 | `[data-widget="budget"]` | `initBudget()` | 教学简化复刻 `calculateCeiling` / `outputLimit` / `summaryRoom`；主面板 + 「公式与 overflow 收缩」折叠条 |
| 压缩模拟器 | `[data-widget="compaction"]` | `initCompaction()` | 发送对话（+15k）、动态预计算线、held 摘要换入 / 前台 summarize、手动 `/compact`、overflow 85% 收缩 |
| 前缀与撤销 | `[data-widget="prefix"]` | `initPrefix()` | 「前缀机制」与「Undo / Redo 的影响」两个标签页 |
| 子代理 | `[data-widget="subagent"]` | `initSubagent()` | 父子两栏：派生子会话、子代理独立 Step、空闲回报、父会话压缩保留 `<subagents>` |
| 按问题进入 | `[data-widget="scenarios"]` | `initScenarios()` | 从 `#doc-data.chapters` 里 **module === "context"** 的章节 `questions` 生成链接，默认显示前 6 个 |
| 联动剧本 | `[data-widget="runtimeflow"]` | `initRuntimeFlow()` | 运行时实验台：6 步联动父会话 → 子代理 → 子会话后台 Shell → 两次回报与两次唤醒；分栏状态机 + 步骤轨 + 「继续看」 |
| Job 生命周期 | `[data-widget="jobflow"]` | `initJobFlow()` | 运行时实验台：后台命令的面板（start → 运行 → 结算 → 通知/唤醒）、`wait()` 分支、服务重启恢复与 job 行生命周期；教学模拟不执行命令 |
| Shell 沙盘 | `[data-widget="shelllab"]` | `initShellLab()` | 运行时实验台：6 条预设命令，解析 → 逐个权限决策（once/always/reject）→ 非交互执行 → 输出截断/转后台；展示环境默认值、输出文件与保留 |
| 子代理编排台 | `[data-widget="subagentlab"]` | `initSubagentLab()` | 运行时实验台：派生子代理、子会话后台 Shell、`subagent_join` 开关、running/completed 报告、父会话压缩 `<subagents>` 块与同 sessionID 续聊 |
| 速查卡 | `[data-widget="cheatsheet"]` | `initCheatsheet()` | 只存在于速查卡视图；从 `I18N[lang].cheatsheet.groups` 渲染分组主题卡片（支持行内反引号代码），每张卡片用 `continueHtml("cheatsheet.<id>")` 附「继续看」；卡片带 `data-card` / `data-search`，搜索框可过滤主题 |
| 多协议线格式 | `[data-widget="apiprotocol"]` | `initApiProtocol()` | API 章节顶部：左列公共 LLMRequest（system/user/assistant+tool/tool），右列按 Chat Completions / Responses / Messages / Gemini / Converse 切换编码后的字段形态，下方列出流式事件轨与关键差异 |
| 模型选路 | `[data-widget="apiroute"]` | `initApiRoute()` | API 章节顶部：四层流程条（Model.Ref → 选 API → Protocol → Api 部署）+ 8 个 Provider/模型/包入口预设，展示 catalog 分组、recommended_api、首个语言 API、包入口强制等选路规则与最终 URL/鉴权 |
| 兼容开关面板 | `[data-widget="apicompat"]` | `initApiCompat()` | API 章节顶部：拨动 `maxTokensField` / `reasoningField` / `streamUsage` / `requireAssistantAfterTool` / `cacheFormat`，右侧实时预览 OpenAI-compatible 请求体与高亮字段 |

新增组件步骤：

1. `build.mjs` 的 `WIDGETS` 加入组件名；
2. `content/00-demo.md` / `content/00-lab.md` 或模块章节（及英文镜像）合适位置写 `:::widget <name>`；新增布局需先扩展 `build.mjs` 的 `layout`/`WIDGETS`/路径约定；
3. `site/app.js` 添加 `init<Name>()`（文案从 `I18N[lang].<name>` 读取，中文与英文两份都要补齐）并加入 `initWidgets()`，语言切换时会自动重新初始化；
4. `site/style.css` 添加样式（复用 CSS 变量，兼容深浅主题与移动端）；
5. 不引入外部依赖或网络请求，保证 `file://` 离线可打开；
6. 组件数值/公式若是对源码的**教学简化**，必须与正文常量一致并在界面标注；
7. 在 `continue-links.json` 注册需要的来源，组件中用 `continueHtml("<widget>.<name>")` 插入。

页面级逻辑（`site/app.js` 顶部，所有视图共用）：

- 单页路由 `parseRoute(hash)` → `applyRoute(route)`：切换 `.spa-view` 的 `hidden`、`body[data-page]` 与顶部导航高亮，更新搜索框占位符（并排时禁用）；
- 搜索与筛选**只作用于当前视图**：首页按 `docData.modules[].searchText` 过滤模块卡片；速查卡按卡片 `data-search` 过滤主题卡片；演示视图过滤 context 章节卡片；模块视图过滤章节文章与目录项；实验台 `#/lab` 禁用当前视图过滤框（仍可用全站搜索）；切换视图时重置筛选；`/` 聚焦搜索，回车打开/定位第一个结果；
- 深链：`revealId()` 处理视图内任意元素 id；切换视图/深链即时定位，同视图锚点平滑滚动（超长距离即时）；
- 滚动位置记忆：离开视图前保存 `window.scrollY`（并排时为各 `.spa-view` 的 `scrollTop`）；进入无锚点视图时恢复并做一次 rAF 二次校正；
- 并排：`#side-by-side-btn` / `#split-from-context` 导航到 `#/split`；`#exit-split-btn` 回到 `#/demo`；并排中的左侧/右侧锚点点击由 `revealInSplitPane()` 在对应栏内定位，不切换视图；
- 语言切换：`setLanguage(lang)` 更新 `docData` 与索引（`chapterBySlug` / `moduleById`）、就地替换视图、重置筛选、调用 `applyChrome()` 更新外壳文案与 `<title>` / meta description，并保持当前锚点或滚动位置；演示与模块组件的交互监听使用 document 级事件委托，避免视图替换后失效。

## 6. 新增模块 / 章节

1. 在 `content/` 下创建目录（目录名 = 模块 id），写 `01-xxx.md`、`02-xxx.md`…（每章带 front matter 与 `# 标题`）；并在 `content/en/<id>/` 下写**同名**英文译文（标题层级与中文一致）；
2. 在 `doc.config.json` 的 `modules` 中加入该模块（并考虑在其它模块的 `relations` 里互相引用），同时在 `en.modules` 中补齐英文文案（含 `en.modules.<id>.relations` 与其它模块新增关系的英文 note）；
3. 运行 `node build.mjs`，在单页 `docs/index.html` 中生成该模块的视图；更新 `README.md`（英文默认）与 `README.zh-CN.md`、`CHANGELOG.md` 并提升 `docVersion`；
4. 若新模块需要互动演示，先在生成器里支持更多 `layout`/widget 约定，不要直接把组件塞进章节页。

## 7. 源码更新后的同步流程

1. **拉取对照源码的 tag**（不提交）：`git -C sample/opencode fetch --tags origin`；以 tag 为分析节点（`git -C sample/opencode tag --sort=creatordate | tail` 查看节点，起点为 `v2.6.0`，更早的 tag 忽略；工作区可保持不动，用 `git show <tag>:<path>` / `git diff <oldTag> <newTag>` 读取）；
2. **按 tag 对比**：`git -C sample/opencode log --oneline <oldTag>..<newTag>` 与 `git -C sample/opencode diff --stat <oldTag> <newTag> -- packages/core/src packages/schema/src packages/ai/src packages/server/src packages/protocol/src packages/plugin/src`，只整理与架构模块相关的差异与新增功能，写入 `content/versions/NN-*.md`（及英文镜像）；桌面端、性能、CI、站点与数据看板不逐条记录；
3. **按核对清单检查**（见 §8），修改受影响章节的 `content/<module>/*.md`（必要时更新 `site/app.js` 教学数值、`doc.config.json` 的 `source.version` / `source.commit` / `source.tag` / `docVersion` / `updated`）；
4. **构建与自检**：`node build.mjs && node build.mjs --check && node --check site/app.js && node --check build.mjs`；
5. **记录变更**：在 `CHANGELOG.md` 顶部写 `docVersion`、`source.version/commit` 与摘要；`docVersion` 语义化版本（major：结构/生成器不兼容；minor：新模块、新章节、新组件；patch：措辞与常量更新）；
6. **提交**：`docs: ...`。

## 8. 各模块核对清单

| 模块 | 重点文件与符号 |
| --- | --- |
| 上下文机制 | `session/compaction.ts` 常量与 `SUMMARY_TEMPLATE` / `deliver` / `flatten`；`context.ts` 指令排序与 subagent 过滤；`model-request.ts` 输出上限与媒体预算；`history.ts` 边界；`instructions/*` 与 `instruction-state.ts`；`tool-output.ts`；`media-limit.ts`；`context-usage*.ts`；`plugin/provider/*-context-caps.ts`；`runner/prompt/system.txt` 与 `session/system-prompt.ts`；`plugin/optimize.ts` 与 `plugin/system-prompt/*.txt`（匹配规则、模板与合并模式）；`plugin/identity.ts`（`# Your Model`）；`tool/plugin/opencode.ts`（worktree 提示）；`plugin/provider/claude-agent/*`（Claude Code 提示词路径）；`packages/schema/src/config/{compaction,flag}.ts` |
| 会话与存储 | `session-event.ts` 事件清单；`projector.ts` 的 `projectSession` 分支；`sql.ts` 表结构；`revert.ts`；`job.ts`；`blob-store.ts`；`kv.ts`；`database.ts` / `migration`；保留期常量（7 天、`COMPLETED_LIMIT = 25`）；会话搜索 `search.ts` / `search-index.ts` / `search-build.ts` / `tool/plugin/session-search.ts` / `config/plugin/session-search.ts`（FTS5 布局、`Version = 1`、`MaxText = 64 KiB`、`ChunkLimit = 50`、`MaxChunkBytes = 1 MiB`） |
| 代理与技能 | `schema/src/agent.ts` 字段与默认值；`plugin/agent.ts` 内置 agent；`agent.ts` 默认选择顺序；`config/plugin/agent.ts` 加载与权限展开；`command.ts` + `config/plugin/command.ts`（`$ARGUMENTS` / `$N` / shell 内联 `!` + 反引号命令）；`skill.ts` / `instruction` 渲染；`subagent` 工具、`subagent-depth.ts`、`subagent-job.ts` |
| 工具与权限 | `tool.ts` / `tool/runtime.ts` 的 execute 与钩子；`tool/plugin/*` 列表与 `model-policy.ts`；`permission.ts` / `permission/policy.ts` / `saved.ts`；`shell.ts`、`tool/plugin/shell.ts` 与 `shell/{select,scan,parse,permissions}.ts`；`generate.ts` / `session/generate.ts`（无状态 `Generate.text` 与 Code Mode `llm()`）；`file-access.ts`；`env-secret.ts`；`managed-policy.ts`；`schema/src/config/policy.ts` |
| 模型与 Provider | `schema/src/{provider,model,credential}.ts`；`provider.ts` 包加载与超时默认值；`model.ts` 默认模型与合并；`model-resolver.ts`；`models-dev.ts` TTL 5 分钟；`credential.ts` OAuth 刷新；`variant.ts`；`plugin/provider.ts` 列表；`packages/ai/src/route/*` 与 `provider-error.ts`；`model-retry.ts` 的退避与上限 |
| API 协议兼容 | `packages/ai/src/{api,apis,provider,model}.ts`；`packages/ai/src/route/{protocol,endpoint,send,auth,client}.ts`；`protocols/{openai-chat,open-responses,openai-responses,anthropic-messages,gemini,google-interactions,bedrock-converse,mistral-chat,cohere-chat,shared}.ts`；`protocols/utils/{open-responses-options,responses-compaction,responses-checkpoint,bedrock-auth,bedrock-cache,claude-model,cache,tool-stream,lifecycle}.ts`；`providers/{openai,openai-compatible,anthropic,anthropic-compatible,google,google-vertex,amazon-bedrock,azure,opencode,openrouter,cloudflare-ai-gateway}.ts`；`core/src/{models-dev,model-resolver,aisdk,aisdk-native}.ts`；`schema/src/{model-compatibility,config/provider}.ts` |
| 配置与扩展 | `config.ts` 层叠顺序；`config/discovery.ts` 路径；`normalize.ts` 迁移表；`flag.ts` registry 与 `optInOnly` / `localOnly`；`plugin/hooks.ts` 域与钩子；`plugin/host.ts` Context；`plugin/home-memory.ts`（`home_memory` 工作区、Reference `files` 源与每日维护）；`mcp/*` 生命周期与 protocol/pool 默认值；`formatter/builtins.ts` |
| 配置手册 | `packages/schema/src/config.ts` 与 `config/*.ts` 全部顶层键；`config/plugin/*` 观察器与默认值（`plugin/agent.ts`、`plugin/plan.ts`、`plugin/identity.ts`、`session/compaction.ts`、`tool-output.ts`、`image.ts`、`formatter.ts`、`websearch.ts`）；示例来源 `script/wellknown-server.ts` |
| 服务与客户端 | `protocol/src/api.ts` 分组与 `openapi.json` 计数（175 路径 / 217 操作 / 33 标签）；`server/src/{auth,pairing,event-feed}.ts` 常量；`server/src/middleware/etag.ts` 与 `process.ts`（ETag/304、SSE gzip、keep-alive）；`client/src/service*.ts` 发现文件；`cli` 命令表与 `cli/src/acp/*`、`cli/src/services/standalone.ts`；`automation.ts` 触发/动作/结果枚举；`machine/*`、`worktree/*`；PTY：`core/src/pty.ts`、`pty/*`、`persistent-pty/*`、`server/src/handlers/pty*.ts`、`persistent-pty*.ts`、`process-daemon/*`；TUI：`tui/src/**`；Desktop：`desktop/{ARCHITECTURE.md,apps,features,crates,plugins}/**` |
| 版本差异 | tag 列表与区间（`git tag --sort=creatordate`、`git rev-list --count <old>..<new>`、`git diff --stat <old> <new> -- …`）；只把与架构模块相关的差异写入 `content/versions/NN-*.md`，并在 `01-overview.md` 维护节点总览与按模块影响索引 |
| 安全与隐私 | `server/src/{auth,middleware/authorization,cors,remote-access}.ts`、`cli/src/services/{service-config,remote-tunnel}.ts`、`core/src/{credential,env-secret,managed-policy,permission}.ts`、`machine/{identity,join,link}.ts`、`util/src/observability/otlp.ts`；数据落盘/保留见 `tool-output.ts`、`blob-store.ts`、`snapshot.ts`、`observability/logging.ts` |
| 参考手册 | `util/src/global-roots.ts` / `util/src/global.ts` / `cli/src/database-path.ts` 路径；`core/src/config/discovery.ts` 与 `cli/src/env.ts` 环境变量；`cli/src/commands/commands.ts` 命令；`protocol/src/api.ts` 与 `openapi.json` 计数；`protocol/src/errors.ts` 与 `ai/src/schema/errors.ts` 错误分类 |
| 文档维护 | `build.mjs` 校验与模板；`doc.config.json`；`continue-links.json`；`site/app.js` 页面逻辑（含 `#/lab` 的 4 个实验台组件与独立的 `initCheatsheet()` 速查卡视图）与 `site/style.css`；`content/00-lab.md`、`content/00-cheatsheet.md` 与英文镜像 |

## 9. 写作约定（由浅入深）

- **每章 front matter 必填**：`level`、`minutes`、`summary`、`tags`、`questions`；`summary` 一句话钩子，`questions` 用用户会问的自然语言。
- **每章结构**：默认视图以 `:::card` 卡片摘要分段呈现（每节 1–6 张卡，每卡 2–4 条短要点）；源码级讲解、表格、伪代码、文件路径与源码索引放进默认折叠的 `:::detail`；导语与 `##` 小节标题保持稳定，便于 `open:` 链接与锚点复用。
- **模块不堆叠**：一个模块只讲自己的职责；与其它模块的交叉处用 `open:` 链接引用对方，不复制整段内容。首页只放模块地图与关系表。
- **默认少字**：卡片摘要简洁可扫读（每条要点尽量 ≤ 40 字）；演示组件内部用 `<details>` 收起公式与细节，章节的源码级细节统一放进 `:::detail`，默认不展开。
- **伪代码**：用 `ts` / `text` 围栏代码块；重在控制流与不变量，变量名尽量与源码一致。
- **引用源码**：写仓库相对路径（如 `packages/core/src/session/compaction.ts`），必要时附函数名；行号会随版本漂移，优先保证路径与符号正确。
- **常量、错误文案、事件名、标签名**用行内代码精确引用；设计意图引用源码注释时说明是注释观点。
- **不要**在正文里堆与上一节重复的背景；演示与章节的互链统一走 `continue-links.json`（演示→小节）与 `open:`（正文内联）；所有链接都在单页内跳转，不写 `target` 或相对页面路径。
