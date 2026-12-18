---
level: 进阶
minutes: 11
summary: Trust boundaries and access control overview: local service auth, pairing and remote access, CORS, remote machines, tool permissions, secrets/credential redaction, plugin/MCP trust boundaries and a hardening checklist.
tags: [Security, Trust boundaries, Auth, Pairing, Permissions, Secrets]
questions:
  - Where does the local background service listen by default and how is it authenticated? How long do passwords, session cookies, media tickets and pairing codes live?
  - Which switches and policies govern remote access, paired devices and remote machines?
  - Which boundaries are enforced by the permission engine, and where do we rely on user judgement (e.g. --auto, plugins and MCP)?
  - How are secrets, credentials and config protected or redacted on disk and in outputs?
source: OpenCode v2.6.4 (a448ad5c1c)
---
# Trust Boundaries and Access Control

> Reference source: OpenCode v2.6.4 (`a448ad5c1c`). This chapter strings the security mechanisms scattered across server, tools, session and config modules into one trust-boundary map, linking back to the original chapters for details; data at rest and privacy are in the next chapter [Data at Rest and Privacy](open:security-02-data-privacy).

## 1. Assets and Trust-Boundary Overview

| Boundary | One side | Other side | Main controls |
| --- | --- | --- | --- |
| Local HTTP service | TUI / Desktop / CLI / SDK clients | `opencode serve --service` background service | Listens on `127.0.0.1` by default; Basic auth + session cookie / media tickets; CORS allowlist |
| Remote and pairing | Browser, phone, another device | Local service (possibly exposed via tunnel) | One-time pairing code from `opencode pair`; `--remote` requires explicit consent; `experimental.server.pair` policy can disable everything |
| Remote machines | Local machine (home) | Worker machines joined by a join string | Join string carries the home Ed25519 public key and one-time join secret; link handshake proves itself, never reuses the server password |
| Model tool calls | Model's tool requests | Local files / Shell / network | Permission engine (allow / ask / deny), external directory boundary, secret redaction and organization policies |
| Extension processes | Plugins and MCP servers | OpenCode process and your environment | Plugins run in-process, npm auto-install executes code; `plugin.use` / `mcp.use` policies can reject; MCP OAuth credentials go to the credential table |
| Outbound data | Assembled context | Model Provider / MCP / WebSearch | Received only by the Provider, MCP and search service you chose; `OTEL_*` telemetry is off by default (exports only when configured) |

- In one line: **network boundaries rely on loopback by default + password + one-time pairing + policies; tool boundaries rely on permission rules + organization policies; extension boundaries rely on explicit trust and policy denial; model output itself is not trusted.**

## 2. Local Service Auth

| Item | Mechanism |
| --- | --- |
| Default listen | Background service and `serve` default to host `127.0.0.1`; the background service default port is derived per channel (`latest`/`dev`/`beta`/`next` use `49374`, `local` uses `49375`, other channels hash into 10000–59999), while `serve` uses config or an OS-assigned port when unspecified; override with `service set hostname/port` or `serve --hostname/--port`. |
| Service password | The service always has a password: service mode takes `service.json`'s `password` or generates 32 random base64url bytes; foreground/standalone takes `OPENCODE_PASSWORD` (legacy `OPENCODE_SERVER_PASSWORD`) or generates one. `opencode service set password` stores it in config; `--stdio` deletes password variables from the inherited environment. |
| Basic auth | Username is fixed to `opencode`; the server compares SHA-256 digests with `timingSafeEqual` to avoid timing side channels; unauthenticated requests get 401 `UnauthorizedError`. |
| Service discovery file | `service.json` (or `service-<channel>.json`) in the state directory holds `url`, `pid`, `password?` and is written with mode `0600`; possessing it is equivalent to holding local service credentials, so treat it as sensitive. |
| Paired sessions | Browsers/devices exchange a one-time pairing code for a session cookie; the cookie is HMAC-SHA256 signed with a password-derived key, `Max-Age` 400 days (RFC 6265bis cap); **rotating the password immediately revokes all paired sessions and media tickets**. |
| Pairing code | `ServerPairing.issue()` creates a 16-byte random code cached with TTL **5 minutes** and single use; `opencode pair` prints one-time links (`--remote` uses the remote tunnel, `--url` picks an external address). |
| Media and file tickets | Media URLs cannot carry headers, so they use a separate key-signed ticket bound to the exact path with TTL **3600 seconds**; it cannot act as a session credential and is revoked by password rotation too. |
| WebSocket upgrade tickets | PTY, persistent PTY, MCP client and browser stream tunnel upgrades pass the `authorization` middleware with dedicated one-time, short-lived tickets rather than putting the password in the URL. |

