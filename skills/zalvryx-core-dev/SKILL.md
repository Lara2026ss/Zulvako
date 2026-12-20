---
name: zalvryx-core-dev
description: "Core architecture, development, modularization, security hardening, and release workflow for Zalvryx Plus v10.0.1 (Node.js 24 ESM + .NET 10 Win32). Use when: modifying server.mjs, src/plus/, host/src/, studio/src/, services/pulse-x-service/, or cutting releases. Do NOT use when: merely operating MCP tools on user tasks (use zalvryx-agent-ops) or modeling 3D assets (use blender-hd-mastery)."
---

# Zalvryx Core Dev (v10.0.1)

## Trigger & Scope

Use this skill when designing, refactoring, securing, compiling, testing, or releasing `zalvryx-plus` (`v9.9.x`). Covers Node.js 24 ESM, `.NET 10` (`net10.0-windows10.0.19041.0`), Cloudflare 2-tool Code Mode, Pulse X Win32 service, and release hygiene.

## Architecture Map

- **Entry & Kernel:** `server.mjs`, `src/plus/plus-kernel.mjs`, `src/plus/domain-specs.mjs`, `src/plus/guide-handler.mjs`.
- **Cloudflare Code Mode:** `src/plus/code-mode.mjs`, `src/plus/code-mode/sdk-facades.mjs`, `src/plus/dts-generator.mjs`, `src/plus/dts-synonyms.mjs`.
- **Shell & Security:** `host/src/domains/shell.mjs`, `host/src/domains/shell-session.mjs` (pre-warmed `default_session`), `host/src/security/guards.mjs`, `host/src/engine.mjs`.
- **Pulse X (.NET 10):** `services/pulse-x-service/Program.cs`, `Uia/SemanticUnderstandEngine.cs`, `Uia/UiaIndexerCache.cs`, `Overlay/SkydiveHudWindow.cs` (`< 700` lines), `Overlay/SkydiveHudWindow.Config.cs`, `Overlay/PulseConfigManager.cs`, `Overlay/Hud3DIconRenderer.cs`, `Overlay/HudAudioMixer.cs`.
- **Remote Gateway:** `src/remote/remote-gateway.mjs`, `src/remote/local-dashboard.mjs`, `src/remote/oauth-router.mjs`, `src/remote/tunnel-adapter.mjs`.
- **Blender HD:** `src/plus/blender-hd.mjs`, `studio/scripts/blender_pro/{bmesh_toolkit,pbr_shaders,studio_rig,quality_gate}.py`.

## Fast Release & Build Workflow

1. Inspect real files before editing. Check `git branch --show-current`, `git status -s`, and `package.json`.
2. Preserve hard invariants:
   - `ZALVRYX_TOOL_MODE=compact` default (4 tools: `Search`, `Code`, `Terminal`, `Plus`) with opt-in `cloudflare` (2 tools, >= 90% `tools/list` reduction) and `full` (9 Mega-Domains).
   - `ZALVRYX_SECURITY_PROFILE=personal` default (`strict` opt-in) and `ZALVRYX_REMOTE_POLICY=balanced` default.
   - `deliverInVm`, `_runWithSecurity`, `validateSafePath`, `guards.mjs`, `redactor.mjs`, and `403` on `/ui` and `/admin/*` behind tunnel headers.
3. For `.NET 10` changes in `services/pulse-x-service/`:
   - Stop ONLY `ZalvryxPulseX.exe` (never `WindowsTerminal` or `:8765`).
   - Run `"$env:LOCALAPPDATA\Microsoft\dotnet\dotnet.exe" publish services/pulse-x-service/ZalvryxPulseX.csproj -c Release -r win-x64 --self-contained true -o services/pulse-x-service/bin/publish` (`0` errors, `0` warnings).
   - Relaunch `services/pulse-x-service/bin/publish/ZalvryxPulseX.exe` and verify `node bin/zalvryx-plus.mjs pulse status --json`.
4. Synchronize version across `package.json`, `host/src/version.mjs`, `services/pulse-x-service/Program.cs`, `src/remote/local-dashboard.mjs`, `README.md`, `CHANGELOG.md`, and `tests/security.test.mjs`.
5. Run all release gates: `npm run audit:all` (must exit 0 without `--test-force-exit`), `npm run bench`, `npm run remote:check`, and `node bin/zalvryx-plus.mjs doctor --json`.

## Guardrails & Verification

- Never commit local user home paths, tokens, PINs, temporary renders, or `%USERPROFILE%\.gemini\` files.
- Always use `.unref?.()` and `finally` cleanup for timers and child processes (including idle warm shell handles).
- Never run `git push --force`, revoke paired OAuth clients in DPAPI, or close user Chrome tabs.
