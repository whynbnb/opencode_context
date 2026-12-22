---
level: beginner
minutes: 7
summary: How provider registration, the model catalog, Ref resolution, credentials, and variants work.
tags: [Provider, Model Catalog, Credentials, Variants]
questions:
  - What are the key fields in provider and model definitions?
  - How are the models.dev model catalog and built-in provider plugins merged?
  - What is the flow for credentials, OAuth sign-in, and model resolution?
  - Which parts of a request do model variants change?
source: OpenCode v2.6.7 (adc7011828)
---
# Provider and Model Resolution: Catalog, Credentials, and Variants

:::detail Scope and source
> Corresponding source: `packages/schema/src/{provider,model,credential}.ts`, `core/provider.ts`, `core/model.ts`, `core/model-resolver.ts`, `core/models-dev.ts`, `core/credential.ts`, `core/integration.ts`, `core/variant.ts`, `plugin/models-dev.ts`, `plugin/provider.ts`, `plugin/provider/{openai-context-caps,claude-context-caps}.ts`, `config/plugin/provider.ts`

At the session layer, a model is represented only by a `Model.Ref` (`providerID/modelID#variant`). Turning it into an object that can send requests goes through three layers: the **Provider catalog** (which providers exist and which package they use to connect), the **Model catalog** (capabilities, context window, pricing, variants), and **credentials/identity** (which key or token is used for authentication). For how `providers`, `model`, and `identities` are configured, with gateway examples, see [Configuration Cookbook](open:config-02-examples).
:::

## 1. Provider: A Loadable Provider Package

:::card Provider definition
- A Provider corresponds to a loadable package with `package`, `activation`, `integrationID`, and related fields.
- `settings` are read; all other fields act as request overrides.
:::

:::card Package loading and built-in plugins
- `package` supports built-in entries, `file://`, installed packages, or any npm package, auto-installing when missing.
- About 37 built-in provider plugins each register sign-in methods, model catalogs, and dedicated transforms.
- Context limits can be rewritten by sign-in method and model family.
:::

:::card Request settings and timeouts
- Common `Provider.Settings` cover timeouts, compaction, cache, transport, encoding, and TLS.
- Remaining keys pass through to the provider package unchanged (such as `baseURL`, `apiKey`, `region`).
- Response header timeout defaults to 300s (600s for gemini/deepseek families), chunk timeout 900s.
:::

:::detail Provider type definition and full notes
```ts
type Provider.Info = {
  id: Provider.ID                 // opencode / anthropic / openai / google / …
  canonical?: Provider.ID         // official canonical ID for the same vendor
  integrationID?: Integration.ID  // associated sign-in integration (determines credentials and sign-in method)
  name: string
  activation: "auto" | "enabled" | "disabled"
  package: string                 // provider package providing model(modelID, settings)
  compatibility?: ProviderCompatibility
  settings / headers / body       // settings are read; the rest act as request overrides
  experimental?: { identity?: string }
}
```

- **Provider package loading** (`Provider.loadPackage`): `package` can be a built-in `@opencode/ai/providers/*` entry, a `file://` module, an installed package, or any npm package; if not found, it calls `npm.add(root)` to auto-install and then loads via `resolveModule`. The package exports `model(modelID, settings)`, returning an `@opencode/ai` `LanguageModel` (image/video and other media models go through the media subpath of the same entry).
- **Built-in provider plugins** (`plugin/provider.ts`, about 37): `OpencodePlugin`, `OpenAIPlugin`, `ChatGPTPlugin`, `Anthropic`-related, `GoogleVertexPlugin`, `AmazonBedrockPlugin`, `AzurePlugin`, `GithubCopilotPlugin`, `OpenRouterPlugin`, `OllamaPlugin`, `LMStudioPlugin`, `BifrostPlugin`, `PortkeyPlugin`, `ModalPlugin`, etc., each registering providers, integration methods (key / env / oauth / command), model catalogs, and dedicated transforms; for example `openai-context-caps` and `claude-context-caps` rewrite context limits by sign-in method and model family (see [Caching and Provider Adaptation](open:11-caching-providers)); since v2.6.4 `GithubCopilotPlugin` supports image models (`type: "image"` routes to the Images API, and account auto-pick and the title small model only choose among chat models); since v2.6.5 the Google AI plan default model moves from `gemini-4-hydrogen` to `gemini-helium` (user-configured defaults are not overwritten), and the OpenCode provider built-in catalog `packages/ai/src/providers/catalog/opencode.json` (plus the ai-rs mirror) adds `gemini-helium`, `glm-5.3-fast`, `kimi-k3.1-pro-fast`, `muse-ember-1.1` and adds `structuredOutput` to `gemini-4-neon` (`models-dev/snapshot.txt` is unchanged).
- **`Provider.Settings`** (also the common fields of `Agent.request.settings` and model settings): `timeout`, `headerTimeout`, `chunkTimeout`, `compaction` (`summary` / `native`), `cache` (`ttl`, `warming`), `transport` (`http` / `websocket`), `encoding` (`zstd` / `gzip` / `none`), `tls` (mTLS certificates); all remaining keys are passed through to the provider package unchanged (such as `baseURL`, `apiKey`, `region`). Timeout defaults: total timeout `timeout` unset; response header timeout `300s` (`600s` for `gemini` / `deepseek` families); chunk timeout `900s`.
:::

