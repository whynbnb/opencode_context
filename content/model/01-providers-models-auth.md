---
level: 入门
minutes: 7
summary: Provider 注册、模型目录、Ref 解析、凭据与变体的工作方式。
tags: [Provider, 模型目录, 凭据, 变体]
questions:
  - Provider 和模型定义里有哪些关键字段？
  - 模型目录 models.dev 与内置 Provider 插件是怎么合并的？
  - 凭据、OAuth 登录与模型解析的流程是什么？
  - 模型变体（variant）改了请求的哪些部分？
source: OpenCode v2.6.7 (adc7011828)
---
# Provider 与模型解析：目录、凭据和变体

:::detail 范围与源码依据
> 对应源码：`packages/schema/src/{provider,model,credential}.ts`、`core/provider.ts`、`core/model.ts`、`core/model-resolver.ts`、`core/models-dev.ts`、`core/credential.ts`、`core/integration.ts`、`core/variant.ts`、`plugin/models-dev.ts`、`plugin/provider.ts`、`plugin/provider/{openai-context-caps,claude-context-caps}.ts`、`config/plugin/provider.ts`

在会话层，模型只用一个 `Model.Ref`（`providerID/modelID#variant`）表示。真正把它变成可以发请求的对象，要经过三层：**Provider 目录**（有哪些提供方、用什么包接入）、**Model 目录**（能力、上下文窗口、价格、变体）与 **凭据/身份**（用什么密钥或 token 认证）。`providers`、`model`、`identities` 的配置写法与网关示例见 [配置配方](open:config-02-examples)。
:::

## 1. Provider：一个可加载的接入包

:::card Provider 定义
- 一个 Provider 对应一个可加载的接入包，含 `package`、`activation`、`integrationID` 等字段。
- `settings` 会被读取，其余字段作为请求覆盖。
:::

:::card 包加载与内置插件
- `package` 支持内置入口、`file://`、已安装包或任意 npm 包，缺失时自动安装。
- 内置约 37 个 Provider 插件，各自注册集成方式、模型目录与专属变换。
- 上下文上限可按登录方式与模型族改写。
:::

:::card 请求设置与超时
- 公共 `Provider.Settings` 覆盖超时、压缩、缓存、传输、编码与 TLS。
- 其余键原样传给 provider 包（如 `baseURL`、`apiKey`、`region`）。
- 响应头超时默认 300 秒（gemini/deepseek 族为 600 秒），chunk 超时 900 秒。
:::

:::detail Provider 类型定义与完整说明
```ts
type Provider.Info = {
  id: Provider.ID                 // opencode / anthropic / openai / google / …
  canonical?: Provider.ID         // 同一家的官方规范 ID
  integrationID?: Integration.ID  // 关联的登录集成（决定凭据与登录方式）
  name: string
  activation: "auto" | "enabled" | "disabled"
  package: string                 // 提供 model(modelID, settings) 的接入包
  compatibility?: ProviderCompatibility
  settings / headers / body       // settings 会被读取，其余作为请求覆盖
  experimental?: { identity?: string }
}
```

