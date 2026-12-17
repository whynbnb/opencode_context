# OpenCode 2.x 大模型上下文维护机制 · 交互式文档

长期迭代的静态文档项目：用**交互式 HTML 页面**（由 Markdown 源生成）由浅入深地说明 **OpenCode 2.0+** 如何维护大模型的上下文。

- 生成的站点入口：演示页 **[`docs/index.html`](docs/index.html)** 与深入章节页 **[`docs/chapters.html`](docs/chapters.html)**（直接双击用浏览器打开即可，无外部依赖、无需网络）。
- 只覆盖 **2.0+ 架构**；1.0 及更早版本不在范围内。
- 当前对照源码：`opencode v2.6.0`（提交 `853d4fed00`），位于本地 `sample/opencode/`，已在 `.gitignore` 中忽略，不随本仓库分发。

## 阅读方式（由浅入深，不平铺）

1. **3 分钟概览**：`content/00-start.md` 的首屏只给「记住 4 句话」。
2. **互动演示**（无需读长文）：
   - **五步流水线**：点击 输入 → 装配 → 度量 → 压缩决策 → 调用恢复 任一阶段，看它做什么并直达对应章节；
   - **上下文预算计算器**：拖动窗口 / 预留比例 / 输出上限 / 已用 token，实时看自动压缩触发点、`maxTokens`、摘要空间与 overflow 收缩档位；
   - **压缩模拟器**：点「发送一轮对话」「手动 /compact」「模拟 overflow」，观察后台预计算、held 摘要换入、checkpoint 与缓存状态变化。
   - **前缀与撤销**：点「追加消息 / 改 AGENTS.md / 压缩落地」看哪些字节可被 prompt cache 复用；另一个标签页说明 Undo（staged）/ Redo（clear）/ commit 对消息、文件、上下文与缓存前缀的影响。
   - **子代理**：父子两栏演示派生子会话、子代理独立执行、空闲回报与父会话压缩；展示父子上下文如何隔离、报告如何以合成消息回流。
   - **继续看**：每个演示的主面板与细节折叠条里都有「继续看」芯片，直达对应深入章节的具体小节；映射是**多对多**的（[`continue-links.json`](continue-links.json)，一个来源可跳多处、一处可被多个来源引用），被引用的小节末尾也有「演示里提到」可跳回演示。
3. **按问题进入**：首页列出常见问题，点一个问题在深入章节页打开对应章节。
4. **深入章节不再折叠**：点击卡片、问题或「继续看」会在独立页面 `chapters.html` 定位到对应章节 / 小节；13 章全部直接展开，带粘性章节目录、搜索与「入门 / 进阶 / 深入」筛选。
5. **并排阅读 + 位置记忆**：演示页与章节页可并排摆放或来回切换，各自保留滚动位置（刷新也能恢复）；演示页的「并排阅读」按钮会在屏幕右侧另开窗口，所有跨页链接复用同一个章节页标签 / 窗口，不会越点越多。
6. **线性阅读 / 打印**：章节页可直接整页打印（全部内容已展开），演示页打印前也会自动打开组件内的折叠细节。

## 深入章节一览

