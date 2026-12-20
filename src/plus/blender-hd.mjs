/**
 * ZALVRYX PLUS v9.9.0 — 5-STAGE BLENDER HD PIPELINE
 * Orchestrates: plan -> blockout -> refine -> lookdev -> auditQuality (+ auto-repair + preview/export)
 * backed by studio/scripts/blender_pro/ (Blender 5.x safe).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateSafePath } from "../../host/src/security/guards.mjs";
import { runBlenderJsonJob, blenderExport, blenderPreview } from "./blender-pro.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUS_ROOT = path.resolve(__dirname, "..", "..");
const BLENDER_PRO_PARENT = path.join(PLUS_ROOT, "studio", "scripts");

function makeTmp(prefix, ext) {
  return path.join(os.tmpdir(), `zalvryx_hd_${prefix}_${crypto.randomBytes(4).toString("hex")}${ext}`);
}

const PY_HEADER = `
import sys
_BP_DIR = ${JSON.stringify(BLENDER_PRO_PARENT)}
if _BP_DIR not in sys.path:
    sys.path.insert(0, _BP_DIR)
from blender_pro import bmesh_toolkit as bmt, pbr_shaders as pbr, studio_rig as srig, quality_gate as qgate
`;

const PRESET_SPECS = {
  desk_lamp: {
    name: "ModernDeskLamp",
    dimensions_m: [0.24, 0.24, 0.56],
    parts: [
      { id: "base", kind: "lathe", profile_rz: [[0.0, 0.0], [0.115, 0.0], [0.115, 0.012], [0.105, 0.028], [0.045, 0.036], [0.022, 0.045], [0.0, 0.045]], segments: 40, material: "anodized_aluminum", role: "primary" },
      { id: "base_pad", kind: "lathe", profile_rz: [[0.0, 0.0], [0.108, 0.0], [0.108, 0.004], [0.0, 0.004]], segments: 32, material: "rubber_grip", role: "tertiary" },
      { id: "stem_arm", kind: "curve_tube", points: [[0.0, 0.0, 0.04], [0.0, 0.03, 0.24], [0.0, -0.02, 0.42], [0.0, -0.14, 0.50]], bevel_depth: 0.012, bevel_res: 10, resolution: 20, material: "brass_gold", role: "primary" },
      { id: "joint_collar", kind: "lathe", profile_rz: [[0.0, 0.038], [0.028, 0.038], [0.028, 0.068], [0.022, 0.075], [0.0, 0.075]], segments: 32, material: "brushed_metal", role: "secondary" },
      { id: "shade_outer", kind: "lathe", profile_rz: [[0.028, 0.0], [0.048, 0.018], [0.095, 0.075], [0.112, 0.135], [0.105, 0.145], [0.096, 0.140], [0.082, 0.082], [0.042, 0.028], [0.022, 0.010], [0.028, 0.0]], segments: 40, location: [0.0, -0.15, 0.51], rotation_deg: [18, 0, 0], material: "matte_ceramic", role: "primary" },
      { id: "bulb_diffuser", kind: "lathe", profile_rz: [[0.0, 0.0], [0.032, 0.010], [0.042, 0.036], [0.028, 0.062], [0.0, 0.068]], segments: 24, location: [0.0, -0.145, 0.44], rotation_deg: [18, 0, 0], material: "emissive_warm", role: "secondary" },
    ],
    lighting: "studio",
  },
  trophy: {
    name: "GeometricTrophy",
    dimensions_m: [0.18, 0.18, 0.42],
    parts: [
      { id: "plinth", kind: "beveled_box", size: [0.16, 0.16, 0.06], location: [0.0, 0.0, 0.03], bevel_width: 0.012, segments: 4, material: "slate_stone", role: "primary" },
      { id: "collar", kind: "lathe", profile_rz: [[0.0, 0.06], [0.055, 0.06], [0.055, 0.085], [0.036, 0.10], [0.0, 0.10]], segments: 36, material: "anodized_aluminum", role: "secondary" },
      { id: "cup", kind: "lathe", profile_rz: [[0.0, 0.10], [0.024, 0.10], [0.018, 0.18], [0.038, 0.23], [0.078, 0.30], [0.088, 0.38], [0.082, 0.39], [0.074, 0.38], [0.064, 0.30], [0.028, 0.23], [0.0, 0.21], [0.0, 0.10]], segments: 40, material: "brass_gold", role: "primary" },
      { id: "handle_l", kind: "curve_tube", points: [[-0.07, 0.0, 0.36], [-0.125, 0.0, 0.34], [-0.115, 0.0, 0.26], [-0.045, 0.0, 0.24]], bevel_depth: 0.008, bevel_res: 8, resolution: 16, material: "brass_gold", role: "secondary" },
      { id: "handle_r", kind: "curve_tube", points: [[0.07, 0.0, 0.36], [0.125, 0.0, 0.34], [0.115, 0.0, 0.26], [0.045, 0.0, 0.24]], bevel_depth: 0.008, bevel_res: 8, resolution: 16, material: "brass_gold", role: "secondary" },
    ],
    lighting: "dramatic",
  },
};

export function blenderPlan(brief = "", opts = {}) {
  const text = String(typeof brief === "string" ? brief : brief?.brief || brief?.name || "modern desk lamp").trim();
  const low = text.toLowerCase();
  const presetKey =
    opts.preset ||
    (low.includes("trofeo") || low.includes("trophy") || low.includes("copa")
      ? "trophy"
      : "desk_lamp");
  const preset = PRESET_SPECS[presetKey] || PRESET_SPECS.desk_lamp;

  return {
    ok: true,
    stage: "plan",
    brief: text,
    preset: presetKey,
    blueprint: {
      name: opts.name || preset.name,
      target_dimensions_m: preset.dimensions_m,
      hierarchy: {
        primary: preset.parts.filter((p) => p.role === "primary").map((p) => p.id),
        secondary: preset.parts.filter((p) => p.role === "secondary").map((p) => p.id),
        tertiary: preset.parts.filter((p) => p.role === "tertiary").map((p) => p.id),
      },
      topology_strategy: [
        "Revolved lathe profiles via bmesh.ops.spin + remove_doubles for cylindrical/organic forms",
        "NURBS/Bezier curve tubes converted to clean quads/tris for arms, cables, and handles",
        "Multi-segment beveled boxes (never raw 8-vertex cubes) with clamp_overlap + WeightedNormal",
        "Exact world-space grounding at Z=0.0m and Smart UV Project",
      ],
      pbr_palette: [...new Set(preset.parts.map((p) => p.material))],
      lighting: opts.lighting || preset.lighting,
      quality_checklist: [
        "score >= 80",
        "boxy_objects === 0",
        "non_manifold === 0",
        "pbr_materials > 0",
        "grounded_z === true",
      ],
      parts: preset.parts,
    },
  };
}

export async function blenderBlockout(spec = {}, opts = {}, ctx = {}) {
  const bp = spec.blueprint || spec;
  const parts = Array.isArray(bp.parts) && bp.parts.length > 0 ? bp.parts : PRESET_SPECS.desk_lamp.parts;
  const outPath = opts.output_path || spec.output_path
    ? validateSafePath(String(opts.output_path || spec.output_path))
    : makeTmp("blockout", ".blend");
  const previewPath = opts.render_preview
    ? (opts.preview_path ? validateSafePath(String(opts.preview_path)) : makeTmp("blockout_prev", ".jpg"))
    : null;

  const pyBody = `
import math
${PY_HEADER}
_clear_scene()
parts = PAYLOAD['parts']
out_path = PAYLOAD['out_path']
os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
created = []
for p in parts:
    kind = str(p.get('kind', 'beveled_box')).lower()
    name = str(p.get('id') or p.get('name') or 'Part')
    loc = tuple(p.get('location') or [0.0, 0.0, 0.0])
    rot = tuple(math.radians(float(a)) for a in (p.get('rotation_deg') or [0.0, 0.0, 0.0]))
    if kind == 'lathe':
        obj = bmt.build_lathe_profile(name, p['profile_rz'], segments=int(p.get('segments', 32)), location=loc)
    elif kind == 'curve_tube':
        obj = bmt.build_curve_tube(name, p['points'], bevel_depth=float(p.get('bevel_depth', 0.015)), bevel_res=int(p.get('bevel_res', 8)), resolution=int(p.get('resolution', 16)), closed=bool(p.get('closed', False)))
        obj.location = loc
    else:
        sz = tuple(p.get('size') or [0.2, 0.2, 0.1])
        obj = bmt.build_beveled_box(name, size=sz, location=loc, bevel_width=float(p.get('bevel_width', 0.015)), segments=int(p.get('segments', 3)))
    obj.rotation_euler = rot
    created.append(obj)
bmt.ground_objects_to_z(created, 0.0)
bpy.ops.wm.save_as_mainfile(filepath=out_path)
prev_info = None
if PAYLOAD.get('preview_path'):
    prev_info = srig.render_contact_sheet_2x2(created, PAYLOAD['preview_path'], tile_w=240, tile_h=240, use_workbench=True, samples=2)
_write_result({'ok': True, 'stage': 'blockout', 'output_path': out_path, 'objects': [o.name for o in created], 'preview': prev_info})
`;
  return runBlenderJsonJob(pyBody, { parts, out_path: outPath, preview_path: previewPath }, { timeoutMs: 90_000, signal: ctx?.signal });
}

export async function blenderRefine(modelPath, ops = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  const outPath = ops.output_path ? validateSafePath(String(ops.output_path)) : safeIn;
  const bevelWidth = Number(ops.bevel_width ?? 0.008);
  const bevelSegments = Math.max(2, Number(ops.bevel_segments ?? 3));
  const subsurfLevels = ops.subsurf_levels ? Math.min(2, Math.max(1, Number(ops.subsurf_levels))) : 0;

  const pyBody = `
${PY_HEADER}
_clear_scene()
bpy.ops.wm.open_mainfile(filepath=PAYLOAD['model_path'])
objs = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith('ZStudio_')]
for o in objs:
    bmt.recalc_normals_outward(o)
    bmt.ensure_smooth_shading(o)
    if len(o.data.vertices) <= 12 and not any(m.type in ('BEVEL', 'SUBSURF') for m in o.modifiers):
        bmt.bevel_object(o, width=float(PAYLOAD['bevel_width']), segments=int(PAYLOAD['bevel_segments']))
    if int(PAYLOAD['subsurf_levels']) > 0 and not any(m.type == 'SUBSURF' for m in o.modifiers):
        bmt.add_subsurf(o, levels=int(PAYLOAD['subsurf_levels']), render_levels=int(PAYLOAD['subsurf_levels']))
    bmt.apply_all_modifiers(o)
bmt.ground_objects_to_z(objs, 0.0)
uv_count = bmt.auto_smart_uv(objs)
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['out_path'])
_write_result({'ok': True, 'stage': 'refine', 'output_path': PAYLOAD['out_path'], 'objects_refined': len(objs), 'uv_unwrapped': uv_count})
`;
  return runBlenderJsonJob(
    pyBody,
    { model_path: safeIn, out_path: outPath, bevel_width: bevelWidth, bevel_segments: bevelSegments, subsurf_levels: subsurfLevels },
    { timeoutMs: 90_000, signal: ctx?.signal }
  );
}

export async function blenderLookdev(modelPath, materials = {}, lighting = "studio", opts = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  const outPath = opts.output_path ? validateSafePath(String(opts.output_path)) : safeIn;

  const pyBody = `
${PY_HEADER}
_clear_scene()
bpy.ops.wm.open_mainfile(filepath=PAYLOAD['model_path'])
objs = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith('ZStudio_')]
mat_map = PAYLOAD.get('materials') or {}
applied = []
for o in objs:
    spec = mat_map.get(o.name) or mat_map.get('default') or {'preset': 'anodized_aluminum'}
    if isinstance(spec, str):
        spec = {'preset': spec}
    mat_name = f"Mat_{o.name}_{spec.get('preset', 'pbr')}"
    mat = pbr.create_pbr_material(
        mat_name,
        preset=spec.get('preset', 'anodized_aluminum'),
        base_color=spec.get('base_color'),
        roughness=spec.get('roughness'),
        metallic=spec.get('metallic'),
        emission_strength=spec.get('emission_strength'),
    )
    pbr.assign_material(o, mat)
    applied.append({'object': o.name, 'material': mat_name, 'preset': spec.get('preset', 'anodized_aluminum')})
mins, maxs = bmt.world_bbox(objs)
center = (mins + maxs) * 0.5
radius = max(0.25, (maxs - mins).length * 0.5)
srig.setup_world(bpy.context.scene)
srig.setup_three_point_lighting(target=center, radius=radius, preset=str(PAYLOAD.get('lighting') or 'studio'))
srig.setup_cyclorama(radius=radius, z=0.0)
srig.auto_frame_camera(objs, azimuth_deg=35.0, elevation_deg=22.0)
srig.setup_eevee_lightweight(bpy.context.scene, width=320, height=320, samples=4)
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['out_path'])
_write_result({'ok': True, 'stage': 'lookdev', 'output_path': PAYLOAD['out_path'], 'materials_applied': applied, 'lighting': PAYLOAD.get('lighting')})
`;
  return runBlenderJsonJob(
    pyBody,
    { model_path: safeIn, out_path: outPath, materials: materials || {}, lighting: String(lighting || "studio") },
    { timeoutMs: 90_000, signal: ctx?.signal }
  );
}

export async function blenderAuditQuality(modelPath, _opts = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  const pyBody = `
${PY_HEADER}
_clear_scene()
ext = os.path.splitext(PAYLOAD['model_path'])[1].lower()
if ext == '.blend':
    bpy.ops.wm.open_mainfile(filepath=PAYLOAD['model_path'])
elif ext in ('.glb', '.gltf'):
    bpy.ops.import_scene.gltf(filepath=PAYLOAD['model_path'])
elif ext == '.fbx':
    bpy.ops.import_scene.fbx(filepath=PAYLOAD['model_path'])
elif ext == '.obj':
    bpy.ops.wm.obj_import(filepath=PAYLOAD['model_path'])
else:
    raise ValueError(f"Formato no soportado para auditoría: {ext}")
report = qgate.audit_scene()
_write_result({'ok': True, 'model_path': PAYLOAD['model_path'], **report})
`;
  return runBlenderJsonJob(pyBody, { model_path: safeIn }, { timeoutMs: 60_000, signal: ctx?.signal });
}

export async function blenderHdBuild(spec = {}, opts = {}, ctx = {}) {
  const planRes = blenderPlan(typeof spec === "string" ? spec : (spec.brief || spec.preset || "desk_lamp"), {
    preset: spec?.preset || opts?.preset,
    name: spec?.name || opts?.name,
    lighting: spec?.lighting || opts?.lighting,
  });
  const bp = spec?.parts ? { ...planRes.blueprint, ...spec } : planRes.blueprint;
  const blendPath = opts.output_path || spec.output_path
    ? validateSafePath(String(opts.output_path || spec.output_path))
    : makeTmp("hd_model", ".blend");

  // Stage 2: Blockout
  const blockRes = await blenderBlockout(bp, { output_path: blendPath, render_preview: false }, ctx);
  if (!blockRes.ok) return blockRes;

  // Stage 3: Refine
  const refineRes = await blenderRefine(blendPath, { output_path: blendPath, bevel_width: 0.008, bevel_segments: 3 }, ctx);
  if (!refineRes.ok) return refineRes;

  // Stage 4: Lookdev
  const matMap = {};
  for (const p of bp.parts || []) {
    matMap[p.id || p.name] = p.material || "anodized_aluminum";
  }
  const lookRes = await blenderLookdev(blendPath, matMap, bp.lighting || "studio", { output_path: blendPath }, ctx);
  if (!lookRes.ok) return lookRes;

  // Stage 5: Quality Gate (+ 1 auto-repair pass if score < 80)
  let auditRes = await blenderAuditQuality(blendPath, {}, ctx);
  let repaired = false;
  if (auditRes.ok && !auditRes.passed && auditRes.score < 80) {
    repaired = true;
    await blenderRefine(blendPath, { output_path: blendPath, bevel_width: 0.01, bevel_segments: 3 }, ctx);
    auditRes = await blenderAuditQuality(blendPath, {}, ctx);
  }

  let exportRes = null;
  if (opts.export_format || spec.export_format) {
    const fmt = String(opts.export_format || spec.export_format).toLowerCase();
    const expPath = opts.export_path
      ? validateSafePath(String(opts.export_path))
      : blendPath.replace(/\.blend$/i, `.${fmt}`);
    exportRes = await blenderExport({ model_path: blendPath, format: fmt, output_path: expPath }, ctx);
  }

  let previewRes = null;
  if (opts.preview !== false) {
    const prevPath = opts.preview_path
      ? validateSafePath(String(opts.preview_path))
      : blendPath.replace(/\.blend$/i, "_preview.jpg");
    previewRes = await blenderPreview({ model_path: blendPath, output_path: prevPath, width: 280, height: 280 }, ctx);
  }

  return {
    ok: Boolean(auditRes.ok),
    stage: "hd_build",
    blend_path: blendPath,
    repaired,
    quality: auditRes.ok
      ? { score: auditRes.score, passed: auditRes.passed, issues: auditRes.issues, metrics: auditRes.metrics }
      : auditRes,
    export: exportRes,
    preview: previewRes ? { preview_path: previewRes.preview_path, bytes: previewRes.bytes, width: previewRes.width, height: previewRes.height } : null,
    ...(previewRes?._mcp_images ? { _mcp_images: previewRes._mcp_images } : {}),
  };
}
