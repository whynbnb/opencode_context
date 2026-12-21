---
level: advanced
minutes: 14
summary: Copy-paste configuration recipes: permission boundaries, custom agents and prompts, models and gateways, compaction tuning, MCP, plugins, company identities and Flags.
tags: [examples, recipes, permissions, Provider, Agent, JSONC]
questions:
  - How do I restrict an agent to reading only, to a few shell commands, or forbid edits to certain directories?
  - How do I define a custom agent and replace its system prompt, or only append instructions?
  - How do I connect an OpenAI-compatible gateway or custom model and override its context window, prices and reasoning variants?
  - How do I tune compaction, tool output, media and cache warming?
  - How do I configure MCP, plugins, a company identity and experimental switches?
source: OpenCode v2.6.7 (adc7011828)
---
# Configuration Cookbook: Examples for Common Scenarios

:::card How to use these recipes
- Put JSON snippets in project `.opencode/opencode.jsonc` or global config; Markdown configs name their own path.
- Each recipe works on its own; repeated keys in the same file merge into one object.
- JSONC allows comments and trailing commas, used here to explain the syntax.
- Check Configuration Landscape first for field values and defaults.
:::

:::detail Scope and source
> Corresponding source: same as [Configuration Landscape](open:config-01-overview) (`packages/schema/src/config.ts` and `config/*.ts`, `core/config/plugin/*.ts`). Every JSON snippet goes into `opencode.jsonc` (project `.opencode/opencode.jsonc` or global `~/.config/opencode/opencode.jsonc`); Markdown-style config names its own path. For values and defaults of each field see [Configuration Landscape](open:config-01-overview) first; for how config is discovered, merged, and hot-reloaded see [Configuration System](open:extend-01-config).

Each recipe below can be used on its own; when the same key appears in the same file, the parts merge into one object, and comments point out what matters in the syntax. JSONC allows comments and trailing commas.
:::

## 1. Minimal Start: Default Model, Default Agent, and Basic Info

:::card What the minimal config contains
- `$schema` enables editor completion.
- `model` accepts the `provider/model#variant` shorthand or an explicit object.
- `default_agent` must be a selectable agent, or it falls back to `build`.
- `username`, `timezone`, and `update` set basic info and update policy.
:::

:::card Keep credentials out of config
- Sign in with `/connect` to store them in the credential table.
- Or supply them through environment variables.
:::

:::detail Minimal config example and notes
```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "model": "anthropic/claude-sonnet-4-5",   // provider/model, optionally with #variant
  "default_agent": "build",
  "username": "wang",
  "timezone": "Asia/Shanghai",
  "update": "notify"
}
```

- `model` can also be an explicit object `{ "providerID": "anthropic", "model": "claude-sonnet-4-5", "variant": "high" }`; without `model`, resolution falls back along "last session model → first available chat model".
- `default_agent` must be a selectable agent (`mode !== "subagent"` and not hidden); when invalid or unset it falls back to built-in `build`.
- Do not put credentials here: sign in with `/connect` to store them in the credential table, or supply them through environment variables (see [Providers and Models](open:model-01-providers-models-auth)).
:::

## 2. Permissions: How a Rule Is Ordered and Evaluated

:::card `permissions` rule order
- Ordered rule array where **the last matching rule wins**.
- Put broad rules first and specific exceptions after; top-level rules come after agent rules.
- `write` and `patch` are checked as `edit`; `shell` matches raw shell text.
:::

:::card Defaults and wildcard details
- With no matching rule the default is `ask`; a saved "Allow always" cannot overturn `deny`.
- Path actions expand `~` / `$HOME`; matching is case-insensitive by default.
- When any `shell` deny exists, unparseable complex commands are rejected outright.
:::

:::card `policies` organization policies
- Only `allow` / `deny`, covering providers, tools, MCP, skills, plugins, and other controlled resources.
- Policies from managed sources override project files.
- `tool.use` resources look like `<tool>:<input>`.
- `experimental.tool.auto: deny` forces a prompt each time; `permission.save: deny` turns off "Allow always".
:::

:::detail Global permissions and organization policies examples
### 2.1 Global Permissions (`permissions`)

`permissions` is an **ordered rule array**, and evaluation is **last-match-wins**; top-level rules are appended after every agent's rules. So write broad rules first and exceptions after:

