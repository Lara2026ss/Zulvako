# Changelog

## [10.0.2] - 2026-12-20
### Changed
- **Classic Jelly3D Pulse X HUD Stability & Animations (`SkydiveHudWindow.cs`, `Program.cs`):**
  - Preserves the classic 36 glossy jelly icons (`Assets/icons/`), viscous object-shape morphing (`Jelly3DRenderer.cs`) and `morph_1..4.wav` + `sfx_despawn.wav` audio alongside the 5-way user toggle (`PulseConfigManager.cs`).
  - Prevents unexpected mid-task disappearance: raised minimum active TTL to `300s` (`180s` standby), pauses TTL expiration while the interactive drawer is open, and routes TTL exits through smooth `detransform -> fadeout` instead of abrupt hide.
  - Upgraded spring drop-in spawn (`enter`, `520ms`) and elastic upward despawn (`detransform 780ms -> fadeout 540ms` cubic ease-in-out).
  - Upgraded click-to-open drawer (`BaseCanvasH = 286`): richer thoughts/activity trail (`up to 8`) with counter in `gemini_app`, and a dedicated **current thought banner + step list with `(done/total)` progress** in `antigravity`.

## [10.0.1] - 2026-12-20
### Changed
- **4-Tool `compact` Mode as New Default (`plus-kernel.mjs`, `domain-specs.mjs`, `server.mjs`, `remote-gateway.mjs`, `remote-cli.mjs`, `local-dashboard.mjs`, `guide-handler.mjs`):** `tools/list` now defaults to `compact` exposing exactly 4 clean tools: **`Search`**, **`Code`**, **`Terminal`** (pre-warmed Windows shell with `run`/`exec_file`/`session`/`bg`/`job_*`), and **`Plus`** (direct dispatcher `{ domain, action, args?, dry_run? }` across all 9 Mega-Domains with `_runWithSecurity`, Flight Recorder, `closest_actions`, and `_mcp_images`).
- **Backwards Compatibility:** `ZALVRYX_TOOL_MODE=cloudflare` (2 tools: `search` + `execute`, `>90%` reduction) and `ZALVRYX_TOOL_MODE=full` (9 Mega-Domains) remain fully supported opt-in modes.

### Added
- **Tests (`tests/v1001-compact4.test.mjs`):** verifies default 4-tool `compact` (`["Search", "Code", "Terminal", "Plus"]`), live calls to all 4 tools (including `Plus` valid calls to `Guide.overview`, `Workspace`, `System` and clean error with `closest_actions` on invalid action), `cloudflare` & `full` opt-in parity, and `tools/list` char/token measurements across all 3 modes.

## [10.0.0] - 2026-12-20
### Added
- **Gemini Agent-Faithful Pulse X HUD (`Hud3DIconRenderer.cs`, `HudPillRenderer.cs`, `Program.cs`):** mathematically exact cubic-Bezier 4-point official Google Gemini sparkle (`CreateOfficialGeminiStarPath`) with animated 4-color liquid gradient (`#4285F4`, `#24C1E0`, `#9B72CB`, `#D96570`), inner luminous bevel, curved top-left specular highlight, ultra-crisp 3D-shaded vector task icons across all 15 task families, area-preserving squash-and-stretch morphs with specular sweep, and interactive drawer headers differentiating `gemini_app` thoughts vs `antigravity` active steps (`hud_renderer: "gemini_bezier_v10"`).
- **Semantic Diff in `desktop.understand()` (`src/plus/pulse-x-domain.mjs`):** supports `since_last: true`, `previous_outline`, and `diff_only: true` with bounded LRU session snapshots (`MAX_UNDERSTAND_SNAPSHOTS = 20`) returning compact `semantic_diff` (`changed`, `changed_window`, `added_lines`, `removed_lines`, `summary`) for low-bandwidth mobile Gemini App workflows.
- **Hardened Remote Gateway & Local `/ui` Diagnostics (`src/remote/remote-gateway.mjs`, `local-dashboard.mjs`):** anti-buffering `X-Accel-Buffering: no` header on `/mcp`, clean JSON-RPC `-32001` (`404`) guidance for expired sessions after network/Tailscale blips, `recentLatencies` tracking, and redacted Flight Recorder error summaries in `/admin/status` and `/ui` (behind strict `403` tunnel guard).
- **Release Verification Suite (`tests/v1000-release.test.mjs`):** covers `v10.0.0` version parity across all 9 Mega-Domains, `desktop.understand({ since_last: true })` semantic diff, `remote-gateway.mjs` (`-32001`, `403` tunnel guard, `/admin/status` diagnostics & latencies, zero token leaks), and live `ZalvryxPulseX.exe v10.0.0` (`hud_renderer: "gemini_bezier_v10"`).

