# Zalvryx Plus v7.5.0

Servidor MCP unificado (**Node.js ESM + `.NET 10` Windows + Remotion 4 + FFmpeg**) que consolida **Zalvryx Host** y **Studio Suite** sobre 4 pilares diseñados para agentes rápidos, deterministas y de mínimo consumo de tokens:

1. **Cloudflare Code Mode Puro (`cloudflare` por defecto — 2 herramientas):** Expone solo **`search`** y **`execute`** en `tools/list` (**~192 tokens**, **93.6 % de ahorro** frente al modo `full`), con búsqueda tokenizada ES/EN + firmas TypeScript (`.d.ts`), cancelación real vía `notifications/cancelled` (`AbortSignal`), `JobManager` asíncrono (`jobs.start/status/list/logs/cancel`), MCP Resources/Prompts dinámicos y un runtime `node:vm` blindado con helpers (`sh`, `pulse`, `desktop.*`, `video.*`, `files.*`, `help`, `snippets.*`, `jobs.*`, `zalvryx.*`).
2. **Política Personal de Terminal (`personal` por defecto) + Anti-Bypass:** Cero fricción en comandos cotidianos/dev, reservando el desafío humano de 6 caracteres (`CRITICAL_RISK`) para operaciones destructivas con evaluación por segmento compuesto (`;`, `&&`, `||`, `|`, `$(...)`), decodificación `-EncodedCommand`, cobertura de aliases (`ri`, `erase`, `RunAs`) y `isTempPathOnly()` estricto.
3. **Pulse X v7.2 (`.NET 10` + OCR Nativo + HUD STA/DPI v2):** Automatización de escritorio en 2º plano sin robar foco ni mover el cursor, Barra Dinámica *top-center* con marshaling STA real y `PerMonitorV2` DPI (`WS_EX_NOACTIVATE` + `WDA_EXCLUDEFROMCAPTURE`), fallback automático **OCR nativo `Windows.Media.Ocr`** + verbo `click_text`, y `screenshot_on_fail` en `_mcp_images` incluso en fallos.
4. **Motor de Video Multi-Estilo Editorial (`Video Director`) + Auto-Detección 3D:** Compilador `TimelineProjectV7` (con normalización de escenas planas) → Remotion 4 + SVG 2.0 + Auto-Foley SFX + BGM + FFmpeg (`-14 LUFS`), y auto-detección de **Blender** (estándar, PATH y Microsoft Store con resolución de PID real).

---

## Novedades v7.5.0 y Auditoría (`npm run audit:all`)

- **Motor TTS Word-Sync (`src/plus/video-voice.mjs` + `video.voice`):** Síntesis offline nativa en Windows (`sapi` vía `SpeechSynthesizer.add_SpeakProgress`) y soporte opcional `edge-tts` + `mock`, generando `.wav`, `.srt`, `words[]` y `markers` (`marker_words`) integrados automáticamente vía `audio.voice_script`.
- **Caché SHA-256 de Video (`src/plus/video-cache.mjs`):** Caché por contenido (`voice` / `foley` / `render`, LRU 500 MB) integrado en `video-director.mjs`, `temp-gc.mjs` y `Video.cache_stats`/`cache_clear`.
- **Puente `pulse_to_camera` (`src/plus/pulse-to-camera.mjs` + `video.pulseToCamera`):** Convierte trazas de `pulse_run` (con `bbox` y `window_rect`) en `camera_keyframes`, `foley_events` y `callout_suggestions` para `dev-screencast-pro`.
- **4 Nuevas Primitivas Remotion Editoriales:** `CodeDiffBlock` (`code_diff`), `DiagramFlow` (`diagram_flow`), `ReceiptScroll` (`receipt_scroll`) y `SubtitleBurner` (`subtitle_burner` con resaltado palabra por palabra automático en `EditorialExplainer.tsx`).
- **Base v7.4.0 conservada:** Sesiones efímeras `state.*`, pre-validación `.d.ts`, conector Chrome/Edge CDP (`browser.*`), Pulse X + OCR y `npm run audit:all`.

---

## Arquitectura General (v7.5.0)

