# Zalvryx Plus v10.0.2

Servidor MCP unificado y modular (**Node.js 24 ESM + `.NET 10` Windows + Blender 5.x + Remotion 4 + FFmpeg**) que consolida **Zalvryx Host**, **Studio Suite**, **Pulse X Gemini Agent HUD**, **Gateway Remoto OAuth 2.1** y **Plugins ESM de Usuario** sobre 4 pilares diseñados para agentes ultrarrápidos, deterministas y de mínimo consumo de tokens:

1. **Modo `compact` de 4 Herramientas por Defecto (`Search`, `Code`, `Terminal`, `Plus`):** Expone solo 4 herramientas limpias y ordenadas en `tools/list` (`>82 %` de ahorro frente a `full`) con acceso directo a búsqueda `.d.ts`, sandbox `node:vm`, terminal Windows pre-calentada y despachador directo a los 9 Mega-Dominios; manteniendo `ZALVRYX_TOOL_MODE=cloudflare` (2 tools: `search` + `execute`, `>90 %` de ahorro) y `full` (9 Mega-Dominios) como modos opt-in.
2. **Política Personal sin Fricción (`personal` por defecto) + Hardening Selectivo:** Permite tareas cotidianas de PC (`shutdown /s /t 30`, `Restart-Computer`, `HKCU`, gestores de paquetes) sin bloqueos, reservando el desafío humano de 6 caracteres (`CRITICAL_RISK`) estrictamente para comandos catastróficos (`format`, `diskpart`, `bcdedit /delete`, `cipher /w`, `powershell -ec`, `irm|iex`, borrado de `C:\Windows`/`HKLM:\SYSTEM`, `git push --force main`).
3. **Pulse X `v10.0.0` (Estrella Gemini Bézier Fiel + Percepción Semántica con Diff + Control 5 Vías):** Estrella oficial de Google Gemini con curvas cúbicas Bézier exactas y gradiente líquido de 4 colores + íconos de tarea vectoriales 3D-shaded ultracrisp + drawer diferenciado (`gemini_app` pensamientos vs `antigravity` pasos); comprensión semántica de Windows (`desktop.understand({ since_last: true })`) con UIA + OCR + `@1..@N` + diff semántico; y control libre ON/OFF desde **CLI, System Tray, Dashboard `/ui`, Hotkey global `Ctrl+Alt+Shift+P` y MCP (`desktop.hud()`)**.
4. **Gateway Remoto OAuth 2.1 Endurecido + Blender 5.x HD + Video Director (Remotion 4):** MCP Streamable HTTP con headers anti-buffering (`X-Accel-Buffering: no`), recuperación clara `-32001` ante cortes de túnel, diagnóstico Flight Recorder en `/ui` (blindado `403` tras túnel), pipeline 3D obligatorio de 5 etapas (`score >= 85`), Remotion 4 + Auto-Foley `-14 LUFS` + `yt-dlp` y puente Roblox Studio modular.

---

## Novedades v10.0.2
- **Pulse X HUD Clásico Jelly3D Refinado (`SkydiveHudWindow.cs`):** conserva los 36 íconos gelatinosos originales, morphing viscoso y sonidos `morph_1..4` + `sfx_despawn`, añadiendo TTL anti-desaparición (`300s` activo / `180s` standby, sin expirar con drawer abierto), aparición elástica desde arriba + desaparición suave (`detransform -> fadeout`), y drawer mejorado (pensamientos detallados en Gemini App; banner de pensamiento actual + lista de pasos con progreso en Antigravity).

## Novedades v10.0.1
- **Modo `compact` de 4 herramientas por defecto (`Search`, `Code`, `Terminal`, `Plus`):** nuevo default en STDIO y gateway remoto (`ZALVRYX_TOOL_MODE=compact`):
  - **`Search`**: búsqueda tokenizada ES/EN + firmas `.d.ts` y ejemplos.
  - **`Code`**: ejecución JS async en `node:vm` blindado (`deliverInVm`, `AbortSignal`, `batch()` paralelo y atajos de todos los dominios).
  - **`Terminal`**: acceso directo a la terminal Windows pre-calentada (`run`, `exec_file`, `session`, `bg`, `job_status/logs/kill`, `shell: "cold"`).
  - **`Plus`**: despachador directo `{ domain, action, args?, dry_run? }` hacia cualquiera de los 9 Mega-Dominios con `_runWithSecurity`, Flight Recorder, `closest_actions` y `_mcp_images`.
  - Mantiene `ZALVRYX_TOOL_MODE=cloudflare` (`2` tools) y `full` (`9` tools) 100 % retrocompatibles como opt-in.

## Novedades v10.0.0
- **Identidad Visual Fiel a Gemini Agent (`Hud3DIconRenderer.cs`, `HudPillRenderer.cs`):** estrella oficial de 4 puntas con curvas cúbicas Bézier exactas (`CreateOfficialGeminiStarPath`), gradiente líquido animado de 4 colores de Google (`#4285F4`, `#24C1E0`, `#9B72CB`, `#D96570`), íconos vectoriales 3D-shaded ultracrisp para las 15 familias de tareas, morphing *squash-and-stretch* con barrido especular y drawer interactivo diferenciado (`PENSAMIENTOS · GEMINI APP` vs `PASOS ACTIVOS · ANTIGRAVITY`), manteniendo `0%` CPU en reposo, `WS_EX_NOACTIVATE` y `WDA_EXCLUDEFROMCAPTURE`.
- **Modo Remoto Ultra-Fuerte para Gemini App (`remote-gateway.mjs`, `local-dashboard.mjs`, `pulse-x-domain.mjs`):** diff semántico en `desktop.understand({ since_last: true })` (solo cambios en la ventana), headers anti-buffering `X-Accel-Buffering: no` en `/mcp`, código JSON-RPC `-32001` limpio para reconexión tras cortes breves de Tailscale, y métricas de latencia + errores recientes del Flight Recorder en `/ui` local.
- **Consolidación Final `v10.0.0`:** sincronización total de los 9 Mega-Dominios, 10 skills validados (`0` issues), `THIRD_PARTY_NOTICES.md` y suite de release (`tests/v1000-release.test.mjs`).

