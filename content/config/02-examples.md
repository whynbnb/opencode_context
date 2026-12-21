---
level: 进阶
minutes: 14
summary: 可直接套用的配置配方：权限边界、自定义 Agent 与提示词、模型与网关、压缩调优、MCP、插件、公司身份与 Flags。
tags: [示例, 配方, 权限, Provider, Agent, JSONC]
questions:
  - 怎么限制 Agent 只能读、只能跑某几条命令、或禁止修改某些目录？
  - 怎么自定义一个 Agent，替换它的系统提示词或只追加一段指令？
  - 怎么接入一个 OpenAI 兼容网关或自定义模型，并覆盖上下文窗口、价格与推理变体？
  - 怎么调整压缩、工具输出、媒体和缓存保活？
  - 怎么配置 MCP、插件、公司身份与实验性开关？
source: OpenCode v2.6.7 (adc7011828)
---
# 配置配方：常见场景的使用例子

:::card 怎么使用这些配方
- JSON 片段写入项目 `.opencode/opencode.jsonc` 或全局配置；Markdown 配置另行注明路径。
- 每个配方可单独使用；同文件重复的键会合并成一个对象。
- JSONC 允许注释和尾逗号，注释说明写法要点。
- 字段取值与默认值先查“可配置项全景”。
:::

:::detail 范围与源码依据
> 对应源码：同 [可配置项全景](open:config-01-overview)（`packages/schema/src/config.ts` 与 `config/*.ts`、`core/config/plugin/*.ts`）。所有 JSON 片段都写进 `opencode.jsonc`（项目 `.opencode/opencode.jsonc` 或全局 `~/.config/opencode/opencode.jsonc`），Markdown 类配置单独注明路径。每个字段的取值与默认值先看 [可配置项全景](open:config-01-overview)；配置如何被发现、合并与热重载见 [配置系统](open:extend-01-config)。

下面每个配方都可以单独使用；同一文件里出现重复的键时合并成一个对象，注释说明写法要点。JSONC 允许注释和尾逗号。
:::

## 1. 最小起步：默认模型、默认 Agent 与基本信息

:::card 最小配置包含什么
- `$schema` 提供编辑器补全。
- `model` 支持 `provider/model#variant` 简写或显式对象。
- `default_agent` 必须是可选 Agent，否则回退到 `build`。
- `username`、`timezone`、`update` 设置基本信息与更新策略。
:::

:::card 凭据不要写进配置
- 用 `/connect` 登录并保存到凭据表。
- 或通过环境变量提供凭据。
:::

:::detail 最小配置示例与说明
```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "model": "anthropic/claude-sonnet-4-5",   // provider/model，可带 #variant
  "default_agent": "build",
  "username": "wang",
  "timezone": "Asia/Shanghai",
  "update": "notify"
}
```

- `model` 也可以写成显式对象 `{ "providerID": "anthropic", "model": "claude-sonnet-4-5", "variant": "high" }`；不写 `model` 时按"最近会话模型 → 第一个可用聊天模型"回退。
- `default_agent` 必须是可选 Agent（`mode !== "subagent"` 且未隐藏）；无效或未配置时回退到内置 `build`。
- 凭据不要写在这里：用 `/connect` 登录保存到凭据表，或通过环境变量提供（见 [Provider 与模型解析](open:model-01-providers-models-auth)）。
:::

## 2. 权限：一条规则怎么排、怎么生效

:::card `permissions` 规则顺序
- 有序规则数组，**最后匹配的规则生效**。
- 先写宽泛规则，再写具体例外；顶层规则追加在 Agent 规则之后。
- `write` 与 `patch` 按 `edit` 动作检查；`shell` 匹配原始 shell 文本。
:::

:::card 默认行为与通配细节
- 没有匹配规则时默认 `ask`；已保存的"Allow always"不能推翻 `deny`。
- 路径动作展开 `~` / `$HOME`，默认大小写不敏感。
- 存在任何 `shell` deny 时，无法解析的复杂命令会被直接拒绝。
:::

