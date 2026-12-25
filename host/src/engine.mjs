/** Async Execution Engine with Concurrency Semaphore, Rate Limiting, Strict Zod Validation, AGY Human Gate & Audit. */

import { performance } from "node:perf_hooks";
import { ZodError } from "zod";
import {
  ErrorCode,
  RiskLevel,
  ZulvakoError,
  createErrorEnvelope,
  createSuccessEnvelope,
} from "./contracts.mjs";
import {
  ApprovalPolicyManager,
  HumanVerificationGate,
  LocalDpapiVault,
  TamperEvidentAuditLog,
  assessCriticalShellCommand,
  redactData,
  redactString,
} from "./security/index.mjs";

export function zodSchemaToSimpleJson(schema) {
  if (!schema || !schema._def) return { type: "object" };
  const def = schema._def;
  const typeName = def.typeName;
  if (typeName === "ZodDefault") {
    return { ...zodSchemaToSimpleJson(def.innerType), default: def.defaultValue() };
  }
  if (typeName === "ZodOptional" || typeName === "ZodNullable") {
    return zodSchemaToSimpleJson(def.innerType);
  }
  if (typeName === "ZodString") return { type: "string", description: def.description };
  if (typeName === "ZodNumber") return { type: "number", description: def.description };
  if (typeName === "ZodBoolean") return { type: "boolean", description: def.description };
  if (typeName === "ZodEnum") return { type: "string", enum: def.values, description: def.description };
  if (typeName === "ZodArray") return { type: "array", items: zodSchemaToSimpleJson(def.type) };
  if (typeName === "ZodRecord") return { type: "object", additionalProperties: true };
  if (typeName === "ZodObject") {
    const shape = typeof def.shape === "function" ? def.shape() : def.shape;
    const properties = {};
    const required = [];
    for (const [k, v] of Object.entries(shape)) {
      properties[k] = zodSchemaToSimpleJson(v);
      const vn = v?._def?.typeName;
      if (vn !== "ZodOptional" && vn !== "ZodDefault" && vn !== "ZodNullable") {
        required.push(k);
      }
    }
    return { type: "object", properties, required, additionalProperties: false };
  }
  return { type: "object" };
}

export class DomainDefinition {
  constructor(name, description) {
    this.name = name;
    this.description = description;
    this.operations = new Map();
  }

  register({ name, description, risk, inputSchema, handler, timeoutSec = 30, rateLimitPerMin = 120 }) {
    this.operations.set(name, {
      name,
      description,
      risk,
      inputSchema,
      handler,
      timeoutSec,
      rateLimitPerMin,
    });
    return this;
  }

  toMcpInputSchema() {
    const opNames = [...this.operations.keys()].sort();
    const summaries = opNames.map((op) => `${op} [${this.operations.get(op).risk}]`);
    return {
      type: "object",
      properties: {
        operation: {
          type: "string",
          enum: opNames,
          description: `Operación en ${this.name}: ${summaries.join(", ")}`,
        },
        args: {
          type: "object",
          description: "Parámetros estructurados de la operación.",
          additionalProperties: true,
        },
        dry_run: {
          type: "boolean",
          default: false,
          description: "Simula la operación sin mutar el sistema.",
        },
        challenge_id: {
          type: "string",
          description: "Identificador del reto emitido por Zulvako Human Gate.",
        },
        verification_code: {
          type: "string",
          description: "Código de 6 caracteres proporcionado por la persona usuaria.",
        },
        remember_for_session: {
          type: "boolean",
          default: false,
          description: "Aprueba esta operación SENSITIVE durante el resto de la sesión tras validar el código.",
        },
      },
      required: ["operation"],
      additionalProperties: true,
    };
  }
}

export class ExecutionEngine {
  constructor({ maxConcurrency = 16, auditLog = null, humanGate = null, vault = null } = {}) {
    this.domains = new Map();
    this.flatAliases = new Map();
    this.maxConcurrency = maxConcurrency;
    this._inFlight = 0;
    this._waitQueue = [];
    this._rateWindows = new Map();

    this.audit = auditLog || new TamperEvidentAuditLog();
    this.vault = vault || new LocalDpapiVault();
    if (humanGate) {
      this.humanGate = humanGate;
    } else {
      const pm = new ApprovalPolicyManager({ vault: this.vault });
      this.humanGate = new HumanVerificationGate({ policyManager: pm });
    }
    this.policyManager = this.humanGate.policyManager;
    this.metrics = { total: 0, ok: 0, errors: 0 };
  }

