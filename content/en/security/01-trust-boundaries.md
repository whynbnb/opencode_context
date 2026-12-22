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
source: OpenCode v2.6.7 (adc7011828)
---
# Trust Boundaries and Access Control

:::detail Scope and source
> Reference source: OpenCode v2.6.7 (`adc7011828`). This chapter strings the security mechanisms scattered across server, tools, session and config modules into one trust-boundary map, linking back to the original chapters for details; data at rest and privacy are in the next chapter [Data at Rest and Privacy](open:security-02-data-privacy).
:::

## 1. Assets and Trust-Boundary Overview

:::card Local service and remote access
- The local HTTP service listens on loopback by default, protected by Basic auth, session cookies / media tickets and a CORS allowlist.
- Remote access needs one-time `pair`; `--remote` requires explicit consent and the `experimental.server.pair` policy can disable everything.
- Remote machines prove themselves with a join string carrying the home Ed25519 public key and one-time join secret, never reusing the server password.
:::

:::card Tools and extension boundaries
- Model tool calls go through the permission engine (allow / ask / deny), external-directory boundary, secret redaction and organization policies.
- Plugins run in-process and npm auto-install executes code; `plugin.use` / `mcp.use` policies can reject them.
- MCP OAuth credentials go to the credential table.
:::

:::card Outbound data egress
- The assembled context is sent to the model Provider, MCP and search services you choose.
- `OTEL_*` telemetry is off by default and exports only when configured explicitly.
:::

:::card One-line conclusion
- Network boundaries rely on loopback by default + password + one-time pairing + policies.
- Tool boundaries rely on permission rules + organization policies; extension boundaries rely on explicit trust and policy denial.
- Model output itself is not trusted.
:::

:::detail Trust-boundary overview table
| Boundary | One side | Other side | Main controls |
| --- | --- | --- | --- |
| Local HTTP service | TUI / Desktop / CLI / SDK clients | `opencode serve --service` background service | Listens on `127.0.0.1` by default; Basic auth + session cookie / media tickets; CORS allowlist |
| Remote and pairing | Browser, phone, another device | Local service (possibly exposed via tunnel) | One-time pairing code from `opencode pair`; `--remote` requires explicit consent; `experimental.server.pair` policy can disable everything |
| Remote machines | Local machine (home) | Worker machines joined by a join string | Join string carries the home Ed25519 public key and one-time join secret; link handshake proves itself, never reuses the server password |
| Model tool calls | Model's tool requests | Local files / Shell / network | Permission engine (allow / ask / deny), external directory boundary, secret redaction and organization policies |
| Extension processes | Plugins and MCP servers | OpenCode process and your environment | Plugins run in-process, npm auto-install executes code; `plugin.use` / `mcp.use` policies can reject; MCP OAuth credentials go to the credential table |
| Outbound data | Assembled context | Model Provider / MCP / WebSearch | Received only by the Provider, MCP and search service you chose; `OTEL_*` telemetry is off by default (exports only when configured) |

- In one line: **network boundaries rely on loopback by default + password + one-time pairing + policies; tool boundaries rely on permission rules + organization policies; extension boundaries rely on explicit trust and policy denial; model output itself is not trusted.**
:::

## 2. Local Service Auth

:::card Default listen and service password
- Background service and `serve` default to host `127.0.0.1`; the port is derived per channel (`latest`/`dev`/`beta`/`next` use `49374`, `local` uses `49375`).
- The service always has a password, taken from config or 32 random bytes; `opencode service set password` stores it in config.
- Basic username is fixed `opencode`; the server compares SHA-256 with `timingSafeEqual`; unauthenticated requests get 401.
:::

:::card Discovery file and paired sessions
- `service.json` (or `service-<channel>.json`) lives in the state directory with mode `0600` and contains the password — equivalent to local service credentials.
- One-time pairing codes are 16 random bytes, cached with TTL 5 minutes and single use.
- Session cookies are HMAC-SHA256 signed with a password-derived key, `Max-Age` 400 days; rotating the password revokes all paired sessions and media tickets immediately.
:::

:::card Short-lived tickets
- Media/file URLs use a separate key-signed ticket bound to the exact path with TTL 3600 seconds; it cannot act as a session credential and is revoked by password rotation.
- WebSocket upgrades (PTY, persistent PTY, MCP client, browser stream tunnel) use one-time tickets with a 60s TTL (issued with `x-opencode-ticket: 1` + Origin check) instead of putting the password in the URL; the PTY terminal API is not gated by the Shell tool permission engine.
:::

