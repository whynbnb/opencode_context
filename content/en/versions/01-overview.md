---
level: beginner
minutes: 8
summary: "Git tags as analysis nodes: the v2.6.0 starting point, a one-line verdict per tag, a per-module upgrade impact index and cross-tag theme evolution checked against v2.6.7."
tags: [Releases, Tags, Diffs, Upgrades]
questions:
  - Which version is the baseline for this sync, and why use tags as nodes?
  - Which tags appeared after v2.6.0, and what did each version mainly change?
  - Which chapters are affected by version changes, and where should I start reading?
  - Across tags, how did compaction, sessions, models, and extensions evolve?
source: OpenCode v2.6.7 (adc7011828)
---
# Release Nodes: From v2.6.0 to v2.6.7

:::detail Scope and source
> Corresponding source: the git history of `sample/opencode`. These docs use tags as analysis nodes, comparing tag by tag starting from **v2.6.0** (`git diff <tag> <tag>`); earlier tags are out of scope. Every factual statement in the chapters has been checked against the latest tag **v2.6.7** (`adc7011828`).
>
> Want the history before v2.6.0? See the [Milestone Timeline](open:versions-05-milestones), which adds the feature milestones of the predecessor, v0 and v1.
:::

## 1. Scope: Tags as Analysis Nodes

:::card Starting point and nodes
- Starts at `v2.6.0` (`9399e28ed5`, 2026-12-17); earlier tags such as `v2.5.x` are ignored.
- Node chain: `v2.6.0` → `v2.6.1` → `v2.6.3` → `v2.6.4` → `v2.6.5` → `v2.6.6` → `v2.6.7`.
- There is no `v2.6.2` tag in the repository.
:::

:::card Selection and untagged commits
- Only differences and new features for the 8 technical modules are marked; desktop, TUI, performance, CI, site and dashboards are not listed.
- `origin/dev` is 247 commits ahead of `v2.6.7` (tip `9605bd3eac`) and is not a version node; 13 of them touch the architecture (see §4).
- The MCP OAuth same-origin headers fix (`b82cfd4a48`) from the old note is now part of `v2.6.5`, no longer untagged.
:::

:::detail Scope notes
- **Starting point**: `v2.6.0` (`9399e28ed5`, 2026-12-17). Earlier tags such as `v2.5.x` are ignored.
- **Nodes**: `v2.6.0` (`9399e28ed5`) → `v2.6.1` (`a16cfc2336`) → `v2.6.3` (`af61279cc0`) → `v2.6.4` (`a448ad5c1c`) → `v2.6.5` (`224ee6e2b7`) → `v2.6.6` (`bd15a6c20e`) → `v2.6.7` (`adc7011828`); there is **no `v2.6.2`** tag in the repository.
- **Selection**: only **differences and new features** relevant to the docs' 8 technical modules (Context, Session, Agent, Tools, Model, Extend, Config, Server) are marked; desktop (Rust/Rune), terminal UI shortcuts, performance, CI, site and data dashboards are not listed one by one.
- **Untagged commits**: `origin/dev` is 247 commits ahead of `v2.6.7` (tip `9605bd3eac`) and is not a version node; the 13 architecture-related commits are listed in §4 and are not yet in any tag chapter.
- **Fact checks at v2.6.7**: the OpenAPI counts stay at 175 paths / 217 operations / 33 tags (experimental namespace: 79 paths / 101 operations); there are 79 database migrations (new `20261218030000_session_doorbell`); Configuration Handbook options and defaults are unchanged, `agent.request` is still not consumed by the request path, and the LSP runtime is still a TODO.
:::

## 2. Version Node Overview

:::card v2.6.0 → v2.6.1
- 2026-12-17, `a16cfc2336`, 33 commits since the previous node.
- Desktop-only fixes and tweaks; no core or server changes.
:::

