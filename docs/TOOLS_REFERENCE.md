# Sakiro Tools, CLI & Environment Reference

This reference is grounded directly in **Sakiro** (by Saniko) `v2.0.0` (`bin/sakiro.mjs`, `src/plus/domain-specs.mjs`, and `scripts/audit-actions.mjs`). The legacy `bin/zulvako.mjs` entrypoint remains as a thin deprecation forwarder to `bin/sakiro.mjs`.

---

## 1. Tool Modes (`SAKIRO_TOOL_MODE` / legacy `ZULVAKO_TOOL_MODE`)

| Mode | Exposed MCP Tools | Token Footprint | When to Use |
|---|---|---|---|
| `cloudflare` *(default)* | **2 tools:** `search`, `execute` | Lowest (**>90% reduction** vs flat schemas) | Recommended for all modern coding and desktop agents |
| `compact` *(opt-in)* | **4 tools:** `Search`, `Code`, `Terminal`, `Plus` | Low | Clients that prefer explicit `Terminal` and `Plus` entrypoints |
| `full` *(opt-in)* | **9 tools:** one per Mega-Domain | Higher | Legacy clients requiring direct per-domain tool routing |

---

## 2. The 9 Mega-Domains (617 Audited Actions)

Verified via `node scripts/audit-actions.mjs --json` (`0` issues, `100%` `.d.ts` parity):

1. **Workspace (59 actions):** ShunX (`SakiroShunX.exe`, 75 FPS .NET 10) UIA + `Windows.Media.Ocr` semantic perception (`desktop.understand`, `desktop.see`, `desktop.hud`, `desktop.pastePrompt`), `pulse(steps)`, file read/write/patch/search, Office/PDF/CSV processing.
2. **Terminal (28 actions):** Pre-warmed persistent PowerShell session (~25–80 ms, UTF-8), cold shell option, shell-less `sh.exec(bin, args)`, and `JobManager` async jobs with 200-line ring buffer and Windows process-tree teardown.
3. **System (27 actions):** Hardware/OS telemetry (CPU, RAM, disks, processes, services), clipboard, environment inspection, DPAPI vault, and active security policy queries.
4. **Web (21 actions):** Chrome/Edge DevTools Protocol (`browser.*` / `cdp_*`) in isolated profiles with `STALE_SNAPSHOT_REF` protection, SSRF-guarded HTTP fetch, and network diagnostics.
5. **Code (5 actions):** Cloudflare Code Mode `node:vm` runtime with `deliverInVm` realm isolation, compiled script caching, concurrency helpers, session state, and reusable snippets.
6. **Blender (135 actions):** Blender 5.x HD 5-stage procedural modeling pipeline (`plan -> blockout -> refine -> lookdev PBR -> audit`), image-to-3D (`blender.fromImage`), camera/lighting rigs, and renders.
7. **Video (75 actions):** `TimelineProject` -> Remotion 4 editorial pipeline, FFmpeg processing, `yt-dlp` video/subtitle downloads, word-synced TTS, Auto-Foley, BGM `-14 LUFS` mixing, and procedural SFX/audio.
8. **RobloxStudio (258 actions):** Live bridge to Roblox Studio across 16 subdomains (instances, Luau scripts, world, terrain, lighting, UI, physics, rigging, playtest, and asset inspection).
9. **Guide (9 actions):** Live Mega-Domain catalog, tokenized `.d.ts` search, executable recipes, `doctor` health checks, plugins, and skill inspection.

---

## 3. Code Mode `execute` Runtime Helpers

Inside `execute({ code, timeout_ms, max_calls, max_output_chars, compact, session_id })`, the following globals are pre-injected in the isolated `node:vm` context:

| Namespace / Helper | Role |
|---|---|
| `workspace`, `files`, `docs` | Filesystem read/write/patch/glob/grep and Office/PDF/CSV document tools |
| `desktop`, `pulse` | ShunX (`SakiroShunX.exe`, 75 FPS .NET 10) UIA+OCR perception, HUD notifications, and batched UI steps |
| `sh`, `jobs` | Pre-warmed PowerShell (`sh`), shell-less `sh.exec`, and async `JobManager` |
| `browser`, `web` | Isolated Chrome/Edge CDP automation and SSRF-protected HTTP fetch |
| `blender`, `video`, `audio`, `roblox` | Studio pipelines for Blender 5.x, Remotion/FFmpeg/yt-dlp, audio DSP, and Roblox Studio |
| `sys`, `debug` | Windows telemetry, processes, clipboard, and diagnostics |
| `state`, `snippets`, `plugins`, `help` | Per-session KV store, saved code snippets, user plugins, and live catalog help |
| `parallel`, `batch`, `mapLimit`, `retry`, `sleep` | Async orchestration with bounded concurrency, `stopOnError`, and `AbortSignal` |

---

