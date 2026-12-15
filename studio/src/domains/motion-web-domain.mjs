/**
 * MOTIONWEB domain (Remotion 60fps Engine Bridge):
 * Renders crisp subpixel kinetic typography, UI animations, and Blender 3D composites
 * natively at 60fps via Remotion CLI.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execBinary } from "../media/ffmpeg-utils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOTIONWEB_DIR = path.resolve(__dirname, "../../scripts/motionweb");

async function runNpx(args, timeoutMs = 300_000) {
  const isWin = process.platform === "win32";
  const cmd = isWin ? "npx.cmd" : "npx";
  return execBinary(cmd, args, timeoutMs, { cwd: MOTIONWEB_DIR });
}

export function registerMotionWebDomain(kernel) {
  kernel.registerDomain({
    name: "MotionWeb",
    description: "Puente Remotion 60fps para tipografía cinética editorial (word-stagger, blur-to-sharp), UI real y composición con renders 3D de Blender.",
    operations: {
      status: {
        description: "Verifica disponibilidad de Remotion CLI y archivos del proyecto MotionWeb.",
        params: {},
        timeoutMs: 30_000,
        local: async () => {
          const pkgExists = fs.existsSync(path.join(MOTIONWEB_DIR, "package.json"));
          const modsExists = fs.existsSync(path.join(MOTIONWEB_DIR, "node_modules", "remotion"));
          let version = null;
          if (modsExists) {
            const v = await runNpx(["remotion", "--version"], 30_000);
            if (v.ok) version = String(v.stdout).trim();
          }
          return { ok: pkgExists && modsExists, projectDir: MOTIONWEB_DIR, installed: modsExists, version };
        },
      },
      render_composition: {
        description: "Renderiza cualquier composición Remotion en scripts/motionweb a MP4 60fps con props JSON opcionales.",
        params: {
          compositionId: "string (default KineticCommercial)",
          outputPath: "string (requerido)",
          props: "object (JSON props para la composición)",
          crf: "number (16)",
        },
        timeoutMs: 600_000,
        local: async ({ args }) => {
          const clean = args || {};
          if (!clean.outputPath) return { ok: false, error: "Se requiere 'outputPath'." };
          const outPath = path.resolve(clean.outputPath);
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          const compId = String(clean.compositionId || "KineticCommercial");
          const crf = String(clean.crf ?? 16);

          let propsFile = null;
          const cliArgs = ["remotion", "render", "src/index.ts", compId, outPath, "--crf", crf, "--codec", "h264", "--pixel-format", "yuv420p"];
          if (clean.props) {
            propsFile = path.join(os.tmpdir(), `zmw_${Date.now()}.json`);
            fs.writeFileSync(propsFile, JSON.stringify(clean.props), "utf8");
            cliArgs.push("--props", propsFile);
          }
          try {
            const res = await runNpx(cliArgs, 600_000);
            if (!res.ok) return { ok: false, error: res.stderr || res.stdout };
            return { ok: true, outputPath: outPath, compositionId: compId };
          } finally {
            if (propsFile) fs.rmSync(propsFile, { force: true });
          }
        },
      },
      render_kinetic_scene: {
        description: "Atajo para renderizar una escena o comercial completo con KineticCommercial (scenes[] + brandName + accentColor) a 1080p60.",
        params: {
          outputPath: "string (requerido)",
          brandName: "string (Kinetic)",
          accentColor: "hex (#FF4D1C)",
          scenes: "SceneSpec[]",
        },
        timeoutMs: 600_000,
        local: async ({ args }) => {
          const clean = args || {};
          if (!clean.outputPath) return { ok: false, error: "Se requiere 'outputPath'." };
          const outPath = path.resolve(clean.outputPath);
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          const propsFile = path.join(os.tmpdir(), `zmw_scene_${Date.now()}.json`);
          fs.writeFileSync(propsFile, JSON.stringify({
            brandName: clean.brandName || "Kinetic",
            accentColor: clean.accentColor || "#FF4D1C",
            scenes: clean.scenes || [],
          }), "utf8");
          try {
            const res = await runNpx([
              "remotion", "render", "src/index.ts", "KineticCommercial", outPath,
              "--props", propsFile, "--crf", "16", "--codec", "h264", "--pixel-format", "yuv420p",
            ], 600_000);
            if (!res.ok) return { ok: false, error: res.stderr || res.stdout };
            return { ok: true, outputPath: outPath };
          } finally {
            fs.rmSync(propsFile, { force: true });
          }
        },
      },
    },
  });
}
