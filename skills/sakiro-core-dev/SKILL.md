---
name: sakiro-core-dev
description: "Core architecture, development, modularization, OAuth 2.1 + AgentRegistry hardening, .NET 10 ShunX builds, and release workflow for Sakiro v2.0.0 (by Saniko). Use when: modifying server.mjs, src/plus/, src/remote/, host/src/, studio/src/, services/shunx-service/, or cutting releases. Do NOT use when: merely operating MCP tools on user tasks (use sakiro-agent-ops) or modeling 3D assets (use blender-hd-mastery)."
---

# Sakiro Core Dev (v2.0.0)

## Stage 1: Trigger, Scope & Architecture Map

Use this skill when designing, refactoring, securing, building, testing, or releasing **Sakiro v2.0.0** (Node.js 24 ESM + `.NET 10` Win32 `SakiroShunX.exe`).

- **Entry & Kernel:** `server.mjs`, `bin/sakiro.mjs`, `src/plus/plus-kernel.mjs`, `src/plus/domain-specs.mjs`, `src/plus/guide-handler.mjs`.
- **Cloudflare Code Mode:** `src/plus/code-mode.mjs`, `src/plus/code-mode/sdk-facades.mjs`, `src/plus/dts-generator.mjs`, `src/plus/dts-synonyms.mjs`.
- **Shell & Security:** `host/src/domains/shell.mjs`, `host/src/domains/shell-session.mjs`, `host/src/security/guards.mjs`, `host/src/engine.mjs`.
- **ShunX (.NET 10):** `services/shunx-service/SakiroShunX.csproj`, `Program.cs`, `Uia/{SemanticUnderstandEngine,UiaIndexerCache}.cs`, `Overlay/{FramePacer75Hz,DIBSectionSurface,BurstSuppressor,GeminiHudController,AgyHudController,CompactHudRenderer,HudStateMachine,SkydiveHudWindow,TrayKillSwitch,PulseConfigManager,HudAudioMixer}.cs`.
- **Remote & OAuth 2.1:** `src/remote/{remote-gateway,remote-cli,local-dashboard,oauth-router,oauth-store,agent-registry,remote-policy,tunnel-adapter}.mjs`.
- **BlenderEngine:** `src/plus/blender-hd.mjs`, `studio/scripts/blender_engine/{session_manager,geometry_ops,style_pipelines,lighting_render,rig_anim_camera,quality_auditor}.py`.

## Stage 2: Build, Contract & Release Workflow

1. **Inspect before editing:** check `git branch --show-current`, `git status -s`, and `package.json`.
2. **Preserve core invariants:**
   - Tool modes: `cloudflare` 2-tool default (`search` + `execute`, 90.1% reduction), opt-in `compact` (4 tools), opt-in `full` (9 Mega-Domains).
   - OAuth 2.1 + `AgentRegistry`: **15s refresh grace window** (prevents 15-min PIN churn) and deterministic `main` / `worker-1` / `worker-2` slots.
   - Minimalist **7-line CLI** output for `sakiro remote`.
   - Security boundaries: `deliverInVm`, `_runWithSecurity`, `validateSafePath`, `guards.mjs`, `redactor.mjs`, and `403` on `/ui` and `/admin/*` behind tunnel headers.
3. **ShunX `.NET 10` build (when modifying `services/shunx-service/`):**
   - Stop only `SakiroShunX.exe` (never `WindowsTerminal` or `:8765`).
   - Run `"$env:LOCALAPPDATA\Microsoft\dotnet\dotnet.exe" publish services/shunx-service/SakiroShunX.csproj -c Release -r win-x64 --self-contained true -o services/shunx-service/bin/publish` (`0` errors, `0` warnings).
   - Relaunch `SakiroShunX.exe` and confirm healthy status via `sakiro remote` / `shunx_service`.
4. **Release gates:** run `node scripts/validate-skills.mjs`, `npm run audit:all` (exit 0 without `--test-force-exit`), `npm run bench`, and `npm run remote:check`.

## Stage 3: Guardrails & Verification

- Never commit local user paths, tokens, PINs, temporary renders, or global config directories.
- Clean timers with `.unref?.()` and `clearTimeout` in `finally`; close idle warm shell handles deterministically.
- Never run `git push --force`, revoke paired OAuth clients in DPAPI, or close user Chrome tabs.

## Autoactualización de Skill

Al completar tareas relevantes en este dominio, actualiza este skill en estilo **ADD-first** (agrega hechos verificados, invariantes nuevas y la fecha `YYYY-MM-DD`; evita borrar reglas activas sin reemplazo confirmado).