- Middleware order and auth exemptions live in `packages/server/src/middleware/authorization.ts`; tunnel/machine WebSocket handshakes verify their own tickets or keys inside their handlers.
- **Tokens and redirects**: the `auth_token` query parameter and the Basic header are both parsed as credentials; the logging middleware redacts request targets so credentials in queries do not reach logs (see [Auth and Local Service Discovery](open:server-01-http-api-events-sdk)).

## 3. Remote Access, Pairing and Remote Machines

- **LAN exposure**: `opencode service set hostname 0.0.0.0` (or `serve --hostname`) makes the service listen on all interfaces; when `opencode pair` sees a loopback address it suggests `ssh -L` port forwarding or explicitly setting hostname. Set a service password before non-loopback exposure, and pair rather than sharing the password directly.
- **Remote tunnel**: `opencode pair --remote` exposes the service through OpenTunnel; the first time requires interactive confirmation or explicit `-y/--yes` in non-interactive environments; the warning states “will expose your server to the internet; traffic is end-to-end encrypted; access still requires your server password”. The route subdomain is random and unguessable (the certificate is a wildcard, so a random route keeps the address unenumerable); the `remote.route` stored in `service.json` is as sensitive as the password and hidden by safe `service get` output.
- **Policy master switch**: when a policy action `experimental.server.pair` is `deny`, `pair` / remote access fails before the consent prompt or tunnel provisioning; the server `RemoteAccess` middleware returns 403 to non-loopback requests and paired-session requests, and prevents the tunnel from starting.
- **Remote machines**: `opencode machine add <name>` prints a one-time join string (prefix `ocjoin_`) carrying the home's Ed25519 public key, optional reach/expiry and a first-contact join secret; the worker link is encrypted (Noise handshake with periodic rekey), and its handshake proves a paired key or valid join secret — it **never carries or accepts the server password**. The home's private identity key lives at `<state>/machine/home-key`; once lost/corrupted it is never replaced automatically (the error stresses every paired machine trusts this key). The `experimental.machines` feature is experimental and requires `OPENCODE_FLAGS=machines` or config enablement; `opencode pair --remote` and machine access are both bound by server auth and policy.
- Related mechanics: service discovery and pairing in [Auth and Local Service Discovery](open:server-01-http-api-events-sdk); machines/terminals/automation in [Clients, Automation and Runtime](open:server-02-clients-automation-runtime).

## 4. Browser and CORS Boundary

- **Allowed origins by default**: `http://localhost:*`, `http://127.0.0.1:*`, `oc://renderer*`, `tauri://localhost`, `http(s)://tauri.localhost`, HTTPS subdomains of `*.opencode.ai`, and same-Host origins; other origins must be added via `serve --cors <origin>` (repeatable) or service config `cors`.
- **CORS headers**: middleware exposes `etag` and `vary` for browser cache validation (weak ETag/304 since v2.6.4); CORS only controls whether a browser may read cross-origin responses — **it never replaces authentication**.
- **WebSocket cross-site protection**: upgrade handlers for PTY, MCP, browser tunnel and others check Origin (`isAllowedRequestOrigin`) and rely on dedicated tickets; the custom header forces a preflight, preventing cross-site pages from opening terminals directly.

## 5. Tool Permissions and Approvals

Full evaluation and data structures are in [Shell and Permission Engine](open:tools-02-shell-permissions); the points that make or break the security boundary are:

