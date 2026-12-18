---
level: beginner
minutes: 6
summary: Git tags as analysis nodes: the v2.6.0 starting point, a one-line verdict per tag, and a per-module upgrade impact index.
tags: [Releases, Tags, Diffs, Upgrades]
questions:
  - Which version is the baseline for this sync, and why use tags as nodes?
  - Which tags appeared after v2.6.0, and what did each version mainly change?
  - Which chapters are affected by version changes, and where should I start reading?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# Release Nodes: From v2.6.0 to v2.6.4

:::detail Scope and source
> Corresponding source: the git history of `sample/opencode`. These docs use tags as analysis nodes, comparing tag by tag starting from **v2.6.0** (`git diff <tag> <tag>`); earlier tags are out of scope. Every factual statement in the chapters has been checked against the latest tag **v2.6.4** (`a448ad5c1c`).
>
> Want the history before v2.6.0? See the [Milestone Timeline](open:versions-05-milestones), which adds the feature milestones of the predecessor, v0 and v1.
:::

## 1. Scope: Tags as Analysis Nodes

:::card Starting point and nodes
- Starts at `v2.6.0` (`9399e28ed5`, 2026-12-17); earlier tags such as `v2.5.x` are ignored.
- Node chain: `v2.6.0` → `v2.6.1` → `v2.6.3` → `v2.6.4`.
- There is no `v2.6.2` tag in the repository.
:::

:::card Selection and untagged commits
- Only differences and new features for the 8 technical modules are marked; desktop, TUI, performance, CI, site and dashboards are not listed.
- `dev` is 57 commits ahead of `v2.6.4` and is not a version node; only one of them touches the core (an MCP fix).
:::

:::detail Scope notes
- **Starting point**: `v2.6.0` (`9399e28ed5`, 2026-12-17). Earlier tags such as `v2.5.x` are ignored.
- **Nodes**: `v2.6.0` → `v2.6.1` (`a16cfc2336`) → `v2.6.3` (`af61279cc0`) → `v2.6.4` (`a448ad5c1c`); there is **no `v2.6.2`** tag in the repository.
- **Selection**: only **differences and new features** relevant to the docs' 8 technical modules (Context, Session, Agent, Tools, Model, Extend, Config, Server) are marked; desktop (Rust/Rune), terminal UI shortcuts, performance, CI, site and data dashboards are not listed one by one.
- **Untagged commits**: `dev` is 57 commits ahead of `v2.6.4` and is not a version node; only one of them touches the core (an MCP fix, noted at the end of this chapter).
:::

## 2. Version Node Overview

:::card v2.6.0 → v2.6.1
- 2026-12-17, `a16cfc2336`, 33 commits since the previous node.
- Desktop-only fixes and tweaks; no core or server changes.
:::

:::card v2.6.1 → v2.6.3
- 2026-12-17, `af61279cc0`, 56 commits since the previous node.
- Standalone temp-dir instruction, stable `/goal` prefix, persistent terminals, revert snapshots and MCP disconnect fixes.
:::

:::card v2.6.3 → v2.6.4
- 2026-12-18, `a448ad5c1c`, 275 commits since the previous node.
- Head/tail tool output truncation, audio models and transcription image context, HTTP ETag / SSE compression / keep-alive.
:::

:::detail Version node overview table
| Tag | Commit | Date | Since previous node | Verdict | Details |
| --- | --- | --- | --- | --- | --- |
| `v2.6.0` | `9399e28ed5` | 2026-12-17 | Baseline | Starting point for this diff analysis | This chapter |
| `v2.6.1` | `a16cfc2336` | 2026-12-17 | 33 commits | Desktop-only fixes and tweaks; no core or server changes | [v2.6.0 → v2.6.1](open:versions-02-v2-6-1) |
| `v2.6.3` | `af61279cc0` | 2026-12-17 | 56 commits | Standalone temp-dir instruction, stable `/goal` prefix, persistent terminals, revert snapshots and MCP disconnects | [v2.6.1 → v2.6.3](open:versions-03-v2-6-3) |
| `v2.6.4` | `a448ad5c1c` | 2026-12-18 | 275 commits | Head/tail tool output truncation, audio models and image context for transcription, HTTP ETag / SSE compression / keep-alive | [v2.6.3 → v2.6.4](open:versions-04-v2-6-4) |

Commit counts come from `git rev-list --count <old>..<new>` and include desktop and release commits; they only indicate release size.
:::

## 3. Impact by Module

