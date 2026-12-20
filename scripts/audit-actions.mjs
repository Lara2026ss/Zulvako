#!/usr/bin/env node
/**
 * ZALVRYX PLUS v9.9.0 — PROGRAMMATIC ACTION & CONTRACT AUDITOR
 * Validates all 9 Mega-Domains:
 * - Zero duplicate action names within any domain
 * - Zero missing handlers for declared actions (simple, Pulse X, Host, Studio)
 * - Valid Zod schemas on Host operations
 * - Zero double domain prefixes in search().d.ts output
 */
import { createPlusServer } from "../server.mjs";
import { SIMPLE_ACTIONS } from "../src/plus/simple-actions.mjs";
import { PULSE_X_ACTIONS } from "../src/plus/pulse-x-domain.mjs";
import { searchCatalogDts } from "../src/plus/dts-generator.mjs";

function isValidHandler(fn) {
  return typeof fn === "function";
}

async function main() {
  const jsonMode = process.argv.includes("--json");
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  const issues = [];
  let totalActions = 0;
  const domainSummary = [];

  try {
    for (const [domainName, spec] of kernel.domains.entries()) {
      const seen = new Map();
      const actions = [];

      const record = (name, source, hasHandler) => {
        if (seen.has(name)) {
          issues.push({
            kind: "duplicate_action",
            domain: domainName,
            action: name,
            sources: [seen.get(name), source],
          });
        } else {
          seen.set(name, source);
          actions.push(name);
        }
        if (!hasHandler) {
          issues.push({
            kind: "missing_handler",
            domain: domainName,
            action: name,
            source,
          });
        }
      };

      // Simple & Pulse X actions
      for (const act of spec.simpleActions || []) {
        if (domainName === "Workspace" && PULSE_X_ACTIONS[act]) {
          record(act, "pulse_x", isValidHandler(PULSE_X_ACTIONS[act].handler));
        } else if (SIMPLE_ACTIONS[domainName]?.[act]) {
          record(act, "simple", isValidHandler(SIMPLE_ACTIONS[domainName][act].handler));
        } else if (domainName === "Code" || domainName === "Guide") {
          record(act, "builtin", true);
        } else {
          record(act, "simple_declared", false);
        }
      }

      // Host domains
      for (const hName of spec.hostDomains || []) {
        const hd = kernel.hostEngine.domains.get(hName);
        if (!hd) {
          issues.push({ kind: "missing_host_domain", domain: domainName, hostDomain: hName });
          continue;
        }
        for (const [op, opDef] of hd.operations.entries()) {
          let exposedName = op;
          if ((domainName === "Web" || domainName === "Workspace") && hName === "Orbit") exposedName = `orbit_${op}`;
          else if ((domainName === "Web" || domainName === "Workspace") && hName === "LinkedIn") exposedName = `linkedin_${op}`;
          else if (domainName === "Video" && hName === "Creative") exposedName = `creative_${op}`;
          record(exposedName, `host:${hName}`, isValidHandler(opDef.handler));
          if (!opDef.inputSchema || typeof opDef.inputSchema.parse !== "function") {
            issues.push({ kind: "invalid_zod_schema", domain: domainName, action: exposedName, hostDomain: hName });
          }
        }
      }

      // Studio subdomains
      for (const sName of spec.studioSubdomains || []) {
        const sd = kernel.studioKernel.subdomains.get(sName);
        if (!sd) {
          issues.push({ kind: "missing_studio_subdomain", domain: domainName, studioSubdomain: sName });
          continue;
        }
        for (const op of sd.opsList) {
          const opDef = sd.operations?.[op];
          const hasHandler = Boolean(opDef && (isValidHandler(opDef.local) || typeof opDef.bridgeAction === "string" || typeof opDef.action === "string" || sd.bridge || sd.isNative !== false));
          record(`${sName}.${op}`, `studio:${sName}`, hasHandler);
        }
      }

      totalActions += actions.length;
      domainSummary.push({ domain: domainName, actions: actions.length });
    }

    // Verify no double prefixes in search() .d.ts output across key queries
    const doublePrefixQueries = [
      "blender image 3d",
      "blender hd modelar",
      "blender quality audit",
      "git status",
      "descargar video youtube",
      "workspace bootstrap",
      "desktop ocr",
    ];
    const doublePrefixRe = /\b([A-Z][a-zA-Z0-9]+)\.\1\./;
    for (const q of doublePrefixQueries) {
      const res = searchCatalogDts(kernel, q, { limit: 8, include_dts: true });
      for (const m of res.matches) {
        if (doublePrefixRe.test(m.call)) {
          issues.push({ kind: "double_prefix_call", query: q, call: m.call });
        }
      }
      if (res.dts && doublePrefixRe.test(res.dts)) {
        const hit = res.dts.match(doublePrefixRe);
        issues.push({ kind: "double_prefix_dts", query: q, match: hit ? hit[0] : "unknown" });
      }
    }

    const report = {
      ok: issues.length === 0,
      domains_audited: domainSummary.length,
      total_actions_audited: totalActions,
      issues_count: issues.length,
      domains: domainSummary,
      issues,
    };

    if (jsonMode) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[audit-actions] ${report.domains_audited} domains, ${report.total_actions_audited} actions audited, ${report.issues_count} issue(s).`);
      if (issues.length > 0) {
        for (const iss of issues.slice(0, 20)) {
          console.error(`  - ${iss.kind}: ${JSON.stringify(iss)}`);
        }
      }
    }

    if (issues.length > 0) process.exit(1);
  } finally {
    await kernel.shutdown();
  }
}

main().catch((err) => {
  console.error(`[audit-actions] Fatal: ${err?.message || err}`);
  process.exit(1);
});
