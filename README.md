# AutoPack-LLSE

适用于 **Minecraft Bedrock 服务器**（[LeviLamina](https://github.com/LiteLDev/LeviLamina) + [Legacy Script Engine](https://github.com/LiteLDev/LeviScriptEngine)）的行为包 / 资源包管理插件。

在游戏内完成包的扫描、选择、开关与导入，插件自动维护 `world_behavior_packs.json` / `world_resource_packs.json`，启动后核对日志并逐包报告加载状态。

[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-LeviLamina%20%7C%20LLSE-blue.svg)]()
[![Version](https://img.shields.io/badge/version-1.1.2-orange.svg)](CHANGELOG.md)
[![LLSE](https://img.shields.io/badge/LLSE-0.13.2-lightgrey.svg)]()

## 背景

做这个插件的原因很直接：服务器里有些玩家不会修改世界文件，甚至连复制粘贴都做不好。每次加包、换版本都要管理员手动改 `world_behavior_packs.json` / `world_resource_packs.json`，既费时间又容易出错。AutoPack 把这些操作收进游戏内菜单，让有权限的成员自己完成，减轻管理员的工作量。

> 截图占位：把游戏内主菜单、包列表、批量管理、冲突提示的截图放入 [`docs/screenshots/`](docs/screenshots/)，再替换这里。

## 功能特性

- **自动扫描**：世界目录、`development_behavior_packs` / `development_resource_packs`、服务器根 `behavior_packs` / `resource_packs` 三类位置。
- **同 UUID 单选**：一个 UUID 同时最多启用一个版本；首次发现默认选最高版本，之后手动选择不再自动跟随（可在状态里查看）。
- **自动写世界配置**：只写选中版本，保留未托管条目，变更前生成 `.autopack.bak` 备份，内容相同不重复写。
- **日志核对**：启动后解析 `Pack Stack`，逐包报告「加载成功 / 加载失败 / 缺失 / 需要重启 / 未启用 / 已写入」。
- **游戏内菜单**：主菜单可直接批量管理全部包；行为包、资源包各自二级菜单；包列表、详情、版本单选、单包开关、批量管理；同 UUID 多版本冲突二次确认。
- **mypack 导入**：把 `.mcaddon` / `.mcpack` 放进服务器根 `mypack/`，启动或点「扫描与导入」时自动解压到 `development_*`，支持导入后删除或重命名。
- **权限模式**：`all` / `whitelist` / `op`，控制菜单与指令；控制台始终可用。
- **控制台子命令**：`status` / `list` / `toggle` / `rescan` / `apply` / `import` / `test` / `reload`。

## 兼容性

| 项目 | 版本 |
| --- | --- |
| Bedrock Dedicated Server | 1.21.93.1（实测） |
| LeviLamina | 1.4.4（实测） |
| Legacy Script Engine (QuickJS) | 0.13.2（实测） |
| 操作系统 | Windows 实测；代码内部使用 `/` 路径，Linux 未实测 |

> `Pack Stack` 日志格式随 BDS 版本变化，升级 BDS 后如果状态判定异常，请先看「已知限制」。

## 安装

1. 确认服务器已安装 `plugins/legacy-script-engine-quickjs`。
2. 把本仓库的 `AutoPack/` 文件夹整体复制到服务器的 `plugins/` 下，得到 `plugins/AutoPack/`。
3. 重启服务器。首次启动会自动生成 `config.json`、`packs.json`，并扫描、写入世界包配置。
4. 进入游戏输入 `/mypack`；控制台输入 `mypack`。

> **先备份世界目录。** 插件会改写 `worlds/<世界>/world_behavior_packs.json` 与 `world_resource_packs.json`；第一次使用前建议复制一份世界文件夹。

发布 Release 时，建议把 `AutoPack/`、`mypack/` 和 `快速安装.txt` 一起打包。

## 快速开始

1. 进服输入 `/mypack`。
2. 主菜单选「行为包」或「资源包」；想一次管理所有包，直接选「批量管理（全部包）」。
3. 二级菜单选「包列表」查看包名、版本、路径、状态；点某个包进入详情，用版本按钮切换，或「关闭此包（不加载）」。
4. 需要批量开关时，在二级菜单选「批量管理（开关）」，勾选后提交。
5. 需要导入时，把 `.mcaddon` / `.mcpack` 放进服务器根目录的 `mypack/`，主菜单点「扫描与导入」。
6. 运行中切换/关闭包会标「需要重启」；**重启服务器后**才真正卸载/加载。

## 菜单结构

```
/mypack
├── 行为包（启用数）
│   ├── 包列表            → 包详情（版本单选 / 关闭此包 / 返回）
│   └── 批量管理（开关）  → 提交后：冲突提示 → 结果页
├── 资源包（启用数）
│   ├── 包列表
│   └── 批量管理（开关）
├── 批量管理（全部包） → 全部包开关（标签以 [BP]/[RP] 区分）
├── 扫描与导入（mypack 待导入数）
├── 查看状态报告
└── 关闭
```

- 列表每页 7 个，按钮显示状态图标、名称、版本、状态和目录，如 `（\development_behavior_packs\AutoPackTest）`。
- 详情页显示类型、UUID、状态说明、当前选择、版本列表（● 当前 / ○ 可选）。
- 二级菜单的批量管理只显示当前类型的包版本；主菜单「批量管理（全部包）」显示全部包，开关标签以 `[BP]` / `[RP]` 区分；同 UUID 同时打开多个版本会先弹冲突页，选择「继续保存」后冲突 UUID 的所有版本关闭，其余包按开关保存。
- 菜单不使用灰色（`§7`/`§8`）文字。

## 指令

游戏内带 `/`，控制台直接输入；指令名可用配置项 `COMMAND` 修改。

| 指令 | 说明 |
| --- | --- |
| `/mypack` | 打开菜单（玩家）；控制台显示帮助 |
| `/mypack help` | 帮助 |
| `/mypack status` | 输出当前包加载状态报告 |
| `/mypack list [bp\|rp]` | 列出行为包/资源包及版本、路径、状态 |
| `/mypack toggle <名称或UUID> [版本\|on\|off]` | 切换启用版本 / 关闭 / 开启 |
| `/mypack rescan` | 重新扫描目录并应用选择 |
| `/mypack apply` | 按当前选择重写世界包配置 |
| `/mypack import` | 立即扫描并解压 `mypack/` |
| `/mypack test` | 执行一次自检函数 |
| `/mypack reload` | 重载配置、重新扫描并核对 |
| `/mypack formtest` | 检查当前引擎的 `addSwitch` 是否可用（调试用） |

示例：

```text
mypack toggle AutoPackTest 1.1.0
mypack toggle 3f2a7c1e-9b4d-4e6a-8c5f-1d2b3a4c5e6f off
mypack rescan
```

## 配置 `config.json`

首次运行自动生成，修改后 `/mypack reload` 或重启生效；完整模板见 [`config.example.json`](config.example.json)。

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `COMMAND` | `mypack` | 指令名 |
| `SERVER_ROOT` | `.` | 服务器根目录；`.` 表示进程运行目录 |
| `WORLD_NAME` | `""` | 世界名；空 = 读 `server.properties` 的 `level-name` |
| `LOG_FILE` | `./logs/latest.log` | 用于判定加载状态的日志 |
| `SCAN_WORLD_DIRS` | `true` | 扫描世界目录下的包目录 |
| `SCAN_SERVER_DIRS` | `true` | 扫描服务器根包目录 |
| `SCAN_DEVELOPMENT_DIRS` | `true` | 扫描 `development_*` |
| `EXCLUDE_PREFIXES` | 官方前缀列表 | 目录名前缀排除（见下） |
| `ACCESS_MODE` | `all` | `all` 所有成员 / `whitelist` 白名单+OP / `op` 仅 OP |
| `WHITELIST` | `[]` | 玩家名或 XUID，不区分大小写 |
| `AUTO_APPLY` | `true` | 启动时自动写世界包 JSON |
| `IMPORT_ENABLED` | `true` | 启动时自动扫描并解压导入目录 |
| `IMPORT_DIR` | `mypack` | 导入目录（相对服务器根） |
| `IMPORT_DONE` | `rename` | `rename` 重命名 / `delete` 删除 / 其它值保留 |
| `IMPORT_RENAME_SUFFIX` | `.imported` | 重命名后缀，重名时自动加 `.1`、`.2` |
| `IMPORT_TARGET` | `development` | 解压目标，目前只支持 `development_*` |
| `SELF_TEST_ON_START` | `false` | 启动时自动执行一次自检函数 |
| `SELF_TEST_FUNCTION` | `""` | 自检函数名，如 `autopack_test` |
| `ANALYZE_RETRY_TIMES` | `20` | 等 `Pack Stack` 的重试次数 |
| `ANALYZE_RETRY_MS` | `3000` | 每次重试间隔（毫秒） |
| `DEBUG` | `false` | 调试日志 |

默认排除前缀：`vanilla`、`chemistry`、`editor`、`experimental_`、`server_editor_library`、`education`、`persona`。自定义包目录名不要以这些开头。

## 导入包（mypack）

1. 在服务器根目录新建 `mypack/`。
2. 放入 `.mcaddon`、`.mcpack`（也接受 `.zip`）。
3. 启动服务器，或在游戏内主菜单点「扫描与导入」，或控制台执行 `/mypack import`。
4. 插件读取压缩包内每个 `manifest.json`，按 `modules[].type` 分流：
   - `data` → `development_behavior_packs/<名称>`
   - `resources` → `development_resource_packs/<名称>`
5. 目录名取 `header.name`，非法字符替换为 `_`，重名自动加 `_2`、`_3`；按 UUID+版本判重，已存在则跳过。
6. 导入成功后默认把原压缩包重命名为 `xxx.mcpack.imported`；`IMPORT_DONE=delete` 可直接删除，其它值保留原文件。
7. 新包按首次发现规则默认启用（同 UUID 取最新版本）并写入世界配置；**重启服务器后**才真正加载。

限制：只支持 ZIP 的 store/deflate，不支持加密包、分卷包，也不会递归解压内层压缩包。

## 状态

| 状态 | 图标 | 含义 |
| --- | --- | --- |
| 加载成功 | ● 绿 | 日志 `Pack Stack` 中存在该 UUID 的选中版本 |
| 已写入 | ● 青 | 资源包专用：世界配置已包含选中版本；由客户端加载，服务端不记录 |
| 需要重启 | ● 黄 | 配置已写好，但当前进程尚未加载；重启后生效 |
| 加载失败 | ● 红 | 已写入世界配置，但日志里没有该版本 |
| 缺失 | ● 橙 | 选中版本在磁盘上找不到（目录被删/改名） |
| 未启用 | ● 灰 | 该 UUID 当前没有选中版本 |
| 未判定 | ● 灰 | 日志里没有 `Pack Stack`，且本次没有写入 |

## 权限

- OP 始终可用；控制台（`sender` 为空）始终可用。
- `ACCESS_MODE=all`：所有玩家可用。
- `ACCESS_MODE=whitelist`：`WHITELIST` 中的玩家名或 XUID 可用。
- `ACCESS_MODE=op`：仅 OP。
- 该权限只控制插件菜单/指令，不影响游戏内 OP。

## 资源包说明

BDS 1.21.93 的启动日志 `Pack Stack` 只列行为包，资源包没有对应的加载成功/失败日志（`/packstack` 指令是更高版本才加入的）。因此：

- 资源包状态最多只能校验「世界配置是否包含选中版本」，显示为「已写入」。
- 客户端进服时由客户端加载资源包；如服务器要求强制资源包，可在 `server.properties` 设 `texturepack-required=true`。
- 运行中修改资源包选择需要重启服务器；客户端侧还取决于客户端缓存与重新进入服务器。

## 测试

仓库自带不依赖游戏服进程的静态测试：

```bash
npm test
```

包含：

- `test/test_menu2.js`：vm 加载 `main.js`，stub 表单/玩家，验证主菜单 6 按钮、全部包批量管理（`[BP]`/`[RP]` 标签）、二级菜单、列表/详情路径、批量开关、冲突处理、扫描导入结果页，并检查表单无 `§7`/`§8`。
- `test/test_zip.js`：直接调用 `zZipRead`，读取 store 与 deflate 两种真实 `.mcpack`。
- `test/test_import.js`：假 `File`/`data` + 临时目录，导入 `.mcpack` 与含 BP+RP 的 `.mcaddon`，校验输出文件、二进制一致性、原包重命名、二次运行不重复导入。

CI 见 [`.github/workflows/syntax.yml`](.github/workflows/syntax.yml)（`node --check` + 三个测试）。

## 项目结构

```text
AutoPack-LLSE/
├── AutoPack/                 # 直接复制到服务器 plugins/ 的插件目录
│   ├── main.js
│   └── manifest.json
├── config.example.json       # 配置模板
├── test/                     # 静态测试与 fixtures
├── docs/screenshots/         # 菜单截图（待补充）
├── .github/workflows/        # CI
├── CHANGELOG.md
├── README.en.md
└── LICENSE
```

## 已知限制

- `Pack Stack` 解析依赖 BDS 日志格式 `[SERVER] Pack Stack - [NN][名称] [packid_ver][uuid_版本] [path][路径]`；升级 BDS 后若格式变化需调整 `parsePackLine`。
- 只管理 `level-name` 指向的世界；切换世界需要改 `WORLD_NAME`/`server.properties` 后 `reload` 或重启。
- 运行中修改包或世界 JSON：配置立即写盘，但要重启服务器才生效；插件不会自动重启。
- 不要手动修改世界 JSON 中由插件托管的条目（下次启动会被覆盖）；插件不认识的条目会保留。
- 自定义包目录名不要以 `vanilla`、`chemistry`、`editor`、`experimental_`、`server_editor_library`、`education`、`persona` 开头。
- BDS 日志有缓冲，强杀进程可能丢失最后一段；请用 `stop` 正常关服。
- 导入只支持 ZIP 的 store/deflate；不支持加密包、分卷包，也不会递归解压内层压缩包。
- 同一路径下手工放入的包不会被自动清理。

## 致谢

- ZIP 读取（`inflateRaw` / 中央目录解析 / base64、UTF-8 辅助）改编自作者自己的 xyz_v3 项目，并已获得原 xyz 项目作者授权。
- 插件基于 [LeviLamina](https://github.com/LiteLDev/LeviLamina) 与 [Legacy Script Engine](https://github.com/LiteLDev/LeviScriptEngine)。
- 菜单与文件 API 的用法参考了 LLSE 社区插件。

## 许可证

[MIT](LICENSE) © 2026 dsh_work
