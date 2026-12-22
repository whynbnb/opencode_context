---
level: beginner
minutes: 5
summary: Multi-module repository structure, build validation, and the workflow for adding modules and syncing with source code.
tags: [maintenance, build, contribution, module]
questions:
  - How do I update this documentation?
  - How do I add a module, a chapter, or an interactive widget?
  - Which symbols and constants need to be verified after a source code upgrade?
  - How are cross-module links, single-page routing, and scroll memory implemented?
---
# Documentation Maintenance Guide (Long-Term Iteration)

> This repository is a long-term maintained **multi-module interactive architecture documentation** site for OpenCode 2.x. `sample/opencode` serves only as local reference source code (already ignored in `.gitignore`); the documentation content, generator, interactive scripts, and build artifacts are all under version control.

## 1. Repository Structure

```text
.
├── .gitignore                # ignores sample/ (local reference source), node_modules, .DS_Store
├── README.md / README.zh-CN.md  # English (default) / Chinese README
├── CHANGELOG.md              # change log for the documentation itself
├── doc.config.json           # site metadata + module manifest (title / tagline / relations / kind / demo ...) + en overrides
├── continue-links.json       # many-to-many "Continue reading" mapping from demos ↔ context sections (resolved and validated at build time)
├── package.json              # scripts: build / check
├── build.mjs                 # zero-dependency generator (Markdown → single-page docs/index.html)
├── site/
│   ├── style.css             # light/dark themes, single-page views, side-by-side split, 14 interactive widgets, print
│   └── app.js                # single-page routing (hash → view) / scroll memory / search filter / deep links / zh-en switch + 14 interactive widgets
├── content/                  # Chinese source (default language)
│   ├── 00-start.md           # module hub (layout: landing)
│   ├── 00-demo.md            # interactive context-mechanism demo view (layout: demo, contains :::widget directives)
│   ├── 00-lab.md             # runtime lab: background jobs, subagents, shell (layout: lab, contains :::widget directives)
│   ├── 00-cheatsheet.md      # standalone cheatsheet view (layout: cheatsheet, with :::widget cheatsheet)
│   ├── context/              # module: context mechanism (01-overview ... 14-prompt-injection-cache)
│   ├── session/              # module: session and storage (event projection, Job lifecycle/notices/recovery, revert/Blob/KV/retention, session full-text search/FTS5)
│   ├── agent/                # module: agents and skills (Agent, Commands/Skills, subagent dispatch/cycle/reports)
│   ├── tools/                # module: tools and permissions (tool registry, shell and permission engine, shell execution/backgrounding/output)
│   ├── model/                # module: models and providers
│   ├── api/                  # module: API protocols & compatibility (wire differences and implementation routes for Chat Completions, Responses, Messages, Gemini, Converse, etc.)
│   ├── extend/               # module: config and extensions
│   ├── config/               # module: configuration handbook (option landscape + recipes)
│   ├── server/               # module: server and client (HTTP API/SSE, clients & automation, PTY & persistent terminals, ACP, TUI, Desktop)
│   ├── versions/             # module: release diffs (git tags as nodes; per-version changes and new features since v2.6.0; 01-overview, 02/03/04, 06/07/08 version chapters and the 05-milestones timeline)
│   ├── reference/            # module: reference handbook (glossary, env & paths, CLI, HTTP API/SDK, errors, troubleshooting)
│   ├── security/             # module: security & privacy (trust boundaries and access control, data at rest and privacy)
│   ├── meta/                 # module: documentation maintenance (kind: meta, repo-only and validated, never rendered into the published docs)
│   └── en/                   # English mirror: 00-start.md, 00-demo.md, 00-lab.md, 00-cheatsheet.md and same-named NN-*.md per module (heading structure must match Chinese)
└── docs/
    └── index.html            # single-page app: Chinese views + English <template> blocks + #doc-data all live in this one HTML file
```

## 2. Single-Page Model and Routing

The whole site is a single HTML document; all views are statically rendered inside `<section class="spa-view">` in `docs/index.html` and switched by `site/app.js` via hash routing, **without opening a new tab or document**:

| hash route | view | Description |
| --- | --- | --- |
| `#/hub` (or empty hash) | `hub` | Card-based landing + module card grid + relations table + demo entry; the search box filters module cards |
| `#/demo` | `demo` | Interactive context demo: 4 key points, 6 interactive widgets, entry by question, context chapter card directory |
| `#/lab` | `lab` | Runtime lab: 4 teaching-simulation widgets (linked scenario, Job lifecycle, shell lab, subagent bench), each with "Continue reading" chips to deep-dive sections |
| `#/cheatsheet` | `cheatsheet` | Standalone cheatsheet (kept out of module chapters): three-step quick start + 4 groups / 15 topic cards (`:::widget cheatsheet`), each ending with “Continue reading” chips that jump to detailed chapter sections; the search box filters topic cards |
| `#/m/<module>` | `module` | Sticky left table of contents + chapters expanded directly (card summaries by default, `:::detail` blocks behind the "Details" button); with difficulty filter and search |
| `#/split` | `split` | Side-by-side reading in the same page: `demo` on the left, `module-context` on the right, each scrolling independently |

