---
level: 进阶
minutes: 10
summary: HTTP API and SDK reference: the 33 HttpApiGroups and common paths, auth and call entry points, minimal examples for @opencode/client and @opencode/sdk.
tags: [HTTP API, OpenAPI, SDK, Client, SSE]
questions:
  - How many paths and operations does the HTTP API have, and which prefixes hold the common endpoints?
  - How is the local service authenticated, and what is the debugging call entry point?
  - How do I send requests or create sessions with @opencode/client or @opencode/sdk?
  - How are OpenAPI and every language client generated from one definition?
source: OpenCode v2.6.7 (adc7011828)
---
# HTTP API and SDK Reference

:::detail Scope and source
> Reference source: OpenCode v2.6.7 (`adc7011828`). The authoritative definition lives in `packages/protocol/src/api.ts` and `packages/protocol/openapi.json`; client generation and usage are in `packages/client` and `packages/sdk`.
:::

## 1. Groups and Scale

:::card Scale numbers
- `HttpApi.make("server")` composes **33 `HttpApiGroup`s**.
- `openapi.json` contains **175 paths and 217 operations**.
- **79 paths sit under `/api/experimental`** (101 operations); pairing also adds `/auth/connect/{code}`.
:::

:::card Operation ids and compatibility
- Operation ids use `group.action`, such as `session.prompt` and `model.list`.
- Experimental routes live under the `experimental.*` namespace.
- Old paths keep `deprecatedClientPaths` aliases until the next minor version.
:::

:::card The 33 group tags
- Cover groups such as `session`, `permission`, `model`, `provider`, `config`, `pty` and `event`.
- Also include `integration`, `credential`, `mcp`, `plugin`, `worktree`, `debug` and `experimental`.
- Some logical groups (such as message endpoints) fall under the `session` tag.
:::

:::detail Scale and tag list
- `HttpApi.make("server")` composes **33 `HttpApiGroup`s**; `openapi.json` contains **175 paths and 217 operations**, of which **79 paths sit under `/api/experimental`** (101 operations under that prefix); the rest start with `/api/...` (pairing also adds `/auth/connect/{code}`).
- Operation ids use `group.action`, such as `session.prompt`, `permission.request.list`, `model.list`, `config.get`, `event.subscribe`; experimental routes live under the `experimental.*` namespace, and old paths keep `deprecatedClientPaths` aliases until the next minor version.
- The 33 OpenAPI tags (matching source `HttpApiGroup`s): `session`, `permission`, `integration`, `persistentPty`, `mcp`, `generate`, `pty`, `filesystem`, `vcs`, `credential`, `shell`, `plugin`, `worktree`, `server`, `debug`, `config`, `location`, `agent`, `model`, `voice`, `provider`, `project`, `websearch`, `form`, `command`, `skill`, `rpc`, `event`, `reference`, `migration`, `usage`, `flag`, `experimental` (some logical groups such as message endpoints fall under the `session` tag).
:::

## 2. Common Route Domains

:::card Sessions and events
- `/api/session`: list, create, get, remove, fork, switch agent/model, prompt, command, shell, compact and more.
- `/api/permission/...`, `/api/form`, `/api/event`: permissions, forms and the SSE event stream.
:::

:::card Models and config
- `/api/model`, `/api/provider`, `/api/agent`, `/api/config`.
- Representative operations: `model.list`, `provider.list`, `agent.list`, `config.get`.
:::

:::card Files and terminals
- `/api/fs`, `/api/shell`, `/api/pty`, `/api/vcs`, `/api/worktree`.
- Cover file read/list/find, shell creation, PTY updates, version control and worktree creation.
:::

:::card Integrations, debug and experimental
- `/api/integration`, `/api/credential`, `/api/mcp`, `/api/plugin` manage integrations and extensions.
- `/api/info`, `/api/pair`, `/api/debug` cover server and debugging endpoints.
- `/api/experimental/...` holds stats, persistent terminals, context usage, generation and other experimental capabilities.
:::

:::card Middleware and cache
- Session-level routes check Location and session ownership; location-level routes pick the directory via `location[directory]`.
- `/api/config`, `/api/model` and others carry weak `ETag` and `no-cache`; matching `If-None-Match` returns 304.
:::