## Novedades v9.9.3
- **Velocidad Skydive + Terminal Pre-Calentada (`shell-session.mjs`, `code-mode.mjs`, `guards.mjs`):** sesión PowerShell `default_session` pre-calentada (~25–80 ms, `cwd` aislado, UTF-8, escape `shell: "cold"`), caché LRU de compilación VM + helper `batch()` paralelo, y guardia `personal` sin fricción para uso diario manteniendo `CRITICAL_RISK` intacto.
- **Percepción Semántica Total de Windows (`SemanticUnderstandEngine.cs`, `desktop.understand()`):** endpoint nativo `/understand` en `.NET 10` fusionando UIA + OCR + zonas espaciales + `@1..@N` + búsqueda difusa insensible a acentos + `readable_outline` compacto.
- **Pulse X 3D Real + Toggle Libre 5 Vías (`build_3d_icons.py`, `PulseConfigManager.cs`, `Hud3DIconRenderer.cs`):** 16 íconos 3D HD (`256×256`) + 16 tiras animadas de 12 cuadros (`1728×144` RGBA) a 60 FPS con física de resorte, controlables por CLI (`pulse on|off|toggle`), Tray, `/ui`, `Ctrl+Alt+Shift+P` y `desktop.hud()`.
- **Blender 5.x HD Profesional (`studio/scripts/blender_pro/`, `blender-hd.mjs`):** nuevas geometrías (`panel_box`, `loft`, `vent_grille`, `radial_bolts`, `organic_subsurf`), shaders PBR con desgaste por curvatura (`terracotta_clay`, `automotive_clearcoat`, `clear_glass`, `google_jelly_gem`), presets `architectural_lantern` y `clay_water_filter`, y auto-refinamiento iterativo (`target_score: 85`).
- **Catálogo de Skills + Enrutamiento Activo (`skills/*/SKILL.md`):** 10 skills enriquecidos y validados por `scripts/validate-skills.mjs` (`0` errores) y documentación GitHub actualizada al 100 %.

## Novedades v9.9.2
- **Catálogo moderno de 10 skills en 2 niveles (`skills/`):** `zalvryx-core-dev`, `zalvryx-agent-ops`, `pulse-x-desktop-hud`, `blender-hd-mastery`, `video-director-studio`, `browser-cdp-automation`, `docs-office-pdf`, `roblox-studio-pipeline`, `prompt-engineering-pro` y `bug-triage-and-qa` (`299` líneas totales, `4,102` chars de frontmatter, cero colisiones de triggers).
- **Validador automatizado (`scripts/validate-skills.mjs`) + test (`tests/v992-skills.test.mjs`):** integrado en `npm run audit:all` (retirados los legados `host/skills/academic-office-mastery/` y `skills/zalvryx-gemini-app/` previo respaldo externo).

## Novedades v9.9.1
- **HUD 3D Gemini Agent (`services/pulse-x-service/Overlay/`):** estrella 3D real de Google Gemini en tiempo real (perfil cóncavo biselado de 4 puntas, rotación Yaw/Pitch, gradiente 4 colores Google + destello especular), **15 íconos 3D reales** generados en **Blender 5.3.1** (`Assets/icons3d/*.png`, `103.5 KB` total con alfa transparente) y morphing/des-transformación 3D fluida en eje Y.
- **Modularización C# real:** `SkydiveHudWindow.cs` reducido de `2,057` a `~560` líneas (`HudLayoutEngine.cs`, `Hud3DIconRenderer.cs`, `HudPillRenderer.cs`) y `BackgroundDispatcher.cs` de `1,992` a `225` líneas (`BackgroundDispatcher.Input.cs`, `BackgroundDispatcher.Burst.cs`).
- **Audio adaptativo por categoría (57 WAV):** añadidos `sfx_blender_3d`, `sfx_video`, `sfx_security`, `sfx_audio`, `sfx_roblox`, `sfx_search` y `sfx_settings` sintetizados limpiamente con FFmpeg (sin clipping ni tonos molestos).

## Novedades v9.9.0
- **Núcleo Node.js 24 acelerado (`dts-generator.mjs`, `plus-kernel.mjs`):** índice invertido precompilado para `search()`, `ensureStudioInit()` perezoso con caché de promesas y deduplicación de `Terminal` (0 duplicados en los 9 Mega-Dominios).
- **Flight Recorder Universal de Bugs (`src/plus/diagnostics.mjs`, `scripts/audit-actions.mjs`):** buffer circular de las últimas 50 fallas/trazas lentas (redactadas), `trace_id`, `hint`, `closest_actions` y `zod_issues`, accesible vía `Guide.diagnostics`, `debug.trace(id)` y `sys.lastErrors()`. Auditor programático integrado en `npm run audit:all`.
- **Dominio Blender HD de 5 etapas (`studio/scripts/blender_pro/`, `src/plus/blender-hd.mjs`, `skills/blender-hd-mastery/SKILL.md`):** pipeline `plan` → `blockout` → `refine` → `lookdev` → `auditQuality` (`hdBuild` con auto-reparación, `.glb` y preview 2×2), librería Python 100 % compatible con Blender 5.x (EEVEE, `Principled BSDF` por nombre, sin `use_auto_smooth`) y Quality Gate anti-cajas (`score 0..100`).

