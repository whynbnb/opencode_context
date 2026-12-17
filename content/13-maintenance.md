---
level: 入门
minutes: 4
summary: 仓库结构、构建、源码同步流程与交互组件约定。
tags: [维护, 构建, 贡献]
questions:
  - 如何更新这份文档？
  - 源码升级后要核对哪些符号？
  - 如何新增章节或交互组件？
---
# 文档维护指南（长期迭代）

> 本仓库是长期维护的 OpenCode 2.x 上下文机制**交互式文档**。`sample/opencode` 仅作为本地对照源码（已在 `.gitignore` 中忽略），文档正文、生成器、交互脚本与构建产物都在版本控制中。

## 1. 仓库结构

```text
.
├── .gitignore                # 忽略 sample/（本地对照源码）、node_modules、.DS_Store
├── README.md                 # 项目简介与阅读方式
├── CHANGELOG.md              # 文档自身的变更记录
├── doc.config.json           # 站点元数据：标题、文档版本、对照源码版本与提交
├── continue-links.json       # 首页演示 ↔ 深入小节的「继续看」多对多映射（构建期解析校验）
├── package.json              # scripts: build / check
├── build.mjs                 # 零依赖生成器（Markdown → docs/index.html + docs/chapters.html）
├── site/
│   ├── style.css             # 样式（浅色/深色、演示页、展开章节页、6 个互动组件、打印）
│   └── app.js                # 演示页与展开章节页逻辑（含滚动位置记忆）+ 6 个互动组件实现
├── content/
│   ├── 00-start.md           # 交互式首页（layout: landing，含 :::widget 指令）
│   └── 01-overview.md … 13-maintenance.md   # 深入章节（带 front matter）
└── docs/
    ├── index.html            # 演示页构建产物（landing + 互动组件 + 章节卡片目录）
    └── chapters.html         # 深入章节页构建产物（13 章全部直接展开，带侧边目录）
```

文档采用**由浅入深、双页面并列**的阅读结构：

1. `00-start.md` 生成演示页 `docs/index.html`：4 句要点、6 个互动组件、按问题入口，以及只作导航的章节卡片网格；
2. `01`–`13` 生成独立的深入章节页 `docs/chapters.html`：**每章与小节全部直接展开、不再折叠**，左侧是粘性章节目录，右侧是完整正文（含导语、本章回答、小节与「演示里提到」反向链接）；
3. 演示页的卡片、按问题按钮与「继续看」都用命名窗口 `opencode-doc-chapters` 指向 `chapters.html#…`，首次点击新开标签/窗口，之后复用同一页面；章节页反向链接用命名窗口 `opencode-doc-demo` 回到演示页对应演示；
4. 两页可并排摆放、来回切换：各自把滚动位置记在 `sessionStorage["opencode-context-doc-scroll:<landing|chapters>"]`，刷新或返回时恢复（带 hash 的深链优先于位置恢复）；
5. 顶部搜索框与难度筛选在两页都可用：演示页过滤卡片目录，章节页过滤章节正文与侧边目录；`/` 聚焦搜索、回车打开/定位第一个结果。

## 2. 构建与预览

```bash
# 重新生成 docs/index.html 与 docs/chapters.html（零依赖，需要 Node 18+）
node build.mjs          # 或 npm run build

# 检查两份生成产物是否都与内容同步（CI 可用）
node build.mjs --check
```

生成器会校验并在失败时报出 `文件:行号`：

- 章节文件名必须匹配 `NN-name.md` 且编号从 `00` 连续递增；
- 恰有一个章节声明 `layout: landing` 且必须是 `00-*.md`；
- 每个文件以 `# 一级标题` 开头；
- front matter 语法合法（`key: value`、行内数组 `[a, b]`、或缩进的 `- 列表项`）；
- 围栏代码块成对；表格表头 / 分隔行 / 各行列数一致；
- `:::widget <name>` 只能出现在 landing 中，且 `name` 在 `build.mjs` 的 `WIDGETS` 白名单内；
- 其他 `:::` 指令报错；`open:` 链接指向的章节与小节标题必须存在；
- `continue-links.json` 的来源 id 必须形如 `<widget>.<name>`（前缀在白名单内），目标章节与小节片段必须存在，同一来源内不能重复指向同一锚点。

