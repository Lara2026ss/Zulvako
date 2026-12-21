/** Domain 11: Security — AGY Approval Modes, Command Rules, DPAPI Vault, Quarantine & SHA-256 Audit Verification. */

import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { FORBIDDEN_SPOOF_KEYS } from "../security/index.mjs";

export function createSecurityDomain() {
  const dom = new DomainDefinition(
    "Security",
    "Gobernanza de modos de aprobación (default, auto_safe, full_access), bóveda Windows DPAPI + AES-256-GCM, cuarentena e integridad SHA-256."
  );

  dom.register({
    name: "policy_status",
    description: "Inspecciona modo de aprobación activo, reglas de comandos, estado de la bóveda DPAPI e integridad de auditoría.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async (_args, { engine }) => ({
      anti_spoofing_enforced: true,
      forbidden_spoof_keys: [...FORBIDDEN_SPOOF_KEYS].sort(),
      approval_policy: engine.policyManager.status(),
      human_gate_ttl_sec: engine.humanGate.ttlSeconds,
      pending_challenges: engine.humanGate.activeChallengesSummary(),
      vault: engine.vault.status(),
      audit_chain: engine.audit.verifyChain(),
      engine_metrics: engine.metrics,
    }),
  });

  dom.register({
    name: "set_approval_mode",
    description: "Cambia el modo de aprobación ('default', 'auto_safe', 'full_access') sellado con DPAPI. Siempre requiere verificación humana.",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z.object({
      mode: z.enum(["default", "auto_safe", "full_access"]),
      auto_approve_readonly_shell: z.boolean().default(true),
    }).strict(),
    handler: async (args, { engine }) =>
      engine.policyManager.savePolicy({
        mode: args.mode,
        autoApproveReadonlyShell: args.auto_approve_readonly_shell,
        updatedBy: "mcp_human_verified",
      }),
  });

  dom.register({
    name: "manage_command_rules",
    description: "Administra reglas regex allow/deny de comandos o limpia aprobaciones de sesión (siempre requiere verificación humana).",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z.object({
      action: z.enum(["add_allow", "remove_allow", "add_deny", "remove_deny", "clear_session"]),
      pattern: z.string().max(240).default(""),
    }).strict(),
    handler: async (args, { engine }) => {
      if (args.action === "clear_session") {
        engine.policyManager.clearSessionApprovals();
        return engine.policyManager.status();
      }
      const pat = args.pattern.trim();
      if (!pat) throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "Debes proporcionar 'pattern' para esta acción.");
      try {
        new RegExp(pat);
      } catch (err) {
        throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `Expresión regular inválida: ${err.message}`);
      }
      const cur = engine.policyManager.loadPolicy();
      const allows = [...cur.allow_patterns];
      const denies = [...cur.deny_patterns];

      if (args.action === "add_allow" && !allows.includes(pat)) allows.push(pat);
      else if (args.action === "remove_allow") {
        const i = allows.indexOf(pat);
        if (i >= 0) allows.splice(i, 1);
      } else if (args.action === "add_deny" && !denies.includes(pat)) denies.push(pat);
      else if (args.action === "remove_deny") {
        const i = denies.indexOf(pat);
        if (i >= 0) denies.splice(i, 1);
      }

      return engine.policyManager.savePolicy({
        mode: cur.mode,
        autoApproveReadonlyShell: cur.auto_approve_readonly_shell,
        allowPatterns: allows,
        denyPatterns: denies,
        updatedBy: "mcp_human_verified_rules",
      });
    },
  });

  dom.register({
    name: "vault_store",
    description: "Guarda un secreto cifrado con Windows DPAPI + AES-256-GCM en la bóveda local sin exponer su valor.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      name: z.string().regex(/^[a-zA-Z0-9_.-]{1,120}$/),
      secret_value: z.string().min(1).max(16_384),
    }).strict(),
    handler: async (args, { engine }) => {
      try {
        return engine.vault.storeSecret(args.name, args.secret_value);
      } catch (err) {
        throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, err.message);
      }
    },
  });

  dom.register({
    name: "vault_list",
    description: "Lista únicamente los nombres y metadatos de los secretos almacenados en la bóveda DPAPI.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async (_args, { engine }) => engine.vault.status(),
  });

  dom.register({
    name: "verify_audit_integrity",
    description: "Verifica criptográficamente la cadena SHA-256 del registro de auditoría.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async (_args, { engine }) => engine.audit.verifyChain(),
  });

  dom.register({
    name: "read_audit_log",
    description: "Consulta las entradas recientes sanitizadas del registro de auditoría.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ limit: z.number().int().min(1).max(200).default(30) }).strict(),
    handler: async (args, { engine }) => {
      const entries = engine.audit.readRecent(args.limit);
      return { count: entries.length, entries };
    },
  });

  dom.register({
    name: "rotate_vault_key",
    description: "Rota la clave maestra DPAPI y re-cifra los secretos locales (requiere verificación humana).",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z.object({}).strict(),
    handler: async (_args, { engine }) => engine.vault.rotateMasterKey(),
  });

  dom.register({
    name: "quarantine_credential",
    description: "Registra una credencial como comprometida en cuarentena local.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      credential_name: z.string().min(1).max(120),
      reason: z.string().max(300).default("manual_quarantine"),
    }).strict(),
    handler: async (args, { engine }) => engine.vault.quarantine(args.credential_name, "", args.reason),
  });

  dom.register({
    name: "purge_vault",
    description: "Elimina permanentemente las claves y secretos de la bóveda DPAPI (requiere verificación humana).",
    risk: RiskLevel.DESTRUCTIVE,
    inputSchema: z.object({}).strict(),
    handler: async (_args, { engine }) => engine.vault.purge(),
  });

  return dom;
}
