---
level: 进阶
minutes: 10
summary: 环境变量、配置文件与目录速查：XDG 路径、数据/状态/缓存/日志位置、配置发现来源与各 OPENCODE_* 开关。
tags: [环境变量, 路径, 配置, 目录, 日志]
questions:
  - OpenCode 的配置、数据、状态、缓存与日志默认分别放在哪里，怎么覆盖？
  - 配置文件按什么顺序被发现？系统托管来源和项目覆盖在哪一层？
  - 哪些 OPENCODE_* 环境变量是给用户用的，哪些由 OpenCode 自动设置？
  - 后台服务的 service.json、数据库文件和日志文件叫什么、在哪？
source: OpenCode v2.6.4 (a448ad5c1c)
---
# 环境变量、目录与路径

> 对照源码：OpenCode v2.6.4（`a448ad5c1c`）。路径默认值来自 `packages/util/src/global-roots.ts` 与 `util/global.ts`，数据库命名为 `packages/cli/src/database-path.ts`，配置发现见 `packages/core/src/config/discovery.ts`。

## 1. 目录与路径

OpenCode 的全局目录遵循 XDG 约定：能取到 HOME 时使用 XDG 根目录，否则退回系统临时目录；每个子目录都以 `opencode` 为结尾。

| 名称 | 默认位置 | 说明与覆盖 |
| --- | --- | --- |
| `home` | `$HOME`（`os.homedir()`） | 可用 `OPENCODE_TEST_HOME` 覆盖，用于隔离测试环境。 |
| `config` | `$XDG_CONFIG_HOME/opencode`，未设置时 `~/.config/opencode` | 全局配置与 Markdown 定义目录；`OPENCODE_CONFIG_DIR` 可整体替换。 |
| `data` | `$XDG_DATA_HOME/opencode`，未设置时 `~/.local/share/opencode` | 数据库、日志、Blob、快照、Shell 与工具输出等持久数据。 |
| `state` | `$XDG_STATE_HOME/opencode`，未设置时 `~/.local/state/opencode` | 服务发现文件 `service.json` 与租约/锁等运行状态。 |
| `cache` | `$XDG_CACHE_HOME/opencode`，未设置时 `~/.cache/opencode` | 缓存数据；`bin/` 为托管二进制，`npm/` 为自动安装的插件缓存。 |
| `tmp` | 系统临时目录下的 `opencode`（如 `/tmp/opencode`） | 运行期临时文件，启动时创建并解析为真实路径。 |
| `log` | `<data>/log` | 共享日志文件所在目录，见 §4。 |
| `bin` | `<cache>/bin` | OpenCode 管理的可执行文件。 |
| `repos` | `<data>/repos` | 引用仓库（`references`）的本地克隆缓存。 |
| 数据库 `db` | `<data>/opencode.db`（`OPENCODE_DB` 可覆盖为文件路径或 `:memory:`） | `latest` / `dev` / `beta` / `next` / `prod` 通道使用 `opencode.db`，其它通道使用 `opencode-<channel>.db`；`OPENCODE_DISABLE_CHANNEL_DB=1` 或 `true` 强制使用 `opencode.db`。 |

- **数据目录下的固定子目录**：`tool-output/`（超长工具输出全文）、`shell/`（Shell 输出捕获）、`blobs/`（内容寻址 Blob）、`snapshot/<项目>/<工作树哈希>/`（回退快照的 Git 目录）、`log/`。各目录的保留期与回收机制见 [后台任务、回退与数据保留](open:session-02-jobs-revert-retention) 与 [工具输出与媒体](open:07-limits-media-tools)。
- **自检命令**：`opencode debug paths` 打印全部路径；`opencode debug paths db` 只打印一个（可选 `db` / `home` / `data` / `config` / `cache` / `state` / `tmp` / `bin` / `log` / `repos`）。
- **数据库文件权限**：POSIX 上数据库文件打开时收紧为仅属主可读写（`0600`），多数状态都在这个 SQLite 文件里。

## 2. 配置文件与目录发现

配置来源按优先级从低到高层叠（完整合并、变量替换与热重载规则见 [配置系统](open:extend-01-config)）：

