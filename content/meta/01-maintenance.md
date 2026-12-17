---
level: 入门
minutes: 5
summary: 多模块仓库结构、构建校验、新增模块与源码同步流程。
tags: [维护, 构建, 贡献, 模块]
questions:
  - 如何更新这份文档？
  - 如何新增一个模块、章节或交互组件？
  - 源码升级后要核对哪些符号与常量？
  - 跨模块链接、窗口复用与滚动记忆是怎么实现的？
---
# 文档维护指南（长期迭代）

> 本仓库是长期维护的 OpenCode 2.x **多模块交互式架构文档**。`sample/opencode` 仅作为本地对照源码（已在 `.gitignore` 中忽略），文档正文、生成器、交互脚本与构建产物都在版本控制中。

## 1. 仓库结构

```text
.
├── .gitignore                # 忽略 sample/（本地对照源码）、node_modules、.DS_Store
├── README.md
├── CHANGELOG.md              # 文档自身的变更记录
├── doc.config.json           # 站点元数据 + 模块清单（title / tagline / relations / kind / demo …）
├── continue-links.json       # 演示 ↔ 上下文小节的多对多「继续看」映射（构建期解析校验）
├── package.json              # scripts: build / check
├── build.mjs                 # 零依赖生成器（Markdown → docs/*.html）
├── site/
│   ├── style.css             # 浅色/深色主题、首页、模块页、演示页、6 个互动组件、打印
│   └── app.js                # 页面级逻辑（命名窗口 / 位置记忆 / 搜索筛选 / 深链）+ 6 个互动组件
├── content/
│   ├── 00-start.md           # 模块首页（layout: landing）
│   ├── 00-demo.md            # 上下文机制互动演示页（layout: demo，含 :::widget 指令）
│   ├── context/              # 模块：上下文机制（01-overview … 12-reference）
│   ├── session/              # 模块：会话与存储
│   ├── agent/                # 模块：代理与技能
│   ├── tools/                # 模块：工具与权限
│   ├── model/                # 模块：模型与 Provider
│   ├── extend/               # 模块：配置与扩展
│   ├── server/               # 模块：服务与客户端
│   └── meta/                 # 模块：文档维护（kind: meta，只在首页次要位置出现）
└── docs/
    ├── index.html            # 模块首页（所有页面共用样式/脚本与 #doc-data）
    ├── demo.html             # 上下文机制互动演示页
    ├── context.html … server.html   # 7 个技术模块页（章节全部展开）
    └── meta.html             # 文档维护页
```

## 2. 页面模型与阅读流

1. **首页 `docs/index.html`**：模块卡片网格（技术模块 + meta 维护入口）、模块关系表、上下文演示入口；搜索框过滤模块卡片。
2. **模块页 `docs/<module>.html`**：左侧粘性章节目录（`[data-toc-chapter]` 随滚动高亮）、右侧全部章节**直接展开**（章节头 → 导语 → 本章回答 → `##` 小节 →「演示里提到」反向链接），带难度筛选与搜索。
3. **演示页 `docs/demo.html`**（属于 `context` 模块）：4 句要点、6 个互动组件、按问题入口（只取 context 模块章节的问题）与 context 章节卡片目录。
4. **命名窗口**：每个页面有稳定的 `window.name`，跨页链接带同一个 `target`，因此重复点击复用同一个标签/窗口：
   - `index.html` → `opencode-doc-hub`
   - `demo.html` → `opencode-doc-demo`
   - `<module>.html` → `opencode-doc-module-<module>`
   跨页链接**不能加 `rel="noopener"`**（会切断命名窗口查找并导致每次新开标签）。
5. **滚动位置记忆**：`app.js` 按 `body[data-page]` 与 `body[data-module]` 生成 `sessionStorage["opencode-context-doc-scroll:<hub|demo|module-id>"]`，滚动时写入、无 hash 启动时在组件初始化后即时恢复；带 hash 的深链优先定位。
6. 顶部固定栏（品牌、导航、搜索 `/` 聚焦、主题切换、打印）、阅读进度条、回到顶部、代码块复制、打印前自动展开 `<details>`（演示页组件内部仍可能有折叠细节）。