:::card `policies` 组织策略
- 只有 `allow` / `deny`，面向 Provider、工具、MCP、技能、插件等受控资源。
- 托管来源策略压过项目文件。
- `tool.use` 资源形如 `<tool>:<input>`。
- `experimental.tool.auto: deny` 强制每次询问，`permission.save: deny` 关闭"Allow always"。
:::

:::detail 全局权限与组织策略示例
### 2.1 全局权限（`permissions`）

`permissions` 是**有序规则数组**，求值时**最后匹配的规则生效**；顶层规则会追加在每个 Agent 的规则之后。因此"先写宽泛规则、再写例外"：

```jsonc
{
  "permissions": [
    // 默认都允许
    { "action": "*", "resource": "*", "effect": "allow" },
    // 敏感环境文件必须确认
    { "action": "read", "resource": "*.env", "effect": "ask" },
    { "action": "read", "resource": "*.env.*", "effect": "ask" },
    { "action": "read", "resource": "*.env.example", "effect": "allow" },
    // 禁止改动迁移目录，禁止读取项目外的 ssh 配置
    { "action": "edit", "resource": "**/migrations/**", "effect": "deny" },
    { "action": "external_directory", "resource": "~/.ssh/**", "effect": "deny" },
    // shell：默认询问，只放行常见只读命令，显式禁止危险命令
    { "action": "shell", "resource": "*", "effect": "ask" },
    { "action": "shell", "resource": "git status*", "effect": "allow" },
    { "action": "shell", "resource": "git diff*", "effect": "allow" },
    { "action": "shell", "resource": "npm test*", "effect": "allow" },
    { "action": "shell", "resource": "rm -rf*", "effect": "deny" }
  ]
}
```

要点：

- `write` 与 `patch` 工具按 `action: "edit"` 检查（`read` / `edit` / `external_directory` 是路径类动作，`resource` 里的 `~` / `$HOME` 按主目录展开，匹配默认大小写不敏感）；`shell` 的 `resource` 是**原始 shell 文本**而不是文件路径，所以像 `rm -rf*` 这种前缀模式直接匹配整条子命令。
- 只读状态查询命令用 `git status*`、`git diff*` 放行；无法解析的复杂命令（命令替换、heredoc 等）不会匹配可解析子命令，存在任何 `shell` deny 时会被直接拒绝——详见 [Shell 与权限引擎](open:tools-02-shell-permissions)。
- 已保存的"Allow always"只会把 `ask` 变成 `allow`，不会推翻 `deny`；没有匹配规则时默认 `ask`。

### 2.2 组织策略（`policies`）

`policies` 只有 `allow` / `deny`，面向受控资源（Provider、工具、MCP、技能、插件、联网搜索、集成）。托管来源的 `policies` 会压过项目文件：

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

- `tool.use` 的 `resource` 形如 `<tool>:<input>`（如 `shell:git *`）；`experimental.tool.auto: deny` 强制每次重新询问（不允许"Always"），`experimental.permission.save: deny` 关闭"Allow always"。
- `experimental.server.pair: deny` 关闭远程访问/配对；`integration.connect` / `integration.use` 控制集成与账号；`mcp.use` / `skill.use` / `plugin.use` / `websearch.use` 按名称或 ID 生效。完整动作表见 [组织策略](open:tools-02-shell-permissions)。
:::

## 3. Agent 身份与提示词

:::card Markdown 自定义 Agent
- 保存为 `.opencode/agents/<name>.md` 或全局同名目录；文件名即 Agent ID，front matter 的 `name` 可覆盖。
- 正文就是 `system`，**整体替换**默认系统提示词，`# Your Model` 仍会插入。
- `permissions` 按顺序追加：先 `* deny` 再逐项允许。
- `mode: subagent` 让它进入子代理清单；`hidden: true` 可隐藏。
:::

:::card 用 `agents` 覆盖内置 Agent
- `agents.<id>` 浅合并到现有定义；`disabled: true` 移除 Agent。
- JSON 配置没有 `instructions` 字段，只能用 `system` 整体替换提示词。
- 追加的权限规则排在默认规则之后，覆盖默认的"允许 `*`"。
:::