### Changed
- Synchronized release version **`10.0.0`** across `package.json`, `host/src/version.mjs`, `services/pulse-x-service/Program.cs`, `src/remote/local-dashboard.mjs`, `README.md`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md`, and version assertions in `tests/`.

## [9.9.3] - 2026-12-20
### Added
- **Pre-Warmed Persistent PowerShell Pool (`host/src/domains/shell-session.mjs`, `shell.mjs`, `plus-kernel.mjs`):** pre-warms `default_session` (~25-80 ms warm execution with isolated `cwd`, strict UTF-8, auto-recovery, and `.unref()` idle handles so tests exit cleanly; opt-out via `{ shell: "cold" }`).
- **Turbo Code Mode (`src/plus/code-mode.mjs`, `sdk-facades.mjs`, `dts-synonyms.mjs`):** pre-compiled VM helper scripts + LRU `COMPILED_SCRIPT_CACHE` (`max=64`), native `batch(calls, opts?)` parallel helper, and upgraded 9 Mega-Domains metadata (`starCapabilities`, `executeOneLiner`).
- **Windows Semantic Understanding Engine (`services/pulse-x-service/Uia/SemanticUnderstandEngine.cs`, `Program.cs` `/understand`, `desktop.understand()`):** fuses live Windows UIA + in-memory `Windows.Media.Ocr` + spatial zones (`titlebar`, `menu`, `toolbar`, `sidebar`, `content`, `dialog`, `statusbar`, `taskbar`) + clickable `@1..@N` refs + accent-insensitive fuzzy matching + compact `readable_outline` for zero-pixel remote agents (Gemini App).
- **True 3D Animated Pulse X Icons + 5-Way User Toggle (`services/pulse-x-service/Assets/3d-icons/build_3d_icons.py`, `Overlay/PulseConfigManager.cs`, `SkydiveHudWindow.Config.cs`, `Hud3DIconRenderer.cs`):**
  - 16 sculpted multi-part Blender 5.3.1 3D RGBA hero icons (`256x256`) + 16 12-frame animated 3D turntable strips (`1728x144` RGBA, 60 FPS cross-blended playback with harmonic spring physics).
  - Persistent `%LOCALAPPDATA%\ZalvryxHost\pulse-config.json` (`ZALVRYX_PULSE_CONFIG_PATH` overridable) controllable from 5 places: CLI (`zalvryx-plus pulse on|off|toggle|hud|sound`), System Tray menu, Local Dashboard `/ui` (`POST /admin/pulse/toggle` behind `403` tunnel guard), Global Hotkey (`Ctrl+Alt+Shift+P`), and MCP (`desktop.hud()`).
- **Studio-Grade Blender 5.x HD Toolkit (`studio/scripts/blender_pro/`, `src/plus/blender-hd.mjs`):** new geometry builders (`build_panel_box`, `build_loft_mesh`, `build_vent_grille`, `build_radial_bolts`, `build_organic_subsurf`, `organize_into_collection`), new PBR shaders (`terracotta_clay`, `automotive_clearcoat`, `clear_glass`, `google_jelly_gem`, `Geometry.Pointiness` wear), `CYCLES`/`EEVEE` `setup_render_engine` + `render_hero_still`, stricter `quality_gate.py` (`target_score=85`, `cheap_blockout_detected`), iterative auto-refinement (`before_score -> after_score`), and new presets `architectural_lantern` and `clay_water_filter`.
- **Tests & Benchmarks (`tests/v993-upgrade.test.mjs`, `scripts/benchmark.mjs`):** full coverage of warm shell, zero-friction `personal` guards (`shutdown /s /t 30` `dry_run` allowed vs `format C:` / `-ec` blocked), live `desktop.understand()`, 5-way Pulse config toggle, 16 HD 3D icons + 16 animated strips, and real Blender 5.3.1 E2E (`architectural_lantern` `>= 85` vs 1-cube rejection), plus `sh_warm_ms` and `understand_ms` in `npm run bench`.

### Changed
- **Zero-Friction Personal Guards (`host/src/security/guards.mjs`, `host/src/engine.mjs`):** allows everyday personal/PC commands (`shutdown /s /t 30`, `Restart-Computer`, `HKCU`, package managers, workspace cleanups) without blocking in `personal`/`balanced`, keeping the 6-char `CRITICAL_RISK` block strictly for catastrophic operations (`format`, `diskpart`, `bcdedit /delete`, `cipher /w`, Defender/Firewall disable, `HKLM:\SYSTEM`, `powershell -ec ...`, `irm|iex`, `git push --force main`).
- **Enriched Skills & GitHub Documentation:** upgraded `skills/blender-hd-mastery/SKILL.md` (5-stage studio guide), `pulse-x-desktop-hud`, `zalvryx-agent-ops`, `zalvryx-core-dev`, `README.md`, `CHANGELOG.md`, and `THIRD_PARTY_NOTICES.md`.

## [9.9.2] - 2026-12-20
### Added
- **Modern 2-Tier 10-Skill Catalog (`skills/`):** standardized concise `SKILL.md` catalog (`299` total lines, `4,102` meta chars, zero em-dashes, zero local paths, explicit `Use when:` / `Do NOT use when:` boundaries) covering `zalvryx-core-dev`, `zalvryx-agent-ops`, `pulse-x-desktop-hud`, `blender-hd-mastery`, `video-director-studio`, `browser-cdp-automation`, `docs-office-pdf`, `roblox-studio-pipeline`, `prompt-engineering-pro`, and `bug-triage-and-qa`.
- **Automated Skill Validator (`scripts/validate-skills.mjs`):** validates YAML frontmatter, `name` regex, `description <= 900` chars, body `<= 300` lines, zero duplicates, zero long dashes, zero local user paths, and zero legacy `host/skills/` duplicates; integrated into `npm run audit:all` and tested in `tests/v992-skills.test.mjs`.

### Removed
- Retired legacy `host/skills/academic-office-mastery/` (superseded by `skills/docs-office-pdf/`, removing obsolete v2.3.0 text and personal student metadata) and `skills/zalvryx-gemini-app/` (merged into `zalvryx-agent-ops` + `pulse-x-desktop-hud`), backed up outside the repository before removal.

## [9.9.1] - 2026-12-20
### Added
- **Blender 5.3.1 3D Icon Factory (`services/pulse-x-service/Assets/3d-icons/build_3d_icons.py`, `Assets/icons3d/`):** generates 15 genuine 3D RGBA icons (`96×96` transparent PNG, `103.5 KB` total, well under the `3 MB` cap): `gemini_star`, `antigravity`, `terminal`, `code`, `browser`, `files`, `video`, `blender_3d`, `vision_camera`, `search`, `security_shield`, `audio_music`, `docs`, `roblox`, `settings`. Embedded in `ZalvryxPulseX.csproj`.
- **Real-Time 3D Gemini Star & Fluid 3D Morphs (`Overlay/Hud3DIconRenderer.cs`):** renders the concave beveled 4-point Google Gemini star with live Yaw/Pitch rotation, Google 4-color gradient (`#4285F4` / `#24C1E0` / `#9B72CB` / `#D96570`), specular highlight, elastic spring spawn, Y-axis 3D flip morphing (`Gemini -> Task`), and exact inverse 3D detransform (`Task -> Gemini`).
- **Modern Task-Adaptive Pill & Drawer (`Overlay/HudLayoutEngine.cs`, `Overlay/HudPillRenderer.cs`):** translucent obsidian pill with task-adaptive glowing border, origin badge (`Gemini` / `AGY`), `ESC` chip, spring width/height transitions, and click-to-toggle drawer (`gemini_app` thoughts vs `antigravity` steps).
- **7 New Task-Adaptive Synthesized SFX (`Assets/sounds/`):** `sfx_blender_3d`, `sfx_video`, `sfx_security`, `sfx_audio`, `sfx_roblox`, `sfx_search`, `sfx_settings` (57 total WAVs, all soft harmonic FFmpeg synthesis with zero clipping or harsh tones).
- **Tests (`tests/v991-hud3d.test.mjs`):** verifies 15 3D icons (`<= 3 MB`, real PNG RGBA alpha), 57 SFX inventory, C# modularization line counts (`SkydiveHudWindow.cs < 700`), and live `ZalvryxPulseX.exe v9.9.1` `/health` check.

