---
level: 进阶
minutes: 14
summary: Getting started with extension development: minimal runnable plugin, Effect plugin, transform domains and hook callback reference, custom tool and Provider package examples, and calling the local service via HTTP/client/SDK with debugging and testing.
tags: [Extensions, Plugins, Development, Examples, Hooks, Tools, Provider, SDK]
questions:
  - How do I write a minimal runnable plugin, get it loaded, hot-reloaded and disposed?
  - How do the Promise and Effect plugin APIs look, and what transform domains and hook callback fields are available?
  - How do I register a custom tool and reuse or wrap a Provider access package?
  - How do I call or test extensions with the CLI, curl, @opencode/client and the embedded @opencode/sdk?
source: OpenCode v2.6.7 (adc7011828)
---
# Extension Development: Runnable Examples and API Reference

:::detail Scope and source
> Reference source: OpenCode v2.6.7 (`adc7011828`). Plugin API docs and implementation live in `packages/plugin/README.md`, `packages/plugin/src/{README.md,effect/README.md}`, `packages/plugin/src/promise/*` and `packages/plugin/src/effect/*`; tool schema in `packages/schema/src/tool.ts`; SDK/client in `packages/sdk/README.md` and `packages/client/README.md`. For background read [Plugin Extensions and MCP](open:extend-02-plugins-mcp) first.
:::

## 1. Minimal Runnable Plugin (Promise API)

:::card Placement and auto-loading
- Place the file at the project's `.opencode/plugin/echo-tool.ts` or under `plugin/` in the global config directory.
- OpenCode discovers and hot-reloads it automatically.
:::

:::card Plugin entry convention
- Default-export `Plugin.define({ id, setup })`.
- `setup` may return a sync or async cleanup function invoked on unload or replace.
:::

:::card What the example does
- Uses `ctx.tool.transform` to register the `echo` tool with `codemode: false`.
- Uses `ctx.session.hook("context")` to tweak a tool description after request assembly.
:::

:::card Options and reload
- `ctx.options` comes from `{ package, options }` in config.
- Reload is per domain (e.g. `ctx.agent.reload()`, `ctx.tool.reload()`); there is no unified `ctx.plugin.reload()`.
:::

:::detail Full Promise plugin example and key points
Place this file at `.opencode/plugin/echo-tool.ts` in the project (or under `plugin/` in the global config directory); OpenCode discovers and hot-reloads it automatically:

```ts
import { Schema } from "effect"
import { Plugin } from "@opencode/plugin"

export default Plugin.define({
  id: "echo-tool",
  setup: async (ctx) => {
    await ctx.tool.transform((tools) => {
      tools.add({
        name: "echo",
        description: "Echo the given text back to the model.",
        input: Schema.Struct({ text: Schema.String }),
        output: Schema.Struct({ text: Schema.String }),
        options: { codemode: false },
        execute: async ({ text }) => ({ output: { text }, content: text }),
      })
    })

    const registration = await ctx.session.hook("context", (event) => {
      const read = event.tools.read
      if (read) read.description = `${read.description}\nPrefer narrow line ranges.`
    })

    // setup may return a sync or async cleanup function invoked on unload/replace
    return async () => {
      await registration.dispose()
    }
  },
})
```

- **`ctx.options`** is the config object passed via `{ "package": "...", "options": {...} }` in `opencode.jsonc`; local source plugins can be loaded via relative paths, `file://`, or a directory with `package.json`.
- **Reloading** is per domain: `ctx.agent.reload()`, `ctx.tool.reload()`, `ctx.provider.reload()`, `ctx.model.reload()`, `ctx.skill.reload()`, etc., rerunning every transform after the data source captured by a transform changes.
- A default export (`export default`) is the loader entry convention; a plugin object is `{ id, setup }` (Promise) or `{ id, effect }` (Effect).
:::

## 2. Effect Plugins and Equivalent Form

:::card Effect entry
- The entry point is `@opencode/plugin/effect` with `Plugin.define({ id, effect })`.
- Registered resources are owned by the plugin scope and removed automatically when it closes.
:::

:::card Style differences
- The Promise version uses `await` with sync or `async` callbacks; the Effect version uses `yield*` with callbacks returning `Effect`.
- Both expose the same domain objects and `reload` mechanisms.
:::