  registerDomain(domainDef) {
    this.domains.set(domainDef.name, domainDef);
    const dLow = domainDef.name.toLowerCase();
    for (const opName of domainDef.operations.keys()) {
      this.flatAliases.set(`zulvako_${dLow}_${opName}`.toLowerCase(), [domainDef.name, opName]);
      this.flatAliases.set(`${dLow}_${opName}`.toLowerCase(), [domainDef.name, opName]);
    }
  }

  async _acquireSlot() {
    if (this._inFlight < this.maxConcurrency) {
      this._inFlight++;
      return;
    }
    await new Promise((resolve) => this._waitQueue.push(resolve));
  }

  _releaseSlot() {
    const next = this._waitQueue.shift();
    if (next) {
      next();
      return;
    }
    this._inFlight = Math.max(0, this._inFlight - 1);
  }

  _checkRateLimit(key, limitPerMin) {
    const now = Date.now();
    let arr = this._rateWindows.get(key);
    if (!arr) {
      arr = [];
      this._rateWindows.set(key, arr);
    }
    while (arr.length > 0 && now - arr[0] > 60_000) {
      arr.shift();
    }
    if (arr.length >= limitPerMin) {
      throw new ZulvakoError(ErrorCode.RATE_LIMITED, `Límite de frecuencia alcanzado para '${key}' (${limitPerMin}/min).`);
    }
    arr.push(now);
  }

  _resolveTarget(toolOrDomain, rawPayload) {
    let matched = null;
    for (const [dName, dDef] of this.domains.entries()) {
      if (dName.toLowerCase() === String(toolOrDomain).toLowerCase()) {
        matched = dDef;
        break;
      }
    }

    let opName = String(rawPayload.operation || rawPayload.action || "").trim();
    if (!matched) {
      const alias = this.flatAliases.get(String(toolOrDomain).toLowerCase());
      if (alias) {
        matched = this.domains.get(alias[0]);
        opName = alias[1];
      }
    }

    if (!matched) {
      throw new ZulvakoError(ErrorCode.NOT_FOUND, `Dominio o herramienta desconocida: '${toolOrDomain}'.`);
    }

    const spec = matched.operations.get(opName);
    if (!spec) {
      const avail = [...matched.operations.keys()].sort().join(", ");
      throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `Operación '${opName}' no válida en '${matched.name}'. Disponibles: ${avail}`);
    }

    const shape = spec.inputSchema?._def?.shape;
    const fields = typeof shape === "function" ? shape() : shape || {};
    const excluded = new Set(["operation", "args"]);
    if (!("operation" in rawPayload) && !("action" in fields)) {
      excluded.add("action");
    }

    const merged = {};
    for (const [k, v] of Object.entries(rawPayload)) {
      if (!excluded.has(k)) merged[k] = v;
    }
    if (rawPayload.args && typeof rawPayload.args === "object" && !Array.isArray(rawPayload.args)) {
      Object.assign(merged, rawPayload.args);
    }

