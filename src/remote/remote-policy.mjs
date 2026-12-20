/**
 * ZALVRYX PLUS — REMOTE POLICY, ANTI-BYPASS & TUNNEL GUARD
 * Enforces ZALVRYX_REMOTE_POLICY (readonly | balanced | full), blocks tunneled access to /ui & /admin/*,
 * and gates paste_prompt against open terminals or critical shell commands.
 */

import { RiskLevel } from "../../host/src/contracts.mjs";
import { assessCriticalShellCommand } from "../../host/src/security/guards.mjs";

export const RemotePolicy = Object.freeze({
  READONLY: "readonly",
  BALANCED: "balanced",
  FULL: "full",
});

export function getRemotePolicy(override = null) {
  const raw = String(override || process.env.ZALVRYX_REMOTE_POLICY || RemotePolicy.BALANCED)
    .trim()
    .toLowerCase();
  if (raw === RemotePolicy.READONLY) return RemotePolicy.READONLY;
  if (raw === RemotePolicy.FULL) return RemotePolicy.FULL;
  return RemotePolicy.BALANCED;
}

const TUNNEL_HEADERS = [
  "x-forwarded-for",
  "forwarded",
  "x-real-ip",
  "cf-connecting-ip",
  "cf-ray",
  "tailscale-user-login",
  "tailscale-user-name",
  "tailscale-user-profile-pic",
  "x-ngrok-auth",
  "x-ngrok-edge",
];

export function isLoopbackAddress(addr) {
  const raw = String(addr || "").trim().toLowerCase();
  return raw === "127.0.0.1" || raw === "::1" || raw === "::ffff:127.0.0.1";
}

export function isTunneledRequest(req) {
  const remoteAddr = req?.socket?.remoteAddress || req?.connection?.remoteAddress || "";
  if (!isLoopbackAddress(remoteAddr)) return true;

  const headers = req?.headers || {};
  for (const h of TUNNEL_HEADERS) {
    if (headers[h] !== undefined && String(headers[h]).trim() !== "") return true;
  }
  for (const key of Object.keys(headers)) {
    const low = key.toLowerCase();
    if (low.startsWith("tailscale-user-") || low.startsWith("x-ngrok-")) {
      return true;
    }
  }
  return false;
}

const TERMINAL_TARGET_RE = /\b(cmd|powershell|pwsh|windowsterminal|conhost|mintty|wt|bash|git-bash|terminal)\b/i;

export function isTerminalPasteTarget(params = {}) {
  const win = String(params.window_title || params.window || params.process || params.app || "");
  if (TERMINAL_TARGET_RE.test(win)) return true;
  if (Array.isArray(params.steps)) {
    return params.steps.some((st) => {
      const op = String(st?.op || st?.verb || st?.action || st?.act || "").toLowerCase();
      if (op !== "paste_prompt") return false;
      const w = String(st?.window_title || st?.window || st?.process || win);
      return TERMINAL_TARGET_RE.test(w);
    });
  }
  return false;
}

export function extractPastePromptText(params = {}) {
  if (typeof params.text === "string" && params.text) return params.text;
  if (Array.isArray(params.steps)) {
    return params.steps
      .filter((st) => String(st?.op || st?.verb || st?.action || st?.act || "").toLowerCase() === "paste_prompt")
      .map((st) => String(st?.text || ""))
      .join("\n");
  }
  return "";
}

/**
 * Evaluates whether a remote MCP action is permitted under the active ZALVRYX_REMOTE_POLICY.
 * Returns { allowed: true } or { allowed: false, code, message, requires_user_confirmation? }.
 */
export function evaluateRemotePolicy({ domain, action, risk, params = {}, remotePolicy = null, isPaused = false }) {
  if (isPaused) {
    return {
      allowed: false,
      code: "REMOTE_PAUSED",
      message: "El acceso remoto está pausado por el kill-switch local.",
    };
  }

  const policy = getRemotePolicy(remotePolicy);
  if (policy === RemotePolicy.FULL) {
    return { allowed: true, policy };
  }

  const dom = String(domain || "");
  const act = String(action || "");

  // Allow entering Code.execute / Code.batch; inner calls are individually gated by evaluateRemotePolicy.
  if (dom === "Code" && (act === "execute" || act === "batch")) {
    return { allowed: true, policy };
  }

  if (policy === RemotePolicy.READONLY) {
    if (risk === RiskLevel.READ) {
      return { allowed: true, policy };
    }
    return {
      allowed: false,
      code: "REMOTE_READONLY_BLOCKED",
      message: `Política remota 'readonly' bloquea la operación '${dom}.${act}' (${risk}).`,
    };
  }

  // BALANCED policy
  if (dom === "Workspace" && (act === "pulse_act" || act === "pulse_run")) {
    const isPaste =
      String(params.do || params.act || "").toLowerCase() === "paste_prompt" ||
      (Array.isArray(params.steps) &&
        params.steps.some((s) => String(s?.op || s?.verb || s?.action || s?.act || "").toLowerCase() === "paste_prompt"));
    if (isPaste) {
      if (isTerminalPasteTarget(params)) {
        return {
          allowed: false,
          code: "REMOTE_APPROVAL_REQUIRED",
          requires_user_confirmation: true,
          message: "paste_prompt hacia una terminal requiere aprobación local en el PC bajo política remota 'balanced'.",
        };
      }
      const pastedText = extractPastePromptText(params);
      if (pastedText) {
        const crit = assessCriticalShellCommand(pastedText);
        if (crit.isCritical) {
          return {
            allowed: false,
            code: "CRITICAL_RISK_PASTE_BLOCKED",
            requires_user_confirmation: true,
            message: `paste_prompt bloqueado en modo remoto 'balanced': el texto contiene patrón crítico (${crit.reason || "CRITICAL_RISK"}).`,
          };
        }
      }
    }
  }

  if ((dom === "Terminal" || dom === "Shell") && risk !== RiskLevel.READ) {
    // Allow safe PowerShell / shell commands in balanced mode; gate only CRITICAL_RISK patterns
    const cmdText = String(params.command || params.script || params.cmd || (params.bin ? [params.bin, ...(Array.isArray(params.args) ? params.args : [])].join(" ") : ""));
    if (cmdText) {
      const crit = assessCriticalShellCommand(cmdText);
      if (crit.isCritical) {
        return {
          allowed: false,
          code: "CRITICAL_RISK_SHELL_BLOCKED",
          requires_user_confirmation: true,
          message: `Comando crítico bloqueado en modo remoto 'balanced' (${crit.reason || "CRITICAL_RISK"}).`,
        };
      }
    }
    return { allowed: true, policy };
  }

  if (risk === RiskLevel.DESTRUCTIVE) {
    return {
      allowed: false,
      code: "REMOTE_APPROVAL_REQUIRED",
      requires_user_confirmation: true,
      message: `La operación '${dom}.${act}' (${risk}) requiere aprobación local bajo política remota 'balanced'.`,
    };
  }

  return { allowed: true, policy };
}