:::detail Effect plugin example and comparison
The same capabilities have a native Effect version at `@opencode/plugin/effect`; registrations are owned by the plugin scope and removed when it closes:

```ts
import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"

export default Plugin.define({
  id: "cost-guard",
  effect: Effect.fn(function* (ctx) {
    yield* ctx.model.transform((editor) => {
      editor
        .list()
        .filter((model) => model.cost.some((tier) => tier.output > 20))
        .forEach((model) => editor.remove(model.providerID, model.id))
    })

    yield* ctx.session.hook("retry", (event) =>
      Effect.sync(() => {
        if (event.attempt >= 2) event.decision = { retry: false }
      }),
    )
  }),
})
```

- The Promise version awaits domain methods with sync or `async` callbacks; the Effect version `yield*`s them and callbacks return `Effect`, composed with `Effect.fn` / `Effect.sync` / `Effect.gen`.
- Both expose the same domains (`agent`, `command`, `integration`, `mcp`, `model`, `provider`, `reference`, `skill`, `tool`, `vcs`, `websearch`, `session`, `permission`, `shell`, `aisdk`, `push`, `storage`, `event`, etc.) and `reload` mechanisms.
:::

## 3. Loading, Configuration and Hot Reload

:::card Sources and config declaration
- Auto-discovery finds `.ts` / `.js` files or subdirectories under each config directory's `plugin/` and `plugins/`.
- Declare package names, `file://`, relative paths, or `{ package, options }` in `opencode.jsonc`'s `plugins`; a `-` prefix removes a discovered plugin.
:::

:::card CLI management
- `opencode plugin add <package>`, `list [--builtin]`, `check [target]`, `update [target]`, `remove <package>`.
- Built-in `plugin/*.ts` and `plugin/provider/*.ts` are ready references.
:::

:::card Policy and cache
- Discovery happens before configuration; the `plugin.use` policy can reject a target.
- Missing npm packages auto-install into the user cache directory.
:::

:::card Hot reload and namespacing
- A changed local source digest triggers watcher reload with a new source version; `awaitActivation` waits for activation.
- With the watcher disabled, use `opencode reload` or restart the service.
- Plugin ids must be unique; on an `instances`/host id collision the host keeps the id.
:::

:::detail Loading sources, configuration and hot reload details
| Source | Form / location |
| --- | --- |
| Auto-discovery | `.ts` / `.js` files or subdirectories under each config directory's `.opencode/plugin/` and `.opencode/plugins/` (and the same directories in the global config directory). |
| Config declaration | `"plugins": ["pkg-name", "file:///path/plugin.ts", "./local-plugin"]` in `opencode.jsonc`, or `{ "package": "...", "options": { ... } }`; a string starting with `-` removes an already-discovered plugin of the same name. |
| CLI management | `opencode plugin add <package>` (writes to global config), `opencode plugin list [--builtin]`, `opencode plugin check [target]`, `opencode plugin update [target]`, `opencode plugin remove <package>`. |
| Built-in examples | `packages/core/src/plugin/*.ts` and `plugin/provider/*.ts` are ready references using `define({ id, effect })` (most can be disabled or overridden, except those in the `guarded` set). |

- **Loading order**: discover first, then configure; organization policy `plugin.use` can reject a target; missing npm packages are auto-installed into `~/.cache/opencode/npm/<cacheKey>/<generation>/node_modules`.
- **Hot reload**: when the local plugin source digest changes, the watcher reloads it with a new source version; the session entry `Plugin.Service.awaitActivation` waits for plugin activation before reading commands/skills/hooks/model catalog. With `OPENCODE_DISABLE_FILEWATCHER` set, use `opencode reload` or restart the service.
- **Namespacing**: plugin ids must be unique; when an `instances` plugin id collides with a host plugin id, the host keeps its id and blocks capability acquisition for the session instance (see [HTTP API and SDK Reference](open:reference-04-http-api)).
:::

## 4. Transform Domains and Hook Callback Reference

:::card Transform entry
- `ctx.<domain>.transform(editor => …)` uses a synchronous editor applied in registration order.
- The editor is synchronous, so load async data before registering a transform.
:::

