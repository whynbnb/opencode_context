---
level: beginner
minutes: 10
summary: A timeline of OpenCode feature milestones, from its predecessor (the original Go + Bubble Tea agent), the split and TypeScript rewrite, through v1's OpenTUI and multi-client expansion, to the v2 service-oriented rewrite.
tags: [Timeline, Milestones, v1, Predecessor]
questions:
  - What was OpenCode's predecessor, and why did Crush and OpenCode become two separate lines?
  - What were the key feature milestones in the v1 era?
  - What are the core architecture changes from v1 to v2?
source: OpenCode v2.6.7 (adc7011828)
---
# OpenCode Feature Milestone Timeline: Predecessor, v0, v1 and v2

:::detail Scope and source
> This chapter is a historical appendix to the Release Diffs module, extending the timeline before **v2.0** as requested: it covers OpenCode's predecessor, the early Go versions and the whole v1 era. The architecture analysis in this documentation still focuses on **2.0+**; the facts below are checked against the git history of `sample/opencode` (tags, commits and dates) and official release notes, with untagged commits used only to explain transition points. The current baseline is `v2.6.7` (`adc7011828`).
:::

## 1. Timeline Overview

:::card Predecessor and v0
- On 2025-03-21 Kujtim Hoxha committed the Go + Bubble Tea prototype; `v0.0.1` shipped as the first public release on 2025-04-21.
- On 2025-05-30 `f3da73553c` started the TypeScript rewrite; `v0.1.0` on 2025-06-12 formed the Go TUI + TS backend transition.
- v0.2–v0.15 added agent permissions, desktop/web packages, `opencode attach` and ACP support.
:::

:::card v1 era
- On 2025-10-31 `v1.0.0` rewrote the TUI on OpenTUI; Tauri desktop and Agent Skills followed.
- `v1.2` moved sessions to SQLite; `v1.3` embedded the Web UI and AI SDK v6; `v1.4–v1.14` brought OTLP and Effect migration.
- `v1.15–v1.18` exposed the Native API and worked on v2 in parallel.
:::

:::card v2 era
- On 2026-09-11 `v2.0.0` delivered the service-oriented rewrite; OpenCode 2.0 officially launched on 2026-10-12.
- `v2.1–v2.4` added persistent terminals, shared MCP connections, background subagents by default, desktop browser and video generation.
- On 2026-12-17 `v2.6.0` moved desktop and Web to Rune; `v2.6.4` on 2026-12-18 landed tool-output truncation and other fixes; `v2.6.7` on 2026-12-20 is the current docs baseline.
:::