:::detail Full route domain table and notes
| Domain | Typical path prefix | Representative operations |
| --- | --- | --- |
| Sessions and messages | `/api/session`, `/api/session/{sessionID}/...` | `session.list` / `session.create` / `session.get` / `session.remove` / `session.update` / `session.fork` / `session.switchAgent` / `session.switchModel` / `session.prompt` / `session.command` / `session.shell` / `session.compact` / `session.revert.*` / `session.context` / `session.diff` / `session.inbox.*` / `session.interrupt` / `session.view` |
| Permissions, forms and events | `/api/permission/...`, `/api/session/{sessionID}/permission`, `/api/form`, `/api/event` | `permission.request.list`, `permission.saved.list`, `session.permission.reply`, `event.subscribe` (SSE event stream) |
| Models and providers | `/api/model`, `/api/provider`, `/api/agent`, `/api/config` | `model.list`, `model.default`, `provider.list`, `provider.get`, `agent.list`, `config.get`, `config.shells` |
| Files, terminals and VCS | `/api/fs`, `/api/shell`, `/api/pty`, `/api/vcs`, `/api/worktree` | `fs.read` / `fs.list` / `fs.find`, `shell.create` / `shell.remove`, `pty.create` / `pty.update` (with `/api/pty/:ptyID/connect-token` and WebSocket `/api/pty/:ptyID/connect`), `vcs.status` / `vcs.diff` / `vcs.init`, `worktree.create`; persistent PTY lives under `/api/experimental/persistent-pty/*`, see [PTY and Persistent Terminals](open:server-03-pty) |
| Integrations, credentials and extensions | `/api/integration`, `/api/credential`, `/api/mcp`, `/api/plugin` | `integration.list` / `integration.connect.*`, `credential.create` / `credential.remove`, `mcp.list`, `plugin.list` / `plugin.check` / `plugin.update`, `plugin.gui` (since v2.6.6 supports `include=files` and `revision` conditional GUI file bundles) |
| Server and debugging | `/api/info`, `/api/pair`, `/auth/connect/{code}`, `/api/debug` | `server.info`, `server.pair`, `server.connect`, `debug.heapDump`, `debug.location.list` |
| Experimental capabilities | `/api/experimental/...` | stats and import/export, persistent terminals, session context usage (`experimental.session.contextUsage`), MCP CRUD and connect, config update, generation (text/image/speech), voice sessions, usage limits and more |

- **Route middleware**: session-level routes check Location and session ownership through `sessionLocationMiddleware`; location-level routes pick the directory through the deep query parameter `location[directory]` (a few endpoints use a plain `directory` parameter).
- **Cache validation** (v2.6.4): buffered JSON `GET/HEAD` (≤ 2 MiB) for `/api/config`, `/api/config/shell`, `/api/model`, `/api/provider`, `/api/agent`, `/api/skill`, `/api/project`, `/api/location` and others carry a weak `ETag` and `Cache-Control: no-cache`, and matching `If-None-Match` returns 304. See [HTTP API, Event Stream and SDK](open:server-01-http-api-events-sdk).
:::

## 3. Auth and Call Entry Points

:::card Service discovery
- The local service writes `{ id, version, url, pid, password? }` into `service.json` in the state directory.
- It defaults to `~/.local/state/opencode/service.json`.
- `--server <url>` can point at a remote or manually started service.
:::

:::card Password and auth
- Setting a password requires HTTP Basic with username fixed to `opencode`.
- The password comes from `service.json`, `OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD` or `opencode service set password`.
- Media URLs use a 1-hour ticket; pairing cookies are invalidated when the password rotates.
:::

:::card Debugging and in-process calls
- `opencode api` calls the service directly by operation id or `METHOD path`.
- With the `opencode_api` flag, Code Mode can call the same API via `fetch("opencode:///api/...")`.
- In-process calls attach auth automatically and validate paths like `opencode api`.
:::

:::detail Service discovery, auth and CLI examples
- **Service discovery**: the local service writes `{ id, version, url, pid, password? }` into the state directory's `service.json` (default `~/.local/state/opencode/service.json`) for clients to locate it; `--server <url>` can point at a remote or manually started service.
- **Password and Basic auth**: setting a service password requires HTTP Basic (username fixed to `opencode`, password from `service.json`, `OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD`, or `opencode service set password`); media file URLs use a separate short-lived ticket (1 hour). Pairing session cookies are signed with a password-derived key, so rotating the password invalidates them.
- **CLI debugging entry**:

```bash
# Call by OpenAPI operation id (have opencode serve or the background service running first)
opencode api server.info
opencode api session.list --param location[directory]=/workspace
opencode api session.create --data '{"location":{"directory":"/workspace"}}'
opencode api GET /api/model --header 'Accept: application/json'
```

- **In-process calls from Code Mode**: with the `opencode_api` flag enabled (available in local or dev builds), Code Mode scripts can call the same API with `fetch("opencode:///api/...")`; auth is attached automatically and paths are validated the same way as `opencode api`.
:::

## 4. SDK and Embedded Host