## 2. Model: Capabilities, Window, Pricing, and Variants

:::card Model definition
- A model includes `type`, capabilities, variants, pricing, context/output limits, and status.
- Model-level settings/headers/body override provider-level settings.
:::

:::card Ref resolution and capabilities
- `Model.Ref` format is `provider/model#variant`; it validates an enabled chat model and an existing variant.
- Audio/image capabilities check input capability prefixes; transcription accepts chat models with optional visual context.
:::

:::card Catalog and default model
- `ModelsDev` reads the bundled snapshot and refreshes models.dev in the background (TTL 5 minutes).
- Configured `providers` layer on top to override models, limits, addresses, and alias models.
- The default model is chosen from config → most recent top-level session model → first available text model.
:::

:::card Override merge and variants
- Provider settings form the base with model overrides on top; `disabled: true` models do not appear in `available()`.
- Variants translate reasoning effort/budget into request overrides but cannot change `cache`.
:::

:::detail Model type definition and full notes
```ts
type Model.Info = {
  id / modelID / providerID / canonical?
  type?: "chat" | "decision" | "image" | "video" | "realtime" | "embedding" | "transcription" | "speech"
  family?: string                  // e.g. claude-opus / gpt-5 / gemini-pro
  name, description?
  package?: string                 // model-level override of the provider package
  capabilities: { tools, freeform?, input[], output[], temperature? }
  variants: Model.Variant[]        // request settings such as reasoning effort/toggles
  cost: Model.Cost[]               // price per million tokens, optionally with context tiers
  limit: { context, input?, output }
  status: "alpha" | "beta" | "deprecated" | "active"
  enabled: boolean
  settings / headers / body        // override provider-level
  experimental?: { speed?, promotion?, defaultVariant? }
}
```

- **Ref resolution**: `Model.Ref.parse("provider/model#variant")` splits into three parts; `Model.resolveRef` validates that it is an **enabled chat model** (if it points to an image/video/decision model it explicitly says "subagents require a chat model"), and validates that `variant` exists, otherwise lists the available variants.
- **Audio, images and transcription** (v2.6.4): `Model.supportsAudio` / `supportsImage` check the `audio` / `image` prefixes of `capabilities.input`; besides dedicated transcription models, `experimental.generate.transcription` also accepts models routed through `chat-completions` or audio-capable chat models (the language-model path transcribes verbatim), and accepts optional `images` as visual context (models without image input return `InvalidRequestError`; `timestamps` is only supported by dedicated transcription models). See [v2.6.3 → v2.6.4](open:versions-04-v2-6-4).
- **Model catalog**: `ModelsDev` reads the built-in `bundled` snapshot (`models-dev/snapshot.txt`) and refreshes from models.dev in the background (TTL 5 minutes, written to the KV cache, keeping old data on failure); `plugin/models-dev.ts` injects the catalog's providers (those with an environment variable name register key/env sign-in methods) and models into `Provider.Service`. When the catalog is missing or needs customization, the configured `providers` are layered on top of the catalog (`config/plugin/provider.ts`): you can add/override models, change `limit`, specify `baseURL` (which clears the per-model endpoint of all models), declare alias models (`modelID` pointing to the original model), and set the default `model`.
- **Model-level override merge**: `Model` does one merge on read — provider settings/headers/body as the base, model overrides on top (`mergeOverlay` / `mergeHeaders`), `package` and `canonical` inherited from the provider, `compatibility` shallow-merged. Models with `disabled: true` in config (the plugin maps it to `Model.Info.enabled = false`) do not appear in `available()`.
- **Default model**: the configured default `model` → the model used by the most recent non-archived top-level session → the first available text model; when not signed in, the default model list keeps only free models (`OPENCODE_DISABLE_FREE_MODELS=1` disables free models). `small(providerID)` picks a small model from the same provider for title/auxiliary requests.
- **Variants** (`variant.ts`): `Variant.resolve(model, supports)` translates "reasoning effort/toggles/budget" into request overrides according to the model protocol (e.g. `reasoningEffort`, `thinking: { type: "adaptive" }`, `budgetTokens`, `chat_template_kwargs`). Variants can modify settings/body/headers but **cannot change `cache`** (prompt cache belongs to the model itself). At request time, `ModelResolver` first takes the override by `variant`, merges it into the model settings/body/headers, then passes it to the provider package.
:::

## 3. Credentials, Integrations, and Identity

