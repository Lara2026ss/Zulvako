import { collectActionsForSpec, buildToolsList } from "./kernel/tool-schemas.mjs";
import { executeKernelTool } from "./kernel/executor.mjs";
/**
 * SAKIRO (by Saniko) — UNIFIED KERNEL
 * Cloudflare Code Mode 2-tool default (SAKIRO_TOOL_MODE || ZULVAKO_TOOL_MODE = "cloudflare"),
 * with opt-in `compact` (4 tools: Search, Code, Terminal, Plus) and `full` (9 Mega-Domains + user plugins).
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
    return String(pkg.version || "2.0.0");
  } catch {
    return "2.0.0";
  }
})();

export const PLUS_VERSION = PKG_VERSION;
export const PLUS_PRODUCT_NAME = "Sakiro";
export const PLUS_SERVER_ID = "sakiro";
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
    return collectActionsForSpec(this, spec);
  }

  listTools(options = {}) {
    return buildToolsList(this, options);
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
    return executeKernelTool(this, toolName, rawArgs, ctx);
  }
}