## 3. 构建与预览

```bash
# 重新生成全部页面（零依赖，需要 Node 18+）
node build.mjs          # 或 npm run build

# 校验所有生成产物是否与内容同步（CI 可用）
node build.mjs --check
```

生成器会校验并在失败时报出 `文件:行号`：

- 根目录只允许 `00-start.md`（`layout: landing`，恰有一个）与 `00-demo.md`（`layout: demo`，恰有一个）；其他内容必须放在 `doc.config.json` 的 `modules[].id` 对应目录中；
- 每个模块目录至少一章，文件匹配 `NN-name.md` 且编号从 `01` 连续；章节 slug 全局唯一（`context` 模块保留 `<NN-name>` 旧 slug 以兼容既有锚点，其余模块为 `<module>-<NN-name>`）；
- `doc.config.json` 中模块 `id` 唯一且合法、`relations` 引用的模块存在、最多一个模块声明 `demo`；
- 每个文件以 `# 一级标题` 开头；front matter 语法合法；围栏代码块成对；表格列数一致；
- `:::widget <name>` 只能出现在 `layout: demo` 的文件中，且 `name` 在 `build.mjs` 的 `WIDGETS` 白名单内；
- 其他 `:::` 指令报错；`open:` 链接指向的章节与小节标题必须存在；
- `continue-links.json` 的来源 id 形如 `<widget>.<name>`，目标章节（context 模块）与小节片段必须存在，同一来源内不重复指向同一锚点。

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
      "description": "模块页首屏的完整导语。",
      "tags": ["事件溯源", "SQLite", "回退"],
      "relations": [
        { "module": "context", "note": "历史边界与 checkpoint 落在 session_message 表" }
      ]
    }
    // … meta 模块加 "kind": "meta"
    // context 模块加 "demo": "demo.html"
  ]
}
```

- 模块卡片、`docData.modules`、模块页 hero、相关模块与首页关系表全部由这份配置生成；
- `relations` 是**有向**的：想双向展示就在两边都写；`note` 说明两个模块在哪里交叉。

### 4.2 Front matter（章节）

```yaml
---
level: 入门 | 进阶 | 深入     # 徽标与难度筛选
minutes: 6                  # 预计阅读分钟数
summary: 一句话摘要…         # 卡片 / 章节头 / 搜索结果，必须能独立说明本章价值
tags: [关键词, 关键词]
questions:                   # 本章回答的问题；演示页「按问题找答案」取 context 模块的问题
  - 问题一？
---
```

`questions` 会进入 `#doc-data` 并用于演示页的场景入口与章节页「本章回答」标签。

### 4.3 章节渲染（全部展开）

- 第一个 `# ` 是章节标题；每个 `## ` 渲染为 `<section class="doc-section" id="h-…">`，`###` / `####` 在所属小节内部；
- 模块页里每章是 `<article class="chapter-doc" id="ch-<slug>">`，章节编号是模块内序号（`01`、`02`…）；
- 标题锚点 id 为 `h-` + `sha1(章节 slug + "\0" + 标题文本)` 前 8 位；章节 id 为 `ch-<slug>`；anchor 不随章节顺序变化，但改 slug（文件名）会变；
- 左侧目录、筛选条、导语、「本章回答」、「演示里提到」均由生成器自动生成。

### 4.4 首页与演示页 Markdown

- `content/00-start.md`：`layout: landing`，`tagline` 进首页 hero；正文渲染在模块卡片之前；生成器随后自动追加模块网格、关系表与演示入口；
- `content/00-demo.md`：`layout: demo`，`title` / `tagline` 进演示页 hero；用单独一行 `:::widget <name>` 嵌入互动组件（白名单：`pipeline`、`budget`、`compaction`、`prefix`、`subagent`、`scenarios`）；生成器随后自动追加 context 章节卡片目录。