:::card Common transform domains
- `agent`, `tool`, `model`, `provider` provide list/get/add/update/remove-style methods.
- `command` / `skill` / `mcp` and `integration` / `reference` / `websearch` / `vcs` / `worktree` register or modify their definitions.
:::

:::card Runtime hooks
- `ctx.<domain>.hook(name, cb)` runs serially in registration order and returns a `Registration` with `dispose()`.
- `session.context` can edit system / messages / tools / options (check tools first).
- `session.prompt` / `session.compaction` / `session.retry` cover queueing, compaction result, and retry decisions.
:::

:::card Permission, shell and other hooks
- `tool.execute.before` is the only hook that can fail; `after` observes results or errors.
- `permission.evaluate` rewrites allow/ask/deny and message; `shell.create.before` edits process params and env.
- `aisdk.sdk` / `aisdk.language` replace model construction; `push.send` edits or drops notifications.
:::

:::card Other context capabilities
- `ctx.storage` is a plugin-namespaced KV (get/set/remove/scan).
- `ctx.event.subscribe` returns a public event stream filterable by `types`.
- `ctx.permission` and `ctx.session` expose permission requests and session lifecycle methods.
:::

:::detail Transform domain table, hook callback table and context capabilities
**Transform domains (`ctx.<domain>.transform(editor => …)`, synchronous editor, applied in registration order)**:

| Domain | Common editor methods / purpose |
| --- | --- |
| `agent` | `list()` / `get(id)` / `update(id, fn)` / `remove(id)` / `default(id)`; edit agent description, `mode`, `hidden`, prompts, etc. |
| `tool` | `list()` / `get(id)` / `add(info)` / `update(id, fn)` / `remove(id)` / `namespace(ns)`; custom tools and trimming the tool table. |
| `model` | `list(providerID?)` / `get(providerID, modelID)` / `update(providerID, modelID, fn)` / `remove(providerID, modelID)` / `default.get()/set()`; restrict candidate models by price, capability or policy. |
| `provider` | `list()` / `get(providerID)` / `add({ info, models, sourceConnection? })` / `update(providerID, fn)` / `remove(providerID)`; `models.set/update/remove`; edit provider metadata and model catalog. |
| `command` / `skill` | `command`: `add(definition)` etc.; `skill`: `list/get/add/update/remove`. |
| `mcp` | `list()` / `get(name)` / `update(name, fn)` / `remove(name)`. |
| `integration` / `reference` / `websearch` / `vcs` / `worktree` | Register/modify integration methods, external reference sources, search providers, VCS and worktree definitions. |

**Runtime hooks (`ctx.<domain>.hook(name, cb)`, called serially in registration order; returns a `Registration` with `dispose()`)**:

