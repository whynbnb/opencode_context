**English** | [简体中文](README.zh-CN.md)

# OpenCode 2.x Architecture Overview · Interactive Docs (Single-Page App)

A long-lived static documentation project: **single-page interactive HTML** (generated from Markdown sources) explains the **OpenCode 2.0+** architecture module by module. Context management is only one of the modules; every other area is its own view, cross-linked with the rest. All switching happens inside the same page — no new documents, no new tabs.

- **Chinese / English**: the `EN` / `中文` button in the top bar switches between Chinese and English in place (same HTML, no reload, hash unchanged); English content is mirrored under `content/en/`. See [Reading modes](#reading-modes-single-page-routing) item 10 and [Long-term maintenance](#long-term-maintenance).
- Single entry point: **[`docs/index.html`](docs/index.html)** (double-click to open in a browser; no external dependencies, no network required).
- **Runtime lab**: a dedicated visual view (`#/lab`) inside the same single page demos background jobs, subagents and shell through four interactive benches, with deep-dive chapters added under Sessions & Storage, Agents & Skills and Tools & Permissions.
- **Prompt injection & cache contract**: the last chapter of Context Management traces AGENTS.md discovery watching and hot reload, date/environment instruction injection, and the Provider cache breakpoint/contract that keeps prefixes stable.
- **Session search & global memory**: Sessions & Storage documents the SQLite FTS5 session search index, background builder and `opencode.session.*` tools; Config & Extensions covers the `home_memory` personal workspace and its daily maintenance session.
- **Reading progress & resume**: chapters can be marked read (also automatically when scrolled past), module cards show progress, and the hub resumes your last reading position; every chapter has a collapsible section outline.
- Covers the **2.0+ architecture only**; the Release Diffs module additionally contains a historical milestone timeline (predecessor, v0, v1) for context, while architecture facts remain 2.0+.
- Reference source: `opencode v2.6.7` (commit `adc7011828`), kept locally at `sample/opencode/` and ignored by `.gitignore` — not distributed with this repository. Release diffs use git tags as analysis nodes, starting at `v2.6.0` (`v2.6.1`, `v2.6.3`, `v2.6.4`, `v2.6.5`, `v2.6.6`, `v2.6.7`; earlier tags ignored); the milestone timeline separately covers the predecessor, v0 and v1 eras as historical background.

## Module map (views inside the same HTML)

| # | Module | Route | Content |
| --- | --- | --- | --- |
| 01 | Context Management | `#/m/context` + demo `#/demo` | 14 chapters: overview, request anatomy, message projection, execution lifecycle, instructions, system prompt analysis and loading mechanism, tool output and media, measurement and budget, summary compaction, background/native compaction, caching and provider adaptation, config and observability, quick reference, prompt injection & cache preservation (AGENTS.md hot reload, date/environment injection, Provider cache breakpoints and contract); 6 interactive widgets |
| 02 | Sessions & Storage | `#/m/session` | 4 chapters: durable events and in-transaction projection, session tables, Inbox; the full Job lifecycle (registry, durable rows, block / background / wait, synthetic notices, doorbell, restart recovery, cancellation); Undo/Redo revert, content-addressed Blobs, KV and data retention; session full-text search (FTS5 layouts, extraction, triggers, background build, query ranking, cursor reads and the `opencode.session.*` tools) |
| 03 | Agents & Skills | `#/m/agent` | 3 chapters: Agent fields and built-in roles, config/Markdown loading and permission merging, slash-command templates, SKILL.md skills, subagent dispatch and reporting; the SubagentJob cycle, `state="running"` reports, post-compaction `<subagents>` list, follow-ups and cancellation |
| 04 | Tools & Permissions | `#/m/tools` | 3 chapters: tool registration/execution pipeline/model-policy snapshots, built-in tools, Code Mode (including stateless `llm()`); shell parsing, permission rule layering, approvals and saved grants, external directories/secret protection, managed policies; the shell tool execution flow (non-interactive environment, timeout-to-background, persistent shells, output capture and truncation) |
| 05 | Models & Providers | `#/m/model` | Provider packages and built-in plugins, the models.dev catalog, model Refs/variants, credentials/OAuth/identity, @opencode/ai protocol adaptation, error classification and retry |
| 06 | Config & Extensions | `#/m/extend` | 3 chapters: config discovery and layering, JSONC variable substitution, normalization and migration, hot reload, Flags, plugin sources and hook domains, built-in plugins (including the `home_memory` personal workspace and daily maintenance session), MCP lifecycle and connection pool, Formatter; extension development guide with a minimal runnable plugin, Effect equivalent, transform/hook callback reference, custom tool and Provider package examples, HTTP/`@opencode/client`/`@opencode/sdk` calls and debugging |
| 07 | Configuration Handbook | `#/m/config` | 2 chapters: landscape of every configurable item (models/providers, agent identity and prompts, permissions and policies, compaction/media, tool environment, MCP/plugins, runtime switches) with defaults and an off-by-default list; copy-paste JSONC / Markdown recipes for permission boundaries, custom agents, OpenAI-compatible gateways and model overrides, compaction tuning, MCP/plugins, company identities and Flags |
| 08 | Server & Clients | `#/m/server` | 6 chapters: dependency layering, Effect HttpApi and OpenAPI/client generation, auth/pairing/service discovery, `/api/event` SSE; CLI and background service, remote machines, worktrees, automation; PTY and persistent terminals (daemon/tickets/handoff); the ACP protocol server; TUI architecture (Solid + OpenTUI); Desktop architecture (Rust/Rune) |
| 09 | Release Diffs | `#/m/versions` | 8 chapters: tag-node overview and per-module impact index, then `v2.6.0 → v2.6.1`, `v2.6.1 → v2.6.3`, `v2.6.3 → v2.6.4`, `v2.6.4 → v2.6.5`, `v2.6.5 → v2.6.6`, `v2.6.6 → v2.6.7` — only differences and new features relevant to the architecture modules; plus a visual feature-milestone timeline from the predecessor and v0 through v1 and v2 (chapter 5) |
| 10 | Reference Handbook | `#/m/reference` | 6 chapters: Chinese–English glossary, environment variables/directories/config discovery, CLI command and flag reference, HTTP API routes + `@opencode/client`/`@opencode/sdk` examples, `AIError`/HTTP error classification, retry and exit behaviour, and a symptom-driven troubleshooting handbook |
| 11 | Security & Privacy | `#/m/security` | 2 chapters: trust boundaries and access control (loopback service auth, pairing/remote tunnel, remote machines, CORS, tool permissions, secret/credential redaction, plugin/MCP trust); data at rest, retention/cleanup, outbound data (Providers/MCP/telemetry), export redaction and backup guidance |

The internal maintenance guide (`content/meta/01-maintenance.md`, English mirror at `content/en/meta/01-maintenance.md`) is kept in the repository for maintainers and is **not rendered into the single-page docs** (no nav tab, hub card, route or search entry).

Modules declare directed relations through `relations` in `doc.config.json` (shown as the relations table on the hub and "Related modules" in module views); body text cross-references other modules with `open:<chapter slug>|<section fragment>` instead of piling everything onto one screen.

**Card-first chapters**: every chapter renders concise, segmented summary cards (`.card-grid` / `.info-card`) by default; source-level explanations, tables, pseudocode, file paths and the source index sit in collapsed `:::detail` blocks behind a "详细 / Details" button. A chapter-level "Expand all details" control opens or closes all details in that chapter. The hub landing uses the same summary-card layout for its reading paths and module relationships.

## Reading modes (single-page routing)

1. **Hub `#/hub`**: module card grid, module relations table, context demo and runtime lab entries; the search box filters modules by title/summary/tags/questions/section headings.
2. **Module view `#/m/<module>`**: every chapter and section is **expanded directly** and shows **card summaries by default**; source-level details expand on demand via each section's "详细 / Details" button (or "Expand all details" in the chapter header). The sticky chapter TOC on the left highlights as you scroll and supports difficulty filtering and search; "This chapter answers" lists the questions the chapter solves, and a collapsible **Chapter outline** jumps straight to each H2 section. Deep links to content inside a collapsed detail open it automatically. Each chapter has a **Mark read** toggle; chapters are also marked read automatically once you scroll past them.
3. **Interactive context demo `#/demo`**: five-step pipeline, window budget calculator, compaction simulator, prefix and undo, subagents, find answers by question; it only lists question entries from the context module.
4. **Runtime lab `#/lab`**: four visual benches in an independent view — a linked parent → subagent → background shell scenario, a Job lifecycle microscope (notification, `wait` race, restart recovery), a shell lab (parse → permission → execute → output/backgrounding) and a subagent bench (outstanding shell, `subagent_join`, compaction list, follow-ups). All benches are teaching simulations and link to the new chapters through “Continue reading”.
5. **Side-by-side reading on the same page `#/split`**: click "Side-by-side" (并排阅读) in the demo view (or the same button in the context module view) — the left pane is the demo and the right pane is the Context Management chapters, each scrolling independently; narrow screens switch to stacked panes automatically; click "Exit side-by-side" to return to the demo view. No new windows or tabs at any point.
6. **Scroll position memory**: each view (`hub` / `demo` / `lab` / each module) and each side-by-side pane stores its scroll position in `sessionStorage` and restores it after switching, refreshing, or navigating forward/back; deep links with anchors take priority.
7. **Routes and deep links**: `#/m/context/h-…`, `#/m/context/ch-…`, `#/demo/widget-…`, `#/lab/widget-…`, `#/hub/modules` can be bookmarked/refreshed; legacy plain anchors `#ch-…`, `#h-…`, `#widget-…` are mapped to the owning view automatically and normalized to a canonical `#/…` route.
8. **Continue reading**: "Continue reading" chips inside demo and runtime-lab widgets follow the many-to-many mapping in `continue-links.json` straight to chapter sections; each referenced section ends with "Demonstrated in" or "In the runtime lab" links back to `#/demo/widget-…` or `#/lab/widget-…`.
9. **Print**: module views print as full pages with every card and collapsed detail expanded automatically; demo and lab views expand collapsed widget details before printing.
10. **Chinese / English switching**: the `EN` / `中文` button in the top bar switches between Chinese and English and stores the choice in `localStorage["opencode-context-doc-lang"]` (kept across reloads). On switch, `site/app.js` replaces each `.spa-view`'s innerHTML in place using the `<template data-lang="en" data-view-key="…">` blocks at the end of `docs/index.html` and re-initializes the interactive widgets (the 6 demo widgets, 4 runtime-lab widgets plus the cheatsheet) — without reloading the page or changing the hash; the current anchor and scroll position (each pane's `scrollTop` in side-by-side mode) are preserved. Navigation, title, search placeholders, split bar, theme/print button copy and widget copy follow `I18N[lang]`. English views share the same anchor ids as Chinese (English reuses the Chinese heading ids by heading order), so deep links work in both languages.
11. **Cheatsheet `#/cheatsheet`**: a standalone view kept out of the module chapters: a three-step quick start plus 15 topic cards in 4 groups (get running, everyday commands, safety boundaries, customize & troubleshoot). Every card ends with "Continue reading" chips that jump straight to detailed chapter sections, and targeted sections gain an "In the cheatsheet" backlink; the search box filters topic cards.
12. **Release diffs `#/m/versions`**: git tags are the analysis nodes; each tag transition (`v2.6.0 → v2.6.1 → v2.6.3 → v2.6.4 → v2.6.5 → v2.6.6 → v2.6.7`) marks only architecture-relevant differences and new features, with a per-module index linking to the chapters updated to v2.6.7. The module also includes a visual milestone timeline covering the predecessor (original Go agent / TermAI), the split with Crush, the TypeScript rewrite, v0, v1 and v2.
13. **Global search `Ctrl/⌘+K` or the "Search all" top-bar button**: a full-text overlay that indexes the headings and body text of every chapter (Chinese and English indexed separately), ranks matches by relevance (title matches first), shows snippets with highlighted keywords, supports space-separated multi-term queries, and jumps straight to the matching chapter/section anchor in the current page (`↑`/`↓` to select, `Enter` to open, `Esc` to close). The input next to it (`/`) still filters the current view only (module cards, chapter cards, cheatsheet cards and the local TOC).
14. **Reading paths, linear navigation and question index**: the hub landing offers role-based reading paths (first-time, architecture read-through, config/permission admin, extension developer, upgrades/maintenance, security review) that link straight into chapters; every chapter ends with Previous / Next chapter links (global reading order, shortcuts `[` / `]`); and the hub has a collapsible site-wide question index grouped by module, with all chapter questions also searchable through global search. Hover a section heading and click the copy button (`.anchor-copy`) to copy its deep link; press `?` for the shortcut panel (`/`, `Ctrl/⌘+K`, `[`, `]`, `t`, `Esc`).
15. **Reading progress & resume**: read state and the last visited chapter/section are stored in `localStorage["opencode-context-doc-progress"]` (shared across languages). Module cards and the module header show read counts and remaining minutes, TOC entries and chapter cards show check marks, and the hub hero shows a "Continue reading" button back to the last chapter/section. Progress has no server side and stays in this browser.