### 4.5 链接、深链与 `open:` 语法

- **同页锚点**：点击 `#ch-…` / `#h-…` / `#widget-…` 由全局逻辑接管——若目标被筛选隐藏先清空筛选，逐层打开祖先 `<details>`，再滚动；点击平滑滚动，首屏 / 跨页深链即时定位（`behavior: "instant"`）；
- **跨页链接**：Markdown 里直接写相对路径即可（`demo.html`、`session.html#ch-…`、`index.html#modules`），`inline()` 会按目标页自动加 `target`；`open:` 语法由构建期解析并跨模块定位：

```markdown
[看看触发条件](open:08-compaction-summary|触发与总控)        # 同模块 → 同页 #h-…
[查看会话表](open:session-01-event-store|投影后的会话表)     # 跨模块 → session.html#h-…
[工具有哪些](open:tools-01-tool-registry)                 # 整章 → tools.html#ch-tools-01-tool-registry
```

  `open:<slug>` 解析为 `ch-<slug>`；`open:<slug>|<小节标题片段>` 在该章 `toc` 中按包含匹配找锚点（找不到构建失败）。同模块解析为 `#…`，跨模块解析为 `<module>.html#…`；首页 landing 中的 `open:` 一律解析为模块页 URL。

### 4.6 「继续看」与反向链接（`continue-links.json`）

- 演示页组件里的「继续看」集中登记在 `continue-links.json`，来源 id 为 `<widget>.<name>`，目标为 context 章节 + 可选小节片段；构建器解析成 `context.html#…` + `target="opencode-doc-module-context"`，写入 `#doc-data.continueLinks`；
- 多对多：一个来源可指向多处，多个来源可指向同一处；被命中的小节末尾自动追加 `.continue-from`（「演示里提到」），链接到 `demo.html#widget-<widget>` + `target="opencode-doc-demo"`；
- 新增演示细节时：在 `continue-links.json` 增加来源/目标，组件里调用 `continueHtml("<widget>.<name>")`；
- 校验：未知章节/小节、空 `targets`、重复目标、非法来源 id 均导致构建失败。

### 4.7 Markdown 子集

支持：`#`–`####` 标题、段落、无序/有序列表（最多两层缩进）、表格（行内代码里的 `|` 安全，也支持 `\|`）、引用块（多段、可含简单列表）、围栏代码块（`ts/js/json/sql/bash/sh` 轻量高亮）、分隔线、行内代码/加粗/斜体/删除线/链接，以及 `open:` 与 `:::widget`。**不支持原始 HTML**（会被转义）。

## 5. 交互组件约定

六个组件位于 `site/app.js`，只存在于演示页（`[data-widget]` 容器）：

| 组件 | 容器 | 初始化 | 说明 |
| --- | --- | --- | --- |
| 五步流水线 | `[data-widget="pipeline"]` | `initPipeline()` | 输入 → 装配 → 度量 → 压缩 → 调用恢复；每阶段含一句话、`continueHtml("pipeline.<key>")` 与「细节与源码」折叠 |
| 预算计算器 | `[data-widget="budget"]` | `initBudget()` | 教学简化复刻 `calculateCeiling` / `outputLimit` / `summaryRoom`；主面板 + 「公式与 overflow 收缩」折叠条 |
| 压缩模拟器 | `[data-widget="compaction"]` | `initCompaction()` | 发送对话（+15k）、动态预计算线、held 摘要换入 / 前台 summarize、手动 `/compact`、overflow 85% 收缩 |
| 前缀与撤销 | `[data-widget="prefix"]` | `initPrefix()` | 「前缀机制」与「Undo / Redo 的影响」两个标签页 |
| 子代理 | `[data-widget="subagent"]` | `initSubagent()` | 父子两栏：派生子会话、子代理独立 Step、空闲回报、父会话压缩保留 `<subagents>` |
| 按问题进入 | `[data-widget="scenarios"]` | `initScenarios()` | 从 `#doc-data.chapters` 里 **module === "context"** 的章节 `questions` 生成链接，默认显示前 6 个 |