:::card 追加指令文件
- 顶层 `instructions` 只追加常驻指令源，不触碰默认系统提示词。
- 相对路径向上匹配到项目根，`~/` 从主目录展开。
- URL 在配置加载时抓取，5 秒超时；失败保留上次副本或跳过。
- 增删改文件会生成指令更新通知，而不是重写整个前缀。
:::

:::detail 自定义 Agent、覆盖内置 Agent 与追加指令
### 3.1 用 Markdown 定义一个自定义 Agent

保存为 `.opencode/agents/reviewer.md`（或全局 `~/.config/opencode/agents/reviewer.md`）；文件名去掉 `.md` 就是 Agent ID（front matter 的 `name` 可覆盖），**正文就是 `system`**：

```md
---
name: reviewer
description: 只读审查改动，输出风险清单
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

- 正文作为 `system` **整体替换**默认系统提示词（不是追加）；`# Your Model` 身份块仍会插入。
- `permissions` 按顺序追加：先 `* deny` 再逐项允许，得到只读能力；未列出的工具保持拒绝。
- `mode: subagent` 让它在 `subagent` 工具的可用子代理清单里出现，不会被选为主会话 Agent；可选 `primary` / `subagent` / `all`，`hidden: true` 可从清单隐藏。
- 其他可写字段：`variant`（旧写法，与 `model` 合并为 `#variant`）、`disabled`、`hidden`、`request`（`headers` / `body`）。

### 3.2 用 `agents` 覆盖内置 Agent

`opencode.jsonc` 里的 `agents.<id>` 浅合并到现有定义；`disabled: true` 会移除内置或先前定义的 Agent。JSON 配置不提供 `instructions` 字段，只能用 `system` 整体替换提示词：

