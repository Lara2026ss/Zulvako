/**
 * ZALVRYX PLUS v7.0 — CLOUDFLARE CODE MODE ENGINE (HARDENED REALM)
 * - True Realm Barrier: host objects, Promises, and Errors NEVER cross into `node:vm`
 *   (all values cross as primitive JSON strings parsed by VM-intrinsic JSON.parse;
 *   async promises & Errors are constructed inside the VM realm).
 * - Hard synchronous CPU timeout + real async wall-clock watchdog.
 * - Call budget (`max_calls`), output shaping (`max_output_chars`), secret redaction (`redactData`),
 *   line-numbered error diagnostics, and Levenshtein `didYouMean` typo suggestions.
 */

import vm from "node:vm";
import { redactData, redactString } from "../../host/src/security/redactor.mjs";
import { searchCatalogDts, describeTargetsDts, validateActionArgs } from "./dts-generator.mjs";
import { saveSnippet, listSnippets, getSnippet, deleteSnippet } from "./snippet-store.mjs";
import { ensurePulseXService } from "./pulse-x-domain.mjs";
import { SessionStore } from "./session-store.mjs";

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
    return { shaped: redacted, truncated: false, output_chars: raw ? raw.length : 4 };
  }
  const preview = raw.slice(0, Math.max(256, maxChars - 220));
  return {
    shaped: {
      _truncated: true,
      original_chars: raw.length,
      max_output_chars: maxChars,
      preview,
      hint: "Usa filtros más específicos o devuelve solo los campos necesarios para ahorrar tokens.",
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
  const maxCalls = Math.min(Math.max(Number(params.max_calls || 50), 1), 200);
  const maxOutputChars = Math.min(Math.max(Number(params.max_output_chars || 16_000), 500), 64_000);
  const sessionId = params.session_id ? String(params.session_id).trim() : null;
  const ephemeralStore = sessionId ? null : new SessionStore({ ttlMs: 60_000, maxSessions: 1 });
  const activeSessionStore = sessionId ? plusKernel.sessionStore : ephemeralStore;
  const effectiveSessionId = sessionId || "__ephemeral_turn__";

  const logs = [];
  const collectedImages = [];
  const seenImageKeys = new Set();
  let callCount = 0;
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

  function stripImagesForVm(res) {
    if (!res || typeof res !== "object") return res;
    if (res.data && typeof res.data === "object" && "_mcp_images" in res.data) {
      const { _mcp_images, ...restData } = res.data;
      return { ...res, data: restData };
    }
    if ("_mcp_images" in res) {
      const { _mcp_images, ...rest } = res;
      return rest;
    }
    return res;
  }

  function collectImagesFromEnvelope(res) {
    const imgs = res?.data?._mcp_images || res?._mcp_images;
    if (!Array.isArray(imgs)) return res;
    for (const img of imgs) {
      if (!img || typeof img !== "object") continue;
      const key = img.path || (img.data ? img.data.slice(0, 64) : "");
      if (!key || seenImageKeys.has(key)) continue;
      seenImageKeys.add(key);
      collectedImages.push(img);
    }
    return stripImagesForVm(res);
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
      const ms = Math.min(Math.max(Number(arg1) || 0, 0), 10_000);
      const t = setTimeout(() => {
        activeTimers.delete(t);
        if (!aborted) deliverInVm(onResolve, "null");
      }, ms);
      t.unref?.();
      activeTimers.add(t);
      return;
    }

    callCount += 1;
    if (callCount > maxCalls) {
      deliverInVm(onReject, `CALL_BUDGET_EXCEEDED: se superó el límite de ${maxCalls} llamadas por ejecución.`);
      return;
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
        // Transparent auto-start of Pulse X daemon before any desktop/pulse action
        if (method !== "stop") {
          await ensurePulseXService();
        }
        let res;
        if (method === "status") res = await plusKernel.execute("Workspace", { action: "pulse_service", args: { mode: "status", auto_start: true } }, execCtx);
        else if (method === "windows") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "windows", title_filter: parsedArgs.titleFilter || "" } }, execCtx);
        else if (method === "launch") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "launch", ...parsedArgs } }, execCtx);
        else if (method === "close") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "close", ...parsedArgs } }, execCtx);
        else if (method === "captureScreen") res = await plusKernel.execute("Workspace", { action: "pulse_see", args: { what: "capture", ...parsedArgs } }, execCtx);
        else if (method === "pastePrompt") res = await plusKernel.execute("Workspace", { action: "pulse_act", args: { do: "paste_prompt", ...parsedArgs } }, execCtx);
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
        if (op === "logs") return JSON.stringify(jm.logs(parsedArgs.job_id || parsedArgs.id));
        if (op === "cancel") return JSON.stringify(jm.cancel(parsedArgs.job_id || parsedArgs.id));
        throw new Error(`Operación jobs desconocida: ${op}`);
      }

      if (kind === "shortcut") {
        const name = String(arg1 || "");
        let res;
        if (name === "sh") {
          res = await plusKernel.execute("Terminal", { action: "run", ...parsedArgs }, execCtx);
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
        } else if (name === "help") {
          res = await plusKernel.execute("Code", { action: "search", args: parsedArgs }, execCtx);
        } else if (name === "snippets") {
          res = await plusKernel.execute("Code", { action: "snippet", args: parsedArgs }, execCtx);
        } else {
          throw new Error(`Atajo desconocido: ${name}`);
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

    const desktop = {
      status: () => invoke("desktop", "status", "", {}),
      windows: (titleFilter = "") => invoke("desktop", "windows", "", { titleFilter }),
      launch: (exe, opts = {}) => invoke("desktop", "launch", "", { exe, ...opts }),
      close: (selector, opts = {}) => invoke("desktop", "close", "", typeof selector === "number" ? { hwnd: selector, ...opts } : typeof selector === "string" ? { window_title: selector, ...opts } : { ...(selector || {}), ...opts }),
      captureScreen: (opts = {}) => invoke("desktop", "captureScreen", "", opts),
      pastePrompt: (opts = {}) => invoke("desktop", "pastePrompt", "", typeof opts === "string" ? { text: opts } : (opts || {})),
      record: (opts = {}) => invoke("desktop", "record", "", typeof opts === "string" ? { op: opts } : (opts || {})),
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
          close: (opts = {}) => invoke("desktop", "close", "", { ...base, ...opts }),
        };
      }
    };

    const sh = (cmd, opts = {}) => invoke("shortcut", "sh", "", { command: String(cmd || ""), ...(opts || {}) });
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
    };
    const files = {
      read: (p, opts = {}) => invoke("shortcut", "files.read", "", { path: String(p || ""), ...(opts || {}) }),
      write: (p, content, opts = {}) => invoke("shortcut", "files.write", "", { path: String(p || ""), content: String(content ?? ""), ...(opts || {}) }),
      list: (p = ".", opts = {}) => invoke("shortcut", "files.list", "", { path: String(p || "."), ...(opts || {}) }),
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
      logs: (id) => invoke("jobs", "logs", "", { job_id: String(id || "") }),
      cancel: (id) => invoke("jobs", "cancel", "", { job_id: String(id || "") }),
    };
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
    };

    const console = {
      log: (...a) => __hostLog("log", a.map((x) => (typeof x === "string" ? x : _stringify(x))).join(" ")),
      warn: (...a) => __hostLog("warn", a.map((x) => (typeof x === "string" ? x : _stringify(x))).join(" ")),
      error: (...a) => __hostLog("error", a.map((x) => (typeof x === "string" ? x : _stringify(x))).join(" ")),
    };
    const sleep = (ms) => invoke("sleep", ms, "", {});
    const session = {};

    return async function runUserCode(zalvryx, z, desktop, console, sleep, session, sh, pulse, video, files, help, snippets, jobs, state, browser, plugins) {
      "use strict";\n`;
  const vmSuffix = `\n    }.bind(null, zalvryx, zalvryx, desktop, console, sleep, session, sh, pulse, video, files, help, snippets, jobs, state, browser, plugins);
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
    const shaped = shapeOutput(rawResult, maxOutputChars);

    const data = {
      result: shaped.shaped,
      logs,
    };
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
    const msg = redactString(err?.message || String(err));
    const loc = extractUserLine(err, prefixLineCount);
    return {
      ok: false,
      success: false,
      domain: "Code",
      action: "execute",
      duration_ms: Date.now() - started,
      metrics: { calls_used: callCount, max_calls: maxCalls },
      data: { logs },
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
