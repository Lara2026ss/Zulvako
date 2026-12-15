/** Canonical Risk Levels, Error Taxonomy, ZalvryxError, and uniform Envelope contract. */

export const RiskLevel = Object.freeze({
  READ: "READ",
  WRITE: "WRITE",
  SENSITIVE: "SENSITIVE",
  DESTRUCTIVE: "DESTRUCTIVE",
});

export const ErrorCode = Object.freeze({
  INVALID_ARGUMENT: "INVALID_ARGUMENT",
  NOT_FOUND: "NOT_FOUND",
  PERMISSION_DENIED: "PERMISSION_DENIED",
  SECURITY_VIOLATION: "SECURITY_VIOLATION",
  HUMAN_VERIFICATION_REQUIRED: "HUMAN_VERIFICATION_REQUIRED",
  CHALLENGE_EXPIRED: "CHALLENGE_EXPIRED",
  CHALLENGE_MISMATCH: "CHALLENGE_MISMATCH",
  RATE_LIMITED: "RATE_LIMITED",
  TIMEOUT: "TIMEOUT",
  CANCELLED: "CANCELLED",
  EXECUTION_ERROR: "EXECUTION_ERROR",
});

export class ZalvryxError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{ challenge?: Record<string, unknown> | null }} [opts]
   */
  constructor(code, message, opts = {}) {
    super(message);
    this.name = "ZalvryxError";
    this.code = code;
    this.safeMessage = message;
    this.challenge = opts.challenge ?? null;
  }
}

export function createSuccessEnvelope({ domain, operation, risk, durationMs, auditId, data }) {
  return {
    ok: true,
    success: true,
    domain,
    operation,
    risk,
    duration_ms: Number(durationMs.toFixed(2)),
    audit_id: auditId,
    data,
    error: null,
  };
}

export function createErrorEnvelope({ domain, operation, risk, durationMs, auditId, code, message, challenge = null }) {
  return {
    ok: false,
    success: false,
    domain,
    operation,
    risk,
    duration_ms: Number(durationMs.toFixed(2)),
    audit_id: auditId,
    data: null,
    error: {
      code,
      message,
      challenge,
    },
  };
}
