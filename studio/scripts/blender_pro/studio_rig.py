"""
Zulvako v9.9.0 — Studio Lighting, Cyclorama & Multi-Angle Contact Sheet Rig (Blender 5.x safe).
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
            scene.cycles.samples = max(4, min(4096, int(samples)))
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
    world = bpy.data.worlds.get("ZulvakoStudioWorld") or bpy.data.worlds.new("ZulvakoStudioWorld")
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
    elif preset == "automotive":
        configs = [
            ("ZStudio_OverheadStrip", (0.0, -0.15, 1.35), 190.0 * scale_e, (0.97, 0.98, 1.0), radius * 2.8),
            ("ZStudio_SideKey", (1.25, -0.85, 0.55), 130.0 * scale_e, (1.0, 0.96, 0.92), radius * 1.8),
            ("ZStudio_RearRim", (-1.1, 1.05, 0.72), 145.0 * scale_e, (0.72, 0.86, 1.0), radius * 1.6),
        ]
    elif preset == "interior_cinematic":
        configs = [
            ("ZStudio_Ceiling1", (0.0, -0.6, 0.85), 95.0 * scale_e, (0.94, 0.98, 0.90), radius * 1.5),
            ("ZStudio_Ceiling2", (0.0, 0.7, 0.85), 85.0 * scale_e, (0.92, 0.96, 0.88), radius * 1.5),
            ("ZStudio_Bounce", (0.6, -1.0, 0.35), 40.0 * scale_e, (1.0, 0.84, 0.66), radius * 2.2),
        ]
    elif preset == "exterior_daylight":
        configs = [
            ("ZStudio_SunKey", (1.0, -0.9, 1.35), 210.0 * scale_e, (1.0, 0.95, 0.86), radius * 1.2),
            ("ZStudio_SkyFill", (-0.9, -0.6, 1.15), 85.0 * scale_e, (0.76, 0.88, 1.0), radius * 3.0),
            ("ZStudio_BounceRim", (0.2, 1.2, 0.65), 65.0 * scale_e, (0.90, 0.93, 1.0), radius * 2.0),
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


def setup_cyclorama(radius=2.0, z=0.0, curved=True, color=(0.09, 0.11, 0.15, 1.0)):
    """Create a smooth curved L-shaped studio cyclorama sweep grounded at Z=z (no sharp horizon line)."""
    import bmesh
    name = "ZStudio_Cyclorama"
    existing = bpy.data.objects.get(name)
    if existing:
        bpy.data.objects.remove(existing, do_unlink=True)
    size = max(8.0, float(radius) * 10.0)
    if curved:
        hw = size * 0.5
        back_y = max(3.2, float(radius) * 3.6)
        front_y = -max(3.6, float(radius) * 4.2)
        wall_h = max(4.2, float(radius) * 4.5)
        bm = bmesh.new()
        r = max(1.0, min(2.2, float(radius) * 1.4))
        steps = 14
        pts_yz = [(front_y, float(z)), (back_y - r, float(z))]
        for i in range(1, steps + 1):
            ang = (i / float(steps)) * (math.pi * 0.5)
            py = (back_y - r) + math.sin(ang) * r
            pz = float(z) + r - math.cos(ang) * r
            pts_yz.append((py, pz))
        pts_yz.append((back_y, float(z) + wall_h))

        prev_l = prev_r = None
        for py, pz in pts_yz:
            vl = bm.verts.new((-hw, py, pz))
            vr = bm.verts.new((hw, py, pz))
            if prev_l is not None:
                bm.faces.new((prev_l, prev_r, vr, vl))
            prev_l, prev_r = vl, vr
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        floor = bpy.data.objects.new(name, me)
        bpy.context.collection.objects.link(floor)
    else:
        bpy.ops.mesh.primitive_plane_add(size=size, location=(0.0, 0.0, float(z)))
        floor = bpy.context.active_object
        floor.name = name
    mat = bpy.data.materials.new(name="ZStudio_FloorMat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        if bsdf.inputs.get("Base Color"):
            bsdf.inputs["Base Color"].default_value = color
        if bsdf.inputs.get("Roughness"):
            bsdf.inputs["Roughness"].default_value = 0.62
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
    # Fit all world-space bounding corners to the actual render aspect and lens.
    direction = offset.normalized()
    orientation = (-direction).to_track_quat('-Z', 'Y')
    right = orientation @ Vector((1, 0, 0))
    up = orientation @ Vector((0, 1, 0))
    scene = bpy.context.scene
    aspect = max(0.01, scene.render.resolution_x * scene.render.pixel_aspect_x / max(1, scene.render.resolution_y * scene.render.pixel_aspect_y))
    tan_x = 36.0 / (2.0 * max(1.0, float(focal_mm)))
    tan_y = tan_x / aspect
    fit = 0.0
    for x in (mins.x, maxs.x):
        for y in (mins.y, maxs.y):
            for z in (mins.z, maxs.z):
                v = Vector((x, y, z)) - center
                fit = max(fit, v.dot(direction) + max(abs(v.dot(right))/tan_x, abs(v.dot(up))/tan_y))
    dist = max(0.18, fit * max(1.05, 1.12 * float(distance_mult) / 2.6))
    cam.location = center + direction * dist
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


def setup_animated_camera(
    objects=None,
    mode="orbit",
    duration_sec=6.0,
    fps=24,
    lens_mm=28.0,
    height_m=1.65,
    radius_scale=2.2,
):
    """
    Create a smooth, continuous-curve animated camera (no jittery random frame noise):
    - 'orbit': 360-degree studio turntable orbit around the asset.
    - 'push_in': slow cinematic dolly push-in toward the focal hero center.
    - 'walkthrough': gentle first-person glide with subtle sinusoidal step bob & lateral sway.
    """
    import math
    scene = bpy.context.scene
    scene.render.fps = int(fps)
    total_frames = max(24, int(round(float(duration_sec) * int(fps))))
    scene.frame_start = 1
    scene.frame_end = total_frames

    objs = [o for o in (objects or scene.objects) if o and o.type == "MESH"]
    if objs:
        mins = Vector((min(v.x for o in objs for v in (o.matrix_world @ Vector(c) for c in o.bound_box)),
                       min(v.y for o in objs for v in (o.matrix_world @ Vector(c) for c in o.bound_box)),
                       min(v.z for o in objs for v in (o.matrix_world @ Vector(c) for c in o.bound_box))))
        maxs = Vector((max(v.x for o in objs for v in (o.matrix_world @ Vector(c) for c in o.bound_box)),
                       max(v.y for o in objs for v in (o.matrix_world @ Vector(c) for c in o.bound_box)),
                       max(v.z for o in objs for v in (o.matrix_world @ Vector(c) for c in o.bound_box))))
        center = (mins + maxs) * 0.5
        span = max((maxs - mins).length, 1.0)
    else:
        center = Vector((0.0, 0.0, 0.8))
        span = 3.0

    cam_data = bpy.data.cameras.new(name="ZAnimCamData")
    cam_data.lens = float(lens_mm)
    cam = bpy.data.objects.new("ZAnimCam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam

    dist = span * float(radius_scale) * 0.72
    mode_l = str(mode or "orbit").lower()
    keyframes = 9
    for i in range(keyframes):
        t = i / float(keyframes - 1)
        frame = 1 + int(round(t * (total_frames - 1)))
        if mode_l == "push_in":
            d = dist * (1.28 - 0.45 * t)
            loc = center + Vector((d * 0.45, -d, max(0.35, span * 0.25 * (1.0 - 0.3 * t))))
        elif mode_l == "walkthrough":
            y_pos = center.y - dist * (1.15 - 1.55 * t)
            sway_x = math.sin(t * math.pi * 4.0) * 0.06
            bob_z = math.sin(t * math.pi * 8.0) * 0.028
            loc = Vector((center.x + sway_x, y_pos, max(float(height_m) * 0.55, center.z) + bob_z))
        else:
            ang = t * math.pi * 2.0 - math.pi * 0.5
            loc = Vector((
                center.x + math.cos(ang) * dist,
                center.y + math.sin(ang) * dist,
                center.z + span * 0.28,
            ))
        cam.location = loc
        _aim_object(cam, center)
        cam.keyframe_insert(data_path="location", frame=frame)
        cam.keyframe_insert(data_path="rotation_euler", frame=frame)

    if cam.animation_data and cam.animation_data.action and hasattr(cam.animation_data.action, "fcurves"):
        for fc in cam.animation_data.action.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = "BEZIER"

    return {
        "camera_name": cam.name,
        "mode": mode_l,
        "frame_start": 1,
        "frame_end": total_frames,
        "fps": int(fps),
        "lens_mm": float(lens_mm),
    }


def render_side_by_side_comparison(
    ref_objects,
    recon_objects,
    out_path,
    width=1024,
    height=512,
):
    """
    Render a side-by-side comparison sheet (LEFT: reference, RIGHT: reconstruction)
    matching framing and camera elevation so silhouette/proportion deltas are immediately visible.
    """
    import numpy as np
    scene = bpy.context.scene
    tile_w = max(256, int(width) // 2)
    tile_h = max(256, int(height))
    scene.render.resolution_x = tile_w
    scene.render.resolution_y = tile_h
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"

    def _bounds(objs):
        if not objs:
            return Vector((0, 0, 0.5)), 2.0
        pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
        mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
        mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        return (mn + mx) * 0.5, max((mx - mn).length, 0.5)

    def _capture_set(visible_set, hidden_set, suffix):
        prev_vis = {o: o.hide_render for o in list(visible_set) + list(hidden_set)}
        for o in visible_set:
            o.hide_render = False
        for o in hidden_set:
            o.hide_render = True
        center, span = _bounds(visible_set)
        cam_data = bpy.data.cameras.new(f"ZCompCam_{suffix}")
        cam_data.lens = 50.0
        cam = bpy.data.objects.new(f"ZCompCam_{suffix}", cam_data)
        scene.collection.objects.link(cam)
        scene.camera = cam
        dist = span * 1.65
        cam.location = center + Vector((0.38, -1.0, 0.18)).normalized() * dist
        _aim_object(cam, center)
        tmp = f"{out_path}.{suffix}.png"
        try:
            scene.render.filepath = tmp
            bpy.ops.render.render(write_still=True)
            im = bpy.data.images.load(tmp, check_existing=False)
            px = np.array(im.pixels[:], dtype=np.float32).reshape((tile_h, tile_w, 4))
            bpy.data.images.remove(im)
            return px
        finally:
            if os.path.exists(tmp):
                try:
                    os.remove(tmp)
                except Exception:
                    pass
            bpy.data.objects.remove(cam, do_unlink=True)
            bpy.data.cameras.remove(cam_data, do_unlink=True)
            for o, v in prev_vis.items():
                o.hide_render = v

    left_px = _capture_set(list(ref_objects or []), list(recon_objects or []), "ref")
    right_px = _capture_set(list(recon_objects or []), list(ref_objects or []), "recon")
    sheet = np.concatenate([left_px, right_px], axis=1)
    img = bpy.data.images.new("ZCompareSheet", width=tile_w * 2, height=tile_h, alpha=False)
    img.pixels[:] = sheet.ravel().tolist()
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 85
    img.save_render(filepath=out_path, scene=scene)
    bpy.data.images.remove(img)
    return {
        "comparison_path": out_path,
        "width": tile_w * 2,
        "height": tile_h,
        "bytes": os.path.getsize(out_path),
    }


def render_final_agx(
    out_path,
    engine="CYCLES",
    samples=64,
    width=1280,
    height=720,
):
    """
    Final studio render using AgX color management and OpenImageDenoise (when Cycles).
    """
    scene = bpy.context.scene
    eng = str(engine or "CYCLES").upper()
    setup_render_engine(engine=eng, samples=max(8, min(512, int(samples))), res_x=int(width), res_y=int(height))
    try:
        scene.view_settings.view_transform = "AgX"
    except Exception:
        try:
            scene.view_settings.view_transform = "Filmic"
        except Exception:
            pass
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

