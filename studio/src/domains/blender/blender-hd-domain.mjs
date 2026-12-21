/**
 * BLENDER HD 5-STAGE DOMAIN (6 ops): plan, blockout, refine, lookdev, audit_quality, hd_build.
 * Powered by studio/scripts/blender_pro/ (Blender 5.x safe) and src/plus/blender-hd.mjs.
 */
import {
  blenderPlan,
  blenderBlockout,
  blenderRefine,
  blenderLookdev,
  blenderAuditQuality,
  blenderMeasureAssembly,
  blenderHdBuild,
} from "../../../../src/plus/blender-hd.mjs";

export function registerBlenderHdDomain(kernel) {
  kernel.registerDomain({
    name: "BlenderHD",
    description:
      "Pipeline profesional de modelado 3D HD en 5 etapas (Blueprint -> Blockout -> Refinamiento bmesh -> Lookdev PBR -> Auditoría Anti-Slop).",
    operations: {
      plan: {
        description: "Genera el blueprint estructurado (proporciones, jerarquía primaria/secundaria/terciaria, topología, paleta PBR y checklist de calidad).",
        params: { brief: "string", preset: "desk_lamp | trophy", name: "string", lighting: "studio | dramatic" },
        local: async ({ args }) => blenderPlan(args.brief || args.preset || "desk_lamp", args),
      },
      blockout: {
        description: "Construye el volumen base limpio con perfiles lathe, curvas y cajas biseladas (grounded Z=0) + preview Workbench opcional.",
        params: { spec: "object", output_path: "string", render_preview: "boolean" },
        local: async ({ args }) => blenderBlockout(args.spec || args, args),
      },
      refine: {
        description: "Aplica refinamiento topológico bmesh (normales, smooth, bevel multi-segmento, subsurf opcional, Smart UV y grounding Z=0).",
        params: { model_path: "string", output_path: "string", bevel_width: "number", bevel_segments: "number", subsurf_levels: "number" },
        local: async ({ args }) => blenderRefine(args.model_path || args.path, args),
      },
      lookdev: {
        description: "Aplica materiales PBR procedurales (nodos Noise/AO/Bump, nunca planos), iluminación de 3 puntos, ciclorama y cámara auto-encuadrada.",
        params: { model_path: "string", materials: "object", lighting: "studio | dramatic", output_path: "string" },
        local: async ({ args }) => blenderLookdev(args.model_path || args.path, args.materials, args.lighting, args),
      },
      audit_quality: {
        description: "Ejecuta el Quality Gate anti-slop sobre un .blend/.glb/.fbx/.obj devolviendo score 0..100, passed, issues y métricas.",
        params: { model_path: "string" },
        local: async ({ args }) => blenderAuditQuality(args.model_path || args.path, args),
      },
      measure_assembly: {
        description: "Medición cuantitativa de ensamblaje (Reglas 09-11): compara dimensiones en cm contra parts.json, mide brechas padre-hijo en mm (target 0 mm), valida presupuesto de triángulos y devuelve hasta 5 correcciones numeradas.",
        params: { model_path: "string", parts: "array (opcional)", parts_json_path: "string (opcional)", max_gap_mm: "number (default 2.0)", triangle_budget: "number (opcional)", target_dimensions_cm: "array (opcional [w,d,h])" },
        local: async ({ args }) => blenderMeasureAssembly(args.model_path || args.path, args),
      },
      hd_build: {
        description: "Orquesta las 5 etapas completas con 1 auto-reparación si score < 80, export opcional (.glb/.fbx/.obj) y contact sheet 2x2.",
        params: { spec: "object | string", export_format: "glb | fbx | obj", preview: "boolean", output_path: "string" },
        local: async ({ args }) => blenderHdBuild(args.spec || args, args),
      },
    },
  });
}