:::card Context and tools
- `ToolOutput` moves from prefix truncation to head and tail halves; `core/temp-dir` splits out of `core/environment` as its own instruction.
- `/goal` reminders become durable so the prefix stays stable after compaction; shell pipe commands get non-interactive environment defaults.
- `read` media results include path and mime; persistent terminals resolve the configured shell when `command` is omitted; persistent Code Mode REPL guidance.
:::

:::card Models and Providers
- Chat models with audio input can handle transcription and accept image context.
- GitHub Copilot supports image models.
- Claude quota errors keep the rejected usage window.
:::

:::card Sessions, config and extensions
- `revert.stage` with `files: false` skips Git snapshot capture, restore and diff, leaving `snapshot` empty.
- MCP OAuth discovery accepts the Entra `{tenantid}` template.
- Directory and skill watchers are steadier at boot and on resubscribe.
:::

:::card Server and config scope
- Catalog JSON GETs support weak ETag and 304; `/api/event` compresses when the client explicitly accepts gzip; HTTP keep-alive rises to 60 seconds.
- Configuration Handbook options and defaults did not change, only version references; `agent.request` is still not consumed.
:::

:::detail Impact by module and where to read
| Module | Key changes from v2.6.0 → v2.6.4 | Where to read |
| --- | --- | --- |
| Context Management | `ToolOutput` moves from prefix truncation to **head and tail halves**; `core/temp-dir` splits out of `core/environment` as its own instruction (removed on remote machines); `/goal` reminders become durable so the prefix stays stable after compaction | [Tool Output and Media](open:07-limits-media-tools), [Instruction System](open:05-instructions), [v2.6.1 → v2.6.3](open:versions-03-v2-6-3) |
| Tools & Permissions | Shell pipe commands get non-interactive environment defaults; `read` media results include path and mime; persistent terminals resolve the configured shell when `command` is omitted; persistent Code Mode REPL guidance | [Shell and the Permission Engine](open:tools-02-shell-permissions), [Tool Registration, Execution, and Snapshots](open:tools-01-tool-registry) |
| Models & Providers | Chat models with audio input can handle transcription and accept image context; GitHub Copilot supports image models; Claude quota errors keep the rejected usage window | [Provider and Model Resolution](open:model-01-providers-models-auth), [@opencode/ai Request Channel and Retry](open:model-02-ai-route-retry), [v2.6.3 → v2.6.4](open:versions-04-v2-6-4) |
| Sessions & Storage | `revert.stage` with `files: false` skips Git snapshot capture, restore and diff, leaving `snapshot` empty | [Background Jobs, Revert, and Data Retention](open:session-02-jobs-revert-retention) |
| Config & Extensions | MCP OAuth discovery accepts the Entra `{tenantid}` template; directory and skill watchers are steadier at boot and on resubscribe | [Plugin Extensions and MCP](open:extend-02-plugins-mcp), [Configuration System](open:extend-01-config) |
| Server & Clients | Catalog JSON GETs support weak ETag and 304; `/api/event` compresses when the client explicitly accepts gzip; HTTP keep-alive rises to 60 seconds | [HTTP API, Event Streams, and SDK](open:server-01-http-api-events-sdk), [Clients, Automation, and Runtime Forms](open:server-02-clients-automation-runtime) |

The Configuration Handbook's options and defaults did not change, so only its version references move to v2.6.4; `agent.request` is still not consumed by the v2.6.4 request path.
:::

## 4. Note: dev Commits After v2.6.4

:::card dev branch status
- `dev` is 57 commits ahead of `v2.6.4`, untagged; apart from one core fix they are all desktop changes.
- The MCP fix: same-origin OAuth requests carry the server's configured `headers`, cross-origin requests do not; it has not entered any tag yet.
:::

:::detail dev commits after v2.6.4
`dev` is 57 commits ahead of `v2.6.4` (untagged), and apart from one core fix they are all desktop changes: MCP OAuth requests to a **same-origin** URL now carry that server's configured `headers` (cross-origin requests still do not), changed in `loggedFetch` in `packages/core/src/mcp/oauth.ts` (`b82cfd4a48`). It has not entered any tag yet; it will be filed under the matching release once the next tag is cut.
:::

## 5. Source Index

:::detail Source locations
- Reference repository: git history of `sample/opencode` (local reference, not distributed with this repository)
- Node listing: `git -C sample/opencode tag --sort=creatordate`, `git -C sample/opencode rev-list --count <oldTag>..<newTag>`
- Diff command: `git -C sample/opencode diff --stat <oldTag> <newTag> -- packages/core/src packages/schema/src packages/ai/src packages/server/src packages/protocol/src packages/plugin/src`
:::