:::card Tokens and redirects
- Both the `auth_token` query parameter and the Basic header are parsed as credentials.
- The logging middleware redacts request targets so credentials in queries do not reach logs.
:::

:::detail Local service auth mechanisms table
| Item | Mechanism |
| --- | --- |
| Default listen | Background service and `serve` default to host `127.0.0.1`; the background service default port is derived per channel (`latest`/`dev`/`beta`/`next` use `49374`, `local` uses `49375`, other channels hash into 10000–59999), while `serve` uses config or an OS-assigned port when unspecified; override with `service set hostname/port` or `serve --hostname/--port`. |
| Service password | The service always has a password: service mode takes `service.json`'s `password` or generates 32 random base64url bytes; foreground/standalone takes `OPENCODE_PASSWORD` (legacy `OPENCODE_SERVER_PASSWORD`) or generates one. `opencode service set password` stores it in config; `--stdio` deletes password variables from the inherited environment. |
| Basic auth | Username is fixed to `opencode`; the server compares SHA-256 digests with `timingSafeEqual` to avoid timing side channels; unauthenticated requests get 401 `UnauthorizedError`. |
| Service discovery file | `service.json` (or `service-<channel>.json`) in the state directory holds `url`, `pid`, `password?` and is written with mode `0600`; possessing it is equivalent to holding local service credentials, so treat it as sensitive. |
| Paired sessions | Browsers/devices exchange a one-time pairing code for a session cookie; the cookie is HMAC-SHA256 signed with a password-derived key, `Max-Age` 400 days (RFC 6265bis cap); **rotating the password immediately revokes all paired sessions and media tickets**. |
| Pairing code | `ServerPairing.issue()` creates a 16-byte random code cached with TTL **5 minutes** and single use; `opencode pair` prints one-time links (`--remote` uses the remote tunnel, `--url` picks an external address). |
| Media and file tickets | Media URLs cannot carry headers, so they use a separate key-signed ticket bound to the exact path with TTL **3600 seconds**; it cannot act as a session credential and is revoked by password rotation too. |
| WebSocket upgrade tickets | PTY, persistent PTY, MCP client and browser stream tunnel upgrades pass the `authorization` middleware with one-time, 60s-TTL tickets (`crypto.randomUUID()`, capacity 10,000, atomically consumed via `Cache.invalidateWhen`); ordinary PTY binds `ptyID + directory + workspaceID`, persistent PTY binds only `ptyID`; issuance needs `x-opencode-ticket: 1` to force a CORS preflight and checks Origin, and the upgrade handler checks Origin again. |

- Middleware order and auth exemptions live in `packages/server/src/middleware/authorization.ts`; tunnel/machine WebSocket handshakes verify their own tickets or keys inside their handlers.
- **Tokens and redirects**: the `auth_token` query parameter and the Basic header are both parsed as credentials; the logging middleware redacts request targets so credentials in queries do not reach logs (see [Auth and Local Service Discovery](open:server-01-http-api-events-sdk)).
:::

## 3. Remote Access, Pairing and Remote Machines

:::card LAN exposure
- `opencode service set hostname 0.0.0.0` (or `serve --hostname`) makes the service listen on all interfaces.
- Set a service password before non-loopback exposure; prefer `ssh -L` port forwarding or pairing rather than sharing the password directly.
:::

:::card Remote tunnel
- `opencode pair --remote` exposes the service through OpenTunnel; the first time needs interactive confirmation or explicit `-y/--yes`.
- Traffic is end-to-end encrypted, access still requires the server password, and the route subdomain is random and unguessable.
- `remote.route` in `service.json` is as sensitive as the password and hidden by safe `service get` output.
:::

:::card Policy switch and remote machines
- `experimental.server.pair: deny` rejects pairing before consent and tunnel provisioning; the server returns 403 to non-loopback and paired-session requests and blocks the tunnel.
- `opencode machine add <name>` prints a one-time `ocjoin_` join string carrying the home Ed25519 public key, optional reach/expiry and join secret.
- The machine link is encrypted (Noise handshake, periodic rekey) and never carries or accepts the server password; `<state>/machine/home-key` is never auto-replaced once lost.
:::