## 4. CLI Subcommands (`bin/sakiro.mjs`)

| Command | Flags & Usage |
|---|---|
| `sakiro help` | Show CLI usage (`--help`, `-h`) |
| `sakiro init` | `--clients antigravity,claude,cursor,windsurf,vscode --mode cloudflare --profile personal [--dry-run]` |
| `sakiro remote` | `[--check-only] [--local-only] [--tunnel auto\|tailscale\|cloudflared\|ngrok\|none] [--port <N\|auto>] [--public-url <url>] [--policy readonly\|balanced\|full] [--tool-mode cloudflare\|compact\|full] [--tray] [--new-pin] [--no-interactive] [--plain] [--json]` |
| `sakiro status` | `[--json]` — Inspect active server, remote gateway, and ShunX state |
| `sakiro doctor` | `[--fix]` — Run runtime, bridge, and configuration diagnostics |
| `sakiro logs` | `[--lines <N>\|-n <N>] [--json]` — Tail rotating `%LOCALAPPDATA%\SakiroHost\logs\remote.log` |
| `sakiro pin` | `[--json]` — Helper for emitting or viewing the 6-digit OAuth pairing PIN |
| `sakiro hud` / `shunx` / `pulse` | `<on\|off\|toggle\|hud on\|off\|toggle\|sound on\|off\|start\|stop\|restart\|status>` |
| `sakiro bench` | Execute Code Mode & payload benchmarks |
| `sakiro audit` | Run programmatic action & contract audit |
| `sakiro release-manifest` | Generate deterministic release verification manifest |

---

## 5. Environment Variables

`SAKIRO_*` is the primary prefix; legacy `ZULVAKO_*` variables are accepted as backward-compatible fallbacks across `bin/`, `src/`, and `host/`:

| Variable | Category | Purpose |
|---|---|---|
| `ZULVAKO_TOOL_MODE` | Core MCP | Tool mode: `cloudflare` (default), `compact`, or `full` |
| `ZULVAKO_SECURITY_PROFILE` | Security | Local guard profile: `personal` (default) or `strict` |
| `ZULVAKO_SECURITY` | Security | Legacy/override security mode flag |
| `ZULVAKO_AUDIT_LOG` | Security | Path or toggle for structured security audit log output |
| `ZULVAKO_AUTH_VAULT_DIR` | Security | Custom directory for OAuth/DPAPI encrypted vault storage |
| `ZULVAKO_REMOTE_POLICY` | Remote | Remote gateway policy: `readonly`, `balanced` (default), or `full` |
| `ZULVAKO_REMOTE_PORT` | Remote | Loopback port for Streamable HTTP gateway (default `8765`) |
| `ZULVAKO_REMOTE_TOOL_MODE` | Remote | Tool mode exposed on `/mcp` remote endpoint (default `cloudflare`) |
| `ZULVAKO_PULSE_X_PORT` | Pulse X | Localhost port for the .NET 10 Pulse X daemon |
| `ZULVAKO_PULSE_CONFIG_PATH` | Pulse X | Override path for Pulse X JSON configuration |
| `ZULVAKO_PULSE_HUD` | Pulse X | Enable/disable Sakura floating HUD (`1` / `0`) |
| `ZULVAKO_PULSE_HUD_MUTE` | Pulse X | Mute Pulse X HUD sound effects (`1` / `0`) |
| `ZULVAKO_AGENT_NOTCH` | Pulse X | Toggle compact top-edge agent notch indicator |
| `ZULVAKO_GUI_PROMPT` | Pulse X | Enable/disable GUI confirmation prompt bridge |
| `ZULVAKO_LIVE_STREAM` | Pulse X | Toggle live frame streaming mode |
| `ZULVAKO_ALREADY_RUNNING` | Runtime | Internal guard preventing duplicate daemon spawns |
| `ZULVAKO_NO_SHELL_PREWARM` | Terminal | Set to `1` to skip background PowerShell pre-warming |
| `ZULVAKO_BG_SERVICE_PORT` | Runtime | Loopback port for background helper service |
| `ZULVAKO_PLUGINS_DIR` | Extensions | Directory scanned for user JavaScript plugins |
| `ZULVAKO_SNIPPETS_DIR` | Extensions | Directory storing reusable Code Mode snippets |
| `ZULVAKO_CREATIVE_PROJECT_DIR` | Studio | Workspace root for creative studio projects |
| `ZULVAKO_DEPTH_API_URL` | Blender | Optional local depth-estimation endpoint for image-to-3D |
| `ZULVAKO_MEDIA_DIR` | Video | Output directory for downloaded/rendered media assets |
| `ZULVAKO_VIDEO_CACHE_DIR` | Video | Cache directory for intermediate video/subtitle artifacts |
| `ZULVAKO_VIDEO_SESSIONS_DIR` | Video | Directory for persistent `TimelineProject` session state |
