---
layout: landing
tagline: OpenCode 2.x is an event-driven, locally served coding agent. Start with the module map, then dive into whichever module interests you — context management is just one of them.
---
# OpenCode 2.x Architecture Overview

## How to read these docs

:::card Pick a module first
- Each of the 12 technical modules is its own view; everything switches inside this single page, without opening new documents.
- Chapters show card summaries by default; click "Details" when you need source-level depth.
:::

:::card Releases and reference
- Release diffs use git tags as nodes and show what each version changed since v2.6.0; the [Milestone Timeline](open:versions-05-milestones) adds the predecessor, v0 and v1 milestones.
- Glossary, environment variables and paths, CLI, HTTP API / SDK and error classification live together in the Reference module for lookups.
:::

:::card Demo and cheatsheet
- To try things hands-on, switch to the interactive demo in "Context Management" and read it side by side with the chapters.
- Background jobs, subagents and shell have their own [Runtime Lab](#/lab): linked scenario, Job lifecycle, shell lab and subagent bench.
- If you only need usage facts, start with the standalone cheatsheet view; every module view can also filter chapters and questions.
- Read chapters are marked automatically and shown on module cards; “Continue reading” on the hub returns to your last chapter or section, and every chapter has a collapsible outline.
:::

:::card Principles first
- Security boundaries get their own module: trust boundaries, auth, secret redaction, data at rest and privacy scope.
- For how prompts are injected, how AGENTS.md hot-reloads and how the cache is preserved, see [Prompt Injection and Cache Preservation](open:14-prompt-injection-cache).
- For differences, compatibility switches and implementation routes across LLM APIs (Chat Completions, Responses, Messages, Gemini, Converse and more), see [API Protocols & Compatibility](open:api-01-api-compatibility); the chapter opens with one switchable demo panel with three views (protocol shapes, model routing, compatibility switches).
- This is a principles-oriented architecture guide with a little usage guidance and config recipes, not a step-by-step operations manual.
:::

## Reading Paths

Not sure where to start? Pick a role-based linear path; every step links into the matching chapter or view, and each chapter ends with Previous / Next chapter links (shortcuts `[` / `]`) for continuous reading.

:::card Get going, then understand · 20 min
- **Best for**: first contact with OpenCode.
- **Suggested order**: [Cheatsheet](#/cheatsheet) → [Context Overview](open:01-overview) → [Interactive demo](#/demo) → [Request Anatomy](open:02-request-assembly).
:::

:::card Architecture read-through · 100 min
- **Best for**: understanding one request end to end.
- **Suggested order**: start with a quick pass through [End-to-End Request Trace](open:reference-07-request-trace) → [Request Anatomy](open:02-request-assembly) → [Message Projection](open:03-message-projection) → [Step Lifecycle](open:04-step-lifecycle) → [Events and Projection](open:session-01-event-store) → [Tool Registration](open:tools-01-tool-registry) → [@opencode/ai Route and Retry](open:model-02-ai-route-retry).
:::

:::card Config and permission admin · 70 min
- **Best for**: rolling out project / team config.
- **Suggested order**: [Configuration Landscape](open:config-01-overview) → [Configuration Recipes](open:config-02-examples) → [Shell and Permission Engine](open:tools-02-shell-permissions) → [Agent Model](open:agent-01-agent-model) → [Providers and Model Resolution](open:model-01-providers-models-auth) → [Trust Boundaries](open:security-01-trust-boundaries).
:::

:::card Extension developer · 55 min
- **Best for**: writing plugins, tools or Providers.
- **Suggested order**: [Plugin Extensions and MCP](open:extend-02-plugins-mcp) → [Extension Development](open:extend-03-extension-guide) → [Tool Registration](open:tools-01-tool-registry) → [Providers and Model Resolution](open:model-01-providers-models-auth) → [HTTP API and SDK](open:reference-04-http-api).
:::

:::card Upgrades and maintenance · 50 min
- **Best for**: tracking releases, history and troubleshooting.
- **Suggested order**: [Milestone Timeline](open:versions-05-milestones) → [Release Node Overview](open:versions-01-overview) → [Troubleshooting](open:reference-06-troubleshooting).
:::

:::card Security and privacy review · 45 min
- **Best for**: assessing exposure and data boundaries.
- **Suggested order**: [Trust Boundaries](open:security-01-trust-boundaries) → [Data at Rest and Privacy](open:security-02-data-privacy) → [Shell and Permission Engine](open:tools-02-shell-permissions) → [HTTP API and Event Stream](open:server-01-http-api-events-sdk) → [Environment Variables and Paths](open:reference-02-env-paths).
:::

## How the modules relate

:::card One request is the main thread
Context management assembles the request, tools and permissions decide what can be done, and models and providers send it out. For a chronological guided tour of the whole chain see [End-to-End Request Trace](open:reference-07-request-trace).
:::

:::card Sessions and storage are the foundation
State from every module is eventually projected into SQLite through events, or stored in Blob / KV.
:::

:::card Agents and extensions define the boundaries
The Agent chooses the model, permissions and instructions; plugins, MCP and config decide where those come from; to change config directly, start from the Configuration Handbook for options and recipes.
:::

:::card Server and clients are the shell
TUI, Desktop, CLI, ACP and automation are all clients of the local server, sharing one HTTP API and event stream; [PTY and Persistent Terminals](open:server-03-pty), [TUI Architecture](open:server-05-tui) and [Desktop Architecture](open:server-06-desktop) expand the client and terminal surfaces.
:::
