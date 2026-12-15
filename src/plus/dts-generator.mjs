/**
 * ZALVRYX PLUS v7.0 — COMPACT TYPESCRIPT (.d.ts) SIGNATURE GENERATOR
 * Generates minimal, token-efficient TypeScript interfaces for `Code.search` and `Code.describe`,
 * supporting granular targets ("Domain", "Domain.action", or ["Domain.action", ...]) with size caps.
 */

import { SIMPLE_ACTIONS } from "./simple-actions.mjs";
import { PULSE_X_ACTIONS } from "./pulse-x-domain.mjs";

function zodTypeToTs(schema) {
  if (!schema || !schema._def) return "unknown";
  const def = schema._def;
  switch (def.typeName) {
    case "ZodDefault":
    case "ZodOptional":
    case "ZodNullable":
      return zodTypeToTs(def.innerType);
    case "ZodString":
      return "string";
    case "ZodNumber":
      return "number";
    case "ZodBoolean":
      return "boolean";
    case "ZodEnum":
      return (def.values || []).map((v) => JSON.stringify(v)).join(" | ") || "string";
    case "ZodArray":
      return `${zodTypeToTs(def.type)}[]`;
    case "ZodRecord":
      return "Record<string, unknown>";
    case "ZodObject": {
      const shape = typeof def.shape === "function" ? def.shape() : def.shape;
      const fields = Object.entries(shape || {}).map(([k, v]) => {
        const vn = v?._def?.typeName;
        const opt = vn === "ZodOptional" || vn === "ZodDefault" || vn === "ZodNullable" ? "?" : "";
        return `${k}${opt}: ${zodTypeToTs(v)}`;
      });
      return `{ ${fields.join("; ")} }`;
    }
    default:
      return "unknown";
  }
}

function studioParamsToTs(params) {
  if (!params || typeof params !== "object") return "args?: Record<string, unknown>";
  const entries = Object.entries(params);
  if (entries.length === 0) return "args?: Record<string, unknown>";
  const fields = entries.map(([k, desc]) => {
    const d = String(desc || "").toLowerCase();
    const tsType = d.includes("number") ? "number" : d.includes("boolean") ? "boolean" : d.includes("array") || d.includes("[]") ? "unknown[]" : d.includes("object") ? "Record<string, unknown>" : "string";
    const opt = d.includes("requerido") || d.includes("required") ? "" : "?";
    return `${k}${opt}: ${tsType}`;
  });
  return `args: { ${fields.join("; ")} }`;
}

function safeIdent(name) {
  return /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
}

