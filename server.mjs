#!/usr/bin/env node
/**
 * ZALVRYX PLUS v5.0.0 — UNIFIED MCP SERVER
 * Combines Zalvryx Host + Zalvryx Studio into 8 compressed Mega-Domains:
 *   Workspace, Terminal, System, Web, Blender, Video, RobloxStudio, Guide
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  PLUS_PRODUCT_NAME,
  PLUS_SERVER_ID,
  PLUS_VERSION,
  PlusKernel,
} from "./src/plus/plus-kernel.mjs";

const CURRENT_FILE = fileURLToPath(import.meta.url);
const ROOT_DIR = path.dirname(CURRENT_FILE);

export async function createPlusServer(options = {}) {
  const kernel = new PlusKernel({ rootDir: ROOT_DIR, ...options });
  await kernel.init({ lazyRobloxBridge: options.lazyRobloxBridge ?? true });

  const server = new Server(
    { name: PLUS_SERVER_ID, version: PLUS_VERSION },
    { capabilities: { tools: {}, resources: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: kernel.listTools() };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name, arguments: args } = request.params;
    const envelope = await kernel.execute(name, args || {}, { signal: extra?.signal });

    let images = [];
    if (envelope?.ok && envelope?.data && Array.isArray(envelope.data._mcp_images)) {
      images = envelope.data._mcp_images;
      const { _mcp_images, ...rest } = envelope.data;
      envelope.data = rest;
    }

    const content = [{ type: "text", text: JSON.stringify(envelope, null, 2) }];
    for (const img of images) {
      if (img && typeof img.path === "string" && typeof img.mimeType === "string" && fs.existsSync(img.path)) {
        content.push({ type: "image", data: fs.readFileSync(img.path).toString("base64"), mimeType: img.mimeType });
      } else if (img && typeof img.data === "string" && typeof img.mimeType === "string") {
        content.push({ type: "image", data: img.data, mimeType: img.mimeType });
      }
    }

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
        description: `Arquitectura unificada de ${PLUS_PRODUCT_NAME} v${PLUS_VERSION} (8 dominios comprimidos).`,
      },
      {
        uri: "zalvryx://plus/recipes",
        name: "Zalvryx Plus Recipes",
        mimeType: "application/json",
        description: "Recetas rápidas para Blender, Video, Terminal y Workspace.",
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
    throw new Error(`Recurso desconocido: ${uri}`);
  });

  return { server, kernel };
}

async function runSmokeCheck() {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  const tools = kernel.listTools();
  const overview = await kernel.execute("Guide", { action: "overview" });
  const doctor = await kernel.execute("Guide", { action: "doctor" });
  console.log(
    JSON.stringify(
      {
        smoke: "PASS",
        product: PLUS_PRODUCT_NAME,
        version: PLUS_VERSION,
        tools_count: tools.length,
        tools: tools.map((t) => t.name),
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
