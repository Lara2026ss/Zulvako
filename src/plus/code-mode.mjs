/**
 * ZULVAKO v7.0 — CLOUDFLARE CODE MODE ENGINE (HARDENED REALM)
 * - True Realm Barrier: host objects, Promises, and Errors NEVER cross into `node:vm`
 *   (all values cross as primitive JSON strings parsed by VM-intrinsic JSON.parse;
 *   async promises & Errors are constructed inside the VM realm).
 * - Hard synchronous CPU timeout + real async wall-clock watchdog.
 * - Call budget (`max_calls`), output shaping (`max_output_chars`), secret redaction (`redactData`),
 *   line-numbered error diagnostics, and Levenshtein `didYouMean` typo suggestions.
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { validateSafePath } from "../../host/src/security/guards.mjs";
import { redactData, redactString } from "../../host/src/security/redactor.mjs";
import { searchCatalogDts, describeTargetsDts, validateActionArgs } from "./dts-generator.mjs";
import { saveSnippet, listSnippets, getSnippet, deleteSnippet } from "./snippet-store.mjs";
import { ensurePulseXService, notifyHudStateBestEffort } from "./pulse-x-domain.mjs";
import { detectHudForSubAction } from "./hud-icon-detector.mjs";
import {
  readFileLines,
  patchFileText,
  editFileLines,
  grepFiles,
  insertFileLines,
  deleteFileLines,
  diffFileLines,
  fileTree,
  fileOutline,
  readFileSymbol,
  multiPatchFiles,
  applyAndCheckFiles,
  findAndReplaceBatchFiles,
  checkFilesSyntax,
  undoLastEdit,
  removeTempDir,
} from "./file-edit-helpers.mjs";
import { RiskLevel } from "../../host/src/contracts.mjs";
import { blenderFromImage, blenderInspect, blenderExport, blenderPreview } from "./blender-pro.mjs";
import {
  blenderPlan,
  blenderBlockout,
  blenderRefine,
  blenderLookdev,
  blenderAuditQuality,
  blenderMeasureAssembly,
  blenderHeadlessRun,
  blenderHdBuild,
} from "./blender-hd.mjs";
import { getDiagnostics, getTraceById } from "./diagnostics.mjs";
import { SessionStore } from "./session-store.mjs";
import { workspaceBootstrap, filesReadBatch } from "./workspace-bootstrap.mjs";

import {
  appendSandboxHint,
  suggestClosest,
  shapeOutput,
  extractUserLine,
} from "./code-mode/output-shaping.mjs";
import { createImageCollector } from "./code-mode/image-extractor.mjs";
import { VM_PREFIX, VM_SUFFIX } from "./code-mode/sdk-facades.mjs";

const DELIVER_VM_SCRIPT = new vm.Script("try { __z_fn(__z_arg); } finally { __z_fn = undefined; __z_arg = undefined; }", {
  filename: "zulvako-deliver.mjs",
});
const INVOKE_VM_SCRIPT = new vm.Script("try { __z_runner(); } finally { __z_runner = undefined; }", {
  filename: "zulvako-invoke.mjs",
});
const PREFIX_LINE_COUNT = VM_PREFIX.split("\n").length - 1;
const MAX_COMPILED_SCRIPTS = 64;
const COMPILED_SCRIPT_CACHE = new Map();

function getOrCompileFactoryScript(code) {
  if (code.length <= 16_384 && COMPILED_SCRIPT_CACHE.has(code)) {
    const cached = COMPILED_SCRIPT_CACHE.get(code);
    COMPILED_SCRIPT_CACHE.delete(code);
    COMPILED_SCRIPT_CACHE.set(code, cached);
    return { script: cached, cached: true };
  }
  const compiled = new vm.Script(`${VM_PREFIX}${code}${VM_SUFFIX}`, {
    filename: "zulvako-code-mode.mjs",
  });
  if (code.length <= 16_384) {
    if (COMPILED_SCRIPT_CACHE.size >= MAX_COMPILED_SCRIPTS) {
      const oldestKey = COMPILED_SCRIPT_CACHE.keys().next().value;
      if (oldestKey !== undefined) COMPILED_SCRIPT_CACHE.delete(oldestKey);
    }
    COMPILED_SCRIPT_CACHE.set(code, compiled);
  }
  return { script: compiled, cached: false };
}

export async function runCodeMode(plusKernel, params = {}, ctx = {}) {
  const code = String(params.code || params.script || "").trim();
  if (!code) {
    return {
      ok: false,
      success: false,
      domain: "Code",
      action: "execute",
      error: { code: "INVALID_ARGUMENT", message: "Falta el parámetro 'code' (código JS async a ejecutar)." },
    };
  }

  const timeoutMs = Math.min(Math.max(Number(params.timeout_ms || 30_000), 300), 120_000);
  const maxCalls = Math.min(Math.max(Number(params.max_calls || 80), 1), 500);
  const compactMode = Boolean(params.compact);
  const maxOutputChars = Math.min(Math.max(Number(params.max_output_chars || (compactMode ? 6_000 : 16_000)), 500), 64_000);
  const explicitSessionId = params.session_id ? String(params.session_id).trim() : null;
  const sessionId =
    explicitSessionId ||
    (ctx?.defaultSessionId ? String(ctx.defaultSessionId).trim() : null) ||
    (ctx?.mcpSessionId ? String(ctx.mcpSessionId).trim() : null) ||
    null;
  const ephemeralStore = sessionId ? null : new SessionStore({ ttlMs: 60_000, maxSessions: 1 });
  const activeSessionStore = sessionId ? plusKernel.sessionStore : ephemeralStore;
  const effectiveSessionId = sessionId || "__ephemeral_turn__";

  const logs = [];
  const { collectedImages, extractAndStripMcpImages, collectImagesFromEnvelope } = createImageCollector();
  let callCount = 0;
  let internalCallCount = 0;
  const MAX_INTERNAL_CALLS = 400;
  let aborted = Boolean(ctx?.signal?.aborted);
  let rejectOuter = null;
  const activeTimers = new Set();
  const syncTimeout = Math.min(timeoutMs, 5000);
  const execAbortCtrl = new AbortController();
  const execCtx = { ...ctx, signal: execAbortCtrl.signal };

  if (aborted) {
    return {
      ok: false,
      success: false,
      domain: "Code",
      action: "execute",
      duration_ms: 0,
      metrics: { calls_used: 0, max_calls: maxCalls },
      data: { logs },
      error: { code: "CANCELLED", message: "Ejecución cancelada por el cliente MCP." },
    };
  }


  // Isolated VM Context with codeGeneration disabled (blocks eval / new Function inside VM)
  const context = vm.createContext(Object.create(null), {
    name: "ZulvakoCodeModeRealm",
    codeGeneration: { strings: false, wasm: false },
  });

  function deliverInVm(fn, arg) {
    if (aborted) return;
    context.__z_fn = fn;
    context.__z_arg = arg;
    try {
      DELIVER_VM_SCRIPT.runInContext(context, { timeout: syncTimeout });
    } catch (vmErr) {
      aborted = true;
      if (rejectOuter) rejectOuter(vmErr);
    }
  }

  // Host-side callback bridge: ONLY primitive strings ever cross back into the VM realm.
  function bridgeCall(kind, arg1, arg2, arg3, onResolve, onReject) {
    if (aborted) {
      deliverInVm(onReject, "EXECUTION_ABORTED: timeout alcanzado.");
      return;
    }

    if (kind === "sleep") {
      const reqMs = Math.max(Number(arg1) || 0, 0);
      const remainingMs = Math.max(0, timeoutMs - (Date.now() - started) - 250);
      if (reqMs > remainingMs) {
        deliverInVm(onReject, `SLEEP_EXCEEDS_TIMEOUT: sleep(${Math.round(reqMs)}) supera los ${Math.round(remainingMs)} ms restantes de timeout_ms (${timeoutMs}). Sube timeout_ms (máx 120000) o divide la espera.`);
        return;
      }
      const t = setTimeout(() => {
        activeTimers.delete(t);
        if (!aborted) deliverInVm(onResolve, "null");
      }, reqMs);
      t.unref?.();
      activeTimers.add(t);
      execAbortCtrl.signal.addEventListener("abort", () => {
        clearTimeout(t);
        activeTimers.delete(t);
      }, { once: true });
      return;
    }

    let isInternal = false;
    if (typeof kind === "string" && kind.startsWith("internal:")) {
      isInternal = true;
      kind = kind.slice("internal:".length);
    }
    if (isInternal) {
      internalCallCount += 1;
      if (internalCallCount > MAX_INTERNAL_CALLS) {
        deliverInVm(onReject, `INTERNAL_BUDGET_EXCEEDED: límite interno (${MAX_INTERNAL_CALLS}) alcanzado.`);
        return;
      }
    } else {
      callCount += 1;
      if (callCount > maxCalls) {
        deliverInVm(onReject, `CALL_BUDGET_EXCEEDED: se superó el límite de ${maxCalls} llamadas por ejecución.`);
        return;
      }
    }

    let parsedArgs = {};
    try {
      parsedArgs = arg3 ? JSON.parse(String(arg3)) : {};
    } catch {
      deliverInVm(onReject, "INVALID_ARGUMENT: los argumentos deben ser serializables a JSON.");
      return;
    }

    const execPromise = (async () => {
      if (kind === "zulvako" || kind === "plugin") {
        const domainName = String(arg1 || "");
        const actionName = String(arg2 || "");
        const spec = plusKernel.domains.get(domainName);
        if (!spec || (kind === "plugin" && !spec.isPlugin)) {
          const candidates = kind === "plugin" ? plusKernel.plugins.keys() : plusKernel.domains.keys();
          const suggestions = suggestClosest(domainName, candidates);
          throw new Error(
            `${kind === "plugin" ? "Plugin" : "Dominio"} desconocido '${domainName}'.${suggestions.length ? ` ¿Quisiste decir: ${suggestions.join(", ")}?` : ""}`
          );
        }
        const preCheck = validateActionArgs(plusKernel, domainName, actionName, parsedArgs);
        if (!preCheck.ok) {
          return JSON.stringify({
            ok: false,
            success: false,
            domain: domainName,
            action: actionName,
            error: preCheck.error,
          });
        }
        const argStr = JSON.stringify(parsedArgs || {});
        const subHud = detectHudForSubAction({ kind: "zulvako", domain: domainName, action: actionName, args: parsedArgs, isRemote: Boolean(execCtx?.isRemote) });
        notifyHudStateBestEffort("thinking", subHud.label, {
          isRemote: Boolean(execCtx?.isRemote),
          source: execCtx?.source || "",
          agentId: execCtx?.agentId || "",
          icon: subHud.icon,
          pillHidden: false,
          stayStandby: Boolean(execCtx?.isRemote),
          standbyMs: 40000,
        }).catch(() => {});
        const res = await plusKernel.execute(domainName, { action: actionName, args: parsedArgs }, execCtx);
        const vmRes = collectImagesFromEnvelope(res);
        if (vmRes?.ok === false && vmRes?.error?.code === "NOT_FOUND") {
          const allActs = plusKernel._collectActionsForSpec(spec);
          const suggestions = suggestClosest(actionName, allActs);
          if (suggestions.length) {
            vmRes.error.didYouMean = suggestions;
            vmRes.error.message = `${vmRes.error.message} ¿Quisiste decir: ${suggestions.join(", ")}?`;
          }
        }
        return JSON.stringify(redactData(vmRes));
      }

      if (kind === "batch") {
        const batchRes = await runBatchMode(plusKernel, parsedArgs, execCtx);
        const vmRes = collectImagesFromEnvelope(batchRes);
        return JSON.stringify(redactData(vmRes?.data ?? vmRes));
      }

      if (kind === "desktop") {
        const method = String(arg1 || "");
        const dHud = detectHudForSubAction({ kind: "desktop", domain: "Workspace", action: method, args: parsedArgs, isRemote: Boolean(execCtx?.isRemote) });
        // Transparent auto-start of Pulse X daemon before any desktop/pulse action (except stop / hud off)
        const skipAutoStart = method === "stop" || (method === "hud" && parsedArgs.enabled === false && !parsedArgs.toggle);
        if (!skipAutoStart) {
          await ensurePulseXService();
          if (method !== "hud") {
            notifyHudStateBestEffort("thinking", dHud.label, {
              isRemote: Boolean(execCtx?.isRemote),
              source: execCtx?.source || "",
              agentId: execCtx?.agentId || "",
              icon: dHud.icon,
              pillHidden: false,
              stayStandby: Boolean(execCtx?.isRemote),
              standbyMs: 40000,
            }).catch(() => {});
          }
        }
        let res;
        if (method === "status") res = await plusKernel.execute("Workspace", { action: "pulse_service", args: { mode: "status", auto_start: true } }, execCtx);
        else if (method === "hud") res = await plusKernel.execute("Workspace", { action: "pulse_service", args: { mode: "hud_config", ...parsedArgs } }, execCtx);
        else if (method === "understand") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "understand", ...parsedArgs } }, execCtx);
        else if (method === "windows") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "windows", title_filter: parsedArgs.titleFilter || "" } }, execCtx);
        else if (method === "launch") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "launch", ...parsedArgs } }, execCtx);
        else if (method === "focus") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "focus", ...parsedArgs } }, execCtx);
        else if (method === "close") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "close", ...parsedArgs } }, execCtx);
        else if (method === "captureScreen") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "capture", ...parsedArgs } }, execCtx);
        else if (method === "viewImage" || method === "inspectImage") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "image", ...parsedArgs } }, execCtx);
        else if (method === "ocr") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "ocr", compact: true, include_text: true, ...parsedArgs } }, execCtx);
        else if (method === "scanRegions") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "scan_regions", ...parsedArgs } }, execCtx);
        else if (method === "sceneMap") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "scene_map", ...parsedArgs } }, execCtx);
        else if (method === "findColorBlobs") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "find_color_blobs", ...parsedArgs } }, execCtx);
        else if (method === "captureDiff") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "capture_diff", ...parsedArgs } }, execCtx);
        else if (method === "findHotbar") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "find_hotbar", ...parsedArgs } }, execCtx);
        else if (method === "perceive") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "perceive", ...parsedArgs } }, execCtx);
        else if (method === "delta") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "delta", ...parsedArgs } }, execCtx);
        else if (method === "findSemantic") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "find_semantic", ...parsedArgs } }, execCtx);
        else if (method === "inspect") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "inspect_semantic", ...parsedArgs } }, execCtx);
        else if (method === "live") {
          const op = String(parsedArgs.op || "status").toLowerCase();
          const whatMap = {
            start: "live_start",
            stop: "live_stop",
            status: "live_status",
            frame: "live_frame",
            peek: "live_peek",
            wait_for_change: "live_wait_for_change",
            waitforchange: "live_wait_for_change",
            watch: "live_watch",
          };
          const what = whatMap[op] || "live_status";
          res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what, ...parsedArgs } }, execCtx);
        }
        else if (method === "watch") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "burst", ...parsedArgs } }, execCtx);
        else if (method === "see") {
          if (String(parsedArgs.mode || parsedArgs.what || "").toLowerCase() === "semantic" || String(parsedArgs.mode || "").toLowerCase() === "understand") {
            res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "understand", ...parsedArgs } }, execCtx);
          } else {
            const hasTarget = Boolean(parsedArgs.window_title || parsedArgs.hwnd || parsedArgs.window);
            if (hasTarget) {
              res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "all", ...parsedArgs } }, execCtx);
            } else {
            const [wins, cap, ocr] = await Promise.all([
              plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "windows" } }, execCtx),
              plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "capture", monitor: parsedArgs.monitor || "primary", ...parsedArgs } }, execCtx),
              plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "ocr", compact: true, include_text: true } }, execCtx),
            ]);
            const ocrText =
              typeof ocr?.data?.text === "string" && ocr.data.text
                ? ocr.data.text
                : Array.isArray(ocr?.data?.lines)
                ? ocr.data.lines.map((l) => l?.text || "").filter(Boolean).join("\n")
                : "";
              res = {
                ok: cap.ok || wins.ok,
                success: cap.ok || wins.ok,
                domain: "Workspace",
                action: "pulse_see",
                data: {
                  windows: wins.data?.windows || [],
                  capture: cap.data || null,
                  ocr_text: ocrText,
                },
                error: cap.error || null,
              };
            }
          }
        }
        else if (method === "pastePrompt") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "paste_prompt", ...parsedArgs } }, execCtx);
        else if (method === "typeInstant") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "type_instant", ...parsedArgs } }, execCtx);
        else if (method === "sendKeys") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "send_keys", ...parsedArgs } }, execCtx);
        else if (method === "clickText") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "click_text", ...parsedArgs } }, execCtx);
        else if (method === "findTarget") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "find_target", ...parsedArgs } }, execCtx);
        else if (method === "mouse") {
          const op = String(parsedArgs.op || "click");
          res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: op, ...parsedArgs } }, execCtx);
        }
        else if (method === "keys") {
          const op = String(parsedArgs.op || "hold_status");
          res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: op, ...parsedArgs } }, execCtx);
        }
        else if (method === "record") res = await plusKernel.execute("Workspace", { action: "pulse_record", args: parsedArgs }, execCtx);
        else if (method === "pulse_run") res = await plusKernel.execute("Workspace", { action: "pulse_run", args: parsedArgs }, execCtx);
        else if (method === "window_op") {
          const { op, base, opts } = parsedArgs;
          if (op === "snapshot") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "snapshot", ...base, ...opts } }, execCtx);
          else if (op === "readText") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "text", ...base } }, execCtx);
          else if (op === "capture") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "capture", ...base, ...opts } }, execCtx);
          else if (op === "waitFor") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "wait", ...base, ...opts } }, execCtx);
          else res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: op, ...base, ...opts } }, execCtx);
        } else {
          throw new Error(`Método desktop desconocido: ${method}`);
        }
        const vmRes = collectImagesFromEnvelope(res);
        return JSON.stringify(redactData(vmRes?.data ?? vmRes));
      }

      if (kind === "state") {
        const op = String(arg1 || "");
        if (!activeSessionStore) throw new Error("SessionStore no disponible.");
        if (op === "set") return JSON.stringify(activeSessionStore.set(effectiveSessionId, parsedArgs.key, parsedArgs.value));
        if (op === "get") {
          const fbJson = parsedArgs.hasFallback ? JSON.stringify(parsedArgs.fallback) : "null";
          return activeSessionStore.getJson(effectiveSessionId, parsedArgs.key, fbJson);
        }
        if (op === "del") return JSON.stringify(activeSessionStore.del(effectiveSessionId, parsedArgs.key));
        if (op === "keys") return JSON.stringify(activeSessionStore.keys(effectiveSessionId));
        if (op === "clear") return JSON.stringify(activeSessionStore.clear(effectiveSessionId));
        if (op === "stats") {
          const st = activeSessionStore.stats(effectiveSessionId);
          return JSON.stringify(
            sessionId
              ? st
              : { ...st, ephemeral_turn: true, warning: "Sin session_id: estado efímero válido solo en esta ejecución." }
          );
        }
        throw new Error(`Operación state desconocida: ${op}`);
      }

      if (kind === "browser") {
        const method = String(arg1 || "");
        const actionName = `cdp_${method}`;
        const bHud = detectHudForSubAction({ kind: "browser", domain: "Web", action: method, args: parsedArgs, isRemote: Boolean(execCtx?.isRemote) });
        notifyHudStateBestEffort("thinking", bHud.label, {
          isRemote: Boolean(execCtx?.isRemote),
          source: execCtx?.source || "",
          agentId: execCtx?.agentId || "",
          icon: bHud.icon,
          pillHidden: false,
          stayStandby: Boolean(execCtx?.isRemote),
          standbyMs: 40000,
        }).catch(() => {});
        const preCheck = validateActionArgs(plusKernel, "Web", actionName, parsedArgs);
        if (!preCheck.ok) {
          return JSON.stringify({ ok: false, success: false, domain: "Web", action: actionName, error: preCheck.error });
        }
        const res = await plusKernel.execute("Web", { action: actionName, args: parsedArgs }, execCtx);
        const vmRes = collectImagesFromEnvelope(res);
        return JSON.stringify(redactData(vmRes?.data ?? vmRes));
      }

      if (kind === "jobs") {
        const op = String(arg1 || "");
        const jm = plusKernel.jobManager;
        if (!jm) throw new Error("JobManager no disponible.");
        if (op === "start") {
          const { domain, action, args: jArgs, label } = parsedArgs;
          if (!domain || !action) throw new Error("jobs.start requiere { domain, action, args?, label? }.");
          return JSON.stringify(jm.start(({ signal }) => plusKernel.execute(domain, { action, args: jArgs || {} }, { ...ctx, signal }), { label: label || `${domain}.${action}`, domain, action }));
        }
        if (op === "status") return JSON.stringify(jm.status(parsedArgs.job_id || parsedArgs.id));
        if (op === "list") return JSON.stringify(jm.list());
        if (op === "logs") return JSON.stringify(jm.logs(parsedArgs.job_id || parsedArgs.id, { tail: parsedArgs.tail }));
        if (op === "cancel" || op === "stop") return JSON.stringify(jm.cancel(parsedArgs.job_id || parsedArgs.id));
        throw new Error(`Operación jobs desconocida: ${op}`);
      }

      if (kind === "shortcut") {
        const name = String(arg1 || "");
        const sHud = detectHudForSubAction({ kind: "shortcut", action: name, args: parsedArgs, isRemote: Boolean(execCtx?.isRemote) });
        if (name !== "pulse") {
          notifyHudStateBestEffort("thinking", sHud.label, {
            isRemote: Boolean(execCtx?.isRemote),
            source: execCtx?.source || "",
            agentId: execCtx?.agentId || "",
            icon: sHud.icon,
            pillHidden: false,
            stayStandby: Boolean(execCtx?.isRemote),
            standbyMs: 40000,
          }).catch(() => {});
        }
        let res;
        if (name === "sh") {
          res = await plusKernel.execute("Terminal", { action: "run", ...parsedArgs }, execCtx);
        } else if (name === "sh.exec") {
          res = await plusKernel.execute("Terminal", { action: "exec_file", args: { ...parsedArgs, argv: Array.isArray(parsedArgs.args) ? parsedArgs.args : [] } }, execCtx);
        } else if (name === "sh.bg") {
          const jm = plusKernel.jobManager;
          if (!jm) throw new Error("JobManager no disponible.");
          res = jm.start(
            async ({ signal, log }) => {
              const out = await plusKernel.execute("Terminal", { action: "run", ...parsedArgs }, { ...execCtx, signal });
              const d = out?.data || out || {};
              const stdoutLines = String(d.stdout || "").split(/\r?\n/).filter((l) => l.length > 0);
              for (const ln of stdoutLines.slice(-150)) log(ln);
              const stderrLines = String(d.stderr || "").split(/\r?\n/).filter((l) => l.length > 0);
              for (const ln of stderrLines.slice(-50)) log(`[stderr] ${ln}`);
              if (out?.error) {
                log(`[error] ${typeof out.error === "string" ? out.error : (out.error.message || JSON.stringify(out.error))}`);
              }
              return out;
            },
            { label: `sh.bg: ${String(parsedArgs.command || "").slice(0, 48)}`, domain: "Terminal", action: "run" }
          );
        } else if (name === "sh.pipeline") {
          res = await plusKernel.execute("Terminal", { action: "run_pipeline", args: parsedArgs }, execCtx);
        } else if (name === "sh.closeSession") {
          res = await plusKernel.execute("Terminal", { action: "close_session", args: parsedArgs }, execCtx);
        } else if (name === "workspace.bootstrap") {
          res = await plusKernel._runWithSecurity("Workspace", "bootstrap", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () =>
            workspaceBootstrap(parsedArgs.path, parsedArgs, {
              getPulseStatus: async () => (await plusKernel.execute("Workspace", { action: "pulse_service", args: { mode: "status", auto_start: false } }, execCtx))?.data,
              getCdpStatus: async () => (await plusKernel.execute("Web", { action: "cdp_status", args: {} }, execCtx))?.data,
            }), execCtx);
        } else if (name === "files.readBatch") {
          res = await plusKernel._runWithSecurity("Workspace", "files_read_batch", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () =>
            filesReadBatch(parsedArgs.requests, parsedArgs), execCtx);
        } else if (name === "video.info") {
          res = await plusKernel.execute("Video", { action: "video_info", args: parsedArgs }, execCtx);
        } else if (name === "video.download") {
          res = await plusKernel.execute("Video", { action: "video_download", args: parsedArgs }, execCtx);
        } else if (name === "video.subtitles") {
          res = await plusKernel.execute("Video", { action: "video_subtitles", args: parsedArgs }, execCtx);
        } else if (name === "video.inspect") {
          res = await plusKernel.execute("Video", { action: "video_inspect", args: parsedArgs }, execCtx);
        } else if (name === "pulse") {
          await ensurePulseXService();
          res = await plusKernel.execute("Workspace", { action: "pulse_run", args: parsedArgs }, execCtx);
        } else if (name === "video.direct") {
          res = await plusKernel.execute("Video", { action: "direct_video", args: parsedArgs }, execCtx);
        } else if (name === "video.run") {
          res = await plusKernel.execute("Video", { action: "video_run", args: parsedArgs }, execCtx);
        } else if (name === "video.voice") {
          res = await plusKernel.execute("Video", { action: "voice_synthesize", args: parsedArgs }, execCtx);
        } else if (name === "video.pulseToCamera") {
          res = await plusKernel.execute("Video", { action: "pulse_to_camera", args: parsedArgs }, execCtx);
        } else if (name === "files.read") {
          res = await plusKernel.execute("Workspace", { action: "quick_read", args: parsedArgs }, execCtx);
        } else if (name === "files.write") {
          res = await plusKernel.execute("Workspace", { action: "quick_write", args: parsedArgs }, execCtx);
        } else if (name === "files.list") {
          res = await plusKernel.execute("Workspace", { action: "list_dir", args: parsedArgs }, execCtx);
        } else if (name === "files.exists") {
          res = await plusKernel._runWithSecurity("Workspace", "files_exists", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => {
            const safe = validateSafePath(String(parsedArgs.path || ""));
            const exists = fs.existsSync(safe);
            let isFile = false;
            let isDir = false;
            if (exists) {
              const st = fs.statSync(safe);
              isFile = st.isFile();
              isDir = st.isDirectory();
            }
            return { ok: true, path: safe, exists, is_file: isFile, is_dir: isDir };
          }, execCtx);
        } else if (name === "files.readLines") {
          res = await plusKernel._runWithSecurity("Workspace", "files_read_lines", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => readFileLines(parsedArgs), execCtx);
        } else if (name === "files.patch") {
          res = await plusKernel._runWithSecurity("Workspace", "files_patch", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => patchFileText(parsedArgs), execCtx);
        } else if (name === "files.editLines") {
          res = await plusKernel._runWithSecurity("Workspace", "files_edit_lines", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => editFileLines(parsedArgs), execCtx);
        } else if (name === "files.grep") {
          res = await plusKernel._runWithSecurity("Workspace", "files_grep", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => grepFiles(parsedArgs), execCtx);
        } else if (name === "files.insertLines") {
          res = await plusKernel._runWithSecurity("Workspace", "files_insert_lines", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => insertFileLines(parsedArgs), execCtx);
        } else if (name === "files.deleteLines") {
          res = await plusKernel._runWithSecurity("Workspace", "files_delete_lines", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => deleteFileLines(parsedArgs), execCtx);
        } else if (name === "files.diff") {
          res = await plusKernel._runWithSecurity("Workspace", "files_diff", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => diffFileLines(parsedArgs), execCtx);
        } else if (name === "files.tree") {
          res = await plusKernel._runWithSecurity("Workspace", "files_tree", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => fileTree(parsedArgs), execCtx);
        } else if (name === "files.outline") {
          res = await plusKernel._runWithSecurity("Workspace", "files_outline", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => fileOutline(parsedArgs), execCtx);
        } else if (name === "files.readSymbol") {
          res = await plusKernel._runWithSecurity("Workspace", "files_read_symbol", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => readFileSymbol(parsedArgs), execCtx);
        } else if (name === "files.multiPatch") {
          res = await plusKernel._runWithSecurity("Workspace", "files_multi_patch", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => multiPatchFiles(parsedArgs), execCtx);
        } else if (name === "files.applyAndCheck") {
          res = await plusKernel._runWithSecurity("Workspace", "files_apply_and_check", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => applyAndCheckFiles(parsedArgs), execCtx);
        } else if (name === "files.findAndReplaceBatch") {
          res = await plusKernel._runWithSecurity("Workspace", "files_find_and_replace_batch", parsedArgs.dry_run === false ? RiskLevel.WRITE : RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => findAndReplaceBatchFiles(parsedArgs), execCtx);
        } else if (name === "files.checkSyntax") {
          res = await plusKernel._runWithSecurity("Workspace", "files_check_syntax", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => checkFilesSyntax(parsedArgs), execCtx);
        } else if (name === "files.undoLast") {
          res = await plusKernel._runWithSecurity("Workspace", "files_undo_last", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => undoLastEdit(parsedArgs), execCtx);
        } else if (name === "files.removeTempDir") {
          res = await plusKernel._runWithSecurity("Workspace", "files_remove_temp_dir", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => removeTempDir(parsedArgs), execCtx);
        } else if (name === "blender.status") {
          res = await plusKernel.execute("Blender", { action: "Blender.status", args: parsedArgs }, execCtx);
        } else if (name === "blender.run") {
          const isFile = Boolean(parsedArgs.filePath || parsedArgs.filepath || parsedArgs.path);
          res = await plusKernel.execute(
            "Blender",
            { action: isFile ? "Blender.execute_python_file" : "Blender.execute_python", args: parsedArgs },
            execCtx
          );
        } else if (name === "blender.headlessRun") {
          res = await plusKernel._runWithSecurity(
            "Blender",
            "Blender.run_headless_script",
            RiskLevel.WRITE,
            parsedArgs,
            execCtx?.hostMeta || {},
            async () => blenderHeadlessRun(parsedArgs.filePath || parsedArgs.filepath || parsedArgs.path || parsedArgs.script_path, parsedArgs, execCtx),
            execCtx
          );
        } else if (name === "blender.backupBlend") {
          res = await plusKernel.execute("Blender", { action: "Blender.backup_blend", args: parsedArgs }, execCtx);
        } else if (name === "blender.fromImage") {
          res = await plusKernel._runWithSecurity("Blender", "image_to_3d", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => blenderFromImage(parsedArgs, execCtx), execCtx);
        } else if (name === "blender.inspect") {
          res = await plusKernel._runWithSecurity("Blender", "inspect", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => blenderInspect(parsedArgs, execCtx), execCtx);
        } else if (name === "blender.export") {
          res = await plusKernel._runWithSecurity("Blender", "export", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => blenderExport(parsedArgs, execCtx), execCtx);
        } else if (name === "blender.preview") {
          res = await plusKernel._runWithSecurity("Blender", "preview", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => blenderPreview(parsedArgs, execCtx), execCtx);
        } else if (name === "blender.plan") {
          res = await plusKernel._runWithSecurity("Blender", "BlenderHD.plan", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => blenderPlan(parsedArgs.brief || parsedArgs.preset || "desk_lamp", parsedArgs), execCtx);
        } else if (name === "blender.blockout") {
          res = await plusKernel._runWithSecurity("Blender", "BlenderHD.blockout", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => blenderBlockout(parsedArgs.spec || parsedArgs, parsedArgs, execCtx), execCtx);
        } else if (name === "blender.refine") {
          res = await plusKernel._runWithSecurity("Blender", "BlenderHD.refine", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => blenderRefine(parsedArgs.model_path || parsedArgs.path, parsedArgs, execCtx), execCtx);
        } else if (name === "blender.lookdev") {
          res = await plusKernel._runWithSecurity("Blender", "BlenderHD.lookdev", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => blenderLookdev(parsedArgs.model_path || parsedArgs.path, parsedArgs.materials, parsedArgs.lighting, parsedArgs, execCtx), execCtx);
        } else if (name === "blender.auditQuality") {
          res = await plusKernel._runWithSecurity("Blender", "BlenderHD.audit_quality", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => blenderAuditQuality(parsedArgs.model_path || parsedArgs.path, parsedArgs, execCtx), execCtx);
        } else if (name === "blender.measureAssembly") {
          res = await plusKernel._runWithSecurity("Blender", "BlenderHD.measure_assembly", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => blenderMeasureAssembly(parsedArgs.model_path || parsedArgs.path, parsedArgs, execCtx), execCtx);
        } else if (name === "blender.hdBuild") {
          res = await plusKernel._runWithSecurity("Blender", "BlenderHD.hd_build", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => blenderHdBuild(parsedArgs.spec || parsedArgs, parsedArgs, execCtx), execCtx);
        } else if (name === "debug.diagnostics") {
          res = { ok: true, success: true, domain: "Guide", action: "diagnostics", data: getDiagnostics(parsedArgs), error: null };
        } else if (name === "debug.trace") {
          const tr = getTraceById(parsedArgs.trace_id || parsedArgs.id);
          res = tr.ok
            ? { ok: true, success: true, domain: "Guide", action: "trace", data: tr, error: null }
            : { ok: false, success: false, domain: "Guide", action: "trace", error: tr.error };
        } else if (name === "help") {
          res = await plusKernel.execute("Code", { action: "search", args: parsedArgs }, execCtx);
        } else if (name === "snippets") {
          res = await plusKernel.execute("Code", { action: "snippet", args: parsedArgs }, execCtx);
        } else {
          const knownShortcuts = [
            "files.read", "files.write", "files.list", "files.exists", "files.readLines", "files.patch",
            "files.multiPatch", "files.editLines", "files.insertLines", "files.deleteLines", "files.diff",
            "files.grep", "files.tree", "files.outline", "files.readSymbol", "files.checkSyntax", "files.undoLast", "files.removeTempDir",
            "blender.status", "blender.run", "blender.headlessRun", "blender.backupBlend", "blender.fromImage", "blender.inspect", "blender.export", "blender.preview",
            "blender.plan", "blender.blockout", "blender.refine", "blender.lookdev", "blender.auditQuality", "blender.measureAssembly", "blender.hdBuild",
            "debug.diagnostics", "debug.trace", "help", "snippets",
          ];
          const didYouMean = suggestClosest(name, knownShortcuts);
          throw new Error(`Atajo desconocido: ${name}${didYouMean.length ? ` (quizás: ${didYouMean.join(", ")})` : ""}`);
        }
        const vmRes = collectImagesFromEnvelope(res);
        return JSON.stringify(redactData(vmRes));
      }

      throw new Error(`Bridge kind desconocido: ${kind}`);
    })();

    execPromise.then(
      (jsonStr) => deliverInVm(onResolve, String(jsonStr ?? "null")),
      (err) => deliverInVm(onReject, redactString(err?.message || String(err)))
    );
  }

  function hostLog(level, msgStr) {
    if (logs.length < 120) {
      const prefix = level === "warn" ? "[WARN] " : level === "error" ? "[ERR] " : "";
      logs.push(prefix + redactString(String(msgStr || "")).slice(0, 800));
    }
  }


  const started = Date.now();
  let vmCached = false;
  try {
    const compiled = getOrCompileFactoryScript(code);
    vmCached = compiled.cached;

    const factoryFn = compiled.script.runInContext(context, { timeout: syncTimeout });
    context.__z_runner = factoryFn(bridgeCall, hostLog);
    const execPromise = INVOKE_VM_SCRIPT.runInContext(context, { timeout: syncTimeout });

    let watchdogTimer = null;
    let onAbortSignal = null;
    const timeoutPromise = new Promise((_, reject) => {
      rejectOuter = reject;
      watchdogTimer = setTimeout(() => {
        aborted = true;
        execAbortCtrl.abort(new Error("ASYNC_TIMEOUT"));
        reject(new Error(`Code Mode async watchdog timeout tras ${timeoutMs}ms`));
      }, timeoutMs);
      watchdogTimer.unref?.();
      if (ctx?.signal) {
        onAbortSignal = () => {
          aborted = true;
          execAbortCtrl.abort(new Error("CANCELLED"));
          reject(new Error("Code Mode cancelado por señal MCP (CANCELLED)."));
        };
        ctx.signal.addEventListener("abort", onAbortSignal, { once: true });
      }
    });

    const rawResult = await Promise.race([execPromise, timeoutPromise]).finally(() => {
      if (watchdogTimer) clearTimeout(watchdogTimer);
      if (ctx?.signal && onAbortSignal) ctx.signal.removeEventListener("abort", onAbortSignal);
    });
    const cleanRawResult = extractAndStripMcpImages(rawResult, { collect: true });
    const shaped = shapeOutput(cleanRawResult, maxOutputChars);

    const data = compactMode
      ? { result: shaped.shaped, ...(logs.length ? { logs } : {}) }
      : { result: shaped.shaped, logs };
    if (collectedImages.length > 0) {
      data._mcp_images = collectedImages;
    }

    const durationMs = Date.now() - started;
    return {
      ok: true,
      success: true,
      domain: "Code",
      action: "execute",
      duration_ms: durationMs,
      metrics: {
        calls_made: callCount,
        calls_used: callCount,
        max_calls: maxCalls,
        duration_ms: durationMs,
        output_chars: shaped.output_chars,
        truncated: shaped.truncated,
        vm_cached: vmCached,
        ...(sessionId ? { session_id: sessionId } : {}),
      },
      data,
      error: null,
    };
  } catch (err) {
    aborted = true;
    const msg = appendSandboxHint(redactString(err?.message || String(err)));
    const loc = extractUserLine(err, PREFIX_LINE_COUNT);
    const errData = { logs };
    if (collectedImages.length > 0) {
      errData._mcp_images = collectedImages;
    }
    return {
      ok: false,
      success: false,
      domain: "Code",
      action: "execute",
      duration_ms: Date.now() - started,
      metrics: { calls_used: callCount, max_calls: maxCalls },
      data: errData,
      error: {
        code: msg.includes("Script execution timed out")
          ? "VM_CPU_TIMEOUT"
          : msg.includes("watchdog timeout")
          ? "ASYNC_TIMEOUT"
          : msg.includes("CANCELLED")
          ? "CANCELLED"
          : "CODE_EXECUTION_ERROR",
        message: msg,
        location: loc,
      },
    };
  } finally {
    for (const t of activeTimers) clearTimeout(t);
    activeTimers.clear();
    ephemeralStore?.shutdown();
  }
}

export async function runBatchMode(plusKernel, params = {}, ctx = {}) {
  const calls = Array.isArray(params.calls) ? params.calls : [];
  if (calls.length === 0) {
    return {
      ok: false,
      success: false,
      domain: "Code",
      action: "batch",
      error: { code: "INVALID_ARGUMENT", message: "Falta array 'calls': [{ tool, action, args }]." },
    };
  }

  const parallel = params.parallel !== false;
  const stopOnError = Boolean(params.stopOnError ?? params.stop_on_error);
  const concurrency = parallel
    ? Math.max(1, Math.min(Number(params.concurrency || 6), calls.length))
    : 1;
  const batchAbort = new AbortController();
  const onParentAbort = () => batchAbort.abort(ctx?.signal?.reason);
  ctx?.signal?.addEventListener?.("abort", onParentAbort, { once: true });

  const runOne = async (c, idx) => {
    if (batchAbort.signal.aborted) {
      return { index: idx, tool: c.tool || c.domain, action: c.action || c.operation, ok: false, skipped: true, result: { ok: false, code: "CANCELLED" } };
    }
    const tool = c.tool || c.domain;
    const action = c.action || c.operation;
    const res = await plusKernel.execute(tool, { action, args: c.args || c.params || {} }, { ...ctx, signal: batchAbort.signal });
    const item = { index: idx, tool, action, ok: res?.ok !== false, result: redactData(res) };
    if (!item.ok && stopOnError) batchAbort.abort(new Error("stopOnError"));
    return item;
  };

  let results = new Array(calls.length);
  let nextIdx = 0;
  try {
    const workers = Array.from({ length: concurrency }, async () => {
      while (nextIdx < calls.length && !batchAbort.signal.aborted) {
        const cur = nextIdx++;
        results[cur] = await runOne(calls[cur], cur);
      }
    });
    await Promise.all(workers);
    results = results.filter(Boolean);
  } finally {
    ctx?.signal?.removeEventListener?.("abort", onParentAbort);
  }

  const allOk = results.every((r) => r.ok);
  return {
    ok: allOk,
    success: allOk,
    domain: "Code",
    action: "batch",
    data: { total: calls.length, completed: results.length, parallel, results },
    error: allOk ? null : { code: "BATCH_PARTIAL_FAILURE", message: "Una o más llamadas del batch fallaron." },
  };
}

export function runCodeSearch(plusKernel, params = {}) {
  return {
    ok: true,
    success: true,
    domain: "Code",
    action: "search",
    data: searchCatalogDts(plusKernel, params.query || params.q || "", {
      limit: params.limit || 15,
      include_dts: params.include_dts !== false,
      max_chars: params.max_chars || 3500,
    }),
    error: null,
  };
}

export function runCodeDescribe(plusKernel, params = {}) {
  const target = params.target || params.targets || params.domain || params.operation;
  const res = describeTargetsDts(plusKernel, target, { maxChars: params.max_chars || 6000 });
  if (!res.ok) {
    return { ok: false, success: false, domain: "Code", action: "describe", error: { code: "INVALID_ARGUMENT", message: res.error } };
  }
  return { ok: true, success: true, domain: "Code", action: "describe", data: res, error: null };
}

export async function runCodeSnippet(plusKernel, params = {}, ctx = {}) {
  const op = String(params.op || "list").toLowerCase();
  try {
    if (op === "save") return { ok: true, success: true, domain: "Code", action: "snippet", data: saveSnippet(params), error: null };
    if (op === "list") return { ok: true, success: true, domain: "Code", action: "snippet", data: listSnippets(), error: null };
    if (op === "get") {
      const r = getSnippet(params.name);
      return r.ok
        ? { ok: true, success: true, domain: "Code", action: "snippet", data: r, error: null }
        : { ok: false, success: false, domain: "Code", action: "snippet", error: { code: "NOT_FOUND", message: r.error } };
    }
    if (op === "delete") {
      const r = deleteSnippet(params.name);
      return r.ok
        ? { ok: true, success: true, domain: "Code", action: "snippet", data: r, error: null }
        : { ok: false, success: false, domain: "Code", action: "snippet", error: { code: "NOT_FOUND", message: r.error } };
    }
    if (op === "run") {
      const r = getSnippet(params.name);
      if (!r.ok) return { ok: false, success: false, domain: "Code", action: "snippet", error: { code: "NOT_FOUND", message: r.error } };
      return runCodeMode(plusKernel, { ...params, code: r.snippet.code }, ctx);
    }
    return { ok: false, success: false, domain: "Code", action: "snippet", error: { code: "INVALID_ARGUMENT", message: `op desconocida '${op}'. Usa: save, list, get, run, delete.` } };
  } catch (e) {
    return { ok: false, success: false, domain: "Code", action: "snippet", error: { code: "SNIPPET_ERROR", message: e?.message || String(e) } };
  }
}