:::card v2.6.1 → v2.6.3
- 2026-12-17, `af61279cc0`, 56 commits.
- Standalone temp-dir instruction, stable `/goal` prefix, persistent terminals, revert snapshots and MCP disconnect fixes.
:::

:::card v2.6.3 → v2.6.4
- 2026-12-18, `a448ad5c1c`, 275 commits since the previous node.
- Head/tail tool output truncation, audio models and transcription image context, HTTP ETag / SSE compression / keep-alive.
:::

:::card v2.6.4 → v2.6.5
- 2026-12-19, `224ee6e2b7`, 441 commits (about 20 core-related; the rest is desktop work).
- Continuing after empty stop responses, immediate first delta, durable doorbell for session wake, stateless Code Mode `llm()`, question-guidance revert, Claude tool aliases and Google AI default Gemini Helium.
:::

:::card v2.6.5 → v2.6.6
- 2026-12-20, `bd15a6c20e`, 61 commits.
- GUI plugins on Web and remote servers (`include=files` / `revision` + file bundle limits); almost everything else is desktop performance and UI.
:::

:::card v2.6.6 → v2.6.7
- 2026-12-20, `adc7011828`, 125 commits.
- Local GUI plugin folders watched for any file edit and revision refresh; the rest is desktop Rune performance, Web wasm code splitting and cli-rs/TUI iteration.
:::

:::detail Version node overview table
| Tag | Commit | Date | Since previous node | Verdict | Details |
| --- | --- | --- | --- | --- | --- |
| `v2.6.0` | `9399e28ed5` | 2026-12-17 | Baseline | Starting point for this diff analysis | This chapter |
| `v2.6.1` | `a16cfc2336` | 2026-12-17 | 33 commits | Desktop-only fixes and tweaks; no core or server changes | [v2.6.0 → v2.6.1](open:versions-02-v2-6-1) |
| `v2.6.3` | `af61279cc0` | 2026-12-17 | 56 commits | Standalone temp-dir instruction, stable `/goal` prefix, persistent terminals, revert snapshots and MCP disconnects | [v2.6.1 → v2.6.3](open:versions-03-v2-6-3) |
| `v2.6.4` | `a448ad5c1c` | 2026-12-18 | 275 commits | Head/tail tool output truncation, audio models and image context for transcription, HTTP ETag / SSE compression / keep-alive | [v2.6.3 → v2.6.4](open:versions-04-v2-6-4) |
| `v2.6.5` | `224ee6e2b7` | 2026-12-19 | 441 commits | Empty-response continuation, immediate first delta, durable doorbell, stateless `llm()`, question-guidance revert, Claude tool aliases and Gemini Helium | [v2.6.4 → v2.6.5](open:versions-06-v2-6-5) |
| `v2.6.6` | `bd15a6c20e` | 2026-12-20 | 61 commits | GUI plugins on Web/remote servers (file bundles and revision conditional responses); the rest is desktop | [v2.6.5 → v2.6.6](open:versions-07-v2-6-6) |
| `v2.6.7` | `adc7011828` | 2026-12-20 | 125 commits | Local GUI plugin folder watching; the rest is desktop/Web/cli-rs | [v2.6.6 → v2.6.7](open:versions-08-v2-6-7) |

Commit counts come from `git rev-list --count <old>..<new>` and include desktop and release commits; they only indicate release size.
:::

## 3. Impact by Module

:::card Context and execution
- Empty stop responses now continue automatically up to twice, then fail with `empty-response`; the first streamed delta publishes immediately and later chunks batch at 100ms.
- Dynamic question-tool guidance is reverted (only shell/write/edit remain); the Trinity template drops the placeholder and keeps a static clarification line.
- Head/tail tool output truncation, standalone temp-dir instruction, stable `/goal` prefix and stateless Code Mode `llm()`.
:::