- Route suffixes may include an in-view anchor: `#/m/context/ch-05-instructions`, `#/m/context/h-d7218c57`, `#/demo/widget-pipeline`, `#/lab/widget-runtimeflow`, `#/cheatsheet/cheat-agents`, `#/hub/modules`; trailing extra `/` characters are ignored and normalized.
- **Legacy plain-anchor compatibility**: hashes without `/` such as `#ch-…`, `#h-…`, `#widget-…`, `#chapters`, `#modules` are mapped to the corresponding view and anchor based on "which `.spa-view` the element belongs to", and rewritten to the canonical route via `replaceState`; when an unknown module (e.g. `#/m/nope`) falls back to the hub, the URL is also normalized to `#/hub`.
- **Navigation**: global click interception of `a[href^="#"]` → `history.pushState` + `applyRoute()`; `popstate` / `hashchange` handle browser forward/back and manual hash edits. Anchor changes within the same view scroll smoothly (switching to instant positioning when the distance exceeds 2.5 viewport heights), while view switches and deep links always jump instantly; the top navigation highlight updates with the route (on the hub, `#/hub/modules` highlights "Modules").
- **View state**: `body[data-page]` takes `hub` / `demo` / `lab` / `module` / `split`, and the module view also sets `body[data-module]`; only the current view's `.spa-view` lacks `hidden`.
- **Scroll position memory**: `sessionStorage["opencode-context-doc-scroll:<key>"]`, where the key is `hub`, `demo`, `lab`, or `module-<id>` (in side-by-side mode the two scroll containers are `demo` and `module-context`); saved before leaving a view, restored when returning to a view without an anchor; after a refresh, both side-by-side columns each restore their own `scrollTop`. In addition, before `pushState`, the current scroll position is written to `history.state.scroll` of the current history entry, so after jumping to an anchor within the same view, pressing browser Back returns to the reading position before the jump.
- **Reading progress and resume**: `localStorage["opencode-context-doc-progress"]` stores `{ read: { [chapterSlug]: timestamp }, last: { module, slug, href, ts } }`; a chapter is marked read when scrolled past its end or by clicking `.read-toggle`, and module cards/headers, TOC links, chapter cards and the hub badge are synced by `refreshProgressUI()`; the hub `#resume-link` points to the most recently visited chapter/section. Language switching rebuilds view DOM and `applyChrome()` reapplies progress state afterwards.
- **Chapter outline**: each chapter gets a `<details class="chapter-outline">` generated at build time from its H2 sections, reusing the `#/m/<module>/<sectionId>` deep links; it is collapsed by default and does not take part in `:::card`/`:::detail` validation.
- **Chinese / English switching**: `#lang-toggle` in the top bar switches between 中文 and English and stores the choice in `localStorage["opencode-context-doc-lang"]`. The default language (Chinese) views are rendered directly into the DOM; the end of `docs/index.html` embeds the English views as `<template data-lang="en" data-view-key="…">`. On switch, `swapViewsForLanguage()` replaces each `.spa-view`'s `innerHTML` in place and re-initializes the widgets (no page reload, no hash change); the current anchor and scroll position (each pane's `scrollTop` in side-by-side mode) are preserved. `<html lang>`, title, navigation, search placeholders, split bar and control aria labels follow `I18N[lang]`; if English is stored, an inline head script hides the body first (`.lang-pending`) and the class is removed once the swap completes.
- **Side-by-side reading**: both the `#side-by-side-btn` on the demo page and the "Side-by-side reading" link on the context module page navigate to `#/split`; when `body[data-page="split"]`, `.spa-main` becomes a two-column grid and the two `.spa-view` elements become independent scroll containers; in side-by-side mode, clicking "Continue reading" on the left side jumps only within the right column, and clicking "Mentioned in demo" in the right column jumps only within the left column, without changing the route; `#exit-split-btn` returns to `#/demo`. On narrow screens (≤820px) it automatically switches to two stacked rows.
- Top fixed bar (brand, navigation highlight, global search button `Ctrl/⌘+K`, current-view filter box `/`, theme toggle, shortcut help `?`, print), reading progress bar, back-to-top, code block copy, a “copy section link” button on the right of each section heading (`.anchor-copy`; `site/app.js` builds the absolute URL from the adjacent `a.anchor` canonical route), and automatic expansion of `<details>` before printing (collapsible details may still exist inside demo widgets); in side-by-side mode and on `#/lab` the current-view filter box is disabled and blurred (the lab has no filterable cards); in side-by-side mode the progress bar / back-to-top / difficulty filter are hidden.
- **Shortcuts and help panel**: `?` opens the `#shortcut-help` panel (`Esc` or clicking the backdrop closes it); `t` toggles the theme; global shortcut handling skips focused inputs and open overlays.
- **Question index, reading paths and chapter paging**: the hub `#questions` section is generated at build time from every chapter's `questions`, grouped by module inside a `<details>` with links straight to the chapter cards; `00-start.md` holds the hand-written role-based “Reading Paths” table; the build appends `.chapter-nav` after `.doc-sections` in every chapter (previous/next in the global chapter order, with `data-chapter-nav`); `site/app.js` listens for `[` / `]` in the module view to jump to the previous/next chapter (ignored while typing or when the search overlay is open).
- **Global search**: `#global-search-open` or Ctrl/⌘+K opens the `#global-search` overlay; `site/app.js` builds the index directly from the rendered `.spa-view[data-view="module"]` DOM of the current language (one overview entry per chapter plus one entry per `.doc-section`, recording module, chapter, section title, anchor and `.section-body` text), so nothing extra is written into `docs/index.html`; switching language clears `gsIndexCache` and rebuilds from the new DOM. Queries split on whitespace into AND terms, rank by title-match weight, take the top 40 and render snippets with `<mark>`; `↑/↓` selects, `Enter` calls `navigateHref()` to jump to `#/m/<module>/<anchor>` inside this page, and `Esc` closes. The adjacent `#chapter-search` (`/` focus) still filters only the active view's cards and local TOC.

