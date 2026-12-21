/**
 * ZULVAKO STUDIO MCP v5.0 — KERNEL
 * Registers 4 consolidated Zulvako-style MCP mega-tools (RobloxStudio, Blender, VideoEditor, StudioPipeline)
 * with self-documenting schemas, safe prototype-free dispatch, flat+nested argument merging,
 * backward-compatible subdomain routing, and AbortSignal cancellation.
 */
import { StudioBridge } from "../bridge/studio-bridge.mjs";
import { BlenderBridge } from "../bridge/blender-bridge.mjs";

export class RobloxKernel {
  constructor(options = {}) {
    this.rootDir = options.rootDir;
    this.version = options.version || "5.0.0";
    this.bridge = new StudioBridge({
      rootDir: this.rootDir,
      port: options.port,
      host: options.host,
      enableNative: options.enableNative !== false,
    });
    this.blender = new BlenderBridge({
      rootDir: this.rootDir,
      port: options.blenderPort,
      host: options.blenderHost,
    });
    this.subdomains = new Map();
    this.megaDomains = new Map();
    // Backward-compatible alias pointing to subdomains
    this.domains = this.subdomains;
  }

  async init() {
    await this.bridge.start();
  }

  async shutdown() {
    await this.bridge.stop();
  }

  registerDomain(def) {
    const opsList = Object.keys(def.operations);
    const opHints = Object.entries(def.operations)
      .map(([opName, opDef]) => {
        const paramKeys = opDef.params ? Object.keys(opDef.params) : [];
        return paramKeys.length > 0 ? `${opName}(${paramKeys.join(",")})` : opName;
      })
      .join(" | ");

    const inputSchema = {
      type: "object",
      additionalProperties: true,
      properties: {
        operation: {
          type: "string",
          enum: opsList,
          description: `Operación a ejecutar en ${def.name}.`,
        },
        action: {
          type: "string",
          enum: opsList,
          description: "Alias de interoperabilidad para 'operation' (estilo Zulvako).",
        },
        args: {
          type: "object",
          additionalProperties: true,
          description: "Argumentos específicos de la operación (también se aceptan parámetros planos).",
        },
        sessionId: {
          type: "string",
          description: "Opcional: ID de sesión/studio_id específica de Roblox Studio si hay varias abiertas.",
        },
        datamodelType: {
          type: "string",
          enum: ["Edit", "Server", "Client"],
          description: "Opcional: DataModel objetivo en Roblox Studio (Edit por defecto, o Server/Client durante Playtest).",
        },
        timeoutMs: {
          type: "number",
          description: "Opcional: timeout personalizado en ms (500 a 300000).",
        },
      },
      required: ["operation"],
    };

    this.subdomains.set(def.name, {
      ...def,
      opsList,
      opHints,
      inputSchema,
    });
  }