### Changed
- **Deep C# Modularization (`services/pulse-x-service/`):**
  - `SkydiveHudWindow.cs`: reduced from **2,057 lines → ~560 lines** (extracted `HudLayoutEngine.cs`, `Hud3DIconRenderer.cs`, `HudPillRenderer.cs`, `HudStateMachine.cs`).
  - `BackgroundDispatcher.cs`: reduced from **1,992 lines → 225 lines** (extracted `BackgroundDispatcher.Input.cs`, `BackgroundDispatcher.Burst.cs` alongside `BackgroundDispatcher.Cursor.cs`).

## [9.9.0] - 2026-12-20
### Added
- **Universal Bug Flight Recorder & Structured Diagnostics (`src/plus/diagnostics.mjs`):** ring buffer (last 50 failures and slow traces >= 250 ms, always redacted via `redactData()`), consistent `trace_id` / `error_code` / `hint` / `closest_actions` / `zod_issues`, exposed via `Guide.diagnostics`, `Guide.last_errors`, `debug.diagnostics()`, `debug.trace(id)`, and `sys.lastErrors()`.
- **Programmatic Action Auditor (`scripts/audit-actions.mjs`):** validates all 9 Mega-Domains (600+ actions) for zero duplicates, zero missing handlers, valid Zod schemas, and zero double prefixes in `.d.ts`; integrated into `npm run audit:all`.
- **Blender 5.x HD Python Library (`studio/scripts/blender_pro/`):** `bmesh_toolkit.py` (parametric lathe/curve/beveled box builders, smooth shading without deprecated `use_auto_smooth`, Smart UV, exact `Z=0` grounding), `pbr_shaders.py` (13 rich procedural PBR presets with `Noise`/`AO`/`Bump`/`MapRange`, socket lookup by name), `studio_rig.py` (3-point AREA lighting, cyclorama, auto-frame camera, lightweight EEVEE 2×2 contact sheet), and `quality_gate.py` (anti-slop auditor `0..100` catching boxy primitives, flat/missing materials, non-manifold edges, floating geometry, and unrealistic scale).
- **5-Stage Blender HD Domain (`src/plus/blender-hd.mjs`, `studio/src/domains/blender/blender-hd-domain.mjs`):** `plan` -> `blockout` -> `refine` -> `lookdev` -> `auditQuality` + `hdBuild` (1 automatic self-repair pass + optional `.glb`/`.fbx`/`.obj` export + 2×2 preview), exposed as `blender.*` in Code Mode and `BlenderHD.*` in the catalog.
- **Dedicated Skill (`skills/blender-hd-mastery/SKILL.md`):** concise, verifiable 5-stage anti-boxy modeling guide.
- **Tests (`tests/v990-core-blender.test.mjs`):** covers Flight Recorder redaction & `zod_issues`, `audit-actions.mjs`, Blender HD `search()` coverage, and real Blender 5.3.1 E2E (rejects raw cube with `boxy_primitive_detected`, passes HD modern desk lamp with `score >= 80`, `.glb` > 0 bytes, and 2×2 preview).

