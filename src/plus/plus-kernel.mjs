/**
 * ZALVRYX PLUS — UNIFIED KERNEL
 * Pure Cloudflare Code Mode by default (ZALVRYX_TOOL_MODE=cloudflare: 2 tools `search` + `execute`,
 * >90% smaller tools/list), with opt-in `compact` (4 tools) and `full` (9 Mega-Domains + user plugins).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ExecutionEngine } from "../../host/src/engine.mjs";
import { RiskLevel, createErrorEnvelope } from "../../host/src/contracts.mjs";
import { redactData } from "../../host/src/security/index.mjs";
import { registerAllDomains as registerHostDomains } from "../../host/src/domains/index.mjs";
import { closeAllShellSessions, scheduleShellPrewarm } from "../../host/src/domains/shell-session.mjs";
import { RobloxKernel } from "../../studio/src/kernel/roblox-kernel.mjs";
import { registerAllDomains as registerStudioDomains } from "../../studio/src/domains/index.mjs";
import { SIMPLE_ACTIONS } from "./simple-actions.mjs";
import { runCodeMode, runBatchMode, runCodeSearch, runCodeDescribe, runCodeSnippet } from "./code-mode.mjs";
import { PULSE_X_ACTIONS, PULSE_X_LEGACY_ALIASES } from "./pulse-x-domain.mjs";
import { JobManager } from "./job-manager.mjs";
import { SessionStore } from "./session-store.mjs";
import {
  CLOUDFLARE_TOOL_NAMES,
  COMPACT_TOOL_NAMES,
  PLUS_DOMAIN_SPECS,
} from "./domain-specs.mjs";
import { executeGuide } from "./guide-handler.mjs";
import { getPluginsDir, loadUserPlugins } from "./plugin-loader.mjs";
import { evaluateRemotePolicy } from "../remote/remote-policy.mjs";
import { buildStructuredError, recordFlightEntry } from "./diagnostics.mjs";

const __plusDir = path.dirname(fileURLToPath(import.meta.url));
const PKG_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__plusDir, "..", "..", "package.json"), "utf8"));
    return String(pkg.version || "9.5.0");
  } catch {
    return "9.5.0";
  }
})();

export const PLUS_VERSION = PKG_VERSION;
export const PLUS_PRODUCT_NAME = "Zalvryx Plus";
export const PLUS_SERVER_ID = "zalvryx-plus";
export { CLOUDFLARE_TOOL_NAMES, COMPACT_TOOL_NAMES };

export class PlusKernel {
  constructor(options = {}) {
    this.rootDir = options.rootDir || process.cwd();
    this._pluginsDir = options.pluginsDir || null;
    this.hostEngine = new ExecutionEngine(options.hostOpts || {});
    registerHostDomains(this.hostEngine);

    this.studioKernel = new RobloxKernel({
      rootDir: path.join(this.rootDir, "studio"),
      port: options.port,
      host: options.host,
      enableNative: options.enableNative !== false,
    });
    registerStudioDomains(this.studioKernel);

    this.domains = new Map();
    for (const spec of PLUS_DOMAIN_SPECS) {
      this.domains.set(spec.name, spec);
    }
    this.plugins = new Map();
    this.pluginReport = {
      plugins_dir: getPluginsDir(this._pluginsDir),
      loaded: [],
      failed: [],
    };
    this._pluginsLoaded = false;

    this.jobManager = new JobManager();
    this.sessionStore = new SessionStore(options.sessionOpts || {});
    this._studioInited = false;
  }

  async init({ lazyRobloxBridge = false, loadPlugins = true, prewarmShell = true } = {}) {
    if (loadPlugins && !this._pluginsLoaded) {
      await this.reloadPlugins();
      this._pluginsLoaded = true;
    }
    if (prewarmShell) {
      scheduleShellPrewarm({ delayMs: 45 });
    }
    if (!lazyRobloxBridge && !this._studioInited) {
      try {
        await this.studioKernel.init();
        this._studioInited = true;
      } catch (err) {
        // Non-fatal: Roblox Bridge port may already be bound by another instance
        this._studioBridgeInitError = err.message;
      }
    }
  }

  async reloadPlugins(customDir = this._pluginsDir) {
    // Remove previously registered plugin domains before reloading
    for (const [name, spec] of this.domains.entries()) {
      if (spec.isPlugin) this.domains.delete(name);
    }
    this.plugins.clear();

    const report = await loadUserPlugins({ pluginsDir: customDir });
    this.pluginReport = {
      plugins_dir: report.plugins_dir,
      loaded: report.loaded.map((p) => ({
        name: p.name,
        version: p.version,
        description: p.description,
        actions: p.actionNames,
      })),
      failed: report.failed.map((f) => ({
        file: f.file,
        error: f.error,
      })),
    };

    for (const plugin of report.loaded) {
      this.plugins.set(plugin.name, plugin);
      this.domains.set(plugin.name, {
        name: plugin.name,
        description: plugin.description,
        version: plugin.version,
        isPlugin: true,
        hostDomains: [],
        studioSubdomains: [],
        simpleActions: [...plugin.actionNames],
      });
    }

    this._cachedSearchIndex = null;
    return this.pluginReport;
  }

  getPluginsMetadata() {
    return {
      plugins_dir: this.pluginReport.plugins_dir,
      loaded_count: this.pluginReport.loaded.length,
      failed_count: this.pluginReport.failed.length,
      loaded: this.pluginReport.loaded,
      failed: this.pluginReport.failed,
    };
  }

  async shutdown() {
    closeAllShellSessions();
    this.jobManager?.shutdown();
    this.sessionStore?.shutdown();
    if (this._studioInited) {
      await this.studioKernel.shutdown();
    }
  }

  _collectActionsForSpec(spec) {
    const actions = new Set(spec.simpleActions || []);
    for (const hName of spec.hostDomains || []) {
      const hd = this.hostEngine.domains.get(hName);
      if (!hd) continue;
      for (const op of hd.operations.keys()) {
        if ((spec.name === "Web" || spec.name === "Workspace") && hName === "Orbit") actions.add(`orbit_${op}`);
        else if ((spec.name === "Web" || spec.name === "Workspace") && hName === "LinkedIn") actions.add(`linkedin_${op}`);
        else if (spec.name === "Video" && hName === "Creative") actions.add(`creative_${op}`);
        else actions.add(op);
      }
    }
    for (const sName of spec.studioSubdomains || []) {
      const sd = this.studioKernel.subdomains.get(sName);
      if (!sd) continue;
      for (const op of sd.opsList) {
        actions.add(`${sName}.${op}`);
      }
    }
    return [...actions];
  }

  listTools(options = {}) {
    const mode = String(options.mode || process.env.ZALVRYX_TOOL_MODE || "compact").toLowerCase();

    if (mode === "cloudflare") {
      return [
        {
          name: "search",
          description: "Busca en ~615 acciones de los 9 Mega-Dominios (desktop.understand UIA+OCR, Pulse X 3D, terminal caliente, edición de archivos, Office/PDF, Chrome CDP, Blender HD 5 etapas, Video Remotion/yt-dlp, Roblox Studio) y devuelve firmas .d.ts.",
          inputSchema: {
            type: "object",
            properties: {
              query: { type: "string", description: "Palabras clave ES/EN (ej. 'understand windows', 'blender hd', 'editar video')." },
              limit: { type: "number" },
              include_dts: { type: "boolean" },
              max_chars: { type: "number" },
            },
          },
        },
        {
          name: "execute",
          description: "Ejecuta JS async con los 9 Mega-Dominios: desktop.understand()/see()/hud()/pastePrompt(), pulse(steps), sh() (PowerShell caliente), files.*, docs.*, browser.* (CDP), blender.hdBuild()/fromImage(), video.direct()/download(), audio.*, roblox.*, sys.*, web.*, debug.*, batch(), parallel(), state.*, jobs.*.",
          inputSchema: {
            type: "object",
            required: ["code"],
            properties: {
              code: { type: "string", description: "Bloque JS async a ejecutar." },
              session_id: { type: "string" },
              timeout_ms: { type: "number" },
              max_calls: { type: "number" },
              max_output_chars: { type: "number" },
              compact: { type: "boolean" },
            },
          },
        },
      ];
    }

    if (mode === "compact") {
      return [
        {
          name: "Search",
          description: "Búsqueda tokenizada ES/EN + firmas .d.ts compactas + ejemplos sobre todas las acciones de los 9 Mega-Dominios, helpers y recetas.",
          inputSchema: {
            type: "object",
            properties: {
              query: { type: "string", description: "Palabras clave ES/EN (ej. 'understand windows', 'blender hd', 'editar video')." },
              limit: { type: "number" },
              include_dts: { type: "boolean" },
              max_chars: { type: "number" },
            },
          },
        },
        {
          name: "Code",
          description: "Ejecución JS async en sandbox node:vm blindado (deliverInVm, AbortSignal, batch() paralelo) con atajos sh, pulse, desktop.*, video.*, blender.*, files.*, docs.*, browser.*, debug.*, state.*, jobs.*.",
          inputSchema: {
            type: "object",
            required: ["code"],
            properties: {
              code: { type: "string", description: "Bloque JS async a ejecutar." },
              timeout_ms: { type: "number" },
              max_calls: { type: "number" },
              max_output_chars: { type: "number" },
              session_id: { type: "string" },
            },
          },
        },
        {
          name: "Terminal",
          description: "Terminal Windows local (PowerShell pre-calentada / cmd / jobs). Usala para el PC del usuario; si la tarea es aislada en tu propio sandbox Linux, puedes usar tu terminal nativa.",
          inputSchema: {
            type: "object",
            properties: {
              action: {
                type: "string",
                enum: ["run", "exec_file", "session", "bg", "list_sessions", "close_session", "job_status", "job_logs", "job_kill"],
              },
              cmd: { type: "string", description: "Comando a ejecutar en Windows." },
              args: { type: "array", items: { type: "string" } },
              cwd: { type: "string" },
              session_id: { type: "string" },
              shell: { type: "string", description: "'auto' | 'cold' | 'pwsh' | 'powershell' | 'cmd'." },
              tail: { type: "number" },
              timeout_ms: { type: "number" },
              dry_run: { type: "boolean" },
            },
          },
        },
        {
          name: "Plus",
          description: "Despachador directo a cualquiera de los 9 Mega-Dominios (Workspace, Terminal, System, Web, Code, Blender, Video, RobloxStudio, Guide) sin envolverlo en JS de Code.",
          inputSchema: {
            type: "object",
            required: ["domain", "action"],
            properties: {
              domain: { type: "string", description: "Workspace | Terminal | System | Web | Code | Blender | Video | RobloxStudio | Guide." },
              action: { type: "string", description: "Acción exacta dentro del dominio." },
              args: { type: "object", additionalProperties: true },
              dry_run: { type: "boolean" },
            },
          },
        },
      ];
    }

    const allSpecs = [...this.domains.values()];
    const specs = allSpecs;

    return specs.map((spec) => {

      const allActions = this._collectActionsForSpec(spec);
      const sample = allActions.slice(0, 18).join(", ");
      const properties = {
        action: {
          type: "string",
          description: `Acción a ejecutar en ${spec.name} (${allActions.length} disponibles). Ejemplos: ${sample}${allActions.length > 18 ? "..." : ""}. Usa Guide(action='list_actions', domain='${spec.name}') para ver todas.`,
        },
        operation: {
          type: "string",
          description: "Alias de interoperabilidad para 'action'.",
        },
        subtool: {
          type: "string",
          description: `Opcional: sub-dominio específico dentro de ${spec.name} (${[...(spec.hostDomains || []), ...(spec.studioSubdomains || [])].join(", ")}).`,
        },
        args: {
          type: "object",
          additionalProperties: true,
          description: "Parámetros de la acción (también se aceptan parámetros planos en el nivel raíz).",
        },
        dry_run: {
          type: "boolean",
          default: false,
          description: "Opcional: simula la acción sin mutar el sistema (aplica a dominios de Host).",
        },
      };

      if (spec.includeStudioRoutingParams) {
        properties.sessionId = { type: "string", description: "Opcional: ID de sesión Roblox Studio." };
        properties.datamodelType = { type: "string", enum: ["Edit", "Server", "Client"] };
        properties.timeoutMs = { type: "number", description: "Timeout personalizado en ms." };
      }

      return {
        name: spec.name,
        description: `${spec.description} (${allActions.length} acciones).`,
        inputSchema: {
          type: "object",
          additionalProperties: true,
          properties,
        },
      };
    });
  }

  _extractActionAndParams(rawArgs = {}) {
    const {
      action,
      operation,
      subtool,
      args: nestedArgs,
      dry_run,
      challenge_id,
      verification_code,
      remember_for_session,
      sessionId,
      datamodelType,
      timeoutMs,
      ...flatRest
    } = rawArgs || {};

    const resolvedAction = String(action || operation || "").trim();
    const mergedParams = {
      ...(flatRest || {}),
      ...(action && operation ? { operation } : {}),
      ...(nestedArgs && typeof nestedArgs === "object" ? nestedArgs : {}),
    };
    const hostMeta = {};
    if (dry_run !== undefined) hostMeta.dry_run = dry_run;
    if (challenge_id !== undefined) hostMeta.challenge_id = challenge_id;
    if (verification_code !== undefined) hostMeta.verification_code = verification_code;
    if (remember_for_session !== undefined) hostMeta.remember_for_session = remember_for_session;

    const studioMeta = {};
    if (sessionId !== undefined) studioMeta.sessionId = sessionId;
    if (datamodelType !== undefined) studioMeta.datamodelType = datamodelType;
    if (timeoutMs !== undefined) studioMeta.timeoutMs = timeoutMs;

    return { resolvedAction, subtool, mergedParams, hostMeta, studioMeta };
  }

  async _executeGuide(action, params) {
    return executeGuide(this, action, params, {
      productName: PLUS_PRODUCT_NAME,
      version: PLUS_VERSION,
    });
  }

  async ensureStudioInit() {
    if (this._studioInited) return;
    if (!this._studioInitPromise) {
      this._studioInitPromise = this.studioKernel.init()
        .then(() => { this._studioInited = true; })
        .catch((err) => { this._studioBridgeInitError = err.message; })
        .finally(() => { this._studioInitPromise = null; });
    }
    return this._studioInitPromise;
  }

  async _runWithSecurity(domain, action, risk, mergedParams, hostMeta, fn, ctx = {}) {
    const startedAt = Date.now();
    try {
      if (ctx?.isRemote) {
        const paused = typeof ctx.isPaused === "function" ? ctx.isPaused() : Boolean(ctx.isPaused);
        const gate = evaluateRemotePolicy({
          domain,
          action,
          risk,
          params: mergedParams,
          remotePolicy: ctx.remotePolicy,
          isPaused: paused,
        });
        if (!gate.allowed) {
          const durationMs = Date.now() - startedAt;
          this.hostEngine.audit.record({
            domain,
            operation: action,
            risk,
            outcome: "remote_blocked",
            details: { action, code: gate.code, policy: gate.policy || null },
          });
          const structured = buildStructuredError({
            domain,
            action,
            error_code: gate.code,
            message: gate.message,
            duration_ms: durationMs,
            args_preview: mergedParams,
          });
          return {
            ...structured,
            requires_user_confirmation: Boolean(gate.requires_user_confirmation),
          };
        }
      }
      this.hostEngine.humanGate.rejectSpoofArguments(mergedParams);
      await this.hostEngine.humanGate.verifyOrChallenge({
        domain,
        operation: action,
        risk,
        cleanArgs: mergedParams,
        challengeId: hostMeta.challenge_id,
        verificationCode: hostMeta.verification_code,
        rememberForSession: Boolean(hostMeta.remember_for_session),
      });
      const res = await fn();
      const durationMs = Date.now() - startedAt;
      if (res?.ok === false) {
        recordFlightEntry({
          trace_id: res.trace_id || res.error?.trace_id,
          ok: false,
          domain,
          action,
          error_code: res.error_code || res.error?.code || "EXECUTION_ERROR",
          message: res.message || res.error?.message || "Action failed",
          zod_issues: res.zod_issues || res.error?.zod_issues,
          line: res.line || res.error?.location,
          hint: res.hint || res.error?.hint,
          closest_actions: res.closest_actions || res.error?.didYouMean,
          duration_ms: durationMs,
          args_preview: mergedParams,
        });
      } else if (durationMs >= 250) {
        recordFlightEntry({
          ok: true,
          slow: true,
          domain,
          action,
          duration_ms: durationMs,
        });
      }
      this.hostEngine.audit.record({
        domain,
        operation: action,
        risk,
        outcome: res?.ok === false ? "error" : "ok",
        details: { action, args: mergedParams },
      });
      return res;
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      this.hostEngine.audit.record({
        domain,
        operation: action,
        risk,
        outcome: "blocked_or_error",
        details: { action, error: err?.message || String(err) },
      });
      if (err?.code) {
        const env = createErrorEnvelope({
          domain,
          operation: action,
          risk,
          durationMs,
          auditId: null,
          code: err.code,
          message: err.safeMessage || err.message || String(err),
          challenge: err.challenge || null,
        });
        const rec = recordFlightEntry({
          ok: false,
          domain,
          action,
          error_code: err.code,
          message: err.safeMessage || err.message || String(err),
          duration_ms: durationMs,
          args_preview: mergedParams,
        });
        return { ...env, trace_id: rec.trace_id };
      }
      return buildStructuredError({
        domain,
        action,
        error_code: err?.code || "SECURITY_OR_EXECUTION_ERROR",
        message: err?.message || String(err),
        duration_ms: durationMs,
        args_preview: mergedParams,
      });
    }
  }

  async execute(toolName, rawArgs = {}, ctx = {}) {
    // Top-level compact & cloudflare shortcuts: `Search`/`search`, `execute`, and `Plus`
    if (toolName === "search" || toolName === "Search" || toolName === "execute") {
      const { mergedParams, hostMeta } = this._extractActionAndParams(rawArgs);
      if (toolName === "search" || toolName === "Search") {
        return this._runWithSecurity("Code", "search", RiskLevel.READ, mergedParams, hostMeta, () => runCodeSearch(this, mergedParams), ctx);
      }
      return this._runWithSecurity("Code", "execute", RiskLevel.WRITE, mergedParams, hostMeta, () => runCodeMode(this, mergedParams, ctx), ctx);
    }

    if (toolName === "Plus") {
      const domain = String(rawArgs?.domain || "").trim();
      const action = String(rawArgs?.action || rawArgs?.operation || "").trim();
      if (!domain || !this.domains.has(domain)) {
        return buildStructuredError({
          domain: "Plus",
          action: domain || action || "unknown",
          error_code: "NOT_FOUND",
          message: domain
            ? `Dominio desconocido '${domain}' en Plus. Usa: ${[...this.domains.keys()].join(", ")}`
            : `Falta 'domain' en Plus. Usa: ${[...this.domains.keys()].join(", ")}`,
          candidateActions: [...this.domains.keys()],
        });
      }
      if (!action) {
        return buildStructuredError({
          domain,
          action: "missing_action",
          error_code: "INVALID_ARGUMENT",
          message: `Falta 'action' para el dominio '${domain}' en Plus.`,
          candidateActions: this._collectActionsForSpec(this.domains.get(domain)).slice(0, 20),
        });
      }
      const { domain: _d, action: _a, operation: _o, args: nestedArgs, dry_run, ...rest } = rawArgs || {};
      const forwarded = {
        action,
        ...(rest || {}),
        ...(nestedArgs && typeof nestedArgs === "object" ? nestedArgs : {}),
        ...(dry_run !== undefined ? { dry_run } : {}),
      };
      return this.execute(domain, forwarded, ctx);
    }

    if (toolName === "Terminal" && rawArgs && typeof rawArgs === "object") {
      const normalized = { ...rawArgs };
      if (normalized.cmd !== undefined && normalized.command === undefined) {
        normalized.command = normalized.cmd;
        delete normalized.cmd;
      }
      if (!normalized.action && !normalized.operation && (normalized.command || normalized.file)) {
        normalized.action = "run";
      }
      const tAct = String(normalized.action || normalized.operation || "").trim().toLowerCase();
      if (tAct === "session") normalized.action = "run_session";
      if (tAct === "bg") {
        const { mergedParams, hostMeta } = this._extractActionAndParams(normalized);
        return this._runWithSecurity("Terminal", "bg", RiskLevel.WRITE, mergedParams, hostMeta, async () => {
          const cmd = String(mergedParams.command || mergedParams.cmd || "").trim();
          if (!cmd) {
            return buildStructuredError({ domain: "Terminal", action: "bg", error_code: "INVALID_ARGUMENT", message: "Falta 'cmd' o 'command' para Terminal(action='bg')." });
          }
          const job = this.jobManager.start({
            label: `Terminal.bg: ${cmd.slice(0, 60)}`,
            domain: "Terminal",
            action: "bg",
            runner: async (jobCtx) => {
              const r = await this.execute("Terminal", { action: "run", command: cmd, cwd: mergedParams.cwd, shell: mergedParams.shell, timeout_ms: mergedParams.timeout_ms }, { ...ctx, signal: jobCtx?.signal });
              if (r?.data?.stdout) jobCtx?.log?.(String(r.data.stdout));
              if (r?.data?.stderr) jobCtx?.log?.(String(r.data.stderr));
              return r;
            },
          });
          return { ok: true, success: true, domain: "Terminal", action: "bg", data: job, error: null };
        }, ctx);
      }
      if (tAct === "job_status" || tAct === "job_logs" || tAct === "job_kill") {
        const { mergedParams, hostMeta } = this._extractActionAndParams(normalized);
        const jRisk = tAct === "job_kill" ? RiskLevel.WRITE : RiskLevel.READ;
        return this._runWithSecurity("Terminal", tAct, jRisk, mergedParams, hostMeta, async () => {
          const id = String(mergedParams.job_id || mergedParams.id || "").trim();
          const res = tAct === "job_status"
            ? (id ? this.jobManager.status(id) : { ok: true, jobs: this.jobManager.list() })
            : tAct === "job_logs"
            ? this.jobManager.logs(id)
            : this.jobManager.cancel(id);
          return { ok: res?.ok !== false, success: res?.ok !== false, domain: "Terminal", action: tAct, data: res, error: res?.ok === false ? { code: "NOT_FOUND", message: res.error || "Job no encontrado" } : null };
        }, ctx);
      }
      rawArgs = normalized;
    }

    const spec = this.domains.get(toolName);
    if (!spec) {
      return buildStructuredError({
        domain: toolName,
        action: String(rawArgs?.action || rawArgs?.operation || "unknown"),
        error_code: "NOT_FOUND",
        message: `Dominio desconocido '${toolName}'. Usa: ${[...this.domains.keys()].join(", ")}`,
        candidateActions: [...this.domains.keys()],
      });
    }

    const { resolvedAction, subtool, mergedParams, hostMeta, studioMeta } = this._extractActionAndParams(rawArgs);

    if (toolName === "Guide") {
      const act = resolvedAction || "overview";
      return this._runWithSecurity("Guide", act, RiskLevel.READ, mergedParams, hostMeta, () => this._executeGuide(resolvedAction, mergedParams), ctx);
    }

    // User-loaded ESM plugin domain (always gated by _runWithSecurity + redactData)
    if (spec.isPlugin && this.plugins.has(toolName)) {
      const plugin = this.plugins.get(toolName);
      if (!resolvedAction) {
        return {
          ok: false,
          success: false,
          domain: toolName,
          error: {
            code: "INVALID_ARGUMENT",
            message: `Falta 'action' en el plugin '${toolName}'. Acciones: ${plugin.actionNames.join(", ")}`,
          },
        };
      }
      const actDef = plugin.actions[resolvedAction];
      if (!actDef) {
        return {
          ok: false,
          success: false,
          domain: toolName,
          action: resolvedAction,
          error: {
            code: "NOT_FOUND",
            message: `Acción '${resolvedAction}' no encontrada en plugin '${toolName}'. Acciones: ${plugin.actionNames.join(", ")}`,
          },
        };
      }
      return this._runWithSecurity(toolName, resolvedAction, actDef.risk, mergedParams, hostMeta, async () => {
        const rawResult = await actDef.handler(mergedParams, {
          ...ctx,
          plugin: { name: plugin.name, version: plugin.version },
          hostMeta,
        });
        if (rawResult && typeof rawResult === "object" && typeof rawResult.ok === "boolean" && "data" in rawResult) {
          return {
            ...rawResult,
            domain: toolName,
            action: resolvedAction,
            data: redactData(rawResult.data),
          };
        }
        return {
          ok: true,
          success: true,
          domain: toolName,
          action: resolvedAction,
          data: redactData(rawResult),
          error: null,
        };
      }, ctx);
    }

    if (toolName === "Code") {
      const act = resolvedAction || "execute";
      if (act === "search") return this._runWithSecurity("Code", act, RiskLevel.READ, mergedParams, hostMeta, () => runCodeSearch(this, mergedParams), ctx);
      if (act === "describe") return this._runWithSecurity("Code", act, RiskLevel.READ, mergedParams, hostMeta, () => runCodeDescribe(this, mergedParams), ctx);
      if (act === "snippet") {
        const snOp = String(mergedParams.op || "list").toLowerCase();
        const snRisk = snOp === "list" || snOp === "get" ? RiskLevel.READ : RiskLevel.WRITE;
        return this._runWithSecurity("Code", `snippet.${snOp}`, snRisk, mergedParams, hostMeta, () => runCodeSnippet(this, mergedParams, ctx), ctx);
      }
      if (act === "execute" || act === "run_code") return this._runWithSecurity("Code", "execute", RiskLevel.WRITE, mergedParams, hostMeta, () => runCodeMode(this, mergedParams, ctx), ctx);
      if (act === "batch") return this._runWithSecurity("Code", "batch", RiskLevel.WRITE, mergedParams, hostMeta, () => runBatchMode(this, mergedParams, ctx), ctx);
      return {
        ok: false,
        success: false,
        domain: "Code",
        action: act,
        error: { code: "NOT_FOUND", message: `Acción desconocida '${act}' en Code. Usa: execute, batch, search, describe, snippet.` },
      };
    }

    if (toolName === "Workspace") {
      const pulseAct = PULSE_X_LEGACY_ALIASES[resolvedAction] || resolvedAction;
      if (PULSE_X_ACTIONS[pulseAct]) {
        const svcMode = String(mergedParams.mode || "status").toLowerCase();
        const actDo = String(mergedParams.do || mergedParams.act || "click").toLowerCase();
        const isSensitive = (pulseAct === "pulse_service" && (svcMode === "stop" || svcMode === "launch_vdd")) || (pulseAct === "pulse_act" && actDo === "close" && mergedParams.force === true);
        const risk = pulseAct === "pulse_see" || (pulseAct === "pulse_service" && !isSensitive) ? RiskLevel.READ : isSensitive ? RiskLevel.SENSITIVE : RiskLevel.WRITE;
        return this._runWithSecurity("Workspace", pulseAct, risk, mergedParams, hostMeta, () => PULSE_X_ACTIONS[pulseAct].handler(mergedParams, ctx), ctx);
      }
    }

    if (!resolvedAction) {
      return {
        ok: false,
        success: false,
        domain: toolName,
        error: {
          code: "INVALID_ARGUMENT",
          message: `Falta 'action' (o 'operation') en ${toolName}. Usa Guide(action='list_actions', domain='${toolName}') para ver acciones disponibles.`,
        },
      };
    }

    // 1. Check Simple Actions first (audited via _runWithSecurity for Video/Blender/Web)
    const simpleMap = SIMPLE_ACTIONS[toolName];
    if (simpleMap && simpleMap[resolvedAction]) {
      const simpleRisk =
        resolvedAction === "quick_inspect" ||
        resolvedAction === "quick_read" ||
        resolvedAction === "list_dir" ||
        resolvedAction === "git_inspect" ||
        resolvedAction === "project_check" ||
        resolvedAction === "job_status" ||
        resolvedAction === "test_connection" ||
        resolvedAction === "render_vector" ||
        resolvedAction === "cdp_status" ||
        resolvedAction === "cdp_targets" ||
        resolvedAction === "cdp_dom" ||
        resolvedAction === "cdp_screenshot" ||
        resolvedAction === "cache_stats"
          ? RiskLevel.READ
          : RiskLevel.WRITE;
      const runSimple = () =>
        simpleMap[resolvedAction].handler(
          { hostEngine: this.hostEngine, studioKernel: this.studioKernel, plusKernel: this },
          mergedParams,
          { ...ctx, hostMeta, studioMeta }
        );
      if (toolName === "Video" || toolName === "Blender" || toolName === "Web" || ctx?.isRemote) {
        return this._runWithSecurity(toolName, resolvedAction, simpleRisk, mergedParams, hostMeta, runSimple, ctx);
      }
      return runSimple();
    }

    // 2. Parse Subdomain.op if dotted
    let targetSub = subtool || null;
    let targetOp = resolvedAction;
    if (resolvedAction.includes(".")) {
      const [prefix, ...rest] = resolvedAction.split(".");
      targetSub = prefix;
      targetOp = rest.join(".");
    } else if (spec.prefixMap) {
      for (const [pfx, mappedSub] of Object.entries(spec.prefixMap)) {
        if (resolvedAction.startsWith(pfx)) {
          targetSub = mappedSub;
          targetOp = resolvedAction.slice(pfx.length);
          break;
        }
      }
    }

    // 3. Route to Host Engine if targetSub is a Host domain or targetOp matches one of spec.hostDomains
    if (targetSub && spec.hostDomains.includes(targetSub)) {
      const hd = this.hostEngine.domains.get(targetSub);
      const opRisk = hd?.operations.get(targetOp)?.risk || RiskLevel.WRITE;
      if (ctx?.isRemote) {
        return this._runWithSecurity(targetSub, targetOp, opRisk, mergedParams, hostMeta, () =>
          this.hostEngine.execute(targetSub, { operation: targetOp, args: mergedParams, ...hostMeta }), ctx);
      }
      return this.hostEngine.execute(targetSub, { operation: targetOp, args: mergedParams, ...hostMeta });
    }
    if (!targetSub) {
      for (const hName of spec.hostDomains) {
        const hd = this.hostEngine.domains.get(hName);
        if (hd && hd.operations.has(targetOp)) {
          const opRisk = hd.operations.get(targetOp)?.risk || RiskLevel.WRITE;
          if (ctx?.isRemote) {
            return this._runWithSecurity(hName, targetOp, opRisk, mergedParams, hostMeta, () =>
              this.hostEngine.execute(hName, { operation: targetOp, args: mergedParams, ...hostMeta }), ctx);
          }
          return this.hostEngine.execute(hName, { operation: targetOp, args: mergedParams, ...hostMeta });
        }
      }
    }

    // 4. Route to Studio Kernel (audited & gated via _runWithSecurity)
    if (spec.studioSubdomains.length > 0) {
      const opString = targetSub ? `${targetSub}.${targetOp}` : targetOp;
      const isReadOnlyStudio = /(?:^|\.)(?:get_|list_|inspect_|read_|status|overview|search|describe_op|doctor|qa_video|check_)/i.test(opString);
      const studioRisk = isReadOnlyStudio ? RiskLevel.READ : RiskLevel.WRITE;
      return this._runWithSecurity(toolName, opString, studioRisk, mergedParams, hostMeta, async () => {
        if (toolName === "RobloxStudio" && !this._studioInited) {
          await this.ensureStudioInit();
        }
        const targetMega =
          spec.studioMega ||
          (targetSub === "MusicStudio"
            ? "VideoEditor"
            : targetSub === "TikTokPipeline" || targetSub === "ScreenSim" || targetSub === "MotionWeb"
            ? "StudioPipeline"
            : "VideoEditor");
        return this.studioKernel.execute(
          targetMega,
          { operation: opString, subtool: targetSub || undefined, args: mergedParams, ...studioMeta },
          ctx
        );
      }, ctx);
    }

    return buildStructuredError({
      domain: toolName,
      action: resolvedAction,
      error_code: "NOT_FOUND",
      message: `Acción '${resolvedAction}' no encontrada en ${toolName}. Usa Guide(action='list_actions', domain='${toolName}') para ver opciones.`,
      candidateActions: this._collectActionsForSpec(spec),
    });
  }
}
