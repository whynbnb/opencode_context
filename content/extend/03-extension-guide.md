---
level: 进阶
minutes: 14
summary: 扩展开发入门：最小可运行插件、Effect 插件、变换域与钩子回调速查、自定义工具与 Provider 包示例、调用本地服务的 HTTP/client/SDK 方式与调试测试。
tags: [扩展, 插件, 开发, 示例, Hook, Tool, Provider, SDK]
questions:
  - 怎样写一个最小可运行的插件并让它被加载、热重载与卸载？
  - Promise 与 Effect 两套插件 API 怎么写，常用的 transform 域和 hook 回调字段有哪些？
  - 怎样注册自定义工具、复用或封装一个 Provider 接入包？
  - 怎样用 CLI、curl、@opencode/client 与内嵌 @opencode/sdk 调用或测试扩展？
source: OpenCode v2.6.7 (adc7011828)
---
# 扩展开发入门：可运行示例与接口速查

:::detail 范围与源码依据
> 对照源码：OpenCode v2.6.7（`adc7011828`）。插件 API 文档与实现见 `packages/plugin/README.md`、`packages/plugin/src/{README.md,effect/README.md}`、`packages/plugin/src/promise/*`、`packages/plugin/src/effect/*`；工具 schema 见 `packages/schema/src/tool.ts`；SDK/客户端见 `packages/sdk/README.md` 与 `packages/client/README.md`。机制背景先读 [插件扩展与 MCP](open:extend-02-plugins-mcp)。
:::

## 1. 最小可运行插件（Promise API）

:::card 放置与自动加载
- 文件放到项目 `.opencode/plugin/echo-tool.ts` 或全局配置目录 `plugin/` 下。
- OpenCode 会自动发现并热重载。
:::

:::card 插件入口约定
- 默认导出 `Plugin.define({ id, setup })`。
- `setup` 可返回同步或异步清理函数，卸载或替换插件时调用。
:::

:::card 示例做的事
- 用 `ctx.tool.transform` 注册 `echo` 工具并设置 `codemode: false`。
- 用 `ctx.session.hook("context")` 在请求装配后修改工具描述。
:::

:::card 选项与重载
- `ctx.options` 来自配置里的 `{ package, options }`。
- 重载按领域调用（如 `ctx.agent.reload()`、`ctx.tool.reload()`），不存在统一的 `ctx.plugin.reload()`。
:::

:::detail Promise 插件完整示例与要点
把下面的文件放到项目的 `.opencode/plugin/echo-tool.ts`（或全局配置目录的 `plugin/` 下），OpenCode 会自动发现并热重载：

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

    // setup 可以返回同步或异步清理函数，卸载/替换插件时调用
    return async () => {
      await registration.dispose()
    }
  },
})
```

- **`ctx.options`** 是 `opencode.jsonc` 里 `{ "package": "...", "options": {...} }` 传入的配置对象；本地源码插件可通过相对路径、`file://` 或目录（带 `package.json`）加载。
- **`await ctx.plugin.reload()`** 不存在；重载是按领域调用的：`ctx.agent.reload()`、`ctx.tool.reload()`、`ctx.provider.reload()`、`ctx.model.reload()`、`ctx.skill.reload()` 等，用于 transform 捕获的数据源发生变化后重跑全部 transform。
- 插件默认导出（`export default`）这是加载器的入口约定；一个插件对象包含 `{ id, setup }`（Promise）或 `{ id, effect }`（Effect）。
:::

## 2. Effect 插件与等价写法

:::card Effect 入口
- 入口为 `@opencode/plugin/effect`，使用 `Plugin.define({ id, effect })`。
- 注册的资源由插件 scope 管理，关闭 scope 自动移除。
:::

:::card 写法差异
- Promise 版用 `await`，回调可同步或 `async`；Effect 版用 `yield*`，回调返回 `Effect`。
- 两者暴露相同的领域对象与 `reload` 机制。
:::

:::detail Effect 插件示例与对照
同一套能力有 Effect 原生版本，入口是 `@opencode/plugin/effect`；注册的资源由插件 scope 管理，关闭 scope 自动移除：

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