```jsonc
{
  "agents": {
    "build": {
      "description": "团队默认编码代理",
      "model": "anthropic/claude-sonnet-4-5#high",
      "steps": 40,
      "permissions": [
        { "action": "shell", "resource": "git push*", "effect": "ask" }
      ]
    },
    "general": { "disabled": true },
    "docs": {
      "description": "只修改 docs/ 的文档代理",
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

- 给 `build` 追加的 `shell: git push*` 规则排在默认规则之后，因此覆盖默认的"允许 `*`"。
- 没有 `name` 字段：Agent 的显示名默认就是 ID（`docs`）；`description` 决定下拉框与子代理清单中的说明。
- 想保留默认系统提示词、只补充行为约束：不要写 `system`，改用下一节的顶层 `instructions` 或在对话里引用规则文件（插件也可以通过 `agent.transform` 设置 `instructions`）。

### 3.3 追加指令文件（不替换默认提示词）

顶层 `instructions` 只**追加**常驻指令源，不触碰默认系统提示词；在它之前还有自动发现的 `AGENTS.md` / `CLAUDE.md` 等：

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

- 相对路径从会话所在目录向上匹配到项目根，`~/` 从主目录展开，URL 在配置加载时抓取（5 秒超时，失败保留上次副本或跳过）。
- 指令是带增量的上下文源：增删改文件会生成一条指令更新通知模型，而不是重写整个前缀，详见 [指令系统](open:05-instructions) 与 [系统提示词](open:06-system-prompt)。
:::

## 4. 指令、命令、技能与引用

:::card 外部引用（`references`）
- 把本地目录或 Git 仓库登记为具名引用，供 Agent 按需查阅，不是常驻指令。
- 字符串以 `.`、`/`、`~` 开头视为本地目录，否则视为 Git 仓库。
- 对象可用 `{ path }` 或 `{ repository, branch }`，可加 `description`、`hidden`。
- 名称不能包含 `/`、空白、逗号或反引号。
:::

:::card 斜杠命令文件
- 保存为 `.opencode/commands/<name>.md`，也可写在 `commands` 配置里；**正文即模板**。
- `$1` … `$9` 按空白拆分参数，`$ARGUMENTS` 是整段原始输入。
- `` !`cmd` `` 在项目目录执行命令并原地替换输出，并发为 2。
- `subagent: true` 或 `agent` 为 `subagent` 时创建子会话执行。
:::

:::card 技能来源（`skills`）
- 本地路径直接扫描；URL 请求 `index.json` 并下载技能到缓存目录。
- 每个技能是带 `SKILL.md` 的目录，front matter 含 `name`、`description`。
- 技能目录自动进入系统指令，正文在模型调用 `skill` 工具时按需加载。
:::

:::detail 引用、斜杠命令与技能示例
### 4.1 指令与引用

`references` 把外部目录或 Git 仓库登记为具名引用，供 Agent 按需查阅（不是常驻指令）：

```jsonc
{
  "references": {
    "design-docs": { "path": "/Users/me/handbook/docs", "description": "架构设计文档" },
    "shared-lib": { "repository": "git@github.com:acme/shared-lib.git", "branch": "main", "description": "公共库源码" },
    "team-notes": "./notes"
  }
}
```

- 字符串值以 `.`、`/`、`~` 开头视为本地目录（相对路径相对配置文件所在目录解析），否则视为 Git 仓库；对象可用 `{ path }` 或 `{ repository, branch }`，两者都可加 `description`、`hidden`。
- 名称不能包含 `/`、空白、逗号或反引号。

### 4.2 斜杠命令文件

保存为 `.opencode/commands/fix-issue.md`，对话中输入 `/fix-issue 412`；也可以写在 `commands` 配置里（**正文即模板**）：

```md
---
description: 修复指定 issue 并补充测试
agent: build
model: anthropic/claude-sonnet-4-5
---
Issue #$1：请先复现，再修复并补充测试。当前工作区状态：
!`git status --short`
```

- `$1` … `$9` 按空白拆分参数，最后一个位置占位符吃掉剩余全部参数；`$ARGUMENTS` 是整段原始输入；`` !`cmd` `` 在项目目录执行命令并把输出原地替换进模板（并发 2）。
- 模板里既没有 `$N` 也没有 `$ARGUMENTS`、但用户输入了参数时，输入会追加在模板末尾。
- `subagent: true` 或 `agent` 的 `mode` 为 `subagent` 时，命令创建以当前会话为父会话的子会话执行，而不是切换当前会话；否则按需切换当前会话的 Agent / 模型后发送。详见 [Commands](open:agent-02-commands-skills-subagent)。

### 4.3 技能来源

```jsonc
{
  "skills": ["./team-skills", "~/shared/agent-skills", "https://skills.example.com/team"]
}
```

- 本地路径直接扫描；URL 会请求该地址下的 `index.json` 并下载技能文件到缓存目录。
- 每个技能是带 `SKILL.md` 的目录（front matter 有 `name`、`description`，可选 `autoinvoke` / `disable-model-invocation`）；技能目录自动进入系统指令，正文在模型调用 `skill` 工具时按需加载。另见 [Skills](open:agent-02-commands-skills-subagent)。
:::

## 5. 接入 LLM：网关、模型覆盖与变体

:::card OpenAI 兼容网关
- 用 `providers.<id>` 声明；OpenAI 兼容网关使用 `@opencode/ai/providers/openai-compatible`。
- `env` 声明密钥环境变量来源，`settings.apiKey` 支持 `{env:…}`。
- `settings.baseURL` 替换该 Provider 所有模型的端点。
- `discovery` 支持 `openai` / `openrouter` / `litellm` 拉取模型列表。
:::

:::card 覆盖或禁用已有模型
- `providers.<id>.models.<modelID>` 叠加在内置或 models.dev 目录之上。
- `modelID` 把别名指向原始模型，并可单独覆盖 `limit`、`name`、`capabilities`。
- `disabled: true` 的模型不会出现在可用列表。
- `limit.context` / `limit.output` 进入预算与输出上限计算。
:::

:::card 推理变体与模型级设置
- 模型可声明 `variants` 与请求设置；变体只能改 `settings` / `headers` / `body`，不能改 `cache`。
- 用 `provider/model#deep` 或 `model.variant` 选择变体。
- `compaction.type: "native"` 不被支持时回退到 summary 压缩。
- `cache.ttl` 与 `cache.warming` 控制缓存生命周期与保活。
:::

