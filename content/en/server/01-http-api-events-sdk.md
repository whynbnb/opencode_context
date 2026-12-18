---
level: advanced
minutes: 7
summary: Layered dependencies, HttpApi protocol, OpenAPI/client generation, authentication, and SSE event streams.
tags: [Server, Protocol, SDK, SSE, authentication]
questions:
  - What are the dependency relationships among Server, Protocol, Client, and SDK?
  - How many endpoints does the HTTP API have, and how is client code generated?
  - What are the semantics and limits of the /api/event event stream?
  - How does the local server authenticate, and how do clients discover it?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# HTTP API, Event Streams, and SDK

> Corresponding source: `AGENTS.md` (dependency direction rules), `packages/protocol/src/{api,client,groups/*}.ts`, `packages/protocol/script/generate-openapi.ts`, `packages/server/src/{routes,handlers.ts,event-feed,auth,pairing,api}.ts`, `packages/client/src/*`, `packages/sdk/src/index.ts`, `packages/util/src/effect`, `packages/cli/src/commands/commands.ts`

The server is the single source of truth for OpenCode 2.x: all clients (TUI, Desktop, CLI, Web, plugin SDK) interact with the core through the same HTTP/SSE API. The protocol is defined once with Effect's `HttpApi` using Schemas, and the OpenAPI document plus clients in multiple languages are generated from it, avoiding drift from hand-written endpoints.

## 1. Layering and Dependency Direction

The root `AGENTS.md` specifies strict package dependency direction:

```text
Schema
  ├─▶ Protocol ─┐
  └─▶ Core ─────┼─▶ Server
                │
Client runtime code depends only on Schema + Protocol (never on Core / Server)
SDK combines Client, Core, Server (for embedding and all-in-one use)
```

- **Protocol** only describes HTTP endpoint shapes (paths, parameters, request/response Schemas, errors) and middleware placeholders; it does not depend on Core's service implementations.
- **Server** replaces Protocol's middleware with concrete Location / SessionLocation / Authorization implementations and injects Core's service graph (that long chain of `*node` in `createRoutes`).
- **Client** (`@opencode/client`) generates two sets of APIs — Promise and Effect — from the same `ClientApi`, plus Solid bindings, service discovery, and RPC wrappers.
- **SDK** (`@opencode/sdk`) exports `OpenCode`, `Tool`, `ClientError`, and event types, letting external programs use the server as a library or call the client directly.

After changing the public Protocol/Server HttpApi, you must run `bun run generate` in `packages/client` to synchronously generate the TS and Rust client files (do not hand-edit generated files).

## 2. One Definition, Many Generations

`protocol/src/api.ts` composes 33 `HttpApiGroup`s with `HttpApi.make("server")`: `session`, `message`, `permission`, `agent`, `model`, `provider`, `config`, `mcp`, `plugin`, `command`, `skill`, `fs`, `shell`, `pty`, `worktree`, `vcs`, `project`, `event`, `experimental`, etc.; the v2.6.4 `openapi.json` contains **175 paths and 217 operations** (of which 79 are under `/api/experimental`), the same counts as v2.6.0.

- **OpenAPI generation**: `protocol/script/generate-openapi.ts` calls `OpenApi.fromApi(ClientApi)`, tidies parameter descriptions and stabilizes field order, then writes `packages/protocol/openapi.json` with prettier; `bun run check:generated` checks in CI whether it is stale.
- **Client generation**: `httpapi-codegen` generates `packages/client/src/promise/generated`, `effect/generated`, the Rust types and client in `cli-rs`, and the operations and type definitions in `plugin`, etc., from `ClientApi`. Experimental routes are uniformly placed in the `client.experimental.*` namespace; old paths keep `deprecatedClientPaths` aliases until the next minor version.
- **Naming conventions**: operation IDs look like `session.prompt`, `permission.request.list`, `event.subscribe`; HTTP paths are uniformly under `/api/...`, session-level routes use middleware to validate Location and Session ownership (`sessionLocationMiddleware`), and Location-level routes specify the directory via a deep query parameter `location[directory]` (a few endpoints have a regular `directory` query parameter instead).
- **Debug entry point**: the CLI's `opencode api <operation | method path>` can send requests directly to a running server (with `--data`, `--header`, `--param`), with docs from OpenAPI; when Code Mode has the `opencode_api` flag enabled, scripts can also call the same API in-process with `fetch("opencode:///api/...")` (authentication is attached automatically, and calls are validated equivalently to `opencode api`).

## 3. Authentication, Pairing, and Local Service Discovery