- Promise 版用 `await` 调领域方法、回调可以是同步或 `async`；Effect 版用 `yield*`，回调返回 `Effect`，并使用 `Effect.fn` / `Effect.sync` / `Effect.gen` 组合。
- 两者暴露相同的领域（`agent`、`command`、`integration`、`mcp`、`model`、`provider`、`reference`、`skill`、`tool`、`vcs`、`websearch`、`session`、`permission`、`shell`、`aisdk`、`push`、`storage`、`event` 等）与 `reload` 机制。
:::

## 3. 加载、配置与热重载

:::card 来源与配置声明
- 自动发现各配置目录的 `plugin/` 与 `plugins/` 下的 `.ts` / `.js` 文件或子目录。
- 可在 `opencode.jsonc` 的 `plugins` 声明包名、`file://`、相对路径或 `{ package, options }`；`-` 前缀移除已发现插件。
:::

:::card CLI 管理
- `opencode plugin add <package>`、`list [--builtin]`、`check [target]`、`update [target]`、`remove <package>`。
- 内置 `plugin/*.ts` 与 `plugin/provider/*.ts` 是现成范例。
:::

:::card 加载策略与缓存
- 先发现再配置；组织策略 `plugin.use` 可拒绝目标。
- 缺失 npm 包自动安装到用户缓存目录。
:::

:::card 热重载与命名空间
- 本地源码摘要变化触发 watcher 重载并生成新 source version；`awaitActivation` 等插件激活完成。
- watcher 关闭时用 `opencode reload` 或重启服务。
- 插件 id 必须唯一；`instances` 与宿主 id 冲突时宿主保留 id。
:::

:::detail 加载来源、配置与热重载细节
| 来源 | 写法 / 位置 |
| --- | --- |
| 自动发现 | 每个配置目录下的 `.opencode/plugin/` 与 `.opencode/plugins/`（以及全局配置目录同名目录）里的 `.ts` / `.js` 文件或子目录。 |
| 配置声明 | `opencode.jsonc` 的 `"plugins": ["pkg-name", "file:///path/plugin.ts", "./local-plugin"]`，或 `{ "package": "...", "options": { ... } }`；以 `-` 开头的字符串移除已发现的同名插件。 |
| CLI 管理 | `opencode plugin add <package>`（写入全局配置）、`opencode plugin list [--builtin]`、`opencode plugin check [target]`、`opencode plugin update [target]`、`opencode plugin remove <package>`。 |
| 内置范例 | `packages/core/src/plugin/*.ts` 与 `plugin/provider/*.ts` 都是 `define({ id, effect })` 的现成参考（很多可关闭或覆盖，`guarded` 集合内的除外）。 |

- **加载顺序**：先发现再配置；组织策略 `plugin.use` 可拒绝目标；npm 包缺失时自动安装到 `~/.cache/opencode/npm/<cacheKey>/<generation>/node_modules`。
- **热重载**：本地插件源码摘要变化后经 watcher 重新加载并生成新 source version；会话入口 `Plugin.Service.awaitActivation` 会等插件激活完成后再读命令/技能/钩子/模型目录。如果设置了 `OPENCODE_DISABLE_FILEWATCHER`，可用 `opencode reload` 或重启服务。
- **命名空间**：插件 id 必须唯一；宿主插件与 `instances` 插件 id 冲突时宿主保留该 id 并阻止会话实例获取能力（见 [SDK 与内嵌宿主](open:reference-04-http-api)）。
:::

## 4. 变换域与钩子回调速查

:::card 变换域入口
- `ctx.<domain>.transform(editor => …)` 使用同步 editor，按注册顺序应用。
- 返回同步 editor，异步数据要在注册前加载。
:::

:::card 常用变换域
- `agent`、`tool`、`model`、`provider` 提供 list/get/add/update/remove 等方法。
- `command` / `skill` / `mcp` 以及 `integration` / `reference` / `websearch` / `vcs` / `worktree` 注册或修改对应定义。
:::