## 3. Build and Preview

```bash
# Regenerate the single-page docs/index.html (zero dependencies, requires Node 18+)
node build.mjs          # or npm run build

# Validate whether docs/index.html is in sync with the content (usable in CI)
node build.mjs --check
```

The generator validates the following and reports `file:line` on failure:

- The root directory only allows `00-start.md` (`layout: landing`, exactly one), `00-demo.md` (`layout: demo`, exactly one), `00-lab.md` (`layout: lab`, exactly one) and `00-cheatsheet.md` (`layout: cheatsheet`, exactly one); all other content must live in the directory corresponding to a `modules[].id` in `doc.config.json`;
- Each module directory has at least one chapter, files match `NN-name.md` with numbering consecutive starting from `01`; chapter slugs are globally unique (the `context` module keeps legacy `<NN-name>` slugs for compatibility with existing anchors; other modules use `<module>-<NN-name>`);
- All views (hub, cheatsheet, demo, lab, each module) together with `#doc-data` are written into `docs/index.html`; this is the only build artifact file;
- Module `id`s in `doc.config.json` are unique and valid, modules referenced by `relations` exist, and at most one module declares `"demo": true`;
- Each file starts with `# Level-1 heading`; front matter syntax is valid; fenced code blocks are paired; table column counts match;
- `:::widget <name>` may appear in files with `layout: demo` / `lab` / `cheatsheet` or in any module chapter (in the lead, chapter head or section body; never nested inside `:::card` / `:::detail`), and `name` must be in the `WIDGETS` whitelist in `build.mjs`; `LAB_WIDGETS` (`runtimeflow` / `jobflow` / `shelllab` / `subagentlab`) decides which continue-backlinks point to `#/lab/widget-…`; the API chapter widgets `apiprotocol` / `apiroute` / `apicompat` are embedded inside a module and do not take part in `continue-links.json`;
- `:::timeline` may only appear in module chapters; each entry is one line `- date | era | title | description`, closed by a standalone `:::` line, and renders a `.milestone-timeline` timeline;
- `:::card [title]` and `:::detail [title]` are only allowed in module chapters and the hub landing, and cannot be nested; `:::card` accepts only paragraphs and lists (no headings, fenced code, tables, blockquotes or horizontal rules), while `:::detail` accepts paragraphs/lists/tables/code/blockquotes and headings below `###` (no `##` or `:::timeline`); every block must be non-empty and closed by a standalone `:::`; the `card` / `detail` directive sequence must match exactly between the Chinese and English versions of a chapter;
- Other `:::` directives produce an error; chapter and section titles targeted by `open:` links must exist;
- Source ids in `continue-links.json` have the form `<widget>.<name>`, the target chapter (in the context module) and section fragment must exist, and the same source must not point to the same anchor more than once;
- Every technical-module chapter must declare `source:` in front matter containing `source.version` and the first 10 characters of `source.commit` from `doc.config.json` (rendered as a source badge in the chapter header); every chapter must include an H2 section whose title matches `源码索引` / `Source Index` (the `meta` module is exempt);
- Every fenced code block marked `json` / `jsonc` is syntax-checked with JSONC rules (strip `//` and `/* */` comments and trailing commas, then `JSON.parse`); invalid blocks fail the build with `file:line`;
- **Bilingual validation**: `content/en/` must mirror the Chinese root files and every chapter file name; `level` in English front matter uses `beginner` / `advanced` / `deep`; every English file's heading-level sequence must exactly match the Chinese one (English reuses the Chinese heading anchor ids by position, so deep links survive a language switch); `doc.config.json`'s `en` must provide title / tagline / description / tags and every relations note for each module; the English build of `continue-links.json` requires `labelEn` on every source and `labelEn` + `sectionEn` on every target, and `sectionEn` must match an English heading.

## 4. Content Model

### 4.1 Module Configuration (`doc.config.json`)

