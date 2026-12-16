/** Anti-Spoofing Human Verification Gate (Out-of-Band Challenge-Response, Native Windows Modal & MCP Elicitation). */

import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ErrorCode, RiskLevel, ZalvryxError } from "../contracts.mjs";
import { ApprovalPolicyManager } from "./approval-policy.mjs";
import { redactData } from "./redactor.mjs";

export const FORBIDDEN_SPOOF_KEYS = new Set([
  "confirm", "confirmed", "force", "skipconfirmation", "skip_confirmation",
  "skipconfirm", "bypassauth", "bypass_auth", "bypasssecurity",
  "allowelevated", "allow_elevated", "alwaysadminmode",
  "noconfirm", "autoapprove", "auto_approve",
]);

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

export class HumanVerificationGate {
  constructor({ ttlSeconds = 180, operatorDir = null, policyManager = null } = {}) {
    this.ttlSeconds = ttlSeconds;
    this._secretKey = crypto.randomBytes(32);
    this._challenges = new Map();
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    this.operatorDir = path.resolve(operatorDir || path.join(localApp, "ZalvryxHost", "security"));
    this.policyManager = policyManager || new ApprovalPolicyManager({ policyDir: this.operatorDir });
  }

  rejectSpoofArguments(rawArgs) {
    if (!rawArgs || typeof rawArgs !== "object") return;
    for (const key of Object.keys(rawArgs)) {
      const norm = key.trim().toLowerCase().replace(/-/g, "_");
      if (FORBIDDEN_SPOOF_KEYS.has(norm) || FORBIDDEN_SPOOF_KEYS.has(norm.replace(/_/g, ""))) {
        throw new ZalvryxError(
          ErrorCode.SECURITY_VIOLATION,
          `[ANTI_SPOOFING] El parámetro '${key}' está prohibido. Ningún agente puede auto-aprobar operaciones sensibles o destructivas.`
        );
      }
    }
  }

  computePayloadHash(domain, operation, cleanArgs) {
    const filtered = {};
    for (const [k, v] of Object.entries(cleanArgs || {})) {
      if (k !== "challenge_id" && k !== "verification_code" && k !== "dry_run" && k !== "remember_for_session") {
        filtered[k] = v;
      }
    }
    return crypto
      .createHash("sha256")
      .update(canonicalJson({ domain, operation, args: filtered }), "utf8")
      .digest("hex");
  }

  _hmacCode(challengeId, code, payloadHash) {
    const msg = `${challengeId}:${String(code).trim().toUpperCase()}:${payloadHash}`;
    return crypto.createHmac("sha256", this._secretKey).update(msg, "utf8").digest("hex");
  }

  _purgeExpired() {
    const now = Date.now();
    for (const [cid, ch] of this._challenges.entries()) {
      if (now > ch.expiresAt || ch.used) {
        this._challenges.delete(cid);
      }
    }
  }

