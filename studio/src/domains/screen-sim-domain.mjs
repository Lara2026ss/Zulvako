/**
 * SCREENSIM domain ($0, Python Pillow + FFmpeg): Windows 11 + Antigravity 2.0 UI simulator,
 * declarative timeline renderer, desktop capture/recording (gdigrab), and TTS timeline sync.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { execBinary, findFfmpegBinaries } from "../media/ffmpeg-utils.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PRESETS = [
  "antigravity_new_chat", "antigravity_chat_working", "antigravity_usage_popover",
  "antigravity_customizations", "antigravity_voice_settings", "notepad_typing", "desktop_idle",
];

function execPy(payload) {
  const jf = path.join(os.tmpdir(), `zss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`);
  fs.writeFileSync(jf, JSON.stringify(payload), "utf8");
  return new Promise((resolve) => {
    execFile("python", ["-m", "scripts.screensim", jf], { cwd: ROOT, windowsHide: true, timeout: 300_000 }, (err, stdout, stderr) => {
      fs.rmSync(jf, { force: true });
      if (err) return resolve({ ok: false, error: stderr || err.message });
      try { resolve(JSON.parse(stdout.trim().split(/\r?\n/).pop())); } catch { resolve({ ok: true, stdout }); }
    });
  });
}

const wrap = (fn) => async ({ args }) => { try { return await fn(args || {}); } catch (e) { return { ok: false, error: e.message }; } };

export function registerScreenSimDomain(kernel) {
  kernel.registerDomain({
    name: "ScreenSim",
    description: "Simulador dinámico de Windows 11 + Antigravity 2.0 (frames, timelines MP4, captura/grabación real con gdigrab y sincronización con timeline TTS).",
    operations: {
      scene_presets: {
        description: "Lista los presets de pantalla disponibles (Antigravity 2.0 y Windows 11).",
        local: async () => ({ ok: true, presets: PRESETS }),
      },
      render_frame: {
        description: "Renderiza un estado/preset estático a PNG (QA rápido).",
        params: { preset: "string (antigravity_new_chat)", state: "object opcional (user, prompt, note_text, model, claude_pct...)", outputPath: "string", width: "number (1920)", height: "number (1080)" },
        local: wrap(async (a) => {
          if (!a.outputPath) throw new Error("outputPath requerido.");
          const state = { screen: a.preset || "antigravity_new_chat", ...(a.state || {}) };
          return execPy({ mode: "frame", state, outputPath: path.resolve(a.outputPath), width: Number(a.width || 1920), height: Number(a.height || 1080) });
        }),
      },
      render_timeline: {
        description: "Renderiza un timeline declarativo {fps, duration, width, height, initial, events:[{t,type,...}]} a MP4.",
        params: { timeline: "object (o timelinePath .json)", outputPath: "string", framesDir: "string opcional" },
        timeoutMs: 300_000,
        local: wrap(async (a) => {
          const tl = a.timeline || JSON.parse(fs.readFileSync(path.resolve(a.timelinePath), "utf8"));
          const { ffmpeg } = findFfmpegBinaries();
          return execPy({ mode: "timeline", timeline: tl, outputPath: path.resolve(a.outputPath), framesDir: a.framesDir, ffmpeg: ffmpeg || "ffmpeg" });
        }),
      },
      tts_sync_timeline: {
        description: "Convierte un pilot_*_timeline.json de diálogo en un timeline de ScreenSim sincronizado con los segundos reales de las frases.",
        params: { ttsTimelinePath: "string (.json)", outputPath: "string (timeline .json opcional)" },
        local: wrap(async (a) => {
          const raw = JSON.parse(fs.readFileSync(path.resolve(a.ttsTimelinePath), "utf8"));
          const beats = Array.isArray(raw) ? raw : (raw.beats || raw.timeline || raw.segments || []);
          if (!Array.isArray(beats) || !beats.length) throw new Error("No se encontraron beats/timeline en el JSON.");
          const lastEnd = Math.max(5, ...beats.map((b) => Number(b.end || b.endSec || 0)));
          const events = [{ t: 0, type: "switch_screen", screen: "antigravity_new_chat" }];
          for (const b of beats) {
            const t = Number(b.start || b.startSec || 0), txt = String(b.text || "");
            if (/cuota|opus|sonnet|0%/i.test(txt)) {
              events.push({ t, type: "move_cursor", to: [650, 955], duration: 0.35 }, { t: t + 0.35, type: "click" }, { t: t + 0.4, type: "open_popover" });
            } else if (/anot|bloc|recordar/i.test(txt)) {
              events.push({ t, type: "close_popover" }, { t: t + 0.1, type: "open_window", window: "notepad" }, { t: t + 0.25, type: "type_text", field: "note_text", text: "recordar:\n- Usar Gemini 4 Neon\n- No gastar Opus en loops", duration: Math.max(1.2, (b.end || t + 2) - t - 0.3) });
            } else if (/neon|verde|listo/i.test(txt)) {
              events.push({ t, type: "switch_screen", screen: "antigravity_chat_working" }, { t: t + 0.2, type: "agent_message_stream", text: txt.slice(0, 68), duration: 1.2 });
            }
          }
          const tl = { fps: 30, duration: Number((lastEnd + 0.8).toFixed(2)), width: 1920, height: 1080, initial: { screen: "antigravity_new_chat", cursor: [960, 540] }, events };
          if (a.outputPath) { fs.mkdirSync(path.dirname(path.resolve(a.outputPath)), { recursive: true }); fs.writeFileSync(path.resolve(a.outputPath), JSON.stringify(tl, null, 2)); }
          return { ok: true, timeline: tl };
        }),
      },
      screen_capture: {
        description: "Captura real del escritorio de Windows (1 PNG) usando FFmpeg gdigrab.",
        params: { outputPath: "string" },
        local: wrap(async (a) => {
          const { ffmpeg } = findFfmpegBinaries();
          const out = path.resolve(a.outputPath); fs.mkdirSync(path.dirname(out), { recursive: true });
          const r = await execBinary(ffmpeg, ["-y", "-f", "gdigrab", "-i", "desktop", "-frames:v", "1", out], 30_000);
          if (r.ok) return { ok: true, outputPath: out };
          const msg = /error 5|Access is denied/i.test(r.stderr)
            ? "Windows bloqueó gdigrab (error 5: sesión sin escritorio interactivo o pantalla bloqueada). Usa render_frame/render_timeline para simulación $0 o ejecuta desde sesión de usuario activa."
            : r.stderr;
          return { ok: false, error: msg };
        }),
      },
      screen_record: {
        description: "Grabación real de pantalla N segundos con FFmpeg gdigrab (sin marca de agua).",
        params: { outputPath: "string", seconds: "number (5)", fps: "number (30)" },
        timeoutMs: 180_000,
        local: wrap(async (a) => {
          const { ffmpeg } = findFfmpegBinaries();
          const out = path.resolve(a.outputPath); fs.mkdirSync(path.dirname(out), { recursive: true });
          const r = await execBinary(ffmpeg, ["-y", "-f", "gdigrab", "-framerate", String(a.fps || 30), "-t", String(a.seconds || 5), "-i", "desktop", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", out], 180_000);
          return r.ok ? { ok: true, outputPath: out } : { ok: false, error: r.stderr };
        }),
      },
    },
  });
}