## Novedades v9.8.0
- **Conexión remota Gemini App (`src/remote/remote-gateway.mjs`, `local-dashboard.mjs`):** detección y propagación de `source: "gemini_app" | "antigravity" | "unknown"` por sesión (`Mcp-Session-Id`), resumen `sessions[]` redactado (cero tokens) y estado `capabilities` (`pulseX`, `yt_dlp`, `blender`, `cdp`) en `/admin/status`.
- **Modularización segura C# y Node:** extraídos `BackgroundDispatcher.Cursor.cs`, `HudStateMachine.cs` (`services/pulse-x-service/`) y `src/plus/file-edit/batch-ops.mjs` preservando el 100 % de los contratos y las `627` acciones indexadas.
- **Pulse X HUD & Audio (50 WAV):** 4 variantes líquidas de transformación (`morph_1..4.wav`) + destransformación descendente (`sfx_despawn.wav`), drawer interactivo al hacer clic en el ícono (pasos en Antigravity / pensamientos en Gemini App), `WDA_EXCLUDEFROMCAPTURE` + `WS_EX_NOACTIVATE` intactos.
- **Ranking `search()` afinado (`dts-generator.mjs`):** penalización limpia de `pdf_merge`, `RobloxStudio`, `voice_synthesize` y `build_tiktok_short` fuera de contexto — `dts_truncated: false` en todas las consultas clave.

## Novedades v9.7.2
- **Seguridad:** bloqueo estricto de PowerShell `-ec/-enc/-EncodedCommand` peligrosos (ej. `IEX`) incluso con `dry_run: true`; eliminacion de falso positivo en `sh.exec("node", ["-e", "..."])`; redactor sin censura sobre la clave generica `session`; helper seguro `files.removeTempDir(dir)` restringido a `os.tmpdir()\zalvryx_*`.
- **Fachadas y UX:** `docs.csv` / `docs.pdfCreate` alineados a Zod, `files.readBatch` con soporte `start/end`, `files.patch({ dry_run: true })` con `diff`, `workspace.bootstrap` con `truncated`, `sh(..., { tail })` exacto, `jobs.logs` persistente en `sh.bg`, `web.dnsResolve` (`domain`), `sys.services`, `roblox.status` estructurado.
- **CDP, Win11 Pulse X y Estado:** herencia automatica de puerto/target aislado en `cdp-bridge.mjs`, `TypeInstant` hibrido clipboard Unicode + `LaunchAppAsync` por nombre de proceso en Win11, persistencia automatica de `state` por `Mcp-Session-Id` (con limpieza en `DELETE /mcp`).
- **Busqueda, yt-dlp y Doctor:** `search()` sin doble prefijo en `example` y `dts_truncated: false`, `cookies_from_browser` opt-in en `yt-dlp` con sugerencia anti-bot, y deteccion de `.NET 10` en `Guide.doctor`.

## Novedades v9.7.1

- **`search()` limpio y sin truncar (`dts-synonyms.mjs`, `dts-generator.mjs`):** eliminada la contaminación de `cache_clear`/`cache_stats` en `"descargar video youtube"` y `pulse_act`/`pulse_record` en `"workspace bootstrap"`, reubicados `editar`/`codigo` en `Runtime.files` (`files.patch`, `multiPatch`, `editLines`, `readLines`, `readBatch`), y eliminada la copia duplicada de `declare const blender` en `Runtime.files`. **`dts_truncated: false`** en las 6 búsquedas típicas.
- **Hardening `-ec` (`host/src/security/guards.mjs`):** añadido `-ec` a la decodificación/auditoría de comandos codificados en PowerShell (`-EncodedCommand`, `-ec`, `-enc`, `-enco`, `-encoded`, `-EnC` y opacos bloqueados; `node -e` / `python -c` permitidos).
- **Edición masiva en 1 llamada (`file-edit-helpers.mjs`, `code-mode.mjs`, `hud-icon-detector.mjs`):** añadidos `files.applyAndCheck` (atómico con rollback si falla `checkSyntax`) y `files.findAndReplaceBatch` (`dry_run: true` por defecto + snapshot `undoLast`), ambos mapeados al ícono `pencil`.
- **Pulse X HUD (`SkydiveHudWindow.cs` + `Assets/sounds/`):** des-transformación líquida suave (`MorphDurationSec = 1.18f`) al volver a Gemini/Antigravity con sonido `morph_1..4`, fadeout `640ms`, TTL extendido para tareas largas (`180s` mínimo en `thinking`/`acting`, `120s` standby), y filtrado cálido en `sfx_compass`, `loop_compass`, `sfx_tool`, `sfx_camera`, `sfx_github`, `sfx_terminal` y `sfx_despawn`.

## Novedades v9.7.0

