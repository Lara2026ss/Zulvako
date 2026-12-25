/**
 * BLENDER HD 5-STAGE DOMAIN (6 ops): plan, blockout, refine, lookdev, audit_quality, hd_build.
 * Powered by studio/scripts/blender_pro/ (Blender 5.x safe) and src/plus/blender-hd.mjs.
 */
import {
  blenderPlan,
  blenderReferencePlan,
  blenderBlockout,
  blenderRefine,
  blenderLookdev,
  blenderAuditQuality,
  blenderMeasureAssembly,
  blenderHdBuild,
  blenderReconstruct,
  blenderPolish,
  blenderAnimateCamera,
  blenderRenderFinal,
} from "../../../../src/plus/blender-hd.mjs";

import { blenderModelOps, blenderModelInfo, blenderModelEdit, blenderReferenceSculpt, blenderReferenceCompare } from "../../../../src/plus/blender-model-workflow.mjs";

export function registerBlenderHdDomain(kernel) {
  kernel.registerDomain({
    name: "BlenderHD",
    description:
      "Pipeline profesional de modelado 3D HD en 5 etapas (Blueprint -> Blockout arcilla gris -> Refinamiento/Polish bmesh -> Lookdev PBR 3-escalas -> Auditoría Anti-Slop Top-5 + Render AgX).",
    operations: {
      model_ops: {
        description: "Lista operaciones editables de modelado, selección de vértices/aristas/caras, materiales y animación con ejemplos.",
        params: {}, local: async () => blenderModelOps(),
      },
      model_info: {
        description: "Inspecciona objetos, topología base, modificadores, materiales, acciones e historial de una versión .blend.",
        params: { model_path: "string", geometry: "object opcional {object,domain,start,limit}" }, local: async ({ args }) => blenderModelInfo(args),
      },
      model_edit: {
        description: "Crea una versión nueva .blend con operaciones ordenadas de geometría, materiales, transformaciones y keyframes. Consulta model_ops antes de editar.",
        params: { model_path: "string opcional", output_path: "string nuevo", operations: "array", preview: "boolean", reference_path: "string opcional" },
        local: async ({ args }) => blenderModelEdit(args),
      },
      reference_sculpt: {
        description: "Construye volumen redondeado desde una imagen o casco visual desde vistas ortográficas alineadas.",
        params: { mode: "rounded_volume | visual_hull", reference_path: "string", views: "object", crop: "array", width_m: "number", depth_m: "number", height_m: "number", output_path: "string" },
        local: async ({ args }) => blenderReferenceSculpt(args),
      },
      reference_compare: {
        description: "Compara siluetas renderizadas y referencia en una vista ortográfica. Devuelve IoU, error de aspecto y panel visual.",
        params: { model_path: "string", reference_path: "string", view: "front | right | back | left", crop: "array", min_iou: "number" },
        local: async ({ args }) => blenderReferenceCompare(args),
      },
      reference_plan: {
        description: "Analiza una imagen local y devuelve silueta, proporciones, paleta y una miniatura para planificar una reconstrucción.",
        params: { reference_path: "string", brief: "string", threshold: "number" },
        local: async ({ args }) => blenderReferencePlan(args.reference_path || args.path, args),
      },
      plan: {
        description: "Genera el blueprint estructurado (proporciones, jerarquía primaria/secundaria/terciaria, topología, paleta PBR y checklist de calidad).",
        params: { brief: "string", preset: "desk_lamp | trophy | city_block | sports_car | modern_building | stylized_character | metro_interior | architectural_lantern", name: "string", lighting: "studio | dramatic" },
        local: async ({ args }) => blenderPlan(args.brief || args.preset || "", args),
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
        description: "Aplica materiales PBR procedurales (3 escalas: macro/AO/micro-bump, nunca planos), iluminación de 3 puntos, ciclorama y cámara auto-encuadrada.",
        params: { model_path: "string", materials: "object", lighting: "studio | dramatic", output_path: "string" },
        local: async ({ args }) => blenderLookdev(args.model_path || args.path, args.materials, args.lighting, args),
      },
      polish: {
        description: "Pulido HD en un paso: biselado limpio, normales, imperfecciones PBR de 3 escalas, UV automático, grounding Z=0 y diagnóstico de los 5 defectos artificiales más notorios.",
        params: { model_path: "string", output_path: "string", bevel_width: "number", bevel_segments: "number", wear_strength: "number", micro_bump: "number" },
        local: async ({ args }) => blenderPolish(args.model_path || args.path, args),
      },
      reconstruct: {
        description: "Reconstrucción guiada por referencia: importa el modelo en colección Reference, crea copia editable en arcilla gris (Reconstruction) y genera comparativa visual lado a lado.",
        params: { reference_path: "string", output_path: "string", comparison_path: "string", clay_first: "boolean" },
        local: async ({ args }) => blenderReconstruct(args.reference_path || args.model_path || args.path, args),
      },
      animate_camera: {
        description: "Configura animación de cámara con curvas continuas (orbit 360°, push_in cinematográfico o walkthrough en primera persona).",
        params: { model_path: "string", mode: "orbit | push_in | walkthrough", duration_sec: "number", fps: "number", lens_mm: "number", output_path: "string" },
        local: async ({ args }) => blenderAnimateCamera(args.model_path || args.path, args),
      },
      render_final: {
        description: "Render final de estudio con gestión de color AgX (Cycles + OpenImageDenoise o EEVEE rápido).",
        params: { model_path: "string", engine: "CYCLES | EEVEE", samples: "number", width: "number", height: "number", output_path: "string" },
        local: async ({ args }) => blenderRenderFinal(args.model_path || args.path, args),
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
        description: "Orquesta las 5 etapas completas con auto-reparación si score < 85, export opcional (.glb/.fbx/.obj) y contact sheet 2x2.",
        params: { spec: "object | string", export_format: "glb | fbx | obj", preview: "boolean", output_path: "string" },
        local: async ({ args }) => blenderHdBuild(args.spec || args, args),
      },
    },
  });
}