```text
zalvryx-plus/
├── server.mjs                              # Entrada MCP STDIO (cloudflare 2-tool default / compact / full) + --smoke-check + _mcp_images
├── package.json                            # v7.1.0 (MCP SDK, Zod, @resvg/resvg-js, Office/PDF)
├── src/plus/
│   ├── plus-kernel.mjs                     # Kernel v7.1.0: modos cloudflare/compact/full, 9 Mega-Dominios, _runWithSecurity, Guide + doctor
│   ├── code-mode.mjs                       # Sandbox node:vm (deliverInVm, watchdog async, max_calls, _mcp_images) + helpers sh/pulse/desktop/video/files/help/snippets
│   ├── dts-generator.mjs                   # Buscador tokenizado ES/EN + prefijos + sinónimos + firmas .d.ts (include_dts, max_chars)
│   ├── snippet-store.mjs                   # Almacén de macros JS reutilizables (snippets.*)
│   ├── simple-actions.mjs                  # Acciones rápidas (Terminal, Workspace, Blender, Video, Web)
│   ├── pulse-x-engine.mjs                  # Cliente Pulse X + lifecycle --parent-pid + SDK desktop/win
│   ├── pulse-x-domain.mjs                  # 4 acciones unificadas (pulse_run, pulse_see, pulse_act, pulse_service) + ensurePulseXService()
│   ├── video-director.mjs                  # Compilador TimelineProjectV7 + staging seguro + Auto-Foley + BGM + contact sheet
│   ├── video-styles.mjs                    # 5 presets editoriales (editorial-explainer, kinetic-short, dev-screencast-pro, documentary-clean, product-showcase)
│   ├── video-craft-engine.mjs              # Edición quirúrgica (direct_video, edit_patch, j_l_cut, human_grade, human_audio_craft, video_project)
│   └── video-vector-engine.mjs             # Video Code Mode (video_run) + render SVG 2.0 ~3 ms + compose_scene + video.direct
├── services/pulse-x-service/               # Daemon headless .NET 10 (Win32 P/Invoke puro, sin WPF)
├── studio/scripts/motionweb/               # Proyecto Remotion 4 (EditorialExplainer + 9 primitivas en src/components/)
├── host/                                   # Seguridad (personal/strict, CRITICAL_RISK gate, guards, redactor, audit) y dominios Host
├── studio/                                 # Subdominios Blender (con auto-detección Windows/Store), VideoEditor, MusicStudio y RobloxStudio
└── tests/plus.test.mjs                     # Suite automatizada (node --test)
```

---

## Modos de Herramientas (`cloudflare` vs `compact` vs `full`)

| Modo | Variable de entorno | Herramientas expuestas en `tools/list` | Peso / Ahorro |
|---|---|---|---|
| **`cloudflare` (por defecto)** | `ZALVRYX_TOOL_MODE=cloudflare` | **2 herramientas puras:** `search`, `execute` | **~192 tokens (`765` chars) — 93.6 % menos** que `full` |
| **`compact` (opt-in)** | `ZALVRYX_TOOL_MODE=compact` | **4 herramientas:** `Code`, `Workspace`, `Video`, `Guide` | **86.4 % menos** que `full` |
| **`full` (opt-in)** | `ZALVRYX_TOOL_MODE=full` | **9 Mega-Dominios:** `Workspace`, `Terminal`, `System`, `Web`, `Code`, `Blender`, `Video`, `RobloxStudio`, `Guide` | Catálogo completo directo |

### Flujo Puro de 2 Herramientas (`search` → `execute`)

1. **`search({ query, limit?, include_dts?: true, max_chars?: 3500 })`**  
   Busca de forma tokenizada (palabras clave + prefijos + sinónimos ES/EN, ej. `"git status"`, `"pantalla"`, `"editar video"`) en ~596 acciones, helpers y recetas, devolviendo coincidencias rankeadas, firmas `.d.ts` compactas y ejemplos de uso en 1 sola llamada.
2. **`execute({ code, timeout_ms?, max_calls?, max_output_chars? })`**  
   Ejecuta JS `async` en el sandbox `node:vm` blindado con acceso nativo a todos los dominios y atajos de primera clase:
   - `sh(cmd, opts)` → ejecuta en `Terminal.run` (soporta `Promise.all` y composición en JS).
   - `pulse(stepsOrCode, opts)` y `desktop.*` → automatización en 2º plano con **auto-arranque transparente de Pulse X**.
   - `video.direct(timeline)` / `video.run(code, opts)` → compilación y render Remotion 4 + Auto-Foley.
   - `files.read(p)` / `files.write(p, content)` / `files.list(p)` → lectura/escritura rápida (incluyendo `.docx`, `.xlsx`, `.pdf`, `.csv`).
   - `help(query)` y `snippets.run(name, input)` / `snippets.save(...)` / `snippets.list()`.
   - `zalvryx.<Dominio>.<accion>(args)` → acceso directo a las ~596 acciones de los 9 Mega-Dominios.

