/**
 * Domain 10: Guide — Live Self-Documentation generated directly from registered Zod schemas.
 * @internal Fallback for PlusKernel._executeGuide (do not duplicate top-level counts).
 */

import { z } from "zod";
import { ErrorCode, RiskLevel, ZalvryxError } from "../contracts.mjs";
import { DomainDefinition, zodSchemaToSimpleJson } from "../engine.mjs";
import { PRODUCT_NAME, PRODUCT_VERSION, VERSION } from "../version.mjs";

export function createGuideDomain() {
  const dom = new DomainDefinition(
    "Guide",
    "Introspección dinámica de dominios, operaciones, esquemas Zod y niveles de riesgo de Zalvryx Host."
  );

  dom.register({
    name: "list_domains",
    description: "Lista todos los dominios activos, conteo de operaciones y clasificación de riesgo.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async (_args, { engine }) => {
      const domains = [];
      let totalOps = 0;
      for (const name of [...engine.domains.keys()].sort()) {
        const dDef = engine.domains.get(name);
        const ops = [...dDef.operations.keys()].sort();
        totalOps += ops.length;
        domains.push({
          domain: name,
          description: dDef.description,
          operations_count: ops.length,
          operations: ops.map((op) => ({ name: op, risk: dDef.operations.get(op).risk })),
        });
      }
      return {
        product: PRODUCT_NAME,
        version: PRODUCT_VERSION,
        technical_version: VERSION,
        total_domains: domains.length,
        total_operations: totalOps,
        domains,
      };
    },
  });

  dom.register({
    name: "explain",
    description: "Devuelve el esquema JSON exacto, timeout y nivel de riesgo de un dominio u operación.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      domain: z.string().min(1),
      operation: z.string().optional(),
    }).strict(),
    handler: async (args, { engine }) => {
      let found = null;
      for (const [dName, dDef] of engine.domains.entries()) {
        if (dName.toLowerCase() === args.domain.toLowerCase()) {
          found = dDef;
          break;
        }
      }
      if (!found) throw new ZalvryxError(ErrorCode.NOT_FOUND, `Dominio '${args.domain}' no registrado.`);

      if (args.operation) {
        const sp = found.operations.get(args.operation);
        if (!sp) throw new ZalvryxError(ErrorCode.NOT_FOUND, `Operación '${args.operation}' no existe en '${found.name}'.`);
        return {
          domain: found.name,
          operation: sp.name,
          description: sp.description,
          risk: sp.risk,
          requires_human_verification: sp.risk === RiskLevel.SENSITIVE || sp.risk === RiskLevel.DESTRUCTIVE,
          timeout_sec: sp.timeoutSec,
          rate_limit_per_min: sp.rateLimitPerMin,
          json_schema: zodSchemaToSimpleJson(sp.inputSchema),
        };
      }

      const ops = {};
      for (const opName of [...found.operations.keys()].sort()) {
        const sp = found.operations.get(opName);
        ops[opName] = { description: sp.description, risk: sp.risk, schema: zodSchemaToSimpleJson(sp.inputSchema) };
      }
      return { domain: found.name, description: found.description, operations: ops };
    },
  });

  dom.register({
    name: "search",
    description: "Busca operaciones por palabra clave en nombres y descripciones.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ query: z.string().min(1) }).strict(),
    handler: async (args, { engine }) => {
      const q = args.query.toLowerCase().trim();
      const matches = [];
      for (const dName of [...engine.domains.keys()].sort()) {
        const dDef = engine.domains.get(dName);
        for (const opName of [...dDef.operations.keys()].sort()) {
          const sp = dDef.operations.get(opName);
          if (dName.toLowerCase().includes(q) || opName.toLowerCase().includes(q) || sp.description.toLowerCase().includes(q)) {
            matches.push({ domain: dName, operation: opName, risk: sp.risk, description: sp.description });
          }
        }
      }
      return { query: args.query, count: matches.length, matches };
    },
  });

  return dom;
}