export function buildActionDtsLine(plusKernel, domainName, actionName) {
  const spec = plusKernel.domains.get(domainName);
  if (!spec) return null;

  if (domainName === "Workspace" && PULSE_X_ACTIONS[actionName]) {
    const sigMap = {
      pulse_run: "(args: { code?: string; steps?: PulseStep[]; window_title?: string; hwnd?: number; hud?: boolean; capture_at_end?: boolean; timeout_ms?: number }) => Promise<PulseRunResult>",
      pulse_see: "(args?: { what?: 'windows'|'snapshot'|'text'|'capture'|'all'; window_title?: string; hwnd?: number; compact?: boolean; query?: string }) => Promise<Envelope>",
      pulse_act: "(args: { do?: 'click'|'double_click'|'right_click'|'type'|'fill'|'hotkey'|'scroll'|'wait'|'launch'|'close'; ref?: string; target?: string; x?: number; y?: number; text?: string; keys?: string|string[]; window_title?: string; hwnd?: number; hud?: boolean }) => Promise<Envelope>",
      pulse_service: "(args?: { mode?: 'status'|'displays'|'launch_vdd'|'stop'; auto_start?: boolean }) => Promise<Envelope>",
    };
    return `/** ${PULSE_X_ACTIONS[actionName].description.slice(0, 120)} */\n${safeIdent(actionName)}${sigMap[actionName] || "(args?: Record<string, unknown>) => Promise<Envelope>"};`;
  }

  const simpleMap = SIMPLE_ACTIONS[domainName];
  if (simpleMap && simpleMap[actionName]) {
    if (domainName === "Video" && actionName === "direct_video") {
      return `/** Compila TimelineProjectV7 -> Remotion 1080p60/preview + Auto-Foley + -14 LUFS */\ndirect_video(args: { style?: 'editorial-explainer'|'kinetic-short'|'dev-screencast-pro'|'documentary-clean'|'product-showcase'; preview?: boolean; contact_sheet?: boolean; output_path?: string; markers?: Record<string, number>; srt_path?: string; audio?: { voice_path?: string; music_mood?: string; auto_foley?: boolean; target_lufs?: number }; scenes: Array<{ id?: string; duration_sec: number; chapter_card?: { number: string; title: string; subtitle?: string }; camera_keyframes?: Array<{ at_sec: number; zoom?: number; x?: number; y?: number }>; elements: Array<{ kind: string; at_sec?: number; at_marker?: string; dur_sec?: number; sfx?: string; x?: number; y?: number; props?: Record<string, unknown> }> }> }): Promise<Envelope>;`;
    }
    return `/** ${simpleMap[actionName].description.slice(0, 120)} */\n${safeIdent(actionName)}(args?: Record<string, unknown>): Promise<Envelope>;`;
  }

  if (domainName === "Code") {
    const codeSigs = {
      execute: "(args: { code: string; timeout_ms?: number; max_calls?: number; max_output_chars?: number }) => Promise<Envelope>",
      batch: "(args: { calls: Array<{ tool: string; action: string; args?: Record<string, unknown> }>; parallel?: boolean; stop_on_error?: boolean }) => Promise<Envelope>",
      search: "(args: { query: string; limit?: number }) => Promise<Envelope>",
      describe: "(args: { target: string | string[]; max_chars?: number }) => Promise<Envelope>",
      snippet: "(args: { op: 'save'|'list'|'get'|'run'|'delete'; name?: string; code?: string; description?: string }) => Promise<Envelope>",
    };
    if (codeSigs[actionName]) return `${actionName}${codeSigs[actionName]};`;
  }

  // Host domains
  let hostSub = null;
  let hostOp = actionName;
  if (spec.prefixMap) {
    for (const [pfx, mapped] of Object.entries(spec.prefixMap)) {
      if (actionName.startsWith(pfx)) {
        hostSub = mapped;
        hostOp = actionName.slice(pfx.length);
        break;
      }
    }
  }
  const candidateHosts = hostSub ? [hostSub] : spec.hostDomains;
  for (const hName of candidateHosts) {
    const hd = plusKernel.hostEngine.domains.get(hName);
    const opDef = hd?.operations.get(hostOp);
    if (opDef) {
      const argType = opDef.inputSchema ? zodTypeToTs(opDef.inputSchema) : "Record<string, unknown>";
      const opt = argType === "{  }" ? "?" : "";
      return `/** [${opDef.risk}] ${String(opDef.description || "").slice(0, 110)} */\n${safeIdent(actionName)}(args${opt}: ${argType === "{  }" ? "Record<string, unknown>" : argType}): Promise<Envelope>;`;
    }
  }

  // Studio subdomains (Subdomain.op or op)
  let sName = null;
  let sOp = actionName;
  if (actionName.includes(".")) {
    const [p, ...rest] = actionName.split(".");
    sName = p;
    sOp = rest.join(".");
  }
  const candidateStudios = sName ? [sName] : spec.studioSubdomains;
  for (const sub of candidateStudios) {
    const sd = plusKernel.studioKernel.subdomains.get(sub);
    const opDef = sd?.operations?.[sOp];
    if (opDef) {
      const sig = studioParamsToTs(opDef.params);
      return `/** ${String(opDef.description || "").slice(0, 110)} */\n${safeIdent(actionName)}(${sig}): Promise<Envelope>;`;
    }
  }

  return null;
}

export function searchCatalogDts(plusKernel, query = "", limit = 25) {
  const q = String(query || "").trim().toLowerCase();
  const cap = Math.max(1, Math.min(Number(limit) || 25, 60));
  const matches = [];
  const dtsLines = [];

  for (const spec of plusKernel.domains.values()) {
    const actions = plusKernel._collectActionsForSpec(spec);
    for (const act of actions) {
      if (!q || act.toLowerCase().includes(q) || spec.name.toLowerCase().includes(q)) {
        matches.push({ domain: spec.name, action: act });
        if (dtsLines.length < cap) {
          const line = buildActionDtsLine(plusKernel, spec.name, act);
          if (line) {
            const oneLine = line.replace(/\n/g, " ");
            dtsLines.push(`  // ${spec.name}.${act}\n  ${oneLine}`);
          }
        }
      }
    }
  }

  return {
    query: q,
    total_matches: matches.length,
    shown: Math.min(matches.length, cap),
    matches: matches.slice(0, cap),
    dts: `// Use zalvryx.<Domain>.<action>(args) inside Code.execute\n${dtsLines.join("\n")}`,
  };
}

