---
name: zalvryx-core-dev
description: "Core architecture, development, modularization, security hardening, and release workflow for Zalvryx Plus (Node.js 24 ESM + .NET 10 Win32). Use when: modifying server.mjs, src/plus/, host/src/, studio/src/, services/pulse-x-service/, or cutting releases. Do NOT use when: merely operating MCP tools on user tasks (use zalvryx-agent-ops) or modeling 3D assets (use blender-hd-mastery)."
---

# Zalvryx Core Dev

## Trigger & Scope

Use this skill when designing, refactoring, securing, building, or releasing `zalvryx-plus` (`v9.9.x`). It covers Node.js 24 ESM, `.NET 10` (`net10.0-windows10.0.19041.0`), MCP protocol contracts, and Git release hygiene.

## Fast Workflow

1. Inspect real files before editing. Check `git branch --show-current`, `git status -s`, and `package.json`.
2. Preserve hard invariants:
   - `ZALVRYX_TOOL_MODE=cloudflare` default (2 tools: `search` and `execute`, >= 90% `tools/list` reduction).
   - `ZALVRYX_SECURITY_PROFILE=personal` default (`strict` opt-in) and `ZALVRYX_REMOTE_POLICY=balanced` default.
   - `deliverInVm`, `_runWithSecurity`, `validateSafePath`, `guards.mjs`, `redactor.mjs`, and `403` on `/ui` and `/admin/*` behind tunnel headers.
3. For `.NET 10` changes in `services/pulse-x-service/`:
   - Stop only `ZalvryxPulseX.exe` (never `WindowsTerminal` or `:8765`).
   - Run `dotnet publish -c Release -r win-x64 --self-contained true -o services/pulse-x-service/bin/publish` using the `.NET 10` SDK in `%LOCALAPPDATA%\Microsoft\dotnet`.
4. Keep version numbers synchronized in `package.json`, `host/src/version.mjs`, `services/pulse-x-service/Program.cs`, `src/remote/local-dashboard.mjs`, `README.md`, `CHANGELOG.md`, and version assertions in `tests/`.
5. Run `npm run audit:all` (must exit 0 without `--test-force-exit`), `npm run bench -- --quick`, `npm run remote:check`, and `node bin/zalvryx-plus.mjs doctor --json`.

## Guardrails & Verification

- Never commit local user paths, tokens, PINs, temporary renders, or `%USERPROFILE%\.gemini\` files.
- Always use `.unref?.()` and `finally` cleanup for new timers and child processes.
- Never run `git push --force`, revoke paired OAuth clients in DPAPI, or close user Chrome tabs.
