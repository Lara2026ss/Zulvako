# Zalvryx Plus v6.0.0

Servidor MCP unificado (Node.js ESM + `.NET 10` Windows) que consolida **Zalvryx Host** y **Studio Suite** en **9 Mega-Dominios** ergonómicos, sin sobrecargar al agente de herramientas redundantes.

## Arquitectura General

```text
Zalvryx Plus/
├── server.mjs                          # Entrada MCP STDIO + --smoke-check + soporte _mcp_images
├── package.json                        # Dependencias (MCP SDK, Zod, @resvg/resvg-js, Office/PDF)
├── src/plus/
│   ├── plus-kernel.mjs                 # Kernel v6.0.0: router de los 9 Mega-Dominios + Guide + recetas
│   ├── simple-actions.mjs              # Acciones rápidas (Terminal, Workspace, Blender, Video, Web)
│   ├── code-mode.mjs                   # Cloudflare Code Mode (sandbox JS async con SDK zalvryx.* + desktop.*)
│   ├── pulse-x-engine.mjs              # Motor Pulse X (sesión persistente + SDK desktop/win)
│   ├── pulse-x-domain.mjs              # 4 acciones unificadas de escritorio (pulse_run, pulse_see, pulse_act, pulse_service)
│   ├── video-craft-engine.mjs          # Edición quirúrgica en tiempo real (edit_patch, j_l_cut, human_grade, human_audio_craft, video_project)
│   └── video-vector-engine.mjs         # Video Code Mode (video_run) + render SVG 2.0 en ~8ms (@resvg/resvg-js) + compose_scene
├── services/pulse-x-service/
│   ├── ZalvryxPulseX.csproj            # Servicio headless .NET 10 (WinExe)
│   └── Program.cs                      # Daemon HTTP 127.0.0.1:44766 (UIA COM filtrado <45ms, PrintWindow, PostMessage, Esc kill-switch)
├── host/                               # Dominios heredados de Zalvryx Host (Files, Documents, Orbit, LinkedIn, Shell, Dev, etc.)
├── studio/                             # Dominios heredados de Studio Suite (Blender, VideoEditor, VideoFX, RobloxStudio, etc.)
└── tests/plus.test.mjs                 # Suite unitaria (node --test)
```

## Los 9 Mega-Dominios

1. **`Workspace`** — Motor **Pulse X** (`pulse_run`, `pulse_see`, `pulse_act`, `pulse_service`: automatización 100 % en segundo plano sin mover el mouse físico ni robar foco, UIA COM filtrado `<45 ms`, árbol compacto `@N` + `diff`, `/launch`, `/close` y kill-switch en `Esc`), además de `Files`, `Documents`, `Orbit`, `LinkedIn`, `WindowControl` y `Shortcuts`.
2. **`Video`** — **Video Craft + Vector Motion Code Mode** (`video_run`, `render_vector`, `animate_overlay`, `compose_scene`, `edit_patch`, `j_l_cut`, `human_grade`, `human_audio_craft`, `video_project`, `quick_short`, `quick_edit`, `quick_inspect`) y subdominios avanzados.
3. **`Code`** — **Cloudflare Code Mode**: `execute` (JS async en sandbox `node:vm` con `zalvryx.<Dominio>.<accion>(args)`), `batch` y `search`.
4. **`Terminal`** — `run`, `run_bg`, `job_status`, `job_stop`, `run_pipeline`, `git_inspect`, `project_check`, `Shell`, `Dev`, `Workflows`.
5. **`Blender`** — `quick_scene`, `quick_model`, `quick_animate`, `quick_render` + 11 subdominios 3D.
6. **`RobloxStudio`** — 16 subdominios de control en vivo y pipeline `Blender ↔ Roblox Studio`.
7. **`System`** — Sistema Windows, portapapeles, seguridad y PSeInt.
8. **`Web`** — Red, DNS, `test_connection` y `Hosts`.
9. **`Guide`** — `overview`, `list_domains`, `list_actions`, `search`, `explain`, `recipes`, `doctor`.

## Compilación y Verificación

```powershell
# 1. Instalar dependencias Node.js
npm install

# 2. Compilar el daemon nativo Pulse X (.NET 10)
dotnet build services/pulse-x-service/ZalvryxPulseX.csproj -c Release -o services/pulse-x-service/bin/publish

# 3. Smoke check y pruebas unitarias
npm run smoke
npm test
```
