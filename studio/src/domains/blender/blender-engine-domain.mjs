/**
 * ZULVAKO BLENDER ENGINE v2 — Composable Non-Preset MCP Domain
 * 26 progressive authoring operations backed by studio/scripts/blender_engine/.
 */
import {
  engineSessionInit,
  engineSetBlueprint,
  engineLoadReference,
  engineCheckpoint,
  engineRollback,
  engineMeshCreate,
  engineMeshEdit,
  engineModifierStack,
  engineAssemblyAlign,
  engineMeasureAssembly,
  engineAddLayerDetail,
  engineMaterialBuild,
  engineToonOutline,
  engineLightingSetup,
  engineRigSetup,
  engineAnimateObject,
  engineAnimateCamera,
  engineRenderInspection,
  engineAuditQuality,
  engineRenderFinal,
  engineExportAsset,
  engineSceneDiff,
  engineInspectNodeGraph,
  engineWorldHdriTune,
  engineDiagnosticOrbitCapture,
  engineExportRoundtripCheck,
} from "../../../../src/plus/blender-engine.mjs";

export function registerBlenderEngineDomain(kernel) {
  kernel.registerDomain({
    name: "BlenderEngine",
    description:
      "Motor Blender 5.x componible sin presets: sesiones con checkpoints, planos de referencia, modelado bmesh paso a paso, modificadores, multi-estilo (photoreal/stylized/cute_clay/npr_2d/game_ready), rigging, inspección clay/shaded y auditoría de calidad.",
    operations: {
      session_init: { description: "Inicializa un workspace con etapas versionadas y colecciones estándar.", params: { workspace_dir: "string", name: "string", style: "string", target_dims_m: "number[3]" }, local: ({ args }) => engineSessionInit(args) },
      set_blueprint: { description: "Guarda blueprint métrico (dimensiones WxDxH, estilo, partes).", params: { workspace_dir: "string", blueprint: "object" }, local: ({ args }) => engineSetBlueprint(args) },
      load_reference: { description: "Importa imagen de referencia calibrada en plano ortográfico.", params: { workspace_dir: "string", image_path: "string", view: "front|side|back|top", target_dims_m: "number[3]" }, local: ({ args }) => engineLoadReference(args) },
      checkpoint: { description: "Guarda checkpoint atómico de la etapa actual.", params: { workspace_dir: "string", stage: "string" }, local: ({ args }) => engineCheckpoint(args) },
      rollback: { description: "Restaura un checkpoint previo.", params: { workspace_dir: "string", stage: "string" }, local: ({ args }) => engineRollback(args) },
      mesh_create: { description: "Crea mallas base componibles (box/cylinder/sphere/cone/lathe/loft).", params: { workspace_dir: "string", name: "string", kind: "string", params: "object", objects: "array" }, local: ({ args }) => engineMeshCreate(args) },
      mesh_edit: { description: "Edita topología bmesh (subdivide/inset/bevel_edges/extrude_region/fill_holes/merge_by_distance/taper).", params: { workspace_dir: "string", name: "string", op: "string", params: "object" }, local: ({ args }) => engineMeshEdit(args) },
      modifier_stack: { description: "Aplica/configura modificadores no destructivos (BEVEL/SUBSURF/SOLIDIFY/MIRROR/SHRINKWRAP/ARRAY/REMESH/WEIGHTED_NORMAL/DECIMATE).", params: { workspace_dir: "string", name: "string", objects: "array", type: "string", config: "object", apply: "boolean" }, local: ({ args }) => engineModifierStack(args) },
      assembly_align: { description: "Alinea objetos (ground_z/stack_top/center_xy).", params: { workspace_dir: "string", name: "string", target: "string", mode: "string", target_z: "number" }, local: ({ args }) => engineAssemblyAlign(args) },
      measure_assembly: { description: "Mide caja envolvente en metros y brechas padre-hijo en mm.", params: { workspace_dir: "string", pairs: "array" }, local: ({ args }) => engineMeasureAssembly(args) },
      add_layer_detail: { description: "Añade detalles secundarios/terciarios en colección Tertiary.", params: { workspace_dir: "string", items: "array" }, local: ({ args }) => engineAddLayerDetail(args) },
      material_build: { description: "Construye material multi-estilo (photoreal/stylized/cute_clay/npr_2d/game_ready) y asigna con Smart UV o proyección box.", params: { workspace_dir: "string", name: "string", style: "string", recipe: "string", base_color: "number[]", objects: "array", projection: "string" }, local: ({ args }) => engineMaterialBuild(args) },
      toon_outline: { description: "Añade contorno ink NPR 2D mediante Solidify inverted-hull.", params: { workspace_dir: "string", objects: "array", thickness: "number" }, local: ({ args }) => engineToonOutline(args) },
      lighting_setup: { description: "Configura iluminación (studio/dramatic/cute_pastel).", params: { workspace_dir: "string", preset: "string" }, local: ({ args }) => engineLightingSetup(args) },
      rig_setup: { description: "Crea armadura jerárquica y opcionalmente vincula pesos automáticos.", params: { workspace_dir: "string", name: "string", height: "number", bones: "array", bind: "boolean" }, local: ({ args }) => engineRigSetup(args) },
      animate_object: { description: "Añade keyframes de ubicación, rotación o escala.", params: { workspace_dir: "string", name: "string", keyframes: "array" }, local: ({ args }) => engineAnimateObject(args) },
      animate_camera: { description: "Configura cámara animada suave (orbit/push_in/walkthrough).", params: { workspace_dir: "string", mode: "string", duration_sec: "number", fps: "number", lens_mm: "number" }, local: ({ args }) => engineAnimateCamera(args) },
      render_inspection: { description: "Genera contact sheet 2x2 (shaded_2x2 o clay_2x2) para crítica visual.", params: { workspace_dir: "string", mode: "string", tile: "number" }, local: ({ args }) => engineRenderInspection(args) },
      audit_quality: { description: "Auditoría de calidad consciente del estilo, UV, face_budget y dimensiones del blueprint.", params: { workspace_dir: "string", style: "string", target_dims_m: "number[3]", min_parts: "number", target_score: "number", max_tris: "number" }, local: ({ args }) => engineAuditQuality(args) },
      render_final: { description: "Render final con gestión de color AgX (CYCLES+OIDN o BLENDER_EEVEE).", params: { workspace_dir: "string", engine: "string", samples: "number", width: "number", height: "number" }, local: ({ args }) => engineRenderFinal(args) },
      export_asset: { description: "Exporta el modelo final a GLB/FBX/OBJ.", params: { workspace_dir: "string", model_path: "string", format: "string", roblox_scale: "boolean" }, local: ({ args }) => engineExportAsset(args) },
      scene_diff: { description: "Compara el snapshot actual de la escena (objetos, vértices, ubicación, materiales) contra el anterior o un baseline.", params: { workspace_dir: "string", baseline: "object", save_snapshot: "boolean" }, local: ({ args }) => engineSceneDiff(args) },
      inspect_node_graph: { description: "Resumen JSON de solo lectura de Shader Nodes o Geometry Nodes.", params: { workspace_dir: "string", target: "string", kind: "material|geometry|node_group", max_nodes: "number" }, local: ({ args }) => engineInspectNodeGraph(args) },
      world_hdri_tune: { description: "Ajusta rotación, fuerza y tinte de temperatura del nodo Background/World HDRI.", params: { workspace_dir: "string", rotation_deg: "number", strength: "number", temperature_tint: "number|number[]" }, local: ({ args }) => engineWorldHdriTune(args) },
      diagnostic_orbit_capture: { description: "Captura un cuadro diagnóstico desde (azimuth_deg, elevation_deg, distance) usando cámara temporal.", params: { workspace_dir: "string", azimuth_deg: "number", elevation_deg: "number", distance: "number", width: "number", height: "number", engine: "string", samples: "number" }, local: ({ args }) => engineDiagnosticOrbitCapture(args) },
      export_roundtrip_check: { description: "Valida un GLB exportado re-importándolo en colección temporal aislada (tris, UVs, bbox).", params: { workspace_dir: "string", glb_path: "string", expected_dims_m: "number[3]", max_tris: "number" }, local: ({ args }) => engineExportRoundtripCheck(args) },
    },
  });
}