:::card 运行期钩子
- `ctx.<domain>.hook(name, cb)` 按注册顺序串行调用，返回可 `dispose()` 的 `Registration`。
- `session.context` 可改 system / messages / tools / options（先判空工具）。
- `session.prompt` / `session.compaction` / `session.retry` 分别覆盖入队、压缩结果与重试决策。
:::

:::card 权限、Shell 与其他钩子
- `tool.execute.before` 是唯一可失败的钩子，`after` 用于观察结果或错误。
- `permission.evaluate` 改 allow/ask/deny 与消息；`shell.create.before` 改进程参数与环境。
- `aisdk.sdk` / `aisdk.language` 替换模型构造；`push.send` 在通知发送前编辑或丢弃。
:::

:::card 其他上下文能力
- `ctx.storage` 是插件命名空间 KV（get/set/remove/scan）。
- `ctx.event.subscribe` 返回可按 `types` 过滤的公开事件流。
- `ctx.permission` 与 `ctx.session` 暴露权限请求及会话生命周期方法。
:::

:::detail 变换域表、钩子回调表与上下文能力
**变换域（`ctx.<domain>.transform(editor => …)`，同步 editor，按注册顺序应用）**：

| 域 | editor 常用方法 / 用途 |
| --- | --- |
| `agent` | `list()` / `get(id)` / `update(id, fn)` / `remove(id)` / `default(id)`；改 Agent 描述、`mode`、`hidden`、提示词等。 |
| `tool` | `list()` / `get(id)` / `add(info)` / `update(id, fn)` / `remove(id)` / `namespace(ns)`；自定义工具与裁剪工具表。 |
| `model` | `list(providerID?)` / `get(providerID, modelID)` / `update(providerID, modelID, fn)` / `remove(providerID, modelID)` / `default.get()/set()`；按价格、能力或策略限制候选模型。 |
| `provider` | `list()` / `get(providerID)` / `add({ info, models, sourceConnection? })` / `update(providerID, fn)` / `remove(providerID)`；`models.set/update/remove`；编辑 provider 元数据与模型目录。 |
| `command` / `skill` | `command`：`add(definition)` 等；`skill`：`list/get/add/update/remove`。 |
| `mcp` | `list()` / `get(name)` / `update(name, fn)` / `remove(name)`。 |
| `integration` / `reference` / `websearch` / `vcs` / `worktree` | 注册/修改集成方式、外部引用源、搜索提供方、VCS 与 worktree 定义。 |

**运行期钩子（`ctx.<domain>.hook(name, cb)`，按注册顺序串行调用；返回 `Registration` 可 `dispose()`）**：