页面特性：顶部固定栏（品牌、页内导航、章节搜索 `/` 聚焦、主题切换、打印）、阅读进度条、回到顶部、代码块复制、打印前自动展开所有 `<details>`、章节页 `#ch-<slug>` / `#h-<hash>` 深链即时滚动定位、跨页命名目标复用、滚动位置记忆、演示页「并排阅读」按钮（`window.open` 在屏幕右侧打开 `chapters.html`）。详见 §3 与 §4。

## 3. 内容模型

### 3.1 Front matter

除 `00-start.md`（`layout: landing` 与可选 `tagline`）外，每个深入章节必须有：

```yaml
---
level: 入门 | 进阶 | 深入     # 决定卡片徽标与筛选分组（入门=绿，进阶=蓝，深入=紫）
minutes: 6                  # 预计阅读分钟数（卡片与章节头展示）
summary: 一句话摘要…         # 卡片与章节页章节头展示，必须能独立说明本章价值
tags: [关键词, 关键词]       # 卡片与章节内的 #标签
questions:                   # 本章回答的问题；首页「按问题进入」由它们自动生成
  - 问题一？
  - 问题二？
---
```

`questions` 会进入内嵌的 `#doc-data` JSON 并驱动首页「按问题进入」组件（以及章节页「本章回答」标签），点击定位到 `chapters.html#ch-<slug>`。增删问题时无需改前端代码。

### 3.2 章节渲染（全部展开，不再折叠）

- 文件内第一个 `# ` 是章节标题（进入卡片、章节页标题与搜索）。
- 每章在 `chapters.html` 渲染为 `<article class="chapter-doc" id="ch-<slug>">`，**全部直接展开**：章节头（编号 / 难度 / 时间 / 标题 / 摘要 / 标签）→ 导语（引用块 + 正文）→ 「本章回答」问题标签 → 全部 `##` 小节。
- 文件内每个 `## ` 渲染为 `<section class="doc-section" id="h-…">`，标题是 `<h3 class="doc-section-title">`，其内容直接显示；**不再生成 `<details>` 折叠条与预览句**（`parseChapter` 里的 `previewFromHtml` 仍保留但界面不再使用）。
- `###` / `####` 保留在所属小节内部，照常渲染 `<h3>`/`<h4>` 与锚点，可直接深链。
- 每个 `##` / `###` 标题锚点 id 为 `h-` + `sha1(章节文件名 + "\0" + 标题文本)` 前 8 位；章节 id 为 `ch-<章节文件名>`。锚点不依赖章节顺序，重排文件编号不会破坏既有链接（但改名会）。
- 章节页的导语、「本章回答」、左侧章节目录、筛选条与每章末尾的「演示里提到」反向链接都由生成器自动生成，无需手写。

### 3.3 首页 `content/00-start.md`

- front matter：`layout: landing`、`tagline`（展示在首屏大标题下）。
- 一级标题渲染为首页 hero 的 `<h1>`；其余 Markdown 渲染在首页卡片中（`##` 不折叠、正常显示）。
- 用单独一行的 `:::widget <name>` 嵌入互动组件占位容器（当前白名单：`pipeline`、`budget`、`compaction`、`prefix`、`subagent`、`scenarios`）。构建只输出 `<div class="widget" data-widget="…">`，内容由 `site/app.js` 在加载时渲染。
- 首页的「深入章节」卡片网格由生成器自动追加（卡片只是指向 `chapters.html#ch-<slug>` 的导航，不再内嵌折叠章节列表），不需要在 Markdown 里写占位。
- 首页第一个一级无序列表（`- `）会渲染成 2 列要点卡片；**首页只写短句**，一个要点一行、尽量不超过 20 字，长解释与源码细节留给章节。
- 首页文案保持克制：先讲清"是什么"，细节都在互动组件与独立章节页里。

