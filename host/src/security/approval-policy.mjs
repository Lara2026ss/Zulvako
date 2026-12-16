/** AGY-Style Command & Tool Approval Policy Engine sealed with Windows DPAPI HMAC-SHA256. */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RiskLevel } from "../contracts.mjs";
import { assessCriticalShellCommand } from "./guards.mjs";
import { LocalDpapiVault } from "./vault.mjs";

export const SecurityProfile = Object.freeze({
  PERSONAL: "personal",
  STRICT: "strict",
});

export function getSecurityProfile() {
  const raw = String(process.env.ZALVRYX_SECURITY_PROFILE || "personal").trim().toLowerCase();
  return raw === SecurityProfile.STRICT ? SecurityProfile.STRICT : SecurityProfile.PERSONAL;
}

export const ApprovalMode = Object.freeze({
  DEFAULT: "default",
  AUTO_SAFE: "auto_safe",
  FULL_ACCESS: "full_access",
});

export const MODE_METADATA = Object.freeze({
  [ApprovalMode.DEFAULT]: {
    title: "Estándar (Recomendado · Default)",
    summary: "Aprueba lecturas, escrituras seguras y comandos puros de solo lectura (git status, git diff). Pide confirmación humana para comandos mutables y acciones destructivas.",
  },
  [ApprovalMode.AUTO_SAFE]: {
    title: "Automático seguro (Auto-Safe)",
    summary: "Ejecuta automáticamente herramientas sensibles no destructivas y comandos de desarrollo; exige confirmación humana en operaciones destructivas.",
  },
  [ApprovalMode.FULL_ACCESS]: {
    title: "Acceso total (Full Access)",
    summary: "Ejecución continua sin interrupciones en el espacio de trabajo, manteniendo siempre bloqueados comandos catastróficos, credenciales y cambios de política.",
  },
});