| Domain / hook | Callback event fields (mutable parts noted in **bold**) | Notes |
| --- | --- | --- |
| `session.context` | `sessionID`, `model`, `agent`, `system`, `messages`, `tools` (`Record<name, { description, input }>`), `options` | After request assembly, before dispatch; may edit system / messages / tools / options (**never** assume a tool exists — check first). |
| `session.prompt` | `sessionID`, `messageID`, `prompt`, `metadata?`, `delivery` | Before a message is queued (while assembling the queue item); may edit prompt, metadata, delivery. |
| `session.compaction` / `session.generate` / `session.title` | Corresponding context and request fields; setting `result` on `compaction` skips model summarization; setting `result` on `title` supplies the title directly. | Auxiliary request and compaction-construction hooks (`kind` distinguishes `primary` / `compaction` / `title` / `generate`). |
| `session.retry` | `sessionID`, `agent`, `model`, `error`, `attempt`, `decision` (`{ retry: boolean, delay?: number }`) | Retry decision; e.g. `{ retry: false }` when `attempt >= 3`. |
| `session.experimental.model.resolve` / `session.model.request` / `session.http.request` / `session.http.response` | Respectively carry `model`, `baseURL`/`headers`, `request`/`response` and other mutable fields; `kind` marks the request purpose (since v2.6.5 `provider()` adds `User-Agent`/`x-opencode-project`/`x-opencode-client` and reuses this hook for stateless `Generate.text` / Code Mode `llm()`, whose scope only has `sessionID/agent/model/kind:"generate"`) | Change model route before resolution, rewrite HTTP requests/responses (experimental). |
| `session.experimental.step` / `session.experimental.idle` / `session.fork` | `step` has `first` and `messages`; `idle` has `sessionID` and `background` list; `fork` has `sessionID` | Observation/injection points (`step` messages enter the step as user messages; `idle` can call `ctx.session.synthetic(...)` to continue). |
| `session.experimental.ws.*` | `url` / `headers` / `frame` | WebSocket handshake and frame rewrites (experimental). |
| `tool.execute.before` / `tool.execute.after` | `tool`, `info?`, `codemode`, `sessionID`, `agent`, `messageID`, `id`, `input`; `after` also has `status` and `result` / `error` | `before` is the only hook that can fail (throwing `Tool.Error` rejects; may change tool name and input); `after` observes results/errors. |
| `permission.evaluate` | `sessionID`, `agent?`, `action`, `resources`, `metadata?`, `source?`, **`effect`**, **`message?`** | After permission evaluation and before prompting, rewrite allow/ask/deny and message. |
| `shell.create.before` | **`command`**, **`cwd`**, **`timeout`**, **`shell`**, **`env`** | Before creating a shell process, edit parameters and environment. |
| `aisdk.sdk` / `aisdk.language` | `model`, `package`, `options`, mutable `sdk` / `language` | Replace AISDK-compatible model construction (`sdk` may override `event.sdk`). |
| `push.send` | `id`, `type`, `sessionID`, `directory`, `time`, `attention`, `data`, `title`, `body`, `skip` | Edit or drop phone notifications before sending (`skip = true`). |

- **Other context capabilities**: `ctx.storage` is a plugin-namespaced KV (`get` / `set` / `remove` / `scan`); `ctx.event.subscribe(options?)` returns an iterable public event stream (filterable by `types`); `ctx.permission.list/get/reply/assert` queries or requests permissions; `ctx.session` also exposes `list/create/get/remove/switchAgent/switchModel/prompt/generate/command/compact/synthetic/interrupt/update/move/context/form`.
:::

## 5. Custom Tools (Tool.Info)

:::card Tool definition fields
- Required: `name`, `description`, `input` (Schema or JSON Schema), `execute`.
- Optional: `output`, `freeform`, and `options` (`namespace`, `permission`, `codemode`).
:::

:::card ToolContext capabilities
- Provides `sessionID`, `agent`, `messageID`, `id`, `signal`, and `progress(update)`.
- Optional `codemode`, `automation`, and `tool.call(name, input)` (reuses validation, hooks, and permission rules).
:::

:::card Return value and content
- Returns `{ output?, content?, metadata? }`.
- `content` can be a string or an array of text/file parts.
:::

:::card Permissions and failures
- Tool calls go through the permission engine (`options.permission` names the action; unmatched defaults to `ask`).
- Results pass `ToolOutput` truncation and the media budget before entering context.
- Throwing `Tool.Error` reports an expected failure to the model; ordinary exceptions are defects.
:::

:::detail Tool definition, example and execution context
Tool definition fields (`packages/schema/src/tool.ts`): `name`, `description`, `input` (Schema or JSON Schema), `execute`, optional `output`, `freeform`, `options` (`namespace`, `permission`, `codemode` boolean or `{ pinned, idempotent, description, input, output }`).

```ts
import { Schema } from "effect"

await ctx.tool.transform((tools) => {
  tools.add({
    name: "word_count",
    description: "Count words in the given text.",
    input: Schema.Struct({ text: Schema.String }),
    output: Schema.Struct({ count: Schema.Number }),
    options: { permission: "word_count", codemode: { pinned: false } },
    execute: async ({ text }, context) => {
      context.progress({ count: text.split(/\s+/).filter(Boolean).length })
      const count = text.split(/\s+/).filter(Boolean).length
      return { output: { count }, content: `Word count: ${count}`, metadata: { count } }
    },
  })
})
```