### Changed
- **Accelerated Node.js 24 Core (`src/plus/dts-generator.mjs`, `src/plus/plus-kernel.mjs`):** pre-compiled inverted token index in `search()` with zero-allocation `scoreEntry` and promise-cached lazy `ensureStudioInit()`.
- **Deduplicated `Terminal` Domain (`src/plus/domain-specs.mjs`):** removed 3 duplicate action declarations (`exec_file`, `list_sessions`, `close_session`) already canonical in `host:Shell`, achieving `0` audit issues across all 9 Mega-Domains.

## [9.8.0] - 2026-12-20
### Added
- **Remote session source tracking (`src/remote/remote-gateway.mjs`, `local-dashboard.mjs`):** detects and tracks `source: "gemini_app" | "antigravity" | "unknown"` per `Mcp-Session-Id`, exposes redacted `sessions[]` summaries (zero tokens) and `capabilities` (`pulseX`, `yt_dlp`, `blender`, `cdp`) in `/admin/status`.
- **Tests (`tests/v980-features.test.mjs`):** covers remote `source` detection, modular `file-edit-helpers.mjs` exports parity (17 exports) + `removeTempDir` + `applyAndCheckFiles` rollback, refined `search()` ranking (`dts_truncated: false`, 0 double prefixes), and 50 WAV / `THIRD_PARTY_NOTICES.md` integrity.

### Changed
- **C# & Node modularization:** extracted `services/pulse-x-service/Input/BackgroundDispatcher.Cursor.cs`, `services/pulse-x-service/Overlay/HudStateMachine.cs`, and `src/plus/file-edit/batch-ops.mjs` (preserving all public APIs, HTTP endpoints, and all `627` indexed actions with `0` duplicates).
- **Pulse X audio:** upgraded `morph_1..4.wav` (dual-harmonic liquid pop) and `sfx_despawn.wav` (smooth downward settle on returning to Gemini/Antigravity).

### Fixed
- **Search ranking polish (`src/plus/dts-generator.mjs`):** deprioritized `pdf_merge` and `RobloxStudio` on `"workspace bootstrap"` and `voice_synthesize` / `build_tiktok_short` on `"descargar video youtube"` across both `simple` and `studio` entries while keeping `dts_truncated: false`.

## [9.7.3] - 2026-12-20
### Changed
- **Modularización segura de Code Mode (`src/plus/code-mode.mjs`):** reducido de 1,490 a 728 líneas extrayendo `src/plus/code-mode/output-shaping.mjs`, `src/plus/code-mode/image-extractor.mjs` y `src/plus/code-mode/sdk-facades.mjs`. Sin cambios de contrato ni de barrera de seguridad VM (`deliverInVm`, `_mcp_images`, `AbortSignal`, `redactData`). Paridad exacta: `627` acciones indexadas (0 pérdidas, 0 duplicados).
- **Higiene de assets (`THIRD_PARTY_NOTICES.md`):** inventario documentado de `services/pulse-x-service/Assets/sounds/` (52 archivos, 50 `.wav`, ~1.00 MB) con revisión de licencias pendiente antes de `v10.0.0`.

### Fixed
- **Carrera paralela `master_key.dpapi.tmp` (`guide-handler.mjs`, `vault.mjs`):** `Guide.doctor({ fix: true })` ya no borra directorios `zalvryx_*` activos recién creados (`maxAgeHours: params.max_age_hours ?? 6` en lugar de `0`), y `LocalDpapiVault` usa nombres `.tmp` únicos por PID y aleatoriedad.
- **Resiliencia OCR con `space: "screen"` (`Program.cs`, `tests/pulse-x.test.mjs`):** `/ocr` ahora resuelve a `IntPtr.Zero` (pantalla primaria) cuando se solicita `space: "screen"` sin ventana explícita.
- **`search()` `dts_truncated: false` con `max_chars: 3500` (`dts-generator.mjs`):** límite de bloques `.d.ts` ajustado en presupuestos compactos y omisión de bloques secundarios sobredimensionados para evitar truncado en las 7 consultas estándar.

