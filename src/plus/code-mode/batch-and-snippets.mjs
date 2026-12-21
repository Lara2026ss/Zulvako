import { redactData } from "../../../host/src/security/redactor.mjs";
import { searchCatalogDts, describeTargetsDts } from "../dts-generator.mjs";
import { saveSnippet, listSnippets, getSnippet, deleteSnippet } from "../snippet-store.mjs";
import { runCodeMode } from "./vm-runner.mjs";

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