| # | 难度 | 章节 | 主题 |
| --- | --- | --- | --- |
| 01 | 入门 | 总览 | 分层架构、维护时机、术语（Boundary / Anchor / Epoch / Native） |
| 02 | 进阶 | 请求解剖 | `select`/`load`、System、指令排序、工具快照、`baseTranscript`、`outputLimit`、亲和头 |
| 03 | 深入 | 消息投影与历史边界 | 三种 Boundary、`messageEntries`、`toLLMMessages` 全类型规则、Assistant 重放、Checkpoint 渲染 |
| 04 | 进阶 | 执行生命周期 | `drain`、`advanceToStep`、`runStep`、物理尝试、恢复分支、输出续写 |
| 05 | 进阶 | 指令系统 | 值/哈希/Delta/Blob、初始同步与增量、缓存友好排序、纪元推进、revert 回滚 |
| 06 | 进阶 | 工具输出与媒体 | 截断落盘、附件与图片规范化、`unsupportedParts`、`boundMedia` 滞回、学习式 `MediaLimit` |
| 07 | 深入 | 度量与预算 | `estimatePrompt` 锚点、媒体估算、`calculateCeiling`、上下文用量分析与校准 |
| 08 | 深入 | 总结式压缩 | 触发、摘要模板、NUDGE、`summarize`、`deliver` 收缩循环、五级转录退化 |
| 09 | 深入 | 后台 / 空闲 / 原生压缩 | `precompute`、held 摘要换入、`idle_compaction`、`compactNatively`、原生窗口重放 |
| 10 | 深入 | 缓存与 Provider 适配 | 前缀友好布局、压缩缓存策略、TTL、OpenAI/Claude caps、`OptimizePlugin` |
| 11 | 进阶 | 配置与可观测性 | 配置热更新、Flags、事件、计费、HTTP 接口、日志排障 |
| 12 | 深入 | 参考 | 常量速查、不变量、单页全流程伪代码、源码地图、FAQ |
| 13 | 入门 | 文档维护指南 | 仓库结构、构建、源码同步流程、核对清单、交互组件约定 |

## 构建

需要 Node 18+，**无第三方依赖**：

```bash
node build.mjs           # 重新生成 docs/index.html 与 docs/chapters.html
node build.mjs --check   # 校验两份生成产物是否都与 content/ 同步
```

`npm run build` 与 `npm run check` 是同一命令的别名。修改 `content/*.md`、`site/style.css`、`site/app.js`、`continue-links.json`、`doc.config.json` 后请重新构建并提交 `docs/index.html` 与 `docs/chapters.html`。

## 目录结构

```text
.
├── .gitignore            # 忽略 sample/、.DS_Store、node_modules
├── README.md
├── CHANGELOG.md          # 文档自身变更记录
├── doc.config.json       # 标题、文档版本、对照源码版本/提交
├── continue-links.json   # 首页演示 ↔ 深入小节的「继续看」多对多映射（构建期解析校验）
├── package.json
├── build.mjs             # 零依赖生成器：front matter、演示页、展开章节页、卡片、互动组件占位、校验
├── site/
│   ├── style.css
│   └── app.js            # 演示页与章节页逻辑（跨页复用、位置记忆、搜索）+ 6 个互动组件
├── content/
│   ├── 00-start.md       # 交互式首页（layout: landing，含 :::widget 指令）
│   ├── 01-overview.md … 13-maintenance.md   # 深入章节（带 front matter 元数据）
└── docs/
    ├── index.html        # 演示页（提交入库）
    └── chapters.html     # 深入章节页，全部展开（提交入库）
```

## 长期维护

- **对照源码更新后**：按 [`content/13-maintenance.md`](content/13-maintenance.md) 的同步流程操作——查看 `sample/opencode` 从 `doc.config.json` 记录的 `commit` 到新版本的差异，核对常量与逻辑，更新受影响的 `content/*.md`，更新 `doc.config.json` 的 `source.version`、`source.commit`、`docVersion`、`updated`，在 `CHANGELOG.md` 记录，最后 `node build.mjs` 并提交。
- **新增章节**：在 `content/` 下按序号命名（如 `14-mcp-skills.md`），写好 front matter（`level`、`minutes`、`summary`、`tags`、`questions`），构建器会校验编号连续、章节以 `# ` 开头、代码围栏成对、表格列数一致。
- **新增互动组件**：在 `content/00-start.md` 里写 `:::widget <name>`，然后在 `build.mjs` 的 `WIDGETS` 白名单和 `site/app.js` 中实现，并在 `continue-links.json` 按需登记「继续看」来源；详见维护指南。
- **Markdown 子集**：标题、段落、列表（最多两层缩进）、表格、引用块、围栏代码块、分隔线、行内格式化、`open:<章节>|<小节标题>` 深链；不支持原始 HTML。
- **可复现构建**：生成产物不写入当前时间，`--check` 可在 CI 中防止忘记重建页面。