```jsonc
{
  "modules": [
    {
      "id": "session",
      "title": "Sessions and Storage",
      "eyebrow": "Module 02 · Session",
      "tagline": "One sentence describing the module's value",
      "description": "Full introduction for the module view hero.",
      "tags": ["Event sourcing", "SQLite", "Revert"],
      "relations": [
        { "module": "context", "note": "History boundaries and checkpoints land in the session_message table" }
      ]
    }
    // … add "kind": "meta" to the meta module (validated but not rendered into the published docs)
    // add "demo": true to the context module (only as a boolean flag meaning "has a demo view")
  ]
}
```

- Module cards, `docData.modules`, the module view hero, related modules, and the hub relations table are all generated from this configuration;
- `relations` are **directed**: write both sides if you want bidirectional display; `note` explains where the two modules intersect;
- **English overrides**: the top-level `en` object provides `title` / `description` and, per `modules.<id>`, `title` / `eyebrow` / `tagline` / `description` / `tags` / `relations.<module>` copy; the Chinese fields remain the base, and a missing English field fails the build.

### 4.2 Front Matter (Chapters)

```yaml
---
level: beginner | advanced | deep     # badge and difficulty filter
minutes: 6                  # estimated reading minutes
summary: One-sentence summary…         # card / chapter header / search results; must stand alone in explaining the chapter's value
tags: [keyword, keyword]
questions:                   # questions answered by this chapter; the demo page's "find answers by question" uses the context module's questions
  - Question one?
source: OpenCode v2.6.7 (adc7011828)   # required for technical modules; update with doc.config.json's source
---
```

`questions` goes into `#doc-data` and is used for the demo page's scenario entry points and the chapter page's "Answered in this chapter" labels. English front matter under `content/en/` has the same fields; `level` is written as `beginner` / `advanced` / `deep` (the builder normalizes them and the UI label follows the language: 入门/进阶/深入 or Beginner/Advanced/Deep dive).

### 4.3 Chapter Rendering (Card-first with Collapsed Details)

- Chapter bodies are primarily card-based segmented information: `:::card Title` … `:::` renders as `.info-card` (adjacent cards are grouped into `.card-grid`) and is visible by default; `:::detail Title` … `:::` renders as `<details class="section-detail">`, collapsed by default with a localised "详细 / Details" button as its `<summary>`; each chapter header has an "Expand all details" control that opens/closes every `:::detail` in the chapter;
- The first `# ` is the chapter title; each `## ` is rendered as `<section class="doc-section" id="h-…">`, and `###` / `####` stay nested inside their section;
- In the module view, each chapter is `<article class="chapter-doc" id="ch-<slug>">`, and the chapter number is its position within the module (`01`, `02`…);
- Heading anchor ids are decided by the Chinese source: `h-` + first 8 characters of `sha1(chapter slug + "\0" + heading text)`; chapter ids are `ch-<slug>`. English translations reuse the same id sequence by heading position (instead of re-hashing English text), so anchors, chapter ids and deep links are identical in both languages; anchors do not change with chapter order, but changing a slug (file name) changes them;
- The left table of contents, filter bar, introduction, "Answered in this chapter", and "Mentioned in demo" are all generated automatically by the generator.

### 4.4 Hub and Demo Page Markdown

- `content/00-start.md`: `layout: landing`, `tagline` goes into the hub hero; the body renders before the module cards; the generator then automatically appends the module grid, relations table, and demo entry;
- `content/00-demo.md`: `layout: demo`, `title` / `tagline` go into the demo view hero; embed interactive widgets with a standalone line `:::widget <name>` (whitelist: `pipeline`, `budget`, `compaction`, `prefix`, `subagent`, `scenarios`); the generator then automatically appends the context chapter card directory;
- `content/00-lab.md`: `layout: lab`, `title` / `tagline` go into the lab hero; embed `runtimeflow`, `jobflow`, `shelllab`, `subagentlab` with standalone `:::widget <name>` lines (teaching simulations, no real commands); widgets call `continueHtml("<widget>.<name>")` for “Continue reading” and no chapter directory is appended automatically;
- `content/00-cheatsheet.md`: `layout: cheatsheet`, `title` / `tagline` go into the cheatsheet hero; the body holds the hand-written three-step quick start and usage notes, and `:::widget cheatsheet` renders the 4 groups / 15 topic cards from `I18N[lang].cheatsheet` (each card uses `continueHtml("cheatsheet.<topic>")` for “Continue reading”); the cheatsheet is a standalone view and is not listed in the module map or in `doc.config.json` `modules`;
- Module chapters (such as `content/api/01-api-compatibility.md`) may embed visual demos with `:::widget <name>` in their lead or any section; widgets render inside `.chapter-lead` / `.section-body`, are rebuilt with the DOM on language switch and re-initialized by `initWidgets()` even while a view is hidden, and are hidden by CSS when printing;
- The English counterparts are `content/en/00-start.md`, `content/en/00-demo.md`, `content/en/00-lab.md` and `content/en/00-cheatsheet.md`; heading levels and `:::widget` positions must match the Chinese files.

### 4.5 Links, Deep Links, and `open:` Syntax