### 3.4 深链、跨页导航与 `open:` 链接

- 同页锚点（`#ch-<slug>`、`#h-<hash>`、`#widget-…` 等）：全局点击处理与 `hashchange` / 首屏加载逻辑接管——若目标被筛选隐藏则先清空筛选，逐层打开可能存在的祖先 `<details>`（只影响演示页组件内部折叠），再滚动；点击平滑滚动，首屏 / 跨页深链即时定位（`behavior: "instant"`，不受 CSS 平滑滚动拖慢）。
- 跨页链接使用**命名窗口**：演示页 → `chapters.html#…` 带 `target="opencode-doc-chapters"`，章节页 → `index.html#…` 带 `target="opencode-doc-demo"`。`app.js` 启动时把当前页 `window.name` 设为对应名称，因此浏览器会复用已打开的同一标签/窗口并切换过去，而不是每次新开；两侧页面各自保留滚动位置。不使用 `rel="noopener"`，否则命名目标查找会失效。
- 滚动位置记忆：两侧各自监听 `scroll` 把 `scrollY` 写入 `sessionStorage`（键按 `body[data-page]` 区分），启动时若无 hash 则在组件渲染后恢复；带 hash 时以深链定位为准。
- Markdown 中需要跳到某章某小节时，使用构建期解析的链接语法：

```markdown
[看看触发条件](open:08-compaction-summary|触发与总控)
[整章打开指令系统](open:05-instructions)
```

  `open:<章节文件名（不含 .md）>` 解析为 `#ch-<slug>`；`open:<slug>|<小节标题片段>` 在该章 `##`/`###` 标题中查找包含该片段的项并解析为对应 `#h-…` 锚点（找不到会构建失败）。章节正文里解析为同页 `#…`；landing 中解析为 `chapters.html#…`（暂未在 landing Markdown 使用，推荐首页演示统一走 `continue-links.json`）。

### 3.5 「继续看」链接（`continue-links.json`）

首页演示里的「继续看」不写死在 `site/app.js`，而是集中声明在根目录的 `continue-links.json`，由构建器解析成小节锚点并校验：

```json
{
  "sources": {
    "compaction.help": {
      "label": "压缩过程 · 预备摘要",
      "targets": [
        { "chapter": "09-compaction-background-native", "section": "1.1 触发", "label": "预计算何时触发" },
        { "chapter": "08-compaction-summary", "section": "deliver", "label": "deliver 收缩重试" }
      ]
    }
  }
}
```

- **多对多**：一个来源可列多个 `targets`（同一处演示可跳多个详细小节）；多个来源可指向同一章 / 同一小节（同一小节会收到多条反向链接，不同演示的「继续看」也可指向同一处）。
- **来源 id**：`<widget>.<name>`，前缀必须是 `WIDGETS` 中的组件名。构建器把它写入 `#doc-data` 的 `continueLinks`（`href` 为 `chapters.html#h-…` / `chapters.html#ch-…`），`site/app.js` 用 `continueHtml("<widget>.<name>")` 渲染成 `.continue` 块（标签「继续看」+ 章节号芯片，`target="opencode-doc-chapters"`，在已打开的章节页定位而非内嵌展开）。
- **目标**：`chapter` 是章节文件名（不含 `.md`）；`section` 可选，用与 `open:` 相同的包含匹配在该章 `toc`（`##`/`###`/`####`）里查找，解析为 `#h-…`，省略则指向整章 `#ch-<slug>`；`label` 为芯片文字。
- **反向链接**：构建器同时生成反向索引，把「演示里提到」小条（`.continue-from`）追加到被命中的小节末尾，链接为 `index.html#widget-<widget>` 并带 `target="opencode-doc-demo"`，点击切回演示页对应演示；同一小节被多个来源提到时按来源去重全部列出。
- **校验**：未知章节 / 小节片段、空 `targets`、重复目标、非法来源 id 均导致构建失败。

### 3.6 Markdown 子集