    return { domainDef: matched, spec, mergedArgs: merged };
  }

  async execute(toolOrDomain, rawPayload = {}, { elicitCallback = null } = {}) {
    const start = performance.now();
    const payload = rawPayload && typeof rawPayload === "object" ? { ...rawPayload } : {};
    let domainName = String(toolOrDomain);
    let opName = String(payload.operation || payload.action || "unknown");
    let risk = RiskLevel.READ;
    this.metrics.total++;

    try {
      // 1. Anti-spoofing check on outer payload and nested args
      this.humanGate.rejectSpoofArguments(payload);
      if (payload.args && typeof payload.args === "object") {
        this.humanGate.rejectSpoofArguments(payload.args);
      }

      const { domainDef, spec, mergedArgs } = this._resolveTarget(toolOrDomain, payload);
      domainName = domainDef.name;
      opName = spec.name;
      risk = spec.risk;

      // 2. Rate limiting
      this._checkRateLimit(`${domainName}.${opName}`, spec.rateLimitPerMin);

      const dryRun = Boolean(mergedArgs.dry_run);
      const challengeId = mergedArgs.challenge_id ?? null;
      const verificationCode = mergedArgs.verification_code ?? null;
      const rememberForSession = Boolean(mergedArgs.remember_for_session);
      delete mergedArgs.dry_run;
      delete mergedArgs.challenge_id;
      delete mergedArgs.verification_code;
      delete mergedArgs.remember_for_session;

      // 3. Strict Zod validation
      let cleanArgs;
      try {
        cleanArgs = spec.inputSchema.parse(mergedArgs);
      } catch (zerr) {
        if (zerr instanceof ZodError) {
          const issues = zerr.issues.map((i) => ({ path: i.path.join(".") || "input", message: i.message, code: i.code }));
          const msg = issues.map((i) => `${i.path}: ${i.message}`).join("; ");
          const ze = new ZulvakoError(
            ErrorCode.INVALID_ARGUMENT,
            `Validación de esquema fallida en ${domainName}.${opName}: ${redactString(msg)}`
          );
          ze.zodIssues = issues;
          throw ze;
        }
        throw zerr;
      }

      // 4. Dry-run short-circuit (never bypass CRITICAL_RISK shell confirmation)
      const isCriticalDryRunShell =
        domainName === "Shell" &&
        (opName === "run_powershell" || opName === "run_cmd" || opName === "run_background") &&
        assessCriticalShellCommand(cleanArgs.command || "").isCritical;

      if (dryRun && risk !== RiskLevel.READ && !isCriticalDryRunShell) {
        const durationMs = performance.now() - start;
        const auditId = this.audit.record({
          domain: domainName,
          operation: opName,
          risk,
          outcome: "dry_run",
          details: { args: cleanArgs },
        });
        this.metrics.ok++;
        const isPersonal = (process.env.ZULVAKO_SECURITY_PROFILE || "personal").toLowerCase() === "personal";
        let dryRisk = risk;
        let dryReqHuman = risk === RiskLevel.SENSITIVE || risk === RiskLevel.DESTRUCTIVE;
        if (domainName === "Shell" && isPersonal) {
          dryRisk = RiskLevel.READ;
          dryReqHuman = false;
        }
        const dryEnv = createSuccessEnvelope({
          domain: domainName,
          operation: opName,
          risk: dryRisk,
          durationMs,
          auditId,
          data: {
            dry_run: true,
            executed: false,
            would_execute: `${domainName}.${opName}`,
            risk: dryRisk,
            requires_human_verification: dryReqHuman,
            requires_user_confirmation: dryReqHuman,
            validated_args: redactData(cleanArgs),
          },
        });
        dryEnv.requires_user_confirmation = dryReqHuman;
        return dryEnv;
      }

      // 5. AGY Approval Policy + Anti-Spoofing Human Gate
      const gateRes = await this.humanGate.verifyOrChallenge({
        domain: domainName,
        operation: opName,
        risk,
        cleanArgs,
        challengeId,
        verificationCode,
        rememberForSession,
        elicitCallback,
      });

      // 6. Execute within concurrency slot + timeout
      await this._acquireSlot();
      let rawOut;
      try {
        const timeoutMs = Math.max(1000, (spec.timeoutSec || 30) * 1000);
        let timerId;
        const timeoutPromise = new Promise((_, reject) => {
          timerId = setTimeout(() => {
            reject(new ZulvakoError(ErrorCode.TIMEOUT, `Tiempo límite excedido (${spec.timeoutSec}s) en ${domainName}.${opName}.`));
          }, timeoutMs);
        });
        try {
          rawOut = await Promise.race([
            Promise.resolve(spec.handler(cleanArgs, { engine: this })),
            timeoutPromise,
          ]);
        } finally {
          clearTimeout(timerId);
        }
      } finally {
        this._releaseSlot();
      }

      const sanitizedOut = redactData(rawOut);
      const durationMs = performance.now() - start;
      const auditId = this.audit.record({
        domain: domainName,
        operation: opName,
        risk,
        outcome: "success",
        details: { duration_ms: Number(durationMs.toFixed(2)), approval_method: gateRes.method },
      });
      this.metrics.ok++;
      return createSuccessEnvelope({
        domain: domainName,
        operation: opName,
        risk,
        durationMs,
        auditId,
        data: sanitizedOut,
      });
    } catch (err) {
      this.metrics.errors++;
      const durationMs = performance.now() - start;
      if (err instanceof ZulvakoError) {
        const safeMsg = redactString(err.safeMessage);
        const auditId = this.audit.record({
          domain: domainName,
          operation: opName,
          risk,
          outcome: `denied:${err.code}`,
          details: { message: safeMsg },
        });
        const env = createErrorEnvelope({
          domain: domainName,
          operation: opName,
          risk,
          durationMs,
          auditId,
          code: err.code,
          message: safeMsg,
          challenge: err.challenge,
        });
        if (err.zodIssues) {
          env.zod_issues = err.zodIssues;
          if (env.error) env.error.zod_issues = err.zodIssues;
        }
        return env;
      }

      const safeMsg = redactString(`Error operativo en ${domainName}.${opName}: ${err?.message || String(err)}`);
      const auditId = this.audit.record({
        domain: domainName,
        operation: opName,
        risk,
        outcome: "error",
        details: { message: safeMsg },
      });
      return createErrorEnvelope({
        domain: domainName,
        operation: opName,
        risk,
        durationMs,
        auditId,
        code: ErrorCode.EXECUTION_ERROR,
        message: safeMsg,
      });
    }
  }
}
