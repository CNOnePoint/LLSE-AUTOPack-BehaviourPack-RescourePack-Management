# AutoPack-LLSE

A behavior pack / resource pack manager for **Minecraft Bedrock servers** running [LeviLamina](https://github.com/LiteLDev/LeviLamina) with [Legacy Script Engine](https://github.com/LiteLDev/LeviScriptEngine).

Scan, select, toggle and import packs in-game. AutoPack maintains `world_behavior_packs.json` / `world_resource_packs.json`, then checks the server log on startup and reports each pack's load status.

[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-LeviLamina%20%7C%20LLSE-blue.svg)]()
[![Version](https://img.shields.io/badge/version-1.1.2-orange.svg)](CHANGELOG.md)

## Background

The motivation is simple: some players on my server can't edit world files — some can't even copy and paste. Every pack change used to mean an admin manually editing `world_behavior_packs.json` / `world_resource_packs.json`, which was slow and error-prone. AutoPack moves those steps into an in-game menu so authorized members can do it themselves and admins spend less time on repetitive work.

## Features

- **Auto scan**: world pack folders, `development_behavior_packs` / `development_resource_packs`, and server-root `behavior_packs` / `resource_packs`.
- **One version per UUID**: newest version is selected on first discovery; a manual choice pins that version.
- **World JSON management**: writes only the selected versions, keeps foreign entries, creates `.autopack.bak` before changes, skips identical writes.
- **Log verification**: parses `Pack Stack` after startup and reports loaded / failed / missing / restart-required / disabled / written.
- **In-game menus**: batch-manage every pack straight from the main menu; separate behavior/resource pack menus with list, detail, version radio, per-pack toggle, batch switch form and conflict confirmation.
- **mypack import**: drop `.mcaddon` / `.mcpack` into `mypack/`; they are extracted to `development_*` on startup or on demand, then the source can be deleted or renamed.
- **Access modes**: `all` / `whitelist` / `op`; console is always allowed.
- **Console subcommands**: `status`, `list`, `toggle`, `rescan`, `apply`, `import`, `test`, `reload`.

## Compatibility

| Item | Version |
| --- | --- |
| Bedrock Dedicated Server | 1.21.93.1 (tested) |
| LeviLamina | 1.4.4 (tested) |
| Legacy Script Engine (QuickJS) | 0.13.2 (tested) |
| OS | Windows tested; paths use `/` internally, Linux untested |

## Installation

1. Make sure `plugins/legacy-script-engine-quickjs` is installed.
2. Copy the whole `AutoPack/` folder from this repository into the server's `plugins/` directory, so you get `plugins/AutoPack/`.
3. Restart the server. On first start `config.json` and `packs.json` are generated, packs are scanned, and world pack JSON is written.
4. Run `/mypack` in game, or `mypack` from the console.

> **Back up your world first.** AutoPack rewrites `worlds/<world>/world_behavior_packs.json` and `world_resource_packs.json`. Copy the world folder before the first run.

## Quick start

1. Open `/mypack` in game.
2. Choose **Behavior packs** or **Resource packs**; to manage everything at once, choose **Batch manage (all packs)**.
3. Open **Pack list** to view name, version, path and status. Open a pack to switch its version or disable it.
4. Use **Batch manage** in the type menu to toggle many packs at once.
5. To import, put `.mcaddon` / `.mcpack` files into `mypack/`, then use **Scan & import**.
6. Toggling a pack while the server is running marks it **Restart required**; restart the server to actually (un)load it.

## Menu

```
/mypack
├── Behavior packs (enabled count)
│   ├── Pack list          → detail (version radio / disable / back)
│   └── Batch manage       → submit → conflict prompt → result
├── Resource packs (enabled count)
│   ├── Pack list
│   └── Batch manage
├── Batch manage (all packs) → labels use [BP]/[RP]
├── Scan & import (pending files in mypack)
├── Status report
└── Close
```

## Commands

| Command | Description |
| --- | --- |
| `/mypack` | Open menu (player); help in console |
| `/mypack help` | Show help |
| `/mypack status` | Print the load status report |
| `/mypack list [bp\|rp]` | List packs with versions, paths and status |
| `/mypack toggle <name-or-uuid> [version\|on\|off]` | Switch version / disable / enable |
| `/mypack rescan` | Rescan pack folders and apply selections |
| `/mypack apply` | Rewrite world pack JSON from current selections |
| `/mypack import` | Scan and extract `mypack/` now |
| `/mypack test` | Run the configured self-test function |
| `/mypack reload` | Reload config, rescan, re-analyze |
| `/mypack formtest` | Check whether `addSwitch` works on this engine (debug) |

## Configuration (`config.json`)

Generated on first run. See [`config.example.json`](config.example.json) for a template.

| Key | Default | Description |
| --- | --- | --- |
| `COMMAND` | `mypack` | Command name |
| `SERVER_ROOT` | `.` | Server root; `.` means the process working directory |
| `WORLD_NAME` | `""` | World name; empty = read `level-name` from `server.properties` |
| `LOG_FILE` | `./logs/latest.log` | Log used for status analysis |
| `SCAN_WORLD_DIRS` | `true` | Scan pack folders inside the world directory |
| `SCAN_SERVER_DIRS` | `true` | Scan server-root pack folders |
| `SCAN_DEVELOPMENT_DIRS` | `true` | Scan `development_*` folders |
| `EXCLUDE_PREFIXES` | official prefixes | Folder-name prefixes to exclude |
| `ACCESS_MODE` | `all` | `all` / `whitelist` / `op` |
| `WHITELIST` | `[]` | Player names or XUIDs, case-insensitive |
| `AUTO_APPLY` | `true` | Write world pack JSON on startup |
| `IMPORT_ENABLED` | `true` | Scan and extract the import folder on startup |
| `IMPORT_DIR` | `mypack` | Import folder, relative to server root |
| `IMPORT_DONE` | `rename` | `rename` / `delete` / keep anything else |
| `IMPORT_RENAME_SUFFIX` | `.imported` | Rename suffix; duplicates get `.1`, `.2` |
| `IMPORT_TARGET` | `development` | Extraction target (`development_*` only) |
| `SELF_TEST_ON_START` | `false` | Run the self-test function on startup |
| `SELF_TEST_FUNCTION` | `""` | Self-test function name, e.g. `autopack_test` |
| `ANALYZE_RETRY_TIMES` | `20` | Retries while waiting for `Pack Stack` |
| `ANALYZE_RETRY_MS` | `3000` | Delay between retries (ms) |
| `DEBUG` | `false` | Debug logging |

Default excluded prefixes: `vanilla`, `chemistry`, `editor`, `experimental_`, `server_editor_library`, `education`, `persona`.

## Importing packs

1. Create `mypack/` in the server root.
2. Put `.mcaddon`, `.mcpack` (or `.zip`) files inside.
3. Restart, or use **Scan & import**, or run `/mypack import`.
4. Every `manifest.json` inside the archive is inspected:
   - `modules[].type == data` → `development_behavior_packs/<name>`
   - `modules[].type == resources` → `development_resource_packs/<name>`
5. The folder name comes from `header.name` (sanitized, de-duplicated with `_2`, `_3`); packs already installed with the same UUID+version are skipped.
6. After a successful import the source is renamed to `xxx.mcpack.imported` by default.
7. New packs are enabled by default (newest version per UUID) and written to the world config; **restart** to actually load them.

Limitations: ZIP store/deflate only; no encrypted or multi-volume archives; nested archives are not extracted recursively.

## Status

| Status | Meaning |
| --- | --- |
| Loaded | The selected version appears in `Pack Stack` |
| Written | Resource packs: world config contains the version; loaded by the client, not logged by the server |
| Restart required | Config written, current process has not loaded it yet |
| Failed | Written to world config, but absent from the log |
| Missing | Selected version no longer exists on disk |
| Disabled | No version selected for this UUID |
| Unknown | No `Pack Stack` in the log and nothing written this startup |

## Permissions

- OPs and the console always pass.
- `ACCESS_MODE=all`: everyone.
- `ACCESS_MODE=whitelist`: names/XUIDs in `WHITELIST`.
- `ACCESS_MODE=op`: OPs only.

## Resource pack notes

On BDS 1.21.93 the startup `Pack Stack` only lists behavior packs; resource packs have no success/failure log line (`/packstack` arrived in later versions). AutoPack therefore reports resource packs as **Written** when the world config contains the selected version. Clients load them on join; use `texturepack-required=true` if the server should require them. Changing resource packs while running needs a server restart.

## Tests

The repository ships tests that do not need a running server:

```bash
npm test
```

- `test/test_menu2.js` — loads `main.js` in a VM, stubs forms/players, walks the 6-button main menu, the all-pack batch form (`[BP]`/`[RP]` labels), the type menus, batch conflict flow and scan/import result form, and asserts no `§7`/`§8`.
- `test/test_zip.js` — reads store- and deflate-compressed `.mcpack` fixtures through `zZipRead`.
- `test/test_import.js` — imports an `.mcpack` and an `.mcaddon` (BP+RP) into a temp root with fake `File`/`data`, checks bytes, source rename and idempotency.

CI: [`.github/workflows/syntax.yml`](.github/workflows/syntax.yml).

## Project layout

```text
AutoPack-LLSE/
├── AutoPack/                 # copy this folder to plugins/
│   ├── main.js
│   └── manifest.json
├── config.example.json
├── test/
├── docs/screenshots/
├── .github/workflows/
├── CHANGELOG.md
├── README.md
├── README.en.md
└── LICENSE
```

## Known limitations

- `Pack Stack` parsing depends on the BDS log format; re-check `parsePackLine` after BDS upgrades.
- Only the world named by `level-name` (or `WORLD_NAME`) is managed.
- Runtime pack/JSON changes need a server restart; AutoPack never restarts the server itself.
- Entries managed by AutoPack in the world JSON are overwritten on the next start; unknown entries are preserved.
- Custom pack folder names must not start with an excluded prefix.
- BDS buffers its log; use `stop` instead of killing the process, or the last lines may be lost.
- ZIP store/deflate only; no encrypted, multi-volume or nested archives.

## Credits

- ZIP reading (inflate, central directory, base64/UTF-8 helpers) is adapted from the author's own xyz_v3 project, with permission from the original xyz project author.
- Built on [LeviLamina](https://github.com/LiteLDev/LeviLamina) and [Legacy Script Engine](https://github.com/LiteLDev/LeviScriptEngine).

## License

[MIT](LICENSE) © 2026 dsh_work