支持：`#`–`####` 标题、段落、无序/有序列表（最多两层缩进，允许缩进续行）、表格（支持在行内代码中写未转义的 `|`，也支持 `\|` 转义）、引用块（多个段落，可含简单列表）、围栏代码块（带语言名，`ts/js/json/sql/bash/sh` 有轻量高亮）、分隔线、行内代码/加粗/斜体/删除线/链接，以及上述 `:::widget` 与 `open:` 语法。**不支持原始 HTML**（会被转义）；不要在代码块中依赖 `:::` 行。

## 4. 交互组件约定

六个组件均位于 `site/app.js`，各有独立初始化函数，由 `buildPages()` 输出的 `data-widget` 容器驱动（只存在于演示页）：

| 组件 | 容器 | 初始化函数 | 说明 |
| --- | --- | --- | --- |
| 五步流水线 | `[data-widget="pipeline"]` | `initPipeline()` | `PIPELINE` 数组：每阶段含 `label/tag/title/one/points/sources`，链接由 `continueHtml("pipeline." + key)` 从注册表读取；面板只显示一句话、「继续看」与「细节与源码」折叠条 |
| 预算计算器 | `[data-widget="budget"]` | `initBudget()` | 复刻 `calculateCeiling` / `outputLimit` / `summaryRoom` 的简化公式；默认只显示进度条、4 个指标、一句状态与「继续看」（`budget.main`），公式、overflow 说明与「继续看」（`budget.details`）收在「公式与 overflow 收缩」折叠条里 |
| 压缩模拟器 | `[data-widget="compaction"]` | `initCompaction()` | 状态机模拟：发送对话（+15k）、达到动态预计算线后延迟 1.5s 生成 held 摘要、到 170k 触发点换入 / 前台 summarize、手动 `/compact`、overflow 85% 收缩；日志文案保持一行一条的短句；底部「继续看」（`compaction.main`）与「预备摘要」折叠条里的「继续看」（`compaction.help`） |
| 前缀与撤销 | `[data-widget="prefix"]` | `initPrefix()` | 两个标签页：「前缀机制」可点 追加消息 / 改 AGENTS.md / 压缩落地，观察哪些字节可复用、哪段前缀被重写；「Undo / Redo 的影响」说明 staged / clear / commit 对消息、文件、缓存前缀的影响（细节收在折叠条里）；各面板与折叠条分别有 `prefix.prefix` / `prefix.rewrite` / `prefix.undo` / `prefix.undo-more` 的「继续看」 |
| 子代理 | `[data-widget="subagent"]` | `initSubagent()` | 父子两栏演示：派生子会话（新历史，仅继承 Location/权限）、子代理独立跑 Step（父上下文不变）、空闲回报合成 `<background-result>`、父会话压缩保留 `<subagents>` 列表；细节（权限、模型、深度、缓存亲和）收在折叠条里；主面板与细节条分别有 `subagent.main` / `subagent.details` 的「继续看」 |
| 按问题进入 | `[data-widget="scenarios"]` | `initScenarios()` | 从 `#doc-data` 里各章 `questions` 生成 `<a href="chapters.html#ch-<slug>" target="opencode-doc-chapters">`，默认只显示前 6 个，可展开全部；点击在章节页打开对应章节 |

新增组件步骤：

1. 在 `build.mjs` 的 `WIDGETS` 集合中加入组件名（构建会校验 landing 中的 `:::widget` 名称）；
2. 在 `content/00-start.md` 合适位置写一行 `:::widget <name>`；
3. 在 `site/app.js` 添加 `init<Name>()` 并在文件末尾 `boot widgets` 处调用（函数内部先检查容器是否存在，便于章节页/其他页面复用）；组件默认只放最少的文字，细节/公式/源码用 `<details>` 折叠（参考现有的 `.pd-more`、`.calc-more` 样式）；
4. 在 `site/style.css` 添加样式（建议复用已有 CSS 变量，保持深浅色主题都可用）；
5. 组件内不要引入外部依赖或网络请求，保证 `file://` 离线可打开；
6. 在 `continue-links.json` 注册需要的「继续看」来源（`<widget>.<name>`，可多对多），组件里用 `continueHtml("<widget>.<name>")` 插入。