新增组件步骤：

1. `build.mjs` 的 `WIDGETS` 加入组件名；
2. `content/00-demo.md` 合适位置写 `:::widget <name>`；
3. `site/app.js` 添加 `init<Name>()` 并在末尾 boot 处调用（函数先检查容器是否存在）；
4. `site/style.css` 添加样式（复用 CSS 变量，兼容深浅主题与移动端）；
5. 不引入外部依赖或网络请求，保证 `file://` 离线可打开；
6. 组件数值/公式若是对源码的**教学简化**，必须与正文常量一致并在界面标注；
7. 在 `continue-links.json` 注册需要的来源，组件中用 `continueHtml("<widget>.<name>")` 插入。

页面级逻辑（`site/app.js` 顶部，所有页面共用）：

- 通过 `body[data-page]`（`hub` / `demo` / `module`）与 `body[data-module]` 区分页面；启动时把 `window.name` 设为对应命名窗口（见 §2）；
- 搜索与筛选：首页按 `docData.modules[].searchText` 过滤模块卡片；演示页过滤 context 章节卡片；模块页过滤章节文章与目录项；`/` 聚焦搜索，回车打开/定位第一个结果；
- 深链：`revealId()` 处理 `#top` / `#…-top` / 任意元素 id；点击跨页链接不拦截（由浏览器按 `target` 打开/复用窗口），同页锚点走 `pushState` + 平滑滚动；
- 滚动位置记忆：无 hash 启动时在组件初始化后恢复，并做一次 90ms 后的二次校正；
- 演示页 `#side-by-side-btn` 读取 `#doc-data.page.sideBySide`（`{ href: "context.html", target: "opencode-doc-module-context" }`）用 `window.open(..., "popup=yes,width=…,left=…")` 在屏幕右侧打开上下文模块页。

## 6. 新增模块 / 章节

1. 在 `content/` 下创建目录（目录名 = 模块 id），写 `01-xxx.md`、`02-xxx.md`…（每章带 front matter 与 `# 标题`）；
2. 在 `doc.config.json` 的 `modules` 中加入该模块（并考虑在其它模块的 `relations` 里互相引用）；
3. 运行 `node build.mjs`，生成 `docs/<id>.html`；更新 `README.md`、`CHANGELOG.md` 并提升 `docVersion`；
4. 若新模块需要互动演示，先在生成器里支持更多 `layout`/widget 约定，不要直接把组件塞进章节页。

## 7. 源码更新后的同步流程

1. **更新对照源码**（不提交）：`git -C sample/opencode fetch --tags && git -C sample/opencode checkout v2.x.y`；
2. **查看差异**：`git -C sample/opencode diff --stat <oldCommit> HEAD -- packages/core/src packages/schema/src packages/ai/src packages/server/src packages/protocol/src packages/plugin/src`，再按模块定位受影响章节；
3. **按核对清单检查**（见 §8），修改对应 `content/<module>/*.md`（必要时更新 `site/app.js` 教学数值、`doc.config.json` 的 `source.version` / `source.commit` / `docVersion` / `updated`）；
4. **构建与自检**：`node build.mjs && node build.mjs --check && node --check site/app.js && node --check build.mjs`；
5. **记录变更**：在 `CHANGELOG.md` 顶部写 `docVersion`、`source.version/commit` 与摘要；`docVersion` 语义化版本（major：结构/生成器不兼容；minor：新模块、新章节、新组件；patch：措辞与常量更新）；
6. **提交**：`docs: ...`。

## 8. 各模块核对清单

