/**
 * COMMERCIAL3D domain (Blender toolkit v6.2):
 * Studio cycloramas, agency PBR materials, flagship smartphone, laptop pro,
 * frosted-acrylic 3D UI plaques, 3D metric pillars, 3D logo extrusions, and background 60fps CLI renders.
 */
import fs from "node:fs";
import path from "node:path";
import { execBinary, findFfmpegBinaries } from "../media/ffmpeg-utils.mjs";

function makeBlenderOps(specs) {
  const operations = {};
  for (const [name, spec] of Object.entries(specs)) {
    operations[name] = {
      description: spec.d,
      params: spec.p || {},
      timeoutMs: spec.t || 60_000,
      local: async ({ blender, args }) => {
        const clean = { ...(args || {}) };
        delete clean.operation; delete clean.action; delete clean.subtool;
        if (spec.req) {
          const missing = spec.req.filter((k) => clean[k] === undefined || clean[k] === null || clean[k] === "");
          if (missing.length) return { ok: false, error: `Faltan parámetros: ${missing.join(", ")}` };
        }
        return blender.ensureAndSend(name, clean, spec.t || 60_000);
      },
    };
  }
  return operations;
}

export function registerCommercial3dDomain(kernel) {
  const ops = makeBlenderOps({
    setup_commercial_studio: {
      d: "Prepara un estudio comercial 3D en Blender (ciclorama pearl/obsidian/brand_vermilion, piso satinado reflectante, 3 luces softbox+rim, cámara 58mm y EEVEE rápido).",
      p: { preset: "pearl|obsidian|brand_vermilion", width: "number (1920)", height: "number (1080)", fps: "number (30)", samples: "number (16)", transparent: "boolean (false)", addFloor: "boolean (true)", floorZ: "number (-0.85)", lensMm: "number (58)", clearScene: "boolean (true)" },
    },
    apply_commercial_material: {
      d: "Aplica material PBR de estudio a un objeto (brushed_titanium, frosted_acrylic, anodized_aluminum, matte_ceramic, glossy_brand, oled_screen_noglare).",
      p: { object: "string", preset: "string", color: "hex", screenImagePath: "string" },
      req: ["object"],
    },
    build_flagship_phone: {
      d: "Crea un smartphone 3D detallado en titanio cepillado con bisel fino, Dynamic Island, botones físicos y pantalla OLED UV sin reflejo quemado.",
      p: { name: "string", frameColor: "hex", screenImagePath: "string", yawDeg: "number (-16)", location: "[x,y,z]" },
    },
    build_laptop_pro: {
      d: "Crea una laptop pro 3D en aluminio anodizado con bisagra articulada, teclado y pantalla UV nítida.",
      p: { name: "string", bodyColor: "hex", lidAngleDeg: "number (108)", screenImagePath: "string", yawDeg: "number (-20)", location: "[x,y,z]" },
    },
    build_frosted_glass_plaque: {
      d: "Crea una placa 3D de acrílico esmerilado extruido con UI UV sin marcos negros pesados (estilo @tomjullienvfx).",
      p: { name: "string", width: "number (1.92)", height: "number (1.14)", depth: "number (0.056)", screenImagePath: "string", yawDeg: "number (-12)", location: "[x,y,z]" },
    },
    build_3d_metric_pillars: {
      d: "Crea pilares de métricas 3D biselados animados por keyframes Z (estilo @anvisha Voyager).",
      p: { values: "number[]", colors: "hex[]", spacing: "number (1.05)", startFrame: "number (1)", endFrame: "number (64)", floorZ: "number (-0.85)" },
    },
    build_3d_logo_extrude: {
      d: "Extruye texto o marca en 3D con bisel y material PBR metálico/marca.",
      p: { name: "string", text: "string", color: "hex (#FF4D1C)", extrude: "number (0.08)", bevel: "number (0.015)", metallic: "number (0.25)", roughness: "number (0.18)", location: "[x,y,z]" },
    },
  });

  // render_commercial_job: saves .blend via daemon, optionally renders in CLI background + interpolates to 60fps MP4
  ops.render_commercial_job = {
    description: "Guarda el .blend comercial y renderiza preview PNG o secuencia completa sin timeout, con conversión opcional a MP4 60fps por optical flow.",
    params: {
      outputDir: "string (requerido)",
      blendPath: "string",
      width: "number (1920)",
      height: "number (1080)",
      fps: "number (30)",
      samples: "number (12)",
      startFrame: "number (1)",
      endFrame: "number (90)",
      fastEevee: "boolean (true)",
      renderPreviewOnly: "boolean (false)",
      previewFrame: "number (1)",
      renderCliMp4: "boolean (false)",
      interpolate60fps: "boolean (true)",
      outputMp4Path: "string",
    },
    timeoutMs: 600_000,
    local: async ({ blender, args }) => {
      const clean = { ...(args || {}) };
      if (!clean.outputDir) return { ok: false, error: "Falta parámetro: outputDir" };
      const renderCliMp4 = Boolean(clean.renderCliMp4);
      const interpolate60 = clean.interpolate60fps !== false;
      const outMp4 = clean.outputMp4Path ? path.resolve(clean.outputMp4Path) : path.join(path.resolve(clean.outputDir), "commercial_render.mp4");
      const fps = Number(clean.fps || 30);

      // Prepare .blend (or preview) inside daemon
      const prep = await blender.ensureAndSend("render_commercial_job", {
        ...clean,
        renderNow: false,
      }, 120_000);
      if (!prep?.ok || clean.renderPreviewOnly || !renderCliMp4) return prep;

      const status = await blender.getStatus();
      if (!status?.executable) return { ok: false, error: "Ejecutable de Blender no encontrado." };

      const cli = await execBinary(status.executable, ["-b", prep.blendPath, "-a"], 600_000);
      if (!cli.ok) return { ok: false, error: `Blender CLI falló: ${cli.stderr}` };

      const { ffmpeg } = findFfmpegBinaries();
      if (!ffmpeg) return { ok: true, blendPath: prep.blendPath, outputDir: prep.outputDir, warning: "ffmpeg no encontrado; secuencia PNG lista." };

      fs.mkdirSync(path.dirname(outMp4), { recursive: true });
      const pattern = path.join(path.resolve(clean.outputDir), "f_%04d.png");
      const vf = interpolate60
        ? "minterpolate=fps=60:mi_mode=mci:mc_mode=aobmc:me_mode=bidir"
        : "fps=60";
      const enc = await execBinary(ffmpeg, [
        "-y", "-hide_banner", "-framerate", String(fps), "-i", pattern,
        "-vf", vf, "-c:v", "libx264", "-crf", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outMp4,
      ], 300_000);
      if (!enc.ok) return { ok: false, error: `FFmpeg falló: ${enc.stderr}` };
      return { ok: true, blendPath: prep.blendPath, outputDir: prep.outputDir, outputMp4Path: outMp4, fps: 60 };
    },
  };

  kernel.registerDomain({
    name: "Commercial3D",
    description: "Estudio 3D comercial en Blender: cicloramas, materiales PBR, smartphone titanio, laptop pro, placas de vidrio esmerilado, pilares 3D, logos 3D y render 60fps sin cortes.",
    operations: ops,
  });
}
