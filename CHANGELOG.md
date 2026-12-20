# Changelog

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
