/**
 * ZALVRYX PLUS v6.0.0 — PULSE X ENGINE
 * Unified, ultra-fast background desktop automation engine:
 * - Persistent `session` state across calls
 * - Fluent `desktop` & `desktop.window(titleOrHwnd)` SDK (launch, close, compact snapshot+diff, readText, waitFor, click, type, hotkey, scroll, capture)
 * - 100% background (zero physical mouse move, zero focus steal) + Esc kill-switch
 */

import vm from "node:vm";

const PERSISTENT_SESSION = Object.create(null);

export function createDesktopSdk(callPulseX) {
  function makeWindowHandle(selector) {
    const base =
      typeof selector === "number"
        ? { hwnd: selector }
        : typeof selector === "string"
        ? { window_title: selector }
        : { ...(selector || {}) };

    return {
      selector: base,
      snapshot: (opts = {}) => callPulseX("/snapshot", { compact: true, ...base, ...opts }),
      inspect: (opts = {}) => callPulseX("/ui_inspect", { ...base, ...opts }),
      readText: () => callPulseX("/read_text", base),
      capture: (opts = {}) => callPulseX("/capture", { ...base, ...opts }),
      perceive: (opts = {}) => callPulseX("/perceive", { ...base, ...opts }),
      close: (opts = {}) => callPulseX("/close", { ...base, ...opts }),
      waitFor: (queryOrOpts, opts = {}) => {
        const payload =
          typeof queryOrOpts === "string"
            ? { ...base, query: queryOrOpts, ...opts }
            : { ...base, ...(queryOrOpts || {}) };
        return callPulseX("/wait_for", payload, 35_000);
      },
      waitForText: (text, opts = {}) =>
        callPulseX("/wait_for", { ...base, text_contains: text, ...opts }, 35_000),
      click: (target, opts = {}) => {
        if (typeof target === "string" && target.startsWith("@")) {
          return callPulseX("/ref_act", { ...base, ref: target, act: "click", ...opts });
        }
        if (typeof target === "string") {
          return callPulseX("/find_and_act", { ...base, query: target, act: "click", ...opts });
        }
        if (target && typeof target === "object" && Number.isFinite(target.x) && Number.isFinite(target.y)) {
          return callPulseX("/click", { ...base, x: target.x, y: target.y, ...opts });
        }
        return callPulseX("/click", { ...base, ...opts });
      },
      doubleClick: (target, opts = {}) => {
        if (typeof target === "string") {
          return callPulseX("/find_and_act", { ...base, query: target, act: "double_click", ...opts });
        }
        return callPulseX("/click", { ...base, ...(target || {}), clicks: 2, ...opts });
      },
      rightClick: (target, opts = {}) => {
        if (typeof target === "string") {
          return callPulseX("/find_and_act", { ...base, query: target, act: "right_click", ...opts });
        }
        return callPulseX("/click", { ...base, ...(target || {}), button: "right", ...opts });
      },
      type: (targetOrText, maybeText, opts = {}) => {
        if (maybeText === undefined) {
          return callPulseX("/type", { ...base, text: String(targetOrText), ...opts });
        }
        if (typeof targetOrText === "string" && targetOrText.startsWith("@")) {
          return callPulseX("/ref_act", { ...base, ref: targetOrText, act: "type", text: String(maybeText), ...opts });
        }
        if (typeof targetOrText === "string") {
          return callPulseX("/find_and_act", { ...base, query: targetOrText, act: "type", text: String(maybeText), ...opts });
        }
        return callPulseX("/type", { ...base, ...(targetOrText || {}), text: String(maybeText), ...opts });
      },
      hotkey: (keys, opts = {}) => callPulseX("/hotkey", { ...base, keys, ...opts }),
      scroll: (delta = -360, opts = {}) => callPulseX("/scroll", { ...base, delta, ...opts }),
      actRef: (ref, act = "click", opts = {}) => callPulseX("/ref_act", { ...base, ref, act, ...opts }),
    };
  }

  return {
    status: () => callPulseX("/status", {}),
    windows: (titleFilter = "") => callPulseX("/windows", { title_filter: titleFilter }),
    window: (titleOrHwnd) => makeWindowHandle(titleOrHwnd),
    launch: async (exe, opts = {}) => {
      const payload = {
        exe,
        args: opts.args || "",
        wait_title: opts.waitTitle || opts.wait_title || opts.window_title || "",
        timeout_ms: opts.timeoutMs || opts.timeout_ms || 6000,
        background: opts.background !== false,
      };
      const res = await callPulseX("/launch", payload, Math.max(10_000, payload.timeout_ms + 3000));
      if (res?.hwnd) {
        return { ...res, win: makeWindowHandle(res.hwnd) };
      }
      return res;
    },
    close: (titleOrHwnd, opts = {}) => {
      const target =
        typeof titleOrHwnd === "number"
          ? { hwnd: titleOrHwnd }
          : typeof titleOrHwnd === "string"
          ? { window_title: titleOrHwnd }
          : { ...(titleOrHwnd || {}) };
      return callPulseX("/close", { ...target, ...opts });
    },
    captureScreen: (opts = {}) => callPulseX("/capture", opts),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(Math.max(Number(ms) || 0, 0), 10_000))),
    session: PERSISTENT_SESSION,
  };
}

