---
layout: cheatsheet
tagline: 最简单的上手路径：三步跑起来，再按主题查一条做法；每张卡片底部的「继续看」直达完整章节的小节。
---
# OpenCode 速查卡

## 三步上手

1. **启动**：在项目目录运行 `opencode` 打开 TUI；也可以用 `opencode /path/to/project` 指定目录，或 `opencode run "修复失败的测试"` 一次性执行。
2. **登录并选模型**：在 TUI 输入 `/connect` 选择 Provider 完成登录（或填 API Key），再用 `/models` 切换模型；也可以在 `.opencode/opencode.jsonc` 里写 `"model": "provider/model"`。
3. **直接提任务**：用自然语言说明要改什么；需要动文件或执行命令时按提示批准，完成后用 `/undo` 撤销、`/redo` 重做，用 `/diff` 查看改动。

> 第一次在某个项目里使用，先输入 `/init` 让 Agent 生成 `AGENTS.md`；准备提交前输入 `/review` 让它审查未提交的改动。

:::widget cheatsheet

## 怎么用这张速查卡

- 上面的卡片只给**最省事的做法**和 1–4 条要点；卡片底部的「继续看」直接跳到详细章节的对应小节，讲原理而不只是步骤。
- 需要系统了解某个主题（权限、Agent、Provider、压缩……）时，点顶部「模块」进入模块地图；所有可配置项与可复制的 JSONC / Markdown 配方在 [配置手册](open:config-01-overview) 与 [配置配方](open:config-02-examples)。
- 想动手看一次请求如何装配上下文，打开 [上下文演示](#/demo)；速查卡与模块章节、演示互不混排，各自是独立视图。