:::card Sessions and storage
- A durable doorbell replaces split wake state (`session_v2.doorbell` + migration 79), with `wake`/`poke` separated, silence on stop/revert and reclamation of orphaned/Code Mode subtrees.
- `Job.completeBackground` no longer moves `wake_on_restart`; inbox and subagent report admission return a typed `NotFoundError` on concurrent session deletion.
- `revert.stage` with `files: false` skips Git snapshots (v2.6.4).
:::

:::card Tools, models and providers
- Code Mode `llm()` runs on stateless `Generate.text` (`respond` tool, tool_choice fallback, `retryOneShot`, low→minimal→none variant preference).
- Claude Agent accepts bare tool names (`toolAliases`); Google AI plan defaults to `gemini-helium`; the built-in catalog refresh adds Gemini Helium and other models.
- Audio chat models / transcription image context, Copilot image models and Claude quota window JSON are preserved.
:::

:::card Extensions, server and config
- GUI plugins on Web/remote get a file bundle (`Plugin.GuiFile`, 16-level / 512-file / 2 MiB / 16 MiB limits, `revision` conditional response), and local folders watch for edits.
- MCP OAuth sends configured headers to same-origin requests only; `session.permission.list` no longer boots idle Locations; weak HTTP ETag / SSE gzip / keep-alive.
- Config edits on absent paths are no-ops; options and defaults are unchanged; five new Tear model test groups.
:::

:::detail Impact by module and where to read
| Module | Key changes from v2.6.0 → v2.6.7 | Where to read |
| --- | --- | --- |
| Context Management | Continuing empty stop responses (at most twice; 3 consecutive empty stops fail), immediate first delta, question-guidance revert (only shell/write/edit; Trinity keeps a static line), head/tail tool output truncation, standalone temp-dir instruction, durable `/goal` reminder, stateless Code Mode `llm()` | [Execution Lifecycle](open:04-step-lifecycle), [System Prompt](open:06-system-prompt), [Request Anatomy](open:02-request-assembly), [Tool Output and Media](open:07-limits-media-tools), [Instruction System](open:05-instructions), [v2.6.5](open:versions-06-v2-6-5) |
| Tools & Permissions | Shell non-interactive environment defaults, `read` media path/mime, Code Mode `llm()` via `Generate.text` and `retryOneShot`; see the PTY chapter for the split between PTY/persistent terminals and the Shell tool | [Tool Registration, Execution, and Snapshots](open:tools-01-tool-registry), [Shell and the Permission Engine](open:tools-02-shell-permissions), [PTY and Persistent Terminals](open:server-03-pty) |
| Sessions & Storage | Durable doorbell replaces `wake_on_restart` transfers; `wake`/`poke`, `Silenced`, revert-commit silence, `abandonSubtrees` reclamation and simplified `Job.completeBackground`; empty-response continuation and first-delta publishing belong to execution lifecycle | [Events and Projection](open:session-01-event-store), [Background Jobs, Revert, and Data Retention](open:session-02-jobs-revert-retention), [Execution Lifecycle](open:04-step-lifecycle) |
| Models & Providers | Claude Agent bare tool names (`toolAliases`), Google AI plan default Gemini Helium, built-in catalog refresh (Gemini Helium/GLM 5.3 Fast/Kimi K3.1 Pro Fast/Muse Ember 1.1), audio/transcription image context, Copilot image models, Claude quota usage window | [Provider and Model Resolution](open:model-01-providers-models-auth), [@opencode/ai Request Channel and Retry](open:model-02-ai-route-retry), [v2.6.4](open:versions-04-v2-6-4), [v2.6.5](open:versions-06-v2-6-5) |
| Config & Extensions | MCP OAuth same-origin headers, Entra `{tenantid}` template, watcher robustness, local GUI plugin folder watching (ignores `.git/node_modules/target`), Web/remote GUI plugin file bundles and `revision`, config edit no-op protection, Tear model tests | [Configuration System](open:extend-01-config), [Plugin Extensions and MCP](open:extend-02-plugins-mcp), [Configuration Recipes](open:config-02-examples), [v2.6.6](open:versions-07-v2-6-6), [v2.6.7](open:versions-08-v2-6-7) |
| Server & Clients | `session.permission.list` no longer boots idle Locations, catalog JSON GET weak ETag/304, `/api/event` gzip compression, 60s keep-alive, GUI plugin `include=files` / `revision`, OpenAPI counts stay at 175/217, plus new ACP/PTY/TUI/Desktop chapters | [HTTP API, Event Streams, and SDK](open:server-01-http-api-events-sdk), [Clients, Automation, and Runtime Forms](open:server-02-clients-automation-runtime), [PTY and Persistent Terminals](open:server-03-pty), [ACP Server](open:server-04-acp), [TUI Architecture](open:server-05-tui), [Desktop Architecture](open:server-06-desktop) |

