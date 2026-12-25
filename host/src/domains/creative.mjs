/** Domain 15: Creative — Audiovisual production pipeline (Reference Analysis, GIMP 3 Studio, Veo 3 Director, FFmpeg Beat Editor). */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { buildSandboxedEnv, redactString, validateOutboundUrl, validateSafePath } from "../security/index.mjs";
import { registerVideoInspector } from "./video-inspector.mjs";

const DEFAULT_CREATIVE_PROJECT_DIR =
  process.env.ZULVAKO_CREATIVE_PROJECT_DIR ||
  path.join(os.homedir(), ".gemini", "antigravity", "scratch", "zulvako-creative-studio");

function resolveProjectDir(rawDir) {
  if (rawDir) {
    return validateSafePath(rawDir);
  }
  return validateSafePath(DEFAULT_CREATIVE_PROJECT_DIR);
}

function resolvePythonExecutable(projectDir) {
  const candidates = [
    path.join(projectDir, ".venv", "Scripts", "python.exe"),
    path.join(DEFAULT_CREATIVE_PROJECT_DIR, ".venv", "Scripts", "python.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Python", "Python312", "python.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Python", "Python311", "python.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Python", "Python313", "python.exe"),
  ];
  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) return cand;
  }
  return "python.exe";
}

function resolveEngineScript(projectDir, scriptName) {
  const candidates = [
    path.join(projectDir, "scripts", "creative_engine", scriptName),
    path.join(DEFAULT_CREATIVE_PROJECT_DIR, "scripts", "creative_engine", scriptName),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  throw new ZulvakoError(
    ErrorCode.NOT_FOUND,
    `No se encontró el motor creativo '${scriptName}' en '${projectDir}\\scripts\\creative_engine'.`
  );
}

async function runCreativePython({ projectDir, scriptName, payload = null, timeoutMs = 180_000 }) {
  const pythonExe = resolvePythonExecutable(projectDir);
  const scriptPath = resolveEngineScript(projectDir, scriptName);
  const args = [scriptPath];
  let tempPayloadFile = null;

  if (payload !== null) {
    tempPayloadFile = path.join(
      os.tmpdir(),
      `zulvako_creative_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.json`
    );
    fs.writeFileSync(tempPayloadFile, JSON.stringify({ ...payload, project_dir: projectDir }, null, 2), "utf8");
    args.push("--payload-json", `@${tempPayloadFile}`);
  } else {
    args.push(projectDir);
  }

  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(pythonExe, args, {
        cwd: projectDir,
        env: buildSandboxedEnv({
          PYTHONIOENCODING: "utf-8",
          PYTHONUTF8: "1",
          TERM: "dumb",
          ZULVAKO_CREATIVE_PROJECT_DIR: projectDir,
        }),
        windowsHide: true,
      });

      let stdout = "";
      let stderr = "";
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            child.kill();
          } catch {}
          reject(new ZulvakoError(ErrorCode.TIMEOUT, `Tiempo límite excedido ejecutando '${scriptName}'.`));
        }
      }, timeoutMs);

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new ZulvakoError(ErrorCode.EXECUTION_ERROR, `No se pudo iniciar Python (${pythonExe}): ${err.message}`));
        }
      });
      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);

        const trimmed = stdout.trim();
        if (code !== 0) {
          const msg = redactString((stderr || trimmed || `Exit code ${code}`).slice(-1400));
          reject(new ZulvakoError(ErrorCode.EXECUTION_ERROR, `Error en motor '${scriptName}' (código ${code}): ${msg}`));
          return;
        }

        try {
          const parsed = JSON.parse(trimmed);
          resolve(parsed);
        } catch {
          // Extract last JSON object if noisy libs wrote prelude lines
          const startIdx = trimmed.indexOf("{");
          const endIdx = trimmed.lastIndexOf("}");
          if (startIdx >= 0 && endIdx > startIdx) {
            try {
              resolve(JSON.parse(trimmed.slice(startIdx, endIdx + 1)));
              return;
            } catch {}
          }
          reject(
            new ZulvakoError(
              ErrorCode.EXECUTION_ERROR,
              `Salida JSON inválida de '${scriptName}': ${redactString(trimmed.slice(-500))}`
            )
          );
        }
      });
    });
  } finally {
    if (tempPayloadFile && fs.existsSync(tempPayloadFile)) {
      try {
        fs.unlinkSync(tempPayloadFile);
      } catch {}
    }
  }
}

