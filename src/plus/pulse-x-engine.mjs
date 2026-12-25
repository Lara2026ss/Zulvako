/**
 * ZULVAKO v7.0 — PULSE X ENGINE
 * Unified, ultra-fast background desktop automation engine:
 * - Native C# Burst Pipelines (`steps`) with short-circuit, latencies_ms, screenshot_on_fail, hud & automatic `snapshot_diff`
 * - Fluent `desktop` & `desktop.window(titleOrHwnd)` SDK for JS `code` scripts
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
      readText: () => callPulseX("/read_text", base),
      capture: (opts = {}) => callPulseX("/capture", { ...base, ...opts }),
      find: (query, opts = {}) => callPulseX("/find", { ...base, query, ...opts }),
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
      fill: (targetOrText, maybeText, opts = {}) => {
        if (maybeText === undefined) {
          return callPulseX("/fill", { ...base, text: String(targetOrText), ...opts });
        }
        if (typeof targetOrText === "string" && targetOrText.startsWith("@")) {
          return callPulseX("/ref_act", { ...base, ref: targetOrText, act: "fill", text: String(maybeText), ...opts });
        }
        return callPulseX("/find_and_act", { ...base, query: String(targetOrText), act: "fill", text: String(maybeText), ...opts });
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
    attach: (titleOrHwnd) => {
      const payload = typeof titleOrHwnd === "number" ? { hwnd: titleOrHwnd } : { window_title: String(titleOrHwnd || "") };
      return callPulseX("/attach", payload);
    },
    launch: async (exe, opts = {}) => {
      const payload = {
        exe,
        args: opts.args || "",
        wait_title: opts.waitTitle || opts.wait_title || opts.window_title || "",
        timeout_ms: opts.timeoutMs || opts.timeout_ms || 7000,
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
    pastePrompt: (opts = {}) => callPulseX("/paste_prompt", opts, 25_000),
    findTarget: (query, opts = {}) => callPulseX("/find_target", { query, ...opts }, 15_000),
    mouse: {
      position: (opts = {}) => callPulseX("/cursor", opts),
      move: (x, y, opts = {}) => callPulseX("/mouse_move", { x, y, ...opts }),
      moveRelative: (dx, dy, opts = {}) => callPulseX("/mouse_move_relative", { dx, dy, ...opts }),
      click: (x, y, opts = {}) => callPulseX("/click", typeof x === "object" ? x : { x, y, ...opts }),
      hold: (opts = {}) => callPulseX("/mouse_hold", opts, 610_000),
      wheel: (delta = -360, opts = {}) => callPulseX("/mouse_wheel", { delta, ...opts }),
    },
    keys: {
      hold: (key, opts = {}) => callPulseX("/key_hold", typeof key === "string" ? { key, ...opts } : { ...key, ...opts }, 610_000),
      cancelHolds: (holdId) => callPulseX("/hold/cancel", holdId ? { hold_id: holdId } : {}),
      status: () => callPulseX("/hold/status", {}),
    },
    camera: {
      rotate: (dx, dy, opts = {}) => callPulseX("/mouse_move_relative", { dx, dy, ...opts }),
    },
    sleep: (ms) => new Promise((r) => { const t = setTimeout(r, Math.min(Math.max(Number(ms) || 0, 0), 10_000)); t.unref?.(); }),
    wait: (ms) => new Promise((r) => { const t = setTimeout(r, Math.min(Math.max(Number(ms) || 0, 0), 10_000)); t.unref?.(); }),
    session: PERSISTENT_SESSION,
  };
}

export async function runPulseXScript(callPulseX, params = {}, ctx = {}) {
  // Support native C# Burst Pipeline when `steps` is provided
  if (Array.isArray(params.steps) && params.steps.length > 0 && !params.code && !params.script) {
    const hudEnv = String(process.env.SAKIRO_SHUNX_HUD || process.env.ZULVAKO_PULSE_HUD || "auto").trim().toLowerCase();
    const hudEnabled = params.hud !== undefined ? Boolean(params.hud) : hudEnv !== "off";
    const total = params.steps.length;
    if (typeof ctx?.onProgress === "function") {
      await ctx.onProgress(0, total, params.task_label || "Iniciando Pulse X");
    }
    const res = await callPulseX("/pipeline", { ...params, hud: hudEnabled, is_remote: Boolean(ctx?.isRemote) }, 60_000, ctx?.signal);
    if (typeof ctx?.onProgress === "function" && Array.isArray(res?.results)) {
      for (const st of res.results) {
        await ctx.onProgress(st.step, total, st.label || st.op);
      }
    }
    const images = [];
    if (res?.capture_at_end?.path) {
      images.push({ path: res.capture_at_end.path, mimeType: res.capture_at_end.mime_type || "image/png" });
    }
    if (res?.screenshot_on_fail?.path) {
      images.push({ path: res.screenshot_on_fail.path, mimeType: res.screenshot_on_fail.mime_type || "image/png" });
    }
    if (images.length > 0) res._mcp_images = images;
    return {
      ok: res?.ok !== false,
      success: res?.ok !== false,
      domain: "Workspace",
      action: "pulse_run",
      operation: "pulse_run",
      data: res,
      error: res?.ok === false ? { code: res?.failed_step?.error_code || "PIPELINE_ERROR", message: res?.failed_step?.error || res.error || "Ráfaga fallida" } : null,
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
      error: { code: "INVALID_ARGUMENT", message: "Proporciona 'steps' (ráfaga nativa) o 'code' (JS async con SDK 'desktop'/'win')." },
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
    wait: desktop.wait,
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
    const script = new vm.Script(wrapped, { filename: "zulvako-pulse-x.mjs" });
    const execPromise = script.runInContext(context, { timeout: Math.min(timeoutMs, 10_000) });
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`pulse_run timeout tras ${timeoutMs}ms`)), timeoutMs);
    });
    const result = await Promise.race([execPromise, timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
    });

    let finalCap = null;
    if (params.capture_at_end && (params.window_title || params.hwnd)) {
      finalCap = await callPulseX("/capture", {
        hwnd: params.hwnd,
        window_title: params.window_title,
      });
    }

    const durMs = Date.now() - started;
    const data = {
      engine: "pulse-x",
      duration_ms: durMs,
      live_summary: `Completé '${params.task_label || "Pulse X"}' en ${durMs} ms.`,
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