页面级逻辑（`site/app.js` 顶部，两个页面共用）：

- 通过 `body[data-page]`（`landing` / `chapters`）区分页面；启动时把 `window.name` 设为 `opencode-doc-demo` / `opencode-doc-chapters`，让跨页命名目标能复用同一个标签/窗口。
- 滚动位置记忆：`scroll` 事件把当前 `scrollY` 写入 `sessionStorage["opencode-context-doc-scroll:<page>"]`；无 hash 启动时等组件初始化完毕后用 `behavior: "instant"` 恢复（并二次校正布局变化），带 hash 则跳过恢复交给深链定位。
- 章节页：无折叠；左侧目录 `[data-toc-chapter]` 随滚动高亮当前章；搜索 / 难度筛选同时过滤文章与目录项；`#ch-…` / `#h-…` 深链在首屏与 `hashchange` 时即时滚动；`[data-continue]` / `.continue-from` 分别跳往另一页。
- 演示页：卡片目录指向 `chapters.html#ch-<slug>`；`#side-by-side-btn` 用 `window.open("chapters.html", "opencode-doc-chapters", "popup=yes,width=…,left=…")` 在屏幕右侧打开独立窗口；`#chapter-search` 过滤卡片，回车打开第一个匹配卡片的章节。
- 注意跨页链接不要加 `rel="noopener"`（会切断命名窗口查找，导致每次新开标签）。

注意：组件里的数值/公式是源码行为的**教学简化**，必须与正文常量保持一致（例如窗口 200k → 预留 15% → 触发点 170k、`PRECOMPUTE_LEAD = 60k`、overflow 收缩 `[0.85, 0.7, 0.5, 0.35]`）；源码常量变化时同步更新 `app.js` 中的模拟器数值，并在注释或界面脚注里标明"简化"。

## 5. 源码更新后的同步流程

1. **更新对照源码**（不提交到本仓库）：

   ```bash
   git -C sample/opencode fetch --tags
   git -C sample/opencode checkout v2.x.y
   ```

2. **查看差异范围**（从 `doc.config.json` 记录的 `source.commit` 到新 `HEAD`）：

   ```bash
   git -C sample/opencode diff --stat <oldCommit> HEAD -- \
     packages/core/src/session packages/core/src/instructions packages/core/src/tool-output.ts \
     packages/core/src/tool/read-filesystem.ts packages/core/src/plugin \
     packages/core/src/config packages/schema/src/config packages/schema/src/session-event.ts \
     packages/ai/src specs/v2/session.md AGENTS.md
   ```

3. **按「核对清单」逐项确认**，修改 `content/*.md`（必要时改 `site/app.js` 中模拟器/计算器数值与 `content/00-start.md` 文案）与 `doc.config.json`。

4. **构建与自检**：

   ```bash
   node build.mjs
   node build.mjs --check
   node --check site/app.js && node --check build.mjs
   ```

5. **记录变更**：在 `CHANGELOG.md` 顶部新增条目，写清 `docVersion`、`source.version` / `source.commit`、变更摘要。`docVersion` 遵循语义化版本：
   - **major**：阅读结构重组、生成器/交互组件不兼容变更；
   - **minor**：新增章节、新增互动组件或大段新机制说明；
   - **patch**：措辞修正、常量/行号更新。

6. **提交**：`docs: sync with opencode vX.Y.Z`（scope 可用 `docs`，遵循根 `AGENTS.md` 的 `type(scope): summary` 习惯）。

## 6. 每次同步必查的符号与常量