:::card Integration and Credential
- Integration describes sign-in methods: `key`, `oauth`, `command`, `external`, and others.
- Credential belongs to an `integration_id`; one integration has a single `active` credential.
- OAuth refresh is serialized, under 5 minutes to expiry counts as needing refresh, and database-newer rows win conflicts.
:::

:::card Identity and resolution flow
- An Identity can be shared by multiple integrations; a provider can bind an identity and use its token.
- Resolution fetches model and provider, fetches credentials, merges settings, loads the package, and injects parameters.
- Failures use tagged errors such as variant unavailable, configuration error, and initialization error.
:::

:::detail Integrations, credentials, identity, and resolution flow
Provider authentication does not directly store an "API Key"; instead it goes through the **Integration + Credential** model:

- **Integration** describes the sign-in methods available for an external service (provider, GitHub Copilot, MCP OAuth, identity provider, etc.): `key` (manual input / environment variable), `oauth` (authorization URL, callback, refresh, revoke), `command` (external command outputting a token), `external`, etc. A custom provider in config automatically creates a key/env integration.
- **Credential** is stored in the `credential` table and belongs by `integration_id`; the same integration can hold multiple credentials, with only one `active`. Types include `key`, `oauth` (with `expires`), `external`, etc. OAuth refresh is serialized by `Credential.refresh`: within a process, an in-progress refresh fiber is shared; across processes, a file lock `credential-refresh:<id>` is used; less than 5 minutes until expiry counts as needing refresh; on refresh conflict, the newer row in the database wins.
- **Identity**: an OIDC/OAuth identity can be shared by multiple integrations (`identity` points to an identity's token), for example multiple providers or MCP servers under the same company account; credentials belong to the integration that owns the identity. `Provider.Info.experimental.identity` records the bound identity ID.
- **Resolution flow** (`ModelResolver`):

```text
ModelResolver.Service.resolve(Ref selected by session/agent → prepare(selected, variant))
  → fetch model and provider definition from Model.Service, merge variant overrides
  → fetch credential: if the provider specifies experimental.identity, first take the identity token and skip integration credentials;
      otherwise take the integration's active connection (stored credentials first, then environment variables)
  → merge settings (provider.settings with model/variant settings), validate variables and required config
  → load the provider package (builtin / local / npm), call module.model(apiModelID, settings)
  → inject timeouts / encoding / transport / TLS / headers / body
  → return Resolved { model, ref, credentialID?, capabilities, cost, limit, compaction?, cache? }
```

Resolution failures use tagged errors: `VariantUnavailableError`, `UnsupportedPackageError`, `ModelConfigurationError` (missing/conflicting/unsupported config, with the message coming from the provider itself), `ModelInitializationError` (exceptions in the load/init/construct stages), `UnresolvedProviderVariablesError`, `UnsupportedCompactionError` (native compaction requested but not supported by the route).
:::

## 4. Relationship to the Context Module

:::card Window and billing
- Model `limit.context` / `limit.output` feed the context window and `calculateCeiling`.
- Context limits are rewritten by sign-in method and model family (e.g. Claude's window is compressed to 432k, triggering compaction around 367k).
- `cost` (including context tiers and cache read/write prices) is used for session billing.
:::

:::card Cache and next chapter
- Switching models or credentials makes native checkpoints unreplayable and rewrites the cache prefix.
- Streaming, error classification, and retry policy are covered in the next chapter.
:::

:::detail Relationship to the context module
- `limit.context` / `limit.output` in the model catalog are inputs to the context window and `calculateCeiling`; `openai-context-caps` / `claude-context-caps` rewrite these limits by sign-in method and model family (the Claude 1M window is compressed to 432k, so auto-compaction triggers at about 367k).
- Model `cost` (including context tiers and cache read/write prices) is used for billing in `session/usage.ts`; for `usage` and `cache` statistics see [Measurement and Budgets](open:08-measurement-window).
- Switching models or credentials makes native compaction checkpoints no longer replayable, rewriting the cache prefix, see [Caching and Provider Adaptation](open:11-caching-providers).
- Request streaming, error classification, and retry policy are covered in the next chapter [@opencode/ai Request Channel and Retry](open:model-02-ai-route-retry).
- For differences, compatibility switches and implementation routes for adding protocols across Chat Completions, Responses, Messages, Gemini, Converse and more, see [API Protocols & Compatibility](open:api-01-api-compatibility).
:::

## 5. Source Index

:::detail Source locations
- Corresponding source: `packages/schema/src/{provider,model,credential}.ts`, `core/provider.ts`, `core/model.ts`, `core/model-resolver.ts`, `core/models-dev.ts`, `core/credential.ts`, `core/integration.ts`, `core/variant.ts`, `plugin/models-dev.ts`, `plugin/provider.ts`, `plugin/provider/{openai-context-caps,claude-context-caps}.ts`, `config/plugin/provider.ts`
- Source location: `sample/opencode/` (checked against tag v2.6.7, commit `adc7011828`)
:::
