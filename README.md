# Zalvryx Plus v7.0.0

Servidor MCP unificado (**Node.js ESM + `.NET 10` Windows + Remotion 4 + FFmpeg**) que consolida **Zalvryx Host** y **Studio Suite** sobre 3 pilares diseñados para agentes rápidos, deterministas y de mínimo consumo de tokens:

1. **Cloudflare Code Mode v7 (`compact` por defecto):** Expone solo **4 herramientas** (`Code`, `Workspace`, `Video`, `Guide`) reduciendo el tamaño de `tools/list` en **86.4 %**, mientras permite operar los **9 Mega-Dominios** completos desde `Code.execute` con descubrimiento progresivo en TypeScript (`.d.ts`), macros reutilizables (`Code.snippet`) y barrera real de *realm* en `node:vm`.
2. **Pulse X v7 (`.NET 10` nativo Windows):** Automatización de escritorio 100 % en segundo plano sin mover el cursor físico ni robar foco, ráfagas deterministas (`steps`) en 1 sola llamada, Barra Dinámica *top-center* Win32 pura (`WS_EX_NOACTIVATE` + `WDA_EXCLUDEFROMCAPTURE`), soporte nativo para **Antigravity Live** (`live_summary` + `notifications/progress`), hardening HTTP local (`X-Pulse-Token` 256-bit + validación `Host`/`Origin`) y watchdog `--parent-pid`.
3. **Motor de Video Multi-Estilo Editorial (`Video Director`):** Compilador `TimelineProjectV7` → Remotion 4 (`motionweb`) + SVG 2.0 (`@resvg/resvg-js`) + Auto-Foley SFX + BGM (`musicstudio`) + FFmpeg con sidechain ducking y normalización `-14 LUFS`, 5 estilos editoriales y modo `preview: true` (`720p24` + contact sheet PNG).

---

## Arquitectura General (v7.0.0)

```text
zalvryx-plus/
├── server.mjs                              # Entrada MCP STDIO (compact default / full opt-in) + --smoke-check + notifications/progress
├── package.json                            # v7.0.0 (MCP SDK, Zod, @resvg/resvg-js, Office/PDF)
├── src/plus/
│   ├── plus-kernel.mjs                     # Kernel v7.0.0: router de 9 Mega-Dominios, modo compact/full, _runWithSecurity, Guide + recetas
│   ├── code-mode.mjs                       # Sandbox node:vm con barrera de realm (deliverInVm), watchdog async, max_calls y redacción
│   ├── dts-generator.mjs                   # Generador de declaraciones TypeScript (.d.ts) para Code.search y Code.describe
│   ├── snippet-store.mjs                   # Almacén de macros JS reutilizables (Code.snippet)
│   ├── simple-actions.mjs                  # Acciones rápidas (Terminal, Workspace, Blender, Video, Web)
│   ├── pulse-x-engine.mjs                  # Cliente Pulse X + lifecycle --parent-pid + SDK desktop/win
│   ├── pulse-x-domain.mjs                  # 4 acciones unificadas (pulse_run, pulse_see, pulse_act, pulse_service)
│   ├── video-director.mjs                  # Compilador TimelineProjectV7 + staging seguro + Auto-Foley + BGM + contact sheet
│   ├── video-styles.mjs                    # 5 presets editoriales (editorial-explainer, kinetic-short, dev-screencast-pro, documentary-clean, product-showcase)
│   ├── video-craft-engine.mjs              # Edición quirúrgica en tiempo real (direct_video, edit_patch, j_l_cut, human_grade, human_audio_craft, video_project)
│   └── video-vector-engine.mjs             # Video Code Mode (video_run) + render SVG 2.0 ~3 ms + compose_scene + video.direct
├── services/pulse-x-service/               # Daemon headless .NET 10 (Win32 P/Invoke puro, sin WPF)
│   ├── ZalvryxPulseX.csproj
│   ├── Program.cs
│   ├── Http/LocalAuthServer.cs             # 127.0.0.1:44766 + X-Pulse-Token 256-bit + bloqueo Host/Origin
│   ├── Uia/UiaIndexerCache.cs              # Caché UIA acotado por HWND (TTL corto + watchdog + búsqueda difusa)
│   ├── Capture/ScreenCaptureEngine.cs      # PrintWindow + detección de frame negro + fallback de región
│   ├── Input/BackgroundDispatcher.cs       # Ráfagas steps, delegación UWP/Store (calc.exe), UIPI_ELEVATED, live_summary
│   ├── Overlay/SkydiveHudWindow.cs         # Barra Dinámica top-center (WS_EX_NOACTIVATE + WDA_EXCLUDEFROMCAPTURE)
│   ├── Safety/EscKillSwitch.cs             # Kill-switch Esc + watchdog --parent-pid
│   └── Native/Win32.cs                     # P/Invoke Win32 (UIA, LayeredWindow, DisplayAffinity, tokens)
├── studio/scripts/motionweb/               # Proyecto Remotion 4 (EditorialExplainer + 9 primitivas en src/components/)
├── host/                                   # Seguridad (guards, human-gate, redactor, audit) y dominios de Zalvryx Host
├── studio/                                 # Subdominios Blender, VideoEditor, MusicStudio, ScreenSim y RobloxStudio
└── tests/plus.test.mjs                     # Suite automatizada (node --test)
```

---

## Modos de Herramientas (`compact` vs `full`)

