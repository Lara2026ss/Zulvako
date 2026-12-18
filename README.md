# Zalvryx Plus v8.0.0

Servidor MCP unificado y modular (**Node.js ESM + `.NET 10` Windows + Remotion 4 + FFmpeg**) que consolida **Zalvryx Host**, **Studio Suite** y **Plugins ESM de Usuario** sobre 4 pilares diseñados para agentes rápidos, deterministas y de mínimo consumo de tokens:

1. **Cloudflare Code Mode Puro (`cloudflare` por defecto — 2 herramientas):** Expone solo **`search`** y **`execute`** en `tools/list` (**~209 tokens**, **92.7 % de ahorro** frente al modo `full`), con búsqueda tokenizada ES/EN + firmas TypeScript (`.d.ts`), pre-validación ligera de argumentos, sesiones efímeras en RAM (`state.*`), conector Chrome/Edge CDP nativo (`browser.*`), cancelación real vía `notifications/cancelled` (`AbortSignal`), `JobManager` asíncrono (`jobs.*`), MCP Resources/Templates/Prompts/Logging y runtime `node:vm` blindado (`deliverInVm`) con helpers (`sh`, `pulse`, `desktop.*`, `browser.*`, `state.*`, `video.*`, `files.*`, `jobs.*`, `plugins.*`, `help`, `snippets.*`, `zalvryx.*`).
2. **Política Personal de Terminal (`personal` por defecto) + Hardening v8.0:** Cero fricción en comandos cotidianos/dev, reservando el desafío humano de 6 caracteres (`CRITICAL_RISK`) para operaciones destructivas con evaluación por segmento compuesto (`;`, `&&`, `||`, `|`, `$(...)`), decodificación `-EncodedCommand`, cobertura de aliases (`ri`, `erase`, `RunAs`) y `isTempPathOnly()` estricto.
3. **Pulse X (`.NET 10` + OCR Nativo + HUD STA/DPI v2):** Automatización de escritorio en 2º plano sin robar foco ni mover el cursor, Barra Dinámica *top-center* con marshaling STA real y `PerMonitorV2` DPI (`WS_EX_NOACTIVATE` + `WDA_EXCLUDEFROMCAPTURE`), fallback automático **OCR nativo `Windows.Media.Ocr`** + verbo `click_text`, y `screenshot_on_fail` en `_mcp_images` incluso en fallos.
4. **Motor de Video Estudio (`Video Director`) + Suite 3D/Roblox Modular:** Compilador `TimelineProjectV7` → Remotion 4 (11 primitivas editoriales) + TTS word-sync (`sapi`/`edge-tts`) + caché SHA-256 + `pulse_to_camera` + Auto-Foley + BGM `-14 LUFS`, y dominios Blender/Roblox Studio modulares con auto-detección de Blender (estándar, PATH y Microsoft Store).

---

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

## Arquitectura General (v8.0.0)

```text
zalvryx-plus/
├── server.mjs                              # Entrada MCP STDIO (cloudflare 2-tool / compact / full) + Resources/Templates/Prompts/Logging + --smoke-check
├── package.json                            # v8.0.0 (MCP SDK, Zod, @resvg/resvg-js, Office/PDF, audit:all)
├── src/plus/
│   ├── plus-kernel.mjs                     # Kernel v8.0.0: 9 Mega-Dominios + Plugins ESM, _runWithSecurity, JobManager, SessionStore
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

## Instalación y Verificación Integral (`npm run audit:all`)

```powershell
# 1. Instalar dependencias Node.js del servidor MCP
npm install

# 2. Instalar dependencias de Remotion y asegurar Chromium headless local
Push-Location studio/scripts/motionweb
npm install
npx remotion browser ensure
Pop-Location

# 3. Ejecutar auditoría completa (check-syntax + .NET 10 publish + tsc + smoke + 8 suites de tests)
npm run audit:all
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
