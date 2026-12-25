"""
Lighting rigs, inspection contact sheets (clay / wireframe / shaded / reference side-by-side),
and AgX final rendering for Blender 5.x (CYCLES + OpenImageDenoise / BLENDER_EEVEE).
"""

import os
import bpy
from mathutils import Vector

from .geometry_ops import world_bbox
from .session_manager import move_to_collection


def _aim(obj, target):
    d = Vector(target) - obj.location
    if d.length > 1e-6:
        obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def configure_engine(engine="BLENDER_EEVEE", width=512, height=512, samples=16):
    scene = bpy.context.scene
    eng = str(engine or "BLENDER_EEVEE").upper()
    scene.render.engine = "CYCLES" if eng == "CYCLES" else "BLENDER_EEVEE"
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    scene.render.resolution_percentage = 100
    if scene.render.engine == "CYCLES":
        scene.cycles.device = "CPU"
        scene.cycles.samples = max(8, min(256, int(samples)))
        scene.cycles.use_adaptive_sampling = True
        scene.cycles.use_denoising = True
        try:
            scene.cycles.denoiser = "OPENIMAGEDENOISE"
        except Exception:
            pass
    else:
        if hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = max(4, min(64, int(samples)))
    try:
        scene.view_settings.view_transform = "AgX"
    except Exception:
        scene.view_settings.view_transform = "Filmic"
    return scene


def setup_lighting(objs=None, preset="studio"):
    scene = bpy.context.scene
    mn, mx = world_bbox(objs or [o for o in scene.objects if o.type == "MESH"])
    center = (mn + mx) * 0.5
    radius = max(0.5, (mx - mn).length * 0.55)
    p = str(preset or "studio").lower()

    if scene.world is None:
        scene.world = bpy.data.worlds.new("ZEngineWorld")
    scene.world.use_nodes = True
    bg = next((n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if bg:
        if p == "cute_pastel":
            bg.inputs["Color"].default_value = (0.85, 0.84, 0.88, 1.0)
            bg.inputs["Strength"].default_value = 0.75
        elif p == "dramatic":
            bg.inputs["Color"].default_value = (0.04, 0.05, 0.08, 1.0)
            bg.inputs["Strength"].default_value = 0.45
        else:
            bg.inputs["Color"].default_value = (0.18, 0.20, 0.24, 1.0)
            bg.inputs["Strength"].default_value = 0.65

    def _area(name, offset, energy, color, size):
        ld = bpy.data.lights.new(name, type="AREA")
        ld.energy = float(energy) * max(1.0, radius * radius)
        ld.color = color
        ld.size = float(size) * max(0.6, radius)
        lo = bpy.data.objects.new(name, ld)
        lo.location = center + Vector(offset) * max(1.2, radius * 2.1)
        _aim(lo, center)
        move_to_collection(lo, "Lighting")
        return lo

    key_e = 140.0 if p == "dramatic" else 110.0
    fill_e = 28.0 if p == "dramatic" else 65.0
    rim_e = 130.0 if p != "cute_pastel" else 85.0
    _area("ZKeyLight", (1.2, -1.2, 1.15), key_e, (1.0, 0.96, 0.90), 1.4)
    _area("ZFillLight", (-1.3, -0.9, 0.7), fill_e, (0.78, 0.87, 1.0), 2.0)
    _area("ZRimLight", (-0.4, 1.35, 1.1), rim_e, (0.85, 0.92, 1.0), 1.3)
    return {"preset": p, "radius": round(radius, 3)}


def _build_clay_mat():
    mat = bpy.data.materials.get("ZClayInspect")
    if mat is None:
        mat = bpy.data.materials.new("ZClayInspect")
        mat.use_nodes = True
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf:
            if bsdf.inputs.get("Base Color"):
                bsdf.inputs["Base Color"].default_value = (0.48, 0.49, 0.52, 1.0)
            if bsdf.inputs.get("Roughness"):
                bsdf.inputs["Roughness"].default_value = 0.62
    return mat


def render_inspection_sheet(objs, out_path, mode="shaded_2x2", tile_w=280, tile_h=280):
    import numpy as np
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    scene = configure_engine("BLENDER_EEVEE", width=tile_w, height=tile_h, samples=4)
    scene.render.image_settings.file_format = "PNG"

    valid = [o for o in (objs or []) if o and o.type == "MESH"]
    mn, mx = world_bbox(valid)
    center = (mn + mx) * 0.5
    dist = max(0.8, (mx - mn).length * 1.55)

    saved_mats = {}
    if mode == "clay_2x2":
        clay = _build_clay_mat()
        for o in valid:
            saved_mats[o] = list(o.data.materials)
            o.data.materials.clear()
            o.data.materials.append(clay)

    cam_d = bpy.data.cameras.new("ZInspectCam")
    cam_d.lens = 50.0
    cam = bpy.data.objects.new("ZInspectCam", cam_d)
    move_to_collection(cam, "Cameras")
    prev_cam = scene.camera
    scene.camera = cam

    views = [
        Vector((0.0, -1.0, 0.12)),
        Vector((0.75, -0.75, 0.34)),
        Vector((1.0, 0.0, 0.14)),
        Vector((0.28, -0.55, 0.90)),
    ]
    tiles = []
    tmp_tile = out_path + ".tile.png"
    try:
        for dvec in views:
            cam.location = center + dvec.normalized() * dist
            _aim(cam, center)
            scene.render.filepath = tmp_tile
            bpy.ops.render.render(write_still=True)
            im = bpy.data.images.load(tmp_tile, check_existing=False)
            tiles.append(np.array(im.pixels[:], dtype=np.float32).reshape((tile_h, tile_w, 4)))
            bpy.data.images.remove(im)
    finally:
        if os.path.exists(tmp_tile):
            try:
                os.remove(tmp_tile)
            except Exception:
                pass
        if saved_mats:
            for o, mats in saved_mats.items():
                o.data.materials.clear()
                for m in mats:
                    o.data.materials.append(m)
        scene.camera = prev_cam
        bpy.data.objects.remove(cam, do_unlink=True)
        bpy.data.cameras.remove(cam_d, do_unlink=True)

    top = np.concatenate([tiles[0], tiles[1]], axis=1)
    bot = np.concatenate([tiles[2], tiles[3]], axis=1)
    sheet = np.concatenate([bot, top], axis=0)
    img = bpy.data.images.new("ZInspectSheet", width=tile_w * 2, height=tile_h * 2, alpha=False)
    img.pixels[:] = sheet.ravel().tolist()
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 82
    img.save_render(filepath=out_path, scene=scene)
    bpy.data.images.remove(img)
    return {"preview_path": out_path, "mode": mode, "width": tile_w * 2, "height": tile_h * 2, "bytes": os.path.getsize(out_path)}


def render_final(out_path, engine="CYCLES", samples=48, width=1280, height=720):
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    scene = configure_engine(engine=engine, width=width, height=height, samples=samples)
    ext = os.path.splitext(out_path)[1].lower()
    if ext in (".jpg", ".jpeg"):
        scene.render.image_settings.file_format = "JPEG"
        scene.render.image_settings.quality = 92
    else:
        scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    return {
        "render_path": out_path,
        "engine": scene.render.engine,
        "samples": int(samples),
        "width": int(width),
        "height": int(height),
        "bytes": os.path.getsize(out_path) if os.path.exists(out_path) else 0,
    }
