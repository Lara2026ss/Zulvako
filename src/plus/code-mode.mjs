/**
 * ZALVRYX PLUS v5.0.0 — CLOUDFLARE CODE MODE ENGINE
 * Lets the agent compose multiple Zalvryx domains/actions in a single sandboxed async JS call,
 * search all 400+ operations with schemas, or execute parallel/sequential batches.
 */

import vm from "node:vm";
import path from "node:path";
import { createDesktopSdk } from "./pulse-x-engine.mjs";
import { callPulseXService } from "./pulse-x-domain.mjs";

export async function runCodeMode(plusKernel, params = {}) {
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

  const timeoutMs = Math.min(Math.max(Number(params.timeout_ms || 30_000), 500), 120_000);
  const logs = [];

  // Build ergonomic Proxy SDK: zalvryx.<Domain>.<action>(args)
  const zalvryxSdk = new Proxy(
    {},
    {
      get(_target, domainProp) {
        const domainName = String(domainProp);
        return new Proxy(
          {},
          {
            get(_t2, actionProp) {
              const actionName = String(actionProp);
              return async (args = {}) => {
                return plusKernel.execute(domainName, { action: actionName, args });
              };
            },
          }
        );
      },
    }
  );

  const desktop = createDesktopSdk(callPulseXService);
  const sandbox = {
    zalvryx: zalvryxSdk,
    z: zalvryxSdk,
    desktop,
    session: desktop.session,
    path,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(Number(ms) || 0, 10_000))),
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
    const script = new vm.Script(wrapped, { filename: "zalvryx-code-mode.mjs" });
    const execPromise = script.runInContext(context, { timeout: Math.min(timeoutMs, 10_000) });
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`Code Mode timeout tras ${timeoutMs}ms`)), timeoutMs)
    );
    const result = await Promise.race([execPromise, timeoutPromise]);
    return {
      ok: true,
      success: true,
      domain: "Code",
      action: "execute",
      duration_ms: Date.now() - started,
      data: {
        result: result === undefined ? null : result,
        logs,
      },
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      success: false,
      domain: "Code",
      action: "execute",
      duration_ms: Date.now() - started,
      data: { logs },
      error: {
        code: "CODE_EXECUTION_ERROR",
        message: err?.message || String(err),
      },
    };
  }
}

export async function runBatchMode(plusKernel, params = {}) {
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
    const res = await plusKernel.execute(tool, { action, args: c.args || c.params || {} });
    return { index: idx, tool, action, ok: res?.ok !== false, result: res };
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