export async function runPulseXScript(callPulseX, params = {}) {
  // Support native C# batch array when `steps` is provided
  if (Array.isArray(params.steps) && params.steps.length > 0 && !params.code && !params.script) {
    const res = await callPulseX("/batch", params, 45_000);
    if (res?.capture_at_end?.path) {
      res._mcp_images = [{ path: res.capture_at_end.path, mimeType: "image/png" }];
    }
    return {
      ok: res?.ok !== false,
      success: res?.ok !== false,
      domain: "Workspace",
      action: "pulse_run",
      operation: "pulse_run",
      data: res,
      error: res?.ok === false ? { code: "BATCH_ERROR", message: res.error || "Batch falló" } : null,
    };
  }

  const code = String(params.code || params.script || "").trim();
  if (!code) {
    return {
      ok: false,
      success: false,
      domain: "Workspace",
      action: "pulse_run",
      operation: "pulse_run",
      error: { code: "INVALID_ARGUMENT", message: "Proporciona 'code' (JS async con SDK 'desktop'/'win') o 'steps' (array batch)." },
    };
  }

  const timeoutMs = Math.min(Math.max(Number(params.timeout_ms || 30_000), 500), 120_000);
  const logs = [];
  const desktop = createDesktopSdk(callPulseX);
  const win = params.window_title || params.hwnd ? desktop.window(params.hwnd ?? params.window_title) : null;

  const sandbox = {
    desktop,
    win,
    session: PERSISTENT_SESSION,
    sleep: desktop.sleep,
    console: {
      log: (...a) => logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")),
      warn: (...a) => logs.push("[WARN] " + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")),
      error: (...a) => logs.push("[ERR] " + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")),
    },
    JSON,
    Math,
    Date,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Map,
    Set,
  };

  const context = vm.createContext(sandbox);
  const wrapped = `(async () => {\n${code}\n})()`;
  const started = Date.now();

  try {
    const script = new vm.Script(wrapped, { filename: "zalvryx-pulse-x.mjs" });
    const execPromise = script.runInContext(context, { timeout: Math.min(timeoutMs, 10_000) });
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`pulse_run timeout tras ${timeoutMs}ms`)), timeoutMs)
    );
    const result = await Promise.race([execPromise, timeoutPromise]);

    let finalCap = null;
    if (params.capture_at_end && (params.window_title || params.hwnd)) {
      finalCap = await callPulseX("/capture", {
        hwnd: params.hwnd,
        window_title: params.window_title,
      });
    }

    const data = {
      engine: "pulse-x",
      duration_ms: Date.now() - started,
      result: result === undefined ? null : result,
      logs,
    };
    if (finalCap?.path) {
      data.capture_at_end = finalCap;
      data._mcp_images = [{ path: finalCap.path, mimeType: "image/png" }];
    }

    return { ok: true, success: true, domain: "Workspace", action: "pulse_run", operation: "pulse_run", data, error: null };
  } catch (err) {
    return {
      ok: false,
      success: false,
      domain: "Workspace",
      action: "pulse_run",
      operation: "pulse_run",
      data: { engine: "pulse-x", duration_ms: Date.now() - started, logs },
      error: { code: "PULSE_X_SCRIPT_ERROR", message: err?.message || String(err) },
    };
  }
}
