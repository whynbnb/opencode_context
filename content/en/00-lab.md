---
layout: lab
title: "Runtime Lab: Background Jobs, Subagents and Shell"
tagline: Three interlocking runtime mechanisms: step through a task moving to the background, a subagent reporting back, and a shell command moving through parsing, permissions and output capture. Every lab runs inside this page.
---
# Runtime Lab: Background Jobs, Subagents and Shell

> The benches below are **teaching simulations**: they do not execute real commands or touch real sessions. Constants, state names and fields come from the reference source at the recorded tag; counts and timings are illustrative. The "Continue reading" chips under each bench jump straight to the matching deep-dive chapters.

## Overview: a chain that wakes itself

A parent session spawns a subagent, and the subagent starts a background shell in its own session. When the subagent first goes idle it still has unfinished background work, so it reports `state="running"` with a wait list first; when the shell truly finishes, it wakes the child session first, and the child sends its final report after wrapping up.

:::widget runtimeflow

## Background jobs: from start to wake-up

A background job is not a background thread; it is a recoverable durable record: a row in the `job` table, a notification message ID, the in-memory registry in `job.ts`, and the doorbell that decides when to wake the parent session. This microscope lets you step through the notification path, the `wait()` branch and server-restart recovery.

:::widget jobflow

## Shell: parse, permission, execute, output

The shell tool runs non-interactive pipe subprocesses, not a PTY. Pick a command and watch it split into subcommands and `external_directory` requests, pass through permission evaluation one by one, receive non-interactive environment variables, and become either a truncated preview or a background job when output is huge or time runs out.

:::widget shelllab

## Subagents: isolated context and synthetic reports

A subagent is an independent child session: history starts from zero, inheriting only Location / permissions / metadata. On this bench, spawn a subagent, start a background shell inside it, toggle `subagent_join`, continue the conversation, and watch the `<subagents>` list survive parent compaction.

:::widget subagentlab

## Deep-dive chapters

The full rules, source locations and edge cases for the three mechanisms live in their own modules:

- [Background Jobs: Job Lifecycle, Notifications and Recovery](open:session-03-background-jobs)
- [Subagents: Dispatch, Background Collaboration and Reports](open:agent-03-subagents)
- [Shell Execution: Parsing, Permissions, Backgrounding and Output](open:tools-03-shell-execution)
- Existing overviews: [Background Jobs, Revert, and Data Retention](open:session-02-jobs-revert-retention), [Shell and Permission Engine](open:tools-02-shell-permissions), [Execution Lifecycle](open:04-step-lifecycle)

> Demo views and module chapters stay separate and switch inside the same HTML file; every bench links to matching sections, and targeted sections show a "In the runtime lab" backlink.