- **Provider 包加载**（`Provider.loadPackage`）：`package` 可以是内置的 `@opencode/ai/providers/*` 入口、`file://` 模块、已安装包，或任意 npm 包；找不到时调用 `npm.add(root)` 自动安装后再 `resolveModule` 加载。包导出 `model(modelID, settings)`，返回 `@opencode/ai` 的 `LanguageModel`（图片/视频等媒体模型走同一入口的媒体子路径）。
- **内置 Provider 插件**（`plugin/provider.ts`，约 37 个）：`OpencodePlugin`、`OpenAIPlugin`、`ChatGPTPlugin`、`Anthropic` 相关、`GoogleVertexPlugin`、`AmazonBedrockPlugin`、`AzurePlugin`、`GithubCopilotPlugin`、`OpenRouterPlugin`、`OllamaPlugin`、`LMStudioPlugin`、`BifrostPlugin`、`PortkeyPlugin`、`ModalPlugin` 等，各自注册 provider、集成方式（key / env / oauth / command）、模型目录与专属变换；例如 `openai-context-caps` 与 `claude-context-caps` 会按登录方式与模型族改写上下文上限（见 [缓存与 Provider 适配](open:11-caching-providers)）；`GithubCopilotPlugin` 在 v2.6.4 起支持图像模型（`type: "image"` 路由到 Images API，自动选模与标题小模型只从聊天模型里挑）；v2.6.5 起 Google AI plan 的默认模型从 `gemini-4-hydrogen` 改为 `gemini-helium`（用户已配置默认时不覆盖），OpenCode provider 内置目录 `packages/ai/src/providers/catalog/opencode.json`（及 ai-rs 镜像）新增 `gemini-helium`、`glm-5.3-fast`、`kimi-k3.1-pro-fast`、`muse-ember-1.1` 并给 `gemini-4-neon` 增加 `structuredOutput`（`models-dev/snapshot.txt` 未变）。
- **`Provider.Settings`**（也是 `Agent.request.settings` 与模型 settings 的公共字段）：`timeout`、`headerTimeout`、`chunkTimeout`、`compaction`（`summary` / `native`）、`cache`（`ttl`、`warming`）、`transport`（`http` / `websocket`）、`encoding`（`zstd` / `gzip` / `none`）、`tls`（mTLS 证书），其余键全部原样传给 provider 包（如 `baseURL`、`apiKey`、`region`）。超时默认值：总超时 `timeout` 未设；响应头超时 `300s`（`gemini` / `deepseek` 族为 `600s`）；chunk 超时 `900s`。
:::

## 2. Model：能力、窗口、价格与变体

:::card 模型定义
- 模型包含 `type`、能力、变体、价格、上下文/输出上限与状态。
- 模型级 settings/headers/body 可覆盖 provider 级。
:::

:::card 引用解析与能力
- `Model.Ref` 格式为 `provider/model#variant`，校验已启用的聊天模型与变体存在。
- 音频/图像能力按输入能力前缀判断；转录支持聊天模型与可选视觉上下文。
:::

:::card 目录与默认模型
- `ModelsDev` 读取内置快照并后台刷新 models.dev（TTL 5 分钟）。
- 配置的 `providers` 可叠加覆盖模型、上限、地址与别名模型。
- 默认模型按配置 → 最近顶层会话模型 → 首个可用文本模型选择。
:::

:::card 覆盖合并与变体
- provider 设置作底、模型覆盖在上，`disabled: true` 模型不出现在 `available()`。
- 变体把推理强度/预算翻译成请求覆盖，但不能改 `cache`。
:::

:::detail 模型类型定义与完整说明
```ts
type Model.Info = {
  id / modelID / providerID / canonical?
  type?: "chat" | "decision" | "image" | "video" | "realtime" | "embedding" | "transcription" | "speech"
  family?: string                  // 例如 claude-opus / gpt-5 / gemini-pro
  name, description?
  package?: string                 // 模型级覆盖 provider 包
  capabilities: { tools, freeform?, input[], output[], temperature? }
  variants: Model.Variant[]        // 推理强度/开关等请求设置
  cost: Model.Cost[]               // 每百万 token 价格，可带上下文档位
  limit: { context, input?, output }
  status: "alpha" | "beta" | "deprecated" | "active"
  enabled: boolean
  settings / headers / body        // 覆盖 provider 级
  experimental?: { speed?, promotion?, defaultVariant? }
}
```

