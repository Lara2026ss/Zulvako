/**
 * ZALVRYX PLUS — UNIFIED GUIDE & DOCTOR HANDLER
 * Replaces legacy host/src/domains/guide.mjs and studio/src/domains/guide-domain.mjs.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getSecurityProfile, validateSafePath } from "../../host/src/security/index.mjs";
import { zodSchemaToSimpleJson } from "../../host/src/engine.mjs";
import { SIMPLE_ACTIONS } from "./simple-actions.mjs";
import { PULSE_X_ACTIONS, PULSE_X_LEGACY_ALIASES } from "./pulse-x-domain.mjs";
import { getSnippetsDir } from "./snippet-store.mjs";
import { cleanStaleTempArtifacts } from "./temp-gc.mjs";
import { CLOUDFLARE_TOOL_NAMES, COMPACT_TOOL_NAMES } from "./domain-specs.mjs";
import { RECIPES } from "./recipes.mjs";
import { detectPwsh } from "../../host/src/domains/shell-session.mjs";
import { getDiagnostics, getTraceById } from "./diagnostics.mjs";

const execFileAsync = promisify(execFile);

const V7_TOPICS = {
  execute: { domain: "Code", action: "execute", description: "Ejecuta JS async en sandbox node:vm con barrera real de realm, compilación VM cacheada, parallel/mapLimit/batch/sleep y fachadas para los 9 Mega-Dominios: desktop.*, pulse(), sh(), files.*, docs.*, browser.*, web.*, blender.*, video.*, audio.*, roblox.*, sys.*, debug.*, state.*, jobs.*, snippets.* y zalvryx.<Dominio>.<accion>()." },
  search: { domain: "Code", action: "search", description: "Índice invertido ultrarrápido (palabras clave + sinónimos ES/EN) sobre las 614+ acciones y helpers, devolviendo firmas TypeScript (.d.ts) y ejemplos ejecutables." },
  describe: { domain: "Code", action: "describe", description: "Devuelve firmas TypeScript (.d.ts) granulares para un target ('Dominio', 'Dominio.accion') o lista targets[] con límite max_chars." },
  snippet: { domain: "Code", action: "snippet", description: "Administra macros JS reutilizables (op: 'save' | 'list' | 'get' | 'run' | 'delete')." },
  batch: { domain: "Code", action: "batch", description: "Ejecuta un arreglo de llamadas { domain, action, args } secuencialmente o en paralelo (también disponible como await batch(calls) dentro de execute)." },
  pulse_x: { domain: "Workspace", action: "pulse_run", description: "Motor nativo Windows .NET 10 con percepción semántica desktop.understand() (UIA + OCR fusionados), HUD 3D Gemini Agent animado con toggle libre de 5 vías y kill-switch Esc." },
  understand: { domain: "Workspace", action: "pulse_see", description: "Comprensión semántica total de Windows sin píxeles (await desktop.understand()): fusiona árbol UIA + Windows OCR + jerarquía espacial + estado de controles + readable_outline." },
  pulse_toggle: { domain: "Workspace", action: "pulse_service", description: "Control libre de Pulse X y su HUD 3D en 5 vías: CLI (pulse on|off|toggle, pulse hud on|off|toggle, pulse sound on|off), System Tray, Dashboard /ui, Hotkey Ctrl+Alt+Shift+P y MCP desktop.hud()." },
  blender_hd: { domain: "Blender", action: "BlenderHD.hd_build", description: "Pipeline Blender 5.x HD de 5 etapas con auto-refinamiento (plan -> blockout -> refine -> lookdev PBR -> auditQuality >= 85), hard-surface/orgánico avanzado e imagen a 3D." },
  warm_shell: { domain: "Terminal", action: "run", description: "Sesión PowerShell persistente pre-calentada por defecto (default_session ~25-80ms, aislamiento de cwd, UTF-8 garantizado y escape shell:'cold')." },
  video_director: { domain: "Video", action: "direct_video", description: "Compilador TimelineProject -> Remotion 4 + TTS word-sync + caché SHA-256 + Auto-Foley + BGM -14 LUFS + yt-dlp." },
  code_mode: { domain: "Code", action: "execute", description: "Cloudflare Code Mode puro (2 tools: search + execute, >90% ahorro en tools/list) con acceso completo a los 9 Mega-Dominios." },
  security_profile: { domain: "System", action: "get_environment_info", description: "Política Personal sin fricción por defecto (permite shutdown programado, ajustes de usuario y paquetes; bloquea solo riesgo catastrófico irreversible con código humano de 6 caracteres)." },
  plugins: { domain: "Guide", action: "doctor", description: "Sistema de plugins ESM de usuario en ZALVRYX_PLUGINS_DIR o ~/.zalvryx/plugins, integrados con _runWithSecurity y .d.ts." },
};

export async function executeGuide(plusKernel, action, params = {}, meta = {}) {
  const act = action || "overview";
  const allSpecs = [...plusKernel.domains.values()];

  if (act === "overview" || act === "list_domains") {
    const domains = allSpecs.map((s) => ({
      name: s.name,
      description: s.description,
      is_plugin: Boolean(s.isPlugin),
      total_actions: plusKernel._collectActionsForSpec(s).length,
      star_capabilities: s.starCapabilities || [],
      execute_one_liner: s.executeOneLiner || `await zalvryx.${s.name}.${(s.simpleActions || [])[0] || "status"}()`,
      simple_actions: s.simpleActions || [],
      subdomains: [...(s.hostDomains || []), ...(s.studioSubdomains || [])],
    }));
    return {
      ok: true,
      success: true,
      domain: "Guide",
      action: act,
      data: {
        product: meta.productName,
        version: meta.version,
        tool_mode_default: "cloudflare",
        cloudflare_tools: [...CLOUDFLARE_TOOL_NAMES],
        compact_tools: [...COMPACT_TOOL_NAMES],
        tool_modes: ["cloudflare", "compact", "full"],
        security_profile: getSecurityProfile(),
        full_mode_env: "ZALVRYX_TOOL_MODE=full",
        code_mode_facades: [
          "desktop (understand, see, ocr, captureScreen, hud, pastePrompt, mouse, keys, game, window)",
          "pulse (burst UI steps)",
          "sh (pre-warmed PowerShell, sh.exec, sh.git, sh.bg, sh.pipeline)",
          "files (readLines, patch, multiPatch, outline, grep, tree, applyAndCheck)",
          "docs (wordRead, wordCreate, pdfRead, pdfCreate, excelRead, excelWrite, csv)",
          "blender (hdBuild, plan, blockout, refine, lookdev, auditQuality, fromImage, preview, export)",
          "video (direct, run, voice, info, subtitles, download, inspect) & audio (sfx, bgm, mix)",
          "browser (CDP launch, open, dom, click, fill, eval, screenshot) & web (fetch, dnsResolve)",
          "roblox (status, execute, listInstances, getScript, setScript, playtest)",
          "sys (telemetry, processes, services, clipboard, env, lastErrors) & debug (diagnostics, trace)",
          "parallel, mapLimit, batch, retry, sleep, state, jobs, snippets",
        ],
        plugins_loaded: plusKernel.pluginReport?.loaded?.length || 0,
        domains,
      },
      error: null,
    };
  }

  if (act === "list_actions") {
    const target = params.domain || params.target;
    if (target && plusKernel.domains.has(target)) {
      const spec = plusKernel.domains.get(target);
      return {
        ok: true,
        success: true,
        domain: "Guide",
        action: act,
        data: { domain: target, simple_actions: spec.simpleActions || [], all_actions: plusKernel._collectActionsForSpec(spec) },
        error: null,
      };
    }
    const all = {};
    for (const s of allSpecs) all[s.name] = plusKernel._collectActionsForSpec(s);
    return { ok: true, success: true, domain: "Guide", action: act, data: { actions_by_domain: all }, error: null };
  }

  if (act === "search") {
    const q = String(params.query || params.q || "").toLowerCase();
    const matches = [];
    for (const s of allSpecs) {
      for (const a of plusKernel._collectActionsForSpec(s)) {
        if (!q || a.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)) {
          matches.push({ domain: s.name, action: a });
        }
      }
    }
    return { ok: true, success: true, domain: "Guide", action: act, data: { query: q, count: matches.length, matches: matches.slice(0, 60) }, error: null };
  }

  if (act === "recipes") {
    return { ok: true, success: true, domain: "Guide", action: act, data: { recipes: RECIPES }, error: null };
  }

  if (act === "diagnostics" || act === "last_errors") {
    if (params.trace_id || params.id) {
      const tr = getTraceById(params.trace_id || params.id);
      if (!tr.ok) return { ok: false, success: false, domain: "Guide", action: act, error: tr.error };
      return { ok: true, success: true, domain: "Guide", action: act, data: tr, error: null };
    }
    return {
      ok: true,
      success: true,
      domain: "Guide",
      action: act,
      data: getDiagnostics({
        limit: params.limit,
        only_errors: act === "last_errors" ? true : Boolean(params.only_errors),
        min_duration_ms: params.min_duration_ms,
      }),
      error: null,
    };
  }

  if (act === "plugins") {
    const op = String(params.op || "list").toLowerCase();
    if (op === "list") {
      const detailed = [...plusKernel.plugins.values()].map((p) => ({
        name: p.name,
        version: p.version,
        description: p.description,
        actions_count: p.actionNames.length,
        actions: p.actionNames.map((a) => ({
          name: a,
          risk: p.actions[a].rawRisk || "low",
          description: p.actions[a].description,
          params: p.actions[a].params,
        })),
      }));
      return {
        ok: true,
        success: true,
        domain: "Guide",
        action: act,
        data: {
          op: "list",
          plugins_dir: plusKernel.pluginReport?.plugins_dir,
          loaded_count: detailed.length,
          failed_count: plusKernel.pluginReport?.failed?.length || 0,
          loaded: detailed,
          failed: plusKernel.pluginReport?.failed || [],
        },
        error: null,
      };
    }

    if (op === "reload") {
      const report = await plusKernel.reloadPlugins(params.target_dir || undefined);
      return {
        ok: true,
        success: true,
        domain: "Guide",
        action: act,
        data: {
          op: "reload",
          reindexed: true,
          plugins_dir: report.plugins_dir,
          loaded_count: report.loaded.length,
          failed_count: report.failed.length,
          loaded: report.loaded,
          failed: report.failed,
        },
        error: null,
      };
    }

    if (op === "scaffold") {
      const rawName = String(params.name || "MyCustomPlugin").replace(/[^A-Za-z0-9_-]/g, "") || "MyCustomPlugin";
      const safeName = /^[A-Za-z]/.test(rawName) ? rawName : `Plugin${rawName}`;
      const slug = safeName.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
      const template = `/**
 * Zalvryx Plus User Plugin — ${safeName}
 * Drop this .mjs file into ZALVRYX_PLUGINS_DIR or ~/.zalvryx/plugins and run Guide.plugins({ op: "reload" }).
 */