## [9.7.2] - 2026-12-20
### Fixed
- **Seguridad (`guards.mjs`, `shell.mjs`, `redactor.mjs`):** bloqueo de PowerShell `-ec/-enc/-EncodedCommand` que decodifiquen a instrucciones peligrosas (`IEX`, `Invoke-Expression`, descarga/borrado) incluso en `dry_run: true`; exclusion de runtimes no-PowerShell (`node -e`, `python -c`, etc.) del escaner `-EncodedCommand`; redaccion precisa sin censurar claves genericas `session`.
- **Limpieza temporal segura (`file-edit-helpers.mjs`, `code-mode.mjs`):** nuevo helper `files.removeTempDir(path)` restringido estrictamente a subdirectorios `zalvryx_*` dentro de `os.tmpdir()` (sin symlinks externos).
- **Fachadas (`documents.mjs`, `workspace-bootstrap.mjs`, `shell-session.mjs`, `code-mode.mjs`):** `docs.csv` sin spread de string, `docs.pdfCreate` aceptando `text/content/body/lines`, `files.readBatch` aceptando `start/end/startLine/endLine`, `files.patch` devolviendo `diff` + `diff_text`, `workspace.bootstrap` exponiendo `truncated`, `applyTailGrep` sin linea vacia final, `sh.bg` registrando `stdout/stderr` en `jobs.logs`, `web.dnsResolve` usando `domain`, `sys.services` via `Get-Service`, `roblox.status` estructurado cuando Studio esta cerrado.
- **CDP aislado, Pulse X Win11 y `state` multi-turno (`cdp-bridge.mjs`, `BackgroundDispatcher.cs`, `remote-gateway.mjs`, `server.mjs`):** herencia automatica de puerto/target activo en CDP; `TypeInstant` hibrido con portapapeles respaldado/restaurado en `finally` y `LaunchAppAsync` detectando procesos Win11 re-spawned; propagacion automatica de `Mcp-Session-Id` hacia `SessionStore` con limpieza en `DELETE /mcp`.
- **`search()`, `yt-dlp` y `Guide.doctor` (`dts-generator.mjs`, `media-downloader.mjs`, `guide-handler.mjs`):** eliminado ejemplo con doble prefijo `Blender["Blender.import_model"]`, `dts_truncated: false` por defecto en consultas estandar, `cookies_from_browser` opt-in con lista blanca + `cookies_file` en `yt-dlp`, y deteccion de `.NET 10` en `%LOCALAPPDATA%\Microsoft\dotnet\dotnet.exe`.

## [9.7.1] - 2026-12-20
### Added
- **`files.applyAndCheck` & `files.findAndReplaceBatch` (`src/plus/file-edit-helpers.mjs`, `src/plus/code-mode.mjs`):** edición multi-archivo atómica con verificación de sintaxis y rollback automático, y búsqueda/reemplazo masivo seguro con `dry_run: true` por defecto y snapshot `undoLast`. Ambos mapeados a `pencil` en `hud-icon-detector.mjs`.
- **Regresiones `v9.7.1` (`tests/v970-features.test.mjs`):** tests directos de `-ec`/`-enc`/`-EncodedCommand` vs `node -e`/`python -c`, `shell-session.mjs` (`exit_code`, `stderr`, multilínea UTF-8 y recuperación FIFO tras error), batch edits y las 6 búsquedas de `search()`.

### Fixed
- **`search()` ranking & `dts_truncated` (`src/plus/dts-synonyms.mjs`, `src/plus/dts-generator.mjs`):** sin `cache_clear`/`cache_stats` en `"descargar video youtube"`, sin `pulse_act`/`pulse_record` en `"workspace bootstrap"`, `"editar codigo lineas"` devuelve `Runtime.files` en #1, eliminada la duplicación accidental de `declare const blender` dentro de `Runtime.files`, y **`dts_truncated: false`** en las 6 consultas típicas (`max_chars: 4800`).
- **Hardening `-ec` (`host/src/security/guards.mjs`):** añadido el alias `-ec` al regex de payloads codificados en PowerShell.
- **Pulse X HUD (`SkydiveHudWindow.cs` + `Assets/sounds/`):** `StartIconMorph` al volver de una herramienta a Gemini/Antigravity (`MorphDurationSec = 1.18f` + sonido `morph_1..4`), `fadeout` `640ms`, TTL extendido (`180s` en `thinking`/`acting`, `120s` standby) y suavizado cálido en `sfx_compass`, `loop_compass`, `sfx_tool`, `sfx_camera`, `sfx_github`, `sfx_terminal` y `sfx_despawn`.

### Verified
- `yt-dlp` real en vivo sobre `https://www.youtube.com/watch?v=jNQXAC9IVRw` (`videoInfo` → `"Me at the zoo"`, `videoSubtitles` → `9` segmentos, `buildYtDlpDownloadArgs` para `audio_mp3` y `720p` MP4 merge).

## [9.7.0] - 2026-12-20

### Added
- **Enhanced PowerShell Terminal (`host/src/domains/shell.mjs`, `host/src/domains/shell-session.mjs`):** Auto-detection of `pwsh` with fallback to `powershell.exe` 5.1, strict UTF-8 without BOM (`$ProgressPreference = 'SilentlyContinue'`), persistent warm PowerShell sessions (`sh.session`) with FIFO queue, `AbortSignal`, idle TTL (`.unref?.()`), `CRITICAL_RISK` blocking inside sessions, `sh.exec(bin, args, opts)` via `execFile`, `sh.bg`, `sh.pipeline`, `sh.git`, and `tail`/`grep` output filtering.
- **First-Class Video Downloader (`src/plus/media-downloader.mjs`):** `video.info`, `video.download` (formats `best|1080p|720p|480p|audio_mp3|audio_wav`, `background: true` via `JobManager`), `video.subtitles` (clean deduplicated transcript), and `video.inspect`, with strict URL/flag anti-injection and `validateSafePath`.
- **`workspace.bootstrap()` & `files.readBatch()` (`src/plus/workspace-bootstrap.mjs`):** Single-call project context and parallel multi-file/range/symbol reader with `hash_short` for `files.multiPatch`.
- **Unified Domain Shortcuts:** Added short facades `docs.*`, `web.*`, `sys.*`, `roblox.*`, `audio.*`, `music.*` in `code-mode.mjs`, synced into `dts-synonyms.mjs`.
- **Doctor & HUD:** Added `yt_dlp` and `pwsh` detection to `Guide.doctor`, and YouTube icon mapping for `video.info`/`video.download`/`video.subtitles` in `hud-icon-detector.mjs`.
- **Tests:** Added `tests/v970-features.test.mjs` covering regressions, terminal sessions, UTF-8, `execFile`, mocked `yt-dlp`, remote policy, `workspace.bootstrap()`, and `files.readBatch()`.