- **Service password**: `ServerAuth`'s config is `{ password?, username: "opencode" }`; setting a password requires HTTP Basic authentication, and password comparison hashes with SHA-256 first and then uses `timingSafeEqual` to guard against timing side channels. The password can come from `service.json` in the config directory (written by `opencode service set password`) or from an environment variable.
- **Session cookie / file ticket**: paired session cookies are signed with an HMAC derived from the password and are valid for 400 days (the RFC 6265bis upper bound); rotating the password invalidates all of them; media file URLs use short-lived tickets with a separate key (`FILE_TICKET_TTL_SECONDS = 3600`) bound to the specific file path and cannot be used as session credentials.
- **Pairing code**: `ServerPairing.issue()` generates a 16-byte random code, cached with a 5-minute TTL and consumed once, used for a browser/desktop/another machine to securely obtain a long-lived session.
- **Remote access and policy**: the `experimental.server.pair` policy can disable pairing, paired devices, cross-machine connections, and remote tunnels; `remote-access.ts` / `browser-tunnel.ts` manage tunnels and browser streams.
- **Service discovery**: after the local server starts, it writes `{ id, version, url, pid, password? }` to `service.json` in the XDG state directory (`~/.local/state/opencode/service.json`, overridable via `XDG_STATE_HOME`; the `latest` / `dev` / `beta` / `next` channels use `service.json`, other channels use `service-<channel>.json`); `Client.Service.discover / ensure / stop` use this to find or start the service, verify version compatibility, and handle restart/shutdown (wait up to 10 seconds after SIGTERM, then leave 1.5 seconds to flush logs).
- **Middleware**: besides authentication there are `schema-error` (normalizes Schema decode errors into API errors), `defect-response` (unified response for unexpected exceptions), CORS (allows local/Web clients and exposes `etag` and `vary`), `request-tracing` (records the request target and redacts credentials in URL queries), `request-site`, etc.
- **HTTP cache validation** (`middleware/etag.ts`, v2.6.4): buffered JSON `GET` / `HEAD` responses (≤ 2 MiB) for `/api/config`, `/api/config/shell`, `/api/model`, `/api/provider`, `/api/agent`, `/api/skill`, `/api/project` and `/api/location` get a weak `ETag: W/"<sha256-base64url>"`, `Cache-Control: no-cache` and `Vary: Accept-Encoding, Authorization, X-OpenCode-Directory`; a matching `If-None-Match` returns 304, and 304 skips compression.

## 4. `/api/event`: The SSE Event Stream

`event-feed.ts` encodes public events from the bus as Server-Sent Events:

```text
GET /api/event?types=session.message.updated,permission.asked
Accept: text/event-stream

event frame format: data: {"id":"…","type":"…","created":…,"location":…,"data":{…}}\n\n
sent first after connection is established: { "type": "server.connected", "data": { "stream": "<random stream id>" } }
```

- **Subscription scope**: without `types`, all public events are received (`EventManifest.ServerDefinitions` + plugin `rpc.*` events + `server.connected`); with `types`, only the specified types are received (the initial `server.connected` is still sent). `Space.Event` is sent only to streams subscribed by space, bypasses the bus, and is not visible to plugins.
- **Backpressure and semantics**: each subscriber has a dropping queue with capacity `SubscriberCapacity = 4096`; when the queue overflows, that subscription fails with `SubscriberOverflowError` and disconnects. The event stream is a **volatile** contract: events during a disconnect are not replayed (clients needing resumable streams should re-fetch REST state or use a persisted event table).
- **Stream compression** (v2.6.4): only when the client **explicitly** accepts `gzip` (not `*` or `br` alone) does the 200 event stream of `GET /api/event` compress frame by frame with gzip level 6 + `Z_SYNC_FLUSH`, preserving `Cache-Control: no-transform` and appending `Vary: Accept-Encoding`.
- **Connection keep-alive** (v2.6.4): the local HTTP server sets `keepAliveTimeout = 60s` and `headersTimeout = 65s` (previously the runtime default of 5s); clients retry stale `GET` / `HEAD` connections that see EOF.
- **Extensions**: `EventFeed.Extension.open(streamID, send)` allows injecting events into a given stream; if extension encoding fails, only that event is dropped without affecting the main flow, and if extension `open` fails, its scope is closed and logged.
- **Event sources**: Core's `Bus` carries both persistent events (allocating an aggregate seq and projecting in the same transaction; when the server enables `events.persist`, it also writes payload rows to the `event` table, see [Event Streams and Projections](open:session-01-event-store)) and transient events (notifications only, such as streaming deltas, `permission.asked/replied`, `session.usage.updated`); `EventManifest` determines which events are externally visible, and only a few config/directory change events are written to the log.

## 5. Typical Shape of a Server Handler

Taking permission as an example (`server/src/handlers/permission.ts`), a handler is `HttpApiBuilder.group(Api, "server.permission", handlers => …)`: it reads Core services such as `Permission.Service` and `Session.Service`, invokes domain methods, and maps domain results and tagged errors into protocol responses through `response()` / `locationErrors`. All handlers — session, message, model, MCP, plugin, and so on — follow the same pattern: **the HTTP layer only does parameter parsing, ownership validation, and error mapping; all business rules live in Core services**, so CLI, TUI, desktop, tests, and plugins get exactly the same semantics.

## 6. Relationship Between Event Streams and Clients

On startup, clients subscribe to `/api/event` to receive real-time updates such as permission requests, session state, and message deltas, then use REST to fetch complete data. Understanding the public event list of `Bus` (`packages/schema/src/event-manifest.ts`) is key to diagnosing "UI state out of sync": persistent events determine history, while transient events are only responsible for notifications. Other client forms (TUI, Desktop, CLI, automation) are covered in the next chapter, [Clients, Automation, and Runtime Forms](open:server-02-clients-automation-runtime).

## 7. Source Index

- Corresponding source: `AGENTS.md`, `packages/protocol/src/{api,client,groups/*}.ts`, `packages/protocol/script/generate-openapi.ts`, `packages/server/src/{routes,handlers.ts,event-feed,auth,pairing,api}.ts`, `packages/client/src/*`, `packages/sdk/src/index.ts`, `packages/util/src/effect`, `packages/cli/src/commands/commands.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.4, commit `a448ad5c1c`)