```jsonc
{
  "permissions": [
    // Allow everything by default
    { "action": "*", "resource": "*", "effect": "allow" },
    // Sensitive environment files need confirmation
    { "action": "read", "resource": "*.env", "effect": "ask" },
    { "action": "read", "resource": "*.env.*", "effect": "ask" },
    { "action": "read", "resource": "*.env.example", "effect": "allow" },
    // Forbid editing the migrations directory and reading ssh config outside the project
    { "action": "edit", "resource": "**/migrations/**", "effect": "deny" },
    { "action": "external_directory", "resource": "~/.ssh/**", "effect": "deny" },
    // shell: ask by default, allow common read-only commands, explicitly deny dangerous ones
    { "action": "shell", "resource": "*", "effect": "ask" },
    { "action": "shell", "resource": "git status*", "effect": "allow" },
    { "action": "shell", "resource": "git diff*", "effect": "allow" },
    { "action": "shell", "resource": "npm test*", "effect": "allow" },
    { "action": "shell", "resource": "rm -rf*", "effect": "deny" }
  ]
}
```

Key points:

- The `write` and `patch` tools are checked as `action: "edit"` (`read` / `edit` / `external_directory` are path actions: `~` / `$HOME` in `resource` expand to the home directory, and matching is case-insensitive by default); for `shell`, `resource` is **raw shell text** rather than a file path, so a prefix pattern such as `rm -rf*` matches the whole subcommand directly.
- Read-only status queries are allowed with `git status*`, `git diff*`; opaque commands that cannot be parsed (command substitution, heredocs, etc.) will not match a parsed subcommand, and when any `shell` deny rule exists they are rejected outright — see [Shell and Permission Engine](open:tools-02-shell-permissions).
- A saved "Allow always" only turns `ask` into `allow` and never overturns `deny`; with no matching rule the default is `ask`.

### 2.2 Organization Policies (`policies`)

`policies` only has `allow` / `deny` and targets controlled resources (providers, tools, MCP, skills, plugins, web search, integrations). Policies from managed sources override project files:

```jsonc
{
  "policies": [
    { "action": "provider.use", "resource": "*", "effect": "deny" },
    { "action": "provider.use", "resource": "anthropic", "effect": "allow" },
    { "action": "provider.use", "resource": "corp-gateway", "effect": "allow" },
    { "action": "tool.use", "resource": "shell:git push*", "effect": "deny" },
    { "action": "experimental.tool.auto", "resource": "shell:*", "effect": "deny" },
    { "action": "experimental.permission.save", "resource": "*", "effect": "deny" },
    { "action": "plugin.use", "resource": "untrusted-plugin", "effect": "deny" },
    { "action": "skill.use", "resource": "internal-deploy", "effect": "deny" }
  ]
}
```

- For `tool.use`, `resource` has the form `<tool>:<input>` (such as `shell:git *`); `experimental.tool.auto: deny` forces a fresh prompt every time (no "Always"), and `experimental.permission.save: deny` turns off "Allow always".
- `experimental.server.pair: deny` turns off remote access/pairing; `integration.connect` / `integration.use` control integrations and accounts; `mcp.use` / `skill.use` / `plugin.use` / `websearch.use` act by name or ID. For the full action table see [Organization Policies](open:tools-02-shell-permissions).
:::

## 3. Agent Identity and Prompts

:::card Custom agent in Markdown
- Save as `.opencode/agents/<name>.md` or the global equivalent; the file name is the agent ID, overridden by front matter `name`.
- The body is `system` and **replaces** the default system prompt entirely; `# Your Model` is still inserted.
- `permissions` are appended in order: `* deny` first, then allows.
- `mode: subagent` adds it to the subagent list; `hidden: true` hides it.
:::

:::card Override a built-in agent with `agents`
- `agents.<id>` shallow-merges into the existing definition; `disabled: true` removes an agent.
- The JSON config has no `instructions` field, so a prompt can only be replaced with `system`.
- Added permission rules come after the default rules, overriding the default "allow `*`".
:::

:::card Add instruction files
- Top-level `instructions` appends ambient instruction sources and leaves the default system prompt untouched.
- Relative paths match upward to the project root; `~/` expands from the home directory.
- URLs are fetched when config loads with a 5-second timeout; failure keeps the last copy or skips.
- File changes emit an instruction update notice instead of rewriting the whole prefix.
:::

:::detail Custom agent, overriding built-ins, and adding instructions
### 3.1 Define a Custom Agent in Markdown

Save as `.opencode/agents/reviewer.md` (or global `~/.config/opencode/agents/reviewer.md`); the file name without `.md` is the agent ID (front matter `name` overrides it), and **the body is `system`**:

```md
---
name: reviewer
description: Read-only review of changes with a risk list
mode: subagent
model: anthropic/claude-sonnet-4-5#high
color: "#3b82f6"
steps: 20
permissions:
  - action: "*"
    resource: "*"
    effect: deny
  - action: read
    resource: "*"
    effect: allow
  - action: grep
    resource: "*"
    effect: allow
  - action: glob
    resource: "*"
    effect: allow
  - action: read
    resource: "*.env"
    effect: ask
---
You are a code reviewer. Inspect the requested changes and report risks by
severity with file paths and line numbers. Do not modify any file.
```