:::timeline
- 2025-03-21 | Predecessor | TermAI / original Go prototype | Kujtim Hoxha's initial commit `4b0ea68d7a`: a terminal coding agent in Go + Bubble Tea; the first LSP support arrived on 2025-04-03, and early config still carried the TermAI name.
- 2025-04-21 | v0.0.1 | First public release | OpenAI, Anthropic, Gemini, Bedrock and Groq providers, SQLite sessions, tool calls, LSP and file-change tracking; the README pointed at `kujtimiihoxha/opencode`.
- 2025-05-30 | Predecessor | Split and TypeScript rewrite | The original Go line continued with Kujtim and Charm and was renamed Crush on 2025-07-30; the OpenCode mainline kept the name and rewrote: `f3da73553c` moved the TypeScript/Bun code into `packages/opencode` and removed `go.mod`.
- 2025-06-12 | v0.1.0 | Go TUI + TypeScript backend transition | `packages/tui` was still a Go/Bubble Tea client while the server moved to TypeScript/Bun; models.dev was integrated in early June and `opencode serve` arrived on 2025-06-24.
- 2025-08 | v0.2–v0.15 | Agent, desktop and protocol expansion | Agent-level permissions (Aug 12), the desktop/web package (Sep 15), `opencode attach` (Sep 17) and ACP support (Oct 20) landed, paving the way for 1.0's multi-client shape.
- 2025-10-31 | v1.0.0 | TUI rewritten on OpenTUI | OpenTUI (Zig + SolidJS) replaced the Go + Bubble Tea UI while connecting to the same server; it introduced the Ctrl+P command bar, session sidebar and more compact history.
- 2025-12-21 | v1.0 / v1.1 | Desktop and Agent Skills | The Tauri desktop app began shipping with releases in December; Agent Skills support (#5921) landed; v1.1.1 on 2026-01-04 added MCP resources.
- 2026-02-14 | v1.2 | Session storage moves to SQLite | v1.2.0 shipped; on Feb 16 `db migrate` added JSON → SQLite migration (#13874), moving sessions and messages into SQLite.
- 2026-03-22 | v1.3 | Embedded Web UI and AI SDK v6 | v1.3.0 shipped; the Web UI could then be embedded in the binary (#19299, Mar 26) and the project upgraded to AI SDK v6 (#18433, Mar 27).
- 2026-04-15 | v1.4–v1.14 | Effect migration and v2 groundwork | OTLP observability arrived in April (#21387); a standalone `packages/server` was split out and an Effect-style refactor began (#22492); the core event system moved to Effect on May 14 (#27415).
- 2026-06-05 | v1.15–v1.18 | Public native API and parallel v2 work | v1.16.0 added the public native API (#30828); in June–July the dev line worked in parallel on the Effect plugin host (#33111), v2 subagents and v2 MCP; v1.18.0 shipped on Jul 14.
- 2026-09-11 | v2.0.0 | Service-oriented rewrite | One background service, a rewritten HTTP API, `@opencode/client`, `@opencode/sdk`, Code Mode, background subagents and shell, 80+ built-in plugins with hot reload; v1 plugins and the old API are incompatible.
- 2026-10-12 | v2.0 | OpenCode 2.0 official launch | The official OpenCode 2.0 notes shipped; the v1.19 maintenance line continued, with v1.19.1 stopping session sharing on Oct 15.
- 2026-10 ~ 11 | v2.1–v2.4 | Capability expansion | Persistent terminals and TUI todos (v2.1), shared MCP connections and scripted worktree runs (v2.2), background subagents on by default (v2.3), built-in desktop browser, automations and video generation (v2.4).
- 2026-12-17 | v2.6.0 | Native desktop and Web on Rune | Desktop moved from Electron to Rust/Rune, with desktop and Web sharing the same native UI; v2.6.1 and v2.6.3 followed with fixes.
- 2026-12-18 | v2.6.4 | Context and model fixes | Head/tail tool-output truncation, audio and image context for transcription, weak HTTP ETag and SSE optimizations.
- 2026-12-20 | v2.6.7 | Docs baseline | The latest tag `adc7011828`: v2.6.5–v2.6.7 bring empty-response continuation, the durable doorbell, stateless `llm()`, GUI plugin Web/remote files and folder watching; all body facts are checked against this version.
:::

## 2. Predecessor and v0: Go Prototype, Split and TypeScript Rewrite

:::card The first project
- On 2025-03-21 Kujtim Hoxha committed the initial baseline `4b0ea68d7a`, followed within days by the initial agent, tools and LSP.
- `v0.0.1` (2025-04-21) was a Go 1.24 + Bubble Tea terminal TUI with multiple providers, SQLite sessions, LSP and file-change tracking.
- From May 2025 the SST team pushed a TypeScript/Bun rewrite; models.dev arrived on 2025-06-05 and `opencode serve` on 2025-06-24.
:::

:::card The split: Crush and OpenCode
- In mid-2025 a dispute over direction and branding arose: the original Go line continued with Kujtim and Charm and was renamed Crush on 2025-07-30.
- SST (later Anomaly) kept the OpenCode name and completed the TypeScript rewrite; the two lines are separate continuations.
- Predecessor keywords: Go + Bubble Tea, multi-provider terminal agent, early LSP.
:::

:::card v0 milestones
- Early: first LSP (2025-04-03), custom commands (2025-05-09), MCP and models.dev (2025-06).
- Middle: `opencode serve` (2025-06-24), auto-formatting and early hooks (2025-06-26), new message format and AI SDK v5 (2025-07).
- Late: agent-level permissions (2025-08-12), desktop/web package (2025-09-15), `opencode attach` (2025-09-17), ACP (2025-10-20).
:::

:::detail Predecessor and v0 details
### 2.1 The First Project (2025-03 ~ 2025-06)

- On 2025-03-21, Kujtim Hoxha committed `initial` at `4b0ea68d7a`, followed within days by the initial agent, tools and LSP; this is the starting point preserved in the history of today's `anomalyco/opencode` repository.
- `v0.0.1` (2025-04-21, `54edc4ec31`) was a Go 1.24 + Bubble Tea terminal TUI with multiple providers, SQLite sessions, LSP integration, file-change tracking and external-editor support; custom commands (#133) joined the era on 2025-05-09.
- Starting in May 2025, Dax Raad and the SST team joined and pushed for a TypeScript/Bun backend rewrite: `f3da73553c` (`sync`, 2025-05-30) moved the existing `js/` code into `packages/opencode/` and removed `go.mod`, and `v0.0.55` (2025-06-03) was already a Bun workspace. The README still carried the old Go description at the time, so the rewrite had not fully cut over yet.
- models.dev was integrated on 2025-06-05 (`db2bb32bcf`), replacing hand-written provider lists with a unified model catalog; `v0.1.0` (2025-06-12) still had the Go TUI in `packages/tui` while `packages/opencode` was already the TS backend, forming a transitional "Go client + TS server" architecture. `opencode serve` was added on 2025-06-24 (`4b26b43855`).

### 2.2 The Split: Crush and OpenCode

- In mid-2025 a public dispute arose over project direction, repository ownership and branding: the original Go project continued with Kujtim Hoxha and the Charm team and was relaunched as **Crush** on 2025-07-30; the SST side (later Anomaly) led by Dax Raad kept the **OpenCode** name and completed the TypeScript rewrite. The two lines are separate continuations, not upgrades of one another.
- The OpenCode 2.x architecture described in this chapter and the rest of the docs refers to the `anomalyco/opencode` (formerly `sst/opencode`) mainline; the local `sample/opencode` git history includes both the March 2025 Go commits and the TypeScript packages after the 2025-05-30 `sync`, so the early tags trace the predecessor.
- Three keywords are enough for the predecessor era: **Go + Bubble Tea**, **multi-provider terminal agent**, and **early LSP**. They set the product direction that v1 and v2 kept: terminal-first, provider-agnostic, LSP out of the box.

### 2.3 Feature Milestones of the v0 Era

| Date | Version/Node | Milestone | Evidence |
| --- | --- | --- | --- |
| 2025-04-03 | v0.0.1 | Initial LSP support | `cfdd687216` |
| 2025-05-09 | v0.0.41 | Custom commands with named arguments | `a58e607c5f` |
| 2025-06-03 | v0.1.0 | MCP support | `37c34fd39c` |
| 2025-06-05 | v0.1.0 | models.dev model catalog | `db2bb32bcf` |
| 2025-06-12 | v0.1.0 | TS/Bun workspace coexists with the Go TUI | tag `v0.1.0` |
| 2025-06-24 | v0.1.131 | `opencode serve` local server | `4b26b43855` |
| 2025-06-26 | v0.1.147 | Auto-formatting and early hooks | `8034ce8a57` |
| 2025-07-07 | v0.2.0 | New message format and AI SDK v5 | `f884766445` |
| 2025-07-13 ~ 08-07 | v0.3–v0.4 | TUI layout rework, export and scriptable API | tags `v0.3.0`–`v0.4.0` |
| 2025-08-12 | v0.4.34 | Agent-level permissions | `10735f93ca` |
| 2025-08-22 | v0.5.15 | Slash commands and the custom-command system | `133fe41cd5` |
| 2025-09-15 | v0.9.1 | New desktop/web app package | `725104572e` |
| 2025-09-17 | v0.9.9 | `opencode attach` connects to a remote server | `40c206c2f9` |
| 2025-10-20 | v0.15.10 | ACP (Agent Client Protocol) support | `f3f21194ae` |
| 2025-10-31 | v0.15.31 | Last 0.x tag before 1.0 | tag `v0.15.31` |
:::

## 3. v1: OpenTUI, Multi-client and Effect Migration (2025-10 ~ 2026-09)

:::card v1 feature milestones
- `v1.0.0` rewrote the TUI on OpenTUI (Zig + SolidJS); `v1.1.1` shipped Tauri desktop, MCP resources and Agent Skills.
- `v1.2` added `db migrate` to SQLite; `v1.3` embedded the Web UI and AI SDK v6; `v1.4` brought OTLP and split out `packages/server` to start the Effect refactor.
- `v1.15` moved core events to Effect; `v1.16` exposed the native API; `v1.18` worked on v2 in parallel; `v1.19.6` is the last 1.x tag.
:::

:::card Where v1 sits
- v1 completed two key migrations: TUI from Go/Bubble Tea to OpenTUI, and the core toward a standalone server with multiple clients.
- The v1 plugin system was underinvested; v2 made plugins a core mechanism with an incompatible new API.
- v1 → v2 upgrade: rewrite plugins, old server API and client contracts were rebuilt, terminal settings move to global `cli.json`.
:::

:::card v2 groundwork in late v1
- From 2026-04-15 `packages/server` was split out and an Effect-style service/event system appeared.
- On 2026-05-14 core events moved to Effect; then the public native API, the v2 Effect plugin host, v2 subagent tool and v2 MCP appeared.
- Groundwork ran on `dev` while `v1.18.x` and `v1.19.x` kept shipping patches; on 2026-09-11 `v2.0.0` became the mainline.
:::

:::detail v1 details
### 3.1 v1 Feature Milestones

| Tag | Date | Commit | Feature milestone |
| --- | --- | --- | --- |
| `v1.0.0` | 2025-10-31 | `b9a39b816c` | TUI rewritten on OpenTUI (Zig + SolidJS); Ctrl+P command bar, session sidebar, compact history; the old TUI was removed afterwards |
| `v1.1.1` | 2026-01-04 | `dc25669b6e` | Desktop (Tauri) distribution, MCP resources, Agent Skills support (2025-12-21, #5921) |
| `v1.2.0` / `v1.2.6` | 2026-02-14 / 02-16 | `ffc000de8e` / `fdad823edc` | v1.2.0 shipped; the v1.2 series added JSON → SQLite `db migrate` (#13874) and reworked the session timeline |
| `v1.3.0` | 2026-03-22 | `eb3bfffad4` | v1.3.0 shipped; then Web UI embedded in the binary (#19299, Mar 26), AI SDK v6 (#18433, Mar 27), git-backed review modes return (#18900, Mar 25) |
| `v1.4.0` | 2026-04-08 | `98325dcdc6` | OTLP observability (#21387); standalone `packages/server` split out on Apr 15 (#22492), starting the Effect refactor |
| `v1.15.0` | 2026-05-15 | `2662a4f955` | Core event system moved to Effect on May 14 (#27415); the v1.15 series improved the diff viewer, native LLM routing and more |
| `v1.16.0` | 2026-06-05 | `6cb74317a6` | Public native API (#30828); v2 session context epochs appear in the core (#30789) |
| `v1.18.0` | 2026-06 ~ 07-14 | `32696c425f` | Parallel v2 work on dev: Effect plugin host (#33111), v2 subagent (#34320), v2 MCP (#34513); v1.18.0 shipped on Jul 14 |
| `v1.19.0` | 2026-10-11 ~ 10-15 | `733b2c627e` | v1 maintenance line continues; v1.19.1 stopped session sharing on Oct 15 (#55718) |
| `v1.19.6` | 2026-11-17 | `f4e363c829` | Last 1.x tag (the v2 mainline takes over afterwards) |

- **Where v1 sits**: v1 completed two key migrations — TUI from Go/Bubble Tea to OpenTUI, and the core from a local process with embedded logic toward a standalone server with multiple clients (TUI / Desktop / Web / SDK).
- **The v1 plugin system**: v1 already offered hooks and plugins (custom tools, session hooks and so on), but the official 2.0 notes state that the v1 plugin system never got enough attention; v2 made plugins a core mechanism with an incompatible new API.
- **v1 → v2 incompatibilities** (know before upgrading): v1 plugins must be rewritten, the old server API and client contracts were rebuilt, and terminal settings move from layered `tui.json(c)` files to a global `cli.json` (auto-migrated).

### 3.2 v2 Groundwork in Late v1

- From 2026-04-15, `packages/server` was split out of the main package and an Effect-style service and event system began to appear.
- On 2026-05-14, `Add Effect-native core event system (#27415)` moved the core event system to Effect; the public native API arrived on 2026-06-04, the v2 Effect plugin host (#33111) on June 21, the v2 subagent tool (#34320) on June 28 and v2 MCP (#34513) on June 30.
- This groundwork ran in parallel on the `dev` branch while `v1.18.x` and `v1.19.x` kept shipping fixes and security patches; only when the `v2.0.0` tag was cut on 2026-09-11 did 2.0 become the mainline.
:::

## 4. v2: Service-Oriented and Plugin-First Rewrite (2026-09 ~ 2026-12)

:::card v2 architecture changes
- One local service, many interfaces: a single authenticated background service by default; TUI/Web/Desktop/CLI/scripts connect to the same process.
- `@opencode/client` discovers the service automatically; `@opencode/sdk` embeds the same engine in programs.
- HTTP API and data layer rewritten; source split into `core`, `schema`, `ai`, `server`, `protocol`, `plugin` and other packages.
:::

:::card Plugins and Code Mode
- 80+ built-in capabilities are internal plugins with hot reload; plugins transform registries and hook lifecycle points.
- Code Mode turns MCP and OpenAPI endpoints into script functions composed in the `@opencode/codemode` interpreter.
- Subagents and Shell can run in the background (subagents background by default since v2.3); context follows the assembly and compaction rules in the overview.
:::

:::card v2 feature milestones
- `v2.0.0` (2026-09-11) service-oriented rewrite; OpenCode 2.0 officially launched on 2026-10-12.
- `v2.1–v2.4` persistent terminals, shared MCP connections, background subagents by default, desktop browser and video generation.
- `v2.5` one connection per remote MCP server and stricter `plugin.use`; `v2.6.0` desktop/Web on Rune and auto-compaction matching providers; `v2.6.7` is the current baseline.
:::

:::detail v2 details and milestone table
### 4.1 Architecture Changes in v2

- **One local service, many interfaces**: 2.0 starts a single background service by default (loopback, authenticated); TUI, Web, Desktop, CLI and scripts all connect to the same process. `@opencode/client` discovers the service automatically, and `@opencode/sdk` embeds the same engine in programs.
- **API and data layer rebuilt**: the HTTP API was rewritten around a new contract, with sessions, events, permissions and plugin state centralized in the server; the 2.x source is split into `packages/core`, `schema`, `ai`, `server`, `protocol`, `plugin` and other packages (the chapters in these docs follow those packages).
- **Plugins become first-class**: 80+ built-in capabilities are implemented as internal plugins with hot reload; plugins can transform registries and hook into model requests, tool execution and other lifecycle points — see [Configuration System](open:extend-01-config), [Plugin Extensions and MCP](open:extend-02-plugins-mcp) and [Extension Development Guide](open:extend-03-extension-guide).
- **Code Mode and background work**: MCP servers and OpenAPI endpoints can become script functions composed inside the `@opencode/codemode` interpreter; subagents and shell commands can run in the background (subagents became background by default in v2.3), and context follows the assembly and compaction rules in [Context Overview](open:01-overview).

### 4.2 v2 Feature Milestones

| Tag | Date | Feature milestone |
| --- | --- | --- |
| `v2.0.0` | 2026-09-11 | The 2.0 release line begins: one background service, rewritten HTTP API, `@opencode/client`/`@opencode/sdk`, Code Mode, background subagents and shell, 80+ built-in plugins |
| Official 2.0 notes | 2026-10-12 | OpenCode 2.0 officially launched; v1.19 continued maintenance (v1.19.1 stopped session sharing on Oct 15) |
| `v2.1.0` | 2026-10-20 | Persistent terminals on Windows, TUI todo lists, long-running command improvements |
| `v2.2.0` / `v2.2.6` | 2026-10-27 / 11-06 | Shared MCP connections, GUI plugin themes and slots, scripted runs in worktrees, automatically archived runs |
| `v2.3.0` | 2026-11-13 | Background subagents on by default, quieter transcripts, jump back to an earlier prompt |
| `v2.4.0` | 2026-11-23 | Built-in desktop browser, Automations, video generation, new TUI look |
| `v2.5.0` | 2026-12-09 | One connection per remote MCP server, Copilot Auto tiers, home search across the server, stricter `plugin.use` policy |
| `v2.6.0` | 2026-12-17 | Desktop and Web move to Rust/Rune (Electron → Rune), auto-compaction matching official providers, two levels of subagents by default, MCP server skills and gateways |
| `v2.6.4` | 2026-12-18 | Head/tail tool-output truncation, audio and image context for transcription, weak HTTP ETag / SSE compression / keep-alive; see [v2.6.0 → v2.6.4](open:versions-04-v2-6-4) |
| `v2.6.5–v2.6.7` | 2026-12-19 ~ 12-20 | Current baseline: empty-response continuation, durable doorbell, stateless `llm()`, GUI plugin Web/remote files and local folder watching; see [Release Node Overview](open:versions-01-overview) |
:::

## 5. How to Use This Timeline with the Docs

:::card Reading paths by goal
- Only want the current architecture: start at [Context Overview](open:01-overview); the timeline only explains "why it looks like this today".
- Following v2.6.x details: start at [Release Node Overview](open:versions-01-overview) and read the diff chapters by tag (`v2.6.0 → v2.6.1 → v2.6.3 → v2.6.4 → v2.6.5 → v2.6.6 → v2.6.7`), each keeping only architecture-relevant diffs.
:::

:::card Migration assessment and scope
- Assessing v1 → v2 migration: read the architecture changes in §4.1 and incompatibilities in §3.1 first, then cross-check Config, HTTP API and SDK, and Security and Trust Boundaries.
- `v0.x`/`v1.x` milestones are historical background; for executable facts, trust the `v2.6.7` 2.x chapters.
:::

:::detail Reading paths (original)
- **Only want the current architecture**: start directly at [Context Overview](open:01-overview); this timeline only explains "why it looks like this today" and does not replace the 2.0+ module analysis.
- **Following v2.6.x details**: start at [Release Node Overview](open:versions-01-overview) and read the diff chapters by tag: [v2.6.0 → v2.6.1](open:versions-02-v2-6-1), [v2.6.1 → v2.6.3](open:versions-03-v2-6-3), [v2.6.3 → v2.6.4](open:versions-04-v2-6-4), [v2.6.4 → v2.6.5](open:versions-06-v2-6-5), [v2.6.5 → v2.6.6](open:versions-07-v2-6-6) and [v2.6.6 → v2.6.7](open:versions-08-v2-6-7); each section keeps only architecture-relevant diffs.
- **Assessing a v1 → v2 migration**: read the architecture changes in §4.1 and incompatibilities in §3.1 first, then cross-check [Configuration System](open:extend-01-config), [HTTP API and SDK](open:reference-04-http-api) and [Security and Trust Boundaries](open:security-01-trust-boundaries).
- **Scope note**: the `v0.x`/`v1.x` milestones are historical background; v1 plugin hooks, config fields and APIs do not represent the current 2.x implementation. For executable facts, trust the 2.x chapters at `v2.6.7`.
:::

## 6. Source Index

:::detail Source locations
- Reference repository: the full git history of `sample/opencode` (local reference, not distributed with this repository)
- Predecessor and v0: `git -C sample/opencode log --reverse` (starting at `4b0ea68d7a`), `git -C sample/opencode show v0.0.1:README.md`, `git -C sample/opencode tag --sort=creatordate` (`v0.0.1`, `v0.1.0`, `v0.15.31`)
- v1: `git -C sample/opencode log --oneline v1.0.0..v1.19.6`, `git -C sample/opencode show v1.0.0:packages/tui/go.mod` (the old Go package was still in the tree), `git -C sample/opencode log --oneline --grep="Effect-native core event system"`
- v2: `git -C sample/opencode log --oneline v2.0.0..v2.6.7`, `git -C sample/opencode show -s v2.0.0`, plus the per-tag comparisons in `content/versions/02-v2-6-1.md`, `03-v2-6-3.md`, `04-v2-6-4.md`, `06-v2-6-5.md`, `07-v2-6-6.md` and `08-v2-6-7.md` in this repository
- Note: GitHub release notes and the official 2.0 blog calibrate external nodes such as the official launch; verifiable repository facts (tag dates, commit IDs, file trees and CHANGELOG) take precedence.
:::