- **Context of `execute(input, context)` (Promise `ToolContext`)**: `sessionID`, `agent`, `messageID`, `id`, `signal` (cooperative stop: reading it opts into stopping what the tool returns), `progress(update)`, optional `codemode`, `automation`, and `tool.call(name, input)` (call another registered tool from inside a tool with the same input validation, execute hooks and permission rules).
- **Return value**: `{ output?, content?, metadata? }`; `content` may be a string or `[{ type: "text", text }, { type: "file", uri, mime, name? }]`.
- **Permissions**: tool calls still go through the permission engine (`options.permission` names the permission action; unmatched defaults to `ask`); results still go through `ToolOutput` truncation and the media budget before entering context (see [Tool Registration, Execution and Snapshots](open:tools-01-tool-registry)).
- **Failures**: throwing `Tool.Error` (`{ message, metadata?, error? }`) reports an expected failure as a tool error to the model; ordinary exceptions are treated as defects.
:::

## 6. Custom Providers and Models

:::card Prefer a compatible gateway
- Reuse the built-in `@opencode/ai/providers/openai-compatible` with config only, no code.
- Gateways needing extra headers/body use `settings.headers` / `settings.body`.
:::

:::card Writing a provider package
- For a new protocol or custom auth, point `providers.<id>.package` to a built-in entry, `file://` module, or npm package.
- The entry exports `model(modelID, settings)` returning a `@opencode/ai` `LanguageModel`.
- `settings` is flat `{ baseURL?, headers?, body?, apiKey?, ... }`.
:::

:::card Model overrides and filtering
- Capabilities, window, pricing, and variant overlays go in `providers.<id>.models.<modelID>` or top-level `model`.
- Filter or block models via `ctx.model.transform` or the `provider.use` policy.
:::

:::detail Config example, provider package example and key points
**Preferred: configure an OpenAI-compatible gateway** (reuse built-in package `@opencode/ai/providers/openai-compatible`, no code needed; gateways needing extra headers/body use `settings.headers` / `settings.body`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "model": "example-primary/example-chat",
  "providers": {
    "example-primary": {
      "name": "Example Primary",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "https://models.example.com/v1",
        "apiKey": "{env:EXAMPLE_TOKEN}"
      },
      "models": {
        "example-chat": {
          "name": "Example Chat",
          "capabilities": { "tools": true, "input": ["text", "image"], "output": ["text"] },
          "limit": { "context": 128000, "output": 16000 }
        }
      }
    }
  }
}
```

**When a new protocol or custom auth is needed: write a provider access package**. `providers.<id>.package` can be a built-in entry, a `file://` module or an npm package; its entry exports `model(modelID, settings)` returning a `@opencode/ai` `LanguageModel`; `settings` is flat `{ baseURL?, headers?, body?, apiKey?, ... }` (other keys become request options passed to the protocol). Shortest form for a preset wrapping a built-in package:

```ts
// my-provider.ts —— loaded as providers.myProvider.package (file:// or npm package)
import { model as deepseek, type Settings } from "@opencode/ai/providers/deepseek"

export function model(modelID: string, settings: Settings) {
  return deepseek(modelID, {
    ...settings,
    baseURL: settings.baseURL ?? "https://api.deepseek.com/v1",
  })
}
export type { Settings }
```

- Writing a new protocol from scratch requires implementing the `@opencode/ai` `LanguageModel` (see `packages/ai/src/providers/deepseek.ts` and `protocols/*`); for image/audio and other media subpaths, provide entries following the `model.image` / `transcription` conventions.
- Model capabilities, window, pricing and variant overlays go in `providers.<id>.models.<modelID>` or top-level `model`; filter/block models via `ctx.model.transform` or the `provider.use` policy (see [Providers and Model Resolution](open:model-01-providers-models-auth) and [Configuration Recipes](open:config-02-examples)).
:::

## 7. Calling the Running Service: CLI, HTTP, client and SDK

:::card CLI connectivity first
- Use `opencode api server.info`, `session.list`, `session.create`, etc.
- `opencode api` discovers the background service through `service.json` and attaches auth automatically.
:::

:::card Direct HTTP (curl)
- The service listens on `127.0.0.1` by default; get the address from `opencode service status` or `service.json`.
- Basic username is fixed to `opencode`; the password comes from `service.json` or `OPENCODE_PASSWORD`.
:::

