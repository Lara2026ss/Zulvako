"""
Zalvryx Plus v9.9.0 — Studio Lighting, Cyclorama & Multi-Angle Contact Sheet Rig (Blender 5.x safe).
Lightweight EEVEE/Workbench defaults tuned for 16 GB RAM hosts (~9.7 GB usable).
"""

import math
import os
import bpy
import numpy as np
from mathutils import Vector
from .bmesh_toolkit import world_bbox, ensure_smooth_shading


def _aim_object(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def setup_eevee_lightweight(scene, width=280, height=280, samples=4, use_workbench=False):
    if use_workbench:
        scene.render.engine = "BLENDER_WORKBENCH"
    else:
        scene.render.engine = "BLENDER_EEVEE"
        if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = max(1, min(32, int(samples)))
    scene.render.resolution_x = max(64, int(width))
    scene.render.resolution_y = max(64, int(height))
    scene.render.resolution_percentage = 100
    try:
        scene.view_settings.view_transform = "AgX"
    except Exception:
        pass
    return scene


def setup_render_engine(scene, engine="EEVEE", width=320, height=320, samples=12, denoise=True):
    """Configure EEVEE Next (fast preview) or Cycles CPU with Denoising (optional final HD render)."""
    eng = str(engine or "EEVEE").upper()
    if eng == "CYCLES":
        scene.render.engine = "CYCLES"
        if hasattr(scene, "cycles"):
            scene.cycles.device = "CPU"
            scene.cycles.samples = max(4, min(64, int(samples)))
            if hasattr(scene.cycles, "use_denoising"):
                scene.cycles.use_denoising = bool(denoise)
    elif eng == "WORKBENCH":
        setup_eevee_lightweight(scene, width=width, height=height, samples=samples, use_workbench=True)
    else:
        setup_eevee_lightweight(scene, width=width, height=height, samples=samples, use_workbench=False)
    scene.render.resolution_x = max(64, int(width))
    scene.render.resolution_y = max(64, int(height))
    scene.render.resolution_percentage = 100
    return scene


def setup_world(scene, color=(0.07, 0.08, 0.11, 1.0), strength=0.85):
    world = bpy.data.worlds.get("ZalvryxStudioWorld") or bpy.data.worlds.new("ZalvryxStudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = color
        bg.inputs[1].default_value = float(strength)
    return world


def setup_three_point_lighting(target=(0.0, 0.0, 0.5), radius=1.0, preset="studio"):
    """Create Key, Fill, and Rim AREA lights scaled to object radius."""
    target = Vector(target)
    dist = max(1.8, float(radius) * 3.2)
    scale_e = max(1.0, float(radius) * float(radius))

    for o in list(bpy.data.objects):
        if o.type == "LIGHT" and o.name.startswith("ZStudio_"):
            bpy.data.objects.remove(o, do_unlink=True)

    if preset == "dramatic":
        configs = [
            ("ZStudio_Key", (0.95, -0.75, 1.05), 140.0 * scale_e, (1.0, 0.94, 0.86), radius * 1.4),
            ("ZStudio_Fill", (-1.1, -0.5, 0.45), 28.0 * scale_e, (0.72, 0.82, 1.0), radius * 2.2),
            ("ZStudio_Rim", (-0.3, 1.1, 0.9), 110.0 * scale_e, (0.68, 0.84, 1.0), radius * 1.2),
        ]
    else:
        configs = [
            ("ZStudio_Key", (0.85, -0.95, 1.15), 120.0 * scale_e, (1.0, 0.96, 0.91), radius * 1.8),
            ("ZStudio_Fill", (-1.05, -0.65, 0.65), 55.0 * scale_e, (0.82, 0.89, 1.0), radius * 2.6),
            ("ZStudio_Rim", (0.15, 1.15, 0.95), 95.0 * scale_e, (0.80, 0.90, 1.0), radius * 1.6),
        ]

    created = []
    for name, dir_vec, energy, col, size in configs:
        ld = bpy.data.lights.new(name=name, type="AREA")
        ld.energy = float(energy)
        ld.color = col
        ld.size = max(0.35, float(size))
        lo = bpy.data.objects.new(name=name, object_data=ld)
        lo.location = target + Vector(dir_vec).normalized() * dist
        _aim_object(lo, target)
        bpy.context.collection.objects.link(lo)
        created.append(lo)
    return created


def setup_cyclorama(radius=2.0, z=0.0):
    """Create a subtle matte cyclorama studio floor grounded at Z=z."""
    name = "ZStudio_Cyclorama"
    existing = bpy.data.objects.get(name)
    if existing:
        bpy.data.objects.remove(existing, do_unlink=True)
    size = max(8.0, float(radius) * 10.0)
    bpy.ops.mesh.primitive_plane_add(size=size, location=(0.0, 0.0, float(z)))
    floor = bpy.context.active_object
    floor.name = name
    mat = bpy.data.materials.new(name="ZStudio_FloorMat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        if bsdf.inputs.get("Base Color"):
            bsdf.inputs["Base Color"].default_value = (0.12, 0.13, 0.16, 1.0)
        if bsdf.inputs.get("Roughness"):
            bsdf.inputs["Roughness"].default_value = 0.72
    floor.data.materials.append(mat)
    ensure_smooth_shading(floor)
    return floor


def auto_frame_camera(objs, azimuth_deg=35.0, elevation_deg=22.0, distance_mult=2.6, focal_mm=50.0, dof_fstop=None, name="ZStudio_Cam"):
    mins, maxs = world_bbox(objs)
    center = (mins + maxs) * 0.5
    radius = max(0.18, (maxs - mins).length * 0.5)
    dist = radius * float(distance_mult)

    az = math.radians(float(azimuth_deg))
    el = math.radians(float(elevation_deg))
    offset = Vector((
        math.sin(az) * math.cos(el),
        -math.cos(az) * math.cos(el),
        math.sin(el),
    )) * dist

    cam_data = bpy.data.cameras.get(name) or bpy.data.cameras.new(name)
    cam_data.lens = float(focal_mm)
    if dof_fstop is not None and hasattr(cam_data, "dof"):
        cam_data.dof.use_dof = True
        cam_data.dof.focus_distance = dist
        cam_data.dof.aperture_fstop = max(1.2, float(dof_fstop))
    cam = bpy.data.objects.get(name) or bpy.data.objects.new(name, cam_data)
    if cam.name not in bpy.context.collection.objects:
        bpy.context.collection.objects.link(cam)
    cam.location = center + offset
    _aim_object(cam, center)
    bpy.context.scene.camera = cam
    return cam, center, radius


def render_hero_still(objs, out_path, engine="EEVEE", width=512, height=512, samples=16, dof_fstop=None):
    """Render a high-detail 3/4 hero still using EEVEE Next or Cycles CPU with Denoising."""
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    scene = bpy.context.scene
    setup_render_engine(scene, engine=engine, width=width, height=height, samples=samples, denoise=True)
    auto_frame_camera(objs, azimuth_deg=36.0, elevation_deg=24.0, distance_mult=2.55, focal_mm=55.0, dof_fstop=dof_fstop)
    ext = os.path.splitext(out_path)[1].lower()
    scene.render.image_settings.file_format = "PNG" if ext == ".png" else "JPEG"
    if ext != ".png":
        scene.render.image_settings.quality = 88
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    return {"hero_path": out_path, "width": width, "height": height, "engine": scene.render.engine, "bytes": os.path.getsize(out_path)}


def render_contact_sheet_2x2(objs, out_path, tile_w=280, tile_h=280, use_workbench=False, samples=4):
    """Render 4 views (front, three_quarter_hero, side, top_detail) into a single JPEG contact sheet."""
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    scene = bpy.context.scene
    setup_eevee_lightweight(scene, width=tile_w, height=tile_h, samples=samples, use_workbench=use_workbench)
    scene.render.image_settings.file_format = "PNG"

    mins, maxs = world_bbox(objs)
    center = (mins + maxs) * 0.5
    radius = max(0.20, (maxs - mins).length * 0.5)
    dist = radius * 2.75

    cam_data = bpy.data.cameras.new("ZSheetCam")
    cam_data.lens = 50.0
    cam = bpy.data.objects.new("ZSheetCam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    views = [
        ("front", Vector((0.0, -1.0, 0.14))),
        ("three_quarter_hero", Vector((0.78, -0.78, 0.36))),
        ("side", Vector((1.0, -0.05, 0.18))),
        ("top_detail", Vector((0.35, -0.55, 0.92))),
    ]
    tiles = []
    tmp_tile = out_path + ".tile.png"
    try:
        for _, dvec in views:
            cam.location = center + dvec.normalized() * dist
            _aim_object(cam, center)
            scene.render.filepath = tmp_tile
            bpy.ops.render.render(write_still=True)
            im = bpy.data.images.load(tmp_tile, check_existing=False)
            px = np.array(im.pixels[:], dtype=np.float32).reshape((tile_h, tile_w, 4))
            tiles.append(px)
            bpy.data.images.remove(im)
    finally:
        if os.path.exists(tmp_tile):
            try:
                os.remove(tmp_tile)
            except Exception:
                pass
        bpy.data.objects.remove(cam, do_unlink=True)
        bpy.data.cameras.remove(cam_data, do_unlink=True)

    top = np.concatenate([tiles[0], tiles[1]], axis=1)
    bot = np.concatenate([tiles[2], tiles[3]], axis=1)
    sheet = np.concatenate([bot, top], axis=0)
    sheet_img = bpy.data.images.new("ZContactSheet", width=tile_w * 2, height=tile_h * 2, alpha=False)
    sheet_img.pixels[:] = sheet.ravel().tolist()
    sheet_img.file_format = "JPEG"
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 80
    sheet_img.save_render(filepath=out_path, scene=scene)
    bpy.data.images.remove(sheet_img)
    return {
        "preview_path": out_path,
        "width": tile_w * 2,
        "height": tile_h * 2,
        "bytes": os.path.getsize(out_path),
        "views": [v[0] for v in views],
    }