| 域 / 钩子 | 回调事件字段（可修改项加粗说明） | 说明 |
| --- | --- | --- |
| `session.context` | `sessionID`、`model`、`agent`、`system`、`messages`、`tools`（`Record<name, { description, input }>`）、`options` | 请求装配后、发出前；可改 system / messages / tools / options（**不要**假定工具一定存在，先判空）。 |
| `session.prompt` | `sessionID`、`messageID`、`prompt`、`metadata?`、`delivery` | 消息入队前（组装入队项时）；可改 prompt、metadata、delivery。 |
| `session.compaction` / `session.generate` / `session.title` | 对应的上下文与请求字段；`compaction` 设 `result` 可跳过模型摘要直接给结果；`title` 设 `result` 可直接给标题。 | 辅助请求与压缩构造钩子（请求用途 `kind` 区分 `primary` / `compaction` / `title` / `generate`）。 |
| `session.retry` | `sessionID`、`agent`、`model`、`error`、`attempt`、`decision`（`{ retry: boolean, delay?: number }`） | 重试决策；例如 `attempt >= 3` 时 `{ retry: false }`。 |
| `session.experimental.model.resolve` / `session.model.request` / `session.http.request` / `session.http.response` | 分别含 `model`、`baseURL`/`headers`、`request`/`response` 等可改字段；`kind` 标明请求用途（v2.6.5 起 `provider()` 统一注入 `User-Agent`/`x-opencode-project`/`x-opencode-client` 并复用该钩子给无状态 `Generate.text` / Code Mode `llm()`，其 scope 只有 `sessionID/agent/model/kind:"generate"`） | 解析前改模型路线，HTTP 请求/响应改写（实验性）。 |
| `session.experimental.step` / `session.experimental.idle` / `session.fork` | `step` 含 `first` 与 `messages`；`idle` 含 `sessionID` 与 `background` 列表；`fork` 含 `sessionID` | 观察/注入时机（`step` 的 `messages` 会作为 user 消息进入步骤；`idle` 可调用 `ctx.session.synthetic(...)` 续跑）。 |
| `session.experimental.ws.*` | `url` / `headers` / `frame` | WebSocket 握手与帧改写（实验性）。 |
| `tool.execute.before` / `tool.execute.after` | `tool`、`info?`、`codemode`、`sessionID`、`agent`、`messageID`、`id`、`input`；`after` 还带 `status` 与 `result` / `error` | `before` 是唯一可失败的钩子（抛 `Tool.Error` 即拒绝，可改工具名与输入）；`after` 用于观察结果/错误。 |
| `permission.evaluate` | `sessionID`、`agent?`、`action`、`resources`、`metadata?`、`source?`、**`effect`**、**`message?`** | 权限求值后、询问前改写 allow/ask/deny 与提示文案。 |
| `shell.create.before` | **`command`**、**`cwd`**、**`timeout`**、**`shell`**、**`env`** | 创建 Shell 进程前修改参数与环境。 |
| `aisdk.sdk` / `aisdk.language` | `model`、`package`、`options`、可改 `sdk` / `language` | 替换 AISDK 兼容模型构造（`sdk` 可覆盖 `event.sdk`）。 |
| `push.send` | `id`、`type`、`sessionID`、`directory`、`time`、`attention`、`data`、`title`、`body`、`skip` | 手机通知发送前编辑或设 `skip = true` 丢弃。 |

- **其他上下文能力**：`ctx.storage` 是插件命名空间 KV（`get` / `set` / `remove` / `scan`）；`ctx.event.subscribe(options?)` 返回可迭代的公开事件流（可按 `types` 过滤）；`ctx.permission.list/get/reply/assert` 可查询或发起权限请求；`ctx.session` 还暴露 `list/create/get/remove/switchAgent/switchModel/prompt/generate/command/compact/synthetic/interrupt/update/move/context/form`。
:::

## 5. 自定义工具（Tool.Info）

:::card 工具定义字段
- 必填 `name`、`description`、`input`（Schema 或 JSON Schema）、`execute`。
- 可选 `output`、`freeform` 与 `options`（`namespace`、`permission`、`codemode`）。
:::

:::card ToolContext 能力
- 提供 `sessionID`、`agent`、`messageID`、`id`、`signal` 与 `progress(update)`。
- 可选的 `codemode`、`automation` 及 `tool.call(name, input)`（复用校验、钩子与权限规则）。
:::

:::card 返回值与内容
- 返回 `{ output?, content?, metadata? }`。
- `content` 可为字符串或文本/文件片段数组。
:::

:::card 权限与失败
- 工具调用经过权限引擎（`options.permission` 指定动作名，未匹配默认 `ask`）。
- 结果进入上下文前经过 `ToolOutput` 截断与媒体预算。
- 抛出 `Tool.Error` 把可预期失败交给模型；普通异常按缺陷处理。
:::

:::detail 工具定义、示例与执行上下文
工具定义字段（`packages/schema/src/tool.ts`）：`name`、`description`、`input`（Schema 或 JSON Schema）、`execute`、可选 `output`、`freeform`、`options`（`namespace`、`permission`、`codemode` 布尔或 `{ pinned, idempotent, description, input, output }`）。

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