:::card @opencode/client
- Promise + fetch style: `OpenCode.make({ baseUrl, headers })`.
- Call `server.info()`, `session.create()`, and subscribe to events (`event.subscribe`).
:::

:::card Embedded @opencode/sdk
- Runs in-process without listening on a port; pass plugins directly via `OpenCode.create({ plugins: [plugin] })`.
- `database` may point to a file or be omitted (in-memory default), ideal for tests and embedded hosts.
:::

:::detail CLI, curl, client and SDK call examples
- **CLI (verify connectivity first)**: `opencode api server.info`, `opencode api session.list --param location[directory]=/workspace`, `opencode api session.create --data '{"location":{"directory":"/workspace"}}'`; `opencode api` discovers the background service through `service.json` and attaches auth automatically (see [HTTP API and SDK Reference](open:reference-04-http-api)).
- **Direct HTTP (curl)**: the service listens on `127.0.0.1` by default; get the address from `opencode service status` or `service.json` in the state directory; Basic username is fixed to `opencode` and the password is `service.json`'s `password` or your configured `OPENCODE_PASSWORD`:

```bash
URL="$(opencode service status)"     # e.g. http://127.0.0.1:49374; prints stopped when not running
PW="$(python3 -c 'import json;print(json.load(open("'"$HOME"'/.local/state/opencode/service.json"))["password"])')"
curl -s -u "opencode:$PW" "$URL/api/info"
```

- **`@opencode/client` (Promise + fetch)**:

```ts
import { OpenCode } from "@opencode/client"

const client = OpenCode.make({
  baseUrl: "http://127.0.0.1:49374",
  headers: { Authorization: `Basic ${btoa(`opencode:${password}`)}` },
})
const info = await client.server.info()
const session = await client.session.create({ location: { directory: "/workspace" } })

const controller = new AbortController()
for await (const event of client.event.subscribe({ signal: controller.signal })) {
  console.log(event.type)
  if (event.type === "session.idle") controller.abort()
}
```

- **Embedded `@opencode/sdk` (in-process, no listening port)**: pass plugin definitions in `plugins: [plugin]` to verify them inside a test/embedded host without starting the background service:

```ts
import { OpenCode } from "@opencode/sdk"
import plugin from "./.opencode/plugin/echo-tool"

await using opencode = await OpenCode.create({
  database: { path: "./sessions.db" }, // omitted => in-memory database
  plugins: [plugin],
})
const session = await opencode.sessions.create({ location: { directory: process.cwd() } })
await opencode.sessions.prompt({ sessionID: session.id, text: "Use echo with text hello" })
```
:::

## 8. Debugging, Hot Reload and Embedded Testing

:::card Inspect loading results
- `opencode plugin list` (with `--builtin` to include built-ins) shows loaded plugins.
- `opencode debug config` confirms `plugins`; `opencode debug agents` confirms transform effects.
- Load failures are written to `<data>/log/`; `OPENCODE_LOG_LEVEL=DEBUG` adds detail.
:::

:::card Hot reload and manual reload
- Editing local plugin files triggers watcher reload.
- After non-local data changes or with the watcher disabled, use `opencode reload`, `opencode service restart`, or `ctx.<domain>.reload()`.
:::

:::card Embedded testing
- Use `OpenCode.create({ plugins: [plugin] })` to create sessions, send prompts, and assert tool behavior in one script.
- The SDK exposes the same values, errors, and `AsyncIterable` event streams as `@opencode/client`.
:::

:::card Debugging hooks
- Temporarily log inside hook callbacks.
- `effect` versions/subpaths are provided by the host; do not bundle a second copy.
- Import public entry points of `@opencode/plugin` rather than deep internal modules.
:::