## Build

Requires Node 18+, **no third-party dependencies**:

```bash
node build.mjs           # regenerate the single-page docs/index.html (all views + #doc-data embedded)
node build.mjs --check   # verify docs/index.html is in sync with content/
```

`npm run build` and `npm run check` are aliases of the same commands. After changing `content/` (Chinese source), `content/en/` (English mirror), `doc.config.json`, `site/style.css`, `site/app.js`, or `continue-links.json`, rebuild and commit `docs/index.html`.

Bilingual build validation: `content/en/` must mirror the Chinese root files and every chapter file name; every English file's heading-level sequence (the count and order of `##`/`###`/`####`) and `:::card` / `:::detail` directive sequence must exactly match the Chinese source or the build fails; `doc.config.json`'s `en` must provide all module copy and relations; the English build of `continue-links.json` requires `labelEn` on every source and `labelEn` + `sectionEn` on every target.

## Repository layout

```text
.
├── .gitignore            # ignores sample/, .DS_Store, node_modules
├── README.md / README.zh-CN.md  # English (default) / Chinese README
├── LICENSE               # MIT license for the documentation, generator and site code
├── CHANGELOG.md          # change log for the documentation itself
├── doc.config.json       # site metadata + module manifest (id / title / tagline / relations / demo / kind) + en overrides
├── continue-links.json   # many-to-many demo/lab/cheatsheet ↔ chapter section "Continue reading" mapping (resolved & validated at build time)
├── package.json
├── build.mjs             # zero-dependency generator: front matter, all single-page views, card/detail directives, validation
├── site/
│   ├── style.css         # themes, single-page views, side-by-side split, interactive widgets, print
│   └── app.js            # single-page hash routing, scroll memory, search filter, deep links, zh/en switch + 11 interactive widgets
├── content/
│   ├── 00-start.md       # hub view (layout: landing)
│   ├── 00-demo.md        # interactive context demo view (layout: demo, with :::widget)
│   ├── 00-lab.md         # runtime lab view: background jobs, subagents, shell (layout: lab, with :::widget)
│   ├── 00-cheatsheet.md  # standalone cheatsheet view (layout: cheatsheet, with :::widget cheatsheet)
│   ├── context/          # 01-overview.md … 14-prompt-injection-cache.md
│   ├── session/          # 4 chapters: event store, jobs/revert/blob/KV, background-job lifecycle, session full-text search (FTS5)
│   ├── agent/ model/ extend/ config/   # agent 3 chapters (subagents); model/extend/config 2/3/2 chapters
│   ├── tools/            # 3 chapters: tool registration, Shell/permission engine, Shell execution
│   ├── server/           # 6 chapters: HTTP API/SSE, clients & automation, PTY & persistent terminals, ACP, TUI architecture, Desktop architecture
│   ├── versions/         # release diffs by git tag: 01-overview … 04-v2-6-4, 06-v2-6-5 … 08-v2-6-7 + 05-milestones timeline
│   ├── reference/        # glossary + env/paths + CLI + HTTP API/SDK + errors + troubleshooting (6 chapters)
│   ├── security/         # trust boundaries + data/privacy (2 chapters)
│   ├── meta/01-maintenance.md  # repo-only maintenance guide (not rendered into the docs)
│   └── en/               # English mirror: 00-start.md, 00-demo.md, 00-lab.md, 00-cheatsheet.md and same-named chapters for all 11 published modules + meta guide (content/en/<module>/NN-*.md)
└── docs/
    └── index.html        # the only build artifact (single-page app, committed)
```