| 文件 | 核对项 |
| --- | --- |
| `session/compaction.ts` | `Settings` 默认值、`SHRINK_STEPS`、`RESERVE_SHARE`、`RESERVE_MIN`、`UNKNOWN_WINDOW`、`SUMMARY_OUTPUT_FLOOR`、`TRANSCRIPT_LEVELS`、`TRANSCRIPT_CLIP`、`PRECOMPUTE_LEAD`、`CACHE_LIFETIME`、`CACHE_MARGIN`、`PRECOMPUTED_TAIL_SHARE`、`PRECOMPUTE_MAX_FAILURES`、`IMAGE_TOKEN_ESTIMATE`、`PDF_TOKEN_ESTIMATE`、`VIDEO_BASE64_PER_TOKEN`、`AUDIO_BASE64_PER_TOKEN`、`idleAnchor` 门槛（200k）、`SUMMARY_TEMPLATE` 章节、`buildPrompt` 文案、`NUDGE`、`flattenMessage` 五级行为、`fitOutput` 公式、`recentUserMessages` |
| `session/context.ts` | 指令 `combine` 顺序、`MINIMAL_REASONING_VARIANTS`、subagent 深度隐藏、codemode 模式 |
| `session/model-request.ts` | `outputLimit` 常量与公式、`IMAGE_BYTES_TRIGGER/TARGET`、`AUDIO_VIDEO_TRIGGER/TARGET`、`unsupportedMedia` 规则、`replaceCodeModeParallel`、钩子顺序 |
| `session/runner/to-llm-message.ts` | 各消息类型分支、assistant `canReplay` / `cut` 规则、compaction 渲染标签、`userAttachmentContent` 去重 |
| `session/runner/llm.ts` | 恢复标志初值、`MAX_MEDIA_RECOVERIES`、`MAX_STEPS_PROMPT`、`CONTINUE_AFTER_OUTPUT_LIMIT`、续写判定（最近 3 条）、`resume` 调用位置、`precompute` 调用参数 |
| `session/runner/step.ts` | 错误分支优先级（媒体 → 溢出 → 签名）、`Outcome` 变体、`COOPERATIVE_STOP` |
| `session/history.ts` | `Boundary` 语义、`latestCompaction` SQL、`replayable` / `sameCredential`、`messageEntries` 过滤顺序、`withRecentText` |
| `session/instruction-state.ts` / `instructions/index.ts` | diff/commit/apply/advanceEpoch/rewind/preview 语义与渲染文案 |
| `session/media-limit.ts` | `parseMediaCountLimit` 正则、`toWindow` 0.75、`recordPayloadFailure` 策略、路由/会话作用域规则 |
| `tool-output.ts` | `MAX_LINES`、`MAX_BYTES`、`RETENTION`、marker 文案 |
| `session/recent-text.ts` | `TOOL_OUTPUT_MAX_CHARS`、各类型序列化格式 |
| `session/usage.ts` | `cacheTTL` 探测字段、`contextSizedTokens` 逻辑、成本 tier |
| `session/context-usage.ts` / `context-usage-classify.ts` | 桶 ID 集合、校准 ratio 范围（0.3–3.0）、cache miss 判定（<0.5）、`steps` 截取（200） |
| `plugin/provider/*-context-caps.ts` | 窗口常量与规则 |
| `plugin/optimize.ts` | 模型匹配规则与提示词文件列表 |
| `packages/schema/src/config/compaction.ts`、`flag.ts` | 配置字段默认值/描述、flag 列表及 `optInOnly` / `localOnly` 集合 |
| `packages/schema/src/session-event.ts` | compaction 事件字段与语义 |
| `specs/v2/session.md`、根 `AGENTS.md` | 语义契约与架构约束是否变化 |
| `site/app.js` | 预算计算器 / 压缩模拟器中的窗口、预留、阈值、收缩档位等教学数值是否仍与源码公式一致 |
| `content/00-start.md` 与各章 `summary` / `questions` | 首页是否仍然简短（不堆长文）；摘要是否仍是一句话；问题是否仍匹配用户语言 |

## 7. 覆盖矩阵（源码模块 → 文档章节）

