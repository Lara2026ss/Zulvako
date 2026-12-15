/**
 * MUSICSTUDIO domain (Headless 48kHz Stereo Synthesis, Beat-Grid & Mastering):
 * Composes customizable BPM/key/mood/instrument music tracks, non-repetitive SFX packs,
 * beat-grids, multi-track mixing with voice auto-ducking, and custom stem imports (e.g. from FL Studio).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execBinary, findFfmpegBinaries } from "../media/ffmpeg-utils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_PATH = path.resolve(__dirname, "../../scripts/musicstudio/engine.py");
const DEFAULT_STEMS_DIR = path.resolve(__dirname, "../../assets/audio/stems");

async function runMusicEngine(op, params = {}, timeoutMs = 180_000) {
  const { ffmpeg } = findFfmpegBinaries();
  const payloadPath = path.join(os.tmpdir(), `zms_${Date.now()}_${Math.random().toString(36).slice(2)}.json`);
  try {
    fs.writeFileSync(payloadPath, JSON.stringify({
      op,
      params: { ...params, ffmpegPath: ffmpeg || "ffmpeg" },
    }), "utf8");
    const res = await execBinary("python", [ENGINE_PATH, payloadPath], timeoutMs);
    if (!res.ok) {
      return { ok: false, error: res.stderr || res.stdout || "MusicStudio engine falló" };
    }
    try {
      return JSON.parse(String(res.stdout).trim().split(/\r?\n/).pop());
    } catch {
      return { ok: false, error: `Respuesta inválida de MusicStudio: ${res.stdout}` };
    }
  } finally {
    fs.rmSync(payloadPath, { force: true });
  }
}

export function registerMusicStudioDomain(kernel) {
  kernel.registerDomain({
    name: "MusicStudio",
    description: "Estudio musical headless 48kHz (sin abrir FL Studio): compone música por BPM/tonalidad/mood/instrumentos, genera packs SFX sin repetición, calcula beat-grids, mezcla con auto-ducking y masteriza a -14 LUFS.",
    operations: {
      list_presets: {
        description: "Lista moods empresariales, tonalidades, escalas, categorías SFX e instrumentos disponibles.",
        params: {},
        timeoutMs: 30_000,
        local: async () => runMusicEngine("list_presets", {}),
      },
      beat_grid: {
        description: "Calcula los timestamps exactos (ms, segundos y frames a 60fps) de beats y compases para sincronizar video y audio.",
        params: { bpm: "number (120)", durationSec: "number (18)", fps: "number (60)" },
        timeoutMs: 30_000,
        local: async ({ args }) => runMusicEngine("beat_grid", args),
      },
      compose_track: {
        description: "Compone una pista musical empresarial en segundo plano (48kHz WAV/MP3/AAC) con BPM, tonalidad, escala, mood, instrumentos, sidechain, reverb y firma sonora.",
        params: {
          outputPath: "string (requerido, .wav/.mp3/.m4a)",
          bpm: "number (120)",
          key: "C|D|E|F|G|A|B|Bb...",
          scale: "major|minor|dorian|lydian|pentatonic",
          mood: "corporate_tech|apple_minimal|cinematic_epic|lofi_editorial|dark_cyber|upbeat_saas",
          durationSec: "number (18)",
          instruments: "string[] (kick, rim, hats, bass, chords, plucks, pad)",
          sidechain: "number (0..0.6)",
          reverbWet: "number (0..0.5)",
          sonicLogo: "boolean (true)",
          targetLufs: "number (-14)",
          seed: "number (42)",
        },
        timeoutMs: 180_000,
        local: async ({ args }) => runMusicEngine("compose_track", args),
      },
      generate_sfx_pack: {
        description: "Genera un pack de 8 efectos Foley/UI profesionales sin repetición (whoosh_light, whoosh_deep, glass_slide, click_soft, ui_pop, sub_impact, riser_tension, chime_resolve).",
        params: { outputDir: "string (requerido)", seed: "number (101)" },
        timeoutMs: 60_000,
        local: async ({ args }) => runMusicEngine("generate_sfx_pack", args),
      },
      mix_and_master: {
        description: "Mezcla pista musical + voz (con auto-ducking) + eventos SFX posicionados en ms y masteriza a LUFS objetivo (-14).",
        params: {
          musicPath: "string (requerido)",
          outputPath: "string (requerido)",
          voicePath: "string (opcional)",
          sfxEvents: "[{ path, timeMs, gainDb, pan }]",
          targetLufs: "number (-14)",
        },
        timeoutMs: 180_000,
        local: async ({ args }) => runMusicEngine("mix_and_master", args),
      },
      import_stem: {
        description: "Importa pistas o stems externos (ej. exportados de FL Studio) a la biblioteca organizada de Zalvryx Studio.",
        params: { sourcePath: "string (requerido)", name: "string", bpm: "number", category: "string (stem|music|sfx)" },
        timeoutMs: 30_000,
        local: async ({ args }) => runMusicEngine("import_stem", { ...args, libraryDir: DEFAULT_STEMS_DIR }),
      },
    },
  });
}