## Scope, limitations and attribution

- **Scope**: OpenCode **2.0+ architecture only** (1.x and earlier are out of scope for architecture analysis); facts are checked against `opencode v2.6.7` (commit `adc7011828`). Release diffs use git tags as analysis nodes starting at `v2.6.0`, and list only architecture-relevant changes (desktop, performance, CI and site/dashboard details are intentionally omitted unless they explain an architecture boundary). The milestone timeline in `content/versions/05-milestones.md` is a historical appendix covering the predecessor, v0 and v1 eras as background.
- **Positioning**: this is a **principles-first architecture guide** with a small amount of usage guidance (cheatsheet, config recipes, reference handbook). It is intentionally **not an installation or operations manual**: installation methods and platform requirements are out of scope, and task-based how-to is limited to the cheatsheet.
- **Verification**: `node build.mjs` validates bilingual heading parity, chapter `source:` metadata against `doc.config.json`, a Source Index / 源码索引 section in every technical-module chapter, JSON/JSONC block syntax, `open:` links, continue-links and heading structure. Config snippets and code examples are syntax-validated and checked against the reference source; they are not executed against a live OpenCode server in CI.
- **Attribution and license**: this is **unofficial documentation**; OpenCode is a separate project by its own authors and is MIT-licensed (see its upstream `LICENSE`). Project names and trademarks belong to their respective owners. The local reference source under `sample/opencode/` is git-ignored and not distributed with this repository. Documentation content, generator and site code are released under the MIT License in [`LICENSE`](LICENSE).

