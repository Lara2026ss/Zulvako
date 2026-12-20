/**
 * ZALVRYX PLUS — READY-TO-USE WORKFLOW RECIPES
 * Extracted from plus-kernel.mjs (Modularization Block 1).
 */

export const RECIPES = {
  pulse_x_burst_skydive: {
    title: "Pulse X: Ráfaga determinista en 1 llamada (find, fill, click_text, wait_until, assert, read, live_summary)",
    notes:
      "Opera 100 % en segundo plano sin mover el cursor físico ni robar foco. Muestra Barra Dinámica top-center (WDA_EXCLUDEFROMCAPTURE), devuelve diff compacto + live_summary y captura automática si algún paso falla.",
    steps: [
      {
        tool: "Workspace",
        action: "pulse_run",
        args: {
          task_label: "Cálculo 7×6 en segundo plano",
          hud: true,
          screenshot_on_fail: true,
          steps: [
            { verb: "launch", app: "calc.exe", wait_title: "Calc", label: "Abrir Calculadora" },
            { verb: "find", query: "Siete", label: "Buscar botón 7" },
            { verb: "click", target: "Siete", label: "Pulsar 7" },
            { verb: "click", target: "Multiplicar", label: "Multiplicar" },
            { verb: "click", target: "Seis", label: "Pulsar 6" },
            { verb: "click", target: "Igual", label: "Calcular" },
            { verb: "wait_until", contains: "42", timeout_ms: 2500, label: "Esperar 42" },
            { verb: "assert", contains: "42", label: "Verificar 42" },
            { verb: "read", label: "Leer resultado" },
            { verb: "close", label: "Cerrar" },
          ],
        },
      },
    ],
    fill_example: {
      tool: "Workspace",
      action: "pulse_run",
      args: {
        task_label: "Escribir nota rápida",
        hud: true,
        screenshot_on_fail: true,
        steps: [
          { verb: "launch", app: "notepad.exe", wait_title: "Bloc", label: "Abrir Bloc de notas" },
          { verb: "fill", target: "Editor", text: "Resumen generado por Pulse X.", label: "Escribir texto" },
          { verb: "assert", contains: "Pulse X", label: "Validar contenido" },
          { verb: "read", label: "Leer texto" },
        ],
      },
    },
  },
  video_editorial_director: {
    title: "Video Multi-Estilo: editorial-explainer con CameraRig, at_marker, TTS word-sync, preview contact sheet y Auto-Foley",
    notes:
      "Paso 1: renderiza preview: true (720p24 + contact sheet PNG en _mcp_images) para validar visualmente. Paso 2: cambia preview: false para el master 1080p60 con BGM y ducking a -14 LUFS.",
    steps: [
      {
        tool: "Video",
        action: "direct_video",
        args: {
          title: "Explicador Editorial",
          style: "editorial-explainer",
          duration_sec: 6,
          preview: true,
          markers: { intro: 0.0, demo: 1.5, metric: 3.4, stamp: 4.8 },
          audio: { auto_foley: true, bgm_mood: "editorial_pulse", target_lufs: -14 },
          scenes: [
            {
              type: "chapter_card",
              at_marker: "intro",
              duration_sec: 1.5,
              chapter_number: "01",
              title: "Arquitectura en 1 Llamada",
              subtitle: "Motion graphics + Auto-Foley sincronizado",
              foley: "whoosh",
            },
            {
              type: "wireframe_app",
              at_marker: "demo",
              duration_sec: 2.0,
              app_kind: "terminal",
              title: "zalvryx-plus",
              lines: ["$ npm run smoke", "✔ cloudflare tools: 2 (-93.2%)", "✔ Pulse X .NET 10 ready"],
              camera_keyframes: [
                { at_sec: 0.0, scale: 1.0, x: 0, y: 0 },
                { at_sec: 0.8, scale: 1.65, x: -120, y: -40 },
                { at_sec: 1.7, scale: 1.0, x: 0, y: 0 },
              ],
              foley: "click",
            },
            {
              type: "odometer_counter",
              at_marker: "metric",
              duration_sec: 1.5,
              label: "Reducción de tokens",
              from: 0,
              to: 93,
              suffix: "%",
              foley: "pop",
            },
            {
              type: "stamp_badge",
              at_marker: "stamp",
              duration_sec: 1.2,
              text: "LISTO EN 60 FPS",
              impact_shake: true,
              foley: "thud",
            },
          ],
        },
      },
    ],
  },
  code_mode_progressive_v7: {
    title: "Cloudflare Code Mode: search → describe (.d.ts) → execute (state/browser/jobs/sh/pulse) → snippet",
    notes:
      "En modo cloudflare (por defecto), los 9 dominios + plugins de usuario son 100 % operables desde execute con descubrimiento progresivo en TypeScript (.d.ts).",
    steps: [
      { tool: "Code", action: "search", args: { query: "git" } },
      { tool: "Code", action: "describe", args: { targets: ["Terminal.git_inspect", "Workspace.pulse_run", "Video.direct_video"] } },
      {
        tool: "Code",
        action: "execute",
        args: {
          code: "const git = await zalvryx.Terminal.git_inspect({ repo_path: '.' }); const doc = await zalvryx.Guide.doctor({}); return { branch: git?.data?.branch, remotion: doc?.data?.tools?.remotion };",
        },
      },
    ],
  },
  video_surgical_patch: {
    title: "Edición quirúrgica de un segmento exacto sin re-renderizar todo",
    steps: [
      { tool: "Video", action: "edit_patch", args: { video_path: "video.mp4", patch_type: "preview_range", start_sec: 12.0, end_sec: 15.0 } },
      { tool: "Video", action: "edit_patch", args: { video_path: "video.mp4", patch_type: "micro_zoom", start_sec: 12.5, end_sec: 14.5, zoom: 1.08 } },
    ],
  },
  blender_hd_5_stage: {
    title: "Blender HD de 5 etapas (Plan -> Blockout -> Refine -> Lookdev PBR -> Quality Gate)",
    notes: "Sigue skills/blender-hd-mastery/SKILL.md: prohíbe cubos crudos y materiales planos; exige score >= 80 en blender.auditQuality().",
    steps: [
      {
        tool: "Code",
        action: "execute",
        args: {
          code: "const res = await blender.hdBuild('modern desk lamp', { export_format: 'glb', preview: true }); return { quality: res.quality, export: res.export, blend: res.blend_path };",
        },
      },
    ],
  },
  blender_product_render: {
    title: "Crear y renderizar un modelo 3D comercial en Blender",
    steps: [
      {
        tool: "Code",
        action: "execute",
        args: {
          code: "await zalvryx.Blender.quick_scene({ clear_scene: true, mood: 'tech', backdrop: true }); await zalvryx.Blender.quick_model({ preset: 'phone', material: { base_color: [0.1, 0.12, 0.16, 1], metallic: 0.9, roughness: 0.2 } }); return await zalvryx.Blender.quick_render({ mode: 'preview' });",
        },
      },
    ],
  },
  terminal_project_check: {
    title: "Inspeccionar Git y correr pruebas/linter de un proyecto",
    steps: [
      {
        tool: "Code",
        action: "execute",
        args: {
          code: "const git = await zalvryx.Terminal.git_inspect({ repo_path: '.' }); const chk = await zalvryx.Terminal.project_check({ project_path: '.' }); return { git: git?.data, check: chk?.data };",
        },
      },
    ],
  },
  user_plugins_workflow: {
    title: "Plugins ESM de Usuario: scaffold → reload en caliente → list → ejecutar vía plugins.*",
    notes:
      "Los plugins viven en ZALVRYX_PLUGINS_DIR o ~/.zalvryx/plugins/*.mjs, pasan siempre por _runWithSecurity + redactData + deliverInVm y no pueden sobrescribir dominios core.",
    steps: [
      {
        tool: "Guide",
        action: "plugins",
        args: { op: "scaffold", name: "MyCustomPlugin" },
      },
      {
        tool: "Guide",
        action: "plugins",
        args: { op: "reload" },
      },
      {
        tool: "Guide",
        action: "plugins",
        args: { op: "list" },
      },
      {
        tool: "Code",
        action: "execute",
        args: {
          code: "return await plugins.MyCustomPlugin.hello({ name: 'Zalvryx' });",
        },
      },
    ],
  },
  pulse_record_to_snippet: {
    title: "Grabar acciones reales con Pulse X (IsPassword redactado) → compilar a macro en snippets",
    notes:
      "Usa desktop.record({ op: 'start' }) mientras el usuario realiza clics/teclas (Esc detiene al instante), luego op: 'stop' devuelve steps[] y code_snippet listo para guardar con snippets.save().",
    steps: [
      {
        tool: "Code",
        action: "execute",
        args: { code: "return await desktop.record({ op: 'start', redact_passwords: true });" },
      },
      {
        tool: "Code",
        action: "execute",
        args: {
          code: "const rec = await desktop.record({ op: 'stop' }); if (rec.data?.code_snippet) { await snippets.save('mi_macro_grabada', rec.data.code_snippet, 'Macro grabada con Pulse X'); } return rec;",
        },
      },
    ],
  },
};