- The body becomes `system` and **replaces** the default system prompt entirely (not appended); the `# Your Model` identity block is still inserted.
- `permissions` are appended in order: `* deny` first, then individual allows produce read-only capability; unlisted tools stay denied.
- `mode: subagent` makes it appear in the `subagent` tool's available-subagent list and keeps it from being selected as a primary session agent; options are `primary` / `subagent` / `all`, and `hidden: true` hides it from the list.
- Other writable fields: `variant` (legacy form, joined into `model` as `#variant`), `disabled`, `hidden`, `request` (`headers` / `body`).

### 3.2 Override a Built-in Agent with `agents`

`agents.<id>` in `opencode.jsonc` shallow-merges into the existing definition; `disabled: true` removes a built-in or previously defined agent. The JSON config offers no `instructions` field, so a prompt can only be replaced wholesale with `system`:

```jsonc
{
  "agents": {
    "build": {
      "description": "Team default coding agent",
      "model": "anthropic/claude-sonnet-4-5#high",
      "steps": 40,
      "permissions": [
        { "action": "shell", "resource": "git push*", "effect": "ask" }
      ]
    },
    "general": { "disabled": true },
    "docs": {
      "description": "Doc agent that only edits docs/",
      "mode": "subagent",
      "model": "openai/gpt-5.2",
      "color": "#10b981",
      "system": "You maintain the docs/ folder only. Never edit files outside docs/.",
      "permissions": [
        { "action": "*", "resource": "*", "effect": "deny" },
        { "action": "read", "resource": "*", "effect": "allow" },
        { "action": "edit", "resource": "docs/**", "effect": "allow" },
        { "action": "write", "resource": "docs/**", "effect": "allow" }
      ]
    }
  }
}
```

- The `shell: git push*` rule added to `build` comes after the default rules and therefore overrides the default "allow `*`".
- There is no `name` field here: an agent's display name defaults to its ID (`docs`); `description` controls the text in the picker and the subagent list.
- To keep the default system prompt and only add behavioral constraints: do not write `system`; use top-level `instructions` files from the next section, or reference a rules file in the conversation (plugins can also set `instructions` through `agent.transform`).

### 3.3 Add Instruction Files (Without Replacing the Default Prompt)

Top-level `instructions` only **appends** ambient instruction sources and leaves the default system prompt untouched; auto-discovered `AGENTS.md` / `CLAUDE.md` and so on come before it:

```jsonc
{
  "instructions": [
    "docs/STYLE.md",
    ".cursor/rules/*.md",
    "~/notes/team-conventions/**/*.md",
    "https://example.com/team-rules.md"
  ]
}
```

- Relative paths match upward from the session directory to the project root, `~/` expands from the home directory, and URLs are fetched when config loads (5-second timeout; a failure keeps the last copy or skips the URL).
- Instructions are an incremental context source: adding, removing, or editing a file emits an instruction update notice to the model instead of rewriting the whole prefix; see [Instruction System](open:05-instructions) and [System Prompt](open:06-system-prompt).
:::

## 4. Instructions, Commands, Skills, and References

:::card External references (`references`)
- Register local directories or Git repositories as named references for on-demand consultation, not ambient instructions.
- A string starting with `.`, `/`, or `~` is a local directory; anything else is a Git repository.
- Objects use `{ path }` or `{ repository, branch }`, optionally with `description` and `hidden`.
- Names cannot contain `/`, whitespace, commas, or backticks.
:::

:::card Slash command files
- Save as `.opencode/commands/<name>.md` or under `commands` config; **the body is the template**.
- `$1` … `$9` split arguments by whitespace; `$ARGUMENTS` is the whole raw input.
- `` !`cmd` `` executes in the project directory and substitutes output in place, concurrency 2.
- `subagent: true` or a `subagent` agent creates a child session to run it.
:::

:::card Skill sources (`skills`)
- Local paths are scanned directly; a URL fetches `index.json` and downloads skills to a cache directory.
- Each skill is a directory with `SKILL.md` whose front matter has `name` and `description`.
- The skill catalog enters system instructions automatically; the body loads on demand via the `skill` tool.
:::

:::detail References, slash commands, and skills examples
### 4.1 Instructions and References

`references` registers external directories or Git repositories as named references for the agent to consult on demand (not ambient instructions):