- **Terminal PowerShell Persistente + Vía Rápida (`host/src/domains/shell.mjs` + `shell-session.mjs`):** Auto-detección `pwsh`/`powershell.exe` (`shell: "auto" | "pwsh" | "powershell" | "cmd"`), UTF-8 estricto sin BOM, sesiones persistentes reutilizables (`sh.session`) con cola FIFO, `AbortSignal`, timeout duro e inactividad con `.unref?.()`, `sh.exec(bin, args, opts)` vía `execFile`, `sh.bg`, `sh.pipeline`, `sh.git`, `tail`/`grep` y `CRITICAL_RISK` bloqueado dentro de sesión persistente.
- **Descarga de Videos de Primera Clase (`src/plus/media-downloader.mjs`):** `video.info(url)`, `video.download(url, opts)` (`best|1080p|720p|480p|audio_mp3|audio_wav`, `background: true` en `JobManager`), `video.subtitles(url, opts)` y `video.inspect(filePath)`, con validación estricta `http://`/`https://`, anti-inyección de flags (`--`), `validateSafePath` y detección de `yt-dlp`/`pwsh` en `Guide.doctor`.
- **`workspace.bootstrap()` + `files.readBatch()`:** Contexto de arranque en 1 llamada (`root`, `tree`, `git`, manifiestos, reglas y runtimes) y lectura paralela en lote con `hash_short` para encadenar hacia `files.multiPatch`.
- **Atajos Unificados:** Nuevas fachadas cortas en `execute` (`docs.*`, `web.*`, `sys.*`, `roblox.*`, `audio.*`, `music.*`) sincronizadas en `dts-synonyms.mjs`.

## Novedades v9.6.4

- **Coordenadas unificadas en `mouse.pos()` (`BackgroundDispatcher.cs`):** default `space: "screen"` cuando no se pasa `hwnd`, devolviendo `space`, `space_rect: { x, y, w, h }`, `nx`/`ny` exactos (`(960, 540)` → **`nx: 500, ny: 500`** en `1920x1080`) y `window_nx`/`window_ny` separados.
- **Audio polifónico real (`HudAudioMixer.cs`):** mezclador WinMM `waveOut` de 8 voces + 1 loop con crossfade suave y limitador soft-knee (`tanh`), + **48 sonidos remasterizados Mixkit** (`[-15.9 dB .. -12.8 dB]`) cubriendo los **36 íconos** sin cortes ni explosiones.
- **SoM secuencial (`ScreenCaptureEngine.cs`):** etiquetas `@1, @2, @3...` consecutivas sin huecos tras el filtrado.
- **`dry_run: true` honesto (`host/src/engine.mjs`):** siempre devuelve `executed: false` y, en perfil `personal`, marca comandos seguros (`echo`) con `risk: "READ"` / `requires_human_verification: false` manteniendo `CRITICAL_RISK` bloqueado.
- **Descubrimiento `.d.ts`:** `call: "zalvryx.Blender.import_model"` sin doble prefijo en `search()` y entrada dedicada `desktop_ocr` para `search("ocr boxes")` en el top-3.

## Novedades v9.6.3

- **Chrome/Edge CDP completo (`src/plus/cdp-bridge.mjs`):** `browser.closeTab(targetId)` y `browser.stop()` registrados como acciones simples (`Web.cdp_closeTab` / `Web.cdp_stop`) y documentados en `.d.ts` — cierra únicamente pestañas/PIDs propios de Zalvryx sin tocar el Chrome personal del usuario.
- **Fix de doble prefijo `.d.ts` (`src/plus/dts-generator.mjs`):** `search("blender image 3d")` muestra `Blender.import_model` sin duplicar `Blender.Blender.*` y ubica `Runtime.blender` en el #1 (`dts_truncated: false`).
- **32 SFX reales de Mixkit en Pulse X HUD (`services/pulse-x-service/Assets/sounds/`):** 6 base + 20 contextuales `sfx_*` + 6 loops continuos `loop_*` (`22050 Hz` mono 16-bit PCM).
- **Validación real E2E en Windows:** CDP aislado (`dom`/`fill`/`click`/`eval`/`screenshot`/`closeTab`/`stop`) y entrada real en Notepad (`typeInstant` Unicode, `hotkey`, `mouse.move` `space: "screen"` → `(960, 540)`, `mouse.wheel`, `paste_prompt` honesto).

## Novedades v9.6.2

- **Ojos estructurados:** `desktop.ocr()` devuelve `lines` y `boxes` con `nx/ny` `0..1000`, y `captureScreen({ annotated: true })` añade Set-of-Mark `@1/@2` + `elements[]` JSON también en escritorio/monitor.
- **Fix `-24 px` y `windows()` limpio:** `normalized: true` usa `space: "screen"` por defecto (`(500, 500)` → `(960, 540)` en `1920x1080`) y `/windows` oculta el overlay del HUD salvo `include_hud: true`.
- **`dry_run: true` real en `Shell`**, **`files.readLines` compacto**, **caché de `blender.status()` (`< 25 ms`)**, **logs rotativos en `remote-gateway.txt`**, y **pill negro moderno con estrellita arcoíris giratoria + loops de audio `SND_LOOP`**.

## Novedades v9.6.1