:::card 公司身份与联网搜索
- `identities` 支持 `oidc` 与 `command` 两种公司身份提供方。
- Provider 与远程 MCP 通过 `identity` 引用，token 以 `Authorization: Bearer` 发送。
- 一次登录共享给引用同一身份的 Provider 与 MCP。
- `websearch` 设为 `false` 隐藏工具，`random` 随机复用可用 Provider。
:::

:::detail 网关、模型覆盖、变体、身份与搜索示例
### 5.1 OpenAI 兼容网关

自定义 Provider 用 `providers.<id>` 声明；OpenAI 兼容网关使用内置接入包 `@opencode/ai/providers/openai-compatible`（写法参考仓库内 `wellknown-server.ts` 的示例配置）：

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

- `package` 可以是内置入口、`file://` 模块或 npm 包（缺失时自动安装）；`settings` 的公共字段由 OpenCode 读取（`timeout`、`headerTimeout`、`chunkTimeout`、`compaction`、`cache`、`transport`、`encoding`、`tls`），其余键（如 `baseURL`、`apiKey`、`region`）原样传给接入包。
- `env` 声明哪些环境变量可作为该 Provider 的密钥来源；`settings.apiKey` 用 `{env:…}` 展开（缺失时替换为空串，不会报错）。也可以不写 `apiKey`，让用户通过 `/connect` 登录。
- `providers.<id>.settings.baseURL` 会替换该 Provider 目录里所有模型的 per-model endpoint；要按模型区分接入包或端点，在模型级写 `package` / `settings.baseURL`。
- `discovery` 让 Provider 从网关拉取模型列表：`{ "format": "openai" | "openrouter" | "litellm", "path": "/v1/models" }`（`path` 不拼接在 `baseURL` 路径后，默认是 `baseURL` 路径 + `/models`，`litellm` 为去掉尾部 `/v1` 的路径 + `/v1/model/info`）。

### 5.2 覆盖或禁用已有模型

`providers.<已存在 ID>.models.<modelID>` 叠加在内置目录或 models.dev 目录之上：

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

- `modelID` 把别名模型（`claude-team`）指向目录里的原始模型，同时可以单独覆盖 `limit`、`name`、`capabilities`；`disabled: true` 的模型不会出现在可用列表里。
- 模型级 `limit.context` / `limit.output` 直接进入上下文预算与输出上限计算（见 [度量与预算](open:08-measurement-window)）；`capabilities.reasoning` 改写推理能力描述并影响自动生成的变体。

### 5.3 推理变体与模型级设置

模型可以声明自己的变体（`variants`）与请求设置；变体只能改 `settings` / `headers` / `body`，不能改 `cache`：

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

- 选择变体用 `provider/model#deep`（或 `model` 对象的 `variant` 字段）；`body` / `headers` / `settings` 的具体字段由接入包与协议决定，`textVerbosity` 是 OpenAI 协议族支持的模型级设置之一（未设置时 `VerbosityPlugin` 会对支持的 GPT-5/6 模型默认填 `"low"`）。
- `compaction: { "type": "native" }` 请求 Provider 原生压缩，路由不支持时会报 `UnsupportedCompactionError` 并回退到 summary；`cache.ttl` 与 `cache.warming` 控制 prompt cache 生命周期与保活（见 [缓存与 Provider 适配](open:11-caching-providers)）。

### 5.4 公司身份（`identities`）与联网搜索

`identities` 定义公司身份提供方；Provider 与远程 MCP 用 `identity` 字段引用它，token 以 `Authorization: Bearer` 发送：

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