:::card @opencode/client
- A zero-Effect generated Promise + fetch client covering every HTTP group.
- `@opencode/client/effect` is the Effect client.
- Create a client with `OpenCode.make({ baseUrl, ... })`.
:::

:::card @opencode/sdk
- In-process host: runs the full HTTP router in memory, opening no port and adding no hop.
- The Promise API uses the same values, errors, request options and streams as `@opencode/client`.
- The default database is in memory; passing `database.path` recovers sessions after restart.
:::

:::card Plugins and options
- SDK plugins can be passed in `OpenCode.create({ plugins: [...] })` or registered later.
- `instances` selects per-session plugin instances for sessions in the same directory.
- `ClientOptions` is `{ baseUrl, fetch?, headers? }`; per-request options accept `signal`, `headers` and `onActivity`.
:::

:::detail SDK examples and option notes
**`@opencode/client` (Promise + fetch)**: a zero-Effect generated client covering every HTTP group; `@opencode/client/effect` is the Effect client. Common entry points:

```ts
import { OpenCode } from "@opencode/client"

const client = OpenCode.make({
  baseUrl: "http://127.0.0.1:4096",
  // With a service password: headers: { Authorization: `Basic ${btoa("opencode:" + password)}` }
})
const info = await client.server.info()
const models = await client.model.list()
// Event stream: client.event.subscribe(...) (AsyncIterable)
```

**`@opencode/sdk` (in-process host)**: executes the complete HTTP router assembled by Server in memory, opening no port and adding no network hop; the Promise API uses the same values, errors, request options and `AsyncIterable` streams as `@opencode/client`. `@opencode/sdk/effect` offers the Effect-native API and `@opencode/sdk/workerd` targets Durable Object entry points.

```ts
import { OpenCode } from "@opencode/sdk"

await using opencode = await OpenCode.create({
  // The default database is in memory; pass a persistent path to recover sessions after restart
  database: { path: "./sessions.db" },
})

const session = await opencode.sessions.create({
  location: { directory: "/workspace" },
})
await opencode.sessions.prompt({ sessionID: session.id, text: "Review the changes" })
```

- **SDK plugins**: pass imported Promise plugins in `OpenCode.create({ plugins: [plugin] })` or register them later with `await opencode.plugin(plugin)`; `instances` selects per-session plugin instances within the same directory by session metadata (see `packages/sdk/README.md`).
- **Client options**: `ClientOptions` is `{ baseUrl, fetch?, headers? }`; per-request options accept `signal`, `headers` and `onActivity` (called for every SSE chunk and keepalive comment). `OpenCode.make()` from `@opencode/client` returns the Promise client, with `client.rpc` and `client.event` as extensions.
:::

## 5. Generation Pipeline and Consistency

:::card Single source of truth
- The concrete Server `HttpApi` is defined once in the protocol layer.
- OpenAPI docs and all code generation derive from it.
- `httpapi-codegen` generates clients, Rust types and plugin type declarations.
:::

:::card Consistency checks
- `check:generated` regenerates and checks `git diff --exit-code` to prevent drifts.
- The Effect runtime imports a Protocol-projected client-local definition with equivalence tests.
- OpenAPI path/operation counts (175 / 217) are release regression signals.
:::

:::detail Generation pipeline and consistency notes
- **Single source of truth**: the concrete Server `HttpApi` is defined in `packages/protocol/src/api.ts`; OpenAPI docs and code generation all derive from it. `httpapi-codegen` generates the `@opencode/client` Promise/Effect clients, the `cli-rs` Rust types and client, and `@opencode/plugin` operations and type declarations.
- **Generation equivalence checks**: the client package's `check:generated` regenerates and runs `git diff --exit-code` to prevent committed-output drift; the Effect runtime imports a client-local projection built from Protocol with equivalence tests guarding against transport drift.
- **OpenAPI counts are regression signals**: the path/operation counts (175 / 217) in `packages/protocol/openapi.json` are tracked per tag in the Release Diffs module, see [Release Diffs](open:versions-01-overview).
:::

## 6. Source Index

:::detail Source locations
- API definitions and errors: `packages/protocol/src/api.ts`, `packages/protocol/src/groups/*`, `packages/protocol/src/errors.ts`, `packages/protocol/openapi.json`
- Generators: `packages/httpapi-codegen/*`, `packages/protocol/script/*`
- Clients: `packages/client/src/promise/*`, `packages/client/src/effect/*`, `packages/client/src/promise/generated/*`
- Embedded host: `packages/sdk/src/*`, `packages/sdk/README.md`
- CLI call entry: `packages/cli/src/commands/handlers/api.ts`, `packages/cli/src/services/server-connection.ts`
:::