- **Lectura estructural y edición quirúrgica segura (`src/plus/file-edit-helpers.mjs`):** `files.tree`, `files.outline`, `files.readSymbol`, `files.readLines` (`eol`/`bom`/`hash_short`), `files.patch` optimista (`STALE_FILE`, `closest_regions`, `verify_syntax`), `files.multiPatch` atómico, `files.checkSyntax`, `files.undoLast` y `files.grep` con `.gitignore`.
- **Code Mode Turbo + Blender 5.x Pro (`src/plus/blender-pro.mjs`):** `mapLimit`, `retry`, `didYouMean`, fachada `blender.{status,run,fromImage,inspect,export,preview}` (`relief`/`silhouette`/`reference`/`depth_external`, `BLENDER_EEVEE` 2×2 JPEG vía `_mcp_images` `<= 280 KB`) y compatibilidad verificada con **Blender 5.3.1.0 (Microsoft Store)**.
- **Pulse X HUD 3D:** morph `0.72s` en paleta pura de Gemini (`#4285F4` → `#8B5CF6`) y 6 sonidos contextuales (`sfx_game`, `sfx_pencil`, `sfx_terminal`, `sfx_vision`, `sfx_docs`, `sfx_browser`).

## Novedades v9.6.0

- **Endurecimiento de Gateway Remoto y Reconexión:** manejo seguro de cortes móviles (`aborted`/`close`), logging redactado de `initialize`/`DELETE /mcp`/sesiones expiradas (`Mcp-Session-Id`), recuperación automática de Pulse X ante reinicio del daemon, bloqueo `403` con `Tailscale-User-Login`/`X-Forwarded-For`/`CF-Connecting-IP` y cobertura E2E completa en `tests/remote.test.mjs` con vault DPAPI temporal aislado.
- **HUD Pulse X 3D SDF Real (`Jelly3DRenderer.cs`):** morph viscoso real silueta-a-silueta y color-a-color con normales 3D, doble brillo especular de estudio, Fresnel e interactividad de perspectiva al acercar el mouse (sin robar foco ni salir en capturas).

## Novedades v9.5.0

- **CI/CD en Windows (`.github/workflows/ci.yml`):** Workflow automático en `windows-latest` con caché npm/NuGet que ejecuta `check-syntax.mjs`, `tsc --noEmit`, `dotnet publish` `.NET 10`, `npm run smoke`, `npm test` y `npm run package:pulse`.
- **Auditoría Pública `strict` + Benchmarks (`npm run bench`):** Pruebas de perfil `ZALVRYX_SECURITY_PROFILE=strict` junto a `personal`, modularización de `native-studio-bridge.mjs`, `blender-bridge.mjs`, `video-inspector.mjs` y `video-editor-domain.mjs`, y script reproducible `scripts/benchmark.mjs`.

## Novedades v9.0.0

- **CLI de Onboarding (`zalvryx-plus init` / `npm run init`):**
  - Detección automática e inyección segura (merge idempotente + respaldo `.bak` + `--dry-run`) en **Antigravity**, **Claude Desktop**, **Cursor** y **Windsurf** sin sobrescribir servidores MCP existentes (`--profile personal|strict`, `--mode cloudflare|compact|full`).
  - Subcomandos `zalvryx-plus status` (verifica clientes, `ZalvryxPulseX.exe`, `motionweb` y túneles) y `zalvryx-plus release-manifest`.
- **Empaquetado y Verificación de Binarios (`npm run package:pulse`):**
  - `scripts/package-pulse-x.mjs` genera `SHA256SUMS.txt` y `manifest.json` en `artifacts/pulse-x-v9.0.0/` (ignorado por Git) para distribución verificable de Pulse X `win-x64`.

## Novedades v8.5.0 (Pulse X Pro)

- **HUD Apilado con Ícono Gemini 3D Estilo Gelatina (`SkydiveHudWindow.cs`):**
  - Estrella 3D de 4 puntas redondeadas con gradiente oficial de 4 colores, reflejos especulares curvos, física *squash & stretch* + pliegue 3D a ~60 FPS (`0 %` CPU en reposo) flotando sobre fondo 100 % transparente (sin halo circular), con la Barra Dinámica centrada debajo e íconos vectoriales GDI+ (`✓`, `×`, spinner, onda `LIVE`, punto `REC`).
- **Activación Universal + Antigravity Live (`LiveSessionWatcher.cs` + `/hud/state`):**
  - Endpoint `/hud/state` conectado a `server.mjs` (`ZALVRYX_PULSE_HUD=auto|always|off`) y detector dual de **Antigravity Live** (proceso/ventana + sesión WASAPI `AudioSessionStateActive` con liberación COM estricta, `ZALVRYX_LIVE_WATCHER=auto|on|off`).
- **Multi-Monitor Real + Per-Monitor DPI v2 (`ScreenCaptureEngine.cs` + `SkydiveHudWindow.cs`):**
  - El HUD se posiciona y escala automáticamente en el monitor de la ventana objetivo (`MonitorFromWindow` + `GetDpiForMonitor`), y `pulse_see` acepta `monitor: "primary" | "virtual" | "window" | index` con soporte de coordenadas negativas y reporte `monitors[]`.
- **`pulse_record` / `desktop.record` (`ActionRecorder.cs`):**
  - Grabador de acciones (`op: "start" | "stop" | "status"`) en hilo STA dedicado (`WH_MOUSE_LL` + `WH_KEYBOARD_LL`), parada inmediata con `Esc`, redacción automática de contraseñas (`IsPassword`) y compilación a `steps[]` + `code_snippet` listo para `snippets.save(...)`.

## Novedades v8.2.0