- `oidc` 走 OpenID Connect：从 `issuer/.well-known/openid-configuration` 发现端点，`/connect` 里显示为 `Sign in with Acme SSO`；`command` 执行命令并打印 token（裸 token，或 `{ "token": "…", "expires_at": "…" }` JSON）。`token: "id"` 可改为发送 OIDC ID token。
- 一次登录共享给引用同一身份的 Provider 与 MCP 服务器；身份绑定后 Provider 不再提供自己的 key 登录方式。详见 [Provider 与模型解析](open:model-01-providers-models-auth)。
- `websearch` 设为 `false` 可隐藏 `websearch` 工具；`{ "provider": "random" }` 随机选一个可用 Provider 并在被限流前复用；也可以写具体 provider ID。
:::

## 6. 上下文、压缩与媒体

:::card 压缩与保留
- `buffer: "20%"` 表示窗口下方留 20%，即 80% 满时触发自动压缩。
- 未配置时留 `max(15%, 16k)`，窗口不足 32k 只留 15%；留空量不小于窗口时忽略。
- `keep.tokens` 是压缩后保留的最近历史预算；`background: true` 后台预写摘要。
- `idle_compaction` 是 opt-in-only flag，为 200k+ 输入 token 的空闲会话预写摘要。
:::

:::card 工具输出、媒体与保活
- `tool_output` 超过行数或字节阈值时首尾各半截断，完整内容写盘保留 7 天。
- `media.image.auto_resize` 关闭后，超限图片直接拒绝。
- `warming` 可按 provider / model 的 `settings.cache.warming` 覆盖。
:::

:::detail 上下文、压缩与媒体配置示例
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

- `buffer: "20%"` 表示在窗口下方留 20%，即 80% 满时触发自动压缩；也可写 token 数。未配置时留 `max(15%, 16k)`（窗口不足 32k 只留 15%），并且留空量不小于窗口时该值被忽略。
- `keep.tokens` 是压缩后保留的最近历史预算（不是被保留的 token 上限硬切点）；`background: true` 在接近自动压缩时后台预写摘要，冷启动即可换入。
- `tool_output` 把超过行数或字节阈值的工具输出首尾各半截断，完整内容写盘保留 7 天；`media.image.auto_resize` 关闭后超限图片直接拒绝。
- `idle_compaction` 是 opt-in-only flag：在 200k+ 输入 token 的空闲会话缓存过期前预写摘要，必须显式开启。
- `warming` 也可放在 provider 或 model 的 `settings.cache.warming` 里覆盖（布尔值或 `{ interval, duration }`）。
:::

## 7. MCP 与插件

:::card MCP 设置
- `timeout` 含 `startup`、`catalog`、`execution`；运行时未配置默认 30 秒 / 30 秒 / 12 小时（挂接会话 10 分钟）。
- 远程服务器 `pool` 默认 `true`，本地默认 `false`；`codemode` 默认 `true`。
- `oauth: false` 关闭远程 OAuth，也可用 `identity` 引用公司身份。
- `disabled: true` 禁用单个服务器。
:::

:::card 插件来源
- 支持 npm 包、`file://` 或相对路径、`plugin/` 目录自动发现。
- `{ package, options }` 给插件传递 `ctx.options`。
- 以 `-` 开头的字符串移除已发现的同名插件。
- `opencode.provider.opencode` 与 `opencode.config.policy` 受保护，不能被移除。
:::

:::detail MCP 与插件配置示例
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

- MCP 的 `timeout` 三个字段都无内置默认值；运行时未配置时默认 `startup` 30 秒、`catalog` 30 秒、`execution` 12 小时（挂接到已有会话的调用 10 分钟）。远程服务器 `pool` 默认 `true`、本地默认 `false`；`codemode` 默认 `true`。
- `oauth: false` 可关闭远程服务器的 OAuth；也可用 `identity` 使用公司身份；`disabled: true` 禁用单个服务器。工具、prompts、skills、instructions 的注入与生命周期见 [MCP](open:extend-02-plugins-mcp)。
- 插件来源：npm 包、`file://` 或相对路径、`plugin/` 目录自动发现；`{ package, options }` 给插件传 `ctx.options`；以 `-` 开头的字符串移除已发现的同名插件。`opencode.provider.opencode` 与 `opencode.config.policy` 受保护，不能被移除。
:::