:::detail Debugging, reload and embedded testing details
- **Inspect loading**: `opencode plugin list` (`--builtin` includes built-ins), `opencode debug config` (confirm the `plugins` entry took effect), `opencode debug agents` (confirm transformed agents/descriptions); load failures are written to the service log `<data>/log/` (`OPENCODE_LOG_LEVEL=DEBUG` for more detail).
- **Hot reload and manual reload**: editing local plugin files triggers watcher reload; after changing non-local data or with watcher disabled, use `opencode reload`, `opencode service restart`, or call `ctx.<domain>.reload()` inside the plugin to rerun transforms.
- **Embedded testing**: as in §7's `OpenCode.create({ plugins: [plugin] })`, create sessions, send prompts and assert tool behaviour in one script; the SDK exposes the same values, errors and `AsyncIterable` event streams as `@opencode/client`.
- **Debugging hooks**: temporarily log inside hook callbacks; remember that `effect` versions/subpaths are provided by the host and should not be bundled a second time; import public entry points of `@opencode/plugin` rather than deep internal modules.
:::

## 9. Common Pitfalls

:::card Effect version conflicts
- Declare `effect` as a `peerDependency`; do not bundle it.
- The host provides only public subpaths; private paths such as `effect/internal/*` fail to load.
- Depend on the Effect major matching the target OpenCode release; do not mix with Effect 3.
:::

:::card Plugin ids and async callbacks
- On an `instances`/host id collision the host keeps its id and the session instance cannot acquire capabilities; use unique prefixed ids.
- Transform editor callbacks are synchronous; load async data before registering a transform or calling `reload()`.
:::

:::card Tool and output assumptions
- `event.tools` in `session.context` may be trimmed by model/permissions/Flags; check before mutating.
- Tool returns are still truncated by `ToolOutput` (2000 lines / 50 KiB, head and tail halves) and written to disk.
- Never put secrets in `content` or `metadata`; environment-secret redaction only covers injected `env_secrets`.
:::

:::card Permissions and isolation
- `--auto` approves every permission not explicitly denied; write clear rules when user confirmation is needed.
- Plugins have no sandbox and run in the same process as OpenCode; load only trusted plugins and constrain sources with `plugin.use`.
:::

:::detail Common pitfalls in full
- **`effect` version/instance conflicts**: declare `effect` as a `peerDependency` (do not bundle it); the host only provides public Effect subpaths, so private imports such as `effect/internal/*` fail to load; depend on the Effect major matching the target OpenCode release (do not mix with Effect 3).
- **Plugin id collisions**: when an `instances` plugin id collides with a host `plugins` entry, the host keeps its id and the session instance cannot acquire capabilities; use unique prefixed ids (e.g. `myorg.echo-tool`).
- **Async work inside transform callbacks**: editor callbacks are synchronous; load async data before registering a transform or calling `reload()`.
- **Assuming tools exist**: `event.tools` in `session.context` may be trimmed by model/permissions/Flags; check before mutating.
- **Oversized or sensitive tool output**: tool returns are still truncated by `ToolOutput` (2000 lines / 50 KiB, head and tail halves) and written to disk; never put secrets in custom tool `content` or `metadata` (environment-secret redaction only covers injected `env_secrets`).
- **Treating `--auto` as a convenience switch**: `--auto` approves every permission not explicitly denied; when an extension needs user confirmation, write clear rules instead of relying on `--auto` (see [Trust Boundaries and Access Control](open:security-01-trust-boundaries)).
- **Plugins have no sandbox**: plugins run in the same process as OpenCode with your user's file and network access; load only trusted plugins and constrain sources with `plugin.use` in organizations.
:::

## 10. Source Index

:::detail Source locations
- Plugin interfaces and examples: `packages/plugin/README.md`, `packages/plugin/src/README.md`, `packages/plugin/src/effect/README.md`, `packages/plugin/src/promise/*`, `packages/plugin/src/effect/*`
- Plugin host and loading: `packages/core/src/plugin.ts`, `plugin/{host,module,service,source-directory}.ts`, `config/plugin/source.ts`, `packages/cli/src/commands/handlers/plugin/*`
- Tool definitions and execution: `packages/schema/src/tool.ts`, `packages/plugin/src/promise/tool.ts`, `packages/core/src/tool/*`
- Provider packages: `packages/ai/src/provider.ts`, `provider-package.ts`, `providers/*`, `packages/core/src/model.ts`, `model-resolver.ts`
- Client and SDK: `packages/client/src/promise/*`, `packages/client/README.md`, `packages/sdk/src/*`, `packages/sdk/README.md`
:::
