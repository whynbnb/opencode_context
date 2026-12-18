---
layout: landing
tagline: OpenCode 2.x is an event-driven, locally served coding agent. Start with the module map, then dive into whichever module interests you — context management is just one of them.
---
# OpenCode 2.x Architecture Overview

## How to read these docs

- **Pick a module first**: each of the 11 technical modules is its own view; everything switches inside this single page, without opening new documents
- **Release diffs are their own module**: git tags as nodes, showing what each version changed and added since v2.6.0
- **Reference handbook for lookups**: glossary, environment variables and paths, CLI, HTTP API / SDK and error classification live together in the Reference module
- **Security boundaries get their own module**: trust boundaries, auth, secret redaction, data at rest and privacy scope live in Security & Privacy
- **Modules connect**: every module has "Related modules" and cross-links, so concepts reference each other instead of piling up in one place
- **The context demo is its own view**: to try things hands-on, switch to the interactive demo in "Context Management" and read it side by side with the chapters
- **Find answers by question**: every module view can search chapters and questions, and each chapter header's "This chapter answers" lists the questions it solves
- **Principles first**: this is a principles-oriented architecture guide with just a little usage guidance (cheatsheet) and config recipes (Configuration Handbook), not a step-by-step operations manual

## How the modules relate

- **One request is the main thread**: context management assembles the request, tools and permissions decide what can be done, and models and providers send it out
- **Sessions and storage are the foundation**: state from every module is eventually projected into SQLite through events, or stored in Blob / KV
- **Agents and extensions define the boundaries**: the Agent chooses the model, permissions and instructions; plugins, MCP and config decide where those come from; to change config directly, start from the Configuration Handbook for options and recipes
- **Server and clients are the shell**: TUI, Desktop, CLI and automation are all clients of the local server, sharing one HTTP API and event stream
