/**
 * ZULVAKO v9.9.0 — UNIVERSAL BUG FLIGHT RECORDER & STRUCTURED ERROR DIAGNOSTICS
 * - Ring buffer of the last 50 failures and slow traces (all redacted via redactData()).
 * - Generates consistent trace_id, structured error envelopes, hints, and closest_actions.
 */

import crypto from "node:crypto";
import { redactData, redactString } from "../../host/src/security/redactor.mjs";
import { suggestClosest } from "./code-mode/output-shaping.mjs";

const MAX_FLIGHT_RECORDS = 50;
const SLOW_TRACE_THRESHOLD_MS = 250;

const flightBuffer = [];
const traceIndex = new Map();

export function createTraceId() {
  return `tr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
}

export function deriveErrorHint(errorCode, domain, action, message = "") {
  const code = String(errorCode || "").toUpperCase();
  const msg = String(message || "");
  if (code === "NOT_FOUND") {
    return `Usa search({ query: "${domain} ${action}".trim() }) o Guide.list_actions({ domain: "${domain}" }) para verificar nombres válidos.`;
  }
  if (code === "INVALID_ARGUMENT") {
    return `Revisa el esquema con Code.describe({ target: "${domain}.${action}" }) o verifica los campos obligatorios en zod_issues.`;
  }
  if (code === "BLENDER_NOT_FOUND") {
    return "Instala Blender o configura BLENDER_PATH / data/blender-config.json.";
  }
  if (code === "TIMEOUT" || code === "ASYNC_TIMEOUT" || code === "VM_CPU_TIMEOUT") {
    return "Divide la tarea en pasos más pequeños o incrementa timeout_ms (máx. 120000 ms).";
  }
  if (/setTimeout is not defined|setInterval is not defined/i.test(msg)) {
    return "Usa await sleep(ms) dentro de execute() en lugar de setTimeout/setInterval.";
  }
  if (/CRITICAL_RISK/i.test(code)) {
    return "Acción protegida: requiere confirmación humana explícita con código de 6 caracteres.";
  }
  return "Revisa Guide.diagnostics() o debug.trace(trace_id) para inspeccionar el detalle completo.";
}

export function recordFlightEntry(entry = {}) {
  const traceId = entry.trace_id || createTraceId();
  const safeEntry = redactData({
    trace_id: traceId,
    timestamp: new Date().toISOString(),
    ok: Boolean(entry.ok),
    slow: Boolean(entry.slow || Number(entry.duration_ms || 0) >= SLOW_TRACE_THRESHOLD_MS),
    domain: String(entry.domain || "unknown"),
    action: String(entry.action || "unknown"),
    error_code: entry.error_code ? String(entry.error_code) : null,
    message: entry.message ? redactString(String(entry.message)).slice(0, 600) : null,
    zod_issues: Array.isArray(entry.zod_issues) ? entry.zod_issues.slice(0, 12) : undefined,
    line: entry.line ?? undefined,
    hint: entry.hint ? String(entry.hint).slice(0, 300) : undefined,
    closest_actions: Array.isArray(entry.closest_actions) && entry.closest_actions.length > 0
      ? entry.closest_actions.slice(0, 5)
      : undefined,
    duration_ms: Number(Number(entry.duration_ms || 0).toFixed(2)),
    args_preview: entry.args_preview !== undefined ? redactData(entry.args_preview) : undefined,
  });

  if (flightBuffer.length >= MAX_FLIGHT_RECORDS) {
    const evicted = flightBuffer.shift();
    if (evicted?.trace_id) traceIndex.delete(evicted.trace_id);
  }
  flightBuffer.push(safeEntry);
  traceIndex.set(traceId, safeEntry);
  return safeEntry;
}

export function isRetryableErrorCode(errorCode, message = "") {
  const code = String(errorCode || "").toUpperCase();
  const msg = String(message || "");
  if (
    code === "TIMEOUT" ||
    code === "ASYNC_TIMEOUT" ||
    code === "VM_CPU_TIMEOUT" ||
    code === "NETWORK_ERROR" ||
    code === "CONNECTION_RESET" ||
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "ETIMEDOUT" ||
    code === "RATE_LIMITED" ||
    code === "SERVICE_UNAVAILABLE" ||
    code === "BUSY"
  ) {
    return true;
  }
  return /timed?\s*out|econnrefused|econnreset|etimedout|rate\s*limit|temporar|unavailable/i.test(msg);
}

export function buildStructuredError({
  domain = "unknown",
  action = "unknown",
  error_code = "EXECUTION_ERROR",
  message = "Error de ejecución",
  zod_issues = undefined,
  line = undefined,
  hint = undefined,
  retryable = undefined,
  closest_actions = undefined,
  candidateActions = null,
  duration_ms = 0,
  trace_id = null,
  args_preview = undefined,
  record = true,
} = {}) {
  const traceId = trace_id || createTraceId();
  const safeMsg = redactString(String(message || "Error de ejecución"));
  const resolvedCode = String(error_code || "EXECUTION_ERROR");
  const resolvedRetryable =
    typeof retryable === "boolean" ? retryable : isRetryableErrorCode(resolvedCode, safeMsg);
  const resolvedClosest =
    Array.isArray(closest_actions) && closest_actions.length > 0
      ? closest_actions.slice(0, 5)
      : candidateActions
      ? suggestClosest(action, candidateActions, 3)
      : undefined;
  const resolvedHint = hint || deriveErrorHint(resolvedCode, domain, action, safeMsg);

  const payload = {
    ok: false,
    success: false,
    code: resolvedCode,
    trace_id: traceId,
    error_code: resolvedCode,
    retryable: resolvedRetryable,
    domain: String(domain || "unknown"),
    action: String(action || "unknown"),
    message: safeMsg,
    ...(Array.isArray(zod_issues) && zod_issues.length > 0 ? { zod_issues } : {}),
    ...(line !== undefined && line !== null ? { line } : {}),
    hint: resolvedHint,
    ...(resolvedClosest && resolvedClosest.length > 0 ? { closest_actions: resolvedClosest } : {}),
    duration_ms: Number(Number(duration_ms || 0).toFixed(2)),
    error: {
      code: resolvedCode,
      message: safeMsg,
      retryable: resolvedRetryable,
      trace_id: traceId,
      hint: resolvedHint,
      ...(Array.isArray(zod_issues) && zod_issues.length > 0 ? { zod_issues } : {}),
      ...(resolvedClosest && resolvedClosest.length > 0 ? { didYouMean: resolvedClosest } : {}),
      ...(line !== undefined && line !== null ? { location: typeof line === "object" ? line : { line } } : {}),
    },
  };

  if (record) {
    recordFlightEntry({
      trace_id: traceId,
      ok: false,
      domain,
      action,
      error_code,
      message: safeMsg,
      zod_issues,
      line,
      hint: resolvedHint,
      closest_actions: resolvedClosest,
      duration_ms,
      args_preview,
    });
  }

  return payload;
}

export function getDiagnostics({ limit = 20, only_errors = false, min_duration_ms = 0 } = {}) {
  const cap = Math.max(1, Math.min(Number(limit) || 20, MAX_FLIGHT_RECORDS));
  const minMs = Math.max(0, Number(min_duration_ms) || 0);
  const filtered = flightBuffer.filter((r) => {
    if (only_errors && r.ok) return false;
    if (r.duration_ms < minMs) return false;
    return true;
  });
  const records = filtered.slice(-cap).reverse();
  const errorCount = flightBuffer.filter((r) => !r.ok).length;
  const slowCount = flightBuffer.filter((r) => r.slow).length;
  return {
    ok: true,
    capacity: MAX_FLIGHT_RECORDS,
    total_buffered: flightBuffer.length,
    error_count: errorCount,
    slow_count: slowCount,
    slow_threshold_ms: SLOW_TRACE_THRESHOLD_MS,
    returned: records.length,
    records,
  };
}

export function getTraceById(traceId) {
  const id = String(traceId || "").trim();
  if (!id) {
    return { ok: false, error: { code: "INVALID_ARGUMENT", message: "Falta trace_id." } };
  }
  const found = traceIndex.get(id);
  if (!found) {
    return {
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: `Traza '${id}' no encontrada en el Flight Recorder (capacidad ${MAX_FLIGHT_RECORDS}).`,
      },
    };
  }
  return { ok: true, trace: found };
}

export function clearDiagnosticsForTest() {
  flightBuffer.length = 0;
  traceIndex.clear();
}