The Configuration Handbook's options and defaults did not change, so only its version references move to v2.6.7; `agent.request` is still not consumed by the v2.6.7 request path, and the LSP runtime is still a TODO.
:::

## 4. Theme Evolution: How Capability Lines Changed

:::card Compaction and context
- v2.6.3: the temp-dir instruction became standalone; `/goal` moved from a temporary insertion to a persistent message so the prefix stays stable after compaction.
- v2.6.4: tool output is truncated by halves at the head and tail, with the full content written to disk.
- v2.6.5: empty stop responses auto-continue (up to 2 times), the first streaming delta is published immediately, plus the question guidance fallback and the Trinity static question row.
:::

:::card Sessions and storage
- v2.6.3: persistent terminals resolve the configured shell per Location; message-only revert boundaries skip snapshots.
- v2.6.4: `revert.stage` with `files: false` skips Git snapshots.
- v2.6.5: the durable doorbell replaces scattered `wake_on_restart` state; `wake`/`poke` split, stop/revert silencing, orphan subtree cleanup, and `session.permission.list` no longer wakes idle Locations.
:::

:::card Models, providers, and tools
- v2.6.4: audio chat models and transcription image context, Copilot image models, quota usage windows.
- v2.6.5: Claude Agent accepts bare tool names (`toolAliases`); the Google AI default model moved to `gemini-helium`; built-in catalog refresh.
- v2.6.5: Code Mode `llm()` moved to stateless `Generate.text` and no longer resolves session history.
:::

:::card Extensions, config, and server
- v2.6.4: MCP OAuth accepts the Entra `{tenantid}` template; watcher robustness; weak ETag/304, SSE gzip, keep-alive raised to 60 seconds.
- v2.6.5: MCP OAuth only sends configured headers on same-origin requests; config-edit no-op protection; Tear model tests and concurrent-delete race fixes.
- v2.6.6–v2.6.7: GUI plugins support Web/remote file bundles and local directory watching; everything else is mostly desktop-side.
:::

:::detail Theme evolution table
| Theme | Key changes across tags | Details and chapters |
| --- | --- | --- |
| Compaction and context | Standalone temp-dir instruction and persistent `/goal` (v2.6.3); head/tail tool output truncation (v2.6.4); empty-response retry, immediate first delta, question guidance fallback (v2.6.5) | [v2.6.3](open:versions-03-v2-6-3), [v2.6.4](open:versions-04-v2-6-4), [v2.6.5](open:versions-06-v2-6-5), [Step Lifecycle](open:04-step-lifecycle) |
| Sessions and storage | Persistent terminal configured shell, message-only revert boundary (v2.6.3); `revert.stage` skips snapshots (v2.6.4); durable doorbell and `wake`/`poke` split (v2.6.5) | [v2.6.3](open:versions-03-v2-6-3), [v2.6.5](open:versions-06-v2-6-5), [Background Jobs, Revert, and Retention](open:session-02-jobs-revert-retention) |
| Models, providers, and tools | Audio/transcription and image context, quota windows (v2.6.4); Claude tool aliases, Gemini Helium default, stateless Code Mode `llm()` (v2.6.5) | [v2.6.4](open:versions-04-v2-6-4), [v2.6.5](open:versions-06-v2-6-5), [Provider and Model Resolution](open:model-01-providers-models-auth) |
| Extensions, config, and server | Entra template, watcher robustness, weak ETag/304, SSE gzip, 60s keep-alive (v2.6.4); MCP OAuth same-origin headers, config edit no-op protection (v2.6.5); GUI plugin remote bundles and directory watching (v2.6.6–v2.6.7) | [v2.6.4](open:versions-04-v2-6-4), [v2.6.5](open:versions-06-v2-6-5), [v2.6.6](open:versions-07-v2-6-6), [v2.6.7](open:versions-08-v2-6-7) |
:::