- **Gateway Remoto Oficial para Gemini App (iPhone y Web) (`src/remote/`):**
  - Transporte **MCP Streamable HTTP (`/mcp`)** + **OAuth 2.1** completo (RFC 9728/8414/7591, PKCE `S256`, rotación de `refresh_token` con detección de reuso, hashes SHA-256 cifrados en **Windows DPAPI** y emparejamiento por PIN de 6 dígitos con bloqueo tras 5 intentos).
  - **System Tray Kill-Switch (`TrayKillSwitch.cs`) + Dashboard Local `/ui`:** Icono verde/rojo en la bandeja de Windows y panel web local en `127.0.0.1:8765/ui` blindado con token CSRF efímero y bloqueo `403` ante cabeceras de túnel.
  - **`desktop.pastePrompt` + Compresión JPEG Móvil:** Pegado Unicode fiel con respaldo/restauración de portapapeles (bloqueo anti-bypass hacia terminales en perfil `balanced`), badge **`REMOTE`** en la Barra Dinámica STA y compresión JPEG automática (`1280px`, `q=75`) en capturas remotas.
  - **Adaptador de Túneles (`tunnel-adapter.mjs`) + Skill Compañero (`skills/zalvryx-gemini-app/SKILL.md`):** Soporte para `tailscale`, `cloudflared`, `ngrok` y `--public-url`.

## Novedades v8.0.0

- **Sistema de Plugins ESM de Usuario (`src/plus/plugin-loader.mjs`):**
  - Carga automática tolerante a fallos desde `ZALVRYX_PLUGINS_DIR` o `~/.zalvryx/plugins/*.mjs` (aislando errores en `failed[]` y bloqueando sobrescritura de dominios core).
  - Gestión y recarga en caliente sin reiniciar MCP vía `Guide.plugins({ op: "list" | "reload" | "scaffold" })`, ejecución directa con `plugins.<Nombre>.<accion>()` dentro de `execute` (siempre pasando por `_runWithSecurity`, `redactData` y `deliverInVm`), indexación en `.d.ts` y recurso MCP `zalvryx://plugins/loaded`.
- **Arquitectura Modular Limpia (0 Acciones Perdidas):**
  - Retiro definitivo de las guías heredadas `host/src/domains/guide.mjs` y `studio/src/domains/guide-domain.mjs` (unificadas en `src/plus/guide-handler.mjs`).
  - Descomposición de los 7 monolitos principales en barrels retrocompatibles y submódulos cohesivos: `plus-kernel.mjs`, `host/src/domains/services.mjs` (`services/`), `studio/src/bridge/studio-bridge.mjs` (`studio/`), `studio/src/domains/tiktok-pipeline-domain.mjs` (`tiktok/`), `studio/src/domains/blender-domains.mjs` (`blender/`), `studio/src/domains/core-domains.mjs` (`roblox-core/`) y `studio/src/domains/world-domains.mjs` (`roblox-world/`).
- **Hardening y Confiabilidad v8.0:**
  - Cierre de inyección Luau en `collisionFidelity` (lista blanca estricta), bloqueo anti-SSRF de metadata cloud (`169.254.169.254`) en `Studio.http_get`, soporte IPv6 `[::1]` en el puente HTTP de Roblox Studio, contención de rutas en exportación de scripts, limpieza garantizada de temporales `zalvryx_*` + UUID y timers `.unref?.()` en toda la base.
  - **Suite de 8 archivos de pruebas modulares** (`tests/*.test.mjs`, 22/22 PASS sin `--test-force-exit`) validada integralmente con `npm run audit:all`.

---

## Arquitectura General (v10.0.0)