:::detail Remote access and remote machines in detail
- **LAN exposure**: `opencode service set hostname 0.0.0.0` (or `serve --hostname`) makes the service listen on all interfaces; when `opencode pair` sees a loopback address it suggests `ssh -L` port forwarding or explicitly setting hostname. Set a service password before non-loopback exposure, and pair rather than sharing the password directly.
- **Remote tunnel**: `opencode pair --remote` exposes the service through OpenTunnel; the first time requires interactive confirmation or explicit `-y/--yes` in non-interactive environments; the warning states “will expose your server to the internet; traffic is end-to-end encrypted; access still requires your server password”. The route subdomain is random and unguessable (the certificate is a wildcard, so a random route keeps the address unenumerable); the `remote.route` stored in `service.json` is as sensitive as the password and hidden by safe `service get` output.
- **Policy master switch**: when a policy action `experimental.server.pair` is `deny`, `pair` / remote access fails before the consent prompt or tunnel provisioning; the server `RemoteAccess` middleware returns 403 to non-loopback requests and paired-session requests, and prevents the tunnel from starting.
- **Remote machines**: `opencode machine add <name>` prints a one-time join string (prefix `ocjoin_`) carrying the home's Ed25519 public key, optional reach/expiry and a first-contact join secret; the worker link is encrypted (Noise handshake with periodic rekey), and its handshake proves a paired key or valid join secret — it **never carries or accepts the server password**. The home's private identity key lives at `<state>/machine/home-key`; once lost/corrupted it is never replaced automatically (the error stresses every paired machine trusts this key). The `experimental.machines` feature is experimental and requires `OPENCODE_FLAGS=machines` or config enablement; `opencode pair --remote` and machine access are both bound by server auth and policy.
- Related mechanics: service discovery and pairing in [Auth and Local Service Discovery](open:server-01-http-api-events-sdk); machines/terminals/automation in [Clients, Automation and Runtime](open:server-02-clients-automation-runtime).
:::

## 4. Browser and CORS Boundary

:::card Default origin allowlist
- Defaults allow `http://localhost:*`, `http://127.0.0.1:*`, `oc://renderer*`, `tauri://localhost`, `http(s)://tauri.localhost`, HTTPS subdomains of `*.opencode.ai`, and same-Host origins.
- Other origins must be added via `serve --cors <origin>` or service config `cors`.
:::

:::card CORS is not authentication
- Middleware exposes `etag` and `vary` for browser cache validation.
- CORS only controls whether a browser may read cross-origin responses and never replaces authentication.
- WebSocket upgrade handlers check Origin and rely on dedicated tickets; a custom header forces a preflight.
:::

:::detail Browser boundary details
- **Allowed origins by default**: `http://localhost:*`, `http://127.0.0.1:*`, `oc://renderer*`, `tauri://localhost`, `http(s)://tauri.localhost`, HTTPS subdomains of `*.opencode.ai`, and same-Host origins; other origins must be added via `serve --cors <origin>` (repeatable) or service config `cors`.
- **CORS headers**: middleware exposes `etag` and `vary` for browser cache validation (weak ETag/304 since v2.6.4); CORS only controls whether a browser may read cross-origin responses — **it never replaces authentication**.
- **WebSocket cross-site protection**: upgrade handlers for PTY, MCP, browser tunnel and others check Origin (`isAllowedRequestOrigin`) and rely on dedicated tickets; the custom header `x-opencode-ticket: 1` forces a preflight, preventing cross-site pages from opening terminals directly. Connect URLs with a ticket are exempted from credential checks in pre-routing and the `authorization` middleware, and the handler atomically consumes the ticket; no ticket still requires normal auth, and RemoteAccess `pair: deny` also covers PTY/WS.
- **PTY terminal API boundary**: creating ordinary/persistent PTY terminals is protected only by service auth, ticket/Origin and RemoteAccess policy — it is **not** gated by the model `shell` tool permission engine; any client with service credentials or a valid ticket can spawn terminal commands directly. Terminal output/replay/snapshot also bypasses `EnvSecret.redactor` (only `shell` tool output is redacted when `env_secrets` is on); see [PTY and Persistent Terminals](open:server-03-pty).
- **MCP OAuth and GUI plugin boundaries**: MCP OAuth sends a server's configured `headers` only to **same-origin** requests (`init.headers` overrides configured headers; cross-origin requests never receive them; `loggedFetch` in `oauth.ts`, v2.6.5); GUI plugin `plugin.gui?include=files` reads only the local plugin folder with `realpath` containment, ignores `.git/node_modules/target`, uses fatal UTF-8 decoding and limits of depth 16 / 512 files / 2 MiB per file / 16 MiB total, returning `filesError` on overflow; local GUI plugin folders are watched (ignoring `.git/node_modules/target`) to emit `plugin.updated`.
:::

## 5. Tool Permissions and Approvals

:::card Defaults and matching order
- With no matching rule the default is `ask`; an unknown Agent degrades to deny-all; merging resources yields deny if any is deny.
- Layering is defaults → agent permissions → session permissions; **last match wins**, so put tightening rules later.
:::