  issueChallenge({ domain, operation, risk, cleanArgs }) {
    this._purgeExpired();
    const challengeId = `zlv_ch_${crypto.randomBytes(6).toString("hex")}`;
    let rawCode = "";
    const rand = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      rawCode += ALPHABET[rand[i] % ALPHABET.length];
    }
    const payloadHash = this.computePayloadHash(domain, operation, cleanArgs);
    const now = Date.now();
    const ch = {
      challengeId,
      codeHmac: this._hmacCode(challengeId, rawCode, payloadHash),
      payloadHash,
      domain,
      operation,
      risk,
      createdAt: now,
      expiresAt: now + this.ttlSeconds * 1000,
      used: false,
    };
    this._challenges.set(challengeId, ch);
    this._deliverOutOfBand(ch, rawCode, cleanArgs);
    return { challenge: ch, rawCode };
  }

  _deliverOutOfBand(ch, rawCode, cleanArgs) {
    try {
      fs.mkdirSync(this.operatorDir, { recursive: true });
      const promptFile = path.join(this.operatorDir, "active_human_challenges.json");
      let existing = {};
      if (fs.existsSync(promptFile)) {
        try {
          existing = JSON.parse(fs.readFileSync(promptFile, "utf8"));
        } catch {
          existing = {};
        }
      }
      existing[ch.challengeId] = {
        domain: ch.domain,
        operation: ch.operation,
        risk: ch.risk,
        verification_code: rawCode,
        args_preview: redactData(cleanArgs),
      };
      fs.writeFileSync(promptFile, JSON.stringify(existing, null, 2), "utf8");
      process.stderr.write(
        `[ZALVRYX HUMAN GATE] ${ch.domain}.${ch.operation} (${ch.risk}) | challenge_id=${ch.challengeId} | CODIGO HUMANO=${rawCode}\n`
      );
    } catch {
      // non-fatal delivery error
    }
  }

  _promptNativeWindowsModal({ domain, operation, risk, cleanArgs }) {
    if (process.env.ZALVRYX_GUI_PROMPT !== "1") return null;
    try {
      const preview = JSON.stringify(redactData(cleanArgs)).slice(0, 320).replace(/'/g, "''");
      const msg = [
        "Un agente MCP solicita ejecutar una operación:",
        "",
        `Dominio: ${domain}`,
        `Operación: ${operation}`,
        `Nivel de riesgo: ${risk}`,
        `Parámetros: ${preview}`,
        "",
        "¿Autorizas esta acción?",
      ].join("`n");
      const ps = [
        "Add-Type -AssemblyName PresentationFramework",
        `$r = [System.Windows.MessageBox]::Show('${msg}', 'Zalvryx Host — Verificación Humana', [System.Windows.MessageBoxButton]::YesNo, [System.Windows.MessageBoxImage]::Warning, [System.Windows.MessageBoxResult]::No, [System.Windows.MessageBoxOptions]::DefaultDesktopOnly)`,
        "[Console]::Write($r.ToString())",
      ].join("; ");
      const encoded = Buffer.from(ps, "utf16le").toString("base64");
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        { encoding: "utf8", timeout: 120_000, windowsHide: true }
      ).trim();
      return out === "Yes";
    } catch {
      return null;
    }
  }

  async _promptAgentNotchBar({ domain, operation, risk, cleanArgs }) {
    if (process.env.ZALVRYX_AGENT_NOTCH === "0" || process.env.ZALVRYX_GUI_PROMPT === "0") {
      return null;
    }
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const notchDir = process.env.AGENT_NOTCH_DATA_DIR || path.join(localApp, "AgentNotch");
    const tokenPath = path.join(notchDir, "auth.token");
    if (!fs.existsSync(tokenPath)) return null;

    let token = "";
    try {
      token = fs.readFileSync(tokenPath, "utf8").trim();
    } catch {
      return null;
    }
    if (!token) return null;

    let port = 47891;
    const settingsPath = path.join(notchDir, "settings.json");
    if (fs.existsSync(settingsPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
        if (typeof parsed?.port === "number" && parsed.port >= 1024 && parsed.port <= 65535) {
          port = parsed.port;
        }
      } catch {
        // Use default port 47891
      }
    }

    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      const healthRes = await fetch(`${baseUrl}/health`, {
        method: "GET",
        signal: AbortSignal.timeout(200),
      });
      if (!healthRes.ok) return null;
      const health = await healthRes.json();
      if (health?.ok !== true || health?.service !== "agent-notch") {
        return null;
      }
    } catch {
      return null;
    }

    let result;
    try {
      const reqRes = await fetch(`${baseUrl}/permissions/request`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Agent-Notch-Token": token,
        },
        body: JSON.stringify({
          provider: "zalvryx",
          agentId: "zalvryx-host",
          toolName: `${domain}.${operation}`,
          summary: `Zalvryx Host · ${domain}.${operation}`,
          commandOrPath: `${domain}.${operation}`,
          riskLevel: risk,
          allowSessionRemember: risk === RiskLevel.SENSITIVE,
          rawArgs: redactData(cleanArgs || {}),
          timeoutMs: 90_000,
        }),
        signal: AbortSignal.timeout(95_000),
      });
      if (!reqRes.ok) return null;
      result = await reqRes.json();
    } catch {
      return null;
    }

    if (result?.decision === "allow") {
      if (result?.rememberForSession === true && risk === RiskLevel.SENSITIVE) {
        this.policyManager.approveForSession(domain, operation);
      }
      return { verified: true, method: "agent_notch_bar" };
    }

    if (result?.decision === "deny") {
      throw new ZalvryxError(
        ErrorCode.PERMISSION_DENIED,
        "La persona usuaria rechazó la acción desde Agent Notch."
      );
    }

    return null;
  }

  async verifyOrChallenge({
    domain,
    operation,
    risk,
    cleanArgs,
    challengeId = null,
    verificationCode = null,
    rememberForSession = false,
    elicitCallback = null,
  }) {
    // 1. Validar reto Challenge-Response explícito
    if (challengeId && verificationCode) {
      const cid = String(challengeId).trim();
      const ch = this._challenges.get(cid);
      if (!ch || Date.now() > ch.expiresAt || ch.used) {
        this._challenges.delete(cid);
        throw new ZalvryxError(
          ErrorCode.CHALLENGE_EXPIRED,
          "El challenge_id no existe, ya fue utilizado o expiró. Solicita una nueva verificación al usuario."
        );
      }
      const currentHash = this.computePayloadHash(domain, operation, cleanArgs);
      if (
        currentHash.length !== ch.payloadHash.length ||
        !crypto.timingSafeEqual(Buffer.from(currentHash, "utf8"), Buffer.from(ch.payloadHash, "utf8"))
      ) {
        this._challenges.delete(cid);
        throw new ZalvryxError(
          ErrorCode.CHALLENGE_MISMATCH,
          "[ANTI_SPOOFING] Los parámetros de la operación cambiaron respecto al reto aprobado. Reto invalidado."
        );
      }
      const expectedMac = this._hmacCode(ch.challengeId, verificationCode, currentHash);
      if (
        expectedMac.length !== ch.codeHmac.length ||
        !crypto.timingSafeEqual(Buffer.from(expectedMac, "utf8"), Buffer.from(ch.codeHmac, "utf8"))
      ) {
        throw new ZalvryxError(ErrorCode.PERMISSION_DENIED, "Código de verificación humana incorrecto.");
      }
      ch.used = true;
      this._challenges.delete(cid);
      if (rememberForSession && risk === RiskLevel.SENSITIVE) {
        this.policyManager.approveForSession(domain, operation);
      }
      return { verified: true, method: "challenge_response", challenge_id: cid };
    }

    // 2. Evaluar política estilo AGY (default / auto_safe / full_access)
    const decision = this.policyManager.evaluate({ domain, operation, risk, cleanArgs });
    if (decision.autoApproved) {
      return { verified: true, method: decision.reason };
    }

    // 3. MCP Elicitation en vivo si el cliente lo soporta
    if (typeof elicitCallback === "function") {
      const approved = await elicitCallback(`Autorizar ${domain}.${operation} (${risk})`, redactData(cleanArgs));
      if (approved) return { verified: true, method: "mcp_elicitation" };
      throw new ZalvryxError(ErrorCode.PERMISSION_DENIED, "La persona usuaria rechazó la solicitud mediante MCP Elicitation.");
    }

    // 3.5. Agent Notch Dynamic Bar (si está activo y ZALVRYX_AGENT_NOTCH !== "0")
    const notchResult = await this._promptAgentNotchBar({ domain, operation, risk, cleanArgs });
    if (notchResult) return notchResult;

    // 4. Diálogo nativo Windows si ZALVRYX_GUI_PROMPT=1
    const modal = this._promptNativeWindowsModal({ domain, operation, risk, cleanArgs });
    if (modal === true) return { verified: true, method: "native_windows_modal" };
    if (modal === false) {
      throw new ZalvryxError(ErrorCode.PERMISSION_DENIED, "La persona usuaria rechazó la acción en el diálogo nativo de Windows.");
    }

    // 5. Emitir reto Challenge-Response estructurado
    const { challenge: ch, rawCode } = this.issueChallenge({ domain, operation, risk, cleanArgs });
    const isCritical = Boolean(decision.critical || decision.risk_level === "CRITICAL" || risk === RiskLevel.DESTRUCTIVE);
    const warningForUser =
      decision.warning_for_user ||
      `La operación '${domain}.${operation}' (${risk}) implica un riesgo alto y requiere confirmación humana explícita.`;
    const instruction =
      "Detente, advierte al usuario del riesgo exacto y pídele que confirme repitiendo el código antes de reintentar.";
    throw new ZalvryxError(
      ErrorCode.HUMAN_VERIFICATION_REQUIRED,
      `${warningForUser} ${instruction}`,
      {
        challenge: {
          requires_user_confirmation: true,
          risk_level: isCritical ? "CRITICAL" : String(risk),
          warning_for_user: warningForUser,
          challenge_id: ch.challengeId,
          challenge_code: rawCode,
          expires_in_sec: this.ttlSeconds,
          instruction,
          domain,
          operation,
          risk,
          payload_sha256: ch.payloadHash,
        },
      }
    );
  }

  activeChallengesSummary() {
    this._purgeExpired();
    const now = Date.now();
    return [...this._challenges.values()].map((c) => ({
      challenge_id: c.challengeId,
      domain: c.domain,
      operation: c.operation,
      risk: c.risk,
      remaining_sec: Math.max(0, Math.floor((c.expiresAt - now) / 1000)),
    }));
  }
}
