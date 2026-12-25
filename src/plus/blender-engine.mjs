/**
 * ZULVAKO BLENDER ENGINE v2 — Composable Non-Preset Node.js Bridge
 * Delegates every authoring stage to studio/scripts/blender_engine/ inside Blender 5.x headless.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateSafePath } from "../../host/src/security/guards.mjs";
import { runBlenderJsonJob, blenderExport } from "./blender-pro.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const SCRIPTS_DIR = path.join(REPO_ROOT, "studio", "scripts");

const PY_PREAMBLE = `
import os, sys, bpy
_SE_DIR = ${JSON.stringify(SCRIPTS_DIR)}
if _SE_DIR not in sys.path:
    sys.path.insert(0, _SE_DIR)
from blender_engine import (
    session_manager as sm,
    geometry_ops as go,
    style_pipelines as sp,
    rig_anim_camera as rac,
    lighting_render as lr,
    quality_auditor as qa,
)
`;

function safeDir(workspaceDir) {
  return validateSafePath(String(workspaceDir || ""));
}

function safeFile(filePath) {
  return validateSafePath(String(filePath || ""));
}

async function runOp(body, payload, ctx = {}, timeoutMs = 120_000) {
  return runBlenderJsonJob(`${PY_PREAMBLE}\n${body}`, payload, { timeoutMs, signal: ctx?.signal });
}

export async function engineSessionInit(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  const res = await runOp(
    `res = sm.init_session(PAYLOAD['ws'], name=PAYLOAD['name'], style=PAYLOAD['style'], target_dims_m=PAYLOAD['dims'])
_write_result(res)`,
    { ws, name: String(args.name || "Asset"), style: String(args.style || "photoreal"), dims: args.target_dims_m || null },
    ctx,
    60_000
  );
  return res;
}

export async function engineSetBlueprint(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `res = sm.set_blueprint(PAYLOAD['ws'], PAYLOAD['bp'])
_write_result(res)`,
    { ws, bp: args.blueprint || args },
    ctx,
    45_000
  );
}

export async function engineLoadReference(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  const img = safeFile(args.image_path || args.path);
  if (!fs.existsSync(img)) return { ok: false, code: "FILE_NOT_FOUND", error: `Reference image not found: ${img}` };
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
e = sm.load_reference_plane(PAYLOAD['img'], view=PAYLOAD['view'], target_dims_m=PAYLOAD['dims'])
chk = sm.save_checkpoint(PAYLOAD['ws'], 'reference')
_write_result({'ok': True, 'object': e.name, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, img, view: String(args.view || "front"), dims: args.target_dims_m || [1, 1, 1] },
    ctx,
    60_000
  );
}

export async function engineCheckpoint(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
res = sm.save_checkpoint(PAYLOAD['ws'], PAYLOAD['stage'])
_write_result(res)`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, stage: String(args.stage || "blockout_clay") },
    ctx,
    60_000
  );
}

export async function engineRollback(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `res = sm.rollback_checkpoint(PAYLOAD['ws'], PAYLOAD['stage'])
_write_result(res)`,
    { ws, stage: String(args.stage || "reference") },
    ctx,
    60_000
  );
}

export async function engineMeshCreate(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  const items = Array.isArray(args.objects) ? args.objects : [args];
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
created = []
for item in PAYLOAD['items']:
    o = go.create_mesh_primitive(
        str(item.get('name', 'Part')),
        kind=str(item.get('kind', 'box')),
        params=item.get('params') or item,
        location=item.get('location') or [0, 0, 0],
        rotation_deg=item.get('rotation_deg') or [0, 0, 0],
        collection=str(item.get('collection', 'Primary')),
    )
    created.append(o.name)
chk = sm.save_checkpoint(PAYLOAD['ws'], PAYLOAD.get('stage') or 'blockout_clay')
_write_result({'ok': True, 'created': created, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, items, stage: args.stage || "blockout_clay" },
    ctx,
    90_000
  );
}

export async function engineMeshEdit(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
obj = bpy.data.objects.get(PAYLOAD['name'])
if not obj:
    raise ValueError(f"Object not found: {PAYLOAD['name']}")
go.apply_mesh_edit(obj, PAYLOAD['op'], PAYLOAD.get('params') or {})
chk = sm.save_checkpoint(PAYLOAD['ws'], PAYLOAD.get('stage') or 'secondary')
_write_result({'ok': True, 'object': obj.name, 'op': PAYLOAD['op'], 'verts': len(obj.data.vertices), 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, name: String(args.name || args.object || ""), op: String(args.op || "subdivide"), params: args.params || {}, stage: args.stage || "secondary" },
    ctx,
    90_000
  );
}

export async function engineModifierStack(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
targets = PAYLOAD.get('objects') or ([PAYLOAD['name']] if PAYLOAD.get('name') else [o.name for o in bpy.data.objects if o.type == 'MESH'])
applied = []
for nm in targets:
    obj = bpy.data.objects.get(str(nm))
    if not obj or obj.type != 'MESH':
        continue
    go.configure_modifier(obj, PAYLOAD['type'], PAYLOAD.get('config') or {}, apply_now=bool(PAYLOAD.get('apply', False)))
    applied.append(obj.name)
chk = sm.save_checkpoint(PAYLOAD['ws'], PAYLOAD.get('stage') or 'tertiary_polish')
_write_result({'ok': True, 'modifier': PAYLOAD['type'], 'applied_to': applied, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, name: args.name || args.object || null, objects: args.objects || null, type: String(args.type || "BEVEL"), config: args.config || {}, apply: Boolean(args.apply), stage: args.stage || "tertiary_polish" },
    ctx,
    90_000
  );
}

export async function engineAssemblyAlign(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
mode = str(PAYLOAD.get('mode', 'ground_z'))
if PAYLOAD.get('name'):
    obj = bpy.data.objects.get(str(PAYLOAD['name']))
    tgt = bpy.data.objects.get(str(PAYLOAD.get('target') or '')) if PAYLOAD.get('target') else None
    dz = go.align_object(obj, target_obj=tgt, mode=mode, target_z=float(PAYLOAD.get('target_z', 0.0)))
    objs = [obj.name] if obj else []
else:
    meshes = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith(('ZStudio_', 'Studio_'))]
    dz = go.ground_objects_to_z(meshes, float(PAYLOAD.get('target_z', 0.0)))
    objs = [o.name for o in meshes]
chk = sm.save_checkpoint(PAYLOAD['ws'], PAYLOAD.get('stage') or 'tertiary_polish')
_write_result({'ok': True, 'mode': mode, 'dz': round(float(dz), 5), 'objects': objs, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, name: args.name || null, target: args.target || null, mode: String(args.mode || "ground_z"), target_z: Number(args.target_z ?? 0.0), stage: args.stage || "tertiary_polish" },
    ctx,
    60_000
  );
}

export async function engineMeasureAssembly(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
pairs = PAYLOAD.get('pairs') or []
gaps = []
for pr in pairs:
    pa = bpy.data.objects.get(str(pr.get('parent', '')))
    ch = bpy.data.objects.get(str(pr.get('child', '')))
    if pa and ch:
        gaps.append({'parent': pa.name, 'child': ch.name, 'gap_mm': go.measure_gap_mm(pa, ch)})
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith(('ZStudio_', 'Studio_'))]
mn, mx = go.world_bbox(meshes)
dims = [round(mx.x - mn.x, 4), round(mx.y - mn.y, 4), round(mx.z - mn.z, 4)]
_write_result({'ok': True, 'dimensions_m': dims, 'min_z': round(mn.z, 4), 'gaps': gaps})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, pairs: Array.isArray(args.pairs) ? args.pairs : [] },
    ctx,
    60_000
  );
}

export async function engineAddLayerDetail(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  const items = Array.isArray(args.items) ? args.items : [args];
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
added = []
for item in PAYLOAD['items']:
    o = go.create_mesh_primitive(
        str(item.get('name', 'Detail')),
        kind=str(item.get('kind', 'box')),
        params=item.get('params') or item,
        location=item.get('location') or [0, 0, 0],
        rotation_deg=item.get('rotation_deg') or [0, 0, 0],
        collection=str(item.get('collection', 'Tertiary')),
    )
    added.append(o.name)
chk = sm.save_checkpoint(PAYLOAD['ws'], PAYLOAD.get('stage') or 'tertiary_polish')
_write_result({'ok': True, 'added': added, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, items, stage: args.stage || "tertiary_polish" },
    ctx,
    90_000
  );
}

export async function engineMaterialBuild(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
mat = sp.build_material(
    str(PAYLOAD['mat_name']),
    style=str(PAYLOAD['style']),
    recipe=PAYLOAD.get('recipe'),
    base_color=PAYLOAD.get('base_color'),
    overrides=PAYLOAD.get('overrides') or {},
    projection=PAYLOAD.get('projection'),
)
targets = PAYLOAD.get('objects') or ([PAYLOAD['target']] if PAYLOAD.get('target') else [])
assigned = []
for nm in targets:
    obj = bpy.data.objects.get(str(nm))
    if obj and obj.type == 'MESH':
        sp.assign_material(obj, mat)
        assigned.append(obj.name)
go.smart_uv_unwrap([bpy.data.objects.get(n) for n in assigned])
chk = sm.save_checkpoint(PAYLOAD['ws'], PAYLOAD.get('stage') or 'lookdev')
_write_result({'ok': True, 'material': mat.name, 'style': PAYLOAD['style'], 'assigned_to': assigned, 'checkpoint': chk})`,
    {
      ws,
      model_path: args.model_path ? safeFile(args.model_path) : null,
      mat_name: String(args.name || "ZMat"),
      style: String(args.style || "photoreal"),
      recipe: args.recipe || null,
      base_color: args.base_color || null,
      overrides: args.overrides || {},
      target: args.target || null,
      objects: Array.isArray(args.objects) ? args.objects : null,
      projection: args.projection || null,
      stage: args.stage || "lookdev",
    },
    ctx,
    90_000
  );
}

export async function engineToonOutline(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
targets = PAYLOAD.get('objects') or [o.name for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith(('ZStudio_', 'Studio_'))]
outlined = []
for nm in targets:
    obj = bpy.data.objects.get(str(nm))
    if obj and obj.type == 'MESH':
        sp.add_inverted_hull_outline(obj, thickness=float(PAYLOAD['thickness']), color=PAYLOAD.get('color'))
        outlined.append(obj.name)
chk = sm.save_checkpoint(PAYLOAD['ws'], 'lookdev')
_write_result({'ok': True, 'outlined': outlined, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, objects: Array.isArray(args.objects) ? args.objects : null, thickness: Number(args.thickness ?? 0.004), color: args.color || null },
    ctx,
    60_000
  );
}

export async function engineLightingSetup(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith(('ZStudio_', 'Studio_'))]
info = lr.setup_lighting(meshes, preset=str(PAYLOAD['preset']))
chk = sm.save_checkpoint(PAYLOAD['ws'], 'lookdev')
_write_result({'ok': True, 'lighting': info, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, preset: String(args.preset || "studio") },
    ctx,
    60_000
  );
}

export async function engineRigSetup(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
arm = rac.create_simple_armature(name=str(PAYLOAD['name']), height=float(PAYLOAD['height']), bones=PAYLOAD.get('bones'))
bound = False
if PAYLOAD.get('bind'):
    meshes = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith(('ZStudio_', 'Studio_'))]
    bound = rac.bind_with_auto_weights(meshes, arm)
chk = sm.save_checkpoint(PAYLOAD['ws'], 'animated')
_write_result({'ok': True, 'armature': arm.name, 'bound': bound, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, name: String(args.name || "ZRig"), height: Number(args.height ?? 1.6), bones: args.bones || null, bind: Boolean(args.bind) },
    ctx,
    90_000
  );
}

export async function engineAnimateObject(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
obj = bpy.data.objects.get(str(PAYLOAD['name']))
if not obj:
    raise ValueError(f"Object not found: {PAYLOAD['name']}")
info = rac.animate_object_keyframes(obj, PAYLOAD.get('keyframes') or [])
chk = sm.save_checkpoint(PAYLOAD['ws'], 'animated')
_write_result({'ok': True, 'animation': info, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, name: String(args.name || ""), keyframes: Array.isArray(args.keyframes) ? args.keyframes : [] },
    ctx,
    60_000
  );
}

export async function engineAnimateCamera(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith(('ZStudio_', 'Studio_'))]
cam = rac.animate_camera(meshes, mode=str(PAYLOAD['mode']), duration_sec=float(PAYLOAD['duration_sec']), fps=int(PAYLOAD['fps']), lens_mm=float(PAYLOAD['lens_mm']))
chk = sm.save_checkpoint(PAYLOAD['ws'], 'animated')
_write_result({'ok': True, 'camera': cam, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, mode: String(args.mode || "orbit"), duration_sec: Number(args.duration_sec ?? 5), fps: Number(args.fps ?? 24), lens_mm: Number(args.lens_mm ?? 32) },
    ctx,
    60_000
  );
}

export async function engineRenderInspection(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  const mode = String(args.mode || "shaded_2x2");
  const outPath = args.output_path ? safeFile(args.output_path) : path.join(ws, `inspect_${mode}.jpg`);
  const res = await runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith(('ZStudio_', 'Studio_'))]
info = lr.render_inspection_sheet(meshes, PAYLOAD['out_path'], mode=PAYLOAD['mode'], tile_w=int(PAYLOAD['tile']), tile_h=int(PAYLOAD['tile']))
_write_result({'ok': True, **info})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, out_path: outPath, mode, tile: Number(args.tile || 280) },
    ctx,
    120_000
  );
  if (res.ok && res.preview_path && fs.existsSync(res.preview_path) && res.bytes <= 380_000) {
    res._mcp_images = [{ data: fs.readFileSync(res.preview_path).toString("base64"), mimeType: "image/jpeg" }];
  }
  return res;
}

export async function engineAuditQuality(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
meta = sm.load_meta(PAYLOAD['ws'])
bp = sm.load_blueprint(PAYLOAD['ws']) or {}
style = PAYLOAD.get('style') or meta.get('style') or bp.get('style') or 'photoreal'
dims = PAYLOAD.get('target_dims_m') or meta.get('target_dims_m') or bp.get('target_dims_m')
res = qa.audit_scene(style=style, target_dims_m=dims, min_parts=int(PAYLOAD['min_parts']), target_score=int(PAYLOAD['target_score']), max_tris=PAYLOAD.get('max_tris'))
_write_result(res)`,
    {
      ws,
      model_path: args.model_path ? safeFile(args.model_path) : null,
      style: args.style || null,
      target_dims_m: args.target_dims_m || null,
      min_parts: Number(args.min_parts ?? 2),
      target_score: Number(args.target_score ?? 85),
      max_tris: args.max_tris ?? args.face_budget ?? null,
    },
    ctx,
    60_000
  );
}

export async function engineRenderFinal(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  const outPath = args.output_path ? safeFile(args.output_path) : path.join(ws, "final_render.png");
  const res = await runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
info = lr.render_final(PAYLOAD['out_path'], engine=PAYLOAD['engine'], samples=int(PAYLOAD['samples']), width=int(PAYLOAD['width']), height=int(PAYLOAD['height']))
chk = sm.save_checkpoint(PAYLOAD['ws'], 'final')
_write_result({'ok': True, **info, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, out_path: outPath, engine: String(args.engine || "CYCLES"), samples: Number(args.samples ?? 32), width: Number(args.width ?? 960), height: Number(args.height ?? 540) },
    ctx,
    180_000
  );
  if (res.ok && res.render_path && fs.existsSync(res.render_path) && res.bytes <= 380_000) {
    const mime = outPath.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
    res._mcp_images = [{ data: fs.readFileSync(res.render_path).toString("base64"), mimeType: mime }];
  }
  return res;
}

export async function engineExportAsset(args = {}, ctx = {}) {
  const modelPath = safeFile(args.model_path || path.join(safeDir(args.workspace_dir || args.workspace), "final.blend"));
  return blenderExport({ model_path: modelPath, format: args.format || "glb", output_path: args.output_path, decimate: args.decimate, roblox_scale: args.roblox_scale }, ctx);
}

export async function engineSceneDiff(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
_write_result(sm.scene_diff(PAYLOAD['ws'], baseline=PAYLOAD.get('baseline'), save_snapshot=bool(PAYLOAD.get('save_snapshot', True))))`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, baseline: args.baseline || null, save_snapshot: args.save_snapshot !== false },
    ctx,
    60_000
  );
}

export async function engineInspectNodeGraph(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
_write_result(sm.inspect_node_graph(PAYLOAD['target'], kind=PAYLOAD['kind'], max_nodes=int(PAYLOAD['max_nodes'])))`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, target: String(args.target || args.name || ""), kind: String(args.kind || "material"), max_nodes: Number(args.max_nodes ?? 80) },
    ctx,
    60_000
  );
}

export async function engineWorldHdriTune(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  return runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
info = lr.tune_world_hdri(rotation_deg=float(PAYLOAD['rotation_deg']), strength=PAYLOAD.get('strength'), temperature_tint=PAYLOAD.get('temperature_tint'))
chk = sm.save_checkpoint(PAYLOAD['ws'], PAYLOAD.get('stage') or 'lookdev')
_write_result({**info, 'checkpoint': chk})`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, rotation_deg: Number(args.rotation_deg ?? 0), strength: args.strength ?? null, temperature_tint: args.temperature_tint ?? null, stage: args.stage || "lookdev" },
    ctx,
    60_000
  );
}

export async function engineDiagnosticOrbitCapture(args = {}, ctx = {}) {
  const ws = safeDir(args.workspace_dir || args.workspace);
  const outPath = args.output_path ? safeFile(args.output_path) : path.join(ws, "diag_orbit.jpg");
  const res = await runOp(
    `sm.open_latest_or_file(PAYLOAD['ws'], PAYLOAD.get('model_path'))
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith(('ZStudio_', 'Studio_'))]
_write_result(lr.diagnostic_orbit_capture(meshes, PAYLOAD['out_path'], azimuth_deg=float(PAYLOAD['az']), elevation_deg=float(PAYLOAD['el']), distance=PAYLOAD.get('dist'), width=int(PAYLOAD['w']), height=int(PAYLOAD['h']), engine=PAYLOAD['engine'], samples=int(PAYLOAD['samples'])))`,
    { ws, model_path: args.model_path ? safeFile(args.model_path) : null, out_path: outPath, az: Number(args.azimuth_deg ?? 35), el: Number(args.elevation_deg ?? 25), dist: args.distance ?? null, w: Number(args.width ?? 512), h: Number(args.height ?? 512), engine: String(args.engine || "BLENDER_EEVEE"), samples: Number(args.samples ?? 8) },
    ctx,
    120_000
  );
  if (res.ok && res.capture_path && fs.existsSync(res.capture_path) && res.bytes <= 380_000) {
    res._mcp_images = [{ data: fs.readFileSync(res.capture_path).toString("base64"), mimeType: outPath.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg" }];
  }
  return res;
}

export async function engineExportRoundtripCheck(args = {}, ctx = {}) {
  const glbPath = safeFile(args.glb_path || args.output_path || path.join(safeDir(args.workspace_dir || args.workspace), "asset.glb"));
  return runOp(
    `sm.clear_scene()
_write_result(qa.export_roundtrip_check(PAYLOAD['glb_path'], expected_dims_m=PAYLOAD.get('dims'), max_tris=PAYLOAD.get('max_tris')))`,
    { glb_path: glbPath, dims: args.expected_dims_m || args.target_dims_m || null, max_tris: args.max_tris ?? args.face_budget ?? null },
    ctx,
    90_000
  );
}
