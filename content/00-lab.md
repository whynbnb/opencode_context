---
layout: lab
title: 运行时实验台：后台任务、子代理与 Shell
tagline: 三个互相咬合的运行时机制：一步步看任务转入后台、子代理怎样回报、Shell 命令如何经过解析、权限与输出捕获。所有实验都在当前页面内完成。
---
# 运行时实验台：后台任务、子代理与 Shell

> 下面的沙盘是**教学模拟**：不会执行真实命令，也不会读写真实会话。常量、状态名与字段来自当前对照源码，计数和耗时是示意值；每个沙盘下方的「继续看」直达对应细化章节。

## 先看全景：一条会互相唤醒的链路

父会话派生子代理，子代理又在自己的会话里启动一个后台 Shell。子代理首次空闲时还有未完成后台工作，于是先回报 `state="running"` 与等待列表；Shell 真正完成后先唤醒子会话，子会话收尾后再给出最终报告。

:::widget runtimeflow

## 后台任务：从 start 到唤醒

后台任务的核心不是“后台线程”，而是一条可恢复的持久记录：`job` 表里的行、通知消息 ID、`job.ts` 里的内存注册表，以及决定何时唤醒父会话的 doorbell。这个显微镜可以单步看通知路径、`wait()` 分支与服务重启恢复。

:::widget jobflow

## Shell：解析、权限、执行与输出

Shell 工具跑的是非交互 pipe 子进程，不是 PTY。选一条命令，看它如何被拆成子命令与 `external_directory` 请求、逐个经过权限求值、注入非交互环境变量，并在超长输出或超时后转成截断预览或后台任务。

:::widget shelllab

## 子代理：隔离上下文与合成回报

子代理是独立子会话：历史从零开始，只继承 Location / 权限 / metadata。在这个编排台里派生子代理、在子会话里启动后台 Shell、切换 `subagent_join`、续聊，并观察父会话压缩后仍保留的 `<subagents>` 列表。

:::widget subagentlab

## 对应细化章节

三个机制的完整规则、源码位置与边界条件分布在各自的模块里：

- [后台任务：Job 生命周期、通知与恢复](open:session-03-background-jobs)
- [子代理：派发、后台协作与回报](open:agent-03-subagents)
- [Shell 执行：解析、权限、后台化与输出](open:tools-03-shell-execution)
- 已有总览：[后台任务、回退与数据保留](open:session-02-jobs-revert-retention)、[Shell 与权限引擎](open:tools-02-shell-permissions)、[执行生命周期](open:04-step-lifecycle)

> 演示视图与模块章节各自独立、都在同一个 HTML 内切换；每个沙盘底部都能跳到对应小节，对应小节末尾也会出现「运行时演示里」反链。