| 模块 | 重点文件与符号 |
| --- | --- |
| 上下文机制 | `session/compaction.ts` 常量与 `SUMMARY_TEMPLATE` / `deliver` / `flatten`；`context.ts` 指令排序与 subagent 过滤；`model-request.ts` 输出上限与媒体预算；`history.ts` 边界；`instructions/*` 与 `instruction-state.ts`；`tool-output.ts`；`media-limit.ts`；`context-usage*.ts`；`plugin/provider/*-context-caps.ts`；`plugin/optimize.ts`；`packages/schema/src/config/{compaction,flag}.ts` |
| 会话与存储 | `session-event.ts` 事件清单；`projector.ts` 的 `projectSession` 分支；`sql.ts` 表结构；`revert.ts`；`job.ts`；`blob-store.ts`；`kv.ts`；`database.ts` / `migration`；保留期常量（7 天、`COMPLETED_LIMIT = 25`） |
| 代理与技能 | `schema/src/agent.ts` 字段与默认值；`plugin/agent.ts` 内置 agent；`agent.ts` 默认选择顺序；`config/plugin/agent.ts` 加载与权限展开；`command.ts` + `config/plugin/command.ts`（`$ARGUMENTS` / `$N` / `` !`cmd` ``）；`skill.ts` / `instruction` 渲染；`subagent` 工具、`subagent-depth.ts`、`subagent-job.ts` |
| 工具与权限 | `tool.ts` / `tool/runtime.ts` 的 execute 与钩子；`tool/plugin/*` 列表与 `model-policy.ts`；`permission.ts` / `permission/policy.ts` / `saved.ts`；`shell/{select,scan,parse,permissions}.ts`；`file-access.ts`；`env-secret.ts`；`managed-policy.ts`；`schema/src/config/policy.ts` |
| 模型与 Provider | `schema/src/{provider,model,credential}.ts`；`provider.ts` 包加载与超时默认值；`model.ts` 默认模型与合并；`model-resolver.ts`；`models-dev.ts` TTL 5 分钟；`credential.ts` OAuth 刷新；`variant.ts`；`plugin/provider.ts` 列表；`packages/ai/src/route/*` 与 `provider-error.ts`；`model-retry.ts` 的退避与上限 |
| 配置与扩展 | `config.ts` 层叠顺序；`config/discovery.ts` 路径；`normalize.ts` 迁移表；`flag.ts` registry 与 `optInOnly` / `localOnly`；`plugin/hooks.ts` 域与钩子；`plugin/host.ts` Context；`mcp/*` 生命周期与 protocol/pool 默认值；`formatter/builtins.ts` |
| 服务与客户端 | `protocol/src/api.ts` 分组与 `openapi.json` 计数；`server/src/{auth,pairing,event-feed}.ts` 常量；`client/src/service*.ts` 发现文件；`cli` 命令表；`automation.ts` 触发/动作/结果枚举；`machine/*`、`worktree/*`、`pty.ts` |
| 文档维护 | `build.mjs` 校验与模板；`doc.config.json`；`continue-links.json`；`site/app.js` 页面逻辑与 `site/style.css` |

## 9. 写作约定（由浅入深）

- **每章 front matter 必填**：`level`、`minutes`、`summary`、`tags`、`questions`；`summary` 一句话钩子，`questions` 用用户会问的自然语言。
- **每章结构**：开头引用块注明对应源码与范围；导语讲"为什么有这个模块"；正文按 `##` 分节，第一段先给结论/直觉，再展开细节与伪代码。
- **模块不堆叠**：一个模块只讲自己的职责；与其它模块的交叉处用 `open:` 链接引用对方，不复制整段内容。首页只放模块地图与关系表。
- **默认少字**：卡片摘要一句话（≤ 30 字）；演示组件内部用 `<details>` 收起公式与细节，章节页完全展开。
- **伪代码**：用 ` ```ts ` / ` ```text ` 围栏块；重在控制流与不变量，变量名尽量与源码一致。
- **引用源码**：写仓库相对路径（如 `packages/core/src/session/compaction.ts`），必要时附函数名；行号会随版本漂移，优先保证路径与符号正确。
- **常量、错误文案、事件名、标签名**用行内代码精确引用；设计意图引用源码注释时说明是注释观点。
- **不要**在正文里堆与上一节重复的背景；演示与章节的互链统一走 `continue-links.json`（演示→小节）与 `open:`（正文内联）。
