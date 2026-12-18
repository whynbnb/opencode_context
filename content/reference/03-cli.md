---
level: 进阶
minutes: 10
summary: CLI 命令与参数速查：根命令全局参数、全部子命令分组、高频子命令 flag 与退出行为。
tags: [CLI, 命令, 参数, 速查]
questions:
  - opencode 根命令支持哪些全局参数与快捷别名？
  - run、serve、mini、stats、api、debug 等子命令有哪些常用 flag？
  - 哪些行为会影响退出码、日志或持久终端清理？
source: OpenCode v2.6.4 (a448ad5c1c)
---
# CLI 命令速查

> 对照源码：OpenCode v2.6.4（`a448ad5c1c`），命令定义集中在 `packages/cli/src/commands/commands.ts`，退出处理在 `packages/cli/src/index.ts` 与 `packages/cli/src/run/noninteractive.ts`。

## 1. 根命令与全局参数

不带子命令启动时进入 TUI 客户端，可带一个目录参数与以下 flag：

| 参数 | 说明 |
| --- | --- |
| `[directory]` | 在其中启动 OpenCode 的工作目录（位置参数，可选）。 |
| `-c`, `--continue` | 继续上一个会话。 |
| `-s`, `--session <id>` | 继续指定会话 ID；不存在则创建。 |
| `-p`, `--prompt <text>` | 直接带入一条提示。 |
| `--standalone` | 使用当前进程内的私有服务，不连接后台服务（全局 flag，多数子命令可用）。 |
| `--server <url\|host>` | 连接指定的服务地址而不是自动发现后台服务（全局 flag）。 |
| `--auto` | 自动批准未被显式拒绝的权限（全局 flag；隐藏别名 `--yolo`、`--dangerously-skip-permissions`）。 |
| `--print-logs` | 把日志同时输出到 stderr（全局 flag；服务日志需 `--standalone`）。 |

- **别名**：`upgrade` 的别名是 `update`；`login` 是 `auth login` 的隐藏别名。
- **服务发现**：未指定 `--server` 时，CLI 通过 state 目录的 `service.json` 找到或拉起后台服务；`--standalone` 则完全在进程内运行，不共享后台服务。发现与鉴权细节见 [鉴权与本地服务发现](open:server-01-http-api-events-sdk)。

## 2. 子命令地图

| 类别 | 子命令 | 说明 |
| --- | --- | --- |
| 会话与运行 | `run`、`mini`、`models`、`stats`、`reload`、`session list / delete / export / import` | 非交互执行、极简交互界面、模型列表、用量统计、重载配置、会话管理。 |
| 服务与配对 | `serve`、`service start / restart / status / stop / get / set / unset`、`pair` | 启动 HTTP 服务、管理后台服务及其配置（如密码）、打印一次性配对链接。 |
| 账户与集成 | `auth list / login / logout / export / import / switch`、`mcp list / add / auth / logout`、`plugin list / add / check / update / remove`、`machine add / list / remove / update` | 管理集成凭据、MCP 服务器、插件包与远程机器。 |
| 调试与互操作 | `api`、`debug agents / config / heap-dump / paths`、`acp`、`upgrade`、`uninstall` | 按 OpenAPI 调服务、调试与排障工具、Agent Client Protocol 服务器、升级与卸载。 |

## 3. 高频子命令与参数

