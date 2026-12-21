#!/usr/bin/env node
/**
 * ZALVRYX PLUS — REMOTE GATEWAY CLI v9.5.1 (`npm run remote` / `npm run remote:check`)
 * Features:
 * - Parallel preflight diagnostics (--check-only [--json])
 * - Auto-reconnecting resilient tunnel (exponential backoff 2->5->10->20->30s)
 * - Clean ANSI terminal UX via terminal-ui.mjs (respects NO_COLOR / --plain / --json)
 * - Interactive TTY keyboard controls: [p] pause/resume, [n] new PIN, [c] copy URL,
 *   [u] open /ui, [r] reconnect tunnel & Pulse X, [s] status summary, [d] toggle debug,
 *   [h] help, [q]/Ctrl+C clean shutdown
 */
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RemoteGateway } from "./remote-gateway.mjs";
import { resolveBinaryPath, startResilientTunnel } from "./tunnel-adapter.mjs";
import { OAuthStore } from "./oauth-store.mjs";
import { callPulseXService, ensurePulseXService, notifyHudStateBestEffort } from "../plus/pulse-x-domain.mjs";
import { createUi, formatDuration, redactTerminalText } from "../cli/terminal-ui.mjs";
import { VERSION } from "../../host/src/version.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..", "..");
const PULSE_X_EXE = path.join(ROOT_DIR, "services", "pulse-x-service", "bin", "publish", "ZalvryxPulseX.exe");
const LOG_DIR = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "ZalvryxHost", "logs");
const LOG_FILE = path.join(LOG_DIR, "remote-gateway.txt");
const MAX_LOG_BYTES = 2 * 1024 * 1024;