- **Never allow by default**: with no matching rule the default effect is `ask`; when the agent is unknown it degrades to deny-all; merging multiple resources yields deny if any is deny.
- **Last match wins**: layering is defaults → agent permissions → session permissions (top-level `permissions` are appended after agent rules); put specific tightening rules later.
- **Saved grants only relax asks**: `always` only turns `ask` into `allow` and can never override `deny`; URLs with wildcards/credentials are not saved as patterns, and web URLs save only the origin and `origin/*`.
- **Organization policies go first and cannot be overridden**: managed `policies` evaluate before everything; `tool.use` deny blocks calls outright; `experimental.tool.auto: deny` forces asking every time; `experimental.permission.save: deny` turns off saving/replaying grants; `provider.use` / `mcp.use` / `plugin.use` / `skill.use` / `integration.*` / `websearch.use` act per resource.
- **Unparseable Shell commands**: never guessed; if any `shell` deny rule exists they are rejected (`UnverifiableError`), otherwise they request `external_directory: *` plus the raw command and **can never be remembered by “Allow always”**.
- **External and protected directories**: access outside the project asks `external_directory` first; scanning home skips system/private folders (Documents/Downloads/Desktop etc. on macOS; AppData/OneDrive etc. on Windows).
- **Unattended (automation)**: with nobody present, `ask` must be explicitly allowed by `Unattended` rules or it is rejected with “nobody can approve”; `metadata.required` requests are rejected outright when unattended.
- **Risk of `--auto`**: `--auto` (hidden aliases `--yolo`, `--dangerously-skip-permissions`) approves every permission **not explicitly denied**, including external directories, file writes, command execution and network requests; it does not bypass `deny` rules or organization policies. Use only in isolated environments, trusted tasks or sandboxes.
- **Plugins can rewrite evaluation**: the `permission.evaluate` hook can change effect/message before asking; that is a trusted-plugin capability, see the next section.

## 6. Secrets, Credentials and Redaction

| Data | Storage and protection |
| --- | --- |
| Provider / Integration credentials | SQLite `credential` table (`value` is JSON text: key, OAuth refresh/access, external reference); the database file is tightened to `0600` on open; OAuth refresh is serialized with a cross-process lock; one active credential per integration; switching model or credential makes old native compaction checkpoints non-replayable. |
| Identity | An OIDC/OAuth identity shareable across integrations; credentials belong to the identity's integration, so switching identity is switching credentials. |
| Environment secrets (`env_secrets` flag) | Write-only storage in the `env_secret` table; APIs return summaries only and never record values; reserved names (`PATH`, `HOME`, `LD_PRELOAD`, `OPENCODE_SESSION_ID`, `OPENCODE_PASSWORD`, `OPENCODE_FLAGS`, `OPENCODE_CONFIG`, etc.) cannot be stored; injected into Shell environments at runtime (project overrides global) and a cached regex replaces secrets of length ≥6 and their base64 / URL-encoded variants in output with `[REDACTED:<NAME>]`, covering active and recently rotated/removed secrets. |
| Secrets in config files | Prefer `/connect` or `{env:VAR}` over plaintext in `opencode.jsonc`; note a missing `{env:VAR}` becomes an empty string without error. `opencode debug config` redacts by field name (api_key / secret / password / token / authorization / cookie / credential / private_key) and credential-bearing URLs to `***`, and is never used for real requests. |
| Service password and remote route | `service.json` is written with `0600` in the state directory and includes the service password; safe `service get` output hides the remote route. |
| Machine identity key | `<state>/machine/home-key` (32-byte Ed25519 seed); never reconstructed if lost, so do not leak it with data directories. |
| Exports | `opencode auth export` **prints credential JSON including secrets in plaintext**; `opencode session export --sanitize` redacts transcripts and file data; `opencode debug heap-dump` is a memory snapshot containing runtime data and must be handled as sensitive. |

- Logs go to a local file by default; **OTLP telemetry is explicit opt-in**: logs/traces are exported only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (optionally `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_RESOURCE_ATTRIBUTES`), and an initialization failure falls back to local logging.