:::card Saved grants and organization policies
- `always` only turns `ask` into `allow` and never overrides `deny`; URLs with wildcards/credentials are not saved as patterns.
- Managed `policies` evaluate first; `tool.use: deny` blocks calls, `experimental.tool.auto: deny` forces asking, `experimental.permission.save: deny` turns off saved grants.
:::

:::card Unparseable commands and directories
- Unparseable Shell commands are never guessed: any `shell` deny rule rejects them with `UnverifiableError`, otherwise they request `external_directory: *` plus the raw command and can never be remembered by “Allow always”.
- Access outside the project asks `external_directory` first; scanning home skips system/private folders.
:::

:::card Unattended mode and --auto
- When unattended, `ask` must be explicitly allowed by an `Unattended` rule or it is rejected; `metadata.required` requests are rejected outright.
- `--auto` (aliases `--yolo`, `--dangerously-skip-permissions`) approves all non-denied permissions but never bypasses `deny` or organization policies.
- The plugin `permission.evaluate` hook can change effect/message before asking.
:::

:::detail Security-boundary points of the permission engine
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
:::

## 6. Secrets, Credentials and Redaction

:::card Credentials and identities
- Provider / Integration credentials live in the SQLite `credential` table (JSON text); the database is tightened to `0600` on open.
- OAuth refresh is serialized with a cross-process lock; one active credential per integration; switching model or credential makes old native compaction checkpoints non-replayable.
- Identities can be shared across integrations; switching identity is switching credentials.
:::

:::card Environment secret redaction
- With the `env_secrets` flag on, secrets are write-only in the `env_secret` table and APIs return summaries only; reserved names cannot be stored.
- At runtime they are injected into Shell environments and secret values of length ≥6 and encoded variants become `[REDACTED:<NAME>]` in output.
:::

:::card Config, service and machine secrets
- Prefer `/connect` or `{env:VAR}` over plaintext; a missing `{env:VAR}` becomes an empty string without error.
- `opencode debug config` masks fields and credential-bearing URLs as `***` and is never used for real requests.
- `service.json` is `0600` and includes the service password; `service get` hides the remote route; the machine identity key is never auto-rebuilt.
:::

:::card Exports and logs
- `opencode auth export` prints credential JSON with secrets in plaintext; `session export --sanitize` redacts; treat `debug heap-dump` as sensitive.
- Logs go to local files by default; OTLP telemetry needs explicit `OTEL_EXPORTER_OTLP_ENDPOINT` and falls back to local logging on init failure.
:::

:::detail Secrets and credential protection table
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
:::

## 7. Trust Boundaries for Extensions and External Content

:::card Plugins are fully trusted code
- Plugins run in the OpenCode process and can register transforms on registries, hook requests/tools and read/write plugin KV.
- Plugins auto-installed from npm or Git execute package code, and local plugin directories are hot-reloaded.
- Organizations can reject targets with `plugin.use`; guarded entries are not unloaded on removal.
:::

:::card MCP servers
- Local MCP servers are child processes started as your user; remote servers receive tool arguments and call context.
- Tool results and MCP instructions enter model context and can influence model behaviour.
- MCP OAuth credentials live in the global credential table tied to an integration; `mcp.use` / `integration.*` policies constrain usage.
:::

:::card External content is not a permission boundary
- `AGENTS.md`, `SKILL.md`, MCP instructions, web pages and tool output may contain prompt injection.
- The permission engine and organization policies — not the model — decide file reads, commands and external directory access.
- Do not turn `deny` into `allow` to “make tasks smoother”.
:::

:::card Code Mode and Provider egress
- `opencode_api` is a localOnly flag; when on, Code Mode can call the in-process service with the same validation and permissions as `opencode api`.
- Code Mode obeys permission rules but is not a separate OS sandbox.
- Every request hands the assembled context to the chosen Provider; use a controlled gateway or local model for sensitive content.
:::

