# Zulvako Tools & CLI Reference

## Tool Modes (`ZULVAKO_TOOL_MODE`)

- **`cloudflare` (default):** 2 tools (`search`, `execute`) — 90%+ smaller `tools/list` payload.
- **`compact` (opt-in):** 4 tools (`Search`, `Code`, `Terminal`, `Plus`).
- **`full` (opt-in):** 9 Mega-Domain tools (`Workspace`, `Terminal`, `System`, `Web`, `Code`, `Blender`, `Video`, `RobloxStudio`, `Guide`).

## CLI Subcommands (`zulvako`)

- `zulvako init --clients antigravity,claude,cursor,windsurf,vscode [--mode cloudflare] [--profile personal] [--dry-run]`
- `zulvako status`
- `zulvako doctor`
- `zulvako remote`
- `zulvako release-manifest`

## Code Mode Runtime Helpers (`execute`)

`workspace`, `files`, `sh`, `jobs`, `desktop`, `pulse`, `browser`, `video`, `blender`, `docs`, `web`, `sys`, `roblox`, `audio`, `state`, `snippets`, `plugins`, `help`, `batch`, `mapLimit`, `retry`, `sleep`.