  registerMegaDomain(def) {
    const subdomainNames = (def.subdomains || []).filter((n) => this.subdomains.has(n));
    const subdomainSummaries = [];
    const allOps = [];

    for (const subName of subdomainNames) {
      const sub = this.subdomains.get(subName);
      subdomainSummaries.push(`${subName}(${sub.opsList.length})`);
      for (const opName of sub.opsList) {
        allOps.push(subdomainNames.length === 1 ? opName : `${subName}.${opName}`);
      }
    }

    const properties = {
      operation: {
        type: "string",
        description:
          subdomainNames.length === 1
            ? `Operación a ejecutar en ${def.name}: ${allOps.join(", ")}`
            : `Operación a ejecutar en ${def.name}. Acepta 'Subdomain.op' (ej. '${allOps[0] || ""}'), 'subtool' + 'operation', o nombre directo si es único.`,
      },
      action: {
        type: "string",
        description: "Alias de interoperabilidad para 'operation' (estilo Zulvako).",
      },
      args: {
        type: "object",
        additionalProperties: true,
        description: "Argumentos específicos de la operación (también se aceptan parámetros planos).",
      },
    };

    if (subdomainNames.length > 1) {
      properties.subtool = {
        type: "string",
        enum: subdomainNames,
        description: `Opcional: sub-dominio objetivo dentro de ${def.name} (${subdomainNames.join(", ")}).`,
      };
    }

    if (def.includeStudioRoutingParams) {
      properties.sessionId = {
        type: "string",
        description: "Opcional: ID de sesión/studio_id específica de Roblox Studio si hay varias abiertas.",
      };
      properties.datamodelType = {
        type: "string",
        enum: ["Edit", "Server", "Client"],
        description: "Opcional: DataModel objetivo en Roblox Studio (Edit por defecto, o Server/Client durante Playtest).",
      };
      properties.timeoutMs = {
        type: "number",
        description: "Opcional: timeout personalizado en ms (500 a 300000).",
      };
    }

    const inputSchema = {
      type: "object",
      additionalProperties: true,
      properties,
      required: ["operation"],
    };

    const hintBlock =
      subdomainNames.length === 1
        ? this.subdomains.get(subdomainNames[0]).opHints
        : `Sub-dominios: ${subdomainSummaries.join(", ")}. Ops: ${subdomainNames
            .map((n) => `${n}[${this.subdomains.get(n).opsList.join(", ")}]`)
            .join(" | ")}. Usa operation='Subdomain.op' o Guide.describe_op(operation='...') para parámetros.`;

    this.megaDomains.set(def.name, {
      name: def.name,
      description: def.description,
      subdomains: subdomainNames,
      totalOperations: allOps.length,
      hintBlock,
      inputSchema,
      annotations: def.annotations || {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    });
  }

  listTools() {
    if (this.megaDomains.size > 0) {
      return [...this.megaDomains.values()].map((m) => ({
        name: m.name,
        description: `${m.description} (${m.totalOperations} ops). ${m.hintBlock}`,
        inputSchema: m.inputSchema,
        annotations: m.annotations,
      }));
    }
    return [...this.subdomains.values()].map((d) => ({
      name: d.name,
      description: `${d.description} (${d.opsList.length} ops): ${d.opHints}`,
      inputSchema: d.inputSchema,
      annotations: d.annotations || {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    }));
  }

  getCatalog() {
    const subdomains = [];
    let totalOperations = 0;

    for (const d of this.subdomains.values()) {
      const operations = Object.entries(d.operations).map(([opName, opDef]) => ({
        name: opName,
        description: opDef.description || "",
        params: opDef.params || {},
        mode: typeof opDef.local === "function" ? "local+bridge" : "studio",
      }));
      totalOperations += operations.length;
      subdomains.push({
        name: d.name,
        description: d.description,
        count: operations.length,
        operations,
      });
    }

    const domains = [];
    if (this.megaDomains.size > 0) {
      for (const m of this.megaDomains.values()) {
        const operations = [];
        for (const subName of m.subdomains) {
          const sub = this.subdomains.get(subName);
          if (!sub) continue;
          for (const [opName, opDef] of Object.entries(sub.operations)) {
            operations.push({
              name: m.subdomains.length === 1 ? opName : `${subName}.${opName}`,
              subtool: subName,
              operation: opName,
              description: opDef.description || "",
              params: opDef.params || {},
              mode: typeof opDef.local === "function" ? "local+bridge" : "studio",
            });
          }
        }
        domains.push({
          name: m.name,
          description: m.description,
          subdomains: m.subdomains,
          count: operations.length,
          operations,
        });
      }
    } else {
      domains.push(...subdomains);
    }

    return {
      name: "Zulvako Studio",
      version: this.version,
      domainsCount: domains.length,
      subdomainsCount: subdomains.length,
      totalOperations,
      domains,
      subdomains,
    };
  }

  _resolveMegaTarget(mega, rawOperation, explicitSubtool) {
    // 1. "Subdomain.operation" syntax
    const dotIdx = rawOperation.indexOf(".");
    if (dotIdx > 0) {
      const subPrefix = rawOperation.slice(0, dotIdx);
      const opPart = rawOperation.slice(dotIdx + 1);
      const matchedSub = mega.subdomains.find((s) => s.toLowerCase() === subPrefix.toLowerCase());
      if (!matchedSub) {
        return {
          ok: false,
          errorCode: "UNKNOWN_SUBTOOL",
          error: `Sub-dominio '${subPrefix}' no existe en ${mega.name}. Disponibles: ${mega.subdomains.join(", ")}`,
        };
      }
      const sub = this.subdomains.get(matchedSub);
      const exactOp = sub.opsList.find((o) => o.toLowerCase() === opPart.toLowerCase());
      if (!exactOp) {
        const sug = sub.opsList.filter((o) => o.toLowerCase().includes(opPart.toLowerCase().slice(0, 4))).slice(0, 5);
        return {
          ok: false,
          errorCode: "UNKNOWN_OPERATION",
          error: `Operación '${opPart}' no existe en ${matchedSub}.${sug.length ? ` ¿Quisiste decir: ${sug.join(", ")}?` : ""} Disponibles: ${sub.opsList.join(", ")}`,
        };
      }
      return { ok: true, subDomainName: matchedSub, opName: exactOp };
    }

    // 2. Explicit `subtool` parameter
    if (explicitSubtool && typeof explicitSubtool === "string") {
      const matchedSub = mega.subdomains.find((s) => s.toLowerCase() === explicitSubtool.toLowerCase());
      if (!matchedSub) {
        return {
          ok: false,
          errorCode: "UNKNOWN_SUBTOOL",
          error: `Sub-dominio '${explicitSubtool}' no existe en ${mega.name}. Disponibles: ${mega.subdomains.join(", ")}`,
        };
      }
      const sub = this.subdomains.get(matchedSub);
      if (!Object.hasOwn(sub.operations, rawOperation)) {
        return {
          ok: false,
          errorCode: "UNKNOWN_OPERATION",
          error: `Operación '${rawOperation}' no existe en ${matchedSub}. Disponibles: ${sub.opsList.join(", ")}`,
        };
      }
      return { ok: true, subDomainName: matchedSub, opName: rawOperation };
    }

    // 3. Direct unique operation name across all subdomains in this mega-domain (case-insensitive)
    const rawLower = rawOperation.toLowerCase();
    const matches = [];
    for (const subName of mega.subdomains) {
      const sub = this.subdomains.get(subName);
      if (!sub) continue;
      const foundOp = sub.opsList.find((o) => o.toLowerCase() === rawLower);
      if (foundOp) matches.push({ subName, opName: foundOp });
    }

    if (matches.length === 1) {
      return { ok: true, subDomainName: matches[0].subName, opName: matches[0].opName };
    }

    if (matches.length > 1) {
      const qualified = matches.map((m) => `${m.subName}.${m.opName}`);
      return {
        ok: false,
        errorCode: "AMBIGUOUS_OPERATION",
        error: `Operación '${rawOperation}' es ambigua en ${mega.name}. Especifica 'Domain.op' o 'subtool': ${qualified.join(", ")}`,
        matches: qualified,
      };
    }

    const suggestions = [];
    const needle = rawLower.slice(0, Math.max(3, Math.floor(rawLower.length / 2)));
    for (const subName of mega.subdomains) {
      const sub = this.subdomains.get(subName);
      if (!sub) continue;
      for (const o of sub.opsList) {
        if (o.toLowerCase().includes(needle)) suggestions.push(`${subName}.${o}`);
      }
    }
    return {
      ok: false,
      errorCode: "UNKNOWN_OPERATION",
      error: `Operación '${rawOperation}' no existe en ${mega.name}.${suggestions.length ? ` Sugerencias: ${suggestions.slice(0, 6).join(", ")}.` : ""} Sub-dominios: ${mega.subdomains.join(", ")}`,
    };
  }

  async execute(toolName, rawArgs = {}, execOptions = {}) {
    const safeArgs = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
    const rawOperation = safeArgs.operation || safeArgs.action;

    let targetSubName = toolName;
    let targetOpName = rawOperation;

    const mega = this.megaDomains.get(toolName);
    if (mega) {
      if (!rawOperation || typeof rawOperation !== "string") {
        return {
          ok: false,
          errorCode: "MISSING_OPERATION",
          error: `Falta 'operation' (o 'action') en ${toolName}. Sub-dominios: ${mega.subdomains.join(", ")}`,
        };
      }
      const resolved = this._resolveMegaTarget(mega, rawOperation, safeArgs.subtool);
      if (!resolved.ok) return resolved;
      targetSubName = resolved.subDomainName;
      targetOpName = resolved.opName;
    }

    const domain = this.subdomains.get(targetSubName);
    if (!domain) {
      const available =
        this.megaDomains.size > 0
          ? [...this.megaDomains.keys()].join(", ")
          : [...this.subdomains.keys()].join(", ");
      return {
        ok: false,
        errorCode: "UNKNOWN_DOMAIN",
        error: `Dominio desconocido: '${toolName}'. Dominios disponibles: ${available}`,
      };
    }

    if (!targetOpName || typeof targetOpName !== "string") {
      return {
        ok: false,
        errorCode: "MISSING_OPERATION",
        error: `Falta 'operation' (o 'action') en ${targetSubName}. Disponibles: ${domain.opsList.join(", ")}`,
      };
    }

    if (!Object.hasOwn(domain.operations, targetOpName)) {
      return {
        ok: false,
        errorCode: "UNKNOWN_OPERATION",
        error: `Operación '${targetOpName}' no existe en ${targetSubName}. Disponibles: ${domain.opsList.join(", ")}`,
      };
    }

    const opDef = domain.operations[targetOpName];

    // Merge flat args + nested args seamlessly (guarded against arrays/null)
    const {
      operation: _op,
      action: _act,
      subtool: _sub,
      args: nestedArgs,
      sessionId,
      datamodelType,
      timeoutMs,
      ...flatRest
    } = safeArgs;
    const validNested = nestedArgs && typeof nestedArgs === "object" && !Array.isArray(nestedArgs) ? nestedArgs : {};
    const mergedArgs = {
      ...flatRest,
      ...validNested,
    };

    const resolvedSessionId = sessionId || mergedArgs.sessionId || mergedArgs.studioId;
    const resolvedDatamodel = datamodelType || mergedArgs.datamodelType;
    const resolvedTimeoutMs = timeoutMs ?? mergedArgs.timeoutMs ?? opDef.timeoutMs ?? 30_000;

    try {
      if (typeof opDef.local === "function") {
        return await opDef.local({
          kernel: this,
          bridge: this.bridge,
          nativeStudio: this.bridge.native,
          blender: this.blender,
          args: mergedArgs,
          sessionId: resolvedSessionId,
          datamodelType: resolvedDatamodel,
          timeoutMs: resolvedTimeoutMs,
          signal: execOptions.signal,
        });
      }

      return await this.bridge.dispatch(targetSubName, targetOpName, mergedArgs, {
        sessionId: resolvedSessionId,
        datamodelType: resolvedDatamodel,
        timeoutMs: resolvedTimeoutMs,
        signal: execOptions.signal,
      });
    } catch (err) {
      return {
        ok: false,
        errorCode: "LOCAL_EXECUTION_ERROR",
        domain: targetSubName,
        operation: targetOpName,
        error: err?.message || String(err),
      };
    }
  }
}