## 8. 工具执行环境与客户端行为

:::card 格式化与 LSP
- `formatter` 未配置时不启用任何格式化器；`true` 启用已安装工具对应的内置格式化器。
- 对象形式按名称覆盖，`command` 中的 `$FILE` 替换为被写入文件路径。
- `lsp` 字段与 formatter 类似；v2.6.7 核心的 LSP 运行时仍为 TODO。
:::

:::card 环境与客户端行为
- `worktree.directory` 相对主检出目录解析，支持 `~/`。
- `watcher.ignore` 追加到 Location 监听忽略列表。
- `enterprise.url` 配置企业分享服务。
- `share` 保留在 schema 中，但 v2.6.x 核心已不再消费。
:::

:::detail 工具环境与客户端配置示例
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

- `formatter` 不配置时不会启用任何格式化器；设为 `true` 启用全部已安装工具对应的内置格式化器；对象形式按名称覆盖（`command` 中的 `$FILE` 替换为被写入文件的路径，`disabled: true` 关闭内置格式化器）。同一键在低优先级文档设为布尔值时重置之前所有设置。
- `lsp` 的 `command` / `extensions` / `env` / `initialization` 与 formatter 类似；v2.6.7 核心的 LSP 运行时仍以 TODO 存在，配置用于对齐未来与客户端能力。
- `worktree.directory` 相对项目主检出目录解析，支持 `~/`；`watcher.ignore` 追加到 Location 监听忽略列表。
- `enterprise.url` 配置企业分享服务；`share` 字段（`manual` / `auto` / `disabled`）保留在 schema 中，但 v2.6.x 核心已不再消费它（`session.share` 键位标记为 "session sharing was removed"）。
:::

## 9. 实验性开关与 Flags

:::card 常用 Flags
- 常用开关包括 `full_codemode`、`compaction_jobs`、`codemode_repl`、`mcp_apps`、`rich_media` 等。
- `compaction_jobs` 让压缩 checkpoint 带上子代理与后台任务列表。
:::

:::card 必须点名与永远不可用
- opt-in-only（任何构建都默认关闭，必须点名）：`todo`、`codemode_wait`、`env_secrets`、`model_speeds`、`idle_compaction`。
- localOnly（发布构建永远不可用）：`opencode_api`。
:::

:::card Flags 优先级与生效
- 环境变量优先于配置：`OPENCODE_FLAGS=all` 或逗号分隔列表，`-` 前缀关闭。
- `experimental.all_flags: true` 等价于 `all`，单个 flag 显式配置优先。
- 切换 flag 会重载相关模块，无需重启。
- `video_generate` / `image_generate` 设为 `false` 可关闭对应生成工具。
:::

:::detail 实验性开关与 Flags 示例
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

- 常用 flag：`full_codemode`（完整 Code Mode）、`compaction_jobs`（压缩 checkpoint 带上子代理与后台任务列表）、`codemode_repl`、`codemode_shell_timeout`、`codemode_agents`、`subagent_join`、`project_overlay`、`home_memory`、`sqlite_fts`、`machines`、`mcp_apps`、`portkey`、`bifrost`、`rich_media`。
- **opt-in-only**（任何构建都默认关闭，必须点名）：`todo`、`codemode_wait`、`env_secrets`、`model_speeds`、`idle_compaction`。**localOnly**（发布构建永远不可用）：`opencode_api`。
- 环境变量优先于配置：`OPENCODE_FLAGS=all`（除 opt-in-only 外全开）、`OPENCODE_FLAGS=full_codemode,todo,-rich_media`（逗号分隔，`-` 前缀关闭）；`experimental.all_flags: true` 等价于 `all`，但单个 flag 的显式配置优先于 `all_flags`。
- 切换 flag 会触发相关模块重载（如 `full_codemode` 触发 `agent.reload()`），无需重启；`experimental.video_generate` / `image_generate` 设为 `false` 可关闭对应的生成工具，对象形式设定默认模型与时长。
:::