export function createCreativeDomain() {
  const dom = new DomainDefinition(
    "Creative",
    "Dominio audiovisual nativo de Zulvako Host: inspección de video fotograma por fotograma (video_inspector), análisis de referencias (yt-dlp/OpenCV/librosa), dibujo por capas en GIMP CLI (.xcf/PNG), dirección de prompts 8s para Google Veo 3 y montaje automático al beat con FFmpeg."
  );

  dom.register({
    name: "status",
    description: "Inspecciona el entorno creativo en Windows (Python .venv, FFmpeg, yt-dlp, GIMP CLI, librerías y estructura del proyecto).",
    risk: RiskLevel.READ,
    timeoutSec: 30,
    inputSchema: z
      .object({
        project_dir: z.string().min(1).optional(),
      })
      .strict(),
    handler: async (args) => {
      const projectDir = resolveProjectDir(args.project_dir);
      return await runCreativePython({ projectDir, scriptName: "common.py", payload: null, timeoutMs: 25_000 });
    },
  });

  dom.register({
    name: "analyze_reference",
    description:
      "Descarga video/audio con yt-dlp (o pytubefix) en 01_referencias/ y analiza cortes de plano, BPM, timestamps de beats/onsets, fotogramas clave y paletas HEX dominantes por escena. Alias plano: creative_analyze_reference.",
    risk: RiskLevel.WRITE,
    timeoutSec: 300,
    rateLimitPerMin: 20,
    inputSchema: z
      .object({
        url: z.string().url().optional(),
        video_path: z.string().min(1).optional(),
        output_dir: z.string().min(1).optional(),
        project_dir: z.string().min(1).optional(),
        scene_threshold: z.number().min(0.1).max(0.95).default(0.36),
        min_shot_sec: z.number().min(0.1).max(5.0).default(0.25),
        max_keyframes: z.number().int().min(1).max(60).default(20),
      })
      .strict(),
    handler: async (args) => {
      if (!args.url && !args.video_path) {
        throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "Proporciona 'url' o 'video_path' para analizar.");
      }
      const projectDir = resolveProjectDir(args.project_dir);
      const safePayload = {
        scene_threshold: args.scene_threshold,
        min_shot_sec: args.min_shot_sec,
        max_keyframes: args.max_keyframes,
      };
      if (args.url) {
        safePayload.url = await validateOutboundUrl(args.url);
      }
      if (args.video_path) {
        safePayload.video_path = validateSafePath(args.video_path, { mustExist: true });
      }
      if (args.output_dir) {
        safePayload.output_dir = validateSafePath(args.output_dir);
      }
      return await runCreativePython({
        projectDir,
        scriptName: "analyze_reference.py",
        payload: safePayload,
        timeoutMs: 290_000,
      });
    },
  });

  dom.register({
    name: "gimp_studio",
    description:
      "Controla GIMP CLI + Python (Pillow/OpenCV/pycairo): crea archivos .xcf con capas (lineart, base_color, cel_shadow, airbrush_dark, highlights, fx_glow), genera arte 2D estilizado en 3 planos y exporta en lote PNGs RGBA para Veo 3. Alias plano: creative_gimp_studio.",
    risk: RiskLevel.WRITE,
    timeoutSec: 180,
    rateLimitPerMin: 30,
    inputSchema: z
      .object({
        action: z
          .enum(["status", "create_xcf", "generate_art", "decompose_to_xcf", "export_variants", "inspect_xcf"])
          .default("status"),
        project_dir: z.string().min(1).optional(),
        name: z.string().min(1).optional(),
        source_image: z.string().min(1).optional(),
        xcf_path: z.string().min(1).optional(),
        export_png_path: z.string().min(1).optional(),
        output_dir: z.string().min(1).optional(),
        width: z.number().int().min(128).max(4096).default(1280),
        height: z.number().int().min(128).max(4096).default(720),
        preset: z.enum(["neon_city_character", "theatrical_stage"]).default("neon_city_character"),
        expression: z.enum(["intense_grin", "shocked", "neutral"]).default("intense_grin"),
        include_background: z.boolean().default(true),
        save_as_keyframe: z.boolean().default(false),
        palette: z.record(z.string()).optional(),
        layers: z.array(z.record(z.any())).optional(),
        variants: z.array(z.record(z.any())).optional(),
      })
      .strict(),
    handler: async (args) => {
      const projectDir = resolveProjectDir(args.project_dir);
      const safePayload = { ...args };
      if (args.source_image) safePayload.source_image = validateSafePath(args.source_image, { mustExist: true });
      if (args.xcf_path) {
        safePayload.xcf_path = validateSafePath(args.xcf_path, {
          mustExist: args.action === "export_variants" || args.action === "inspect_xcf",
        });
      }
      if (args.export_png_path) safePayload.export_png_path = validateSafePath(args.export_png_path);
      if (args.output_dir) safePayload.output_dir = validateSafePath(args.output_dir);
      return await runCreativePython({
        projectDir,
        scriptName: "gimp_studio.py",
        payload: safePayload,
        timeoutMs: 170_000,
      });
    },
  });

  dom.register({
    name: "veo3_director",
    description:
      "Gestiona 01_referencias/style_bible.json, fichas fijas de personajes/escenarios y ensambla prompts técnicos de 8 segundos para Google Veo 3 (3 planos, iluminación, diálogos y control explícito de audio sin música aleatoria). Alias plano: creative_veo3_director.",
    risk: RiskLevel.WRITE,
    timeoutSec: 60,
    rateLimitPerMin: 60,
    inputSchema: z
      .object({
        action: z
          .enum([
            "get_style_bible",
            "update_style_bible",
            "upsert_character",
            "upsert_location",
            "list_assets",
            "generate_prompt",
          ])
          .default("list_assets"),
        project_dir: z.string().min(1).optional(),
        patch: z.record(z.any()).optional(),
        name: z.string().min(1).optional(),
        visual_locks: z.string().min(1).optional(),
        outfit: z.string().optional(),
        palette_hex: z.array(z.string()).optional(),
        expressions: z.array(z.string()).optional(),
        voice_profile: z.string().optional(),
        reference_image: z.string().optional(),
        foreground: z.string().optional(),
        midground: z.string().optional(),
        background: z.string().optional(),
        lighting: z.string().optional(),
        ambient_sfx: z.string().optional(),
        shot_id: z.string().min(1).optional(),
        action_beat: z.string().min(1).optional(),
        camera_movement: z.string().min(1).optional(),
        character_ids: z.array(z.string()).optional(),
        location_id: z.string().optional(),
        dialogue: z.string().optional(),
        dialogue_language: z.string().default("es"),
        start_keyframe: z.string().optional(),
        end_keyframe: z.string().optional(),
        aspect_ratio: z.enum(["16:9", "9:16", "1:1"]).default("16:9"),
        duration_sec: z.number().int().min(4).max(16).default(8),
      })
      .strict(),
    handler: async (args) => {
      const projectDir = resolveProjectDir(args.project_dir);
      const safePayload = { ...args };
      if (args.reference_image) safePayload.reference_image = validateSafePath(args.reference_image);
      if (args.start_keyframe) safePayload.start_keyframe = validateSafePath(args.start_keyframe);
      if (args.end_keyframe) safePayload.end_keyframe = validateSafePath(args.end_keyframe);
      return await runCreativePython({
        projectDir,
        scriptName: "veo3_director.py",
        payload: safePayload,
        timeoutMs: 55_000,
      });
    },
  });

  dom.register({
    name: "beat_editor",
    description:
      "Montaje automático al ritmo de la música (librosa + FFmpeg filter_complex): sincroniza clips de 05_clips_veo3/ con beats fuertes de 06_audio/ e inyecta zoom punches, camera shake, split-screen vertical e impact frames B&W invertidos. Alias plano: creative_beat_editor.",
    risk: RiskLevel.WRITE,
    timeoutSec: 300,
    rateLimitPerMin: 20,
    inputSchema: z
      .object({
        action: z.enum(["analyze_audio", "render_edit"]).default("analyze_audio"),
        project_dir: z.string().min(1).optional(),
        audio_path: z.string().min(1).optional(),
        clips: z.array(z.string().min(1)).optional(),
        output_path: z.string().min(1).optional(),
        output_name: z.string().min(1).optional(),
        width: z.number().int().min(320).max(3840).default(1280),
        height: z.number().int().min(240).max(2160).default(720),
        fps: z.number().int().min(12).max(60).default(30),
        beats_per_cut: z.number().int().min(1).max(16).default(2),
        max_duration: z.number().min(1).max(300).optional(),
        zoom_punch: z.boolean().default(true),
        camera_shake: z.boolean().default(true),
        impact_frames: z.boolean().default(true),
        split_screen_segments: z.array(z.number().int().min(0)).optional(),
      })
      .strict(),
    handler: async (args) => {
      const projectDir = resolveProjectDir(args.project_dir);
      const safePayload = { ...args };
      if (args.audio_path) safePayload.audio_path = validateSafePath(args.audio_path, { mustExist: true });
      if (args.output_path) safePayload.output_path = validateSafePath(args.output_path);
      if (args.output_name && (/[\\/\0]/.test(args.output_name) || args.output_name.includes(".."))) {
        throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "output_name debe ser un nombre de archivo simple sin rutas ni '..'.");
      }
      if (args.clips) {
        safePayload.clips = args.clips.map((c) => validateSafePath(c, { mustExist: true }));
      }
      return await runCreativePython({
        projectDir,
        scriptName: "beat_editor.py",
        payload: safePayload,
        timeoutMs: 290_000,
      });
    },
  });

  registerVideoInspector(dom);

  return dom;
}
