#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runCli, runStatus } from "../src/cli/init-cli.mjs";
import { createUi } from "../src/cli/terminal-ui.mjs";
import { VERSION } from "../host/src/version.mjs";
import {
  applyPulseConfigLive,
  callPulseXService,
  ensurePulseXService,
  loadPulseConfig,
} from "../src/plus/pulse-x-domain.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const LOG_FILE = path.join(
  process.env.LOCALAPPDATA || os.tmpdir(),
  "SakiroHost",
  "logs",
  "remote.log"
);

function runScript(relPath, args = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT_DIR, relPath), ...args], {
      cwd: ROOT_DIR,
      stdio: "inherit",
    });
    child.once("exit", (code) => resolve(code ?? 0));
  });
}

function readTailLines(filePath, maxLines = 50) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
  return lines.slice(-Math.max(1, maxLines));
}

function parseLinesFlag(args) {
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === "--lines" || args[i] === "-n") && args[i + 1]) {
      const n = Number(args[i + 1]);
      if (Number.isFinite(n) && n > 0) return Math.floor(n);
    }
  }
  return 50;
}

function printHelp(ui) {
  console.log(
    ui.clack({
      title: `Sakiro v${VERSION}`,
      subtitle: "CLI Unificado · by Saniko",
      rows: [
        ["remote [flags]", "Inicia el Remote Gateway (Gemini App iPhone & Web)"],
        ["status [--json]", "Resumen de clientes, ShunX (75 FPS) y entorno"],
        ["doctor [--fix]", "Ejecuta diagnóstico de herramientas (Guide.doctor)"],
        ["logs [-n N]", "Muestra las últimas líneas de SakiroHost/logs/remote.log"],
        ["pin", "Cómo emitir o consultar el PIN de vinculación OAuth"],
        ["hud | shunx <cmd>", "Controla ShunX: on|off|toggle|hud|sound|start|stop|restart|status"],
        ["init [flags]", "Configura clientes MCP (antigravity, claude, cursor, windsurf)"],
        ["bench | audit", "Benchmarks reproducibles o audit:all completo"],
        ["release-manifest", "Genera/verifica SHA-256 de binarios"],
      ],
      footer: "Uso: sakiro <comando> [flags]  ·  Alias legacy: zulvako",
    })
  );
}