| 来源 | 位置 / 触发方式 | 说明 |
| --- | --- | --- |
| 系统配置目录 | Linux `/etc/opencode`；macOS `/Library/Application Support/opencode`；Windows `C:\ProgramData\opencode`（跟随系统盘）；可用 `options.system` 指定 | 平台级配置，由管理员部署。 |
| 系统托管策略 | macOS 托管偏好 `ai.opencode.managed.plist`（按用户与机器路径查找）；Windows 注册表 `HKLM\SOFTWARE\Policies\opencode` 的 `Config` 值 | 与系统目录一同最后加载，优先级最高；策略拆分后最先求值。 |
| 全局配置目录 | `<config>/opencode.json` 或 `opencode.jsonc`（默认 `~/.config/opencode/`） | 用户级配置与 Markdown 定义（agent / command / skill / plugin）所在目录。 |
| 显式配置文件 | 环境变量 `OPENCODE_CONFIG` 指向的文件 | 在全局配置与项目配置之间参与合并。 |
| 项目配置 | 从工作目录向上逐层查找的 `.opencode/opencode.json(c)` 与向上发现的 `opencode.json(c)`；设置 `OPENCODE_DISABLE_PROJECT_CONFIG=1`（或 `OPENCODE_CONFIG_PROJECT_DISABLE`）可关闭项目配置 | 作用于项目及其子目录。 |
| 项目覆盖层 | `<config>/project/<项目 ID>/opencode.json(c)` | 项目在全局配置目录里的个人覆盖层，层级高于项目自身 `.opencode`。 |
| 内联配置 | 环境变量 `OPENCODE_CONFIG_CONTENT`（JSONC 文本） | 直接提供一段配置文档，不落盘。 |
| 兼容目录 | 全局 `~/.claude`、`~/.agents` 与各项目祖先的 `.claude`、`.agents`、`.opencode` | 兼容 Claude Code / Agents 约定；`OPENCODE_DISABLE_CLAUDE_CODE`、`OPENCODE_DISABLE_CLAUDE_CODE_SKILLS`、`OPENCODE_DISABLE_CLAUDE_CODE_PROMPT` 可分别关闭扫描；配置项 `options.claude: false` 只关闭 `.claude`。 |

- **常见子目录**：`.opencode/agent(s)/`、`.opencode/command(s)/`、`.opencode/skills/<名>/SKILL.md`、`.opencode/plugin(s)/` 会被各自的观察器扫描并热重载；JSONC 支持注释、尾逗号以及 `{env:VAR}`、`{file:path}` 变量替换。
- **变量替换失败不报错**：`{env:VAR}` 缺失时替换为空串；参考 [配置配方](open:config-02-examples) 的排错表。

## 3. 环境变量速查