```jsonc
{
  "references": {
    "design-docs": { "path": "/Users/me/handbook/docs", "description": "Architecture design docs" },
    "shared-lib": { "repository": "git@github.com:acme/shared-lib.git", "branch": "main", "description": "Shared library source" },
    "team-notes": "./notes"
  }
}
```

- A string value starting with `.`, `/`, or `~` is treated as a local directory (a relative path resolves against the config file's directory); anything else is treated as a Git repository. Objects may use `{ path }` or `{ repository, branch }`, and both may add `description` and `hidden`.
- Names cannot contain `/`, whitespace, commas, or backticks.

### 4.2 Slash Command Files

Save as `.opencode/commands/fix-issue.md` and type `/fix-issue 412` in a conversation; it can also live in `commands` config (**the body is the template**):

```md
---
description: Fix the given issue and add tests
agent: build
model: anthropic/claude-sonnet-4-5
---
Issue #$1: reproduce it first, then fix it and add tests. Current workspace state:
!`git status --short`
```

- `$1` … `$9` split arguments by whitespace, the last positional placeholder absorbs all remaining arguments, `$ARGUMENTS` is the whole raw input, and `` !`cmd` `` executes a command in the project directory and substitutes its output in place (concurrency 2).
- When the template has neither `$N` nor `$ARGUMENTS` but the user supplied arguments, the input is appended at the end of the template.
- With `subagent: true` or an `agent` whose `mode` is `subagent`, the command creates a child session of the current session instead of switching the current session; otherwise it switches the current session's agent / model as needed and sends. See [Commands](open:agent-02-commands-skills-subagent).

### 4.3 Skill Sources

```jsonc
{
  "skills": ["./team-skills", "~/shared/agent-skills", "https://skills.example.com/team"]
}
```

- Local paths are scanned directly; a URL fetches `index.json` under that address and downloads skill files into a cache directory.
- Each skill is a directory with `SKILL.md` (front matter has `name`, `description`, and optional `autoinvoke` / `disable-model-invocation`); the skill catalog automatically enters system instructions and the body loads on demand when the model calls the `skill` tool. See [Skills](open:agent-02-commands-skills-subagent).
:::

## 5. Connecting an LLM: Gateways, Model Overrides, and Variants

:::card OpenAI-compatible gateway
- Declare it under `providers.<id>`; an OpenAI-compatible gateway uses `@opencode/ai/providers/openai-compatible`.
- `env` declares key environment variable sources; `settings.apiKey` supports `{env:…}`.
- `settings.baseURL` replaces every model's endpoint for that provider.
- `discovery` supports `openai` / `openrouter` / `litellm` model lists.
:::

:::card Override or disable existing models
- `providers.<id>.models.<modelID>` overlays the built-in or models.dev catalog.
- `modelID` points an alias at the original model while separately overriding `limit`, `name`, and `capabilities`.
- Models with `disabled: true` never appear in the available list.
- `limit.context` / `limit.output` feed budget and output-limit calculation.
:::

:::card Reasoning variants and model settings
- A model can declare `variants` and request settings; variants may change `settings` / `headers` / `body`, never `cache`.
- Select a variant with `provider/model#deep` or `model.variant`.
- `compaction.type: "native"` falls back to summary compaction when unsupported.
- `cache.ttl` and `cache.warming` control cache lifetime and keep-alive.
:::

:::card Company identities and web search
- `identities` supports `oidc` and `command` company identity providers.
- Providers and remote MCP servers reference one with `identity`; the token is sent as `Authorization: Bearer`.
- One sign-in is shared by providers and MCP servers referencing the same identity.
- `websearch: false` hides the tool; `random` reuses a random available provider.
:::

:::detail Gateway, model override, variant, identity, and web search examples
### 5.1 OpenAI-Compatible Gateway

Declare a custom provider under `providers.<id>`; an OpenAI-compatible gateway uses the built-in package `@opencode/ai/providers/openai-compatible` (written after the fixture in `wellknown-server.ts`):

```jsonc
{
  "providers": {
    "corp-gateway": {
      "name": "Corp Gateway",
      "package": "@opencode/ai/providers/openai-compatible",
      "env": ["CORP_GATEWAY_API_KEY"],
      "settings": {
        "baseURL": "https://llm.corp.example/v1",
        "apiKey": "{env:CORP_GATEWAY_API_KEY}",
        "timeout": 120000,
        "headerTimeout": 30000,
        "encoding": "gzip",
        "compaction": { "type": "summary" },
        "cache": { "ttl": "5m", "warming": { "interval": "4 minutes", "duration": "30 minutes" } }
      },
      "headers": { "X-Team": "platform" },
      "body": { "store": false },
      "models": {
        "corp-coder": {
          "name": "Corp Coder",
          "capabilities": {
            "tools": true,
            "input": ["text", "image"],
            "output": ["text"],
            "temperature": true
          },
          "limit": { "context": 200000, "output": 32000 },
          "cost": {
            "input": 1.5,
            "output": 6,
            "cache": { "read": 0.3, "write": 1.8 }
          }
        }
      }
    }
  },
  "model": "corp-gateway/corp-coder"
}
```

- `package` may be a built-in entry, a `file://` module, or an npm package (installed automatically when missing); the shared `settings` fields are read by OpenCode (`timeout`, `headerTimeout`, `chunkTimeout`, `compaction`, `cache`, `transport`, `encoding`, `tls`), and every other key (`baseURL`, `apiKey`, `region`, etc.) is passed to the package as-is.
- `env` declares which environment variables can supply this provider's key; `settings.apiKey` expands `{env:…}` (a missing variable becomes an empty string without error). Alternatively omit `apiKey` and let the user sign in through `/connect`.
- `providers.<id>.settings.baseURL` replaces every model's per-model endpoint in that provider's catalog; to vary packages or endpoints per model, set `package` / `settings.baseURL` at the model level.
- `discovery` lets a provider pull its model list from the gateway: `{ "format": "openai" | "openrouter" | "litellm", "path": "/v1/models" }` (`path` is not appended to the `baseURL` path; the default is the `baseURL` path plus `/models`, or for `litellm` that path without a trailing `/v1` plus `/v1/model/info`).

### 5.2 Override or Disable Existing Models

`providers.<existing ID>.models.<modelID>` overlays the built-in catalog or the models.dev catalog:

```jsonc
{
  "providers": {
    "anthropic": {
      "models": {
        "claude-sonnet-4-5": { "limit": { "context": 1000000, "output": 64000 } },
        "claude-opus-4-6": { "disabled": true },
        "claude-team": {
          "modelID": "claude-sonnet-4-5",
          "name": "Claude Team",
          "limit": { "context": 500000 }
        }
      }
    }
  }
}
```

- `modelID` points an alias model (`claude-team`) at the original model in the catalog, while `limit`, `name`, and `capabilities` can be overridden separately; models with `disabled: true` never appear in the available list.
- Model-level `limit.context` / `limit.output` feed directly into context budgeting and output-limit calculation (see [Measurement and Budget](open:08-measurement-window)); `capabilities.reasoning` rewrites the reasoning capability description and affects auto-generated variants.

### 5.3 Reasoning Variants and Model-Level Settings

A model can declare its own variants (`variants`) and request settings; a variant may only change `settings` / `headers` / `body`, never `cache`:

```jsonc
{
  "providers": {
    "corp-gateway": {
      "models": {
        "corp-coder": {
          "capabilities": {
            "tools": true,
            "reasoning": {
              "supported": true,
              "toggle": true,
              "effort": ["low", "medium", "high"],
              "budget": { "min": 1024, "max": 32000 }
            }
          },
          "settings": {
            "compaction": { "type": "native" },
            "cache": { "ttl": "1h" },
            "timeout": 300000
          },
          "variants": [
            { "id": "fast", "settings": { "textVerbosity": "low" } },
            { "id": "deep", "body": { "reasoning": { "effort": "high" } } }
          ]
        }
      }
    }
  }
}
```

- Select a variant with `provider/model#deep` (or the `variant` field of a `model` object); the concrete fields of `body` / `headers` / `settings` depend on the package and protocol, and `textVerbosity` is one of the model-level settings supported by the OpenAI protocol family (when unset, `VerbosityPlugin` fills `"low"` by default for supported GPT-5/6 models).
- `compaction: { "type": "native" }` asks the provider for native compaction; when the route does not support it, `UnsupportedCompactionError` is raised and summary compaction is used instead; `cache.ttl` and `cache.warming` control the prompt cache lifetime and keep-alive (see [Caching and Provider Adaptation](open:11-caching-providers)).

### 5.4 Company Identity (`identities`) and Web Search

`identities` defines company identity providers; providers and remote MCP servers reference one with `identity`, and the token is sent as `Authorization: Bearer`:

```jsonc
{
  "identities": {
    "acme-sso": {
      "type": "oidc",
      "name": "Acme SSO",
      "issuer": "https://sso.acme.example",
      "client_id": "opencode-cli",
      "scope": "openid offline_access"
    },
    "ci-token": {
      "type": "command",
      "name": "CI Token",
      "command": ["acme-auth", "print-token"]
    }
  },
  "providers": {
    "acme-gateway": {
      "name": "Acme Gateway",
      "package": "@opencode/ai/providers/openai-compatible",
      "identity": "acme-sso",
      "settings": { "baseURL": "https://llm.acme.example/v1" },
      "models": { "acme-coder": { "limit": { "context": 128000, "output": 16000 } } }
    }
  },
  "mcp": {
    "servers": {
      "acme-docs": { "type": "remote", "url": "https://docs.acme.example/mcp", "identity": "acme-sso" }
    }
  },
  "websearch": { "provider": "random" }
}
```

- `oidc` uses OpenID Connect: endpoints are discovered from `issuer/.well-known/openid-configuration`, and `/connect` shows it as `Sign in with Acme SSO`; `command` runs a command and prints a token (a bare token, or `{ "token": "…", "expires_at": "…" }` JSON). `token: "id"` sends the OIDC ID token instead.
- One sign-in is shared by every provider and MCP server that references the same identity; once an identity is bound, the provider no longer offers its own key sign-in method. See [Providers and Models](open:model-01-providers-models-auth).
- Setting `websearch` to `false` hides the `websearch` tool; `{ "provider": "random" }` picks a random available provider and reuses it until rate-limited; a concrete provider ID may also be given.
:::

## 6. Context, Compaction, and Media

:::card Compaction and retention
- `buffer: "20%"` reserves 20% below the window, triggering auto-compaction at 80% full.
- When unset it reserves `max(15%, 16k)` (only 15% below 32k); a buffer leaving no room is ignored.
- `keep.tokens` is the recent-history budget kept after compaction; `background: true` pre-writes summaries.
- `idle_compaction` is an opt-in-only flag that pre-writes summaries for idle sessions with 200k+ input tokens.
:::

:::card Tool output, media, and keep-alive
- `tool_output` keeps head and tail halves beyond thresholds; full content is written to disk for 7 days.
- With `media.image.auto_resize` off, oversized images are refused outright.
- `warming` can be overridden per provider / model via `settings.cache.warming`.
:::

:::detail Context, compaction, and media example
```jsonc
{
  "compaction": {
    "auto": true,
    "background": true,
    "keep": { "tokens": 15000 },
    "buffer": "20%"
  },
  "tool_output": { "max_lines": 2000, "max_bytes": 51200 },
  "media": {
    "image": {
      "auto_resize": true,
      "max_width": 2000,
      "max_height": 2000,
      "max_base64_bytes": 5242880
    }
  },
  "warming": { "interval": "auto", "duration": "30 minutes" },
  "experimental": {
    "compaction_jobs": true,
    "idle_compaction": true
  }
}
```

- `buffer: "20%"` reserves 20% below the window, meaning auto-compaction triggers at 80% full; a token count is also accepted. When unset it reserves `max(15%, 16k)` (only 15% for windows below 32k), and a buffer that leaves no room is ignored.
- `keep.tokens` is the recent-history budget kept after compaction (not a hard cut point); `background: true` pre-writes the summary in the background as auto-compaction approaches so a cold resume can swap it in.
- `tool_output` keeps head and tail halves of tool output beyond the line or byte threshold and writes the full content to disk for 7 days; with `media.image.auto_resize` off, oversized images are refused outright.
- `idle_compaction` is an opt-in-only flag: it pre-writes a summary for idle sessions with 200k+ input tokens before the prompt cache expires, and must be enabled explicitly.
- `warming` can also be overridden in a provider's or model's `settings.cache.warming` (a boolean or `{ interval, duration }`).
:::

## 7. MCP and Plugins

:::card MCP settings
- `timeout` has `startup`, `catalog`, and `execution`; runtime defaults are 30 seconds / 30 seconds / 12 hours (10 minutes for attached calls).
- Remote servers default `pool` to `true` and local to `false`; `codemode` defaults to `true`.
- `oauth: false` turns off remote OAuth, or use `identity` for a company identity.
- `disabled: true` disables a single server.
:::

:::card Plugin sources
- Supports npm packages, `file://` or relative paths, and auto-discovery under `plugin/`.
- `{ package, options }` passes `ctx.options` to the plugin.
- A string starting with `-` removes an auto-discovered plugin of the same name.
- `opencode.provider.opencode` and `opencode.config.policy` are guarded and cannot be removed.
:::

:::detail MCP and plugin example
```jsonc
{
  "mcp": {
    "timeout": { "startup": 30000, "catalog": 10000, "execution": 60000 },
    "servers": {
      "files": {
        "type": "local",
        "command": ["npx", "-y", "@modelcontextprotocol/server-filesystem", "."],
        "cwd": ".",
        "environment": {},
        "codemode": true,
        "protocol": "auto",
        "pool": false
      },
      "docs": {
        "type": "remote",
        "url": "https://docs.example.com/mcp",
        "headers": { "X-Client": "opencode" },
        "oauth": { "scope": "read", "client_id": "opencode" },
        "codemode": true,
        "pool": true
      }
    }
  },
  "plugins": [
    "@acme/opencode-audit",
    { "package": "@acme/opencode-policy", "options": { "level": "strict" } },
    "./local-plugins/hello.ts",
    "-some-auto-discovered-plugin"
  ]
}
```

- None of the three MCP `timeout` fields has a built-in default; when unset, runtime defaults are `startup` 30 seconds, `catalog` 30 seconds, `execution` 12 hours (10 minutes for calls attached to an existing session). Remote servers default `pool` to `true` and local to `false`; `codemode` defaults to `true`.
- `oauth: false` turns off OAuth for a remote server; `identity` can use a company identity instead; `disabled: true` disables a single server. For tool, prompt, skill, and instruction injection and the connection lifecycle see [MCP](open:extend-02-plugins-mcp).
- Plugin sources: npm packages, `file://` or relative paths, auto-discovery under `plugin/`; `{ package, options }` passes `ctx.options` to the plugin; a string starting with `-` removes an auto-discovered plugin of the same name. `opencode.provider.opencode` and `opencode.config.policy` are guarded and cannot be removed.
:::

## 8. Tool Environment and Client Behavior

:::card Formatting and LSP
- With no `formatter` config, no formatter is enabled; `true` enables built-in formatters whose tools are installed.
- The object form overrides by name; `$FILE` in `command` is replaced by the written file path.
- `lsp` has similar fields to formatter; in v2.6.7 the core LSP runtime is still a TODO.
:::

:::card Environment and client behavior
- `worktree.directory` resolves relative to the primary checkout and supports `~/`.
- `watcher.ignore` is appended to the Location watcher's ignore list.
- `enterprise.url` configures the enterprise sharing service.
- `share` remains in the schema, but v2.6.x core no longer consumes it.
:::

:::detail Tool environment and client example
```jsonc
{
  "shell": "/bin/zsh",
  "formatter": {
    "prettier": { "disabled": true },
    "oxfmt": {
      "command": ["oxfmt", "$FILE"],
      "extensions": [".ts", ".tsx"],
      "environment": { "NODE_ENV": "development" }
    }
  },
  "lsp": { "typescript": { "disabled": true } },
  "snapshots": true,
  "worktree": { "directory": "../worktrees" },
  "watcher": { "ignore": ["**/dist/**", "**/.next/**"] },
  "update": "notify",
  "share": "manual",
  "automations": true,
  "enterprise": { "url": "https://share.corp.example" }
}
```

- With no `formatter` config, no formatter is enabled; `true` enables every built-in formatter whose tool is installed; the object form overrides by name (`$FILE` in `command` is replaced by the written file's path, `disabled: true` disables a built-in formatter). A boolean value in a lower-priority document resets every earlier setting for the same key.
- `lsp` has `command` / `extensions` / `env` / `initialization` similar to formatter; in v2.6.7 core the LSP runtime still exists as a TODO, and the config aligns with future and client-side capabilities.
- `worktree.directory` resolves relative to the project's primary checkout and supports `~/`; `watcher.ignore` is appended to the Location watcher's ignore list.
- `enterprise.url` configures the enterprise sharing service; `share` (`manual` / `auto` / `disabled`) remains in the schema, but v2.6.x core no longer consumes it (the `session.share` keybind is marked "session sharing was removed").
:::

## 9. Experimental Switches and Flags

:::card Common Flags
- Common switches include `full_codemode`, `compaction_jobs`, `codemode_repl`, `mcp_apps`, and `rich_media`.
- `compaction_jobs` makes compaction checkpoints include the subagent and background-job list.
:::

:::card Must-name and never-available flags
- opt-in-only (off by default on every build; must be named): `todo`, `codemode_wait`, `env_secrets`, `model_speeds`, `idle_compaction`.
- localOnly (never available in release builds): `opencode_api`.
:::

:::card Flag precedence and effect
- Environment variables beat config: `OPENCODE_FLAGS=all` or a comma-separated list with `-` to disable.
- `experimental.all_flags: true` is equivalent to `all`; an explicit per-flag setting wins.
- Toggling a flag reloads dependent modules without a restart.
- Setting `video_generate` / `image_generate` to `false` disables the matching generation tool.
:::

:::detail Experimental switches and Flags example
```jsonc
{
  "experimental": {
    "all_flags": false,
    "full_codemode": true,
    "compaction_jobs": true,
    "todo": true,
    "env_secrets": true,
    "subagent_depth": 3,
    "location_idle_timeout": "2 hours",
    "video_generate": { "model": "provider/video-model", "duration": 8 },
    "image_generate": true
  }
}
```

- Common flags: `full_codemode` (full Code Mode), `compaction_jobs` (compaction checkpoints include the subagent and background-job list), `codemode_repl`, `codemode_shell_timeout`, `codemode_agents`, `subagent_join`, `project_overlay`, `home_memory`, `sqlite_fts`, `machines`, `mcp_apps`, `portkey`, `bifrost`, `rich_media`.
- **opt-in-only** (off by default on every build; must be named): `todo`, `codemode_wait`, `env_secrets`, `model_speeds`, `idle_compaction`. **localOnly** (never available in release builds): `opencode_api`.
- Environment variables take precedence over config: `OPENCODE_FLAGS=all` (everything except opt-in-only), `OPENCODE_FLAGS=full_codemode,todo,-rich_media` (comma-separated, `-` prefix turns one off); `experimental.all_flags: true` is equivalent to `all`, but an explicit per-flag setting takes precedence over `all_flags`.
- Toggling a flag reloads dependent modules (for example `full_codemode` triggers `agent.reload()`) without a restart; setting `experimental.video_generate` / `image_generate` to `false` disables the matching generation tool, and the object form sets the default model and duration.
:::

## 10. Common Pitfalls and Debugging Checklist

:::card Most common config pitfalls
- A missing `{env:TOKEN}` variable becomes an empty string without error, so config "seems not to take effect".
- Permission rules are last-match-wins: broad rules first, specific rules after.
- `agents.x.instructions` in `opencode.json` is ignored; use `system` or top-level `instructions`.
- `system` replaces the default prompt entirely rather than appending; `formatter` does nothing when unset.
:::

:::card Troubleshooting and debugging
- Custom agent missing from the subagent list: check `mode`, `hidden`, and `permission.assert`.
- Model window changes not affecting compaction: check resolved `limit.context` / `limit.input` and cap plugins.
- Use `opencode debug config` and `opencode debug agents` to inspect effective config and agents.
- Managed `policies` are evaluated first; a project `disabled` cannot lift a policy.
:::

:::detail Common pitfalls and debugging table
> This section only covers config-related pitfalls; for symptom-driven cross-module troubleshooting steps (logs, service, models, permissions, compaction, MCP, API and upgrades) see [Troubleshooting](open:reference-06-troubleshooting).

| Symptom | Cause and fix |
| --- | --- |
| Wrote `{env:TOKEN}` but the config "seems not to take effect" | A missing environment variable becomes an empty string without error; check the variable name or save credentials via `/connect` |
| Permission rules do not behave as expected | Rules are **last-match-wins**; put broad rules first and specific rules after, and top-level `permissions` are appended after agent rules |
| `agents.x.instructions` in `opencode.json` is ignored | The JSON agent schema has no `instructions` field; use `system` (replaces entirely), top-level `instructions` files, or `agent.transform` in a plugin |
| A custom agent's prompt "lost the default rules" | The body / `system` replaces the default system prompt entirely; to only add constraints use `instructions` or instruction files |
| A custom agent does not appear in the subagent list | Check whether `mode` is `subagent` / `all`, whether `hidden` is `true`, and whether `permission.assert("subagent", …)` rejects it |
| Changed a model window but compaction did not change | Auto-compaction reads the resolved `limit.context` / `limit.input`, and the Claude / OpenAI cap plugins may rewrite them again by sign-in method; see [Caching and Provider Adaptation](open:11-caching-providers) |
| Formatting never runs | With `formatter` unset no formatter is enabled; set `formatter: true` or declare a `command` by name |
| Need to see the final effective config entries | Use `opencode debug config` to list loaded document and directory entries with paths, and `opencode debug agents` to list every current agent; normalization diagnostics go to the service log |
| A project sets `disabled: true` but an organization policy still bans a provider | Managed `policies` are evaluated first and cannot be overridden by projects; `disabled` only removes a definition and does not lift a policy |
:::

## 11. Source Index

:::detail Source locations
- Schema: `packages/schema/src/config.ts`, `packages/schema/src/config/*.ts`, `packages/schema/src/{agent,permission,provider,model,mcp}.ts`
- Config observers: `packages/core/src/config/plugin/{agent,command,skill,instruction,provider,identity,mcp,formatter,observers,reference}.ts`
- Values and defaults: `core/plugin/agent.ts`, `core/plugin/plan.ts`, `core/agent.ts`, `core/permission.ts`, `core/permission/policy.ts`, `core/session/compaction.ts`, `core/tool-output.ts`, `core/image.ts`, `core/formatter.ts`, `core/websearch.ts`
- Example source: `packages/core/script/wellknown-server.ts` (reference config for providers, permissions, policies, and MCP)
:::