### Changed
- **JobManager:** Added `tail` support to `logs(id, { tail })` and `stop(id)` alias for `cancel(id)`.
- **Remote Policy:** Extended `balanced` shell gating to cover `Shell.exec_file`.
- **Version:** Bumped to `9.7.0`.

## [9.6.4] - 2026-12-20
### Added
- **Mezclador polifónico `HudAudioMixer.cs` (`services/pulse-x-service/Overlay/`):** `waveOut` puro de 8 voces simultáneas + loop crossfade suave y limitador soft-knee (`tanh`) para que siempre suenen `morph_1..4` + el sonido dedicado de los **36 íconos**.
- **48 sonidos remasterizados Mixkit (`Assets/sounds/`):** filtro paso-banda `135..6800 Hz`, rango uniforme `[-15.9 dB .. -12.8 dB]` (cero explosiones, cero silencios).
- **Entrada `.d.ts` `desktop_ocr` (`src/plus/dts-synonyms.mjs`):** `search("ocr boxes")` devuelve `desktop.ocr` con `{ lines, boxes }` en el top-3 sin truncar.

### Fixed
- **`desktop.mouse.pos()` (`BackgroundDispatcher.cs` + `Program.cs`):** acepta `space?: "screen" | "working_area" | "window"` (default `"screen"`), devuelve `space` + `space_rect` y calcula `nx`/`ny` exactos (`(960, 540)` → `nx: 500, ny: 500`), conservando `window_nx`/`window_ny` aparte.
- **SoM secuencial (`ScreenCaptureEngine.cs`):** re-numera `@1, @2, @3...` tras filtrar elementos pequeños/fuera de pantalla (sin saltar `@1`).
- **Doble prefijo `Blender.Blender.import_model` (`dts-generator.mjs`):** añade `call: "zalvryx.Blender.import_model"` limpio en `matches[]` además del comentario `.d.ts` corregido.
- **`sh(..., { dry_run: true })` (`host/src/engine.mjs`):** devuelve `executed: false` siempre y, en perfil `personal`, marca comandos cotidianos con `requires_human_verification: false` manteniendo `CRITICAL_RISK` bloqueado.

## [9.6.3] - 2026-12-20
### Added
- **Ciclo de vida CDP completo (`src/plus/cdp-bridge.mjs`, `src/plus/code-mode.mjs`, `src/plus/dts-synonyms.mjs`):** `Web.cdp_closeTab` / `browser.closeTab(targetId)` y `Web.cdp_stop` / `browser.stop()` para cerrar pestañas y detener únicamente instancias lanzadas por Zalvryx CDP (sin tocar el Chrome personal del usuario).
- **Audio real de Mixkit en Pulse X HUD (`Assets/sounds/`):** 32 archivos WAV reales royalty-free (6 base + 20 contextuales `sfx_*` + 6 loops `SND_LOOP` `loop_*`, `22050 Hz` mono 16-bit PCM).

### Fixed
- **Doble prefijo en `.d.ts` (`src/plus/dts-generator.mjs`):** `search("blender image 3d")` ya no imprime `Blender.Blender.import_model`, y posiciona `Runtime.blender` como #1 (`dts_truncated: false`).

### Verified
- CDP aislado end-to-end (`cdpStatus` en `8 ms`, `launch` → `dom` → `fill` → `click` → `eval` → `screenshot` → `closeTab` → `stop`).
- Entrada real sobre ventana temporal de Notepad (`typeInstant` Unicode, `mouse.move(500, 500, { normalized: true, space: "screen" })` → `(960, 540)`, `space: "window"`, `mouse.wheel`, `hotkey("ctrl+a")` / `backspace`, `paste_prompt` con `submitted: false` honesto).

## [9.6.2] - 2026-12-20
### Added
- **Ojos estructurados para Gemini App:** `/ocr` devuelve `lines` y `boxes` reales (`{ text, x, y, w, h, cx, cy, nx, ny }`, `space: "screen"`, tope `120`) incluso en modo `compact: true`.
- **Set-of-Mark en escritorio/monitor (`ScreenCaptureEngine.cs`):** `annotated: true` dibuja etiquetas `@1, @2...` sobre capturas de escritorio y devuelve `elements[]` JSON (`id`, `source`, `role`, `label`, `x`, `y`, `w`, `h`, `cx`, `cy`, `nx`, `ny`).
- **`dry_run: true` real en `Shell` (`host/src/domains/shell.mjs`):** simula ejecución sin lanzar proceso hijo y respeta el bloqueo `CRITICAL_RISK`.
- **Caché de `blender.status()` (`studio/src/bridge/blender-bridge.mjs`):** TTL de 5 min (`refresh: true` fuerza re-detección), bajando llamadas repetidas de ~3.8s a `< 25 ms`.
- **HUD Pulse X moderno:** pill negro puro (`#000000`) sin bordes con estrellita de Gemini arcoíris giratoria, lista de pasos para Antigravity, animación de spawn/despawn, 6 loops continuos `SND_LOOP` y 10 SFX contextuales (`22` WAVs).
- **Terminal limpia (`remote-cli.mjs`):** logs detallados redactados en `%LOCALAPPDATA%\ZalvryxHost\logs\remote-gateway.txt` (rotación 2 MB) y tecla `[l]` para abrirlos.