- **In-view anchors**: `revealId()` handles `#ch-…` / `#h-…` / `#widget-…` — if the target is hidden by a filter, clear the filter first, open ancestor `<details>` layer by layer, then scroll; clicks scroll smoothly (instant for long distances), while view switches and deep links position instantly (`behavior: "instant"`);
- **Route links**: the generator uses `routeHub(anchor)` / `routeDemo(anchor)` / `routeModule(module, anchor)` to emit `#/hub/…`, `#/demo/…`, `#/m/<module>/…`; no internal link has `target`, and SPA click interception switches within the current page. Markdown body text does not need hand-written routes; the `open:` syntax is resolved at build time and located across modules:

```markdown
[Look at trigger conditions](open:09-compaction-summary|Trigger and master control)        # → #/m/context/h-…
[View session table](open:session-01-event-store|Session tables after projection)     # → #/m/session/h-…
[Which tools exist](open:tools-01-tool-registry)                 # → #/m/tools/ch-tools-01-tool-registry
```

  `open:<slug>` resolves to `ch-<slug>`; `open:<slug>|<section title fragment>` finds an anchor in that chapter's `toc` by substring match (build fails if not found); whether within the same module or across modules, it resolves to `#/m/<module>/<anchor>` and the SPA router handles switching/scrolling.

### 4.6 "Continue reading" and Backlinks (`continue-links.json`)

- "Continue reading" entries inside demo widgets and the cheatsheet are centrally registered in `continue-links.json`, with source id `<widget>.<name>` and target being a chapter slug + optional section fragment; the builder resolves them to `#/m/<module>/<anchor>` and writes them into `#doc-data.continueLinks`;
- Many-to-many: one source may point to multiple places, and multiple sources may point to the same place; at the end of each targeted section, `.continue-from` is automatically appended (`data-kind="demo"` reads "Mentioned in demo" and links to `#/demo/widget-<widget>`; `data-kind="lab"` reads "In the runtime lab" and links to `#/lab/widget-<widget>`; `data-kind="cheatsheet"` reads "In the cheatsheet" and links to `#/cheatsheet/cheat-<name>`);
- When adding a new demo detail: add the source/target in `continue-links.json`, and call `continueHtml("<widget>.<name>")` in the widget;
- **English mappings**: each source carries `labelEn`, and each target carries `sectionEn` and `labelEn` alongside the Chinese `section` / `label`; the English build matches `sectionEn` against English headings by substring, so it does not depend on Chinese fragments; missing English fields fail the build;
- Validation: unknown chapters/sections, empty `targets`, duplicate targets, and invalid source ids all cause the build to fail.

### 4.7 Markdown Subset

Supported: `#`–`####` headings, paragraphs, unordered/ordered lists (up to two levels of indentation), tables (`|` inside inline code is safe, and `\|` is also supported), blockquotes (multiple paragraphs, may contain simple lists), fenced code blocks (dependency-free highlighting for `ts/tsx/js/jsx`, `json/jsonc`, `yaml`, `bash/sh`, `sql`, `md/markdown`; token classes are `tok-*`, palette in the `--tok-*` variables in `site/style.css`), horizontal rules, inline code/bold/italic/strikethrough/links, plus `open:`, `:::widget` (demo / lab / cheatsheet layouts and module chapters), `:::timeline` (`- date | era | title | description`, module chapters only), and `:::card` / `:::detail` (summary cards + collapsible details; module chapters and the hub landing only, no nesting). **Raw HTML is not supported** (it is escaped).

## 5. Interactive Widget Conventions

The fourteen widgets live in `site/app.js` (six in the context demo view, four in the runtime lab `#/lab`, three embedded in the API Protocols & Compatibility module chapter, `cheatsheet` in the standalone cheatsheet view; all use `[data-widget]` containers):