export default {
  name: "${safeName}",
  version: "1.0.0",
  description: "Plugin personalizado ${safeName} para Zalvryx Plus.",
  actions: {
    hello: {
      description: "Acción de ejemplo con validación de parámetros.",
      risk: "low", // "low" | "write" | "sensitive" | "critical"
      params: {
        name: { type: "string", required: true },
      },
      async handler(args, ctx) {
        return {
          greeting: \`Hola \${args.name} desde \${ctx.plugin.name} v\${ctx.plugin.version}\`,
        };
      },
    },
  },
};
`;
      let filePath = null;
      let written = false;
      if (params.target_dir) {
        const safeDir = validateSafePath(String(params.target_dir));
        fs.mkdirSync(safeDir, { recursive: true });
        filePath = path.join(safeDir, `${slug}.mjs`);
        if (fs.existsSync(filePath) && !params.overwrite) {
          return {
            ok: false,
            success: false,
            domain: "Guide",
            action: act,
            error: { code: "ALREADY_EXISTS", message: `Ya existe '${filePath}'. Usa overwrite: true para reemplazar.` },
          };
        }
        fs.writeFileSync(filePath, template, "utf8");
        written = true;
      }
      return {
        ok: true,
        success: true,
        domain: "Guide",
        action: act,
        data: { op: "scaffold", name: safeName, file_path: filePath, written, template },
        error: null,
      };
    }

    return {
      ok: false,
      success: false,
      domain: "Guide",
      action: act,
      error: { code: "INVALID_ARGUMENT", message: `op '${op}' no soportado en Guide.plugins. Usa: list, reload, scaffold.` },
    };
  }

  if (act === "doctor") {
    const checkBin = async (cmd, args = ["--version"]) => {
      try {
        const { stdout } = await execFileAsync(cmd, args, { timeout: 3000, windowsHide: true });
        return { available: true, version: String(stdout || "").trim().split(/\r?\n/)[0] };
      } catch (err) {
        return { available: false, error: err.code || err.message };
      }
    };
    const [python, ffmpeg, git, ytdlpRaw, dotnetRaw] = await Promise.all([
      checkBin("python", ["--version"]),
      checkBin("ffmpeg", ["-version"]),
      checkBin("git", ["--version"]),
      checkBin("yt-dlp", ["--version"]),
      checkBin("dotnet", ["--version"]),
    ]);
    let ytDlp = ytdlpRaw;
    if (!ytDlp.available && python.available) {
      const pyYt = await checkBin("python", ["-m", "yt_dlp", "--version"]);
      if (pyYt.available) ytDlp = { ...pyYt, via: "python -m yt_dlp" };
    }
    let dotnetInfo = dotnetRaw;
    if (!dotnetInfo.available) {
      const localAppDotnet = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
      const fallbackDotnet = path.join(localAppDotnet, "Microsoft", "dotnet", "dotnet.exe");
      if (fs.existsSync(fallbackDotnet)) {
        const fb = await checkBin(fallbackDotnet, ["--version"]);
        if (fb.available) dotnetInfo = { ...fb, path: fallbackDotnet, source: "localappdata" };
      }
    }
    const pwsh = detectPwsh();
    let blenderInfo = await checkBin("blender", ["--version"]);
    if ((!blenderInfo.available || !blenderInfo.version) && typeof plusKernel.studioKernel.blender?.findExecutable === "function") {
      const foundObj = plusKernel.studioKernel.blender.findExecutable();
      if (foundObj?.path) {
        const ver = typeof plusKernel.studioKernel.blender.getVersion === "function"
          ? plusKernel.studioKernel.blender.getVersion(foundObj)
          : null;
        blenderInfo = ver
          ? { available: true, version: ver, source: foundObj.source }
          : await checkBin(foundObj.path, ["--version"]);
      }
    }
    const motionwebDir = path.join(plusKernel.rootDir, "studio", "scripts", "motionweb");
    const remotionInstalled = fs.existsSync(path.join(motionwebDir, "node_modules", "remotion"));
    const remotionBrowserDir = path.join(motionwebDir, "node_modules", ".remotion", "chrome-headless-shell");
    const chromiumReady = fs.existsSync(remotionBrowserDir) && fs.readdirSync(remotionBrowserDir).length > 0;
    const cuStatus = await PULSE_X_ACTIONS.pulse_service.handler({ mode: "status", auto_start: false });
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const robloxPluginsDir = path.join(localApp, "Roblox", "Plugins");
    const robloxPluginInstalled =
      fs.existsSync(path.join(robloxPluginsDir, "ZalvryxStudioBridge.lua")) ||
      fs.existsSync(path.join(robloxPluginsDir, "ZalvryxStudioBridge.rbxmx")) ||
      (fs.existsSync(robloxPluginsDir) &&
        fs.readdirSync(robloxPluginsDir).some((f) => /zalvryx/i.test(f)));

    const actionsTaken = [];
    const repairCommands = [];
    if (!remotionInstalled) repairCommands.push("npm --prefix studio/scripts/motionweb install");
    if (!chromiumReady) repairCommands.push("npx --prefix studio/scripts/motionweb remotion browser ensure");
    if (!cuStatus.data?.service_exe_exists) {
      repairCommands.push("dotnet publish services/pulse-x-service -c Release -r win-x64 --self-contained true -o services/pulse-x-service/bin/publish");
    }

    if (params.fix === true) {
      const gc = cleanStaleTempArtifacts({ maxAgeHours: params.max_age_hours ?? 6, rootDir: plusKernel.rootDir });
      actionsTaken.push({
        action: "clean_stale_temp_artifacts",
        removed_stage_count: gc.removed_stage_count,
        removed_tmp_count: gc.removed_tmp_count,
      });
      const snippetsDir = getSnippetsDir();
      if (!fs.existsSync(snippetsDir)) {
        fs.mkdirSync(snippetsDir, { recursive: true });
        actionsTaken.push({ action: "create_snippets_dir", path: snippetsDir });
      }
      const auditDir = path.dirname(plusKernel.hostEngine.audit.logPath);
      if (!fs.existsSync(auditDir)) {
        fs.mkdirSync(auditDir, { recursive: true });
        actionsTaken.push({ action: "create_audit_dir", path: auditDir });
      }
    }

    return {
      ok: true,
      success: true,
      domain: "Guide",
      action: act,
      data: {
        product: meta.productName,
        version: meta.version,
        node: process.version,
        security_profile: getSecurityProfile(),
        tool_mode_default: process.env.ZALVRYX_TOOL_MODE || "cloudflare",
        host_domains: plusKernel.hostEngine.domains.size,
        studio_subdomains: plusKernel.studioKernel.subdomains.size,
        compressed_domains: plusKernel.domains.size,
        plugins: plusKernel.getPluginsMetadata(),
        tools: {
          python,
          ffmpeg,
          git,
          yt_dlp: ytDlp,
          dotnet: dotnetInfo,
          pwsh: pwsh.available
            ? { available: true, version: pwsh.version, path: pwsh.path }
            : { available: false, fallback: "powershell.exe 5.1" },
          blender: blenderInfo,
          remotion: { available: remotionInstalled, chromium_headless_ready: chromiumReady },
        },
        pulse_x: cuStatus.data,
        roblox_bridge: {
          initialized: plusKernel._studioInited,
          mode: plusKernel.studioKernel.bridge?.mode || "inactive",
          port: plusKernel.studioKernel.bridge?.port || 44755,
          plugin_installed: robloxPluginInstalled,
          plugins_dir: robloxPluginsDir,
          error: plusKernel._studioBridgeInitError || null,
        },
        fix_applied: params.fix === true,
        actions_taken: actionsTaken,
        repair_commands: repairCommands,
      },
      error: null,
    };
  }

  if (act === "explain" || params.operation || params.action_name || params.topic) {
    const opQuery = String(params.operation || params.action_name || params.topic || "").trim();
    const normalized = PULSE_X_LEGACY_ALIASES[opQuery] || opQuery;
    if (V7_TOPICS[normalized.toLowerCase()]) {
      return {
        ok: true,
        success: true,
        domain: "Guide",
        action: "explain",
        data: { version: meta.version, ...V7_TOPICS[normalized.toLowerCase()] },
        error: null,
      };
    }
    if (PULSE_X_ACTIONS[normalized]) {
      return {
        ok: true,
        success: true,
        domain: "Guide",
        action: "explain",
        data: { domain: "Workspace", action: normalized, engine: "pulse-x", description: PULSE_X_ACTIONS[normalized].description },
        error: null,
      };
    }
    for (const [domName, actionMap] of Object.entries(SIMPLE_ACTIONS)) {
      if (actionMap[normalized]) {
        return {
          ok: true,
          success: true,
          domain: "Guide",
          action: "explain",
          data: { domain: domName, action: normalized, description: actionMap[normalized].description },
          error: null,
        };
      }
    }
    // Check user plugins (accepts "action" or "PluginName.action")
    const [plugQ, plugActQ] = opQuery.includes(".") ? opQuery.split(".", 2) : [null, normalized];
    for (const plug of plusKernel.plugins.values()) {
      if (plugQ && plug.name.toLowerCase() !== plugQ.toLowerCase()) continue;
      const a = plug.actions[plugActQ];
      if (a) {
        return {
          ok: true,
          success: true,
          domain: "Guide",
          action: "explain",
          data: {
            engine: "plugin",
            domain: plug.name,
            action: a.name,
            plugin_version: plug.version,
            risk: a.risk,
            description: a.description,
            params: a.params,
          },
          error: null,
        };
      }
    }
    // Direct Host domain introspection (accepts "op" or "HostDomain.op")
    const [hostQ, hostOpQ] = opQuery.includes(".") ? opQuery.split(".", 2) : [null, opQuery];
    for (const [hName, hDef] of plusKernel.hostEngine.domains.entries()) {
      if (hostQ && hName.toLowerCase() !== hostQ.toLowerCase()) continue;
      const sp = hDef.operations.get(hostOpQ);
      if (sp) {
        return {
          ok: true,
          success: true,
          domain: "Guide",
          action: "explain",
          data: {
            engine: "host",
            host_domain: hName,
            operation: sp.name,
            description: sp.description,
            risk: sp.risk,
            json_schema: zodSchemaToSimpleJson(sp.inputSchema),
          },
          error: null,
        };
      }
    }
    // Direct Studio subdomain introspection (accepts "op" or "Subdomain.op")
    const [subQ, opQ] = opQuery.includes(".") ? opQuery.split(".", 2) : [null, opQuery];
    for (const [sName, sd] of plusKernel.studioKernel.subdomains.entries()) {
      if (subQ && sName.toLowerCase() !== subQ.toLowerCase()) continue;
      if (sd.operations?.[opQ]) {
        const opDef = sd.operations[opQ];
        return {
          ok: true,
          success: true,
          domain: "Guide",
          action: "explain",
          data: { engine: "studio", subdomain: sName, operation: opQ, description: opDef.description, params: opDef.params || {} },
          error: null,
        };
      }
    }
    return {
      ok: false,
      success: false,
      domain: "Guide",
      action: "explain",
      error: { code: "NOT_FOUND", message: `Operación o tema '${opQuery}' no encontrado.` },
    };
  }

  return executeGuide(plusKernel, "overview", params, meta);
}
