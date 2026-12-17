---
layout: cheatsheet
tagline: The simplest path to getting started: run it in three steps, then look up one recipe per topic; the “Continue reading” chips at the bottom of every card jump straight to detailed chapter sections.
---
# OpenCode Cheatsheet

## Get Started in Three Steps

1. **Start**: run `opencode` in your project directory to open the TUI; or use `opencode /path/to/project` to pick a directory, or `opencode run "fix the failing tests"` to run once and exit.
2. **Sign in and pick a model**: type `/connect` in the TUI, choose a provider and sign in (or enter an API key), then use `/models` to switch models; or set `"model": "provider/model"` in `.opencode/opencode.jsonc`.
3. **Just ask**: describe what to change in plain language; approve file edits or commands when prompted, then use `/undo` to revert, `/redo` to redo, and `/diff` to inspect changes.

> The first time you use a project, type `/init` to let the agent generate `AGENTS.md`; before committing, type `/review` to have it review the uncommitted changes.

:::widget cheatsheet

## How to Use This Cheatsheet

- The cards above give only the **simplest thing that works** plus 1–4 key points; the “Continue reading” chips at the bottom of each card jump directly to the matching section of a detailed chapter, so you get the why, not just the how.
- To study a topic systematically (permissions, agents, providers, compaction…), click “Modules” in the top bar for the module map; every configurable item and copy-paste JSONC / Markdown recipe lives in the [Configuration Landscape](open:config-01-overview) and [Configuration Cookbook](open:config-02-examples).
- To see hands-on how one request assembles context, open the [context demo](#/demo); the cheatsheet, module chapters and demo never mix — each is its own view.