| Modo | Variable de entorno | Herramientas expuestas en `tools/list` | Uso recomendado |
|---|---|---|---|
| **`compact` (por defecto)** | `ZALVRYX_TOOL_MODE=compact` | **4 herramientas:** `Code`, `Workspace`, `Video`, `Guide` (`-86.4 %` caracteres en `tools/list`) | Ideal para la mayoría de agentes y **Antigravity Live**. Los 9 dominios (`Terminal`, `Blender`, `RobloxStudio`, `System`, `Web`, etc.) se operan vía `Code.execute` (`zalvryx.<Dominio>.<accion>`). |
| **`full` (opt-in)** | `ZALVRYX_TOOL_MODE=full` | **9 Mega-Dominios:** `Workspace`, `Terminal`, `System`, `Web`, `Code`, `Blender`, `Video`, `RobloxStudio`, `Guide` | Para clientes MCP que prefieren invocar cada dominio como herramienta directa. |

### Descubrimiento Progresivo en Code Mode (`Code`)
1. `Code(action="search", query="...")` → busca acciones en los 9 dominios y devuelve firmas `.d.ts` compactas.
2. `Code(action="describe", targets=["Workspace.pulse_run", "Video.direct_video"])` → devuelve contratos TypeScript exactos y acotados (`max_chars`).
3. `Code(action="execute", code="...")` → ejecuta JS async en sandbox `node:vm` aislado con `zalvryx.*` y `desktop.*`.
4. `Code(action="snippet", op="save"|"list"|"get"|"run"|"delete", ...)` → guarda y reutiliza flujos validados.

---

## Motor Pulse X v7 (`Workspace`)

- **Ráfagas en 1 llamada (`pulse_run`):** Soporta `steps[]` con `attach`, `launch` (incluyendo apps UWP/Store como `calc.exe`), `find` (top-3 candidatos `@N` + bbox), `click`, `double_click`, `right_click`, `fill` (foco + limpiar + escribir atómico), `type`, `hotkey`, `scroll`, `wait_until`, `assert`, `read`, `close`.
- **Short-circuit + Evidencia:** Detiene la ráfaga al primer fallo, devuelve `snapshot_diff` compacto, métricas `latencies_ms`, `live_summary` y captura automática (`_mcp_images`) si `screenshot_on_fail: true`.
- **Barra Dinámica Top-Center:** Activada por defecto (`ZALVRYX_PULSE_HUD=auto`, configurable `on|off` o `hud: false` por llamada). No roba foco (`WS_EX_NOACTIVATE`), no aparece en Alt+Tab (`WS_EX_TOOLWINDOW`) y es invisible para capturas de pantalla (`WDA_EXCLUDEFROMCAPTURE`).
- **Seguridad local:** Token efímero de 256 bits por puerto con ACL de usuario en Windows, comparación en tiempo constante, rechazo `403` ante `Host`/`Origin` no locales, detección `UIPI_ELEVATED`, cierre automático al morir el proceso padre (`--parent-pid`) y aborto instantáneo con `Esc`.

---

## Motor de Video Multi-Estilo v7 (`Video`)

`Video(action="direct_video")` y `video.direct(timeline)` dentro de `Video(action="video_run")` compilan un `TimelineProjectV7` declarativo hacia **Remotion 4 + Auto-Foley + MusicStudio + FFmpeg**:

### 5 Presets Editoriales
1. **`editorial-explainer`** — Navy profundo `#0B132B`, tarjetas nítidas `#F8FAFC` / dark-card, acento `#FACC15`, física `spring`, J/L-cuts y `-14 LUFS`.
2. **`kinetic-short`** — Vertical `1080×1920@60`, cortes rápidos, tipografía cinética e `impact_shake`.
3. **`dev-screencast-pro`** — Enfoque en capturas/terminal con `CameraRig` (pan/zoom `spring`) y foley de teclado.
4. **`documentary-clean`** — Estética papel crema `#FAF7F2` / tinta `#18181B`, ritmo pausado y grano sutil.
5. **`product-showcase`** — Alto contraste + placas glass e integración directa con renders 3D (`OffthreadVideo`).

### Primitivas Remotion (`studio/scripts/motionweb/src/components/`)
`CameraRig`, `WireframeApp`, `OdometerCounter`, `WaffleChart`, `BarChart`, `CalloutChip`, `StampBadge`, `ChapterCard` y `CutawayFrame` (con soporte `at_sec`, `at_marker`, `srt_path` y `preview: true` para proxy `720p24` + contact sheet PNG).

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
dotnet build services/pulse-x-service/ZalvryxPulseX.csproj -c Release -o services/pulse-x-service/bin/publish

# 4. Verificar diagnóstico, smoke check y pruebas unitarias
npm run smoke
npm test
```

---

## Uso con Antigravity Live (manos libres)

Para operar Windows por voz en tiempo real con **Antigravity Live** sin saturar la ventana de contexto ni interferir con la pantalla compartida:

1. Usa `ZALVRYX_TOOL_MODE=compact` (solo 4 herramientas en `tools/list`).
2. Deja `ZALVRYX_PULSE_HUD=auto` para ver la Barra Dinámica *top-center* mientras el agente trabaja (invisible en las capturas gracias a `WDA_EXCLUDEFROMCAPTURE`).
3. `pulse_run` devuelve `live_summary` (una frase natural corta para narración por voz) y emite `notifications/progress` por paso cuando el cliente envía `_meta.progressToken`.

Snippet recomendado para `mcp_config.json` (reemplaza `<RUTA_AL_REPO>` por la carpeta local donde clonaste el repositorio):

```json
{
  "mcpServers": {
    "Zalvryx_Plus": {
      "command": "node",
      "args": ["<RUTA_AL_REPO>/server.mjs"],
      "env": {
        "ZALVRYX_TOOL_MODE": "compact",
        "ZALVRYX_PULSE_HUD": "auto"
      }
    }
  }
}
```
