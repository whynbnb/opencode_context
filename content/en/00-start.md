---
layout: landing
tagline: OpenCode 2.x is an event-driven, locally served coding agent. Start with the module map, then dive into whichever module interests you — context management is just one of them.
---
# OpenCode 2.x Architecture Overview

## How to read these docs

- **Pick a module first**: each of the 11 technical modules is its own view; everything switches inside this single page, without opening new documents
- **Release diffs are their own module**: git tags as nodes, showing what each version changed and added since v2.6.0; pair it with the [Milestone Timeline](open:versions-05-milestones) for the predecessor, v0 and v1 milestone context
- **Reference handbook for lookups**: glossary, environment variables and paths, CLI, HTTP API / SDK and error classification live together in the Reference module
- **Security boundaries get their own module**: trust boundaries, auth, secret redaction, data at rest and privacy scope live in Security & Privacy
- **Modules connect**: every module has "Related modules" and cross-links, so concepts reference each other instead of piling up in one place
- **The context demo is its own view**: to try things hands-on, switch to the interactive demo in "Context Management" and read it side by side with the chapters
- **Find answers by question**: every module view can search chapters and questions, and each chapter header's "This chapter answers" lists the questions it solves
- **Principles first**: this is a principles-oriented architecture guide with just a little usage guidance (cheatsheet) and config recipes (Configuration Handbook), not a step-by-step operations manual

## Reading Paths

Not sure where to start? Pick a role-based linear path; every step links into the matching chapter or view, and each chapter ends with Previous / Next chapter links (shortcuts `[` / `]`) for continuous reading.

| Path | Best for | Suggested order | Approx. time |
| --- | --- | --- | --- |
| Get going, then understand | First contact with OpenCode | [Cheatsheet](#/cheatsheet) → [Context Overview](open:01-overview) → [Interactive demo](#/demo) → [Request Anatomy](open:02-request-assembly) | 20 min |
| Architecture read-through | Understanding one request end to end | [Request Anatomy](open:02-request-assembly) → [Message Projection](open:03-message-projection) → [Step Lifecycle](open:04-step-lifecycle) → [Events and Projection](open:session-01-event-store) → [Tool Registration](open:tools-01-tool-registry) → [@opencode/ai Route and Retry](open:model-02-ai-route-retry) | 90 min |
| Config and permission admin | Rolling out project/team config | [Configuration Landscape](open:config-01-overview) → [Configuration Recipes](open:config-02-examples) → [Shell and Permission Engine](open:tools-02-shell-permissions) → [Agent Model](open:agent-01-agent-model) → [Providers and Model Resolution](open:model-01-providers-models-auth) → [Trust Boundaries](open:security-01-trust-boundaries) | 70 min |
| Extension developer | Writing plugins, tools or Providers | [Plugin Extensions and MCP](open:extend-02-plugins-mcp) → [Extension Development](open:extend-03-extension-guide) → [Tool Registration](open:tools-01-tool-registry) → [Providers and Model Resolution](open:model-01-providers-models-auth) → [HTTP API and SDK](open:reference-04-http-api) | 55 min |
| Upgrades and maintenance | Tracking releases, history and troubleshooting | [Milestone Timeline](open:versions-05-milestones) → [Release Node Overview](open:versions-01-overview) → [Troubleshooting](open:reference-06-troubleshooting) | 50 min |
| Security and privacy review | Assessing exposure and data boundaries | [Trust Boundaries](open:security-01-trust-boundaries) → [Data at Rest and Privacy](open:security-02-data-privacy) → [Shell and Permission Engine](open:tools-02-shell-permissions) → [HTTP API and Event Stream](open:server-01-http-api-events-sdk) → [Environment Variables and Paths](open:reference-02-env-paths) | 45 min |

## How the modules relate

- **One request is the main thread**: context management assembles the request, tools and permissions decide what can be done, and models and providers send it out
- **Sessions and storage are the foundation**: state from every module is eventually projected into SQLite through events, or stored in Blob / KV
- **Agents and extensions define the boundaries**: the Agent chooses the model, permissions and instructions; plugins, MCP and config decide where those come from; to change config directly, start from the Configuration Handbook for options and recipes
- **Server and clients are the shell**: TUI, Desktop, CLI and automation are all clients of the local server, sharing one HTTP API and event stream