async function handleShunxCommand(rest, ui, isJson) {
  const sub = (rest[0] || "status").toLowerCase();
  const arg2 = (rest[1] || "").toLowerCase();

  if (sub === "on" || sub === "off" || sub === "toggle") {
    const cur = loadPulseConfig();
    const targetOn = sub === "toggle" ? !cur.pulse_x_enabled : sub === "on";
    const applied = await applyPulseConfigLive(
      { pulse_x_enabled: targetOn, hud_enabled: targetOn, show_feedback: targetOn },
      { stopDaemonWhenDisabled: !targetOn, startDaemonWhenEnabled: targetOn }
    );
    console.log(
      isJson
        ? JSON.stringify(applied, null, 2)
        : `${ui.badge(targetOn ? "ON" : "OFF")} ShunX ${targetOn ? "activado (daemon + HUD 75 FPS listos)" : "desactivado (daemon detenido, 0% CPU)"}`
    );
    return;
  }

  if (sub === "hud") {
    const cur = loadPulseConfig();
    const targetHud = arg2 === "on" ? true : arg2 === "off" ? false : !cur.hud_enabled;
    const applied = await applyPulseConfigLive(
      { hud_enabled: targetHud, ...(targetHud ? { pulse_x_enabled: true } : {}), show_feedback: targetHud },
      { startDaemonWhenEnabled: targetHud }
    );
    console.log(
      isJson
        ? JSON.stringify(applied, null, 2)
        : `${ui.badge(targetHud ? "HUD ON" : "HUD OFF")} ShunX HUD 75 FPS ${targetHud ? `activado (${applied.config.hud_hotkey})` : "oculto"}`
    );
    return;
  }

  if (sub === "sound") {
    const cur = loadPulseConfig();
    const targetSnd = arg2 === "on" ? true : arg2 === "off" ? false : !cur.hud_sound_enabled;
    const applied = await applyPulseConfigLive({ hud_sound_enabled: targetSnd });
    console.log(
      isJson
        ? JSON.stringify(applied, null, 2)
        : `${ui.badge(targetSnd ? "SOUND ON" : "MUTE")} Sonido ShunX ${targetSnd ? "activado" : "silenciado"}`
    );
    return;
  }

  if (sub === "start") {
    await applyPulseConfigLive({ pulse_x_enabled: true });
    const st = await ensurePulseXService();
    console.log(
      isJson
        ? JSON.stringify(st, null, 2)
        : `${ui.badge("OK")} ShunX activo v${st.version} (${st.capture_mode_default || "auto"})`
    );
    return;
  }

  if (sub === "stop") {
    await callPulseXService("/shutdown", {}, 2000).catch(() => {});
    console.log(isJson ? JSON.stringify({ ok: true, stopped: true }) : `${ui.badge("OK")} ShunX detenido.`);
    return;
  }

  if (sub === "restart") {
    await callPulseXService("/shutdown", {}, 2000).catch(() => {});
    await new Promise((r) => {
      const t = setTimeout(r, 350);
      t.unref?.();
    });
    const st = await ensurePulseXService();
    console.log(isJson ? JSON.stringify(st, null, 2) : `${ui.badge("OK")} ShunX reiniciado v${st.version}`);
    return;
  }

  const cfg = loadPulseConfig();
  const st = cfg.pulse_x_enabled ? await callPulseXService("/health", {}, 1500).catch(() => null) : null;
  console.log(
    isJson
      ? JSON.stringify({ ok: Boolean(st?.ok), config: cfg, service: st }, null, 2)
      : `${st?.ok ? ui.badge("ACTIVO") : ui.badge("OFFLINE")} ShunX ${st?.ok ? `v${st.version}` : "(apagado)"} · HUD=${cfg.hud_enabled ? "on" : "off"} · Sound=${cfg.hud_sound_enabled ? "on" : "off"} · Hotkey=${cfg.hud_hotkey}`
  );
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = (argv[0] || "help").toLowerCase();
  const rest = argv.slice(1);
  const isJson = rest.includes("--json");
  const ui = createUi({ json: isJson, plain: rest.includes("--plain") });

  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    printHelp(ui);
    return;
  }

  if (cmd === "remote") {
    const code = await runScript("src/remote/remote-cli.mjs", rest);
    process.exit(code);
  }

  if (cmd === "bench") {
    const code = await runScript("scripts/benchmark.mjs", rest);
    process.exit(code);
  }

  if (cmd === "audit") {
    const code = await runScript("studio/scripts/audit-all.mjs", rest);
    process.exit(code);
  }

  if (cmd === "logs") {
    const count = parseLinesFlag(rest);
    const lines = readTailLines(LOG_FILE, count);
    if (isJson) {
      console.log(JSON.stringify({ ok: true, file: LOG_FILE, exists: fs.existsSync(LOG_FILE), lines }, null, 2));
      return;
    }
    if (!fs.existsSync(LOG_FILE)) {
      console.log(`  ${ui.warn("[WARN]")} No hay log todavía en ${LOG_FILE}`);
      return;
    }
    console.log(
      ui.clack({
        title: `Sakiro v${VERSION}`,
        subtitle: `Logs (${lines.length} líneas)`,
        rows: [["Archivo", LOG_FILE]],
        footer: "Usa --lines <N> para ajustar cantidad",
      })
    );
    for (const line of lines) console.log(line);
    return;
  }

  if (cmd === "pin") {
    const port = Number(process.env.SAKIRO_REMOTE_PORT || process.env.ZULVAKO_REMOTE_PORT || 8765);
    const uiUrl = `http://127.0.0.1:${port}/ui`;
    if (isJson) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            dashboard_url: uiUrl,
            hint: "Ejecuta `sakiro remote --new-pin` o abre el dashboard local para ver o rotar el PIN de 6 dígitos.",
          },
          null,
          2
        )
      );
      return;
    }
    console.log(
      ui.clack({
        title: `Sakiro v${VERSION}`,
        subtitle: "Pairing PIN (OAuth 2.1)",
        rows: [
          ["Nuevo PIN", "sakiro remote --new-pin"],
          ["Dashboard", uiUrl],
          ["Seguridad", "El PIN se muestra únicamente en el dashboard loopback"],
        ],
        footer: "Pulsa U dentro de `sakiro remote` para abrir el dashboard",
      })
    );
    return;
  }

  if (cmd === "hud" || cmd === "shunx" || cmd === "pulse") {
    await handleShunxCommand(rest, ui, isJson);
    return;
  }

  if (cmd === "doctor") {
    const fix = rest.includes("--fix");
    const { PlusKernel } = await import("../src/plus/plus-kernel.mjs");
    const kernel = new PlusKernel({ rootDir: ROOT_DIR });
    await kernel.init({ lazyRobloxBridge: true, loadPlugins: false });
    const res = await kernel.execute("Guide", { action: "doctor", args: { fix } });
    await kernel.shutdown();
    if (isJson) console.log(JSON.stringify(res, null, 2));
    else console.log(ui.banner(`Sakiro v${VERSION}`, "Doctor") + "\n" + JSON.stringify(res.data, null, 2));
    return;
  }

  if (cmd === "status") {
    const st = runStatus();
    if (isJson) console.log(JSON.stringify({ version: VERSION, ...st }, null, 2));
    else {
      const shunxState = st?.shunx_exe?.exists || st?.pulse_x_exe?.exists ? ui.ok("listo") : ui.warn("no compilado");
      const motionState = st?.motionweb_deps?.installed ? ui.ok("listo") : ui.warn("no encontrado");
      const clientsSummary = Object.entries(st?.clients || {})
        .map(([k, v]) => `${k}:${v?.configured ? "si" : "no"}`)
        .join(" ");
      console.log(
        ui.clack({
          title: `Sakiro v${VERSION}`,
          subtitle: "Status",
          rows: [
            ["ShunX HUD", shunxState],
            ["MotionWeb", motionState],
            ["Clientes", clientsSummary || "ninguno"],
          ],
          footer: "Usa `sakiro remote --check-only` para verificar túneles y puerto",
        })
      );
    }
    return;
  }

  const res = await runCli(argv);
  if (!res?.ok) process.exit(1);
}

main().catch((err) => {
  console.error(`[sakiro] Fatal: ${err?.message || err}`);
  process.exit(1);
});