| 变量 | 作用 | 备注 |
| --- | --- | --- |
| `OPENCODE_CONFIG` | 指定一个显式配置文件路径 | 参与配置层叠。 |
| `OPENCODE_CONFIG_CONTENT` | 直接提供 JSONC 配置文本 | 适合容器与临时覆盖。 |
| `OPENCODE_CONFIG_DIR` | 覆盖全局配置根目录（默认 `~/.config/opencode`） | 服务启动与客户端解析路径时使用同一覆盖值。 |
| `OPENCODE_DISABLE_PROJECT_CONFIG` / `OPENCODE_CONFIG_PROJECT_DISABLE` | 忽略项目级配置 | 任一为真值即生效。 |
| `OPENCODE_DB` | 覆盖 SQLite 数据库文件名或路径；`:memory:` 表示内存库 | 相对于 data 目录解析。 |
| `OPENCODE_DISABLE_CHANNEL_DB` | 设为 `1` 或 `true` 时强制使用 `opencode.db` | 忽略通道后缀。 |
| `OPENCODE_TEST_HOME` | 覆盖 `home`（及测试环境的路径基准） | 用于测试隔离。 |
| `XDG_CONFIG_HOME` / `XDG_DATA_HOME` / `XDG_STATE_HOME` / `XDG_CACHE_HOME` | 覆盖对应 XDG 根目录 | 未设置时分别回退到 `~/.config`、`~/.local/share`、`~/.local/state`、`~/.cache`。 |
| `OPENCODE_FLAGS` | 逗号分隔的 Flags 覆盖：`key` 开启、`-key` 关闭，`all` 开启除 opt-in-only 外的全部 | 优先于配置；详见 [Flags](open:extend-01-config)。 |
| `OPENCODE_LOG_LEVEL` | 日志级别：`DEBUG` / `INFO` / `WARN` / `ERROR` | 默认 `INFO`。 |
| `OPENCODE_PRINT_LOGS` | 设为 `1` 时把日志同时写到 stderr | CLI 对应 `--print-logs`；后台服务日志需 `--standalone` 才能看到。 |
| `OPENCODE_CLIENT` | 客户端名称标识 | 例如 `acp` 子命令会设为 `acp`；一般无需设置。 |
| `OPENCODE_TERMINAL` | OpenCode 在 spawn 的 Shell / PTY 子进程中自动设为 `1` | 标识进程运行在 OpenCode 终端内，无需手动设置。 |
| `OPENCODE_SESSION_ID` | Shell 工具执行时自动注入当前会话 ID | 只读环境，禁止作为 Env Secret 名称。 |
| `OPENCODE_DISABLE_FREE_MODELS` | 设为 `1` / `true` 时不把免费模型作为未登录时的默认列表 | 见 [Provider 与模型解析](open:model-01-providers-models-auth)。 |
| `OPENCODE_DISABLE_AUTOUPDATE` | 设为 `1` / `true` 时关闭自动更新检查 | `opencode upgrade` 仍可手动执行。 |
| `OPENCODE_FILEWATCHER_DISABLE` / `OPENCODE_DISABLE_FILEWATCHER` | 禁用文件监听（watcher） | `--standalone` 服务进程与 TUI 共用。 |
| `OPENCODE_DISABLE_CLAUDE_CODE`、`OPENCODE_DISABLE_CLAUDE_CODE_SKILLS`、`OPENCODE_DISABLE_CLAUDE_CODE_PROMPT` | 关闭 `.claude` 兼容目录的配置、技能或提示词扫描 | 也可用配置 `options.claude: false`。 |
| `OPENCODE_DISABLE_FFF` | 禁用 FFF 文件搜索后端 | 设为真值时关闭。 |
| `OPENCODE_MODELS_PATH` / `OPENCODE_MODELS_URL` / `OPENCODE_DISABLE_MODELS_FETCH` | 指定本地模型目录文件、自定义目录 URL，或禁止从 models.dev 拉取 | 见 [Provider 与模型解析](open:model-01-providers-models-auth)。 |
| `OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD` | 连接显式 `--server`、手动启动或 standalone 服务时使用的服务密码 | 后者为兼容旧名；本地服务也可用 `opencode service set password` 写入 `service.json`。 |
| `OPENCODE_API_KEY` | OpenCode 自家 Provider 的 API Key | 其余 Provider 的环境变量名由各自集成/模型目录声明；也可在配置里用 `{env:VAR}`。 |
| `OPENCODE_PTY_HANDOFF` | CLI 重启服务进程时传递持久 PTY 交接信息 | 内部协议字段，用户不要设置。 |

## 4. 服务发现、日志与保留

- **服务发现文件**：在 state 目录下；`latest` / `dev` / `beta` / `next` 通道用 `service.json`，其它通道用 `service-<channel>.json`；默认 `~/.local/state/opencode/service.json`，`XDG_STATE_HOME` 可覆盖。文件包含 `{ id, version, url, pid, password? }`，客户端据此发现、拉起或重启后台服务。
- **日志位置**：`<data>/log/`。本地通道（`local`）写入 `opencode-<channel>.log`（默认即 `opencode-local.log`）；非 local 通道写入 `opencode.log`。日志由所有 opencode 进程追加共享，超过 50 MiB 后在每小时一次的整理中裁掉头部、保留约 25 MiB，并按行边界截断。
- **日志输出**：默认只写文件；`--print-logs` 或 `OPENCODE_PRINT_LOGS=1` 同时输出到 stderr；`OPENCODE_LOG_LEVEL=DEBUG` 提升详细程度。`opencode debug heap-dump` 默认把堆快照写入日志目录。
- **数据保留**：工具输出与 Shell 输出保留 7 天；Blob 无引用后由周期回收清理；会话与数据库迁移见 [事件流与投影](open:session-01-event-store)；引用仓库缓存在 `<data>/repos`。

## 5. 源码索引

- 目录与路径：`packages/util/src/global-roots.ts`、`packages/util/src/global.ts`、`packages/cli/src/database-path.ts`
- 配置发现与环境变量：`packages/core/src/config/discovery.ts`、`packages/core/src/config.ts`、`packages/cli/src/server-process.ts`、`packages/cli/src/env.ts`
- 日志：`packages/util/src/observability/logging.ts`、`packages/util/src/observability.ts`
- 数据子目录：`packages/core/src/tool-output.ts`、`packages/core/src/blob-store.ts`、`packages/core/src/snapshot.ts`、`packages/core/src/shell.ts`
- 服务发现：`packages/client/src/service.ts`、`packages/client/src/service-probe.ts`