## Long-term maintenance

- **After a reference source update**: follow the sync workflow in [`content/meta/01-maintenance.md`](content/meta/01-maintenance.md) (Chinese; the English guide is at [`content/en/meta/01-maintenance.md`](content/en/meta/01-maintenance.md)) — fetch tags, compare `doc.config.json`'s recorded tag with each newer tag (`git diff <oldTag> <newTag>`), record architecture-relevant differences and new features per tag in `content/versions/`, update the affected chapters per the per-module checklist, bump `source.version`, `source.commit`, `source.tag`, `docVersion`, and `updated` in `doc.config.json`, record the change in `CHANGELOG.md`, then run `node build.mjs` and commit.
- **Adding a chapter**: name it by sequence under `content/<module>/` (e.g. `03-xxx.md`) with full front matter (`level`, `minutes`, `summary`, `tags`, `questions`, plus `source: OpenCode v2.6.7 (adc7011828)` for technical modules, matching `doc.config.json`); write each `##` section as concise `:::card` summary cards plus collapsed `:::detail` blocks for source-level material, end with a Source Index / 源码索引 H2 section, and write a **same-named** English translation under `content/en/<module>/` (identical heading structure and `:::card` / `:::detail` directive sequence; `level` uses `beginner` / `advanced` / `deep`); the builder validates consecutive numbering, bilingual heading and directive parity, source metadata and JSONC block syntax.
- **Adding a module**: write `01-*.md…` under `content/<id>/` (and its English mirror under `content/en/<id>/`), add the module metadata to `modules` in `doc.config.json` (`relations` may cross-reference each other), and fill in the English copy and relation notes under `en.modules`.
- **Adding an interactive widget**: put `:::widget <name>` at the same position in `content/00-demo.md` / `content/00-lab.md` and their English mirrors, implement it in the `WIDGETS` whitelist in `build.mjs` (`LAB_WIDGETS` selects the lab view for continue-backlinks) and in `site/app.js` (Chinese and English copy go into `I18N.zh` / `I18N.en`), and register its "Continue reading" sources in `continue-links.json` (add `labelEn` / `sectionEn` for English targets).
- **Bilingual parity**: English and Chinese sources must match in file names, heading structure, `:::card` / `:::detail` directive layout, and `:::widget` positions; module copy lives in the `en` block of `doc.config.json`; every `continue-links.json` source carries `labelEn` and every target carries `sectionEn` and `labelEn`.
- **Markdown subset**: headings, paragraphs, lists, tables, blockquotes, fenced code blocks, horizontal rules, inline formatting, `open:<slug>|<section fragment>` deep links, plus `:::card [title]` / `:::detail [title]` for card-first chapters (non-nested, closed by a standalone `:::`); raw HTML is not supported.
- **Reproducible build**: the generated artifact never embeds the current time, and `--check` prevents forgetting to rebuild the page in CI.