function appendLogFile(line) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_LOG_BYTES) {
      const prev = `${LOG_FILE}.old`;
      try { if (fs.existsSync(prev)) fs.unlinkSync(prev); } catch {}
      try { fs.renameSync(LOG_FILE, prev); } catch {}
    }
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${redactTerminalText(line)}\n`, "utf8");
  } catch {}
}

function parseArgs(argv) {
  const opts = {
    tunnel: "auto",
    tray: false,
    checkOnly: false,
    json: false,
    plain: false,
    interactive: true,
    verbose: false,
    port: undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port" && argv[i + 1]) {
      const v = argv[++i];
      opts.port = v === "auto" ? 0 : Number(v);
    } else if (a === "--public-url" && argv[i + 1]) opts.publicUrl = argv[++i];
    else if (a === "--policy" && argv[i + 1]) opts.remotePolicy = argv[++i];
    else if (a === "--tool-mode" && argv[i + 1]) opts.toolMode = argv[++i];
    else if (a === "--tunnel" && argv[i + 1]) opts.tunnel = argv[++i];
    else if (a === "--local-only") opts.tunnel = "none";
    else if (a === "--tray") opts.tray = true;
    else if (a === "--no-tray") opts.tray = false;
    else if (a === "--new-pin") opts.forceNewPin = true;
    else if (a === "--check-only") opts.checkOnly = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--plain") opts.plain = true;
    else if (a === "--no-interactive") opts.interactive = false;
    else if (a === "--verbose" || a === "-v") opts.verbose = true;
  }
  return opts;
}

function probePortBind(port, host) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", (err) => resolve({ free: false, code: err?.code || "IN_USE" }));
    srv.listen(port, host, () => {
      const addr = srv.address();
      srv.close(() => resolve({ free: true, port: addr && typeof addr === "object" ? addr.port : port }));
    });
  });
}

export async function checkPortFree(port) {
  const [v4, v6] = await Promise.all([probePortBind(port, "127.0.0.1"), probePortBind(port, "::1").catch(() => ({ free: true }))]);
  if (v4.free && v6.free) return { free: true, state: "free", port };
  // Distinguish Zalvryx Remote Gateway already running vs foreign process
  try {
    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), 700);
    tm.unref?.();
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: ctrl.signal });
    clearTimeout(tm);
    const json = await res.json().catch(() => null);
    if (json?.service === "zalvryx-plus-remote") {
      return { free: false, state: "zalvryx_active", code: "ZALVRYX_ALREADY_RUNNING" };
    }
  } catch {}
  return { free: false, state: "foreign_in_use", code: v4.code || v6.code || "EADDRINUSE" };
}

async function copyToClipboard(text) {
  if (process.platform !== "win32") return false;
  return new Promise((resolve) => {
    try {
      const child = spawn("clip.exe", [], { windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
      child.once("error", () => resolve(false));
      child.once("close", (code) => resolve(code === 0));
      child.stdin.write(String(text || ""));
      child.stdin.end();
    } catch {
      resolve(false);
    }
  });
}

function openUrlInBrowser(url) {
  if (process.platform !== "win32") return;
  try {
    const child = spawn("cmd.exe", ["/c", "start", "", String(url)], { detached: true, stdio: "ignore", windowsHide: true });
    child.unref();
  } catch {}
}

async function syncTrayBestEffort(payload) {
  try {
    await callPulseXService("/tray/remote", payload, 4000);
  } catch {}
}

export async function runPreflight(opts = {}) {
  const port = opts.port !== undefined && opts.port > 0 ? opts.port : Number(process.env.ZALVRYX_REMOTE_PORT || 8765);
  const pulseExists = fs.existsSync(PULSE_X_EXE);
  const [portStatus, pulseHealth] = await Promise.all([
    opts.port === 0 ? Promise.resolve({ free: true, port: 0 }) : checkPortFree(port),
    pulseExists ? callPulseXService("/health", {}, 1500).catch(() => null) : Promise.resolve(null),
  ]);

  const tsBin = resolveBinaryPath("tailscale");
  const cfBin = resolveBinaryPath("cloudflared");
  const ngBin = resolveBinaryPath("ngrok");
  const store = new OAuthStore();
  const paired = store.getPairedStats();

  const checks = [
    {
      id: "node",
      label: "Node.js",
      status: Number(process.versions.node.split(".")[0]) >= 22 ? "OK" : "FAIL",
      detail: `v${process.versions.node}`,
      fix: "Instala Node.js >= 22.0.0",
    },
    {
      id: "pulse_exe",
      label: "Pulse X Binary",
      status: pulseExists ? "OK" : "WARN",
      detail: pulseExists ? "publicado (win-x64)" : "no encontrado en bin/publish",
      fix: "Ejecuta: dotnet publish services/pulse-x-service -c Release -r win-x64 --self-contained true -o services/pulse-x-service/bin/publish",
    },
    {
      id: "pulse_health",
      label: "Pulse X Daemon",
      status: pulseHealth?.ok ? "OK" : "WARN",
      detail: pulseHealth?.ok ? `activo v${pulseHealth.version} (${pulseHealth.capture_mode_default || "auto"})` : "apagado (auto-arranca al usar desktop.*)",
      fix: "Inicia con: zalvryx-plus pulse start",
    },
    {
      id: "port",
      label: `Puerto Local ${port}`,
      status: portStatus.free ? "OK" : portStatus.state === "zalvryx_active" ? "WARN" : "WARN",
      detail: portStatus.free
        ? "disponible (IPv4 + IPv6)"
        : portStatus.state === "zalvryx_active"
        ? `gateway Zalvryx ya activo en :${port} (usa --port auto para segunda instancia)`
        : `ocupado por otro proceso (${portStatus.code}) — usa --port auto o libera :${port}`,
      fix: `npm run remote -- --port auto`,
    },
    {
      id: "tunnel",
      label: "Túneles HTTPS",
      status: tsBin || cfBin || ngBin || opts.publicUrl ? "OK" : "WARN",
      detail: [
        tsBin ? "tailscale" : null,
        cfBin ? "cloudflared" : null,
        ngBin ? "ngrok" : null,
        opts.publicUrl ? "public-url" : null,
      ].filter(Boolean).join(", ") || "ninguno en PATH (solo modo local)",
      fix: "Instala Tailscale: winget install Tailscale.Tailscale",
    },
    {
      id: "oauth_vault",
      label: "Conexiones OAuth",
      status: "OK",
      detail: `${paired.uniqueDevicesCount ?? paired.activeClientsCount ?? 0} dispositivo(s) activo(s) (${paired.activeTokensCount} token(s) vigentes)`,
    },
    {
      id: "policies",
      label: "Políticas MCP",
      status: "OK",
      detail: `mode=${opts.toolMode || process.env.ZALVRYX_REMOTE_TOOL_MODE || process.env.ZALVRYX_TOOL_MODE || "compact"} | remote=${opts.remotePolicy || process.env.ZALVRYX_REMOTE_POLICY || "balanced"} | sec=${process.env.ZALVRYX_SECURITY_PROFILE || "personal"}`,
    },
  ];

  const hasFail = checks.some((c) => c.status === "FAIL");
  return { ok: !hasFail, version: VERSION, checks };
}

function printPreflight(res, ui) {
  console.log(ui.banner(`Zalvryx Plus v${res.version}`, "Preflight Diagnóstico Remoto"));
  for (const c of res.checks) {
    const icon = c.status === "OK" ? ui.ok("[OK]") : c.status === "WARN" ? ui.warn("[WARN]") : ui.err("[FAIL]");
    console.log(`  ${icon.padEnd(ui.color ? 18 : 7)} ${c.label.padEnd(20)} ${c.detail}`);
    if (c.status !== "OK" && c.fix) console.log(`           ${ui.muted("-> " + c.fix)}`);
  }
  console.log(ui.hr("-"));
  console.log(`  Resultado: ${res.ok ? ui.badge("OK") : ui.badge("FAIL")}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const ui = createUi({ plain: opts.plain, json: opts.json });

  if (opts.checkOnly) {
    const pre = await runPreflight(opts);
    if (opts.json) console.log(JSON.stringify(pre, null, 2));
    else printPreflight(pre, ui);
    process.exit(pre.ok ? 0 : 1);
  }

  let verbose = opts.verbose;
  const gw = new RemoteGateway({
    port: opts.port,
    publicUrl: opts.publicUrl,
    remotePolicy: opts.remotePolicy,
    toolMode: opts.toolMode,
    forceNewPin: opts.forceNewPin,
    verbose: true,
    onLog: (line) => {
      const safe = redactTerminalText(line);
      appendLogFile(safe);
      if (!verbose && !/OAuth|\[ERR\]|\[túnel\]/.test(safe)) return;
      console.log(`  ${ui.muted("[req]")} ${safe}`);
    },
    onPinIssued: (pinInfo) => {
      console.log(`\n  ${ui.accent("[OAuth]")} Pairing PIN: ${ui.bold(pinInfo.pin)} (expira en ${pinInfo.expiresInSec}s)\n`);
    },
  });

  let info;
  try {
    info = await gw.start();
  } catch (err) {
    if (err?.code === "EADDRINUSE") {
      console.error(`${ui.err("[FAIL]")} Puerto ocupado. Reintenta con: ${ui.accent("npm run remote -- --port auto")}`);
      process.exit(1);
    }
    throw err;
  }

  const pulseSt = await ensurePulseXService().catch(() => null);
  gw.pulseXAlive = Boolean(pulseSt?.ok);

  const tunnelRes = await startResilientTunnel({
    tunnel: opts.tunnel,
    port: info.port,
    publicUrl: opts.publicUrl,
    onStateChanged: ({ state, attempt, delayMs, provider }) => {
      gw.tunnelProvider = provider || opts.tunnel;
      gw.tunnelState = state;
      if (state === "reconnecting") {
        console.log(`  ${ui.warn("[túnel]")} Reconectando ${provider} (intento #${attempt}, espera ${Math.round(delayMs / 1000)}s)...`);
      }
    },
    onUrlChanged: (newUrl) => {
      if (!opts.publicUrl) {
        gw.publicUrlOverride = newUrl;
        gw.tunnelState = "connected";
        console.log(`  ${ui.ok("[túnel]")} URL actualizada: ${ui.accent(`${newUrl}/mcp`)}`);
        if (opts.tray) {
          syncTrayBestEffort({
            enable: true,
            paused: gw.paused,
            admin_url: `http://${gw.host}:${info.port}`,
            admin_token: info.adminToken,
            public_url: `${newUrl}/mcp`,
          }).catch(() => {});
        }
      }
    },
  });

  gw.tunnelProvider = tunnelRes.provider;
  gw.tunnelState = tunnelRes.state;
  if (tunnelRes.ok && tunnelRes.publicUrl && !opts.publicUrl) {
    gw.publicUrlOverride = tunnelRes.publicUrl;
  }

  const getMcpUrl = () => `${gw.getPublicBaseUrl()}/mcp`;

  if (opts.tray) {
    await syncTrayBestEffort({
      enable: true,
      paused: gw.paused,
      admin_url: `http://${gw.host}:${info.port}`,
      admin_token: info.adminToken,
      public_url: getMcpUrl(),
    });
  }

  const stripAnsi = (s) => String(s || "").replace(/\x1b\[[0-9;]*m/g, "");
  const clipText = (s, maxLen) => {
    const str = String(s || "");
    if (str.length <= maxLen) return str;
    return maxLen > 3 ? `${str.slice(0, maxLen - 1)}…` : str.slice(0, maxLen);
  };

  const printBanner = (clearScreen = false) => {
    if (clearScreen && process.stdout.isTTY && !opts.plain) {
      process.stdout.write("\x1b[2J\x1b[H");
    }
    const pairedNow = gw.store.getPairedStats();
    const realDevices = pairedNow.uniqueDevicesCount ?? pairedNow.activeClientsCount ?? 0;
    const liveSessions = gw.sessions.size;
    const effMode = opts.toolMode || process.env.ZALVRYX_REMOTE_TOOL_MODE || process.env.ZALVRYX_TOOL_MODE || "compact";
    const toolCountLabel = effMode === "cloudflare" ? "2 tools" : effMode === "full" ? "9 tools" : "4 tools";
    const cBorder = (t) => (ui.color ? `\x1b[38;5;240m${t}\x1b[0m` : t);
    const cKey = (k) => (ui.color ? `\x1b[1;38;5;117m${k}\x1b[0m` : `[${k}]`);
    const cDotOk = (t) => (ui.color ? `\x1b[1;38;5;78m● ${t}\x1b[0m` : `[${t}]`);
    const cDotWarn = (t) => (ui.color ? `\x1b[1;38;5;214m● ${t}\x1b[0m` : `[${t}]`);
    const cLabel = (t) => (ui.color ? `\x1b[38;5;245m${t}\x1b[0m` : t);

    const cols = Number(process.stdout.columns || 84);
    const innerW = Math.max(66, Math.min(78, cols - 4));
    const topBar = cBorder(ui.color ? `╭${"─".repeat(innerW)}╮` : `+${"-".repeat(innerW)}+`);
    const midBar = cBorder(ui.color ? `├${"─".repeat(innerW)}┤` : `+${"-".repeat(innerW)}+`);
    const botBar = cBorder(ui.color ? `╰${"─".repeat(innerW)}╯` : `+${"-".repeat(innerW)}+`);
    const vBar = cBorder(ui.color ? "│" : "|");

    const row = (content = "") => {
      const vis = stripAnsi(content).length;
      const pad = Math.max(0, innerW - 2 - vis);
      console.log(`  ${vBar}  ${content}${" ".repeat(pad)}${vBar}`);
    };

    const statusPill = gw.paused ? cDotWarn("PAUSADO") : cDotOk("ACTIVO");
    const tunnelPill = gw.tunnelState === "connected" ? cDotOk("ONLINE") : cDotWarn(String(gw.tunnelState || "LOCAL").toUpperCase());
    const pulsePill = gw.pulseXAlive ? cDotOk("120 FPS") : cDotWarn("OFFLINE");
    const shortLogPath = clipText(LOG_FILE, innerW - 18);
    const shortEndpoint = clipText(getMcpUrl(), innerW - 18);

    console.log("");
    console.log(`  ${topBar}`);
    row(`${ui.bold(`ZALVRYX PLUS`)} ${ui.accent(`v${VERSION}`)}  ${ui.muted("·  Remote MCP Gateway")}`);
    console.log(`  ${midBar}`);
    row(`${cLabel("Estado      ")} ${statusPill}   ${cLabel("Política")} ${info.remotePolicy}   ${cLabel("Modo")} ${effMode} (${toolCountLabel})`);
    row(`${cLabel("Conexiones  ")} ${ui.bold(String(liveSessions))} sesión(es) en vivo  ${ui.muted("·")}  ${ui.ok(`${realDevices} dispositivo(s) real(es)`)}`);
    row(`${cLabel("Túnel HTTPS ")} ${tunnelRes.provider}  ${tunnelPill}${tunnelRes.fallbackLocal ? " (local)" : ""}`);
    row(`${cLabel("Endpoint    ")} ${ui.accent(shortEndpoint)}`);
    if (info.pin) {
      row(`${cLabel("Pairing PIN ")} ${ui.bold(info.pin)}  ${ui.muted(`(expira en ${info.pinExpiresInSec}s)`)}`);
    } else {
      row(`${cLabel("Seguridad   ")} ${ui.ok("OAuth 2.1 + DPAPI")}  ${ui.muted("·  pulsa N para nuevo PIN")}`);
    }
    row(`${cLabel("Pulse X HUD ")} ${pulsePill}   ${cLabel("Dashboard")} ${info.localUiUrl}`);
    row(`${cLabel("Archivo Log ")} ${ui.muted(shortLogPath)}`);
    console.log(`  ${midBar}`);
    row(`${cKey("P")} pausa   ${cKey("H")} HUD   ${cKey("S")} sesiones   ${cKey("N")} PIN   ${cKey("C")} copiar URL`);
    row(`${cKey("U")} /ui     ${cKey("L")} log   ${cKey("R")} reconectar ${cKey("D")} debug ${cKey("X")} limpiar  ${cKey("Q")} salir`);
    console.log(`  ${botBar}\n`);
    if (tunnelRes.warning) console.log(`  ${ui.warn("[AVISO]")} ${tunnelRes.warning}`);
    if (!tunnelRes.ok && tunnelRes.installCmd) console.log(`  Instala con : ${tunnelRes.installCmd}`);
  };

  printBanner();

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      if (process.stdin.isTTY) process.stdin.setRawMode?.(false);
    } catch {}
    if (opts.tray) await syncTrayBestEffort({ enable: false });
    await notifyHudStateBestEffort("idle", "", { isRemote: true }).catch(() => {});
    await tunnelRes.stop();
    await gw.stop();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  process.once("SIGHUP", shutdown);

  // Interactive TTY keyboard controls (skipped automatically in non-TTY / --no-interactive)
  if (opts.interactive && process.stdin.isTTY && typeof process.stdin.setRawMode === "function") {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", async (key) => {
      if (key === "\u0003" || key === "q" || key === "Q") {
        console.log(`\n  ${ui.muted("Cerrando Zalvryx Plus Remote...")}`);
        await shutdown();
        return;
      }
      if (key === "p" || key === "P") {
        const nextPaused = gw.setPaused(!gw.paused);
        console.log(`  ${nextPaused ? ui.badge("PAUSADO") : ui.badge("ACTIVO")} Acceso remoto ${nextPaused ? "pausado" : "reanudado"}.`);
        if (nextPaused) notifyHudStateBestEffort("idle", "", { isRemote: true }).catch(() => {});
        if (opts.tray) syncTrayBestEffort({ enable: true, paused: nextPaused }).catch(() => {});
      } else if (key === "n" || key === "N") {
        const p = gw.store.issuePin();
        console.log(`  ${ui.accent("[PIN]")} Nuevo Pairing PIN: ${ui.bold(p.pin)} (expira en ${p.expiresInSec}s)`);
      } else if (key === "c" || key === "C") {
        const okCopy = await copyToClipboard(getMcpUrl());
        console.log(`  ${okCopy ? ui.ok("[OK]") : ui.warn("[WARN]")} ${okCopy ? "URL copiada al portapapeles:" : "No se pudo copiar:"} ${getMcpUrl()}`);
      } else if (key === "l" || key === "L") {
        appendLogFile("[log] Abriendo archivo de logs desde consola");
        openUrlInBrowser(LOG_FILE);
        console.log(`  ${ui.accent("[LOG]")} Abriendo ${LOG_FILE}`);
      } else if (key === "u" || key === "U") {
        openUrlInBrowser(info.localUiUrl);
        console.log(`  ${ui.accent("[UI]")} Abriendo ${info.localUiUrl}`);
      } else if (key === "r" || key === "R") {
        console.log(`  ${ui.warn("[r]")} Reconectando túnel y verificando Pulse X...`);
        const p = await ensurePulseXService().catch(() => null);
        gw.pulseXAlive = Boolean(p?.ok);
        const nxt = await tunnelRes.reconnect();
        console.log(`  ${nxt?.ok ? ui.ok("[OK]") : ui.warn("[WARN]")} Túnel: ${gw.tunnelState} | Pulse X: ${gw.pulseXAlive ? "activo" : "offline"}`);
      } else if (key === "s" || key === "S") {
        const st = gw._buildAdminStatus();
        const ps = gw.store.getPairedStats();
        const devs = ps.uniqueDevicesCount ?? ps.activeClientsCount ?? 0;
        const sessDetail = (st.sessions || []).map((x) => `${x.source}#${x.id}`).join(", ") || "ninguna";
        console.log(`  ${ui.accent("[estado]")} uptime=${formatDuration(st.uptimeSec)} | sesiones=${st.activeSessions} (${sessDetail}) | dispositivos=${devs} | llamadas=${st.stats.callsTotal} (err=${st.stats.callsError}, avg=${st.stats.avgLatencyMs}ms) | pulseX=${st.pulseX.alive ? "ok" : "off"}`);
      } else if (key === "h" || key === "H") {
        const tog = await callPulseXService("/hud/toggle", { toggle: true }, 2500).catch(() => null);
        const on = tog?.config?.hud_enabled;
        console.log(`  ${ui.accent("[HUD]")} Pulse X HUD: ${on === true ? ui.ok("ACTIVADO") : on === false ? ui.warn("DESACTIVADO") : ui.warn("sin respuesta")}`);
      } else if (key === "x" || key === "X") {
        printBanner(true);
      } else if (key === "d" || key === "D") {
        verbose = !verbose;
        console.log(`  ${ui.muted(`[debug] Logs verbosos HTTP: ${verbose ? "ON" : "OFF"}`)}`);
      }
    });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    console.error(`[Zalvryx Remote] Fatal: ${err?.stack || err?.message || err}`);
    process.exit(1);
  });
}