- **`execute(input, context)` 的 context（Promise 版 `ToolContext`）**：`sessionID`、`agent`、`messageID`、`id`、`signal`（协作取消，读取它即表示支持被用户停止）、`progress(update)`、可选的 `codemode`、`automation`、`tool.call(name, input)`（在工具内部调用另一个已注册工具，走同样的输入校验、execute 钩子与权限规则）。
- **返回值**：`{ output?, content?, metadata? }`；`content` 可以是字符串或 `[{ type: "text", text }, { type: "file", uri, mime, name? }]`。
- **权限**：工具调用仍经过权限引擎（`options.permission` 指定权限动作名，未匹配默认 `ask`）；工具结果进入上下文前仍走 `ToolOutput` 截断与媒体预算（见 [工具注册、执行与快照](open:tools-01-tool-registry)）。
- **失败**：抛出 `Tool.Error`（`{ message, metadata?, error? }`）可把可预期失败作为工具错误交给模型；普通异常按缺陷处理。
:::

## 6. 自定义 Provider 与模型

:::card 首选兼容网关
- 复用内置 `@opencode/ai/providers/openai-compatible`，只需写配置无需代码。
- 网关需要额外请求头/请求体时用 `settings.headers` / `settings.body`。
:::

:::card 写 Provider 接入包
- 需要新协议或自定义鉴权时，`providers.<id>.package` 指向内置入口、`file://` 模块或 npm 包。
- 入口导出 `model(modelID, settings)` 返回 `@opencode/ai` 的 `LanguageModel`。
- `settings` 是扁平的 `{ baseURL?, headers?, body?, apiKey?, ... }`。
:::

:::card 模型覆写与筛选
- 能力、窗口、价格与变体覆写写在 `providers.<id>.models.<modelID>` 或顶层 `model`。
- 混合/屏蔽模型可用 `ctx.model.transform` 或策略 `provider.use`。
:::

:::detail 配置示例、接入包示例与要点
**首选：配置一个 OpenAI 兼容网关**（复用内置接入包 `@opencode/ai/providers/openai-compatible`，无需写代码；与 `Content-Type: application/json` 的网关可用 `settings.headers`/`body` 补充）：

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

**需要新协议或自定义鉴权时：写 Provider 接入包**。`providers.<id>.package` 可以是内置入口、`file://` 模块或 npm 包，入口导出 `model(modelID, settings)` 返回 `@opencode/ai` 的 `LanguageModel`；`settings` 是扁平的 `{ baseURL?, headers?, body?, apiKey?, ... }`（其余键作为请求选项传给协议）。复用内置接入包做预设的最短形态：

```ts
// my-provider.ts —— 作为 providers.myProvider.package 加载（file:// 或 npm 包）
import { model as deepseek, type Settings } from "@opencode/ai/providers/deepseek"

export function model(modelID: string, settings: Settings) {
  return deepseek(modelID, {
    ...settings,
    baseURL: settings.baseURL ?? "https://api.deepseek.com/v1",
  })
}
export type { Settings }
```

- 从零编写新协议需要实现 `@opencode/ai` 的 `LanguageModel`（参考 `packages/ai/src/providers/deepseek.ts` 与 `protocols/*`）；同时支持图片/音频等媒体子路径时按 `model.image` / `transcription` 等约定提供入口。
- 模型能力、窗口、价格与变体覆写写在 `providers.<id>.models.<modelID>` 或配置顶层 `model` 中；混合/屏蔽模型可用 `ctx.model.transform` 或策略 `provider.use`（详见 [Provider 与模型解析](open:model-01-providers-models-auth) 与 [配置配方](open:config-02-examples)）。
:::

## 7. 调用运行中的服务：CLI、HTTP、client 与 SDK

:::card CLI 先验证连通
- 使用 `opencode api server.info`、`session.list`、`session.create` 等子命令。
- `opencode api` 自动从 `service.json` 发现后台服务并带上鉴权。
:::

:::card 直接 HTTP（curl）
- 服务默认监听 `127.0.0.1`，地址可从 `opencode service status` 或 `service.json` 获取。
- Basic 用户名固定 `opencode`，密码取自 `service.json` 或 `OPENCODE_PASSWORD`。
:::

:::card @opencode/client
- Promise + fetch 风格：`OpenCode.make({ baseUrl, headers })`。
- 可调用 `server.info()`、`session.create()` 并订阅事件流（`event.subscribe`）。
:::