- **引用解析**：`Model.Ref.parse("provider/model#variant")` 拆出三段；`Model.resolveRef` 校验它是**已启用的聊天模型**（如果指向的是 image/video/decision 模型会明确提示"子代理需要聊天模型"），并校验 `variant` 存在，否则列出可用变体。
- **音频、图像与转录**（v2.6.4）：`Model.supportsAudio` / `supportsImage` 按 `capabilities.input` 的 `audio` / `image` 前缀判断；`experimental.generate.transcription` 除专用转录模型外，也接受走 `chat-completions` 的模型或带音频输入的聊天模型（语言模型路径逐字转写），并可通过可选字段 `images` 传入视觉上下文（模型不支持图像输入时报 `InvalidRequestError`；`timestamps` 只有专用转录模型支持）。详见 [v2.6.3 → v2.6.4](open:versions-04-v2-6-4)。
- **模型目录**：`ModelsDev` 读取内置的 `bundled` 快照（`models-dev/snapshot.txt`），并在后台从 models.dev 刷新（TTL 5 分钟，写入 KV 缓存，失败保留旧数据）；`plugin/models-dev.ts` 把目录里的 provider（带环境变量名的会注册 key/env 登录方式）和模型注入 `Provider.Service`。目录缺失或需要自定义时，配置的 `providers` 会叠加在目录之上（`config/plugin/provider.ts`）：可新增/覆盖模型、改 `limit`、指定 `baseURL`（会清掉所有模型的 per-model endpoint）、声明别名模型（`modelID` 指向原始模型），并设置默认 `model`。
- **模型级覆盖合并**：`Model` 读取时做一次合并——provider 的 settings/headers/body 作为底，模型的覆盖在上（`mergeOverlay` / `mergeHeaders`），`package` 与 `canonical` 继承 provider，`compatibility` 浅合并。配置里 `disabled: true` 的模型（插件把它映射为 `Model.Info.enabled = false`）不会出现在 `available()` 中。
- **默认模型**：配置的默认 `model` → 最近一个未归档顶层会话用过的模型 → 第一个可用文本模型；未登录时默认模型列表只保留免费模型（`OPENCODE_DISABLE_FREE_MODELS=1` 可关闭免费模型）。`small(providerID)` 为标题/辅助请求选择同提供方的小模型。
- **变体**（`variant.ts`）：`Variant.resolve(model, supports)` 根据模型协议把"推理强度/开关/预算"翻译成请求覆盖（如 `reasoningEffort`、`thinking: { type: "adaptive" }`、`budgetTokens`、`chat_template_kwargs`）。变体可以修改 settings/body/headers，但**不能改 `cache`**（prompt cache 属于模型本身）。请求时 `ModelResolver` 先按 `variant` 取覆盖，合并到模型 settings/body/headers 上，再传给 provider 包。
:::

## 3. 凭据、集成与身份

:::card Integration 与 Credential
- Integration 描述登录方式：`key`、`oauth`、`command`、`external` 等。
- Credential 按 `integration_id` 归属，同一集成只有一个 `active`。
- OAuth 刷新串行化，不足 5 分钟视为需刷新，冲突以数据库较新行为准。
:::

:::card Identity 与解析流程
- Identity 可被多个集成共享，provider 可绑定 identity 并使用其 token。
- 解析流程依次取模型与 provider、取凭据、合并 settings、加载接入包并注入参数。
- 失败使用带标签错误，如变体不可用、配置错误、初始化错误等。
:::

:::detail 集成、凭据、身份与解析流程
Provider 的认证不直接存"API Key"，而是通过 **Integration（集成）+ Credential（凭据）** 模型：