- **`opencode run [message...]`**：发一条消息并运行到结束（非交互、可脚本化）。常用参数：`-c/--continue`、`-s/--session <id>`、`--fork`、`-w/--worktree [name]`、`-m/--model provider/model#variant`、`--agent <id>`、`--format default|json`、`-f/--file <path>`（最多 100 个）、`--title <text>`、`--archived`、`--thinking`、`--auto`。退出前会取消本次启动的持久 shell 作业（v2.6.4 起带 `quiet`）。
- **`opencode mini`**：极简交互界面。参数：`-c/--continue`、`-s/--session <id>`、`--fork`、`--replay` / `--no-replay`、`--replay-limit <n>`（默认 200）、`-m/--model`、`--agent`、`-p/--prompt`。
- **`opencode serve`**：启动 v2 API 与 Web 服务。参数：`--hostname <host>`、`--port <port>`（0–65535）、`--cors <origin>`（可重复）、`--service`（后台服务模式）、`--stdio`。
- **`opencode stats`**：可分享的用量统计。参数：`--days <n>`（0 表示今天）、`--year <yyyy>`、`--all`、`--project <id 或 .>`、`--models`、`--tools`、`--cost`、`--full`、`--limit <n>`（默认 5）、`--json`。
- **`opencode api <operationId | METHOD path>`**：直接对运行中的服务发请求。`-d/--data <body>`、`-H/--header <name:value>`（最多 100 个）、`--param <key=value>`（路径或查询参数）；也支持 `--server` / `--standalone`。
- **`opencode debug`**：`agents`、`config`（列出配置来源与生效条目）、`heap-dump [--directory <dir>]`（默认写入日志目录）、`paths [db|home|data|config|cache|state|tmp|bin|log|repos]`。
- **`opencode auth login [target]`**：连接一个集成。参数：`--method <id>`、`--answer key=value`（可重复）；`auth export [target]` 会输出含密钥的 JSON，`auth import [file]` 从文件或 stdin 导入；`auth list [--format default|json]`。
- **`opencode mcp`**：`add <name> [--url <url>] [--header k=v] [--env k=v] [--global] [-- <command...>]`、`list`、`auth [name]`、`logout <name>`。
- **`opencode plugin`**：`list [--builtin]`、`add <package>`（npm 或 Git 包，写入全局配置）、`check [target]`、`update [target]`、`remove <package>`。
- **`opencode machine`**：`add <name> [--url <url>] [--replace]`（打印一次性加入串）、`list`、`remove <name>`、`update [name] [--all] [--to <version>] [--force] [--wait]`。
- **`opencode pair`**：`--url <url>`、`--remote`（经 OpenTunnel 远程地址配对并暴露服务）、`-y/--yes`（非交互确认首次远程暴露）。
- **`opencode session`**：`list [-n/--max-count <n>] [--format table|json]`、`delete <sessionID>`、`export [session] [--sanitize]`、`import <file-or-url> [--directory <dir>]`。
- **`opencode service`**：`start`、`restart`、`status`、`stop`、`get [key] [name]`、`set <key> <value> [env-value]`、`unset <key> [name]`；密码等敏感值可写入服务配置。
- **`opencode upgrade [target] [-m/--method <method>]`**：升级到最新或指定版本（可带或不带前导 `v`）。**`opencode uninstall [--dry-run] [-f/--force]`**：卸载程序但保留会话数据、配置与状态。

## 4. 退出与信号行为

- **`run` 的退出码由本次提示的结果决定**：读取第一个记录该轮结果的持久消息（或空闲标记）——成功退出码为 0，失败或中止时把 `process.exitCode` 设为 1 并在 stderr / `--format json` 中报告错误；若提示未被提升或没有记录结果，报告 `unknown` 错误。
- **中断与信号**：CLI 入口在收到终止信号（例如 SIGINT 对应 130）且服务已终止时，最终退出状态会转换为 143；正常情况下命令通过 `process.exitCode` 报告失败，不会丢弃尚未刷出的管道输出。
- **持久 shell 清理**：`opencode run` 结束时调用 `stopPersistentShells()` 以 `quiet` 方式取消本次启动的持久 shell 作业，避免留下后台终端。
- **日志**：启动失败原因写到 stderr，便于后台服务（`serve --service`）的拉起方捕获；加 `--print-logs` 或 `OPENCODE_PRINT_LOGS=1` 可把常规日志也写到 stderr。

## 5. 源码索引

- 命令与参数定义：`packages/cli/src/commands/commands.ts`、`packages/cli/src/commands/handlers/*`
- 框架与全局 flag：`packages/cli/src/framework/spec.ts`、`packages/cli/src/framework/runtime.ts`、`packages/cli/src/framework/flag.ts`
- 运行与退出：`packages/cli/src/index.ts`、`packages/cli/src/run/noninteractive.ts`、`packages/cli/src/services/server-connection.ts`
- 服务与数据库路径：`packages/cli/src/services/updater.ts`、`packages/cli/src/database-path.ts`、`packages/cli/src/env.ts`