---

## Política de Seguridad de Terminal (`personal` vs `strict`)

| Perfil | Variable de entorno | Comportamiento |
|---|---|---|
| **`personal` (por defecto)** | `ZALVRYX_SECURITY_PROFILE=personal` | Comandos cotidianos y de desarrollo (`git`, `npm`, `npx`, `node`, `python`, `dotnet`, `winget`, `dir`, `ls`, `pwsh`, builds, lectura/edición) se ejecutan directamente sin pedir código. El desafío humano de 6 caracteres se dispara **solo en `CRITICAL_RISK`** (borrado recursivo/masivo fuera de temporales, `format`/`diskpart`/`bcdedit`/`cipher /w`, `reg delete HKLM`/`sc delete`/`shutdown /s /f`/desactivar Defender o Firewall, `curl|sh`/`irm|iex`, `git push --force` a `main`/`master` o `git reset --hard`). |
| **`strict` (opt-in)** | `ZALVRYX_SECURITY_PROFILE=strict` | Aplica la política AGY estricta clásica (`default` / `auto_safe` / `full_access`) con confirmación humana para comandos mutables. |

Cuando un comando dispara `CRITICAL_RISK`, el servidor devuelve un contrato estructurado sin ejecutar el comando:
`{ requires_user_confirmation: true, risk_level: "CRITICAL", warning_for_user, challenge_id, challenge_code, expires_in_sec: 180, instruction }`.

---

## Motor Pulse X v7 (`pulse()` / `desktop.*`)

- **Ráfagas en 1 llamada:** Soporta `steps[]` con `attach`, `launch` (incluyendo UWP/Store como `calc.exe`), `find`, `click`, `double_click`, `right_click`, `fill`, `type`, `hotkey`, `scroll`, `wait_until`, `assert`, `read`, `close`.
- **Auto-arranque + Short-circuit:** `pulse()` y `desktop.*` arrancan `ZalvryxPulseX.exe` automáticamente si estaba detenido. Detiene la ráfaga al primer fallo, devuelve `snapshot_diff`, `latencies_ms`, `live_summary` y `_mcp_images` si `screenshot_on_fail: true`.
- **Barra Dinámica Top-Center:** `ZALVRYX_PULSE_HUD=auto` (`WS_EX_NOACTIVATE` + `WDA_EXCLUDEFROMCAPTURE`), token local 256-bit, rechazo `403` a `Origin` externo, watchdog `--parent-pid` y aborto inmediato con `Esc`.

---

## Motor de Video Multi-Estilo v7 (`video.direct` / `video.run`)

- **5 Presets Editoriales:** `editorial-explainer`, `kinetic-short`, `dev-screencast-pro`, `documentary-clean`, `product-showcase`.
- **9 Primitivas Remotion 4 (`studio/scripts/motionweb/src/components/`):** `CameraRig`, `WireframeApp`, `OdometerCounter`, `WaffleChart`, `BarChart`, `CalloutChip`, `StampBadge`, `ChapterCard`, `CutawayFrame` (con `at_sec`, `at_marker`, `srt_path`, Auto-Foley + BGM `-14 LUFS` y `preview: true` para `720p24` + contact sheet PNG).

---

## Instalación y Verificación

```powershell
# 1. Instalar dependencias Node.js del servidor MCP
npm install

# 2. Instalar dependencias de Remotion y asegurar Chromium headless local
Push-Location studio/scripts/motionweb
npm install
npx remotion browser ensure
npx tsc --noEmit
Pop-Location

# 3. Compilar el daemon nativo Pulse X (.NET 10)
dotnet publish services/pulse-x-service/ZalvryxPulseX.csproj -c Release -r win-x64 --self-contained true -o services/pulse-x-service/bin/publish

# 4. Verificar smoke check y suite de pruebas completa
npm run smoke
npm test
```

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