export function describeTargetsDts(plusKernel, targetInput, { maxChars = 6000 } = {}) {
  const cap = Math.max(800, Math.min(Number(maxChars) || 6000, 16000));
  const targets = Array.isArray(targetInput)
    ? targetInput.map((t) => String(t).trim()).filter(Boolean)
    : [String(targetInput || "").trim()].filter(Boolean);

  if (targets.length === 0) {
    return { ok: false, error: "Proporciona 'target' (ej. 'Workspace', 'Workspace.pulse_run' o ['Video.video_run', 'Terminal.run'])." };
  }

  const blocks = [];
  let totalChars = 0;
  let truncated = false;

  for (const rawTarget of targets) {
    const dotIdx = rawTarget.indexOf(".");
    if (dotIdx === -1) {
      // Domain or Studio Subdomain overview
      const spec = plusKernel.domains.get(rawTarget);
      if (spec) {
        const all = plusKernel._collectActionsForSpec(spec);
        const simple = spec.simpleActions || [];
        const previewActions = (simple.length > 0 ? simple : all).slice(0, 16);
        const lines = previewActions
          .map((a) => buildActionDtsLine(plusKernel, spec.name, a))
          .filter(Boolean)
          .map((l) => `  ${l.replace(/\n/g, "\n  ")}`);
        const subs = [...spec.hostDomains, ...spec.studioSubdomains];
        const block = [
          `declare namespace zalvryx.${spec.name} {`,
          `  // Total actions: ${all.length} | Subdomains: ${subs.join(", ") || "none"}`,
          ...lines,
          all.length > previewActions.length
            ? `  // ... ${all.length - previewActions.length} more. Call Code.describe({ target: "${spec.name}.<action>" }) or Code.search({ query: "..." }).`
            : "",
          `}`,
        ]
          .filter(Boolean)
          .join("\n");
        if (totalChars + block.length > cap && blocks.length > 0) {
          truncated = true;
          break;
        }
        blocks.push(block.slice(0, cap - totalChars));
        totalChars += block.length;
        continue;
      }

      // Check if rawTarget is a Studio Subdomain (e.g. "Instances", "BlenderStudio")
      const sd = plusKernel.studioKernel.subdomains.get(rawTarget);
      if (sd) {
        const parent = [...plusKernel.domains.values()].find((s) => s.studioSubdomains.includes(rawTarget));
        const ops = sd.opsList.slice(0, 20).map((op) => {
          const line = buildActionDtsLine(plusKernel, parent?.name || "RobloxStudio", `${rawTarget}.${op}`);
          return line ? `  ${line.replace(/\n/g, "\n  ")}` : `  "${rawTarget}.${op}"(args?: Record<string, unknown>): Promise<Envelope>;`;
        });
        const block = `// Subdomain ${rawTarget} (${sd.opsList.length} ops) in ${parent?.name}\n${ops.join("\n")}`;
        if (totalChars + block.length > cap && blocks.length > 0) {
          truncated = true;
          break;
        }
        blocks.push(block.slice(0, cap - totalChars));
        totalChars += block.length;
        continue;
      }

      blocks.push(`// Unknown target '${rawTarget}'. Available domains: ${[...plusKernel.domains.keys()].join(", ")}`);
    } else {
      const domName = rawTarget.slice(0, dotIdx);
      const actName = rawTarget.slice(dotIdx + 1);
      const line = buildActionDtsLine(plusKernel, domName, actName);
      const block = line
        ? `declare namespace zalvryx.${domName} {\n  ${line.replace(/\n/g, "\n  ")}\n}`
        : `// Action '${actName}' not found in '${domName}'.`;
      if (totalChars + block.length > cap && blocks.length > 0) {
        truncated = true;
        break;
      }
      blocks.push(block);
      totalChars += block.length;
    }
  }

  return {
    ok: true,
    targets,
    truncated,
    char_count: blocks.join("\n\n").length,
    dts: blocks.join("\n\n"),
  };
}
