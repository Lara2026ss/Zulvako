#!/usr/bin/env node
/**
 * ZULVAKO v10.0.2 — UNIFIED MCP SERVER
 * Compact 4-tool mode by default (Search, Code, Terminal, Plus),
 * with opt-in cloudflare (2 tools) and full (9 Mega-Domains) modes via ZULVAKO_TOOL_MODE.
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
import { AgentRegistry, normalizeSourceClient } from "./src/remote/agent-registry.mjs";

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

export function createZulvakoMcpServer(kernel, options = {}) {
  const isRemote = Boolean(options.isRemote);
  const sourceClient = normalizeSourceClient(options.source, isRemote);
  const clientSource = isRemote ? "gemini_app" : "antigravity";
  const envToolMode = process.env.SAKIRO_TOOL_MODE || process.env.ZULVAKO_TOOL_MODE || undefined;
  const envRemoteToolMode = process.env.SAKIRO_REMOTE_TOOL_MODE || process.env.ZULVAKO_REMOTE_TOOL_MODE || envToolMode;
  const toolMode = options.toolMode || (isRemote ? envRemoteToolMode || "cloudflare" : envToolMode);
  const agentRegistry = options.agentRegistry || new AgentRegistry();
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

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name, arguments: args } = request.params;
    const baseSid = String(getDefaultSessionId() || (isRemote ? "remote_default" : "stdio_default_session"));
    const meta = request.params?._meta && typeof request.params._meta === "object" ? request.params._meta : {};
    const lease = agentRegistry.acquireLease({
      isRemote,
      sourceClient,
      parentSessionId: baseSid,
      metaAgentId: meta.agent_id,
      metaRole: meta.role,
    });
    const isolatedSessionId = lease.role === "main" ? baseSid : `${baseSid}_${lease.role}`;
    const activeCount = agentRegistry.getActiveCount(lease.source_client, lease.parent_session_id);
    let envelope;
    let isPulseOwnHud = false;
    try {
      const progressToken = meta.progressToken;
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
          source_client: lease.source_client,
          parent_session_id: lease.parent_session_id,
          agent_id: lease.agent_id,
          agentId: lease.agent_id,
          role: lease.role,
          icon: hudIcon,
          ttlMs: 45000,
          agents: activeCount,
          pillHidden: false,
          stayStandby: isRemote,
          standbyMs: 40000,
        }).catch(() => {});
      }
      envelope = await kernel.execute(name, args || {}, {
        signal: extra?.signal,
        onProgress,
        onLog: emitLog,
        isRemote,
        source: clientSource,
        source_client: lease.source_client,
        parent_session_id: lease.parent_session_id,
        agent_id: lease.agent_id,
        agentId: lease.agent_id,
        role: lease.role,
        agentRegistry,
        agentLease: lease,
        sessionId: isolatedSessionId,
        remotePolicy: getRemotePolicy(),
        isPaused,
        defaultSessionId: isolatedSessionId,
      });
    } finally {
      agentRegistry.releaseLease(lease);
    }
    if (!isPulseOwnHud) {
      const ok = envelope?.ok !== false && envelope?.success !== false;
      notifyHudStateBestEffort(ok ? "done" : "error", ok ? "Listo" : "Error", {
        isRemote,
        source: clientSource,
        source_client: lease.source_client,
        parent_session_id: lease.parent_session_id,
        agent_id: lease.agent_id,
        agentId: lease.agent_id,
        role: lease.role,
        icon: getAgentBaseIcon(isRemote),
        stayStandby: isRemote,
        standbyMs: 40000,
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
        uri: "zulvako://plus/overview",
        name: "Zulvako Overview",
        mimeType: "application/json",
        description: `Arquitectura unificada de ${PLUS_PRODUCT_NAME} v${PLUS_VERSION} (modo ${process.env.ZULVAKO_TOOL_MODE || "cloudflare"}, Pulse X + OCR, JobManager y 9 Mega-Dominios).`,
      },
      {
        uri: "zulvako://plus/recipes",
        name: "Zulvako Recipes",
        mimeType: "application/json",
        description: "Recetas rápidas para Blender, Video, Terminal y Workspace.",
      },
      {
        uri: "zulvako://pulse/windows",
        name: "Pulse X Live Windows",
        mimeType: "application/json",
        description: "Ventanas visibles detectadas por Pulse X (si está activo; si está apagado devuelve { running: false, windows: [] }).",
      },
      {
        uri: "zulvako://security/status",
        name: "Zulvako Security Status",
        mimeType: "application/json",
        description: "Estado del perfil de seguridad (personal/strict), política de aprobación y guardias críticos (sin secretos).",
      },
      {
        uri: "zulvako://jobs/active",
        name: "Zulvako Active Async Jobs",
        mimeType: "application/json",
        description: "Lista y estado en vivo de trabajos largos en JobManager.",
      },
      {
        uri: "zulvako://sessions/active",
        name: "Zulvako Active Code Mode Sessions",
        mimeType: "application/json",
        description: "Metadatos en vivo de sesiones efímeras en RAM (session_id, keys_count, bytes_used, ttl_left_sec; sin valores crudos).",
      },
      {
        uri: "zulvako://plugins/loaded",
        name: "Zulvako Loaded User Plugins",
        mimeType: "application/json",
        description: "Plugins ESM de usuario cargados desde ZULVAKO_PLUGINS_DIR o ~/.zulvako/plugins y reporte de fallos aislados.",
      },
    ],
  }));

  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
    resourceTemplates: [
      {
        uriTemplate: "zulvako://jobs/{id}",
        name: "Async Job Details & Logs",
        mimeType: "application/json",
        description: "Estado detallado y últimos logs de un trabajo largo en JobManager.",
      },
      {
        uriTemplate: "zulvako://snippets/{name}",
        name: "Saved Code Mode Snippet",
        mimeType: "application/json",
        description: "Código y metadatos de un snippet guardado en snippet-store.",
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = String(request.params.uri);
    if (uri === "zulvako://plus/overview") {
      const res = await kernel.execute("Guide", { action: "overview" });
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(res.data, null, 2) }] };
    }
    if (uri === "zulvako://plus/recipes") {
      const res = await kernel.execute("Guide", { action: "recipes" });
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(res.data, null, 2) }] };
    }
    if (uri === "zulvako://pulse/windows") {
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
    if (uri === "zulvako://security/status") {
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
    if (uri === "zulvako://jobs/active") {
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(kernel.jobManager.list(), null, 2) }] };
    }
    if (uri === "zulvako://sessions/active") {
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(kernel.sessionStore.listActiveMetadata(), null, 2) }] };
    }
    if (uri === "zulvako://plugins/loaded") {
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(kernel.getPluginsMetadata(), null, 2) }] };
    }
    const jobMatch = uri.match(/^zulvako:\/\/jobs\/([^/]+)$/);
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
    const snippetMatch = uri.match(/^zulvako:\/\/snippets\/([^/]+)$/);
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
              text: `Ejecuta una auditoría de seguridad (${scope}) usando execute(): consulta zulvako.System.get_environment_info(), zulvako.Security.policy_status() y zulvako.Security.verify_audit_integrity(), y reporta hallazgos sin exponer secretos.`,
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
  const server = createZulvakoMcpServer(kernel, options);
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
        default_tool_mode: process.env.ZULVAKO_TOOL_MODE || "cloudflare",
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
      String(process.env.ZULVAKO_PULSE_HUD || "").toLowerCase() !== "off" &&
      String(process.env.ZULVAKO_LIVE_WATCHER || "").toLowerCase() !== "off"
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
    process.stderr.write(`[Zulvako] Fatal error: ${err?.stack || err?.message || err}\n`);
    process.exit(1);
  });
}
