# OpenCode 2.x 大模型上下文维护机制文档

长期迭代的静态文档项目：用 HTML 页面（由 Markdown 源生成）详细说明 **OpenCode 2.0+** 如何维护大模型的上下文。

- 生成的站点入口：**[`docs/index.html`](docs/index.html)**（直接双击用浏览器打开即可，无外部依赖、无需网络）。
- 只覆盖 **2.0+ 架构**；1.0 及更早版本不在范围内。
- 当前对照源码：`opencode v2.6.0`（提交 `853d4fed00`），位于本地 `sample/opencode/`，已在 `.gitignore` 中忽略，不随本仓库分发。

## 内容一览

| 章节 | 主题 |
| --- | --- |
| 00 总览 | 分层架构、维护时机、术语（Boundary / Anchor / Checkpoint / Epoch / Native） |
| 01 请求解剖 | `select`/`load` 两阶段装配、System 提示词、工具快照、`baseTranscript`、`outputLimit`、亲和头 |
| 02 消息投影与历史边界 | 持久层形态、三种 Boundary、`messageEntries`、`toLLMMessages` 全类型规则、Assistant 重放、Checkpoint 渲染 |
| 03 执行生命周期 | `drain`、`advanceToStep`、`runStep`、物理尝试、恢复分支、输出续写、陈旧状态结算 |
| 04 指令系统 | 值/哈希/Delta/Blob、初始同步与增量、指令排序与缓存、纪元推进、revert 回滚 |
| 05 工具输出与媒体 | `ToolOutput` 截断落盘、附件与图片规范化、`unsupportedParts`、`boundMedia` 滞回、`MediaLimit` 学习 |
| 06 度量与预算 | `Token.estimate`、`estimatePrompt`、锚点、媒体估算、`calculateCeiling`、上下文用量分析 |
| 07 总结式压缩 | 触发与总控、摘要模板、NUDGE、`summarize`、`deliver` 收缩循环、五级转录退化 |
| 08 后台/空闲/原生压缩 | `precompute`、held summary 换入、`idle_compaction`、`compactNatively`、原生窗口重放约束 |
| 09 缓存与 Provider 适配 | 前缀友好布局、压缩缓存策略、TTL、OpenAI/Claude caps、`OptimizePlugin` |
| 10 配置与可观测性 | 配置项与热更新、Flags、持久/流事件、用量计费、HTTP 接口与日志排障 |
| 11 参考 | 常量速查、不变量、单页全流程伪代码、源码地图、FAQ |
| 12 维护指南 | 仓库结构、构建、源码同步流程、核对清单、覆盖矩阵、写作约定 |

## 构建

需要 Node 18+，**无第三方依赖**：

```bash
node build.mjs           # 重新生成 docs/index.html
node build.mjs --check   # 校验 docs/index.html 是否与 content/ 同步
```

`npm run build` 与 `npm run check` 是同一命令的别名。修改 `content/*.md`、`site/style.css`、`site/app.js`、`doc.config.json` 后请重新构建并提交 `docs/index.html`。

## 目录结构

```text
.
├── .gitignore            # 忽略 sample/、.DS_Store、node_modules
├── README.md
├── CHANGELOG.md          # 文档自身变更记录
├── doc.config.json       # 标题、文档版本、对照源码版本/提交
├── package.json
├── build.mjs             # 零依赖 Markdown → HTML 生成器（含校验）
├── site/
│   ├── style.css
│   └── app.js
├── content/              # 章节 Markdown 源（NN-name.md，按序号连续）
└── docs/
    └── index.html        # 生成产物（提交入库）
```

## 长期维护

- **对照源码更新后**：按 [`content/12-maintenance.md`](content/12-maintenance.md) 的同步流程操作——查看 `sample/opencode` 从 `doc.config.json` 记录的 `commit` 到新版本的差异，核对常量与逻辑，更新受影响的 `content/*.md`，更新 `doc.config.json` 的 `source.version`、`source.commit`、`docVersion`、`updated`，在 `CHANGELOG.md` 记录，最后 `node build.mjs` 并提交。
- **新增章节**：在 `content/` 下按序号命名（如 `13-mcp-skills.md`），构建器会校验编号连续、章节以 `# ` 开头、代码围栏成对、表格列数一致。
- **Markdown 子集**：标题（`#`–`####`）、段落、无序/有序列表（最多两层缩进）、表格、引用块、围栏代码块（带语言名）、分隔线、行内代码/加粗/斜体/删除线/链接；不支持原始 HTML（会被转义）。
- **锚点稳定性**：标题锚点由“章节文件名 + 标题文本”哈希生成，调整章节顺序或修改其它标题不会破坏既有链接。
- **可复现构建**：生成产物不写入当前时间，`--check` 可在 CI 中防止忘记重建页面。