:::card 内嵌 @opencode/sdk
- 进程内运行、不监听端口，直接通过 `OpenCode.create({ plugins: [plugin] })` 传入插件。
- `database` 可指向文件或省略（默认内存库），适合测试与嵌入宿主。
:::

:::detail CLI、curl、client 与 SDK 调用示例
- **CLI（推荐先验证连通）**：`opencode api server.info`、`opencode api session.list --param location[directory]=/workspace`、`opencode api session.create --data '{"location":{"directory":"/workspace"}}'`；`opencode api` 自动从 `service.json` 发现后台服务并带上鉴权（详见 [HTTP API 与 SDK 速查](open:reference-04-http-api)）。
- **直接 HTTP（curl）**：服务默认监听 `127.0.0.1`，地址可从 `opencode service status` 或 state 目录的 `service.json` 取得；Basic 用户名固定 `opencode`，密码在 `service.json` 的 `password` 或你配置的 `OPENCODE_PASSWORD`：

```bash
URL="$(opencode service status)"     # 例如 http://127.0.0.1:49374；未启动时输出 stopped
PW="$(python3 -c 'import json;print(json.load(open("'"$HOME"'/.local/state/opencode/service.json"))["password"])')"
curl -s -u "opencode:$PW" "$URL/api/info"
```

- **`@opencode/client`（Promise + fetch）**：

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

- **内嵌 `@opencode/sdk`（进程内、不监听端口）**：直接传入插件定义 `plugins: [plugin]` 即可在测试/嵌入宿主中验证，不需要启动后台服务：

```ts
import { OpenCode } from "@opencode/sdk"
import plugin from "./.opencode/plugin/echo-tool"

await using opencode = await OpenCode.create({
  database: { path: "./sessions.db" }, // 不传则默认内存库
  plugins: [plugin],
})
const session = await opencode.sessions.create({ location: { directory: process.cwd() } })
await opencode.sessions.prompt({ sessionID: session.id, text: "Use echo with text hello" })
```
:::

## 8. 调试、热重载与内嵌测试

:::card 查看加载结果
- `opencode plugin list`（加 `--builtin` 含内置插件）查看加载结果。
- `opencode debug config` 确认 `plugins` 条目；`opencode debug agents` 确认 transform 效果。
- 加载失败原因写入 `<data>/log/`，`OPENCODE_LOG_LEVEL=DEBUG` 提供更多细节。
:::

:::card 热重载与手动重载
- 本地插件文件改动触发 watcher 重载。
- 非本地数据变化或 watcher 关闭时，用 `opencode reload`、`opencode service restart` 或 `ctx.<domain>.reload()`。
:::

:::card 内嵌测试
- 用 `OpenCode.create({ plugins: [plugin] })` 在同一脚本中创建会话、发提示并断言工具行为。
- SDK 暴露与 `@opencode/client` 相同的值、错误与 `AsyncIterable` 事件流。
:::

:::card 调试钩子
- 可临时在 hook 回调里打印日志。
- `effect` 版本/子路径由宿主提供，不要打包第二份。
- 从 `@opencode/plugin` 公开入口导入，避免深拷贝内部模块。
:::

:::detail 调试、重载与内嵌测试细节
- **查看加载结果**：`opencode plugin list`（`--builtin` 含内置插件）、`opencode debug config`（确认 `plugins` 条目已生效）、`opencode debug agents`（确认 transform 改动后 Agent 列表/描述）；加载失败原因写入服务日志 `<data>/log/`（`OPENCODE_LOG_LEVEL=DEBUG` 更详细）。
- **热重载与手动重载**：本地插件文件改动触发 watcher 重载；若改了非本地数据或 watcher 关闭，用 `opencode reload`、`opencode service restart`，或在插件内调用 `ctx.<domain>.reload()` 重跑 transform。
- **内嵌测试**：如 §7 的 `OpenCode.create({ plugins: [plugin] })`，在一个脚本里直接创建会话、发提示、断言工具行为；SDK 暴露与 `@opencode/client` 相同的值、错误与 `AsyncIterable` 事件流。
- **调试钩子**：临时在 hook 回调里打印日志；注意 `effect` 版本/子路径必须由宿主提供，不要打包第二份；用 `@opencode/plugin` 的公开入口而不是深拷贝内部模块。
:::