| Widget | Container | Initialization | Description |
| --- | --- | --- | --- |
| Five-step pipeline | `[data-widget="pipeline"]` | `initPipeline()` | Input → Assemble → Measure → Compact → Call/Resume; each stage has a one-sentence summary, `continueHtml("pipeline.<key>")`, and a "Details and source" collapsible |
| Budget calculator | `[data-widget="budget"]` | `initBudget()` | Pedagogically simplified re-implementation of `calculateCeiling` / `outputLimit` / `summaryRoom`; main panel + "Formula and overflow shrinking" collapsible |
| Compaction simulator | `[data-widget="compaction"]` | `initCompaction()` | Sending conversation (+15k), dynamic pre-computation line, swapping in a held summary / foreground summarize, manual `/compact`, 85% overflow shrinking |
| Prefix and undo | `[data-widget="prefix"]` | `initPrefix()` | Two tabs: "Prefix mechanism" and "Impact of Undo / Redo" |
| Subagent | `[data-widget="subagent"]` | `initSubagent()` | Parent/child two columns: spawning a child session, subagent independent Step, idle reporting, parent session compaction retaining `<subagents>` |
| Enter by question | `[data-widget="scenarios"]` | `initScenarios()` | Generates links from `questions` of chapters in `#doc-data.chapters` where **module === "context"**, showing the first 6 by default |
| Linked scenario | `[data-widget="runtimeflow"]` | `initRuntimeFlow()` | Runtime lab: a 6-step chain from parent → subagent → child background shell → two reports and two wake-ups; split-pane state machine + step rail + “Continue reading” |
| Job lifecycle | `[data-widget="jobflow"]` | `initJobFlow()` | Runtime lab: background command panels (start → run → settle → notice/wake), the `wait()` branch, server restart recovery and job row lifecycle; teaching simulation, no commands run |
| Shell lab | `[data-widget="shelllab"]` | `initShellLab()` | Runtime lab: 6 preset commands walking parse → per-request permission decisions (once/always/reject) → non-interactive execution → truncation/backgrounding; shows env defaults, output file and retention |
| Subagent bench | `[data-widget="subagentlab"]` | `initSubagentLab()` | Runtime lab: spawn a subagent, child background shell, `subagent_join` toggle, running/completed reports, parent compaction `<subagents>` block and same-session follow-ups |
| Cheatsheet | `[data-widget="cheatsheet"]` | `initCheatsheet()` | Exists only in the cheatsheet view; renders grouped topic cards from `I18N[lang].cheatsheet.groups` (inline backtick code supported), each ending with `continueHtml("cheatsheet.<id>")`; cards carry `data-card` / `data-search` so the search box filters topics |
| Multi-protocol wire shapes | `[data-widget="apiprotocol"]` | `initApiProtocol()` | Top of the API chapter: left column is the common LLMRequest (system/user/assistant+tool/tool) and the right column switches the encoded field shapes across Chat Completions / Responses / Messages / Gemini / Converse, with a stream event track and key differences below |
| Model routing | `[data-widget="apiroute"]` | `initApiRoute()` | Top of the API chapter: four-layer strip (Model.Ref → pick API → Protocol → Api binding) + 8 Provider/model/package preset buttons showing catalog groups, recommended_api, first language API, package entrypoint override and the final URL/auth |
| Compatibility switchboard | `[data-widget="apicompat"]` | `initApiCompat()` | Top of the API chapter: flip `maxTokensField` / `reasoningField` / `streamUsage` / `requireAssistantAfterTool` / `cacheFormat` and see the OpenAI-compatible request preview with highlighted fields update live |

Steps for adding a widget:

1. Add the widget name to `WIDGETS` in `build.mjs`;
2. Write `:::widget <name>` at the appropriate place in `content/00-demo.md` / `content/00-lab.md` or a module chapter (and the English mirror); a new layout first needs `layout`/`WIDGETS`/path conventions in `build.mjs`;
3. Add `init<Name>()` in `site/app.js` (read copy from `I18N[lang].<name>` — fill in both Chinese and English) and include it in `initWidgets()`, which re-initializes widgets on language switch;
4. Add styles to `site/style.css` (reuse CSS variables, compatible with light/dark themes and mobile);
5. Do not introduce external dependencies or network requests; ensure it opens offline via `file://`;
6. If the widget's numbers/formulas are a **pedagogical simplification** of the source code, they must match the constants in the body text and be labeled in the UI;
7. Register the required sources in `continue-links.json`, and insert them in the widget with `continueHtml("<widget>.<name>")`.

Page-level logic (top of `site/app.js`, shared by all views):