```text
zalvryx-plus/
├── server.mjs                              # Entrada MCP STDIO + fábrica createZalvryxMcpServer (cloudflare 2-tool / compact / full)
├── package.json                            # v10.0.0 (MCP SDK, Zod, @resvg/resvg-js, Office/PDF, remote, audit:all, bench)
├── src/remote/
│   ├── remote-cli.mjs                      # CLI `npm run remote` (--tunnel, --policy, --tray, --port)
│   ├── remote-gateway.mjs                  # Servidor HTTP local + StreamableHTTPServerTransport (/mcp) + /ui + /admin/*
│   ├── oauth-router.mjs                    # Endpoints OAuth 2.1 + PKCE S256 + DCR + pantalla PIN
│   ├── oauth-store.mjs                     # Almacén DPAPI (hashes SHA-256, rotación/reuso de refresh tokens)
│   ├── remote-policy.mjs                   # Perfiles readonly / balanced / full + anti-tunnel guard
│   ├── local-dashboard.mjs                 # Dashboard HTML autocontenido en GET /ui (+ toggles Pulse X 3D/HUD)
│   └── tunnel-adapter.mjs                  # Adaptador tailscale / cloudflared / ngrok
├── skills/                                 # Catálogo modular de 10 skills validados (`scripts/validate-skills.mjs`)
├── src/plus/
│   ├── plus-kernel.mjs                     # Kernel v9.9.3: 9 Mega-Dominios + Plugins ESM, pre-warm shell, JobManager, SessionStore
│   ├── plugin-loader.mjs                   # Cargador ESM de plugins de usuario (~/.zalvryx/plugins, tolerante a fallos, anti-override)
│   ├── domain-specs.mjs                    # Especificaciones canónicas de los 9 Mega-Dominios y modos de herramientas
│   ├── guide-handler.mjs                   # Guía unificada, explain (Host/Studio/Plugin), doctor --fix y Guide.plugins (list/reload/scaffold)
│   ├── recipes.mjs                         # Recetas listas para usar (Pulse X, Video Editorial, Code Mode, Blender, Plugins)
│   ├── code-mode.mjs                       # Sandbox node:vm (deliverInVm, AbortSignal, watchdog async, max_calls) + helpers nativos
│   ├── dts-generator.mjs                   # Buscador tokenizado ES/EN + firmas .d.ts + pre-validación validateActionArgs
│   ├── dts-synonyms.mjs                    # Grupos de sinónimos ES/EN y definiciones de runtime helpers
│   ├── session-store.mjs                   # Memoria efímera en RAM (state.*, LRU, TTL, límite 2 MB)
│   ├── job-manager.mjs                     # Gestor de tareas largas asíncronas (jobs.*) con notificaciones MCP
│   ├── cdp-bridge.mjs                      # Cliente nativo Chrome/Edge CDP loopback-only sin Playwright (browser.*)
│   ├── snippet-store.mjs                   # Almacén de macros JS reutilizables (snippets.*)
│   ├── temp-gc.mjs                         # Purga automática segura de temporales (_zalvryx_tmp/ y zalvryx_*)
│   ├── simple-actions.mjs                  # Acciones rápidas (Terminal, Workspace, Blender, Video, Web)
│   ├── pulse-x-engine.mjs                  # Cliente Pulse X + lifecycle --parent-pid + SDK desktop/win
│   ├── pulse-x-domain.mjs                  # 4 acciones unificadas (pulse_run, pulse_see, pulse_act, pulse_service)
│   ├── pulse-to-camera.mjs                 # Traductor de trazas pulse_run -> camera_keyframes + foley_events
│   ├── video-voice.mjs                     # Motor TTS word-sync (Windows SAPI offline, edge-tts opcional, mock)
│   ├── video-cache.mjs                     # Caché SHA-256 LRU (500 MB) para voz, foley y renders
│   ├── video-director.mjs                  # Compilador TimelineProjectV7 + staging seguro + Auto-Foley + BGM + contact sheet
│   ├── video-styles.mjs                    # 5 presets editoriales
│   ├── video-craft-engine.mjs              # Edición quirúrgica (direct_video, edit_patch, j_l_cut, human_grade, human_audio_craft)
│   └── video-vector-engine.mjs             # Video Code Mode (video_run) + render SVG 2.0 ~3 ms + compose_scene
├── services/pulse-x-service/               # Daemon headless .NET 10 (Win32 P/Invoke puro, HUD STA/DPI v2, Windows.Media.Ocr)
├── studio/scripts/motionweb/               # Proyecto Remotion 4 (EditorialExplainer + 11 primitivas en src/components/)
├── host/src/
│   ├── security/                           # Política personal/strict, guards.mjs anti-bypass, HumanGate, vault DPAPI, redactor, audit SHA-256
│   └── domains/
│       ├── services.mjs + services/        # Barrel + 7 submódulos PSeInt (CLI endurecido, plantillas, consola, diagramas)
│       └── *.mjs                           # Files, Documents, Shell, Dev, Workflows, System, Security, Network, Hosts, Creative, Orbit, LinkedIn
├── studio/src/
│   ├── bridge/
│   │   ├── studio-bridge.mjs + studio/     # Barrel + 4 submódulos HTTP Long-Poll (IPv6 [::1], failover, colas, sesiones)
│   │   ├── blender-bridge.mjs              # Puente TCP/CLI Blender (estándar + Microsoft Store)
│   │   └── native-studio-bridge.mjs        # Puente nativo StudioMCP C++
│   └── domains/
│       ├── blender-domains.mjs + blender/         # Barrel + 4 submódulos (Blender, BlenderStudio, Pipeline)
│       ├── core-domains.mjs + roblox-core/        # Barrel + 4 submódulos (Studio, Instances, Properties, Scripts, Luau)
│       ├── world-domains.mjs + roblox-world/      # Barrel + 3 submódulos (World, Terrain, Lighting, UI, Assets, Physics, Selection, Playtest)
│       └── tiktok-pipeline-domain.mjs + tiktok/   # Barrel + 3 submódulos TTS/diálogo expresivo/shorts
└── tests/                                  # 8 suites modulares (cdp, code-mode, mcp-protocol, plugins, pulse-x, security, studio-domains, video)
```

---

## Modos de Herramientas (`cloudflare` vs `compact` vs `full`)

| Modo | Variable de entorno | Herramientas expuestas en `tools/list` | Peso / Ahorro |
|---|---|---|---|
| **`cloudflare` (por defecto)** | `ZALVRYX_TOOL_MODE=cloudflare` | **2 herramientas puras:** `search`, `execute` | **~209 tokens (`834` chars) — 92.7 % menos** que `full` |
| **`compact` (opt-in)** | `ZALVRYX_TOOL_MODE=compact` | **4 herramientas:** `Code`, `Workspace`, `Video`, `Guide` | **86.2 % menos** que `full` |
| **`full` (opt-in)** | `ZALVRYX_TOOL_MODE=full` | **9 Mega-Dominios** (+ plugins cargados) | Catálogo completo directo |

### Flujo Puro de 2 Herramientas (`search` → `execute`)

1. **`search({ query, limit?, include_dts?: true, max_chars?: 3500 })`**  
   Busca de forma tokenizada (palabras clave + prefijos + sinónimos ES/EN) en todas las acciones, plugins y helpers, devolviendo coincidencias rankeadas, firmas `.d.ts` compactas y ejemplos de uso en 1 sola llamada.