## 9. 常见陷阱

:::card effect 版本冲突
- 将 `effect` 声明为 `peerDependency`，不要打包进产物。
- 宿主只提供公开子路径，私有路径（如 `effect/internal/*`）会加载失败。
- 依赖与目标 OpenCode 版本匹配的 Effect 主版本，不要与 Effect 3 混用。
:::

:::card 插件 id 与异步回调
- `instances` 与宿主 id 冲突时宿主保留同名 id，导致实例无法获取能力；使用带前缀的唯一 id。
- transform editor 回调是同步的；异步数据要在注册 transform 或 `reload()` 之前加载好。
:::

:::card 工具与输出假设
- `session.context` 的 `event.tools` 可能被模型/权限/Flags 裁剪，修改前先判空。
- 工具返回仍会被 `ToolOutput` 截断（2000 行 / 50 KiB 首尾各半）并写入磁盘。
- 不要把密钥写进 `content` 或 `metadata`；环境密钥脱敏只覆盖注入的 `env_secrets`。
:::

:::card 权限与隔离
- `--auto` 会批准未被显式拒绝的所有权限；需要用户确认时应写清规则。
- 插件没有沙箱，与 OpenCode 同进程运行，只加载可信插件并用 `plugin.use` 限制来源。
:::

:::detail 常见陷阱与完整说明
- **`effect` 版本/实例冲突**：插件把 `effect` 声明为 `peerDependency`（不要打包进产物）；宿主只提供 Effect 的公开子路径，导入 `effect/internal/*` 之类的私有路径会加载失败；建议依赖与目标 OpenCode 版本匹配的 Effect 主版本（不要与 Effect 3 混用）。
- **插件 id 冲突**：`instances` 的插件 id 与宿主 `plugins` 冲突时宿主保留同名 id，导致会话实例无法获取能力；使用带前缀的唯一 id（如 `myorg.echo-tool`）。
- **在 transform 回调里做异步操作**：editor 回调是同步的；异步数据要在注册 transform 或 `reload()` 之前加载好。
- **假设工具一定存在**：`session.context` 的 `event.tools` 可能因模型/权限/Flags 裁剪而过；修改前先判空。
- **工具输出过大/含敏感信息**：工具返回仍会被 `ToolOutput` 截断（2000 行 / 50 KiB 首尾各半）并写入磁盘；不要让自定义工具把密钥写进 `content` 或 `metadata`（环境密钥脱敏只覆盖注入的 `env_secrets`）。
- **把 `--auto` 当作省事开关**：`--auto` 会批准未被显式拒绝的所有权限；扩展需要用户确认时，正确做法是把规则写清楚而不是依赖 `--auto`（见 [信任边界与访问控制](open:security-01-trust-boundaries)）。
- **插件没有沙箱**：插件与 OpenCode 同进程运行，拥有与你的用户相同的文件与网络权限；只加载可信插件，组织用 `plugin.use` 限制来源。
:::

## 10. 源码索引

:::detail 源码位置
- 插件接口与示例：`packages/plugin/README.md`、`packages/plugin/src/README.md`、`packages/plugin/src/effect/README.md`、`packages/plugin/src/promise/*`、`packages/plugin/src/effect/*`
- 插件宿主与加载：`packages/core/src/plugin.ts`、`plugin/{host,module,service,source-directory}.ts`、`config/plugin/source.ts`、`packages/cli/src/commands/handlers/plugin/*`
- 工具定义与执行：`packages/schema/src/tool.ts`、`packages/plugin/src/promise/tool.ts`、`packages/core/src/tool/*`
- Provider 包：`packages/ai/src/provider.ts`、`provider-package.ts`、`providers/*`、`packages/core/src/model.ts`、`model-resolver.ts`
- 客户端与 SDK：`packages/client/src/promise/*`、`packages/client/README.md`、`packages/sdk/src/*`、`packages/sdk/README.md`
:::