- **Integration** 描述一个外部服务（provider、GitHub Copilot、MCP OAuth、身份提供方等）可用的登录方式：`key`（手动输入 / 环境变量）、`oauth`（授权 URL、回调、刷新、撤销）、`command`（外部命令输出 token）、`external` 等。配置里的自定义 provider 会自动创建一个 key/env 集成。
- **Credential** 存在 `credential` 表中，按 `integration_id` 归属；同一集成可保存多个凭据，只有一个 `active`。类型包括 `key`、`oauth`（含 `expires`）、`external` 等。OAuth 刷新由 `Credential.refresh` 串行化：进程内共享进行中的 refresh fiber，跨进程用文件锁 `credential-refresh:<id>`；距过期不足 5 分钟视为需要刷新；刷新冲突时以数据库中较新的行为准。
- **身份（Identity）**：OIDC/OAuth 身份可被多个集成共享（`identity` 指向某 identity 的 token），例如同一个公司账号下的多个 provider 或 MCP 服务器；凭据归 identity 的集成所有。`Provider.Info.experimental.identity` 记录绑定的身份 ID。
- **解析流程**（`ModelResolver`）：

```text
ModelResolver.Service.resolve(session/agent 选中的 Ref → prepare(selected, variant))
  → 从 Model.Service 取模型与 provider 定义，合并 variant 覆盖
  → 取凭据：provider 指定了 experimental.identity 时先取 identity token 并跳过集成凭据；
     否则取集成 active 连接（已存凭据优先，其次环境变量）
  → 合并 settings（provider.settings 与 model/variant 的 settings），校验变量与必填配置
  → 加载接入包（builtin / 本地 / npm），调用 module.model(apiModelID, settings)
  → 注入 timeouts / encoding / transport / TLS / headers / body
  → 返回 Resolved { model, ref, credentialID?, capabilities, cost, limit, compaction?, cache? }
```

解析失败使用带标签的错误：`VariantUnavailableError`、`UnsupportedPackageError`、`ModelConfigurationError`（配置缺失/冲突/不支持，消息来自 provider 自身）、`ModelInitializationError`（load/init/construct 阶段异常）、`UnresolvedProviderVariablesError`、`UnsupportedCompactionError`（请求原生压缩但该路由不支持）。
:::

## 4. 与上下文模块的关系

:::card 窗口与计费
- 模型的 `limit.context` / `limit.output` 输入上下文窗口与 `calculateCeiling`。
- 上下文上限按登录方式与模型族改写（如 Claude 窗口压到 432k，约 367k 触发压缩）。
- `cost`（含上下文档位与缓存读写价）用于会话计费。
:::

:::card 缓存与后续阅读
- 切换模型或凭据会让原生 checkpoint 不可重放并重写缓存前缀。
- 流式传输、错误分类与重试策略见下一章。
:::

:::detail 与上下文模块的关系
- 模型目录里的 `limit.context` / `limit.output` 是上下文窗口与 `calculateCeiling` 的输入；`openai-context-caps` / `claude-context-caps` 会按登录方式与模型族改写这些上限（Claude 1M 窗口压缩到 432k，使自动压缩在约 367k 触发）。
- 模型 `cost`（含上下文档位与缓存读写价）用于 `session/usage.ts` 的计费；`usage` 与 `cache` 统计见 [度量与预算](open:08-measurement-window)。
- 切换模型或凭据会让原生压缩 checkpoint 不再可重放，从而重写缓存前缀，见 [缓存与 Provider 适配](open:11-caching-providers)。
- 请求的流式传输、错误分类与重试策略在下一章 [@opencode/ai 请求通道与重试](open:model-02-ai-route-retry)。
- 各线协议（Chat Completions、Responses、Messages、Gemini、Converse 等）的差别、兼容开关与接入新协议的实现路线见 [API 协议兼容](open:api-01-api-compatibility)。
:::

## 5. 源码索引

:::detail 源码位置
- 对应源码：`packages/schema/src/{provider,model,credential}.ts`、`core/provider.ts`、`core/model.ts`、`core/model-resolver.ts`、`core/models-dev.ts`、`core/credential.ts`、`core/integration.ts`、`core/variant.ts`、`plugin/models-dev.ts`、`plugin/provider.ts`、`plugin/provider/{openai-context-caps,claude-context-caps}.ts`、`config/plugin/provider.ts`
- 源码位置：`sample/opencode/`（对照 tag v2.6.7，提交 `adc7011828`）
:::