const SHELL_CHAIN_OR_REDIRECT_RE = /[;|&><`\r\n]|\$\(|Invoke-Expression|\biex\b|-enc\b|-EncodedCommand\b/i;

const SAFE_READONLY_COMMAND_PREFIXES = [
  /^git\s+(?:status|log|diff|branch|rev-parse|show|remote\s+-v|grep|ls-files|tag|--version)\b/i,
  /^(?:node|npm|npx|pnpm|yarn|python|python3|py|dotnet|rustc|cargo|go|winget|pwsh)\s+(?:--version|-v|-V|--info|list|search|show)\b/i,
  /^(?:whoami|hostname|ver|dir|ls|pwd|where(?:\.exe)?\s+[a-zA-Z0-9_.-]+|ipconfig(?:\s+\/all)?)\b/i,
  /^(?:Get-Location|Get-Date|Get-ChildItem|Get-Process|Get-Service|Get-ComputerInfo|Get-Content)\b/i,
  /^Write-Output\s+['"]?[a-zA-Z0-9 _.,:-]{1,120}['"]?\s*$/i,
];

const HIGH_RISK_SHELL_IN_AUTO_SAFE_RE =
  /\b(?:remove-item|rm\b|del\b|erase\b|rmdir\b|rd\b|stop-process|taskkill|kill\b|reg\s+(?:add|delete|import)|sc(?:\.exe)?\s+(?:delete|config|stop)|schtasks\b|invoke-webrequest\b[^\n]*\|\s*(?:iex|invoke-expression)|curl\b[^\n]*\|\s*(?:sh|bash|pwsh|powershell)|start-process\b[^\n]*-verb\s+runas|set-itemproperty\b[^\n]*hklm:|clear-recyclebin)\b/i;

export const GOVERNANCE_LOCKED_OPERATIONS = new Set([
  "Security.set_approval_mode",
  "Security.manage_command_rules",
  "Security.purge_vault",
  "Security.rotate_vault_key",
]);

export function classifyShellCommandSafety(command, { allowPatterns = [], denyPatterns = [] } = {}) {
  const cmd = String(command ?? "").trim();
  for (const pat of denyPatterns) {
    if (!pat) continue;
    try {
      if (new RegExp(pat, "i").test(cmd)) return "denied_by_rule";
    } catch {
      if (cmd.toLowerCase().includes(pat.toLowerCase())) return "denied_by_rule";
    }
  }

  const crit = assessCriticalShellCommand(cmd);
  if (crit.isCritical) {
    return "critical_risk";
  }

  if (!SHELL_CHAIN_OR_REDIRECT_RE.test(cmd)) {
    for (const rx of SAFE_READONLY_COMMAND_PREFIXES) {
      if (rx.test(cmd)) return "safe_readonly";
    }
    for (const pat of allowPatterns) {
      if (!pat) continue;
      try {
        if (new RegExp(pat, "i").test(cmd)) return "safe_readonly";
      } catch {
        // ignore malformed custom regex
      }
    }
  }

  if (HIGH_RISK_SHELL_IN_AUTO_SAFE_RE.test(cmd)) {
    return "high_risk_mutation";
  }
  return "safe_dev";
}

export class ApprovalPolicyManager {
  constructor({ policyDir = null, vault = null } = {}) {
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    this.policyDir = path.resolve(policyDir || path.join(localApp, "ZalvryxHost", "security"));
    this.policyPath = path.join(this.policyDir, "approval_policy.json");
    this.vault = vault || new LocalDpapiVault();
    this._sessionApproved = new Set();
  }

  _computeSeal(payload) {
    const key = this.vault.getOrCreateMasterKey();
    const canonical = JSON.stringify({
      allow_patterns: Array.isArray(payload.allow_patterns) ? payload.allow_patterns : [],
      auto_approve_readonly_shell: Boolean(payload.auto_approve_readonly_shell ?? true),
      deny_patterns: Array.isArray(payload.deny_patterns) ? payload.deny_patterns : [],
      mode: payload.mode || ApprovalMode.DEFAULT,
    });
    return crypto.createHmac("sha256", key).update(canonical, "utf8").digest("hex");
  }

  loadPolicy() {
    const fallback = {
      mode: ApprovalMode.DEFAULT,
      auto_approve_readonly_shell: true,
      allow_patterns: [],
      deny_patterns: [],
      updated_at: null,
      updated_by: "system_default",
      integrity_verified: true,
    };
    if (!fs.existsSync(this.policyPath)) return fallback;

    try {
      const raw = JSON.parse(fs.readFileSync(this.policyPath, "utf8"));
      const storedSeal = String(raw.dpapi_hmac || "");
      const expectedSeal = this._computeSeal(raw);
      const validSeal =
        storedSeal.length === expectedSeal.length &&
        crypto.timingSafeEqual(Buffer.from(storedSeal, "utf8"), Buffer.from(expectedSeal, "utf8"));

      if (!validSeal) {
        return { ...fallback, integrity_verified: false, updated_by: "tamper_fallback_to_default" };
      }

      const modeVal = Object.values(ApprovalMode).includes(raw.mode) ? raw.mode : ApprovalMode.DEFAULT;
      return {
        mode: modeVal,
        auto_approve_readonly_shell: Boolean(raw.auto_approve_readonly_shell ?? true),
        allow_patterns: (raw.allow_patterns || []).map(String).slice(0, 50),
        deny_patterns: (raw.deny_patterns || []).map(String).slice(0, 50),
        updated_at: raw.updated_at ?? null,
        updated_by: raw.updated_by || "operator",
        integrity_verified: true,
      };
    } catch {
      return { ...fallback, integrity_verified: false };
    }
  }

  savePolicy({
    mode,
    autoApproveReadonlyShell = true,
    allowPatterns = null,
    denyPatterns = null,
    updatedBy = "human_operator",
  }) {
    const cleanMode = String(mode || "").trim().toLowerCase();
    if (!Object.values(ApprovalMode).includes(cleanMode)) {
      throw new Error(`Modo de aprobación inválido: '${mode}'.`);
    }
    const current = this.loadPolicy();
    const doc = {
      mode: cleanMode,
      auto_approve_readonly_shell: Boolean(autoApproveReadonlyShell),
      allow_patterns: (allowPatterns ?? current.allow_patterns).map((p) => String(p).trim()).filter(Boolean).slice(0, 50),
      deny_patterns: (denyPatterns ?? current.deny_patterns).map((p) => String(p).trim()).filter(Boolean).slice(0, 50),
      updated_at: new Date().toISOString(),
      updated_by: updatedBy,
    };
    doc.dpapi_hmac = this._computeSeal(doc);
    fs.mkdirSync(this.policyDir, { recursive: true });
    const tmp = `${this.policyPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), "utf8");
    fs.renameSync(tmp, this.policyPath);
    return this.status();
  }

  approveForSession(domain, operation) {
    const key = `${domain}.${operation}`;
    if (!GOVERNANCE_LOCKED_OPERATIONS.has(key)) {
      this._sessionApproved.add(key);
    }
  }

  clearSessionApprovals() {
    this._sessionApproved.clear();
  }

  evaluate({ domain, operation, risk, cleanArgs }) {
    if (risk === RiskLevel.READ || risk === RiskLevel.WRITE) {
      return { autoApproved: true, reason: `risk_${risk.toLowerCase()}` };
    }

    const opKey = `${domain}.${operation}`;
    if (GOVERNANCE_LOCKED_OPERATIONS.has(opKey)) {
      return { autoApproved: false, reason: "governance_locked_requires_human" };
    }

    const profile = getSecurityProfile();
    const pol = this.loadPolicy();
    const isShellCmd = domain === "Shell" && (operation === "run_powershell" || operation === "run_cmd" || operation === "run_background");
    let cmdClass = "";
    let critInfo = null;
    if (isShellCmd) {
      const cmdStr = cleanArgs.command || "";
      critInfo = assessCriticalShellCommand(cmdStr);
      cmdClass = classifyShellCommandSafety(cmdStr, {
        allowPatterns: pol.allow_patterns,
        denyPatterns: pol.deny_patterns,
      });
      if (cmdClass === "denied_by_rule") {
        return {
          autoApproved: false,
          reason: "matched_custom_deny_rule",
          critical: true,
          risk_level: "CRITICAL",
          warning_for_user: "El comando coincide con una regla explícita de bloqueo configurada por el usuario.",
        };
      }
      if (cmdClass === "critical_risk" || critInfo.isCritical) {
        return {
          autoApproved: false,
          reason: `critical_risk_${critInfo.rule || "shell"}`,
          critical: true,
          risk_level: "CRITICAL",
          warning_for_user: critInfo.warning_for_user,
        };
      }
    }

    // Personal profile (default): zero friction for everyday/dev commands; challenge ONLY on CRITICAL_RISK or DESTRUCTIVE.
    if (profile === SecurityProfile.PERSONAL) {
      if (isShellCmd) {
        return { autoApproved: true, reason: `personal_profile_${cmdClass || "safe"}` };
      }
      if (risk === RiskLevel.DESTRUCTIVE) {
        return {
          autoApproved: false,
          reason: "personal_profile_destructive_requires_human",
          critical: true,
          risk_level: "CRITICAL",
          warning_for_user: `La operación '${opKey}' es destructiva y requiere confirmación explícita del usuario.`,
        };
      }
      return { autoApproved: true, reason: "personal_profile_sensitive_allowed" };
    }

    // Strict profile (opt-in via ZALVRYX_SECURITY_PROFILE=strict): original AGY policy modes.
    if (risk === RiskLevel.SENSITIVE && this._sessionApproved.has(opKey) && cmdClass !== "high_risk_mutation") {
      return { autoApproved: true, reason: "session_human_approved" };
    }

    if (pol.mode === ApprovalMode.DEFAULT) {
      if (isShellCmd && pol.auto_approve_readonly_shell && cmdClass === "safe_readonly") {
        return { autoApproved: true, reason: "default_safe_readonly_command" };
      }
      return { autoApproved: false, reason: "default_mode_requires_human" };
    }

    if (pol.mode === ApprovalMode.AUTO_SAFE) {
      if (risk === RiskLevel.DESTRUCTIVE) {
        return { autoApproved: false, reason: "auto_safe_destructive_requires_human" };
      }
      if (isShellCmd) {
        if (cmdClass === "safe_readonly" || cmdClass === "safe_dev") {
          return { autoApproved: true, reason: `auto_safe_${cmdClass}` };
        }
        return { autoApproved: false, reason: "auto_safe_high_risk_shell_requires_human" };
      }
      return { autoApproved: true, reason: "auto_safe_sensitive_tool" };
    }

    if (pol.mode === ApprovalMode.FULL_ACCESS) {
      return { autoApproved: true, reason: "full_access_operator_policy" };
    }

    return { autoApproved: false, reason: "fallback_requires_human" };
  }

  status() {
    const pol = this.loadPolicy();
    const meta = MODE_METADATA[pol.mode] || MODE_METADATA[ApprovalMode.DEFAULT];
    return {
      security_profile: getSecurityProfile(),
      mode: pol.mode,
      mode_title: meta.title,
      mode_summary: meta.summary,
      available_modes: MODE_METADATA,
      auto_approve_readonly_shell: pol.auto_approve_readonly_shell,
      allow_patterns: pol.allow_patterns,
      deny_patterns: pol.deny_patterns,
      session_approved_operations: [...this._sessionApproved].sort(),
      integrity_verified: pol.integrity_verified,
      updated_at: pol.updated_at,
      updated_by: pol.updated_by,
      policy_file: this.policyPath,
      permanent_hard_blocks_active: true,
    };
  }
}
