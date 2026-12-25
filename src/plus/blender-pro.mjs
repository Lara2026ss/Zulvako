/**
 * ZULVAKO v9.6.1 — BLENDER 5.x PRO MODULE (IMAGE-TO-3D, INSPECT, EXPORT, PREVIEW)
 * Tailored for Blender 5.3.x (including Microsoft Store blender-launcher.exe alias)
 * and low-RAM hosts (~16 GB installed / ~9.7 GB usable):
 * - Always captures results & Python tracebacks via a temp JSON file (cleaned in finally).
 * - Uses BLENDER_EEVEE lightweight renders (never heavy Cycles/PyTorch downloads).
 * - Returns 2x2 JPEG contact sheets (<= 280 KB) via _mcp_images.
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateSafePath } from "../../host/src/security/guards.mjs";
import { findBlenderExecutable } from "../../studio/src/bridge/blender/blender-discovery.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUS_ROOT = path.resolve(__dirname, "..", "..");
const MAX_PREVIEW_BYTES = 280 * 1024;
const ROBLOX_STUDS_PER_METER = 3.571;

function resolveBlenderExe() {
  const cfgPath = path.join(PLUS_ROOT, "data", "blender-config.json");
  let saved = {};
  try {
    if (fs.existsSync(cfgPath)) saved = JSON.parse(fs.readFileSync(cfgPath, "utf8").replace(/^\uFEFF/, ""));
  } catch {}
  return findBlenderExecutable(saved)?.path || null;
}

function makeTempFile(prefix, ext) {
  return path.join(os.tmpdir(), `zulvako_bl_${prefix}_${crypto.randomBytes(4).toString("hex")}${ext}`);
}

export async function runBlenderJsonJob(pyBody, payload = {}, opts = {}) {
  const res = await runBlenderJsonJobOnce(pyBody, payload, opts);
  if (!res.ok && res.code === "BLENDER_NO_OUTPUT" && !opts?.signal?.aborted) {
    // MSIX blender-launcher.exe can occasionally return before flushing under parallel load; retry once cleanly
    return runBlenderJsonJobOnce(pyBody, payload, opts);
  }
  return res;
}

async function runBlenderJsonJobOnce(pyBody, payload = {}, { timeoutMs = 90_000, signal = null } = {}) {
  const exe = resolveBlenderExe();
  if (!exe) {
    return {
      ok: false,
      code: "BLENDER_NOT_FOUND",
      error: "No se encontró Blender instalado (ni alias de Microsoft Store). Configura BLENDER_PATH.",
    };
  }

  const pyPath = makeTempFile("job", ".py");
  const outPath = makeTempFile("out", ".json");
  const inPath = makeTempFile("in", ".json");

  const fullScript = [
    "import bpy, json, traceback, os",
    `IN_PATH = ${JSON.stringify(inPath)}`,
    `OUT_PATH = ${JSON.stringify(outPath)}`,
    "def _load_payload():",
    "    with open(IN_PATH, 'r', encoding='utf-8') as f:",
    "        return json.load(f)",
    "def _write_result(obj):",
    "    with open(OUT_PATH, 'w', encoding='utf-8') as f:",
    "        json.dump(obj, f)",
    "def _clear_scene():",
    "    bpy.ops.wm.read_factory_settings(use_empty=True)",
    "try:",
    "    PAYLOAD = _load_payload()",
    pyBody.split("\n").map((l) => "    " + l).join("\n"),
    "except Exception as exc:",
    "    _write_result({'ok': False, 'error': str(exc), 'traceback': traceback.format_exc()[-1600:]})",
    "",
  ].join("\n");

  let timer = null;
  let onAbort = null;
  try {
    fs.writeFileSync(inPath, JSON.stringify(payload), "utf8");
    fs.writeFileSync(pyPath, fullScript, "utf8");

    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(exe, ["--background", "--factory-startup", "--python", pyPath], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      let settled = false;
      const done = (fn, val) => { if (!settled) { settled = true; fn(val); } };
      timer = setTimeout(() => {
        try { child.kill(); } catch {}
        done(reject, new Error(`Blender job timeout tras ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
      if (signal) {
        onAbort = () => {
          try { child.kill(); } catch {}
          done(reject, new Error("CANCELLED"));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      }
      child.once("error", (e) => done(reject, e));
      child.once("close", (code) => done(resolve, code ?? 0));
    });

    for (let w = 0; w < 12 && !fs.existsSync(outPath); w++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!fs.existsSync(outPath)) {
      return {
        ok: false,
        code: "BLENDER_NO_OUTPUT",
        error: `Blender terminó (exit=${exitCode}) sin escribir JSON de salida.`,
      };
    }
    const parsed = JSON.parse(fs.readFileSync(outPath, "utf8"));
    return { ...parsed, exit_code: exitCode };
  } catch (err) {
    return {
      ok: false,
      code: err?.message === "CANCELLED" ? "CANCELLED" : "BLENDER_EXEC_ERROR",
      error: err?.message || String(err),
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
    for (const f of [pyPath, outPath, inPath]) {
      try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
    }
  }
}

const PY_IMPORT_ANY = `
def _import_model(model_path):
    _clear_scene()
    ext = os.path.splitext(model_path)[1].lower()
    if ext == '.blend':
        bpy.ops.wm.open_mainfile(filepath=model_path)
    elif ext in ('.glb', '.gltf'):
        bpy.ops.import_scene.gltf(filepath=model_path)
    elif ext == '.fbx':
        bpy.ops.import_scene.fbx(filepath=model_path)
    elif ext == '.obj':
        bpy.ops.wm.obj_import(filepath=model_path)
    else:
        raise ValueError(f"Formato no soportado: {ext}")
    return [o for o in bpy.data.objects if o.type == 'MESH']
`;

export async function blenderFromImage(params = {}, ctx = {}) {
  const mode = String(params.mode || "rounded_volume").trim().toLowerCase();
  if (mode === "rounded_volume" || mode === "visual_hull") {
    const { blenderReferenceSculpt } = await import("./blender-model-workflow.mjs");
    return blenderReferenceSculpt({ ...params, mode, reference_path: params.reference_path || params.image_path || params.imagePath || params.path || params.images?.front }, ctx);
  }
  if (mode === "depth_external") {
    const extUrl = params.depth_api_url || process.env.ZULVAKO_DEPTH_API_URL;
    if (!extUrl) {
      return {
        ok: false,
        code: "DEPTH_EXTERNAL_UNCONFIGURED",
        error: "Modo 'depth_external' no configurado (sin ZULVAKO_DEPTH_API_URL ni depth_api_url). Usa los modos offline: 'relief', 'silhouette' o 'reference'.",
      };
    }
    return {
      ok: false,
      code: "DEPTH_EXTERNAL_NOT_IMPLEMENTED",
      error: "El proveedor externo de profundidad requiere integración específica; usa 'relief' (con depth_map_path opcional), 'silhouette' o 'reference'.",
    };
  }

  const rawImg = params.image_path || params.imagePath || params.path || params.images?.front;
  if (!rawImg && mode !== "reference") {
    return { ok: false, code: "INVALID_ARGUMENT", error: "Falta 'image_path' (ruta a PNG/JPG)." };
  }
  const imagePath = rawImg ? validateSafePath(String(rawImg)) : null;
  if (imagePath && !fs.existsSync(imagePath)) {
    return { ok: false, code: "FILE_NOT_FOUND", error: `Imagen no encontrada: ${imagePath}` };
  }
  const outPath = params.output_path
    ? validateSafePath(String(params.output_path))
    : makeTempFile(`img3d_${mode}`, ".blend");
  const maxRes = Math.min(Math.max(Number(params.max_res || 64) || 64, 16), 160);
  const depth = Math.min(Math.max(Number(params.depth || 0.28) || 0.28, 0.02), 2.0);
  const widthM = Math.min(Math.max(Number(params.width_m || 2.0) || 2.0, 0.2), 20.0);

  const refs = {};
  if (mode === "reference" && params.images && typeof params.images === "object") {
    for (const [k, v] of Object.entries(params.images)) {
      if (v) {
        const safeRef = validateSafePath(String(v));
        if (fs.existsSync(safeRef)) refs[k] = safeRef;
      }
    }
  } else if (mode === "reference" && imagePath) {
    refs.front = imagePath;
  }

  const depthMapPath = params.depth_map_path ? validateSafePath(String(params.depth_map_path)) : null;

  const pyBody = `
import numpy as np, bmesh
_clear_scene()
mode = PAYLOAD['mode']
out_path = PAYLOAD['out_path']
max_res = int(PAYLOAD['max_res'])
depth_val = float(PAYLOAD['depth'])
width_m = float(PAYLOAD['width_m'])
os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)

def _load_rgba_np(p, max_dim):
    img = bpy.data.images.load(p, check_existing=False)
    ow, oh = img.size[0], img.size[1]
    px = np.array(img.pixels[:], dtype=np.float32).reshape((oh, ow, 4))
    step = max(1, int(np.ceil(max(ow, oh) / float(max_dim))))
    small = px[::step, ::step, :].copy()
    return img, small, ow, oh

def _make_tex_mat(name, img):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    if 'Roughness' in bsdf.inputs:
        bsdf.inputs['Roughness'].default_value = 0.35
    return mat

def _set_smooth(mesh):
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    mesh.update()

if mode == 'relief':
    img, small, ow, oh = _load_rgba_np(PAYLOAD['image_path'], max_res)
    gh, gw = small.shape[0], small.shape[1]
    if PAYLOAD.get('depth_map_path') and os.path.exists(PAYLOAD['depth_map_path']):
        _, dsmall, _, _ = _load_rgba_np(PAYLOAD['depth_map_path'], max_res)
        hmap = 0.299 * dsmall[:, :, 0] + 0.587 * dsmall[:, :, 1] + 0.114 * dsmall[:, :, 2]
        if hmap.shape != (gh, gw):
            hmap = 0.299 * small[:, :, 0] + 0.587 * small[:, :, 1] + 0.114 * small[:, :, 2]
    else:
        lum = 0.299 * small[:, :, 0] + 0.587 * small[:, :, 1] + 0.114 * small[:, :, 2]
        hmap = lum * small[:, :, 3]
    height_m = width_m * (oh / max(1.0, float(ow)))
    verts = []
    uvs = []
    for y in range(gh):
        v = y / max(1.0, float(gh - 1))
        py = (v - 0.5) * height_m
        for x in range(gw):
            u = x / max(1.0, float(gw - 1))
            px = (u - 0.5) * width_m
            pz = float(hmap[y, x]) * depth_val
            verts.append((px, py, pz))
            uvs.append((u, v))
    faces = []
    for y in range(gh - 1):
        r0 = y * gw
        r1 = r0 + gw
        for x in range(gw - 1):
            faces.append((r0 + x, r0 + x + 1, r1 + x + 1, r1 + x))
    mesh = bpy.data.meshes.new("ReliefMesh")
    mesh.from_pydata(verts, [], faces)
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            vi = mesh.loops[li].vertex_index
            uv_layer.data[li].uv = uvs[vi]
    _set_smooth(mesh)
    obj = bpy.data.objects.new("ImageRelief", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(_make_tex_mat("ReliefMat", img))
    sol = obj.modifiers.new("Solidify", 'SOLIDIFY')
    sol.thickness = max(0.03, depth_val * 0.35)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=sol.name)
    bpy.ops.wm.save_as_mainfile(filepath=out_path)
    _write_result({'ok': True, 'mode': 'relief', 'output_path': out_path, 'grid': [gw, gh], 'vertices': len(obj.data.vertices), 'faces': len(obj.data.polygons), 'source_size': [ow, oh]})

elif mode == 'silhouette':
    img, small, ow, oh = _load_rgba_np(PAYLOAD['image_path'], max_res)
    gh, gw = small.shape[0], small.shape[1]
    alpha = small[:, :, 3]
    if float(alpha.min()) < 0.85:
        mask = alpha > 0.25
    else:
        lum = 0.299 * small[:, :, 0] + 0.587 * small[:, :, 1] + 0.114 * small[:, :, 2]
        bg = float(np.median(np.concatenate([lum[0, :], lum[-1, :], lum[:, 0], lum[:, -1]])))
        mask = np.abs(lum - bg) > 0.12
    height_m = width_m * (oh / max(1.0, float(ow)))
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    cell_w = width_m / max(1.0, float(gw))
    cell_h = height_m / max(1.0, float(gh))
    vcache = {}
    def _v(ix, iy):
        key = (ix, iy)
        if key not in vcache:
            vx = (ix / float(gw) - 0.5) * width_m
            vy = (iy / float(gh) - 0.5) * height_m
            vcache[key] = bm.verts.new((vx, vy, 0.0))
        return vcache[key]
    for y in range(gh):
        for x in range(gw):
            if not mask[y, x]:
                continue
            v0 = _v(x, y); v1 = _v(x + 1, y); v2 = _v(x + 1, y + 1); v3 = _v(x, y + 1)
            f = bm.faces.new((v0, v1, v2, v3))
            coords = [(x / gw, y / gh), ((x + 1) / gw, y / gh), ((x + 1) / gw, (y + 1) / gh), (x / gw, (y + 1) / gh)]
            for lp, uv in zip(f.loops, coords):
                lp[uv_layer].uv = uv
    mesh = bpy.data.meshes.new("SilhouetteMesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("ImageSilhouette", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(_make_tex_mat("SilhouetteMat", img))
    sol = obj.modifiers.new("Solidify", 'SOLIDIFY')
    sol.thickness = depth_val
    sol.offset = 0.0
    bev = obj.modifiers.new("Bevel", 'BEVEL')
    bev.width = min(depth_val * 0.14, cell_w * 0.45)
    bev.segments = 2
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=sol.name)
    bpy.ops.object.modifier_apply(modifier=bev.name)
    _set_smooth(obj.data)
    bpy.ops.wm.save_as_mainfile(filepath=out_path)
    _write_result({'ok': True, 'mode': 'silhouette', 'output_path': out_path, 'grid': [gw, gh], 'vertices': len(obj.data.vertices), 'faces': len(obj.data.polygons), 'source_size': [ow, oh]})

elif mode == 'reference':
    refs = PAYLOAD.get('refs') or {}
    if not refs:
        raise ValueError("Sin imágenes de referencia válidas.")
    meta = {}
    rot_map = {
        'front': (1.5708, 0.0, 0.0),
        'back': (1.5708, 0.0, 3.14159),
        'side': (1.5708, 0.0, 1.5708),
        'top': (0.0, 0.0, 0.0),
    }
    for key, rp in refs.items():
        img, small, ow, oh = _load_rgba_np(rp, 32)
        aspect = ow / max(1.0, float(oh))
        bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, 0.0, 0.0), rotation=rot_map.get(key, (1.5708, 0.0, 0.0)))
        pl = bpy.context.active_object
        pl.name = f"Ref_{key}"
        pl.scale = (width_m, width_m / max(0.05, aspect), 1.0)
        pl.data.materials.append(_make_tex_mat(f"RefMat_{key}", img))
        rgb = small[:, :, :3].reshape(-1, 3)
        avg = rgb.mean(axis=0).tolist()
        meta[key] = {'size': [ow, oh], 'aspect': round(aspect, 3), 'has_alpha': bool(float(small[:, :, 3].min()) < 0.99), 'avg_rgb': [round(c, 3) for c in avg]}
    bpy.ops.wm.save_as_mainfile(filepath=out_path)
    _write_result({'ok': True, 'mode': 'reference', 'output_path': out_path, 'planes': list(refs.keys()), 'metadata': meta})
else:
    raise ValueError(f"Modo desconocido: {mode}. Usa relief | silhouette | reference | depth_external.")
`;

  return runBlenderJsonJob(pyBody, { mode, image_path: imagePath, depth_map_path: depthMapPath, refs, out_path: outPath, max_res: maxRes, depth, width_m: widthM }, { timeoutMs: 90_000, signal: ctx?.signal });
}

export async function blenderInspect(params = {}, ctx = {}) {
  const modelPath = validateSafePath(String(params.model_path || params.path || ""));
  if (!fs.existsSync(modelPath)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${modelPath}` };
  const pyBody = `
import bmesh
from mathutils import Vector
${PY_IMPORT_ANY}
objs = _import_model(PAYLOAD['model_path'])
total_v = 0; total_f = 0; total_t = 0; non_manifold = 0; zero_area = 0; has_uv = False
mins = Vector((1e9, 1e9, 1e9)); maxs = Vector((-1e9, -1e9, -1e9))
details = []
for o in objs:
    me = o.data
    total_v += len(me.vertices)
    total_f += len(me.polygons)
    if me.uv_layers: has_uv = True
    bm = bmesh.new()
    bm.from_mesh(me)
    non_manifold += sum(1 for e in bm.edges if not e.is_manifold)
    zero_area += sum(1 for f in bm.faces if f.calc_area() < 1e-8)
    total_t += sum(max(1, len(f.verts) - 2) for f in bm.faces)
    bm.free()
    for corner in o.bound_box:
        wc = o.matrix_world @ Vector(corner)
        mins.x = min(mins.x, wc.x); mins.y = min(mins.y, wc.y); mins.z = min(mins.z, wc.z)
        maxs.x = max(maxs.x, wc.x); maxs.y = max(maxs.y, wc.y); maxs.z = max(maxs.z, wc.z)
    details.append({'name': o.name, 'verts': len(me.vertices), 'faces': len(me.polygons), 'scale': [round(c, 4) for c in o.scale], 'origin': [round(c, 4) for c in o.location]})
dims = [round(max(0.0, maxs.x - mins.x), 4), round(max(0.0, maxs.y - mins.y), 4), round(max(0.0, maxs.z - mins.z), 4)] if objs else [0, 0, 0]
_write_result({
    'ok': True,
    'model_path': PAYLOAD['model_path'],
    'object_count': len(objs),
    'vertices': total_v,
    'faces': total_f,
    'tris': total_t,
    'dimensions_m': dims,
    'dimensions_roblox': [round(d * ${ROBLOX_STUDS_PER_METER}, 3) for d in dims],
    'non_manifold_edges': non_manifold,
    'zero_area_faces': zero_area,
    'has_uvs': has_uv,
    'objects': details[:20],
})
`;
  return runBlenderJsonJob(pyBody, { model_path: modelPath }, { timeoutMs: 60_000, signal: ctx?.signal });
}

export async function blenderExport(params = {}, ctx = {}) {
  const modelPath = validateSafePath(String(params.model_path || params.path || ""));
  if (!fs.existsSync(modelPath)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${modelPath}` };
  const format = String(params.format || "glb").trim().toLowerCase();
  if (!["glb", "fbx", "obj"].includes(format)) {
    return { ok: false, code: "INVALID_ARGUMENT", error: `Formato no soportado '${format}'. Usa glb | fbx | obj.` };
  }
  const outPath = params.output_path
    ? validateSafePath(String(params.output_path))
    : makeTempFile("export", `.${format}`);
  const decimate = params.decimate !== undefined ? Math.min(Math.max(Number(params.decimate), 0.05), 1.0) : null;
  const robloxScale = Boolean(params.roblox_scale ?? false);

  const pyBody = `
${PY_IMPORT_ANY}
objs = _import_model(PAYLOAD['model_path'])
out_path = PAYLOAD['output_path']
fmt = PAYLOAD['format']
os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
bpy.ops.object.select_all(action='DESELECT')
for o in objs:
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    if PAYLOAD.get('decimate') is not None and PAYLOAD['decimate'] < 0.999:
        dec = o.modifiers.new("Decimate", 'DECIMATE')
        dec.ratio = float(PAYLOAD['decimate'])
        bpy.ops.object.modifier_apply(modifier=dec.name)
    if PAYLOAD.get('roblox_scale'):
        o.scale = tuple(c * ${ROBLOX_STUDS_PER_METER} for c in o.scale)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
if fmt == 'glb':
    bpy.ops.export_scene.gltf(filepath=out_path, export_format='GLB', use_selection=True)
elif fmt == 'fbx':
    bpy.ops.export_scene.fbx(filepath=out_path, use_selection=True)
elif fmt == 'obj':
    bpy.ops.wm.obj_export(filepath=out_path, export_selected_objects=True)
_write_result({'ok': True, 'format': fmt, 'output_path': out_path, 'bytes': os.path.getsize(out_path), 'objects_exported': len(objs)})
`;
  return runBlenderJsonJob(pyBody, { model_path: modelPath, output_path: outPath, format, decimate, roblox_scale: robloxScale }, { timeoutMs: 90_000, signal: ctx?.signal });
}

export async function blenderPreview(params = {}, ctx = {}) {
  const modelPath = validateSafePath(String(params.model_path || params.path || ""));
  if (!fs.existsSync(modelPath)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${modelPath}` };
  const tileW = Math.min(Math.max(Number(params.width || 280) || 280, 160), 768);
  const tileH = Math.min(Math.max(Number(params.height || 280) || 280, 160), 768);
  const outPath = params.output_path ? validateSafePath(String(params.output_path)) : makeTempFile("preview_2x2", ".jpg");

  const pyBody = `
import numpy as np
from mathutils import Vector
${PY_IMPORT_ANY}
objs = _import_model(PAYLOAD['model_path'])
names = PAYLOAD.get('object_names')
if PAYLOAD['model_path'].lower().endswith('.blend'):
    objs = [o for o in bpy.context.scene.objects if o.type in ('MESH','CURVE') and
            (o.name in names if names else not o.name.startswith(('ZStudio_', 'Studio floor')) and not o.hide_render and
             not any(c.name in ('Reference','Clay_Blockout','Studio_Lighting','Cameras') for c in o.users_collection))]
    for o in bpy.context.scene.objects:
        if o.type in ('MESH','CURVE','LIGHT') and o not in objs:
            o.hide_render = True
if not objs:
    raise ValueError("El modelo no contiene objetos visibles para la vista previa.")
tw, th = int(PAYLOAD['tile_w']), int(PAYLOAD['tile_h'])
out_path = PAYLOAD['out_path']
os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)

# Compute bounding sphere
mins = Vector((1e9, 1e9, 1e9)); maxs = Vector((-1e9, -1e9, -1e9))
for o in objs:
    for c in o.bound_box:
        wc = o.matrix_world @ Vector(c)
        mins.x = min(mins.x, wc.x); mins.y = min(mins.y, wc.y); mins.z = min(mins.z, wc.z)
        maxs.x = max(maxs.x, wc.x); maxs.y = max(maxs.y, wc.y); maxs.z = max(maxs.z, wc.z)
center = (mins + maxs) * 0.5
radius = max(0.25, (maxs - mins).length * 0.5)
dist = radius * 2.85

scene = bpy.context.scene
scene.render.engine = 'BLENDER_EEVEE'
scene.render.resolution_x = tw
scene.render.resolution_y = th
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
if hasattr(scene, 'eevee') and hasattr(scene.eevee, 'taa_render_samples'):
    scene.eevee.taa_render_samples = 4
scene.world = bpy.data.worlds.new("PrevWorld")
scene.world.use_nodes = True
bg = scene.world.node_tree.nodes.get("Background")
if bg:
    bg.inputs[0].default_value = (0.11, 0.13, 0.17, 1.0)
    bg.inputs[1].default_value = 0.9

def _add_light(name, loc, energy):
    ld = bpy.data.lights.new(name, 'POINT')
    ld.energy = energy * max(1.0, radius * radius)
    lo = bpy.data.objects.new(name, ld)
    lo.location = center + Vector(loc) * dist
    bpy.context.collection.objects.link(lo)
_add_light("Key", (0.8, -0.9, 1.0), 180)
_add_light("Fill", (-1.0, -0.6, 0.5), 90)
_add_light("Rim", (0.0, 1.0, 0.8), 110)

cam_data = bpy.data.cameras.new("PrevCam")
cam_data.type = 'ORTHO'
cam = bpy.data.objects.new("PrevCam", cam_data)
bpy.context.collection.objects.link(cam)
scene.camera = cam

view_dirs = [
    ("front", Vector((0.0, -1.0, 0.15))),
    ("right", Vector((1.0, -0.15, 0.18))),
    ("back", Vector((0.0, 1.0, 0.20))),
    ("top34", Vector((0.75, -0.75, 0.85))),
]
tiles = []
tmp_tile = out_path + ".tile.png"
try:
    for name, dvec in view_dirs:
        cam.location = center + dvec.normalized() * dist
        direction = center - cam.location
        cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        bpy.context.view_layer.update()
        inv = cam.matrix_world.to_quaternion().inverted()
        projected = [inv @ ((o.matrix_world @ Vector(c)) - center) for o in objs for c in o.bound_box]
        cam_data.ortho_scale = max(0.01, max(2*abs(p.x) for p in projected),
                                   max(2*abs(p.y) for p in projected) * tw / th) * 1.15
        scene.render.filepath = tmp_tile
        bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(tmp_tile, check_existing=False)
        px = np.array(im.pixels[:], dtype=np.float32).reshape((th, tw, 4))
        tiles.append(px)
        bpy.data.images.remove(im)
finally:
    if os.path.exists(tmp_tile):
        try: os.remove(tmp_tile)
        except Exception: pass

# Stitch 2x2 contact sheet (top-left=front, top-right=right, bottom-left=back, bottom-right=top34)
top = np.concatenate([tiles[0], tiles[1]], axis=1)
bot = np.concatenate([tiles[2], tiles[3]], axis=1)
sheet = np.concatenate([bot, top], axis=0)
sheet_img = bpy.data.images.new("PreviewSheet", width=tw * 2, height=th * 2, alpha=False)
sheet_img.pixels[:] = sheet.ravel().tolist()
sheet_img.file_format = 'JPEG'
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.quality = 78
sheet_img.filepath_raw = out_path
sheet_img.save()
_write_result({'ok': True, 'preview_path': out_path, 'width': tw * 2, 'height': th * 2, 'bytes': os.path.getsize(out_path), 'views': [v[0] for v in view_dirs]})
`;

  const res = await runBlenderJsonJob(pyBody, { model_path: modelPath, out_path: outPath, tile_w: tileW, tile_h: tileH, object_names: params.object_names || null }, { timeoutMs: 120_000, signal: ctx?.signal });
  if (!res.ok) return res;
  try {
    const buf = fs.readFileSync(res.preview_path);
    const b64 = buf.toString("base64");
    return {
      ...res,
      size_bytes: buf.length,
      within_budget: buf.length <= MAX_PREVIEW_BYTES,
      _mcp_images: [{ type: "image", data: b64, mimeType: "image/jpeg", path: res.preview_path }],
    };
  } catch (e) {
    return { ok: false, error: `No se pudo leer preview generado: ${e?.message || e}` };
  }
}