:::detail Extensions and external content details
- **Plugins = fully trusted code**: plugins run in the OpenCode process and can register transforms on Agent/tool/Provider/model registries, hook requests and tools, and read/write plugin-scoped KV; plugins auto-installed from npm or Git execute package code, and local plugin directories are hot-reloaded by a watcher. Install only trusted plugins; organizations can reject targets with `plugin.use`; `opencode.provider.opencode` and `opencode.config.policy` are in the guarded set and removal does not unload them. See [Plugin Extensions and MCP](open:extend-02-plugins-mcp) for loading and hooks.
- **MCP servers**: local MCP servers are child processes started as your user; remote MCP servers receive tool arguments and call context; tool results and MCP instructions enter the model context and can influence model behaviour. MCP OAuth credentials live in the global credential table tied to an integration; `mcp.use` / `integration.*` policies constrain usage. See [Plugin Extensions and MCP](open:extend-02-plugins-mcp) for configuration and connection lifecycle.
- **Prompts and external content are not permission boundaries**: `AGENTS.md`, instruction files, `SKILL.md`, MCP instructions, web pages and tool output may contain adversarial content (prompt injection); whether files are read, commands run or external directories accessed is decided by the permission engine and organization policies, not by the model — so do not turn `deny` into `allow` to “make tasks smoother”.
- **Code Mode and local API**: `opencode_api` is a localOnly flag (local/dev builds only); when on, Code Mode scripts can `fetch("opencode:///api/...")` against the in-process service with the same validation and permissions as `opencode api`; ordinary Code Mode tool calls obey permission rules too, but Code Mode is not a separate OS sandbox.
- **What model Providers receive**: each request sends the assembled system, instructions, history messages, tool results and media to the chosen Provider (see [Request Anatomy](open:02-request-assembly)); choosing a Provider means handing it that context — for sensitive content use a controlled gateway/local model or trim the context.
:::

## 8. Hardening Checklist

:::card Network and remote access
- Keep the service on `127.0.0.1`; before LAN/remote exposure set a service password.
- Prefer `ssh -L` forwarding or `pair --remote` with one-time pairing; never share the password directly.
- Organizations can disable remote pairing and tunnels with an `experimental.server.pair: deny` policy.
:::

:::card Permissions and credentials
- Use `--auto` / `--yolo` sparingly; write explicit `deny` rules for sensitive commands, directories, Providers and MCP.
- Push non-overridable baselines through managed `policies`.
- Store credentials with `/connect`, `{env:VAR}` or the write-only `env_secrets` store; inspect saved credentials periodically and rotate a leaked password.
:::

:::card Extensions and sensitive files
- Install only trusted plugins and MCP servers; constrain sources with `plugin.use`, `mcp.use`, `integration.connect`, `provider.use` policies.
- Treat `data/`, `state/service*.json`, `state/machine/home-key` and `config/` as sensitive directories.
- Sanitize logs, debug output, heap snapshots and session exports before sharing; make sure `OTEL_EXPORTER_OTLP_ENDPOINT` is unset.
:::

:::detail Hardening checklist (original)
- Keep the service on `127.0.0.1`; before LAN/remote exposure set a service password, prefer `ssh -L` forwarding or `pair --remote` with one-time pairing, never share the password directly; organizations can disable remote pairing and tunnels with an `experimental.server.pair: deny` policy.
- Use `--auto` / `--yolo` sparingly; write explicit `deny` rules for sensitive commands, directories, Providers and MCP, and push non-overridable baselines through managed `policies`.
- Store credentials with `/connect`, `{env:VAR}` or (with `env_secrets` enabled) the write-only secret store; periodically inspect saved credentials and grants via `opencode auth list` / APIs; rotate a leaked password (which revokes all paired sessions and media tickets).
- Install only trusted plugins and MCP servers; constrain sources with `plugin.use`, `mcp.use`, `integration.connect`, `provider.use` policies.
- Treat `data/`, `state/service*.json`, `state/machine/home-key` and `config/` as sensitive directories; sanitize logs/config debug output/heap snapshots/session exports before sharing; make sure `OTEL_EXPORTER_OTLP_ENDPOINT` is unset unless external telemetry is truly wanted.
:::

## 9. Source Index

:::detail Source locations
- Auth and pairing: `packages/server/src/auth.ts`, `packages/server/src/middleware/authorization.ts`, `packages/server/src/cors.ts`, `packages/server/src/remote-access.ts`, `packages/cli/src/services/service-config.ts`, `packages/cli/src/commands/handlers/pair.ts`, `packages/cli/src/services/remote-tunnel.ts`
- Permissions and policies: `packages/core/src/permission.ts`, `packages/core/src/permission/*`, `packages/core/src/managed-policy.ts`, `packages/core/src/shell/permissions.ts`
- Secrets and credentials: `packages/core/src/credential.ts`, `packages/core/src/integration.ts`, `packages/core/src/env-secret.ts`, `packages/core/src/env-secret/redact.ts`, `packages/cli/src/commands/handlers/debug/redact.ts`
- Machine links: `packages/core/src/machine/{identity,join,link,noise,mux}.ts`, `packages/server/src/handlers/machine.ts`
- Extensions and telemetry: `packages/core/src/plugin/*`, `packages/plugin/src/effect/plugin.ts`, `packages/util/src/observability/{logging,otlp}.ts`
:::
