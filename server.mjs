#!/usr/bin/env node
/**
 * ZALVRYX PLUS v10.0.2 — UNIFIED MCP SERVER
 * Compact 4-tool mode by default (Search, Code, Terminal, Plus),
 * with opt-in cloudflare (2 tools) and full (9 Mega-Domains) modes via ZALVRYX_TOOL_MODE.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { getSecurityProfile } from "./host/src/security/index.mjs";
import { notifyHudStateBestEffort, ensurePulseXService } from "./src/plus/pulse-x-domain.mjs";
import { detectHudForToolCall, getAgentBaseIcon } from "./src/plus/hud-icon-detector.mjs";
import {
  PLUS_PRODUCT_NAME,
  PLUS_SERVER_ID,
  PLUS_VERSION,
  PlusKernel,
} from "./src/plus/plus-kernel.mjs";
import { getSnippet } from "./src/plus/snippet-store.mjs";
import { cleanStaleTempArtifacts } from "./src/plus/temp-gc.mjs";

const CURRENT_FILE = fileURLToPath(import.meta.url);
const ROOT_DIR = path.dirname(CURRENT_FILE);
const MAX_MCP_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_MCP_IMAGES_PER_CALL = 5;

function inferImageMimeType(img, filePath = "") {
  const explicit = String(img?.mimeType || img?.mime_type || "").trim().toLowerCase();
  if (explicit.startsWith("image/")) return explicit;
  const ext = path.extname(filePath || "").toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".png") return "image/png";
  return "";
}

function resolveSafeTempImagePath(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim() || rawPath.includes("\0")) {
    return { ok: false, reason: "ruta de imagen inválida" };
  }
  const resolved = path.resolve(rawPath.trim());
  let tempReal;
  let targetReal;
  try {
    tempReal = fs.realpathSync(os.tmpdir());
  } catch {
    tempReal = path.resolve(os.tmpdir());
  }
  try {
    targetReal = fs.realpathSync(resolved);
  } catch {
    return { ok: false, reason: "archivo de imagen no existe o no es accesible" };
  }
  const rel = path.relative(tempReal, targetReal);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return { ok: false, reason: "ruta de imagen bloqueada (fuera del directorio temporal)" };
  }
  let stat;
  try {
    stat = fs.statSync(targetReal);
  } catch {
    return { ok: false, reason: "no se pudo leer metadata de imagen" };
  }
  if (!stat.isFile()) {
    return { ok: false, reason: "la ruta de imagen no es un archivo regular" };
  }
  if (stat.size <= 0) {
    return { ok: false, reason: "archivo de imagen vacío" };
  }
  if (stat.size > MAX_MCP_IMAGE_BYTES) {
    return { ok: false, reason: `imagen excede límite de ${MAX_MCP_IMAGE_BYTES} bytes (${stat.size} bytes)` };
  }
  return { ok: true, realPath: targetReal, size: stat.size };
}

const PLUS_PROMPTS = [
  {
    name: "audit_security",
    description: "Audita política de terminal (personal/strict), integridad SHA-256 de auditoría y estado de bóveda DPAPI sin exponer secretos.",
    arguments: [{ name: "scope", description: "Alcance opcional: 'policy' | 'audit' | 'full'", required: false }],
  },
  {
    name: "create_editorial_video",
    description: "Produce un video editorial en 2 pasos: preview 720p24 con contact sheet para validar visualmente y luego master 1080p60 a -14 LUFS.",
    arguments: [
      { name: "topic", description: "Tema o guion breve del video", required: true },
      { name: "style", description: "editorial-explainer | kinetic-short | dev-screencast-pro | documentary-clean | product-showcase", required: false },
    ],
  },
  {
    name: "automate_desktop",
    description: "Automatiza una app Windows en 2º plano con Pulse X (attach/launch, click/fill, click_text OCR fallback, Barra Dinámica y kill-switch Esc).",
    arguments: [{ name: "goal", description: "Objetivo de automatización", required: true }],
  },
  {
    name: "code_mode_workflow",
    description: "Flujo óptimo en 2-tool Code Mode: search(.d.ts) -> execute(sh/pulse/video/files/jobs) con mínimo consumo de tokens.",
    arguments: [{ name: "task", description: "Tarea a resolver", required: true }],
  },
];

export function createZalvryxMcpServer(kernel, options = {}) {
  const isRemote = Boolean(options.isRemote);
  const clientSource = String(options.source || (isRemote ? "gemini_app" : "antigravity"));
  const toolMode = options.toolMode || (isRemote ? process.env.ZALVRYX_REMOTE_TOOL_MODE || process.env.ZALVRYX_TOOL_MODE || "compact" : undefined);
  const getRemotePolicy = typeof options.remotePolicy === "function" ? options.remotePolicy : () => options.remotePolicy || null;
  const isPaused = typeof options.isPaused === "function" ? options.isPaused : () => Boolean(options.isPaused);
  const getDefaultSessionId =
    typeof options.defaultSessionId === "function"
      ? options.defaultSessionId
      : () => options.defaultSessionId || null;

  const server = new Server(
    { name: PLUS_SERVER_ID, version: PLUS_VERSION },
    { capabilities: { tools: {}, resources: {}, prompts: {}, logging: {} } }
  );

  const emitLog = (level, logger, data) => {
    try {
      if (typeof server.sendLoggingMessage === "function" && server.transport) {
        Promise.resolve(server.sendLoggingMessage({ level, logger, data })).catch(() => {});
      }
    } catch {}
  };
  kernel.jobManager?.setLogger(emitLog);

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: kernel.listTools(toolMode ? { mode: toolMode } : {}) };
  });

  let activeToolCalls = 0;
  // 30-minute persistent agent ID registry (remembers each agent's ID across turns; auto-expires after 30 min)
  const AGENT_ID_TTL_MS = 30 * 60_000;
  const agentIdRegistry = new Map(); // sessionKey -> { agentId, lastSeenAt }
  const resolvePersistentAgentId = (sessionKey, isRemoteClient, isSubagentCall) => {
    const now = Date.now();
    for (const [k, v] of agentIdRegistry.entries()) {
      if (now - v.lastSeenAt > AGENT_ID_TTL_MS) agentIdRegistry.delete(k);
    }
    const baseKey = `${isRemoteClient ? "remote" : "local"}:${sessionKey || "default"}`;
    let rec = agentIdRegistry.get(baseKey);
    if (!rec) {
      const randId = crypto.randomBytes(4).toString("hex");
      rec = {
        agentId: isRemoteClient ? `gemini_${randId}` : `antigravity_${randId}`,
        lastSeenAt: now,
      };
      agentIdRegistry.set(baseKey, rec);
    } else {
      rec.lastSeenAt = now;
    }
    if (!isSubagentCall) return rec.agentId;
    const subRand = crypto.randomBytes(3).toString("hex");
    return `${rec.agentId}_sub_${subRand}`;
  };

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name, arguments: args } = request.params;
    activeToolCalls += 1;
    const baseSid = String(getDefaultSessionId() || (isRemote ? "" : "stdio_default_session"));
    const isSubagentCall = activeToolCalls > 1;
    const agentId = resolvePersistentAgentId(baseSid, isRemote, isSubagentCall);
    const isolatedSessionId = isSubagentCall ? `${baseSid || "agent"}_${agentId.slice(-6)}` : (baseSid || agentId);
    let envelope;
    let isPulseOwnHud = false;
    try {
      const progressToken = request.params?._meta?.progressToken;
      const onProgress =
        progressToken !== undefined && typeof extra?.sendNotification === "function"
          ? async (progress, total, message) => {
              try {
                await extra.sendNotification({
                  method: "notifications/progress",
                  params: { progressToken, progress, total, message },
                });
              } catch {}
            }
          : null;
      const detectedHud = detectHudForToolCall({ name, args, isRemote });
      const hudIcon = detectedHud.icon;
      const hudLabel = detectedHud.label;
      isPulseOwnHud = name === "Workspace" && ["pulse_run", "pulse_record", "desktop_run", "desktop_record"].includes(String(args?.action || ""));
      if (!isPulseOwnHud) {
        notifyHudStateBestEffort("thinking", hudLabel, {
          isRemote,
          source: clientSource,
          agentId,
          icon: hudIcon,
          ttlMs: 45000,
          agents: activeToolCalls,
          pillHidden: false,
          stayStandby: isRemote,
          standbyMs: isRemote ? 2200 : 0,
        }).catch(() => {});
      }
      envelope = await kernel.execute(name, args || {}, {
        signal: extra?.signal,
        onProgress,
        onLog: emitLog,
        isRemote,
        source: clientSource,
        agentId,
        sessionId: isolatedSessionId,
        remotePolicy: getRemotePolicy(),
        isPaused,
        defaultSessionId: isolatedSessionId,
      });
    } finally {
      activeToolCalls = Math.max(0, activeToolCalls - 1);
    }
    if (!isPulseOwnHud) {
      const ok = envelope?.ok !== false && envelope?.success !== false;
      notifyHudStateBestEffort(ok ? "done" : "error", ok ? "Listo" : "Error", {
        isRemote,
        source: clientSource,
        agentId,
        icon: getAgentBaseIcon(isRemote),
        stayStandby: isRemote,
        standbyMs: isRemote ? 2200 : 0,
      }).catch(() => {});
    }

    let images = [];
    if (envelope?.data && Array.isArray(envelope.data._mcp_images)) {
      images = envelope.data._mcp_images;
      const { _mcp_images, ...rest } = envelope.data;
      envelope.data = rest;
    }

    const imageBlocks = [];
    const imageWarnings = [];
    const seenImgKeys = new Set();
    for (const img of images) {
      if (imageBlocks.length >= MAX_MCP_IMAGES_PER_CALL) {
        imageWarnings.push(`límite de ${MAX_MCP_IMAGES_PER_CALL} imágenes alcanzado; se omitieron extras`);
        break;
      }
      if (!img || typeof img !== "object") continue;

      if (typeof img.data === "string" && img.data.length > 0) {
        // Strict MCP image compliance: strip any data: URI prefix & whitespace before returning base64.
        // Note: Some remote clients (e.g. Gemini App) drop type:"image" blocks and only show JSON text;
        // callers may pass fallback_map: true to pulse_see / captureScreen to include a compact scene_map.
        const rawB64 = img.data.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, "").replace(/\s+/g, "");
        const mimeType = inferImageMimeType(img);
        const maxB64Len = Math.ceil((MAX_MCP_IMAGE_BYTES * 4) / 3) + 16;
        if (!mimeType) {
          imageWarnings.push("imagen base64 omitida: mimeType inválido");
          continue;
        }
        if (!rawB64 || rawB64.length > maxB64Len) {
          imageWarnings.push("imagen base64 omitida: vacía o excede el límite de 4 MB");
          continue;
        }
        const key = `b64:${rawB64.length}:${rawB64.slice(0, 64)}`;
        if (seenImgKeys.has(key)) continue;
        seenImgKeys.add(key);
        imageBlocks.push({ type: "image", data: rawB64, mimeType });
        continue;
      }

      if (typeof img.path === "string") {
        const check = resolveSafeTempImagePath(img.path);
        if (!check.ok) {
          imageWarnings.push(`imagen omitida: ${check.reason}`);
          continue;
        }
        const key = process.platform === "win32" ? check.realPath.toLowerCase() : check.realPath;
        if (seenImgKeys.has(key)) continue;
        const mimeType = inferImageMimeType(img, check.realPath);
        if (!mimeType) {
          imageWarnings.push("imagen omitida: no se pudo determinar mimeType");
          continue;
        }
        try {
          const data = fs.readFileSync(check.realPath).toString("base64");
          seenImgKeys.add(key);
          imageBlocks.push({ type: "image", data, mimeType });
        } catch {
          imageWarnings.push("imagen omitida: error al leer archivo temporal");
        }
      }
    }

    if (imageWarnings.length > 0 && envelope && typeof envelope === "object") {
      envelope.image_warnings = imageWarnings;
    }

    const content = [{ type: "text", text: JSON.stringify(envelope, null, 2) }, ...imageBlocks];

    return {
      content,
      isError: envelope?.ok === false || envelope?.success === false,
    };
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: "zalvryx://plus/overview",
        name: "Zalvryx Plus Overview",
        mimeType: "application/json",
        description: `Arquitectura unificada de ${PLUS_PRODUCT_NAME} v${PLUS_VERSION} (modo ${process.env.ZALVRYX_TOOL_MODE || "compact"}, Pulse X + OCR, JobManager y 9 Mega-Dominios).`,
      },
      {
        uri: "zalvryx://plus/recipes",
        name: "Zalvryx Plus Recipes",
        mimeType: "application/json",
        description: "Recetas rápidas para Blender, Video, Terminal y Workspace.",
      },
      {
        uri: "zalvryx://pulse/windows",
        name: "Pulse X Live Windows",
        mimeType: "application/json",
        description: "Ventanas visibles detectadas por Pulse X (si está activo; si está apagado devuelve { running: false, windows: [] }).",
      },
      {
        uri: "zalvryx://security/status",
        name: "Zalvryx Security Status",
        mimeType: "application/json",
        description: "Estado del perfil de seguridad (personal/strict), política de aprobación y guardias críticos (sin secretos).",
      },
      {
        uri: "zalvryx://jobs/active",
        name: "Zalvryx Active Async Jobs",
        mimeType: "application/json",
        description: "Lista y estado en vivo de trabajos largos en JobManager.",
      },
      {
        uri: "zalvryx://sessions/active",
        name: "Zalvryx Active Code Mode Sessions",
        mimeType: "application/json",
        description: "Metadatos en vivo de sesiones efímeras en RAM (session_id, keys_count, bytes_used, ttl_left_sec; sin valores crudos).",
      },
      {
        uri: "zalvryx://plugins/loaded",
        name: "Zalvryx Loaded User Plugins",
        mimeType: "application/json",
        description: "Plugins ESM de usuario cargados desde ZALVRYX_PLUGINS_DIR o ~/.zalvryx/plugins y reporte de fallos aislados.",
      },
    ],
  }));

  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
    resourceTemplates: [
      {
        uriTemplate: "zalvryx://jobs/{id}",
        name: "Async Job Details & Logs",
        mimeType: "application/json",
        description: "Estado detallado y últimos logs de un trabajo largo en JobManager.",
      },
      {
        uriTemplate: "zalvryx://snippets/{name}",
        name: "Saved Code Mode Snippet",
        mimeType: "application/json",
        description: "Código y metadatos de un snippet guardado en snippet-store.",
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = String(request.params.uri);
    if (uri === "zalvryx://plus/overview") {
      const res = await kernel.execute("Guide", { action: "overview" });
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(res.data, null, 2) }] };
    }
    if (uri === "zalvryx://plus/recipes") {
      const res = await kernel.execute("Guide", { action: "recipes" });
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(res.data, null, 2) }] };
    }
    if (uri === "zalvryx://pulse/windows") {
      const st = await kernel.execute("Workspace", { action: "pulse_service", args: { mode: "status", auto_start: false } });
      if (!st?.data?.service_running) {
        return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify({ running: false, windows: [] }, null, 2) }] };
      }
      const winRes = await kernel.execute("Workspace", { action: "pulse_see", args: { what: "windows" } });
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify({ running: true, windows: winRes?.data?.windows || [] }, null, 2),
          },
        ],
      };
    }
    if (uri === "zalvryx://security/status") {
      const pm = kernel.hostEngine.policyManager.status();
      const safeStatus = {
        security_profile: getSecurityProfile(),
        approval_mode: pm.mode,
        integrity_verified: pm.integrity_verified,
        permanent_hard_blocks_active: pm.permanent_hard_blocks_active,
        critical_guards_active: true,
        audit_chain: kernel.hostEngine.audit.verifyChain(),
      };
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(safeStatus, null, 2) }] };
    }
    if (uri === "zalvryx://jobs/active") {
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(kernel.jobManager.list(), null, 2) }] };
    }
    if (uri === "zalvryx://sessions/active") {
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(kernel.sessionStore.listActiveMetadata(), null, 2) }] };
    }
    if (uri === "zalvryx://plugins/loaded") {
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(kernel.getPluginsMetadata(), null, 2) }] };
    }
    const jobMatch = uri.match(/^zalvryx:\/\/jobs\/([^/]+)$/);
    if (jobMatch) {
      const jobId = decodeURIComponent(jobMatch[1]);
      const st = kernel.jobManager.status(jobId);
      if (!st.ok) throw new Error(st.error || `Job '${jobId}' no encontrado.`);
      const lg = kernel.jobManager.logs(jobId);
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify({ ...st, logs: lg.ok ? lg.logs : [] }, null, 2),
          },
        ],
      };
    }
    const snippetMatch = uri.match(/^zalvryx:\/\/snippets\/([^/]+)$/);
    if (snippetMatch) {
      const name = decodeURIComponent(snippetMatch[1]);
      const sn = getSnippet(name);
      if (!sn.ok) throw new Error(sn.error || `Snippet '${name}' no encontrado.`);
      return {
        contents: [{ uri, mimeType: "application/json", text: JSON.stringify(sn.snippet, null, 2) }],
      };
    }
    throw new Error(`Recurso desconocido: ${uri}`);
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: PLUS_PROMPTS,
  }));

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const { name, arguments: pArgs = {} } = request.params;
    if (name === "audit_security") {
      const scope = pArgs.scope || "full";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Ejecuta una auditoría de seguridad (${scope}) usando execute(): consulta zalvryx.System.get_environment_info(), zalvryx.Security.policy_status() y zalvryx.Security.verify_audit_integrity(), y reporta hallazgos sin exponer secretos.`,
            },
          },
        ],
      };
    }
    if (name === "create_editorial_video") {
      const style = pArgs.style || "editorial-explainer";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Crea un video estilo '${style}' sobre '${pArgs.topic || "demo"}' usando video.direct({ style: '${style}', preview: true, ... }). Revisa el contact_sheet en _mcp_images y luego renderiza el master con preview: false.`,
            },
          },
        ],
      };
    }
    if (name === "automate_desktop") {
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Automatiza en 2º plano con pulse([...]) para: '${pArgs.goal || "tarea"}'. Usa verbos attach/launch, click/fill, wait_until, assert, read y click_text (OCR) si la ventana no expone árbol UIA.`,
            },
          },
        ],
      };
    }
    if (name === "code_mode_workflow") {
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Resuelve '${pArgs.task || "la tarea"}' siguiendo el flujo Cloudflare Code Mode: 1) search() para obtener firmas .d.ts, 2) execute() combinando sh(), pulse(), video.*, files.* y jobs.* en una sola llamada.`,
            },
          },
        ],
      };
    }
    throw new Error(`Prompt desconocido: ${name}`);
  });

  return server;
}

export async function createPlusServer(options = {}) {
  const kernel = new PlusKernel({ rootDir: ROOT_DIR, ...options });
  await kernel.init({ lazyRobloxBridge: options.lazyRobloxBridge ?? true });
  const server = createZalvryxMcpServer(kernel, options);
  return { server, kernel };
}

async function runSmokeCheck() {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  const cloudflareTools = kernel.listTools({ mode: "cloudflare" });
  const compactTools = kernel.listTools({ mode: "compact" });
  const fullTools = kernel.listTools({ mode: "full" });
  const cloudflareChars = JSON.stringify(cloudflareTools).length;
  const compactChars = JSON.stringify(compactTools).length;
  const fullChars = JSON.stringify(fullTools).length;
  const overview = await kernel.execute("Guide", { action: "overview" });
  const doctor = await kernel.execute("Guide", { action: "doctor" });
  console.log(
    JSON.stringify(
      {
        smoke: "PASS",
        product: PLUS_PRODUCT_NAME,
        version: PLUS_VERSION,
        default_tool_mode: process.env.ZALVRYX_TOOL_MODE || "compact",
        cloudflare_tools_count: cloudflareTools.length,
        cloudflare_tools: cloudflareTools.map((t) => t.name),
        cloudflare_est_tokens: Math.ceil(cloudflareChars / 4),
        compact_tools_count: compactTools.length,
        compact_tools: compactTools.map((t) => t.name),
        compact_est_tokens: Math.ceil(compactChars / 4),
        full_tools_count: fullTools.length,
        tools_list_chars: {
          cloudflare: cloudflareChars,
          compact: compactChars,
          full: fullChars,
          reduction_pct: Number(((1 - cloudflareChars / fullChars) * 100).toFixed(1)),
          compact_reduction_pct: Number(((1 - compactChars / fullChars) * 100).toFixed(1)),
        },
        overview_ok: overview.ok,
        doctor_tools: doctor.data?.tools,
      },
      null,
      2
    )
  );
  await kernel.shutdown();
}

async function main() {
  if (process.argv.includes("--smoke-check")) {
    await runSmokeCheck();
    return;
  }

  const { server, kernel } = await createPlusServer({ lazyRobloxBridge: true });
  queueMicrotask(() => {
    try {
      cleanStaleTempArtifacts({ maxAgeHours: 6, rootDir: ROOT_DIR });
    } catch {}
    if (
      String(process.env.ZALVRYX_PULSE_HUD || "").toLowerCase() !== "off" &&
      String(process.env.ZALVRYX_LIVE_WATCHER || "").toLowerCase() !== "off"
    ) {
      ensurePulseXService().catch(() => {});
    }
  });
  const transport = new StdioServerTransport();

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      await server.close();
      await kernel.shutdown();
    } finally {
      process.exit(0);
    }
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  process.stdin.once("end", shutdown);
  process.stdin.once("close", shutdown);

  await server.connect(transport);
}

const isDirect =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(CURRENT_FILE).toLowerCase();

if (isDirect) {
  main().catch((err) => {
    process.stderr.write(`[Zalvryx Plus] Fatal error: ${err?.stack || err?.message || err}\n`);
    process.exit(1);
  });
}