## 10. 常见坑与调试清单

:::card 最常见的配置坑
- `{env:TOKEN}` 环境变量缺失时替换为空串而不报错，配置看起来"没生效"。
- 权限规则最后匹配者生效：宽泛规则放前、具体规则放后。
- `opencode.json` 里的 `agents.x.instructions` 会被忽略；用 `system` 或顶层 `instructions`。
- `system` 是整体替换默认提示词，不是追加；`formatter` 未配置时不运行。
:::

:::card 排障与调试
- 自定义 Agent 未出现在子代理清单：检查 `mode`、`hidden` 与 `permission.assert`。
- 模型窗口改了压缩没变化：检查解析后的 `limit.context` / `limit.input` 与上限插件。
- 用 `opencode debug config` 与 `opencode debug agents` 查看最终生效配置与 Agent。
- 托管来源的 `policies` 最先求值，项目 `disabled` 不能解除策略。
:::

:::detail 常见坑与调试表
> 这里只列配置相关的常见误区；按现象查找跨模块排障步骤（日志、服务、模型、权限、压缩、MCP、API 与升级）见 [故障排查](open:reference-06-troubleshooting)。

| 现象 | 原因与处理 |
| --- | --- |
| 写了 `{env:TOKEN}` 但配置"看起来没生效" | 环境变量缺失时替换为空串而不报错；核对变量名，或改为 `/connect` 保存凭据 |
| 权限规则没按预期生效 | 规则是**最后匹配者生效**；把宽泛规则放前面、具体规则放后面，顶层 `permissions` 追加在 Agent 规则之后 |
| `opencode.json` 写了 `agents.x.instructions` 被忽略 | JSON Agent schema 没有 `instructions` 字段；用 `system`（整体替换）或顶层 `instructions` 指令文件，插件里用 `agent.transform` |
| 自定义 Agent 的提示词"丢了默认规则" | 正文 / `system` 是整体替换默认系统提示词；只想补充约束请用 `instructions` 或指令文件 |
| 自定义 Agent 没出现在子代理清单 | 检查 `mode` 是否为 `subagent` / `all`、`hidden` 是否为 `true`、`permission.assert("subagent", …)` 是否拒绝 |
| 修改了模型窗口但压缩没变化 | 自动压缩读取的是解析后的 `limit.context` / `limit.input`，且 Claude / OpenAI 上限插件可能按登录方式再改写；见 [缓存与 Provider 适配](open:11-caching-providers) |
| 格式化没运行 | `formatter` 未配置时不启用任何格式化器；需要显式写 `formatter: true` 或按名称声明 `command` |
| 需要看最终生效的配置条目 | 用 `opencode debug config` 列出已加载的文档与目录条目及路径，`opencode debug agents` 列出当前全部 Agent；归一化诊断写入服务日志 |
| 项目里写了 `disabled: true` 但组织策略仍禁止某 Provider | 托管来源的 `policies` 最先求值且项目无法覆盖；`disabled` 只移除定义，不能解除策略 |
:::

## 11. 源码索引

:::detail 源码位置
- Schema：`packages/schema/src/config.ts`、`packages/schema/src/config/*.ts`、`packages/schema/src/{agent,permission,provider,model,mcp}.ts`
- 配置观察器：`packages/core/src/config/plugin/{agent,command,skill,instruction,provider,identity,mcp,formatter,observers,reference}.ts`
- 值与默认：`core/plugin/agent.ts`、`core/plugin/plan.ts`、`core/agent.ts`、`core/permission.ts`、`core/permission/policy.ts`、`core/session/compaction.ts`、`core/tool-output.ts`、`core/image.ts`、`core/formatter.ts`、`core/websearch.ts`
- 示例来源：`packages/core/script/wellknown-server.ts`（Provider、权限、策略、MCP 的参考配置）
:::