2. **`execute({ code, session_id?, timeout_ms?, max_calls?, max_output_chars? })`**  
   Ejecuta JS `async` en el sandbox `node:vm` blindado con acceso nativo a:
   - `sh(cmd, opts)` → `Terminal.run`
   - `pulse(stepsOrCode, opts)` y `desktop.*` → automatización en 2º plano con auto-arranque de Pulse X
   - `browser.*` → Chrome/Edge CDP nativo sin Playwright (`status`, `launch`, `targets`, `open`, `dom`, `click`, `fill`, `eval`, `screenshot`)
   - `state.*` → memoria efímera en RAM entre turnos (`session_id`)
   - `video.*` → `direct`, `run`, `voice`, `pulseToCamera`
   - `files.*` → `read`, `write`, `list` (incluyendo `.docx`, `.xlsx`, `.pdf`, `.csv`)
   - `jobs.*`, `help(query)`, `snippets.*`, `plugins.<Nombre>.<accion>(args)` y `zalvryx.<Dominio>.<accion>(args)`

---

## Política de Seguridad de Terminal (`personal` vs `strict`)

| Perfil | Variable de entorno | Comportamiento |
|---|---|---|
| **`personal` (por defecto)** | `ZALVRYX_SECURITY_PROFILE=personal` | Comandos cotidianos y de desarrollo se ejecutan sin fricción. El desafío humano de 6 caracteres se dispara **solo en `CRITICAL_RISK`** (evaluando segmentos compuestos, aliases PowerShell, `RunAs` y decodificando `-EncodedCommand`). |
| **`strict` (opt-in)** | `ZALVRYX_SECURITY_PROFILE=strict` | Aplica la política AGY estricta con confirmación humana para comandos mutables. |

---

## Inicio Rápido en 2 Minutos (`zalvryx-plus init`)

1. **Instala dependencias y compila Pulse X (o descarga el asset precompilado):**
   ```powershell
   npm install
   # Con .NET 10 SDK instalado:
   npm run audit:all
   ```
   > **Sin SDK de `.NET 10`:** si descargas `ZalvryxPulseX` precompilado desde **GitHub Releases**, verifica su integridad con `SHA256SUMS.txt` (`Get-FileHash`) y colócalo en `services/pulse-x-service/bin/publish/`.
2. **Previsualiza y configura tus clientes MCP en 1 comando (sin perder servidores previos):**
   ```powershell
   # Vista previa sin modificar archivos:
   npx zalvryx-plus init --clients antigravity,claude,cursor,windsurf --profile personal --mode cloudflare --dry-run

   # Aplicar merge seguro (crea respaldo .bak):
   npm run init -- init --clients antigravity,claude --profile personal --mode cloudflare

   # Verificar estado del entorno:
   npm run init -- status
   ```
3. **Generar manifiesto SHA-256 de release (`artifacts/pulse-x-v9.0.0/`):**
   ```powershell
   npm run package:pulse
   ```

---

## Instalación y Verificación Integral (`npm run audit:all`)

```powershell
# 1. Instalar dependencias Node.js del servidor MCP
npm install

# 2. Instalar dependencias de Remotion y asegurar Chromium headless local
Push-Location studio/scripts/motionweb
npm install
npx remotion browser ensure
Pop-Location

# 3. Ejecutar auditoría completa (check-syntax + .NET 10 publish + tsc + smoke + 9 suites de tests)
npm run audit:all
```

---

## Conexión Remota desde Gemini App (iPhone y Web)

1. **Inicia el gateway remoto con túnel y System Tray:**
   ```powershell
   npm run remote -- --tunnel tailscale --tray
   # Alternativas: --tunnel cloudflared | --tunnel ngrok | --public-url https://tu-dominio.example
   ```
2. **Conecta Gemini App:**
   - Abre **Gemini App** en tu iPhone o Web → **Configuración → Conectores → + Personalizado**.
   - Pega la URL **`MCP Endpoint`** (`https://.../mcp`) impresa en la terminal.
   - Cuando se abra la pantalla de autorización OAuth, ingresa el **PIN de 6 dígitos** mostrado en tu PC.
   - *(Opcional)* Copia el contenido de `skills/zalvryx-gemini-app/SKILL.md` en las instrucciones de tu Gem.
3. **Ejemplos rápidos desde el iPhone:**
   - **Pegar un prompt largo en Antigravity:** pide *"Usa `desktop.pastePrompt` para pegar este prompt en Antigravity sin enviarlo"* → ejecuta en 2º plano mostrando el badge `REMOTE`.
   - **Controlar escritorio o navegador:** *"Toma captura de VS Code con `pulse_see`"*, *"Lee la pestaña activa en Chrome con `browser.dom`"*.
   - **Cambiar política o pausar al instante:** abre el dashboard local (`http://127.0.0.1:8765/ui`) o haz clic derecho en el **icono verde/rojo del System Tray** para pausar/reanudar o cambiar entre `readonly`, `balanced` (default) y `full`.

---

## Configuración MCP Recomendada (`mcp_config.json`)

Reemplaza `<RUTA_AL_REPO>` por la ruta local donde clonaste el repositorio:

```json
{
  "mcpServers": {
    "Zalvryx_Plus": {
      "command": "node",
      "args": ["<RUTA_AL_REPO>/server.mjs"],
      "env": {
        "ZALVRYX_TOOL_MODE": "cloudflare",
        "ZALVRYX_SECURITY_PROFILE": "personal",
        "ZALVRYX_PULSE_HUD": "auto"
      }
    }
  }
}
```
