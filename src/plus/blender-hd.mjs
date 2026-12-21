/**
 * ZULVAKO v9.9.0 — 5-STAGE BLENDER HD PIPELINE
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
  return path.join(os.tmpdir(), `zulvako_hd_${prefix}_${crypto.randomBytes(4).toString("hex")}${ext}`);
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
      { id: "power_switch", kind: "beveled_box", size: [0.026, 0.018, 0.008], location: [0.0, -0.072, 0.032], bevel_width: 0.003, segments: 3, material: "brass_gold", role: "tertiary" },
      { id: "base_bolts", kind: "radial_bolts", count: 6, radius: 0.092, z: 0.024, bolt_r: 0.0045, bolt_h: 0.0035, material: "brushed_metal", role: "tertiary" },
    ],
    lighting: "studio",
  },
  trophy: {
    name: "GeometricTrophy",
    dimensions_m: [0.18, 0.18, 0.42],
    parts: [
      { id: "plinth", kind: "panel_box", size: [0.16, 0.16, 0.06], location: [0.0, 0.0, 0.03], bevel_width: 0.010, segments: 4, inset_thickness: 0.012, recess_depth: 0.004, material: "slate_stone", role: "primary" },
      { id: "plaque", kind: "beveled_box", size: [0.096, 0.008, 0.028], location: [0.0, -0.081, 0.03], bevel_width: 0.002, segments: 3, material: "brass_gold", role: "tertiary" },
      { id: "collar", kind: "lathe", profile_rz: [[0.0, 0.06], [0.055, 0.06], [0.055, 0.085], [0.036, 0.10], [0.0, 0.10]], segments: 36, material: "anodized_aluminum", role: "secondary" },
      { id: "cup", kind: "lathe", profile_rz: [[0.0, 0.10], [0.024, 0.10], [0.018, 0.18], [0.038, 0.23], [0.078, 0.30], [0.088, 0.38], [0.082, 0.39], [0.074, 0.38], [0.064, 0.30], [0.028, 0.23], [0.0, 0.21], [0.0, 0.10]], segments: 40, material: "brass_gold", role: "primary" },
      { id: "handle_l", kind: "curve_tube", points: [[-0.07, 0.0, 0.36], [-0.125, 0.0, 0.34], [-0.115, 0.0, 0.26], [-0.045, 0.0, 0.24]], bevel_depth: 0.008, bevel_res: 8, resolution: 16, material: "brass_gold", role: "secondary" },
      { id: "handle_r", kind: "curve_tube", points: [[0.07, 0.0, 0.36], [0.125, 0.0, 0.34], [0.115, 0.0, 0.26], [0.045, 0.0, 0.24]], bevel_depth: 0.008, bevel_res: 8, resolution: 16, material: "brass_gold", role: "secondary" },
      { id: "collar_bolts", kind: "radial_bolts", count: 8, radius: 0.062, z: 0.06, bolt_r: 0.004, bolt_h: 0.003, material: "brass_gold", role: "tertiary" },
    ],
    lighting: "dramatic",
  },
  clay_water_filter: {
    name: "BrazilianClayWaterFilter",
    dimensions_m: [0.28, 0.30, 0.56],
    parts: [
      { id: "base_ring", kind: "lathe", profile_rz: [[0.0, 0.0], [0.122, 0.0], [0.126, 0.024], [0.116, 0.038], [0.0, 0.038]], segments: 44, material: "rubber_grip", role: "secondary" },
      { id: "lower_reservoir", kind: "lathe", profile_rz: [[0.0, 0.035], [0.116, 0.035], [0.128, 0.14], [0.128, 0.25], [0.120, 0.268], [0.0, 0.268]], segments: 48, material: "terracotta_clay", role: "primary" },
      { id: "mid_collar", kind: "lathe", profile_rz: [[0.0, 0.262], [0.133, 0.262], [0.135, 0.282], [0.126, 0.292], [0.0, 0.292]], segments: 48, material: "terracotta_clay", role: "secondary" },
      { id: "upper_chamber", kind: "lathe", profile_rz: [[0.0, 0.288], [0.125, 0.288], [0.128, 0.40], [0.122, 0.485], [0.112, 0.50], [0.0, 0.50]], segments: 48, material: "terracotta_clay", role: "primary" },
      { id: "ceramic_lid", kind: "lathe", profile_rz: [[0.0, 0.496], [0.126, 0.496], [0.128, 0.512], [0.095, 0.530], [0.026, 0.538], [0.0, 0.538]], segments: 44, material: "terracotta_clay", role: "primary" },
      { id: "lid_knob", kind: "lathe", profile_rz: [[0.0, 0.536], [0.018, 0.536], [0.024, 0.554], [0.018, 0.566], [0.0, 0.566]], segments: 32, material: "glossy_ceramic", role: "tertiary" },
      { id: "spigot_body", kind: "curve_tube", points: [[0.0, -0.118, 0.115], [0.0, -0.158, 0.115], [0.0, -0.172, 0.092]], bevel_depth: 0.011, bevel_res: 8, resolution: 14, material: "brushed_metal", role: "secondary" },
      { id: "spigot_lever", kind: "beveled_box", size: [0.014, 0.042, 0.010], location: [0.0, -0.154, 0.134], bevel_width: 0.003, segments: 3, material: "anodized_aluminum", role: "tertiary" },
    ],
    lighting: "studio",
  },
  architectural_lantern: {
    name: "ArchitecturalStudioLantern",
    dimensions_m: [0.30, 0.30, 0.62],
    parts: [
      { id: "plinth_base", kind: "panel_box", size: [0.26, 0.26, 0.055], location: [0.0, 0.0, 0.0275], bevel_width: 0.010, segments: 4, inset_thickness: 0.022, recess_depth: 0.006, material: "slate_stone", role: "primary" },
      { id: "lower_housing", kind: "panel_box", size: [0.19, 0.19, 0.09], location: [0.0, 0.0, 0.098], bevel_width: 0.009, segments: 3, inset_thickness: 0.018, recess_depth: 0.005, material: "anodized_aluminum", role: "secondary" },
      { id: "vent_front", kind: "vent_grille", slot_size: [0.11, 0.012, 0.007], count: 4, spacing: 0.014, location: [0.0, -0.096, 0.098], material: "brushed_metal", role: "tertiary" },
      { id: "glass_core", kind: "lathe", profile_rz: [[0.0, 0.14], [0.076, 0.14], [0.084, 0.28], [0.078, 0.43], [0.0, 0.43]], segments: 40, material: "frosted_glass", role: "primary" },
      { id: "warm_filament", kind: "lathe", profile_rz: [[0.0, 0.19], [0.026, 0.20], [0.032, 0.29], [0.022, 0.37], [0.0, 0.38]], segments: 28, material: "emissive_warm", role: "secondary" },
      { id: "corner_rib_ne", kind: "curve_tube", points: [[0.082, 0.082, 0.135], [0.092, 0.092, 0.285], [0.078, 0.078, 0.44]], bevel_depth: 0.008, bevel_res: 8, resolution: 14, material: "brass_gold", role: "secondary" },
      { id: "corner_rib_nw", kind: "curve_tube", points: [[-0.082, 0.082, 0.135], [-0.092, 0.092, 0.285], [-0.078, 0.078, 0.44]], bevel_depth: 0.008, bevel_res: 8, resolution: 14, material: "brass_gold", role: "secondary" },
      { id: "corner_rib_se", kind: "curve_tube", points: [[0.082, -0.082, 0.135], [0.092, -0.092, 0.285], [0.078, -0.078, 0.44]], bevel_depth: 0.008, bevel_res: 8, resolution: 14, material: "brass_gold", role: "secondary" },
      { id: "corner_rib_sw", kind: "curve_tube", points: [[-0.082, -0.082, 0.135], [-0.092, -0.092, 0.285], [-0.078, -0.078, 0.44]], bevel_depth: 0.008, bevel_res: 8, resolution: 14, material: "brass_gold", role: "secondary" },
      { id: "canopy_cap", kind: "lathe", profile_rz: [[0.0, 0.43], [0.138, 0.43], [0.145, 0.448], [0.088, 0.505], [0.032, 0.545], [0.0, 0.555]], segments: 44, material: "anodized_aluminum", role: "primary" },
      { id: "top_ring", kind: "curve_tube", points: [[0.028, 0.0, 0.58], [0.0, 0.0, 0.608], [-0.028, 0.0, 0.58], [0.0, 0.0, 0.552]], bevel_depth: 0.007, bevel_res: 8, resolution: 16, closed: true, material: "brass_gold", role: "tertiary" },
      { id: "deck_bolts", kind: "radial_bolts", count: 8, radius: 0.084, z: 0.143, bolt_r: 0.0045, bolt_h: 0.0035, material: "brass_gold", role: "tertiary" },
    ],
    lighting: "dramatic",
  },
};

export function blenderPlan(brief = "", opts = {}) {
  const text = String(typeof brief === "string" ? brief : brief?.brief || brief?.name || "modern desk lamp").trim();
  const low = text.toLowerCase();
  const presetKey =
    opts.preset ||
    (PRESET_SPECS[low]
      ? low
      : low.includes("filtro") || low.includes("barro") || low.includes("clay") || low.includes("filter")
      ? "clay_water_filter"
      : low.includes("farol") || low.includes("linterna") || low.includes("lantern") || low.includes("arquitect")
      ? "architectural_lantern"
      : low.includes("trofeo") || low.includes("trophy") || low.includes("copa")
      ? "trophy"
      : "desk_lamp");
  const preset = PRESET_SPECS[presetKey] || PRESET_SPECS.desk_lamp;

  const organicRe = /\b(character|personaje|human|humano|creature|criatura|animal|monster|monstruo|dragon|avatar|face|rostro|sculpt|esculp)/i;
  const recommendedRoute = organicRe.test(text) ? "generator_plus_blender" : "code";

  return {
    ok: true,
    stage: "plan",
    brief: text,
    preset: presetKey,
    recommended_route: recommendedRoute,
    route_rationale:
      recommendedRoute === "generator_plus_blender"
        ? "Organic/character subject detected (Rule 06): generate base mesh with Hunyuan3D/Tripo/Meshy from orthographic A-pose turnaround, then clean, split parts, rig with Mixamo joints.json, and animate in Blender."
        : "Geometric/measurable subject detected (Rule 06): build in pure bmesh Python code with exact real-world dimensions, parts.json before geometry, and headless repeatable scripts.",
    workflow_rules: [
      "Units: metres, origin at base centre (Z=0), forward is -Y.",
      "Numbers before geometry: lock parts.json (cm dimensions, attach_to parent, material, triangle budget) before vertices.",
      "One part per script/step when complex; freeze working steps as standalone .py scripts.",
      "Measure, don't eyeball: run BlenderHD.measure_assembly to verify 0 mm parent-child gaps, bounding box cm, and triangle budget.",
      "Max 3 fix rounds with a critic returning at most 5 numbered fixes; always backup .blend before destructive edits.",
    ],
    blueprint: {
      name: opts.name || preset.name,
      target_dimensions_m: preset.dimensions_m,
      target_dimensions_cm: preset.dimensions_m.map((d) => Math.round(d * 1000) / 10),
      triangle_budget: opts.triangle_budget ? Number(opts.triangle_budget) : null,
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
        "score >= 85",
        "min_parts >= 3 (primary + secondary + tertiary detail)",
        "boxy_objects === 0",
        "non_manifold === 0",
        "pbr_materials > 0 (with pointiness edge wear & micro-roughness)",
        "grounded_z === true",
        "parent_child_gap_mm <= 2.0",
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
        obj = bmt.build_lathe_profile(name, p['profile_rz'], segments=int(p.get('segments', 36)), location=loc)
    elif kind == 'curve_tube':
        obj = bmt.build_curve_tube(name, p['points'], bevel_depth=float(p.get('bevel_depth', 0.015)), bevel_res=int(p.get('bevel_res', 8)), resolution=int(p.get('resolution', 16)), closed=bool(p.get('closed', False)))
        obj.location = loc
    elif kind == 'panel_box':
        sz = tuple(p.get('size') or [0.2, 0.2, 0.1])
        obj = bmt.build_panel_box(name, size=sz, location=loc, bevel_width=float(p.get('bevel_width', 0.012)), segments=int(p.get('segments', 3)), inset_thickness=float(p.get('inset_thickness', 0.02)), recess_depth=float(p.get('recess_depth', 0.006)), panel_axes=tuple(p.get('panel_axes') or ['Y', 'Z']))
    elif kind == 'loft':
        obj = bmt.build_loft_mesh(name, p['profiles_xyz'], closed_loop=bool(p.get('closed_loop', False)), cap_ends=bool(p.get('cap_ends', True)), subsurf_levels=int(p.get('subsurf_levels', 1)), location=loc)
    elif kind == 'vent_grille':
        obj = bmt.build_vent_grille(name, slot_size=tuple(p.get('slot_size') or [0.12, 0.015, 0.008]), count=int(p.get('count', 4)), spacing=float(p.get('spacing', 0.016)), location=loc)
    elif kind == 'radial_bolts':
        obj = bmt.build_radial_bolts(name, count=int(p.get('count', 6)), radius=float(p.get('radius', 0.08)), z=float(p.get('z', 0.02)), bolt_r=float(p.get('bolt_r', 0.005)), bolt_h=float(p.get('bolt_h', 0.004)), location=loc)
    elif kind == 'organic_subsurf':
        sz = tuple(p.get('size') or [0.24, 0.24, 0.32])
        obj = bmt.build_organic_subsurf(name, size=sz, location=loc, subsurf_levels=int(p.get('subsurf_levels', 2)), taper_factor=float(p.get('taper_factor', 0.0)), twist_angle_deg=float(p.get('twist_angle_deg', 0.0)), top_crease=float(p.get('top_crease', 0.0)), bottom_crease=float(p.get('bottom_crease', 0.35)))
    else:
        sz = tuple(p.get('size') or [0.2, 0.2, 0.1])
        obj = bmt.build_beveled_box(name, size=sz, location=loc, bevel_width=float(p.get('bevel_width', 0.015)), segments=int(p.get('segments', 3)))
    obj.rotation_euler = rot
    created.append(obj)
bmt.ground_objects_to_z(created, 0.0)
bmt.organize_into_collection(str(PAYLOAD.get('collection_name') or 'ZulvakoHDAsset'), created)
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

export async function blenderAuditQuality(modelPath, opts = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  const minParts = Math.max(1, Number(opts.min_parts ?? 1));
  const targetScore = Math.max(60, Math.min(100, Number(opts.target_score ?? 85)));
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
report = qgate.audit_scene(min_parts=int(PAYLOAD['min_parts']), target_score=int(PAYLOAD['target_score']))
_write_result({'ok': True, 'model_path': PAYLOAD['model_path'], **report})
`;
  return runBlenderJsonJob(pyBody, { model_path: safeIn, min_parts: minParts, target_score: targetScore }, { timeoutMs: 60_000, signal: ctx?.signal });
}

export async function blenderMeasureAssembly(modelPath, opts = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  let partsSpec = opts.parts || opts.parts_spec || null;
  if (!partsSpec && opts.parts_json_path) {
    const safeParts = validateSafePath(String(opts.parts_json_path));
    if (fs.existsSync(safeParts)) {
      const parsed = JSON.parse(fs.readFileSync(safeParts, "utf8").replace(/^\uFEFF/, ""));
      partsSpec = Array.isArray(parsed) ? parsed : parsed.parts || null;
    }
  }
  const maxGapMm = Number(opts.max_gap_mm ?? 2.0);
  const triangleBudget = opts.triangle_budget != null ? Number(opts.triangle_budget) : null;
  const targetDimensionsCm = Array.isArray(opts.target_dimensions_cm) ? opts.target_dimensions_cm : null;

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
    raise ValueError(f"Formato no soportado para medición: {ext}")
report = qgate.audit_assembly(
    parts_spec=PAYLOAD.get('parts_spec'),
    max_gap_mm=float(PAYLOAD.get('max_gap_mm', 2.0)),
    triangle_budget=PAYLOAD.get('triangle_budget'),
    target_dimensions_cm=PAYLOAD.get('target_dimensions_cm'),
)
_write_result({'model_path': PAYLOAD['model_path'], **report})
`;
  return runBlenderJsonJob(
    pyBody,
    {
      model_path: safeIn,
      parts_spec: partsSpec,
      max_gap_mm: maxGapMm,
      triangle_budget: triangleBudget,
      target_dimensions_cm: targetDimensionsCm,
    },
    { timeoutMs: 60_000, signal: ctx?.signal }
  );
}

export async function blenderHeadlessRun(scriptPath, opts = {}, ctx = {}) {
  const safeScript = validateSafePath(String(scriptPath || ""));
  if (!fs.existsSync(safeScript)) {
    return { ok: false, code: "FILE_NOT_FOUND", error: `Script Python no encontrado: ${safeScript}` };
  }
  let safeBlend = null;
  let backupInfo = null;
  if (opts.blend_path || opts.blendFile) {
    safeBlend = validateSafePath(String(opts.blend_path || opts.blendFile));
    if (opts.backup !== false && fs.existsSync(safeBlend)) {
      const dir = path.dirname(safeBlend);
      const base = path.basename(safeBlend, path.extname(safeBlend));
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const bdir = path.join(dir, ".zulvako_blend_backups");
      fs.mkdirSync(bdir, { recursive: true });
      const bpath = path.join(bdir, `${base}_${stamp}.blend`);
      fs.copyFileSync(safeBlend, bpath);
      backupInfo = { backup_path: bpath };
    }
  }
  const code = fs.readFileSync(safeScript, "utf8").replace(/^\uFEFF/, "");
  const timeoutMs = Math.max(15_000, Math.min(300_000, Number(opts.timeout_ms ?? 150_000)));
  const pyBody = `
import io
from contextlib import redirect_stdout, redirect_stderr
if PAYLOAD.get('blend_path') and os.path.exists(PAYLOAD['blend_path']):
    bpy.ops.wm.open_mainfile(filepath=PAYLOAD['blend_path'])
else:
    _clear_scene()
stdout_buf = io.StringIO()
stderr_buf = io.StringIO()
ns = {'__name__': '__main__', '__file__': PAYLOAD['script_path'], 'bpy': bpy, 'RESULT': None}
with redirect_stdout(stdout_buf), redirect_stderr(stderr_buf):
    exec(compile(PAYLOAD['code'], PAYLOAD['script_path'], 'exec'), ns, ns)
objs = [o.name for o in bpy.data.objects]
_write_result({
    'ok': True,
    'mode': 'headless',
    'script_path': PAYLOAD['script_path'],
    'blend_path': bpy.data.filepath or PAYLOAD.get('blend_path'),
    'object_count': len(objs),
    'objects': objs[:60],
    'stdout': stdout_buf.getvalue()[-4000:],
    'stderr': stderr_buf.getvalue()[-2000:],
    'result': ns.get('RESULT'),
})
`;
  const res = await runBlenderJsonJob(
    pyBody,
    { script_path: safeScript, blend_path: safeBlend, code },
    { timeoutMs, signal: ctx?.signal }
  );
  return backupInfo ? { ...res, backup: backupInfo } : res;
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

  // Stage 5: Quality Gate (min_parts=3, target_score=85) + Iterative Auto-Refinement
  const reqMinParts = Math.max(1, Number(opts.min_parts ?? spec?.min_parts ?? 3));
  const reqTargetScore = Math.max(75, Number(opts.target_score ?? spec?.target_score ?? 85));
  let auditRes = await blenderAuditQuality(blendPath, { min_parts: reqMinParts, target_score: reqTargetScore }, ctx);
  const beforeScore = auditRes.ok ? auditRes.score : 0;
  let afterScore = beforeScore;
  let repaired = false;

  if (auditRes.ok && (!auditRes.passed || auditRes.score < reqTargetScore)) {
    repaired = true;
    await blenderRefine(
      blendPath,
      { output_path: blendPath, bevel_width: 0.011, bevel_segments: 4, subsurf_levels: 1 },
      ctx
    );
    await blenderLookdev(blendPath, matMap, bp.lighting || "studio", { output_path: blendPath }, ctx);
    auditRes = await blenderAuditQuality(blendPath, { min_parts: reqMinParts, target_score: reqTargetScore }, ctx);
    afterScore = auditRes.ok ? auditRes.score : beforeScore;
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
    before_score: beforeScore,
    after_score: afterScore,
    refinement_history: {
      auto_refined: repaired,
      before_score: beforeScore,
      after_score: afterScore,
      target_score: reqTargetScore,
      min_parts: reqMinParts,
    },
    quality: auditRes.ok
      ? { score: auditRes.score, passed: auditRes.passed, issues: auditRes.issues, metrics: auditRes.metrics }
      : auditRes,
    export: exportRes,
    preview: previewRes ? { preview_path: previewRes.preview_path, bytes: previewRes.bytes, width: previewRes.width, height: previewRes.height } : null,
    ...(previewRes?._mcp_images ? { _mcp_images: previewRes._mcp_images } : {}),
  };
}