- Single-page routing `parseRoute(hash)` → `applyRoute(route)`: toggles `hidden` on `.spa-view`, `body[data-page]`, and the top navigation highlight, and updates the search box placeholder (disabled in side-by-side mode and on the runtime lab);
- Search and filtering **only apply to the current view**: the hub filters module cards by `docData.modules[].searchText`; the cheatsheet filters topic cards by each card's `data-search`; the demo view filters context chapter cards; the module view filters chapter articles and TOC items; the runtime lab `#/lab` disables the current-view filter box (global search still works); switching views resets filters; `/` focuses the search box, and Enter opens/locates the first result;
- Deep links: `revealId()` handles any element id within a view; view switches/deep links position instantly, while same-view anchors scroll smoothly (instant for long distances);
- Scroll position memory: save `window.scrollY` before leaving a view (in side-by-side mode, each `.spa-view`'s `scrollTop`); when entering a view without an anchor, restore it and perform one rAF secondary correction;
- Side-by-side: `#side-by-side-btn` / `#split-from-context` navigate to `#/split`; `#exit-split-btn` returns to `#/demo`; left/right anchor clicks in side-by-side mode are positioned within the corresponding pane by `revealInSplitPane()` without switching views;
- Language switching: `setLanguage(lang)` swaps `docData` and its indexes (`chapterBySlug` / `moduleById`), replaces views in place, resets filters, calls `applyChrome()` to update page chrome copy plus `<title>` / meta description, and preserves the current anchor or scroll position; interactive listeners for demo and module controls use document-level event delegation so they survive view replacement.

## 6. Adding a Module / Chapter

1. Create a directory under `content/` (directory name = module id), and write `01-xxx.md`, `02-xxx.md`… (each chapter with front matter and `# Title`); also write **same-named** English translations under `content/en/<id>/` (with an identical heading structure);
2. Add the module to `modules` in `doc.config.json` (and consider cross-referencing it in other modules' `relations`), and fill in the English copy under `en.modules` (including `en.modules.<id>.relations` and English notes for new relations added to other modules);
3. Run `node build.mjs` to generate the module's view in the single-page `docs/index.html`; update `README.md` (English default) and `README.zh-CN.md`, `CHANGELOG.md`, and bump `docVersion`;
4. If the new module needs an interactive demo, first add support for more `layout`/widget conventions in the generator; do not stuff widgets directly into chapter pages.

## 7. Sync Workflow After Source Updates

1. **Fetch the reference source's tags** (not committed): `git -C sample/opencode fetch --tags origin`; use tags as analysis nodes (`git -C sample/opencode tag --sort=creatordate | tail` lists them; start at `v2.6.0` and ignore earlier tags; the worktree can stay untouched, reading with `git show <tag>:<path>` / `git diff <oldTag> <newTag>`);
2. **Compare tag by tag**: `git -C sample/opencode log --oneline <oldTag>..<newTag>` and `git -C sample/opencode diff --stat <oldTag> <newTag> -- packages/core/src packages/schema/src packages/ai/src packages/server/src packages/protocol/src packages/plugin/src`; record only architecture-relevant differences and new features in `content/versions/NN-*.md` (and its English mirror); desktop, performance, CI, site and data dashboards are not listed item by item;
3. **Check against the checklist** (see §8) and edit the affected `content/<module>/*.md` (and, when necessary, update pedagogical numbers in `site/app.js`, and `source.version` / `source.commit` / `source.tag` / `docVersion` / `updated` in `doc.config.json`);
4. **Build and self-check**: `node build.mjs && node build.mjs --check && node --check site/app.js && node --check build.mjs`;
5. **Record the change**: write `docVersion`, `source.version/commit`, and a summary at the top of `CHANGELOG.md`; `docVersion` is a semantic version (major: structural/generator incompatibility; minor: new module, new chapter, new widget; patch: wording and constant updates);
6. **Commit**: `docs: ...`.

## 8. Per-Module Verification Checklist

| Module | Key files and symbols |
| --- | --- |
| Context mechanism | `session/compaction.ts` constants and `SUMMARY_TEMPLATE` / `deliver` / `flatten`; `context.ts` instruction ordering and subagent filtering; `model-request.ts` output limits and media budget; `history.ts` boundaries; `instructions/*` and `instruction-state.ts`; `tool-output.ts`; `media-limit.ts`; `context-usage*.ts`; `plugin/provider/*-context-caps.ts`; `runner/prompt/system.txt` and `session/system-prompt.ts`; `plugin/optimize.ts` and `plugin/system-prompt/*.txt` (matching rules, templates, and combination modes); `plugin/identity.ts` (`# Your Model`); `tool/plugin/opencode.ts` (worktree hint); `plugin/provider/claude-agent/*` (Claude Code prompt path); `packages/schema/src/config/{compaction,flag}.ts` |
| Session and storage | `session-event.ts` event list; `projector.ts` `projectSession` branches; `sql.ts` table schema; `revert.ts`; `job.ts`; `blob-store.ts`; `kv.ts`; `database.ts` / `migration`; retention constants (7 days, `COMPLETED_LIMIT = 25`); session search `search.ts` / `search-index.ts` / `search-build.ts` / `tool/plugin/session-search.ts` / `config/plugin/session-search.ts` (FTS5 layouts, `Version = 1`, `MaxText = 64 KiB`, `ChunkLimit = 50`, `MaxChunkBytes = 1 MiB`) |
| Agents and skills | `schema/src/agent.ts` fields and defaults; `plugin/agent.ts` built-in agents; `agent.ts` default selection order; `config/plugin/agent.ts` loading and permission expansion; `command.ts` + `config/plugin/command.ts` (`$ARGUMENTS` / `$N` / shell inline `!` + backtick command); `skill.ts` / `instruction` rendering; `subagent` tool, `subagent-depth.ts`, `subagent-job.ts` |
| Tools and permissions | `tool.ts` / `tool/runtime.ts` execute and hooks; `tool/plugin/*` list and `model-policy.ts`; `permission.ts` / `permission/policy.ts` / `saved.ts`; `shell.ts`, `tool/plugin/shell.ts` and `shell/{select,scan,parse,permissions}.ts`; `generate.ts` / `session/generate.ts` (stateless `Generate.text` and Code Mode `llm()`); `file-access.ts`; `env-secret.ts`; `managed-policy.ts`; `schema/src/config/policy.ts` |
| Models and Providers | `schema/src/{provider,model,credential}.ts`; `provider.ts` package loading and timeout defaults; `model.ts` default model and merging; `model-resolver.ts`; `models-dev.ts` TTL 5 minutes; `credential.ts` OAuth refresh; `variant.ts`; `plugin/provider.ts` list; `packages/ai/src/route/*` and `provider-error.ts`; `model-retry.ts` backoff and limits |
| API Protocols & Compatibility | `packages/ai/src/{api,apis,provider,model}.ts`; `packages/ai/src/route/{protocol,endpoint,send,auth,client}.ts`; `protocols/{openai-chat,open-responses,openai-responses,anthropic-messages,gemini,google-interactions,bedrock-converse,mistral-chat,cohere-chat,shared}.ts`; `protocols/utils/{open-responses-options,responses-compaction,responses-checkpoint,bedrock-auth,bedrock-cache,claude-model,cache,tool-stream,lifecycle}.ts`; `providers/{openai,openai-compatible,anthropic,anthropic-compatible,google,google-vertex,amazon-bedrock,azure,opencode,openrouter,cloudflare-ai-gateway}.ts`; `core/src/{models-dev,model-resolver,aisdk,aisdk-native}.ts`; `schema/src/{model-compatibility,config/provider}.ts` |
| Config and extensions | `config.ts` layering order; `config/discovery.ts` paths; `normalize.ts` migration table; `flag.ts` registry and `optInOnly` / `localOnly`; `plugin/hooks.ts` domains and hooks; `plugin/host.ts` Context; `plugin/home-memory.ts` (`home_memory` workspace, Reference `files` source and daily maintenance); `mcp/*` lifecycle and protocol/pool defaults; `formatter/builtins.ts` |
| Configuration handbook | every top-level key in `packages/schema/src/config.ts` and `config/*.ts`; `config/plugin/*` observers and defaults (`plugin/agent.ts`, `plugin/plan.ts`, `plugin/identity.ts`, `session/compaction.ts`, `tool-output.ts`, `image.ts`, `formatter.ts`, `websearch.ts`); example source `script/wellknown-server.ts` |
| Server and client | `protocol/src/api.ts` groups and `openapi.json` counts (175 paths / 217 operations / 33 tags); `server/src/{auth,pairing,event-feed}.ts` constants; `server/src/middleware/etag.ts` and `process.ts` (ETag/304, SSE gzip, keep-alive); `client/src/service*.ts` discovery files; `cli` command table plus `cli/src/acp/*`, `cli/src/services/standalone.ts`; `automation.ts` trigger/action/result enums; `machine/*`, `worktree/*`; PTY: `core/src/pty.ts`, `pty/*`, `persistent-pty/*`, `server/src/handlers/pty*.ts`, `persistent-pty*.ts`, `process-daemon/*`; TUI: `tui/src/**`; Desktop: `desktop/{ARCHITECTURE.md,apps,features,crates,plugins}/**` |
| Release diffs | Tag list and ranges (`git tag --sort=creatordate`, `git rev-list --count <old>..<new>`, `git diff --stat <old> <new> -- …`); record only architecture-relevant differences in `content/versions/NN-*.md`, maintaining the node overview and per-module impact index in `01-overview.md` |
| Security & privacy | `server/src/{auth,middleware/authorization,cors,remote-access}.ts`, `cli/src/services/{service-config,remote-tunnel}.ts`, `core/src/{credential,env-secret,managed-policy,permission}.ts`, `machine/{identity,join,link}.ts`, `util/src/observability/otlp.ts`; data at rest/retention in `tool-output.ts`, `blob-store.ts`, `snapshot.ts`, `observability/logging.ts` |
| Reference | Paths in `util/src/global-roots.ts` / `util/src/global.ts` / `cli/src/database-path.ts`; env vars in `core/src/config/discovery.ts` and `cli/src/env.ts`; commands in `cli/src/commands/commands.ts`; API counts in `protocol/src/api.ts` and `openapi.json`; error classification in `protocol/src/errors.ts` and `ai/src/schema/errors.ts` |
| Documentation maintenance | `build.mjs` validation and templates; `doc.config.json`; `continue-links.json`; `site/app.js` page logic (including the 4 runtime-lab widgets under `#/lab` and the standalone `initCheatsheet()` view) and `site/style.css`; `content/00-lab.md`, `content/00-cheatsheet.md` and their English mirrors |

## 9. Writing Conventions (From Shallow to Deep)

- **Required front matter in every chapter**: `level`, `minutes`, `summary`, `tags`, `questions`; `summary` is a one-sentence hook, and `questions` uses natural language a user would ask.
- **Chapter structure**: the default view presents each section as `:::card` summary cards (1–6 cards per section, 2–4 short points each); source-level explanations, tables, pseudocode, file paths and the source index live in collapsed `:::detail` blocks; lead text and `##` section headings stay stable for `open:` links and anchors.
- **No stacking between modules**: a module only covers its own responsibilities; where it intersects with other modules, reference the other side with `open:` links rather than copying whole passages. The hub only contains the module map and relations table.
- **Minimal words by default**: card summaries are concise and scannable (each point ideally ≤ 40 characters); inside demo widgets, use `<details>` to collapse formulas and details, while chapter source-level details go into `:::detail` and stay collapsed by default.
- **Pseudocode**: use `ts` / `text` fenced code blocks; focus on control flow and invariants, with variable names matching the source code where possible.
- **Referencing source code**: write repository-relative paths (e.g. `packages/core/src/session/compaction.ts`), with function names when necessary; line numbers drift across versions, so prioritize correct paths and symbols.
- **Constants, error messages, event names, and tag names** are quoted precisely with inline code; when citing source code comments for design intent, state that it is the comment's view.
- **Do not** pile background in the body text that repeats the previous section; cross-links between demos and chapters uniformly go through `continue-links.json` (demo → section) and `open:` (inline in body text); all links jump within the single page, with no `target` or relative page paths.