## 5. Note: dev Commits After v2.6.7

:::card dev branch status
- `origin/dev` is 247 commits ahead of `v2.6.7` (tip `9605bd3eac`), untagged, with 13 architecture-related commits.
- They include LiteLLM catalog enrichment, removing idle compaction, removing the `env_secrets` experiment and the standalone `webfetch` tool, and ACP quota error classification; none are in any tag yet and they are not written into the version chapters.
:::

:::detail dev commits after v2.6.7
`origin/dev` is 247 commits ahead of `v2.6.7` (untagged, tip `9605bd3eac`). The 13 commits relevant to the architecture modules are noted here only (none are in any tag yet):

1. `31fbdf3332` `fix(ai): send a provider identity's token on Amazon Bedrock` — `amazon-bedrock.ts` supports identity tokens.
2. `d8ca687219` `feat(core): enrich LiteLLM models from models.dev` — `plugin/provider/{discovery,litellm}.ts`.
3. `53dcaef96d` `feat(core): ship identity sign-in status` — cleans up identity flag APIs/types.
4. `8193043734` `refactor(core): remove idle compaction` — removes the idle compaction branch, flag and tests.
5. `2a8a5a6baf` `fix(schema): keep identifier order when a millisecond overflows the counter` — `schema/src/identifier.ts` and cli-rs `id.rs`.
6. `ea60307c66` `fix(ai): keep OpenAI Chat history valid for strict templates and reused tool indexes`.
7. `cc331f082d` `refactor: remove the env_secrets experiment` — removes the flag/service/instruction source/API and adds a cleanup migration.
8. `bad3ac130f` `fix(core): keep MCP OAuth sign-ins through refused, misnamed and scoped refreshes`.
9. `3124a17573` `feat(ai): support decisions on Azure OpenAI and Google Vertex AI`.
10. `e7d1671fb7` `fix(cli): stop opencode run waiting on inbox items that never wake the session`.
11. `aa41bc49e2` `feat(core): offer Persistent on Responses models that support disabled effort`.
12. `21fca10890` `refactor(core): remove standalone webfetch tool`.
13. `a5dcc7b583` `fix(acp): classify exhausted quota separately from internal errors`.

Among them, `8193043734` (remove idle compaction), `cc331f082d` (remove env_secrets) and `21fca10890` (remove standalone webfetch) will affect several chapters once the next tag is cut; sync them per the maintenance guide at that time.
:::

## 6. Source Index

:::detail Source locations
- Reference repository: git history of `sample/opencode` (local reference, not distributed with this repository)
- Node listing: `git -C sample/opencode tag --sort=creatordate`, `git -C sample/opencode rev-list --count <oldTag>..<newTag>`
- Diff command: `git -C sample/opencode diff --stat <oldTag> <newTag> -- packages/core/src packages/schema/src packages/ai/src packages/server/src packages/protocol/src packages/plugin/src`
- New node counts: `v2.6.4..v2.6.5` 441 commits, `v2.6.5..v2.6.6` 61, `v2.6.6..v2.6.7` 125
:::