| 源码模块 | 主要章节 |
| --- | --- |
| `session/context.ts`、`system-prompt.ts`、`runner/prompt/system.txt` | 01 总览 / 02 请求解剖 |
| `session/model-request.ts`、`runner/to-llm-message.ts`、`runner/model.ts` | 02 / 03 / 06 / 10 |
| `session/history.ts`、`recent-text.ts`、`message-updater.ts`、`projector.ts` | 03 / 08 / 09 |
| `session/runner/llm.ts`、`runner/step.ts`、`runner/retry.ts`、`session/inbox.ts` | 04 执行生命周期 |
| `instructions/*`、`session/instruction-state.ts`、`instruction-entry.ts`、`cwd-instructions.ts` | 05 指令系统 |
| `tool-output.ts`、`session/media-limit.ts`、`session/prompt.ts`、`tool/read-filesystem.ts` | 06 工具与媒体 |
| `util/token.ts`、`session/context-usage.ts`、`context-usage-classify.ts`、压缩估算函数 | 07 度量与预算 |
| `session/compaction.ts`（summary 路径） | 08 总结式压缩 |
| `session/compaction.ts`（precompute / idle / native）、`compaction-subagents.ts`、`compaction-background.ts`、`packages/ai` compact | 09 后台/空闲/原生压缩 |
| `session/affinity.ts`、`session/usage.ts`（cache TTL）、`thinking-signature.ts`、`plugin/provider/*`、`plugin/optimize.ts` | 10 缓存与 Provider 适配 |
| 配置/flag schema、事件 schema、HTTP handler、日志与 span | 11 配置与可观测性 |
| 全量 | 12 速查 / 13 维护 |

## 8. 尚未覆盖 / 后续可扩展主题

以下主题与上下文间接相关，目前仅在相关章节简略提及；若后续需要深入，可新增章节（注意同步更新 README、`content/00-start.md` 的问题入口与覆盖矩阵）：

- TUI / Desktop 如何渲染 `session.contextUsage`、压缩进度与上下文环；
- MCP 工具指令、技能、引用、配对机器、环境密钥各自的内容生成细节；
- `subagent` / `background` 结果如何以 `<background-result>` 合成消息回流并参与后续压缩列表；
- `packages/ai` 中各 provider 对 `Message` / `ToolCallPart` / `native` 元数据的编码与降级细节；
- Code Mode（`full_codemode`、`codemode_repl`、`codemode_agents`）对工具快照与上下文目录的完整影响；
- 数据库 schema 与迁移历史（`database/migration/*`）。

## 9. 写作约定（由浅入深）

- **每章 front matter 必填**：`level`、`minutes`、`summary`、`tags`、`questions`；`summary` 是一句话钩子，`questions` 用用户会问的自然语言。
- **每章结构**：开头用引用块注明对应源码与范围；随后是导语；正文按 `##` 分小节。`##` 标题会进入左侧目录与搜索，保持简短明确（如"触发与总控 `compact`"）。
- **每个小节的第一段**先给一句话结论或直觉（≤ 50 字），再进入细节与伪代码——章节页全部直接展开，第一段就是读者扫描时的锚点。
- **由浅入深**：先讲"做什么/为什么"，再给伪代码与常量；源码级表格与实现细节放在小节后半。能写成短句就不要写长段；能用表格/列表代替段落就用表格/列表。
- **默认少字**：卡片摘要一句话（≤ 30 字），首页要点一行一句；演示组件内部仍用 `<details>` 收起公式与细节，深入章节页则完全展开、不再折叠，靠目录、间距与视觉层次保持可读。
- **伪代码**：使用 ` ```ts ` 或 ` ```text ` 围栏块；不是可编译代码，重在控制流与不变量；变量命名尽量与源码一致。
- **引用源码**：写仓库相对路径（如 `packages/core/src/session/compaction.ts`），必要时附行号范围；行号随源码版本漂移，升级时优先保证"函数名 + 文件路径"正确。
- **常量、错误文案、事件名、标签名**用行内代码精确引用。
- **标注设计意图**时尽量引用源码注释的直译或转述，并说明其为注释观点而非规范；注意/坑点用 `> ` 引用块。
- **不要**在正文中堆叠与上一节重复的背景；首页保持简洁，互动组件旁的说明与章节内对应小节互相链接：正文内联链接用 `open:slug|小节标题`，首页演示到深入小节的「继续看」统一登记在 `continue-links.json`（多对多，目标可被多个来源引用）。
