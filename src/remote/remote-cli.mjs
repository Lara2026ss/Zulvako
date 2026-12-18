#!/usr/bin/env node
/**
 * ZALVRYX PLUS — REMOTE GATEWAY CLI (`npm run remote`)
 */
import { RemoteGateway } from "./remote-gateway.mjs";
import { startTunnel } from "./tunnel-adapter.mjs";
import { callPulseXService } from "../plus/pulse-x-domain.mjs";

function parseArgs(argv) {
  const opts = {
    tunnel: "auto",
    tray: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port" && argv[i + 1]) opts.port = Number(argv[++i]);
    else if (a === "--public-url" && argv[i + 1]) opts.publicUrl = argv[++i];
    else if (a === "--policy" && argv[i + 1]) opts.remotePolicy = argv[++i];
    else if (a === "--tool-mode" && argv[i + 1]) opts.toolMode = argv[++i];
    else if (a === "--tunnel" && argv[i + 1]) opts.tunnel = argv[++i];
    else if (a === "--local-only") opts.tunnel = "none";
    else if (a === "--tray") opts.tray = true;
  }
  return opts;
}

async function syncTrayBestEffort(payload) {
  try {
    await callPulseXService("/tray/remote", payload, 4000);
  } catch {
    // Pulse X may not be built or available; never fail remote CLI
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const gw = new RemoteGateway({
    port: opts.port,
    publicUrl: opts.publicUrl,
    remotePolicy: opts.remotePolicy,
    toolMode: opts.toolMode,
  });

  const info = await gw.start();

  const tunnelRes = await startTunnel({
    tunnel: opts.tunnel,
    port: info.port,
    publicUrl: opts.publicUrl,
  });

  if (tunnelRes.ok && tunnelRes.publicUrl && !opts.publicUrl) {
    gw.publicUrlOverride = tunnelRes.publicUrl;
  }

  const finalMcpUrl = `${gw.getPublicBaseUrl()}/mcp`;

  if (opts.tray) {
    await syncTrayBestEffort({
      enable: true,
      paused: gw.paused,
      admin_url: `http://${gw.host}:${info.port}`,
      admin_token: info.adminToken,
      public_url: finalMcpUrl,
    });
  }

  console.log("\n  ==========================================================");
  console.log("  Zalvryx Plus Remote MCP Gateway (Gemini App iPhone & Web)");
  console.log("  ==========================================================");
  console.log(`  Estado          : ACTIVO (${info.remotePolicy})`);
  console.log(`  Tool Mode       : ${opts.toolMode || process.env.ZALVRYX_REMOTE_TOOL_MODE || "cloudflare"}`);
  console.log(`  Túnel           : ${tunnelRes.provider}${tunnelRes.fallbackLocal ? " (fallback local)" : ""}`);
  console.log(`  MCP Endpoint    : ${finalMcpUrl}`);
  console.log(`  Pairing PIN     : ${info.pin}  (expira en ${info.pinExpiresInSec}s)`);
  console.log(`  Dashboard Local : ${info.localUiUrl}`);
  console.log("  ----------------------------------------------------------");
  console.log("  Gemini App: Configuración -> Conectores -> + Personalizado");
  console.log("  Pega la URL MCP Endpoint e ingresa el PIN cuando te lo pida.");
  if (!tunnelRes.ok && tunnelRes.missing) {
    console.log("  ----------------------------------------------------------");
    console.log(`  [AVISO] '${tunnelRes.provider}' no está instalado en PATH.`);
    if (tunnelRes.installCmd) console.log(`  Instala con : ${tunnelRes.installCmd}`);
    if (tunnelRes.retryCmd) console.log(`  Reintenta   : ${tunnelRes.retryCmd}`);
  } else if (tunnelRes.warning) {
    console.log(`  [AVISO] ${tunnelRes.warning}`);
  }
  console.log("  Presiona Ctrl+C para cerrar limpiamente.");
  console.log("  ==========================================================\n");

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    if (opts.tray) {
      await syncTrayBestEffort({ enable: false });
    }
    await tunnelRes.stop();
    await gw.stop();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(`[Zalvryx Remote] Fatal: ${err?.stack || err?.message || err}`);
  process.exit(1);
});
