/**
 * ZALVRYX PLUS v7.0 — CLOUDFLARE CODE MODE ENGINE (HARDENED REALM)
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
} from "./file-edit-helpers.mjs";
import { RiskLevel } from "../../host/src/contracts.mjs";
import { blenderFromImage, blenderInspect, blenderExport, blenderPreview } from "./blender-pro.mjs";
import { SessionStore } from "./session-store.mjs";
import { workspaceBootstrap, filesReadBatch } from "./workspace-bootstrap.mjs";

function appendSandboxHint(rawMsg) {
  const s = String(rawMsg || "");
  if (/setTimeout is not defined|setInterval is not defined/.test(s)) {
    return `${s} — usa \`await sleep(ms)\` (helper seguro del sandbox, sin PowerShell).`;
  }
  if (/fetch is not defined/.test(s)) {
    return `${s} — usa \`zalvryx.Web.*\` o \`browser.*\` dentro del sandbox.`;
  }
  if (/require is not defined/.test(s)) {
    return `${s} — no hay require() en el sandbox; usa \`files.*\`, \`sh()\`, \`desktop.*\`, \`browser.*\` o \`zalvryx.<Dominio>.<accion>()\`.`;
  }
  if (/\bfs is not defined/.test(s)) {
    return `${s} — usa \`files.read/write/list/exists/readLines/patch/editLines/insertLines/deleteLines/diff/grep\`.`;
  }
  if (/\b(process|child_process) is not defined/.test(s)) {
    return `${s} — usa \`sh("comando")\` o \`zalvryx.System.*\`.`;
  }
  return s;
}

function levenshtein(a, b) {
  const s = String(a || "").toLowerCase();
  const t = String(b || "").toLowerCase();
  const m = s.length;
  const n = t.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: m + 1 }, (_, i) => i);
  for (let j = 1; j <= n; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= m; i++) {
      const tmp = dp[i];
      dp[i] = s[i - 1] === t[j - 1] ? prev : 1 + Math.min(prev, dp[i], dp[i - 1]);
      prev = tmp;
    }
  }
  return dp[m];
}

function suggestClosest(needle, candidates, maxResults = 3) {
  return [...candidates]
    .map((c) => ({ c, d: levenshtein(needle, c) }))
    .sort((x, y) => x.d - y.d)
    .slice(0, maxResults)
    .filter((x) => x.d <= Math.max(4, Math.floor(String(needle).length * 0.7)))
    .map((x) => x.c);
}

function shapeOutput(value, maxChars = 16000) {
  const redacted = redactData(value === undefined ? null : value);
  const raw = JSON.stringify(redacted);
  if (!raw || raw.length <= maxChars) {
    // Normalize VM-realm arrays/objects to plain host-realm prototypes safely
    const hostNormalized = raw ? JSON.parse(raw) : null;
    return { shaped: hostNormalized, truncated: false, output_chars: raw ? raw.length : 4 };
  }
  const preview = raw.slice(0, Math.max(256, maxChars - 280));
  const summary = Array.isArray(redacted)
    ? { root_type: "array", length: redacted.length }
    : redacted && typeof redacted === "object"
    ? { root_type: "object", keys: Object.keys(redacted).slice(0, 20) }
    : { root_type: typeof redacted };
  return {
    shaped: {
      _truncated: true,
      original_chars: raw.length,
      max_output_chars: maxChars,
      summary,
      preview,
      hint: "Usa filtros más específicos, compact: true o devuelve solo los campos necesarios para ahorrar tokens.",
    },
    truncated: true,
    output_chars: maxChars,
  };
}

function extractUserLine(err, headerLines = 2) {
  const stack = String(err?.stack || "");
  const m = stack.match(/zalvryx-code-mode\.mjs:(\d+)(?::(\d+))?/);
  if (!m) return null;
  const line = Math.max(1, Number(m[1]) - headerLines);
  return { line, column: m[2] ? Number(m[2]) : null };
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
  const sessionId = params.session_id ? String(params.session_id).trim() : null;
  const ephemeralStore = sessionId ? null : new SessionStore({ ttlMs: 60_000, maxSessions: 1 });
  const activeSessionStore = sessionId ? plusKernel.sessionStore : ephemeralStore;
  const effectiveSessionId = sessionId || "__ephemeral_turn__";

  const logs = [];
  const collectedImages = [];
  const seenImageKeys = new Set();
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

  const MAX_IMAGES_PER_EXEC = 4;
  const MAX_IMAGE_SCAN_DEPTH = 8;

  function normalizeImageKey(img) {
    if (typeof img?.path === "string" && img.path.trim()) {
      const resolved = path.resolve(img.path.trim());
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    }
    if (typeof img?.data === "string" && img.data.length > 0) {
      return `b64:${img.data.length}:${img.data.slice(0, 64)}`;
    }
    return "";
  }

  function extractAndStripMcpImages(value, { collect = true, depth = 0, seen = new WeakSet() } = {}) {
    if (!value || typeof value !== "object") return value;
    if (depth > MAX_IMAGE_SCAN_DEPTH) return value;
    if (seen.has(value)) return value;
    seen.add(value);

    if (Array.isArray(value)) {
      let mutated = false;
      const out = value.map((item) => {
        const next = extractAndStripMcpImages(item, { collect, depth: depth + 1, seen });
        if (next !== item) mutated = true;
        return next;
      });
      return mutated ? out : value;
    }

    let mutated = false;
    const hasImages = Object.prototype.hasOwnProperty.call(value, "_mcp_images");
    if (hasImages) {
      mutated = true;
      if (collect && Array.isArray(value._mcp_images)) {
        for (const img of value._mcp_images) {
          if (collectedImages.length >= MAX_IMAGES_PER_EXEC) break;
          if (!img || typeof img !== "object") continue;
          const key = normalizeImageKey(img);
          if (!key || seenImageKeys.has(key)) continue;
          seenImageKeys.add(key);
          collectedImages.push(img);
        }
      }
    }

    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "_mcp_images") continue;
      const next = extractAndStripMcpImages(v, { collect, depth: depth + 1, seen });
      if (next !== v) mutated = true;
      out[k] = next;
    }
    return mutated ? out : value;
  }

  function collectImagesFromEnvelope(res) {
    return extractAndStripMcpImages(res, { collect: true });
  }

  // Isolated VM Context with codeGeneration disabled (blocks eval / new Function inside VM)
  const context = vm.createContext(Object.create(null), {
    name: "ZalvryxCodeModeRealm",
    codeGeneration: { strings: false, wasm: false },
  });

  function deliverInVm(fn, arg) {
    if (aborted) return;
    context.__z_fn = fn;
    context.__z_arg = arg;
    try {
      new vm.Script("try { __z_fn(__z_arg); } finally { __z_fn = undefined; __z_arg = undefined; }")
        .runInContext(context, { timeout: syncTimeout });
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
      if (kind === "zalvryx" || kind === "plugin") {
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
        const subHud = detectHudForSubAction({ kind: "zalvryx", domain: domainName, action: actionName, args: parsedArgs, isRemote: Boolean(execCtx?.isRemote) });
        notifyHudStateBestEffort("thinking", subHud.label, {
          isRemote: Boolean(execCtx?.isRemote),
          icon: subHud.icon,
          pillHidden: false,
          stayStandby: Boolean(execCtx?.isRemote),
          standbyMs: execCtx?.isRemote ? 60000 : 0,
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

      if (kind === "desktop") {
        const method = String(arg1 || "");
        const dHud = detectHudForSubAction({ kind: "desktop", domain: "Workspace", action: method, args: parsedArgs, isRemote: Boolean(execCtx?.isRemote) });
        // Transparent auto-start of Pulse X daemon before any desktop/pulse action
        if (method !== "stop") {
          await ensurePulseXService();
          notifyHudStateBestEffort("thinking", dHud.label, {
            isRemote: Boolean(execCtx?.isRemote),
            icon: dHud.icon,
            pillHidden: false,
            stayStandby: Boolean(execCtx?.isRemote),
            standbyMs: execCtx?.isRemote ? 60000 : 0,
          }).catch(() => {});
        }
        let res;
        if (method === "status") res = await plusKernel.execute("Workspace", { action: "pulse_service", args: { mode: "status", auto_start: true } }, execCtx);
        else if (method === "windows") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "windows", title_filter: parsedArgs.titleFilter || "" } }, execCtx);
        else if (method === "launch") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "launch", ...parsedArgs } }, execCtx);
        else if (method === "focus") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "focus", ...parsedArgs } }, execCtx);
        else if (method === "close") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "close", ...parsedArgs } }, execCtx);
        else if (method === "captureScreen") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "capture", ...parsedArgs } }, execCtx);
        else if (method === "viewImage" || method === "inspectImage") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "image", ...parsedArgs } }, execCtx);
        else if (method === "ocr") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "ocr", compact: true, include_text: true, ...parsedArgs } }, execCtx);
        else if (method === "scanRegions") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "scan_regions", ...parsedArgs } }, execCtx);
        else if (method === "watch") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "burst", ...parsedArgs } }, execCtx);
        else if (method === "see") {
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
          icon: bHud.icon,
          pillHidden: false,
          stayStandby: Boolean(execCtx?.isRemote),
          standbyMs: execCtx?.isRemote ? 60000 : 0,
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
            icon: sHud.icon,
            pillHidden: false,
            stayStandby: Boolean(execCtx?.isRemote),
            standbyMs: execCtx?.isRemote ? 60000 : 0,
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
            ({ signal }) => plusKernel.execute("Terminal", { action: "run", ...parsedArgs }, { ...execCtx, signal }),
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
        } else if (name === "blender.status") {
          res = await plusKernel.execute("Blender", { action: "status", args: parsedArgs }, execCtx);
        } else if (name === "blender.run") {
          res = await plusKernel.execute("Blender", { action: "run_python", args: parsedArgs }, execCtx);
        } else if (name === "blender.fromImage") {
          res = await plusKernel._runWithSecurity("Blender", "image_to_3d", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => blenderFromImage(parsedArgs, execCtx), execCtx);
        } else if (name === "blender.inspect") {
          res = await plusKernel._runWithSecurity("Blender", "inspect", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => blenderInspect(parsedArgs, execCtx), execCtx);
        } else if (name === "blender.export") {
          res = await plusKernel._runWithSecurity("Blender", "export", RiskLevel.WRITE, parsedArgs, execCtx?.hostMeta || {}, async () => blenderExport(parsedArgs, execCtx), execCtx);
        } else if (name === "blender.preview") {
          res = await plusKernel._runWithSecurity("Blender", "preview", RiskLevel.READ, parsedArgs, execCtx?.hostMeta || {}, async () => blenderPreview(parsedArgs, execCtx), execCtx);
        } else if (name === "help") {
          res = await plusKernel.execute("Code", { action: "search", args: parsedArgs }, execCtx);
        } else if (name === "snippets") {
          res = await plusKernel.execute("Code", { action: "snippet", args: parsedArgs }, execCtx);
        } else {
          const knownShortcuts = [
            "files.read", "files.write", "files.list", "files.exists", "files.readLines", "files.patch",
            "files.multiPatch", "files.editLines", "files.insertLines", "files.deleteLines", "files.diff",
            "files.grep", "files.tree", "files.outline", "files.readSymbol", "files.checkSyntax", "files.undoLast",
            "blender.status", "blender.run", "blender.fromImage", "blender.inspect", "blender.export", "blender.preview", "help", "snippets",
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

  // Construct SDK, Proxy, Promise, Error, and JSON.parse 100% INSIDE the VM realm
  const vmPrefix = `(function(__bridgeCall, __hostLog) {
    const _Promise = Promise;
    const _Error = Error;
    const _parse = JSON.parse;
    const _stringify = JSON.stringify;
    const _Proxy = Proxy;
    const _Set = Set;

    function invoke(kind, a, b, payload) {
      return new _Promise((resolve, reject) => {
        __bridgeCall(
          kind,
          String(a ?? ""),
          String(b ?? ""),
          payload === undefined ? "{}" : _stringify(payload),
          (jsonStr) => {
            try { resolve(_parse(jsonStr)); } catch (e) { reject(new _Error(String(e))); }
          },
          (errStr) => reject(new _Error(String(errStr)))
        );
      });
    }
    function invokeInternal(kind, a, b, payload) {
      return invoke("internal:" + kind, a, b, payload);
    }

    const zalvryx = new _Proxy({}, {
      get(_t, dom) {
        const d = String(dom);
        return new _Proxy({}, {
          get(_t2, act) {
            const a = String(act);
            return (args = {}) => invoke("zalvryx", d, a, args);
          }
        });
      }
    });

    const plugins = new _Proxy({}, {
      get(_t, plugName) {
        const p = String(plugName);
        return new _Proxy({}, {
          get(_t2, act) {
            const a = String(act);
            return (args = {}) => invoke("plugin", p, a, args);
          }
        });
      }
    });

    const _mouseArgs = (op, x, y, opts) => {
      const extra = (o) => (o && typeof o === "object" && !Array.isArray(o) ? o : {});
      if (x === undefined || x === null) return { op, ...extra(y), ...extra(opts) };
      if (typeof x === "object") return { op, ...extra(x), ...extra(y) };
      if (typeof x === "string") return { op, button: x, ...extra(y) };
      if (typeof x === "number" && typeof y === "number") return { op, x, y, ...extra(opts) };
      throw new _Error("desktop.mouse." + op + ": firma inválida. Usa (x, y, opts?) | (opts?) usando el cursor actual | ('left'|'right'|'middle', opts?).");
    };
    const desktop = {
      status: () => invoke("desktop", "status", "", {}),
      windows: (titleFilter = "") => invoke("desktop", "windows", "", { titleFilter }),
      launch: (exe, opts = {}) => invoke("desktop", "launch", "", { exe, ...opts }),
      focus: (selector, opts = {}) => invoke("desktop", "focus", "", typeof selector === "number" ? { hwnd: selector, ...opts } : typeof selector === "string" ? { window_title: selector, ...opts } : { ...(selector || {}), ...opts }),
      close: (selector, opts = {}) => invoke("desktop", "close", "", typeof selector === "number" ? { hwnd: selector, ...opts } : typeof selector === "string" ? { window_title: selector, ...opts } : { ...(selector || {}), ...opts }),
      captureScreen: (opts = {}) => invoke("desktop", "captureScreen", "", opts),
      viewImage: (p, opts = {}) => invoke("desktop", "viewImage", "", typeof p === "string" ? { path: p, ...(opts || {}) } : (p || {})),
      inspectImage: (p, opts = {}) => invoke("desktop", "viewImage", "", typeof p === "string" ? { path: p, ...(opts || {}) } : (p || {})),
      ocr: (opts = {}) => invoke("desktop", "ocr", "", typeof opts === "string" ? { window_title: opts } : (opts || {})),
      scanRegions: (opts = {}) => invoke("desktop", "scanRegions", "", typeof opts === "string" ? { preset: opts } : (opts || {})),
      see: (opts = {}) => invoke("desktop", "see", "", typeof opts === "string" ? { window_title: opts } : (opts || {})),
      pastePrompt: (opts = {}) => invoke("desktop", "pastePrompt", "", typeof opts === "string" ? { text: opts } : (opts || {})),
      typeInstant: (textOrOpts, opts = {}) => invoke("desktop", "typeInstant", "", typeof textOrOpts === "string" ? { text: textOrOpts, ...(opts || {}) } : (textOrOpts || {})),
      sendKeys: (keys, opts = {}) => invoke("desktop", "sendKeys", "", { keys, ...(opts || {}) }),
      hotkey: (keys, opts = {}) => invoke("desktop", "sendKeys", "", { keys, ...(opts || {}) }),
      clickText: (text, opts = {}) => invoke("desktop", "clickText", "", typeof text === "string" ? { text, ...(opts || {}) } : (text || {})),
      findTarget: (query, opts = {}) => invoke("desktop", "findTarget", "", typeof query === "string" ? { query, ...(opts || {}) } : (query || {})),
      mouse: {
        pos: (opts = {}) => invoke("desktop", "mouse", "", { op: "cursor_position", ...(opts || {}) }),
        position: (opts = {}) => invoke("desktop", "mouse", "", { op: "cursor_position", ...(opts || {}) }),
        move: (x, y, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_move", x, y, ...(opts || {}) }),
        moveRelative: (dx, dy, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_move_relative", dx, dy, ...(opts || {}) }),
        click: (x, y, opts = {}) => invoke("desktop", "mouse", "", _mouseArgs("click", x, y, opts)),
        doubleClick: (x, y, opts = {}) => invoke("desktop", "mouse", "", _mouseArgs("double_click", x, y, opts)),
        rightClick: (x, y, opts = {}) => invoke("desktop", "mouse", "", _mouseArgs("right_click", x, y, opts)),
        middleClick: (x, y, opts = {}) => invoke("desktop", "mouse", "", _mouseArgs("middle_click", x, y, opts)),
        down: (button = "left", x, y, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_down", button, ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}), ...(opts || {}) }),
        up: (button = "left", x, y, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_up", button, ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}), ...(opts || {}) }),
        drag: (fromX, fromY, toX, toY, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_drag", from_x: fromX, from_y: fromY, to_x: toX, to_y: toY, ...(opts || {}) }),
        hold: (opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_hold", ...(opts || {}) }),
        wheel: (delta = -360, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_wheel", delta, ...(opts || {}) }),
      },
      keys: {
        hold: (key, opts = {}) => invoke("desktop", "keys", "", typeof key === "string" ? { op: "key_hold", key, ...(opts || {}) } : { op: "key_hold", ...(key || {}) }),
        cancelHolds: (holdId) => invoke("desktop", "keys", "", { op: "hold_cancel", ...(holdId ? { hold_id: holdId } : {}) }),
        status: () => invoke("desktop", "keys", "", { op: "hold_status" }),
      },
      camera: {
        rotate: (dx, dy, opts = {}) => invoke("desktop", "mouse", "", { op: "camera_rotate", dx, dy, ...(opts || {}) }),
      },
      game: {
        click: (x, y, opts = {}) => {
          const base = _mouseArgs("click", x, y, opts);
          return invoke("desktop", "mouse", "", { mode: "game", physical: true, focus: true, raw_input: true, hold_ms: 115, settle_ms: 28, ...base });
        },
        place: async (opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const holdMs = Math.max(40, Math.min(1000, Number(o.hold_ms || 120)));
          const button = o.button || "right";
          const winFilter = { ...(o.window_title ? { window_title: o.window_title } : {}), ...(o.hwnd ? { hwnd: o.hwnd } : {}) };
          const coords = {};
          if (o.x !== undefined) coords.x = o.x;
          if (o.y !== undefined) coords.y = o.y;
          const capMode = o.capture_mode || "auto";
          let beforeHud = null;
          let beforeTarget = null;
          if (o.verify_target_change) {
            beforeHud = await invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, capture_mode: capMode, ...winFilter });
            beforeTarget = beforeHud?.parsed?.target_block ?? null;
          }
          await invoke("desktop", "mouse", "", { op: "mouse_down", button, mode: "game", physical: true, focus: true, ...coords, ...winFilter });
          try {
            await sleep(holdMs);
          } finally {
            await invokeInternal("desktop", "mouse", "", { op: "mouse_up", button, mode: "game", physical: true, ...winFilter });
          }
          if (o.verify_target_change) {
            await sleep(Math.max(40, Number(o.settle_ms || 90)));
            const afterHud = await invokeInternal("desktop", "scanRegions", "", {
              preset: "minecraft_f3",
              ocr: true,
              capture_mode: capMode,
              ...(o.capture_after || o.include_image ? { include_image: true } : {}),
              ...winFilter,
            });
            const afterTarget = afterHud?.parsed?.target_block ?? null;
            const bKey = beforeTarget ? _stringify(beforeTarget) : "";
            const aKey = afterTarget ? _stringify(afterTarget) : "";
            const changed = bKey !== aKey && (Boolean(beforeTarget) || Boolean(afterTarget));
            let reason_hint = null;
            if (!changed) {
              if (afterHud?.parsed?.paused) reason_hint = "paused";
              else if (afterHud?.parsed?.gui_open) reason_hint = "gui_open";
              else if (!beforeTarget && !afterTarget) reason_hint = "no_target_in_reach";
              else reason_hint = "same_block";
            }
            return {
              ok: true,
              hold_ms: holdMs,
              button,
              target_before: beforeTarget,
              target_after: afterTarget,
              target_changed: changed,
              ...(reason_hint ? { reason_hint } : {}),
              capture_mode_used: afterHud?.capture_mode_used || afterHud?.capture_mode || null,
            };
          }
          return { ok: true, hold_ms: holdMs, button };
        },
        holdKey: (key, durationMs = 1000, opts = {}) => invoke("desktop", "keys", "", { op: "key_hold", key, duration_ms: durationMs, mode: "game", ...(opts || {}) }),
        press: (key, holdMs = 100, opts = {}) => invoke("desktop", "keys", "", { op: "key_hold", key: String(key || ""), duration_ms: Math.max(20, Number(holdMs) || 100), mode: "game", ...(opts || {}) }),
        mine: async (ms = 800, opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const button = o.button || "left";
          const coords = {};
          if (o.x !== undefined) coords.x = o.x;
          if (o.y !== undefined) coords.y = o.y;
          const dur = Math.max(40, Number(ms) || 800);
          await invoke("desktop", "mouse", "", { op: "mouse_down", button, mode: "game", physical: true, focus: true, ...coords, ...o });
          try {
            await sleep(dur);
          } finally {
            await invokeInternal("desktop", "mouse", "", { op: "mouse_up", button, mode: "game", physical: true, ...o });
          }
          return { ok: true, mined_ms: dur, button };
        },
        clearAndType: async (text, opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          await invoke("desktop", "sendKeys", "", { keys: ["ctrl+a", "backspace"], physical: true, mode: "game", ...o });
          return invokeInternal("desktop", "typeInstant", "", { text: String(text ?? ""), ...o });
        },
        hudRead: (opts = {}) => invoke("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, capture_mode: "auto", ...(opts || {}) }),
        scanRegions: (opts = {}) => invoke("desktop", "scanRegions", "", typeof opts === "string" ? { preset: opts, capture_mode: "auto" } : { capture_mode: "auto", ...(opts || {}) }),
        turnTo: async (opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const hasYaw = o.yaw !== undefined && o.yaw !== null;
          const hasPitch = o.pitch !== undefined && o.pitch !== null;
          const tol = Math.max(0.5, Number(o.tolerance_deg || 1.5));
          const maxIters = Math.max(1, Math.min(8, Number(o.max_iters || 5)));
          const dxPer90 = Number(o.dx_per_90 || 540);
          const dyPer90 = Number(o.dy_per_90 || dxPer90);
          const winFilter = { ...(o.window_title ? { window_title: o.window_title } : {}), ...(o.hwnd ? { hwnd: o.hwnd } : {}) };
          const wrap180 = (a) => {
            let d = ((a + 180) % 360 + 360) % 360 - 180;
            return d;
          };
          let lastFacing = null;
          let iters = 0;
          for (let i = 0; i < maxIters; i++) {
            iters = i + 1;
            const hud = await invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, capture_mode: o.capture_mode || "auto", ...winFilter });
            lastFacing = hud?.parsed?.facing || null;
            if (!lastFacing || (lastFacing.yaw === null && lastFacing.pitch === null)) break;
            const errYaw = hasYaw && lastFacing.yaw !== null ? wrap180(Number(o.yaw) - lastFacing.yaw) : 0;
            const errPitch = hasPitch && lastFacing.pitch !== null ? (Number(o.pitch) - lastFacing.pitch) : 0;
            if (Math.abs(errYaw) <= tol && Math.abs(errPitch) <= tol) {
              return { ok: true, converged: true, iterations: iters, facing: lastFacing, err_yaw: errYaw, err_pitch: errPitch };
            }
            const dx = Math.round((errYaw / 90) * dxPer90);
            const dy = Math.round((errPitch / 90) * dyPer90);
            if (dx === 0 && dy === 0) break;
            await invokeInternal("desktop", "mouse", "", { op: "camera_rotate", dx, dy, right_hold: Boolean(o.right_hold), mode: "game", steps: 8, duration_ms: 120 });
            await sleep(Math.max(40, Number(o.settle_ms || 90)));
          }
          return { ok: true, converged: false, iterations: iters, facing: lastFacing };
        },
        turnDeg: async (deg = 90, opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const dxPer90 = Number(o.dx_per_90 || 540);
          const dx = Math.round((Number(deg) / 90) * dxPer90);
          const winFilter = { ...(o.window_title ? { window_title: o.window_title } : {}), ...(o.hwnd ? { hwnd: o.hwnd } : {}) };
          if (o.closed_loop !== false) {
            const before = await invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, capture_mode: o.capture_mode || "auto", ...winFilter });
            const startYaw = before?.parsed?.facing?.yaw;
            if (startYaw !== null && startYaw !== undefined) {
              const targetYaw = ((startYaw + Number(deg) + 180) % 360 + 360) % 360 - 180;
              await invoke("desktop", "mouse", "", { op: "camera_rotate", dx, dy: Number(o.dy || 0), right_hold: Boolean(o.right_hold), mode: "game", steps: Math.max(4, Math.min(40, Number(o.steps || 12))), duration_ms: Math.max(40, Math.min(1200, Number(o.duration_ms || 180))) });
              await sleep(Math.max(40, Number(o.settle_ms || 90)));
              const after = await invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, capture_mode: o.capture_mode || "auto", ...winFilter });
              const endYaw = after?.parsed?.facing?.yaw;
              if (endYaw !== null && endYaw !== undefined) {
                const err = ((targetYaw - endYaw + 180) % 360 + 360) % 360 - 180;
                if (Math.abs(err) > Number(o.tolerance_deg || 2.0)) {
                  const corrDx = Math.round((err / 90) * dxPer90);
                  await invokeInternal("desktop", "mouse", "", { op: "camera_rotate", dx: corrDx, dy: 0, right_hold: Boolean(o.right_hold), mode: "game", steps: 6, duration_ms: 90 });
                }
              }
              return { ok: true, deg: Number(deg), start_yaw: startYaw, target_yaw: targetYaw, end_yaw: endYaw ?? null, closed_loop: true };
            }
          }
          return invoke("desktop", "mouse", "", {
            op: "camera_rotate",
            dx,
            dy: Number(o.dy || 0),
            right_hold: Boolean(o.right_hold),
            mode: "game",
            steps: Math.max(4, Math.min(40, Number(o.steps || 12))),
            duration_ms: Math.max(40, Math.min(1200, Number(o.duration_ms || 180))),
          });
        },
        scanGrid: async (opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const x0 = Number(o.x0 || 0);
          const y0 = Number(o.y0 || 0);
          const cols = Math.max(1, Math.min(12, Number(o.cols || 9)));
          const rows = Math.max(1, Math.min(8, Number(o.rows || 1)));
          const cellW = Math.max(8, Number(o.cell_w || 36));
          const cellH = Math.max(8, Number(o.cell_h || 36));
          const settleMs = Math.max(30, Math.min(600, Number(o.settle_ms || 75)));
          const hideF3 = Boolean(o.hide_f3);
          const readTooltips = Boolean(o.read_tooltips);
          const winFilter = { ...(o.window_title ? { window_title: o.window_title } : {}), ...(o.hwnd ? { hwnd: o.hwnd } : {}) };
          if (hideF3) {
            await invokeInternal("desktop", "keys", "", { op: "key_hold", key: "F3", duration_ms: 120, mode: "game", ...winFilter });
            await sleep(90);
          }
          try {
            // 1 single in-memory capture counts as ONLY 1 user call!
            const gridRes = await invoke("desktop", "scanRegions", "", {
              ocr: false,
              capture_mode: o.capture_mode || "auto",
              grid: { x0, y0, cols, rows, cell_w: cellW, cell_h: cellH },
              ...winFilter,
            });
            const cells = Array.isArray(gridRes?.cells) ? gridRes.cells : [];
            if (!readTooltips) {
              return { ok: true, single_capture: true, rows, cols, hide_f3: hideF3, capture_mode_used: gridRes?.capture_mode_used || gridRes?.capture_mode || null, cells };
            }

            // Optional tooltip pass using internal calls (does NOT burn user max_calls)
            const splitLines = (res) => {
              const raw = typeof res?.text === "string" && res.text
                ? res.text
                : Array.isArray(res?.lines)
                ? res.lines.map((l) => l?.text || "").join("\\n")
                : "";
              return raw.split(/\\r?\\n/).map((s) => s.trim()).filter((s) => s.length >= 2);
            };
            await invokeInternal("desktop", "mouse", "", { op: "mouse_move", x: Math.max(8, x0 - 48), y: Math.max(8, y0 - 48), physical: true, mode: "game", ...winFilter });
            await sleep(settleMs);
            const baseOcr = await invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, capture_mode: o.capture_mode || "auto", ...winFilter });
            const baseLines = new _Set(splitLines(baseOcr));

            const out = [];
            for (const c of cells) {
              if (!c.likely_occupied && !o.read_empty) {
                out.push({ ...c, text: "" });
                continue;
              }
              await invokeInternal("desktop", "mouse", "", { op: "mouse_move", x: c.x, y: c.y, physical: true, mode: "game", ...winFilter });
              await sleep(settleMs);
              const cellOcr = await invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, capture_mode: o.capture_mode || "auto", ...winFilter });
              const diffLines = splitLines(cellOcr).filter((ln) => !baseLines.has(ln));
              out.push({ ...c, text: diffLines.join(" | ") });
            }
            return { ok: true, single_capture: false, read_tooltips: true, rows, cols, hide_f3: hideF3, cells: out };
          } finally {
            if (hideF3) {
              await invokeInternal("desktop", "keys", "", { op: "key_hold", key: "F3", duration_ms: 120, mode: "game", ...winFilter });
            }
          }
        },
        scan360: async (opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const steps = Math.max(2, Math.min(8, Number(o.steps || 4)));
          const dx = Number(o.dx_per_step || 540);
          const wantOcr = o.ocr !== false;
          const includeImg = Boolean(o.include_image);
          const scans = [];
          for (let i = 0; i < steps; i++) {
            const s = await (i === 0 ? invoke : invokeInternal)("desktop", "scanRegions", "", {
              preset: o.preset || "minecraft_f3",
              ocr: wantOcr,
              capture_mode: o.capture_mode || "auto",
              ...(includeImg ? { include_image: true } : {}),
              ...(o.window_title ? { window_title: o.window_title } : {}),
              ...(o.hwnd ? { hwnd: o.hwnd } : {}),
            });
            const p = s?.parsed || {};
            const ocrText =
              typeof s?.ocr_text === "string" && s.ocr_text
                ? s.ocr_text
                : [s?.regions?.f3_left?.ocr_text, s?.regions?.f3_right?.ocr_text].filter(Boolean).join("\\n");
            scans.push({
              step: i,
              facing: p.facing || null,
              xyz: p.xyz || null,
              target_block: p.target_block || null,
              client_light: p.client_light || null,
              avg_lum: s?.full?.avg_lum ?? null,
              day_phase: s?.full?.day_phase ?? null,
              day_phase_source: s?.day_phase_source || null,
              paused: Boolean(p.paused),
              gui_open: p.gui_open || null,
              capture_mode_used: s?.capture_mode_used || s?.capture_mode || null,
              ocr_text: ocrText,
            });
            if (i < steps - 1) {
              await invokeInternal("desktop", "mouse", "", {
                op: "camera_rotate",
                dx,
                dy: 0,
                right_hold: Boolean(o.right_hold),
                mode: "game",
                steps: Number(o.rotate_steps || 12),
                duration_ms: Number(o.rotate_ms || 180),
              });
              await sleep(Math.max(50, Number(o.settle_ms || 120)));
            }
          }
          return { ok: true, steps, dx_per_step: dx, scans };
        },
        rotateCamera: (dx, dy, opts = {}) => invoke("desktop", "mouse", "", { op: "camera_rotate", dx, dy, right_hold: true, mode: "game", ...(opts || {}) }),
        sequence: (steps = [], opts = {}) => {
          const list = Array.isArray(steps) ? steps : [];
          const normalized = [];
          for (const st of list) {
            if (!st || typeof st !== "object") continue;
            normalized.push({ mode: "game", physical: true, raw_input: true, hold_ms: 64, settle_ms: 26, ...st });
            if (Number(st.delay_ms) > 0) normalized.push({ op: "wait", ms: Number(st.delay_ms) });
          }
          return invoke("shortcut", "pulse", "", { steps: normalized, task_label: opts?.task_label || "Control de juego", hud: opts?.hud !== false, ...(opts || {}) });
        },
      },
      record: (opts = {}) => invoke("desktop", "record", "", typeof opts === "string" ? { op: opts } : (opts || {})),
      watch: (opts = {}) => invoke("desktop", "watch", "", opts || {}),
      window: (selector) => {
        const base = typeof selector === "number" ? { hwnd: selector } : typeof selector === "string" ? { window_title: selector } : { ...(selector || {}) };
        const winCall = (op, opts = {}) => invoke("desktop", "window_op", "", { op, base, opts });
        return {
          snapshot: (opts = {}) => winCall("snapshot", opts),
          readText: () => winCall("readText", {}),
          capture: (opts = {}) => winCall("capture", opts),
          waitFor: (q, opts = {}) => winCall("waitFor", typeof q === "string" ? { query: q, ...opts } : { ...(q || {}), ...opts }),
          click: (target, opts = {}) => winCall("click", typeof target === "string" && target.startsWith("@") ? { ref: target, ...opts } : typeof target === "string" ? { target, ...opts } : { ...(target || {}), ...opts }),
          type: (targetOrText, maybeText, opts = {}) => winCall("type", maybeText === undefined ? { text: String(targetOrText), ...opts } : typeof targetOrText === "string" && targetOrText.startsWith("@") ? { ref: targetOrText, text: String(maybeText), ...opts } : { target: String(targetOrText), text: String(maybeText), ...opts }),
          hotkey: (keys, opts = {}) => winCall("hotkey", { keys, ...opts }),
          scroll: (delta = -360, opts = {}) => winCall("scroll", { delta, ...opts }),
          focus: (opts = {}) => invoke("desktop", "focus", "", { ...base, ...opts }),
          close: (opts = {}) => invoke("desktop", "close", "", { ...base, ...opts }),
        };
      }
    };

    const sh = (cmd, opts = {}) => invoke("shortcut", "sh", "", { command: String(cmd || ""), ...(opts || {}) });
    sh.exec = (bin, args = [], opts = {}) => invoke("shortcut", "sh.exec", "", { bin: String(bin || ""), args: Array.isArray(args) ? args : [], ...(opts || {}) });
    sh.bg = (cmd, opts = {}) => invoke("shortcut", "sh.bg", "", { command: String(cmd || ""), ...(opts || {}) });
    sh.pipeline = (steps, opts = {}) => invoke("shortcut", "sh.pipeline", "", { steps: Array.isArray(steps) ? steps : [], ...(opts || {}) });
    sh.git = (op, args = [], opts = {}) => sh.exec("git", [String(op || "status"), ...(Array.isArray(args) ? args : [])], opts);
    sh.closeSession = (session = "default") => invoke("shortcut", "sh.closeSession", "", session === true ? { all: true } : { session: String(session || "default") });
    sh.session = (name = "default") => {
      const sName = String(name || "default");
      return {
        name: sName,
        run: (cmd, opts = {}) => sh(cmd, { ...(opts || {}), session: sName }),
        close: () => sh.closeSession(sName),
      };
    };
    const workspace = {
      bootstrap: (p, opts = {}) => invoke("shortcut", "workspace.bootstrap", "", { ...(p ? { path: String(p) } : {}), ...(opts || {}) }),
    };
    const pulse = (stepsOrCode, opts = {}) => {
      const payload = Array.isArray(stepsOrCode)
        ? { steps: stepsOrCode, ...(opts || {}) }
        : typeof stepsOrCode === "string"
        ? { code: stepsOrCode, ...(opts || {}) }
        : { ...(stepsOrCode || {}), ...(opts || {}) };
      return invoke("shortcut", "pulse", "", payload);
    };
    const video = {
      direct: (timeline = {}) => invoke("shortcut", "video.direct", "", timeline || {}),
      run: (codeOrOpts, opts = {}) => invoke("shortcut", "video.run", "", typeof codeOrOpts === "string" ? { code: codeOrOpts, ...(opts || {}) } : { ...(codeOrOpts || {}), ...(opts || {}) }),
      voice: (opts = {}) => invoke("shortcut", "video.voice", "", typeof opts === "string" ? { text: opts } : (opts || {})),
      pulseToCamera: (trace, opts = {}) => invoke("shortcut", "video.pulseToCamera", "", { trace, opts }),
      info: (url, opts = {}) => invoke("shortcut", "video.info", "", { url: String(url || ""), ...(opts || {}) }),
      download: (url, opts = {}) => invoke("shortcut", "video.download", "", { url: String(url || ""), ...(opts || {}) }),
      subtitles: (url, opts = {}) => invoke("shortcut", "video.subtitles", "", { url: String(url || ""), ...(opts || {}) }),
      inspect: (filePath, opts = {}) => invoke("shortcut", "video.inspect", "", { file_path: String(filePath || ""), ...(opts || {}) }),
    };
    const files = {
      read: (p, opts = {}) => invoke("shortcut", "files.read", "", { path: String(p || ""), ...(opts || {}) }),
      write: (p, content, opts = {}) => invoke("shortcut", "files.write", "", { path: String(p || ""), content: String(content ?? ""), ...(opts || {}) }),
      list: (p = ".", opts = {}) => invoke("shortcut", "files.list", "", { path: String(p || "."), ...(opts || {}) }),
      exists: (p) => invoke("shortcut", "files.exists", "", { path: String(p || "") }),
      viewImage: (p, opts = {}) => invoke("desktop", "viewImage", "", typeof p === "string" ? { path: p, ...(opts || {}) } : (p || {})),
      readLines: (p, startLine = 1, endLine) => invoke("shortcut", "files.readLines", "", { path: String(p || ""), start_line: startLine, ...(endLine !== undefined ? { end_line: endLine } : {}) }),
      readBatch: (requests, opts = {}) => invoke("shortcut", "files.readBatch", "", { requests: Array.isArray(requests) ? requests : [], ...(opts || {}) }),
      patch: (p, oldText, newText, opts = {}) => invoke("shortcut", "files.patch", "", { path: String(p || ""), old_text: String(oldText ?? ""), new_text: String(newText ?? ""), ...(opts || {}) }),
      editLines: (p, edits, opts = {}) => invoke("shortcut", "files.editLines", "", { path: String(p || ""), edits: Array.isArray(edits) ? edits : [], ...(opts || {}) }),
      insertLines: (p, line, content, opts = {}) => invoke("shortcut", "files.insertLines", "", { path: String(p || ""), line, content: String(content ?? ""), ...(opts || {}) }),
      deleteLines: (p, start, end, opts = {}) => invoke("shortcut", "files.deleteLines", "", { path: String(p || ""), start, ...(end !== undefined ? { end } : {}), ...(opts || {}) }),
      diff: (p, opts = {}) => invoke("shortcut", "files.diff", "", { path: String(p || ""), ...(opts || {}) }),
      grep: (p = ".", pattern = "", opts = {}) => invoke("shortcut", "files.grep", "", { path: String(p || "."), pattern: String(pattern || ""), ...(opts || {}) }),
      tree: (p = ".", opts = {}) => invoke("shortcut", "files.tree", "", { path: String(p || "."), ...(opts || {}) }),
      outline: (p) => invoke("shortcut", "files.outline", "", { path: String(p || "") }),
      readSymbol: (p, name, opts = {}) => invoke("shortcut", "files.readSymbol", "", { path: String(p || ""), name: String(name || ""), ...(opts || {}) }),
      multiPatch: (edits, opts = {}) => invoke("shortcut", "files.multiPatch", "", { edits: Array.isArray(edits) ? edits : [], ...(opts || {}) }),
      applyAndCheck: (edits, opts = {}) => invoke("shortcut", "files.applyAndCheck", "", { edits: Array.isArray(edits) ? edits : [], ...(opts || {}) }),
      findAndReplaceBatch: (dir, find, replace, opts = {}) => invoke("shortcut", "files.findAndReplaceBatch", "", { dir: String(dir || "."), find: String(find ?? ""), replace: String(replace ?? ""), ...(opts || {}) }),
      checkSyntax: (paths) => invoke("shortcut", "files.checkSyntax", "", { paths: Array.isArray(paths) ? paths : [String(paths || "")] }),
      undoLast: (p) => invoke("shortcut", "files.undoLast", "", p ? { path: String(p) } : {}),
    };
    const blender = {
      status: (opts = {}) => invoke("shortcut", "blender.status", "", opts || {}),
      run: (codeOrOpts, opts = {}) => invoke("shortcut", "blender.run", "", typeof codeOrOpts === "string" ? { code: codeOrOpts, script: codeOrOpts, ...(opts || {}) } : { ...(codeOrOpts || {}), ...(opts || {}) }),
      fromImage: (imagePath, opts = {}) => invoke("shortcut", "blender.fromImage", "", typeof imagePath === "string" ? { image_path: imagePath, ...(opts || {}) } : (imagePath || {})),
      inspect: (modelPath, opts = {}) => invoke("shortcut", "blender.inspect", "", typeof modelPath === "string" ? { model_path: modelPath, ...(opts || {}) } : (modelPath || {})),
      export: (modelPath, opts = {}) => invoke("shortcut", "blender.export", "", typeof modelPath === "string" ? { model_path: modelPath, ...(opts || {}) } : (modelPath || {})),
      preview: (modelPath, opts = {}) => invoke("shortcut", "blender.preview", "", typeof modelPath === "string" ? { model_path: modelPath, ...(opts || {}) } : (modelPath || {})),
    };
    const help = (query = "", opts = {}) => invoke("shortcut", "help", "", { query: String(query || ""), include_dts: true, ...(opts || {}) });
    const snippets = {
      run: (name, input = {}) => invoke("shortcut", "snippets", "", { op: "run", name: String(name || ""), ...(input || {}) }),
      list: () => invoke("shortcut", "snippets", "", { op: "list" }),
      get: (name) => invoke("shortcut", "snippets", "", { op: "get", name: String(name || "") }),
      save: (name, snippetCode, description = "") => invoke("shortcut", "snippets", "", { op: "save", name: String(name || ""), code: String(snippetCode || ""), description: String(description || "") }),
      delete: (name) => invoke("shortcut", "snippets", "", { op: "delete", name: String(name || "") }),
    };
    const jobs = {
      start: (domain, action, args = {}, label = "") => invoke("jobs", "start", "", { domain, action, args, label }),
      status: (id) => invoke("jobs", "status", "", { job_id: String(id || "") }),
      list: () => invoke("jobs", "list", "", {}),
      logs: (id, opts = {}) => invoke("jobs", "logs", "", { job_id: String(id || ""), ...(opts || {}) }),
      stop: (id) => invoke("jobs", "cancel", "", { job_id: String(id || "") }),
      cancel: (id) => invoke("jobs", "cancel", "", { job_id: String(id || "") }),
    };
    const docs = {
      read: (p, opts = {}) => invoke("shortcut", "files.read", "", { path: String(p || ""), ...(opts || {}) }),
      write: (p, opts = {}) => invoke("shortcut", "files.write", "", { path: String(p || ""), ...(opts || {}) }),
      wordRead: (p, opts = {}) => invoke("zalvryx", "Workspace", "word_read", { path: String(p || ""), ...(opts || {}) }),
      wordCreate: (p, opts = {}) => invoke("zalvryx", "Workspace", "word_create", { path: String(p || ""), ...(opts || {}) }),
      pdfRead: (p, opts = {}) => invoke("zalvryx", "Workspace", "pdf_read", { path: String(p || ""), ...(opts || {}) }),
      pdfCreate: (p, opts = {}) => invoke("zalvryx", "Workspace", "pdf_create", { path: String(p || ""), ...(opts || {}) }),
      excelRead: (p, opts = {}) => invoke("zalvryx", "Workspace", "excel_read", { path: String(p || ""), ...(opts || {}) }),
      excelWrite: (p, opts = {}) => invoke("zalvryx", "Workspace", "excel_write", { path: String(p || ""), ...(opts || {}) }),
      csv: (p, opts = {}) => invoke("zalvryx", "Workspace", "csv_read_write", { path: String(p || ""), ...(opts || {}) }),
    };
    const web = {
      testConnection: (opts = {}) => invoke("zalvryx", "Web", "test_connection", typeof opts === "string" ? { url: opts } : (opts || {})),
      httpGet: (url, opts = {}) => invoke("zalvryx", "Web", "http_request", { url: String(url || ""), method: "GET", ...(opts || {}) }),
      fetch: (url, opts = {}) => invoke("zalvryx", "Web", "http_request", { url: String(url || ""), ...(opts || {}) }),
      dnsResolve: (host) => invoke("zalvryx", "Web", "dns_resolve", { host: String(host || "") }),
    };
    const sys = {
      telemetry: () => invoke("zalvryx", "System", "get_telemetry", {}),
      processes: (opts = {}) => invoke("zalvryx", "System", "list_processes", opts || {}),
      clipboard: () => invoke("zalvryx", "System", "get_clipboard", {}),
      env: () => invoke("zalvryx", "System", "get_environment_info", {}),
      services: (opts = {}) => invoke("zalvryx", "System", "list_services", opts || {}),
    };
    const roblox = {
      status: () => invoke("zalvryx", "RobloxStudio", "Studio.get_studio_status", {}),
      execute: (code, opts = {}) => invoke("zalvryx", "RobloxStudio", "Luau.execute_luau", { code: String(code || ""), ...(opts || {}) }),
      listInstances: (opts = {}) => invoke("zalvryx", "RobloxStudio", "Instances.list_children", opts || {}),
      getScript: (opts = {}) => invoke("zalvryx", "RobloxStudio", "Scripts.read_script", opts || {}),
      setScript: (opts = {}) => invoke("zalvryx", "RobloxStudio", "Scripts.update_script", opts || {}),
      playtest: (opts = {}) => invoke("zalvryx", "RobloxStudio", "Playtest.run_playtest", opts || {}),
    };
    const audio = {
      sfx: (opts = {}) => invoke("zalvryx", "Video", "MusicStudio.generate_sfx", opts || {}),
      bgm: (opts = {}) => invoke("zalvryx", "Video", "MusicStudio.generate_music", opts || {}),
      mix: (opts = {}) => invoke("zalvryx", "Video", "VideoEditor.mix_audio", opts || {}),
      voice: (opts = {}) => video.voice(opts),
    };
    const music = audio;
    const state = {
      set: (key, value) => invoke("state", "set", "", { key: String(key ?? ""), value }),
      get: function(key, fallback) { return invoke("state", "get", "", { key: String(key ?? ""), hasFallback: arguments.length > 1, fallback }); },
      del: (key) => invoke("state", "del", "", { key: String(key ?? "") }),
      keys: () => invoke("state", "keys", "", {}),
      clear: () => invoke("state", "clear", "", {}),
      stats: () => invoke("state", "stats", "", {}),
    };
    const browser = {
      status: (opts = {}) => invoke("browser", "status", "", opts || {}),
      launch: (opts = {}) => invoke("browser", "launch", "", opts || {}),
      targets: (opts = {}) => invoke("browser", "targets", "", opts || {}),
      open: (opts = {}) => invoke("browser", "open", "", typeof opts === "string" ? { url: opts } : (opts || {})),
      dom: (opts = {}) => invoke("browser", "dom", "", opts || {}),
      click: (opts = {}) => invoke("browser", "click", "", typeof opts === "string" ? { selector: opts } : (opts || {})),
      fill: (opts = {}) => invoke("browser", "fill", "", opts || {}),
      eval: (opts = {}) => invoke("browser", "eval", "", typeof opts === "string" ? { expr: opts } : (opts || {})),
      screenshot: (opts = {}) => invoke("browser", "screenshot", "", opts || {}),
      closeTab: (targetId, opts = {}) => invoke("browser", "closeTab", "", typeof targetId === "string" ? { target_id: targetId, ...(opts || {}) } : (targetId || {})),
      stop: (opts = {}) => invoke("browser", "stop", "", opts || {}),
    };

    const console = {
      log: (...a) => __hostLog("log", a.map((x) => (typeof x === "string" ? x : _stringify(x))).join(" ")),
      warn: (...a) => __hostLog("warn", a.map((x) => (typeof x === "string" ? x : _stringify(x))).join(" ")),
      error: (...a) => __hostLog("error", a.map((x) => (typeof x === "string" ? x : _stringify(x))).join(" ")),
    };
    const sleep = (ms) => invoke("sleep", ms, "", {});
    const wait = sleep;
    const parallel = async (tasks, opts = {}) => {
      const list = Array.isArray(tasks) ? tasks : [];
      const limit = Math.min(Math.max(Number(opts?.concurrency || 6), 1), 16);
      const results = new Array(list.length);
      let idx = 0;
      const worker = async () => {
        while (idx < list.length) {
          const cur = idx++;
          const item = list[cur];
          results[cur] = typeof item === "function" ? await item() : await item;
        }
      };
      await Promise.all(Array.from({ length: Math.min(limit, list.length) }, () => worker()));
      return results;
    };
    const mapLimit = async (items, limit, fn) => {
      const list = Array.isArray(items) ? items : [];
      const cap = Math.min(Math.max(Number(limit || 4), 1), 16);
      const out = new Array(list.length);
      let idx = 0;
      const worker = async () => {
        while (idx < list.length) {
          const cur = idx++;
          out[cur] = await fn(list[cur], cur);
        }
      };
      await Promise.all(Array.from({ length: Math.min(cap, list.length) }, () => worker()));
      return out;
    };
    const retry = async (fn, opts = {}) => {
      const times = Math.min(Math.max(Number(opts?.times ?? 2), 1), 5);
      const delayMs = Math.min(Math.max(Number(opts?.delay_ms ?? 200), 0), 5000);
      let lastErr;
      for (let attempt = 1; attempt <= times; attempt++) {
        try { return await fn(attempt); }
        catch (err) {
          lastErr = err;
          if (attempt < times && delayMs > 0) await sleep(delayMs);
        }
      }
      throw lastErr;
    };
    const session = {};

    return async function runUserCode(zalvryx, z, desktop, console, sleep, wait, parallel, mapLimit, retry, session, sh, pulse, video, files, blender, help, snippets, jobs, state, browser, plugins, workspace, docs, web, sys, roblox, audio, music) {
      "use strict";\n`;
  const vmSuffix = `\n    }.bind(null, zalvryx, zalvryx, desktop, console, sleep, wait, parallel, mapLimit, retry, session, sh, pulse, video, files, blender, help, snippets, jobs, state, browser, plugins, workspace, docs, web, sys, roblox, audio, music);
  })`;
  const prefixLineCount = vmPrefix.split("\n").length - 1;

  const started = Date.now();
  try {
    const factoryScript = new vm.Script(
      `${vmPrefix}${code}${vmSuffix}`,
      { filename: "zalvryx-code-mode.mjs" }
    );

    const factoryFn = factoryScript.runInContext(context, { timeout: syncTimeout });
    context.__z_runner = factoryFn(bridgeCall, hostLog);
    const execPromise = new vm.Script("try { __z_runner(); } finally { __z_runner = undefined; }", {
      filename: "zalvryx-invoke.mjs",
    }).runInContext(context, { timeout: syncTimeout });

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
        ...(sessionId ? { session_id: sessionId } : {}),
      },
      data,
      error: null,
    };
  } catch (err) {
    aborted = true;
    const msg = appendSandboxHint(redactString(err?.message || String(err)));
    const loc = extractUserLine(err, prefixLineCount);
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
  const runOne = async (c, idx) => {
    const tool = c.tool || c.domain;
    const action = c.action || c.operation;
    const res = await plusKernel.execute(tool, { action, args: c.args || c.params || {} }, ctx);
    return { index: idx, tool, action, ok: res?.ok !== false, result: redactData(res) };
  };

  let results;
  if (parallel) {
    results = await Promise.all(calls.map((c, i) => runOne(c, i)));
  } else {
    results = [];
    for (let i = 0; i < calls.length; i++) {
      const r = await runOne(calls[i], i);
      results.push(r);
      if (!r.ok && params.stop_on_error) break;
    }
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