## 7. Trust Boundaries for Extensions and External Content

- **Plugins = fully trusted code**: plugins run in the OpenCode process and can register transforms on Agent/tool/Provider/model registries, hook requests and tools, and read/write plugin-scoped KV; plugins auto-installed from npm or Git execute package code, and local plugin directories are hot-reloaded by a watcher. Install only trusted plugins; organizations can reject targets with `plugin.use`; `opencode.provider.opencode` and `opencode.config.policy` are in the guarded set and removal does not unload them.
- **MCP servers**: local MCP servers are child processes started as your user; remote MCP servers receive tool arguments and call context; tool results and MCP instructions enter the model context and can influence model behaviour. MCP OAuth credentials live in the global credential table tied to an integration; `mcp.use` / `integration.*` policies constrain usage.
- **Prompts and external content are not permission boundaries**: `AGENTS.md`, instruction files, `SKILL.md`, MCP instructions, web pages and tool output may contain adversarial content (prompt injection); whether files are read, commands run or external directories accessed is decided by the permission engine and organization policies, not by the model — so do not turn `deny` into `allow` to “make tasks smoother”.
- **Code Mode and local API**: `opencode_api` is a localOnly flag (local/dev builds only); when on, Code Mode scripts can `fetch("opencode:///api/...")` against the in-process service with the same validation and permissions as `opencode api`; ordinary Code Mode tool calls obey permission rules too, but Code Mode is not a separate OS sandbox.
- **What model Providers receive**: each request sends the assembled system, instructions, history messages, tool results and media to the chosen Provider (see [Request Anatomy](open:02-request-assembly)); choosing a Provider means handing it that context — for sensitive content use a controlled gateway/local model or trim the context.

## 8. Hardening Checklist

- Keep the service on `127.0.0.1`; before LAN/remote exposure set a service password, prefer `ssh -L` forwarding or `pair --remote` with one-time pairing, never share the password directly; organizations can disable remote pairing and tunnels with an `experimental.server.pair: deny` policy.
- Use `--auto` / `--yolo` sparingly; write explicit `deny` rules for sensitive commands, directories, Providers and MCP, and push non-overridable baselines through managed `policies`.
- Store credentials with `/connect`, `{env:VAR}` or (with `env_secrets` enabled) the write-only secret store; periodically inspect saved credentials and grants via `opencode auth list` / APIs; rotate a leaked password (which revokes all paired sessions and media tickets).
- Install only trusted plugins and MCP servers; constrain sources with `plugin.use`, `mcp.use`, `integration.connect`, `provider.use` policies.
- Treat `data/`, `state/service*.json`, `state/machine/home-key` and `config/` as sensitive directories; sanitize logs/config debug output/heap snapshots/session exports before sharing; make sure `OTEL_EXPORTER_OTLP_ENDPOINT` is unset unless external telemetry is truly wanted.

## 9. Source Index

- Auth and pairing: `packages/server/src/auth.ts`, `packages/server/src/middleware/authorization.ts`, `packages/server/src/cors.ts`, `packages/server/src/remote-access.ts`, `packages/cli/src/services/service-config.ts`, `packages/cli/src/commands/handlers/pair.ts`, `packages/cli/src/services/remote-tunnel.ts`
- Permissions and policies: `packages/core/src/permission.ts`, `packages/core/src/permission/*`, `packages/core/src/managed-policy.ts`, `packages/core/src/shell/permissions.ts`
- Secrets and credentials: `packages/core/src/credential.ts`, `packages/core/src/integration.ts`, `packages/core/src/env-secret.ts`, `packages/core/src/env-secret/redact.ts`, `packages/cli/src/commands/handlers/debug/redact.ts`
- Machine links: `packages/core/src/machine/{identity,join,link,noise,mux}.ts`, `packages/server/src/handlers/machine.ts`
- Extensions and telemetry: `packages/core/src/plugin/*`, `packages/plugin/src/effect/plugin.ts`, `packages/util/src/observability/{logging,otlp}.ts`