### Fixed
- **Desfase de `-24 px` en coordenadas normalizadas (`BackgroundDispatcher.cs`):** `normalized: true` ahora usa `space: "screen"` (`PrimaryScreen.Bounds`) por defecto cuando no se pasa `hwnd`/`window_title`, en lugar de `working_area` o ventana maximizada (`(500, 500)` → `(960, 540)` en `1920x1080`).
- **Filtro del HUD en `desktop.windows()` (`UiaIndexerCache.cs`):** oculta la propia ventana overlay `ZalvryxPulseX` salvo `include_hud: true`.
- **Compactación de `files.readLines` (`file-edit-helpers.mjs`):** devuelve `numbered_text` + metadatos por defecto (evita cuadruplicar tokens), con `format: "lines" | "lines_indexed" | "content" | "numbered" | "all"` y `verbose: true`.
- **Ranking `.d.ts` (`dts-synonyms.mjs`):** `blender.fromImage/inspect/export/preview` indexados directamente en el top-5 para `search("blender image 3d")`.

## [9.6.1] - 2026-12-20
### Added
- **Lectura estructural y edición quirúrgica segura (`src/plus/file-edit-helpers.mjs`):** `files.tree` (respeta `.gitignore`), `files.outline` (JS/MJS/TS/TSX/C#/Python/Lua/JSON), `files.readSymbol`, `files.readLines` con `eol`/`bom`/`hash_short`/`lines_indexed`/`content`, `files.patch` optimista (`expected_hash` → `STALE_FILE`, pista `closest_regions`, preservación CRLF/BOM, `verify_syntax`), `files.multiPatch` atómico con rollback total, `files.checkSyntax`, `files.undoLast` (snapshots rotativos fuera del repo) y `files.grep` mejorado (`col`, `files_only`, `count_only`, `context`, `literal`, `.gitignore`).
- **Code Mode Turbo (`src/plus/code-mode.mjs` + `dts-synonyms.mjs`):** helpers `mapLimit` (con normalización limpia de prototipos VM→host), `retry`, fachada completa `blender.{status,run,fromImage,inspect,export,preview}`, resumen estructural en `shapeOutput` cuando se trunca y sugerencias `didYouMean` para atajos desconocidos.
- **Blender 5.x Pro (`src/plus/blender-pro.mjs`):** ejecución confiable sobre alias MSIX `blender-launcher.exe` (JSON temporal + traceback + limpieza en `finally`), `fromImage` (`relief`, `silhouette`, `reference`, `depth_external`), `inspect` (tris, escala Roblox, no-manifold, UVs), `export` (`glb`/`fbx`/`obj`, `decimate`, `roblox_scale`) y `preview` 2×2 JPEG (`<= 280 KB`, `BLENDER_EEVEE`) devuelto vía `_mcp_images`.
- **Pulse X HUD 3D (`Jelly3DRenderer.cs` + `SkydiveHudWindow.cs`):** morph acelerado a `0.72s` en paleta pura de Gemini (`#4285F4` → `#8B5CF6`) + 6 sonidos contextuales por herramienta (`sfx_game`, `sfx_pencil`, `sfx_terminal`, `sfx_vision`, `sfx_docs`, `sfx_browser`).
- **Pruebas:** `tests/blender-pro.test.mjs` E2E real con Blender 5.3.1.0 + `tests/code-mode.test.mjs` v9.6.1 + `tests/hud-detector.test.mjs` (`12` WAVs).

## [9.6.0] - 2026-12-20
### Added
- **Estabilidad real del Gateway Remoto:** manejo seguro de desconexiones abruptas (`req.once("aborted")`, `res.once("close")`), logging redactado de `initialize`, `DELETE /mcp` y sesiones expiradas/desconocidas (`Mcp-Session-Id` truncado a 8 caracteres sin tokens), y verificación `idle` en HUD tanto en `onsessionclosed` como en `transport.onclose` solo cuando `sessions.size === 0`.
- **Motor 3D SDF en Pulse X (`Jelly3DRenderer.cs`):** renderizado 3D real con transformada de distancia euclidiana exacta, morph viscoso silueta-a-silueta y color-a-color, normales 3D, refracción sutil, doble brillo especular de estudio, Fresnel y perspectiva real interactiva al acercar el cursor.
- **Pruebas remotas v9.6.0:** ciclo completo `initialize` → `search` → `execute` → `DELETE /mcp` con hooks `standby → idle` (vault DPAPI temporal aislado), validación de `Mcp-Session-Id` expirado/faltante (`404`/`400`), bloqueo `403` con `Tailscale-User-Login` / `X-Forwarded-For` / `CF-Connecting-IP` y política `balanced`.

### Fixed
- **Recuperación automática de Pulse X (`callPulseXService`):** re-enlace y reintento único llamando a `ensurePulseXService()` y re-leyendo el token si el daemon se reinicia o corta la conexión en medio de una sesión remota.
- **Sincronización CLI (`remote-cli.mjs`):** `gw.tunnelState = "connected"` al recibir URL nueva en `onUrlChanged` y filtro de logs limpiando ruido de `/ui` y `/admin/`.

## [9.5.3] - 2026-12-20
### Added
- **Higiene selectiva de clientes OAuth:** `OAuthStore.listClients()`, `OAuthStore.revokeClient(id)`, `POST /admin/revoke-client` (CSRF + `403` por túnel) y tabla con botón individual **Revocar** en `/ui`.
- **Cooldown de audio en HUD:** `180 ms` mínimo entre disparos de `morph_1..4.wav` en `SkydiveHudWindow.cs` para evitar cortes/doble disparo en ráfagas rápidas.
- **Nuevas pruebas unitarias:** `checkPortFree()` (`free`, `zalvryx_active`, `foreign_in_use`), `POST /admin/revoke-client`, `/ui` `200`/`403`, y verificación de `AntigravityActivityWatcher.cs` en `off` por defecto.

## [9.5.2] - 2026-12-20
### Changed
- **`AntigravityActivityWatcher.cs` opt-in (`off` por defecto):** `ZALVRYX_AGY_WATCHER` ahora es `"off"` por defecto (opt-in con `auto|on`) para garantizar que `antigravity.png` solo se muestre cuando un agente local invoca Zalvryx Plus o durante una sesión Live real (`ProcessName` estricto + `voice_chats/*.json`).
- **Dual-stack port check en `remote-cli.mjs`:** Verifica IPv4 (`127.0.0.1`) + IPv6 (`::1`) y distingue entre puerto libre, gateway Zalvryx ya activo (`zalvryx_active`) y proceso externo (`foreign_in_use`).
- **Dashboard `/ui` sincronizado:** `local-dashboard.mjs` ahora renderiza `version`, `toolMode`, `tunnelProvider`, `tunnelState`, `uptimeSec`, `stats` (`callsTotal`, `callsError`, `avgLatencyMs`, `lastToolLabel`) y `pulseX.alive`.

### Verified
- Contact sheet visual real del HUD generado con `ZALVRYX_PULSE_HUD_DUMP_DIR` y auditado cuadro por cuadro (`enter` → `standby` → `thinking`/morph `DrawJellyBlob` → `pencil` → `terminal` → multi-agente → `done` → `standby` → `fadeout` → frame final limpio).

## [9.5.1] - 2026-12-20
### Added
- **Terminal UX & CLI Unificado:** `src/cli/terminal-ui.mjs` (ANSI con `NO_COLOR`/`FORCE_COLOR`/`--plain`/`--json`), `bin/zalvryx-plus.mjs` (`help`, `remote`, `status`, `doctor`, `pulse <start|stop|restart|status>`, `bench`, `audit`) y scripts `remote:check`, `doctor`, `status` en `package.json`.
- **Preflight Remoto:** `npm run remote:check` / `remote-cli.mjs --check-only [--json]` con verificación paralela de Node, binario/daemon Pulse X, puerto local, túneles HTTPS, vault OAuth/DPAPI y políticas.
- **Túnel Auto-Reconectable:** `startResilientTunnel` en `src/remote/tunnel-adapter.mjs` con backoff exponencial (`2s → 5s → 10s → 20s → 30s`), actualización dinámica de URL y controles interactivos TTY (`[p]`, `[n]`, `[c]`, `[u]`, `[r]`, `[s]`, `[d]`, `[h]`, `[q]`).
- **Diagnóstico en `/admin/status`:** `version`, `toolMode`, `publicUrl`, `tunnelProvider`, `tunnelState`, `uptimeSec`, `stats` y `pulseX`.
- **Pruebas:** `tests/hud-detector.test.mjs` (inventario exacto de 36 `.png` / 6 `.wav` + 18 casos de prioridad de `hud-icon-detector.mjs`).

### Fixed
- **HUD `fadeout` & `standby`:** Transición suave y limpieza completa de `_pillAlpha`, `_jellyScale` y `_pillW` al volver a `idle` (0 % CPU).
- **`hud-icon-detector.mjs`:** Prioridad explícita para edición de código (`pencil`) frente a `docs`, `sheets`, `slides`, `github`, `terminal` y `files`.
- **`LiveSessionWatcher.cs`:** Filtrado estricto por `ProcessName` (`antigravity`/`language_server`) para evitar falsos positivos con pestañas de Chrome.
- **`PastePrompt` honesto:** Validación real de foco (`FOCUS_FAILED`) y reporte transparente de envío (`submitted: true | false | "unverified"`, `submit_verified`, `submit_reason`).

## [9.5.0]
- CI/CD Windows, auditoría estricta `strict`, pulido modular de puentes/video, benchmarks reproducibles y gateway remoto OAuth 2.1 + Streamable HTTP.
