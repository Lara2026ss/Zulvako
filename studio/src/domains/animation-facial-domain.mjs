/**
 * ANIMATION + FACIAL domains (Blender toolkit v6). Thin validated wrappers over blender/toolkit/*.py handlers
 * (same action name). Rig convention: <character>_Head_Pivot, _Torso_Pivot, _Arm_L/R_Pivot, _Forearm_L/R_Pivot,
 * _Eye_L/R, _EyeSpec_*, _Mouth ("Human" default, "Gem" for the Gemini star).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const RUN_HEADLESS_PY = path.join(ROOT, "blender", "toolkit", "run_headless.py");

function makeOps(specs) {
  const operations = {};
  for (const [name, spec] of Object.entries(specs)) {
    operations[name] = {
      description: spec.d,
      params: spec.p || {},
      timeoutMs: spec.t || 60_000,
      local: async ({ blender, args }) => {
        const clean = { ...args };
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

const CH = "string (default Human; Gem para la estrella)";

const ANIMATION = {
  body_pose: {
    d: "Aplica una pose corporal de la biblioteca con transición suave desde la pose actual: idle, thinking, scared, shout, relieved, shrug, point_at_screen, lean_to_screen, facepalm, celebrate, typing. Respeta el rest pose.",
    p: { character: CH, pose: "string", frame: "number", blendFrames: "number (default 8)", holdFrames: "number (default 0)", interpolation: "BEZIER|BACK|SINE|... (default BEZIER)", intensity: "number (default 1)", resetOthers: "boolean (default true)" },
  },
  gesture_sequence: {
    d: "Lista de gestos con tiempos: nod, shake_head, type_hands (manos alternando), raise_arm, point, wave, shrug, float_bob (estrella).",
    p: { character: CH, gestures: "[{gesture, frame, durationFrames (24), amplitude (1)}]" }, req: ["gestures"],
  },
  ease_preset: {
    d: "Cambia interpolación/easing de keyframes por rango: disney, snap, overshoot, bounce, elastic, linear-robot, smooth.",
    p: { preset: "string (default disney)", objects: "string[] (default todos los animados)", frameStart: "number", frameEnd: "number", dataPaths: "string[] ej. ['rotation_euler']" },
  },
  apply_disney_principles: {
    d: "Principios Disney: squashStretch {object, frames[], amount} y/o overlap {root, delayPerLevel} (follow-through: retrasa keys por nivel de jerarquía).",
    p: { squashStretch: "{object, frames:number[], amount:0.25}", overlap: "{root, delayPerLevel:2}" },
  },
  procedural_idle: {
    d: "Movimiento idle determinista (respiración, balanceo de cabeza/brazos, levitación de la estrella) para que nada quede estático.",
    p: { character: CH, frameStart: "number", frameEnd: "number", stepFrames: "number (12)", seed: "number", amount: "number (1)", includeStar: "boolean (true)" },
  },
  camera_move: {
    d: "Movimiento de cámara con easing: push_in, pull_out, dolly, orbit (target), whip_pan, handheld, dutch, rack_focus (DOF).",
    p: { camera: "string (Cam_Human)", move: "string", frameStart: "number", frameEnd: "number", amount: "number (0.5)", degrees: "number", target: "string (objeto)", seed: "number", fstop: "number" },
  },
  camera_cut_sequence: {
    d: "Crea marcadores de cámara para cortes plano/contraplano.", p: { cuts: "[{camera, frame}]" }, req: ["cuts"],
  },
  timeline_from_json: {
    d: "Construye poses+gestos del humano desde un timeline de beats {start,end,emotion,gesture,speaker} (como pilot_*_timeline.json). Combínalo con Facial.viseme_lipsync para la cara.",
    p: { timelinePath: "string (.json)", timeline: "objeto/array alternativo", character_map: "{human:'Human'}" }, t: 90_000,
  },
  animation_report: {
    d: "QA: lista objetos animados, rango de keys, marcadores de cámara y fps.", p: { limit: "number (60)" },
  },
};

const FACIAL = {
  build_face_shapes: {
    d: "Crea/normaliza shape keys faciales sin duplicar: ojos Angry/Sad/Suspicious/Sleepy/Surprised/WinkL/WinkR (los brillos EyeSpec reciben el mismo key anclado al ojo para no flotar) y boca V_A/V_E/V_I/V_O/V_U/V_MBP/V_FV/Frown. Conserva Blink/Squint/Wide/Happy/Talk.",
    p: { character: CH },
  },
  set_eye_shape: {
    d: "Forma de ojos con brillos sincronizados. Presets: neutral, serious, squint, wide, suspicious, sleepy, angry, sad, happy, surprised, wink_l, wink_r, blink, deadpan (o weights {Key:valor}).",
    p: { character: CH, preset: "string", frame: "number", blendFrames: "number (4)", intensity: "number (1)", weights: "{Squint:0.4,...} opcional" },
  },
  blink_cycle: {
    d: "Parpadeo natural determinista por seed (ojos+brillos juntos).",
    p: { character: CH, frameStart: "number", frameEnd: "number", minGapSec: "number (2)", maxGapSec: "number (5)", seed: "number" },
  },
  eye_look: {
    d: "Mirada: desplaza ojos+brillos en el espacio de la cabeza (direction [x,z] en -1..1).",
    p: { character: CH, frame: "number", direction: "[x,z]", amount: "number (0.012 m)", blendFrames: "number (4)" }, req: ["direction"],
  },
  mouth_shape: {
    d: "Visema/expresión puntual de boca (V_A,V_E,V_I,V_O,V_U,V_MBP,V_FV,Smile,Shock,Frown) con transición.",
    p: { character: CH, mouth: "string (opcional)", frame: "number", shape: "string", value: "number", weights: "{key:valor}", blendFrames: "number (3)" },
  },
  viseme_lipsync: {
    d: "Lip-sync por visemas: RMS por fotograma del WAV + palabras opcionales {words:[{text,start,end}]} (P/B/M cierran, F/V dientes, vocales A/E/I/O/U). Boca más abierta (openness) y 0.0 exacto en silencios; suavizado. Crea las shape keys si faltan.",
    p: { wavPath: "string .wav PCM16", mouthObject: "string (Human_Mouth|Gem_Mouth)", frameStart: "number (1)", gain: "number (6)", openness: "number (1; sube a 1.3 para boca más abierta)", silenceThreshold: "number (0.02)", smoothing: "0..1 (0.55)", words: "[{text,start,end}]", wordsPath: "string .json con {words}", zeroTalk: "boolean (true)" },
    req: ["wavPath"], t: 120_000,
  },
  emotion_blend: {
    d: "Mezcla de preset de ojos A→B en un rango de frames.", p: { character: CH, from: "string", to: "string", frameStart: "number", frameEnd: "number" },
  },
  brow_pose: {
    d: "Cejas/párpados ({char}_Brow*, {char}_Lid*): lift y tiltDeg con simetría.", p: { character: CH, frame: "number", lift: "number", tiltDeg: "number" },
  },
  face_report: { d: "QA de shape keys y keyframes faciales por personaje.", p: { character: CH } },
};

export function registerAnimationFacialDomains(kernel) {
  const animOps = makeOps(ANIMATION);
  animOps.run_headless_job = {
    description: "Ejecuta un lote completo de acciones toolkit + guardado + render en Blender --background (vía blender-launcher.exe) sin depender del daemon ni del timeout de 3 min.",
    params: {
      blendFile: "string (.blend base opcional)",
      steps: "[{action, params}]",
      save: "string (.blend salida opcional)",
      render: "{output, frameStart, frameEnd, animation:true|false} opcional",
      timeoutMs: "number (default 300000)",
    },
    timeoutMs: 600_000,
    local: async ({ blender, args }) => {
      if (!Array.isArray(args.steps) || !args.steps.length) {
        return { ok: false, error: "Se requiere 'steps' (array no vacío de {action, params})." };
      }
      const found = blender.findExecutable ? blender.findExecutable() : null;
      const exe = found?.path || (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Microsoft", "WindowsApps", "blender-launcher.exe") : "blender");
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zhl-"));
      const jobPath = path.join(tmpDir, "job.json");
      const resPath = path.join(tmpDir, "job.result.json");
      const payload = { steps: args.steps };
      if (args.save) payload.save = path.resolve(args.save);
      if (args.render) payload.render = args.render;
      fs.writeFileSync(jobPath, JSON.stringify(payload), "utf8");
      const bArgs = ["--background"];
      if (args.blendFile) bArgs.push(path.resolve(args.blendFile));
      bArgs.push("--python", RUN_HEADLESS_PY, "--", jobPath);
      const tmo = Math.min(600_000, Math.max(10_000, Number(args.timeoutMs || 300_000)));
      return await new Promise((resolve) => {
        execFile(exe, bArgs, { windowsHide: true, timeout: tmo, maxBuffer: 16 * 1024 * 1024 }, (err, _stdout, stderr) => {
          try {
            if (fs.existsSync(resPath)) {
              const data = JSON.parse(fs.readFileSync(resPath, "utf8"));
              const allOk = Array.isArray(data.steps) && data.steps.every((s) => s.ok !== false) && !data.renderError;
              return resolve({ ok: allOk, executable: exe, ...data });
            }
            const errPath = path.join(tmpDir, "job.error.txt");
            const pyErr = fs.existsSync(errPath) ? fs.readFileSync(errPath, "utf8") : "";
            return resolve({ ok: false, error: pyErr || stderr || err?.message || "Blender headless no generó job.result.json" });
          } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
          }
        });
      });
    },
  };

  kernel.registerDomain({
    name: "Animation",
    description: "Animación de cuerpo y cámara estilo Disney: poses, gestos, easing, squash&stretch, overlap, idle procedural, movimientos de cámara, cortes, timeline JSON y lotes headless.",
    operations: animOps,
  });
  kernel.registerDomain({
    name: "Facial",
    description: "Cara expresiva: formas de ojos con brillos sincronizados, parpadeo, mirada, visemas y lip-sync por RMS+palabras con boca más abierta.",
    operations: makeOps(FACIAL),
  });
}
