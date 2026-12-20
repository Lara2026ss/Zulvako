#!/usr/bin/env node
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCli, runStatus } from "../src/cli/init-cli.mjs";
import { createUi } from "../src/cli/terminal-ui.mjs";
import { VERSION } from "../host/src/version.mjs";
import { applyPulseConfigLive, callPulseXService, ensurePulseXService, loadPulseConfig } from "../src/plus/pulse-x-domain.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function runScript(relPath, args = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT_DIR, relPath), ...args], {
      cwd: ROOT_DIR,
      stdio: "inherit",
    });
    child.once("exit", (code) => resolve(code ?? 0));
  });
}

function printHelp(ui) {
  console.log(ui.banner(`Zalvryx Plus v${VERSION}`, "CLI Unificado"));
  console.log(`  Uso: zalvryx-plus <comando> [flags]\n`);
  console.log(`  ${ui.bold("Comandos:")}`);
  console.log(`    ${ui.accent("help, --help")}          Muestra esta ayuda.`);
  console.log(`    ${ui.accent("remote [flags]")}        Inicia el Remote Gateway (Gemini App iPhone & Web).`);
  console.log(`                          Flags: --check-only --local-only --tunnel auto|tailscale|cloudflared|ngrok|none`);
  console.log(`                                 --port <N|auto> --public-url --policy --tool-mode --tray --new-pin --json`);
  console.log(`    ${ui.accent("status [--json]")}       Resumen de clientes, Pulse X y entorno.`);
  console.log(`    ${ui.accent("doctor [--fix]")}        Ejecuta diagnóstico de herramientas (Guide.doctor).`);
  console.log(`    ${ui.accent("pulse <cmd>")}           Controla Pulse X: on|off|toggle | hud on|off|toggle | sound on|off | start|stop|restart|status.`);
  console.log(`    ${ui.accent("init [flags]")}          Configura clientes MCP (antigravity, claude, cursor, windsurf).`);
  console.log(`    ${ui.accent("bench")}                 Ejecuta benchmarks reproducibles.`);
  console.log(`    ${ui.accent("audit")}                 Ejecuta audit:all completo.`);
  console.log(`    ${ui.accent("release-manifest")}      Genera/verifica SHA-256 de binarios Pulse X.\n`);
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0] || "help";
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

  if (cmd === "pulse") {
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
          : `${ui.badge(targetOn ? "ON" : "OFF")} Pulse X ${targetOn ? "activado (daemon + HUD 3D listos)" : "desactivado (daemon detenido, 0% CPU)"}`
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
          : `${ui.badge(targetHud ? "HUD ON" : "HUD OFF")} Pulse X HUD 3D ${targetHud ? `activado (${applied.config.hud_hotkey})` : "oculto"}`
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
          : `${ui.badge(targetSnd ? "SOUND ON" : "MUTE")} Sonido HUD ${targetSnd ? "activado" : "silenciado"}`
      );
      return;
    }

    if (sub === "start") {
      await applyPulseConfigLive({ pulse_x_enabled: true });
      const st = await ensurePulseXService();
      console.log(isJson ? JSON.stringify(st, null, 2) : `${ui.badge("OK")} Pulse X activo v${st.version} (${st.capture_mode_default || "auto"})`);
      return;
    }
    if (sub === "stop") {
      await callPulseXService("/shutdown", {}, 2000).catch(() => {});
      console.log(isJson ? JSON.stringify({ ok: true, stopped: true }) : `${ui.badge("OK")} Pulse X detenido.`);
      return;
    }
    if (sub === "restart") {
      await callPulseXService("/shutdown", {}, 2000).catch(() => {});
      await new Promise((r) => { const t = setTimeout(r, 350); t.unref?.(); });
      const st = await ensurePulseXService();
      console.log(isJson ? JSON.stringify(st, null, 2) : `${ui.badge("OK")} Pulse X reiniciado v${st.version}`);
      return;
    }
    const cfg = loadPulseConfig();
    const st = cfg.pulse_x_enabled ? await callPulseXService("/health", {}, 1500).catch(() => null) : null;
    console.log(
      isJson
        ? JSON.stringify({ ok: Boolean(st?.ok), config: cfg, service: st }, null, 2)
        : `${st?.ok ? ui.badge("ACTIVO") : ui.badge("OFFLINE")} Pulse X ${st?.ok ? `v${st.version}` : "(apagado)"} · HUD=${cfg.hud_enabled ? "on" : "off"} · Sound=${cfg.hud_sound_enabled ? "on" : "off"} · Hotkey=${cfg.hud_hotkey}`
    );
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
    else console.log(ui.banner(`Zalvryx Plus v${VERSION}`, "Doctor") + "\n" + JSON.stringify(res.data, null, 2));
    return;
  }

  if (cmd === "status") {
    const st = runStatus();
    if (isJson) console.log(JSON.stringify({ version: VERSION, ...st }, null, 2));
    else {
      console.log(ui.banner(`Zalvryx Plus v${VERSION}`, "Status"));
      console.log(ui.kv("Pulse X Binary", st?.pulse_x_exe?.exists ? ui.ok("listo") : ui.warn("no compilado")));
      console.log(ui.kv("MotionWeb", st?.motionweb_deps?.installed ? ui.ok("listo") : ui.warn("no encontrado")));
      console.log(ui.kv("Clientes", Object.entries(st?.clients || {}).map(([k, v]) => `${k}:${v?.configured ? "si" : "no"}`).join(" ")));
    }
    return;
  }

  const res = await runCli(argv);
  if (!res?.ok) process.exit(1);
}

main().catch((err) => {
  console.error(`[zalvryx-plus] Fatal: ${err?.message || err}`);
  process.exit(1);
});
