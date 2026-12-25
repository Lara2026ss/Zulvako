"""
Sets, Lookdev, and missing BlenderStudio scene/camera/render handlers (Blender 4.1+ / 5.x safe).
"""

import math
import os
import bpy
from mathutils import Vector


def _hex_to_rgba(value, fallback=(0.8, 0.8, 0.8, 1.0)):
    if isinstance(value, (list, tuple)):
        if len(value) == 3:
            return (float(value[0]), float(value[1]), float(value[2]), 1.0)
        if len(value) >= 4:
            return (float(value[0]), float(value[1]), float(value[2]), float(value[3]))
    if isinstance(value, str):
        s = value.strip().lstrip("#")
        if len(s) == 6:
            return (int(s[0:2], 16) / 255.0, int(s[2:4], 16) / 255.0, int(s[4:6], 16) / 255.0, 1.0)
    return fallback


def _get_or_create_mat(name, color=(0.5, 0.5, 0.5, 1.0), metallic=0.0, roughness=0.45, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    if bsdf.inputs.get("Base Color"):
        bsdf.inputs["Base Color"].default_value = _hex_to_rgba(color)
    if bsdf.inputs.get("Metallic"):
        bsdf.inputs["Metallic"].default_value = float(metallic)
    if bsdf.inputs.get("Roughness"):
        bsdf.inputs["Roughness"].default_value = float(roughness)
    if emission is not None and bsdf.inputs.get("Emission Color"):
        bsdf.inputs["Emission Color"].default_value = _hex_to_rgba(emission)
    if bsdf.inputs.get("Emission Strength"):
        bsdf.inputs["Emission Strength"].default_value = float(emission_strength)
    return mat


def _ensure_collection(name):
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    return col


def _link_obj(obj, col_name=None):
    target_col = _ensure_collection(col_name) if col_name else bpy.context.scene.collection
    if obj.name not in target_col.objects:
        target_col.objects.link(obj)
    for c in list(obj.users_collection):
        if c != target_col:
            c.objects.unlink(obj)
    return obj


def _smooth(obj):
    if obj and obj.type == "MESH" and obj.data and len(obj.data.polygons) > 0:
        obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
        obj.data.update()
    return obj


def _aim(obj, target):
    d = Vector(target) - obj.location
    if d.length > 1e-6:
        obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def _create_box(name, size=(1, 1, 1), location=(0, 0, 0), bevel=0.015, mat=None, col=None):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (size[0], size[1], size[2])
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        b = obj.modifiers.new("Bevel", "BEVEL")
        b.width = min(float(bevel), min(size) * 0.22)
        b.segments = 2
        b.use_clamp_overlap = True
    _smooth(obj)
    if mat:
        obj.data.materials.append(mat)
    if col:
        _link_obj(obj, col)
    return obj


def build_pc_desk_set(params):
    loc = Vector(params.get("location") or [0.0, 0.0, 0.0])
    col = "ZSet_Desk"
    wood = _get_or_create_mat("Desk_Wood", "#4A3222", metallic=0.0, roughness=0.45)
    metal = _get_or_create_mat("Desk_Metal", "#242832", metallic=0.88, roughness=0.28)
    screen_mat = _get_or_create_mat("Mon_Screen_Mat", "#0D1524", metallic=0.0, roughness=0.14, emission="#1E3A5F", emission_strength=0.6)

    top = _create_box("Desk_Top", (1.6, 0.78, 0.045), loc + Vector((0, 0, 0.74)), 0.008, wood, col)
    legs = []
    for sx in (-0.72, 0.72):
        for sy in (-0.32, 0.32):
            legs.append(_create_box(f"Desk_Leg_{sx:+.1f}_{sy:+.1f}", (0.045, 0.045, 0.72), loc + Vector((sx, sy, 0.36)), 0.004, metal, col))

    stand = _create_box("Mon_Stand", (0.20, 0.16, 0.02), loc + Vector((0, 0.18, 0.77)), 0.005, metal, col)
    neck = _create_box("Mon_Neck", (0.05, 0.04, 0.24), loc + Vector((0, 0.22, 0.89)), 0.004, metal, col)
    bezel = _create_box("Mon_Body", (0.76, 0.03, 0.44), loc + Vector((0, 0.18, 1.07)), 0.008, metal, col)

    bpy.ops.mesh.primitive_plane_add(size=1.0, location=loc + Vector((0, 0.162, 1.07)), rotation=(math.pi * 0.5, 0, 0))
    screen = bpy.context.active_object
    screen.name = "Mon_Screen"
    screen.scale = (0.72, 0.40, 1.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if not screen.data.uv_layers:
        screen.data.uv_layers.new(name="UVMap")
    screen.data.materials.append(screen_mat)
    _link_obj(screen, col)

    kb = _create_box("Desk_Keyboard", (0.42, 0.14, 0.018), loc + Vector((0, -0.14, 0.772)), 0.004, metal, col)
    return {"ok": True, "collection": col, "objects": [o.name for o in [top, stand, neck, bezel, screen, kb, *legs]], "screenObject": screen.name}


def build_room(params):
    preset = str(params.get("preset") or "dev_room_night").lower()
    col = "ZSet_Room"
    palettes = {
        "dev_room_night": ("#1C2029", "#242A36", "#38BDF8"),
        "bedroom": ("#2C2A35", "#3A343E", "#FBBF24"),
        "studio_cyclorama": ("#22252C", "#181B21", "#E2E8F0"),
        "office": ("#D8DCE2", "#6C727E", "#FFFFFF"),
        "neon_city": ("#12131F", "#1B1E30", "#EC4899"),
        "metro_carriage": ("#D9D2B8", "#34373D", "#E6F4E6"),
    }
    wall_hex, floor_hex, neon_hex = palettes.get(preset, palettes["dev_room_night"])
    w_mat = _get_or_create_mat(f"Room_Wall_{preset}", wall_hex, roughness=0.72)
    f_mat = _get_or_create_mat(f"Room_Floor_{preset}", floor_hex, roughness=0.48)
    n_mat = _get_or_create_mat(f"Room_Neon_{preset}", neon_hex, emission=neon_hex, emission_strength=4.5)

    floor = _create_box("Room_Floor", (6.0, 5.0, 0.08), (0, 0, -0.04), 0.005, f_mat, col)
    back = _create_box("Room_BackWall", (6.0, 0.12, 3.2), (0, 2.5, 1.56), 0.005, w_mat, col)
    left = _create_box("Room_LeftWall", (0.12, 5.0, 3.2), (-3.0, 0, 1.56), 0.005, w_mat, col)
    right = _create_box("Room_RightWall", (0.12, 5.0, 3.2), (3.0, 0, 1.56), 0.005, w_mat, col)
    neon = _create_box("Room_NeonStrip", (4.8, 0.04, 0.04), (0, 2.42, 2.65), 0.004, n_mat, col)
    return {"ok": True, "preset": preset, "collection": col, "objects": [floor.name, back.name, left.name, right.name, neon.name]}


def build_backdrop(params):
    col_hex = params.get("color") or "#1B1E28"
    loc = Vector(params.get("location") or [0.0, 0.0, 0.0])
    mat = _get_or_create_mat("ZSet_BackdropMat", col_hex, roughness=0.78)
    obj = _create_box("ZSet_BackdropFloor", (10.0, 10.0, 0.04), loc + Vector((0, 0, -0.02)), 0.005, mat, "ZSet_Backdrop")
    wall = _create_box("ZSet_BackdropWall", (10.0, 0.08, 6.0), loc + Vector((0, 4.5, 2.98)), 0.005, mat, "ZSet_Backdrop")
    return {"ok": True, "objects": [obj.name, wall.name], "color": col_hex}


def lighting_mood(params):
    mood = str(params.get("mood") or "tech").lower()
    moods = {
        "cozy": (((1.0, 0.84, 0.64), 160), ((0.9, 0.78, 0.65), 55), ((1.0, 0.9, 0.7), 90)),
        "tense": (((0.95, 0.35, 0.25), 140), ((0.35, 0.45, 0.85), 40), ((1.0, 0.2, 0.2), 120)),
        "neon": (((0.22, 0.82, 1.0), 170), ((0.95, 0.22, 0.75), 110), ((0.55, 0.35, 1.0), 140)),
        "comedic": (((1.0, 0.97, 0.9), 210), ((0.9, 0.95, 1.0), 110), ((1.0, 0.95, 0.85), 120)),
        "tech": (((0.92, 0.96, 1.0), 180), ((0.45, 0.65, 1.0), 75), ((0.2, 0.9, 1.0), 130)),
    }
    key_cfg, fill_cfg, rim_cfg = moods.get(mood, moods["tech"])
    col = _ensure_collection("ZSet_Lights")
    for o in list(bpy.data.objects):
        if o.type == "LIGHT" and o.name.startswith("ZMood_"):
            bpy.data.objects.remove(o, do_unlink=True)
    specs = [
        ("ZMood_Key", (2.4, -2.8, 3.2), key_cfg[0], key_cfg[1], 2.2),
        ("ZMood_Fill", (-2.6, -2.0, 1.8), fill_cfg[0], fill_cfg[1], 2.8),
        ("ZMood_Rim", (0.2, 2.8, 2.6), rim_cfg[0], rim_cfg[1], 1.8),
    ]
    created = []
    for name, loc, color, energy, size in specs:
        ld = bpy.data.lights.new(name=name, type="AREA")
        ld.color = color
        ld.energy = float(energy)
        ld.size = float(size)
        lo = bpy.data.objects.new(name=name, object_data=ld)
        lo.location = loc
        _aim(lo, (0, 0, 1.0))
        col.objects.link(lo)
        created.append(lo.name)
    return {"ok": True, "mood": mood, "lights": created}


def camera_rig(params):
    width = int(params.get("width") or 1080)
    height = int(params.get("height") or 1920)
    fps = int(params.get("fps") or 30)
    scene = bpy.context.scene
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.fps = fps
    col = _ensure_collection("ZSet_Cameras")
    defs = [
        ("Cam_Human", (0.6, -2.5, 1.35), (0.0, 0.0, 1.25), 42.0),
        ("Cam_Gemini", (-0.8, -1.8, 1.55), (0.4, 0.0, 1.5), 45.0),
        ("Cam_Screen", (0.0, -1.25, 1.08), (0.0, 0.18, 1.07), 50.0),
        ("Cam_Wide", (2.6, -4.0, 2.1), (0.0, 0.2, 1.0), 32.0),
    ]
    names = []
    for name, loc, target, lens in defs:
        cd = bpy.data.cameras.get(name) or bpy.data.cameras.new(name)
        cd.lens = lens
        co = bpy.data.objects.get(name) or bpy.data.objects.new(name, cd)
        co.location = loc
        _aim(co, target)
        _link_obj(co, col.name)
        names.append(co.name)
    scene.camera = bpy.data.objects.get("Cam_Wide")
    return {"ok": True, "cameras": names, "resolution": [width, height], "fps": fps}


def render_look(params):
    preset = str(params.get("preset") or "disney_soft").lower()
    scene = bpy.context.scene
    try:
        scene.view_settings.view_transform = "Standard" if preset == "clean_toon" else "AgX"
    except Exception:
        pass
    exp_map = {"disney_soft": 0.1, "clean_toon": 0.0, "neon_night": -0.2, "comedic_bright": 0.35}
    scene.view_settings.exposure = float(params.get("exposure") if params.get("exposure") is not None else exp_map.get(preset, 0.0))
    scene.view_settings.gamma = float(params.get("gamma") if params.get("gamma") is not None else 1.0)
    return {"ok": True, "preset": preset, "view_transform": scene.view_settings.view_transform, "exposure": scene.view_settings.exposure}


def toon_shading(params):
    names = params.get("objects") or []
    thick = float(params.get("outlineThickness") or 0.008)
    outline_mat = _get_or_create_mat("ZToon_Outline", (0.02, 0.02, 0.03, 1.0), roughness=1.0)
    outline_mat.use_backface_culling = True
    targets = [bpy.data.objects.get(n) for n in names] if names else [o for o in bpy.data.objects if o.type == "MESH"]
    applied = []
    for o in targets:
        if not o or o.type != "MESH":
            continue
        if outline_mat.name not in [m.name for m in o.data.materials if m]:
            o.data.materials.append(outline_mat)
        mod = o.modifiers.get("ZToon_Outline") or o.modifiers.new("ZToon_Outline", "SOLIDIFY")
        mod.thickness = thick
        mod.offset = 1.0
        mod.use_flip_normals = True
        mod.material_offset = max(0, len(o.data.materials) - 1)
        applied.append(o.name)
    return {"ok": True, "objects": applied, "outlineThickness": thick}


def compositor_fx(params):
    bloom = float(params.get("bloom") or 0.25)
    scene = bpy.context.scene
    if hasattr(scene, "use_nodes"):
        scene.use_nodes = True
    nt = getattr(scene, "node_tree", None)
    if nt is None:
        return {"ok": True, "applied": False, "note": "Compositor node_tree unavailable in this Blender 5.x context."}
    glare = nt.nodes.get("ZGlare") or nt.nodes.new("CompositorNodeGlare")
    glare.name = "ZGlare"
    if hasattr(glare, "glare_type"):
        glare.glare_type = "FOG_GLOW"
    if hasattr(glare, "mix"):
        glare.mix = max(-1.0, min(1.0, bloom - 0.5))
    return {"ok": True, "applied": True, "bloom": bloom}


def render_preset(params):
    preset = str(params.get("preset") or "preview").lower()
    presets = {
        "draft": (640, 360, 8, 24),
        "preview": (960, 540, 12, 30),
        "final": (1920, 1080, 64, 30),
        "tiktok_1080x1920": (1080, 1920, 24, 30),
        "youtube_1920x1080": (1920, 1080, 32, 30),
    }
    w, h, s, fps = presets.get(preset, presets["preview"])
    scene = bpy.context.scene
    scene.render.resolution_x = w
    scene.render.resolution_y = h
    scene.render.fps = fps
    eng = str(params.get("engine") or "BLENDER_EEVEE").upper()
    scene.render.engine = eng
    samples = int(params.get("samples") or s)
    if eng == "CYCLES" and hasattr(scene, "cycles"):
        scene.cycles.samples = samples
    elif hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = samples
    return {"ok": True, "preset": preset, "engine": eng, "resolution": [w, h], "samples": samples, "fps": fps}


def world_sky(params):
    color = _hex_to_rgba(params.get("color") or "#0E1320")
    strength = float(params.get("strength") if params.get("strength") is not None else 0.8)
    scene = bpy.context.scene
    world = scene.world or bpy.data.worlds.new("ZulvakoWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = color
        bg.inputs[1].default_value = strength
    return {"ok": True, "color": list(color), "strength": strength}


def preview_render(params):
    out_path = os.path.abspath(params.get("outputPath") or os.path.join(os.path.expanduser("~"), "zulvako_preview.png"))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    scene = bpy.context.scene
    if params.get("frame") is not None:
        scene.frame_set(int(params["frame"]))
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    return {"ok": True, "outputPath": out_path, "bytes": os.path.getsize(out_path)}


def setup_tiktok_scene(params):
    r1 = build_room({"preset": params.get("roomPreset") or "dev_room_night"})
    r2 = build_pc_desk_set({})
    r3 = lighting_mood({"mood": params.get("mood") or "tech"})
    r4 = camera_rig({"width": 1080, "height": 1920, "fps": int(params.get("fps") or 30)})
    return {"ok": True, "room": r1, "desk": r2, "lights": r3, "cameras": r4}


def set_performance_mode(params):
    mode = str(params.get("mode") or "balanced").lower()
    scene = bpy.context.scene
    if mode == "fast":
        scene.render.resolution_percentage = 50
        if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = 4
    elif mode == "quality":
        scene.render.resolution_percentage = 100
        if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = 32
    else:
        scene.render.resolution_percentage = 75
        if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = 12
    return {"ok": True, "mode": mode, "resolution_percentage": scene.render.resolution_percentage}


def set_monitor_screen_texture(params):
    obj_name = params.get("object") or "Mon_Screen"
    img_path = params.get("imagePath") or params.get("path")
    obj = bpy.data.objects.get(obj_name)
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Monitor object not found: {obj_name}"}
    if not img_path or not os.path.exists(img_path):
        return {"ok": False, "error": f"Image not found: {img_path}"}
    img = bpy.data.images.load(os.path.abspath(img_path), check_existing=True)
    mat = _get_or_create_mat(f"{obj.name}_ScreenTexMat", (1, 1, 1, 1), roughness=0.12)
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if bsdf.inputs.get("Emission Color"):
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    if bsdf.inputs.get("Emission Strength"):
        bsdf.inputs["Emission Strength"].default_value = float(params.get("emissionStrength", 1.2))
    if len(obj.data.materials) == 0:
        obj.data.materials.append(mat)
    else:
        obj.data.materials[0] = mat
    return {"ok": True, "object": obj.name, "imagePath": os.path.abspath(img_path)}


def animate_camera_zoom(params):
    cam = bpy.data.objects.get(params.get("camera") or "") or bpy.context.scene.camera
    if not cam or cam.type != "CAMERA":
        return {"ok": False, "error": "No camera found"}
    fs = int(params.get("frameStart") or 1)
    fe = int(params.get("frameEnd") or 60)
    lens_from = float(params.get("fromLens") or cam.data.lens)
    lens_to = float(params.get("toLens") or (lens_from * 1.45))
    cam.data.lens = lens_from
    cam.data.keyframe_insert(data_path="lens", frame=fs)
    cam.data.lens = lens_to
    cam.data.keyframe_insert(data_path="lens", frame=fe)
    return {"ok": True, "camera": cam.name, "frameStart": fs, "frameEnd": fe, "fromLens": lens_from, "toLens": lens_to}


def render_camera_shots(params):
    out_dir = os.path.abspath(params.get("outputDir") or os.path.join(os.path.expanduser("~"), "zulvako_shots"))
    os.makedirs(out_dir, exist_ok=True)
    cams = params.get("cameras") or [o.name for o in bpy.data.objects if o.type == "CAMERA"]
    scene = bpy.context.scene
    rendered = []
    for name in cams:
        cam = bpy.data.objects.get(name)
        if not cam or cam.type != "CAMERA":
            continue
        scene.camera = cam
        out = os.path.join(out_dir, f"{name}.png")
        scene.render.filepath = out
        bpy.ops.render.render(write_still=True)
        rendered.append(out)
    return {"ok": True, "rendered": rendered, "count": len(rendered)}


def manage_shape_keys(params):
    obj = bpy.data.objects.get(params.get("object") or "")
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Object not found: {params.get('object')}"}
    op = str(params.get("op") or "list").lower()
    if op == "create":
        if not obj.data.shape_keys:
            obj.shape_key_add(name="Basis")
        name = str(params.get("name") or "Key1")
        kb = obj.data.shape_keys.key_blocks.get(name) or obj.shape_key_add(name=name)
        return {"ok": True, "object": obj.name, "shapeKey": kb.name}
    if op == "set":
        if not obj.data.shape_keys:
            return {"ok": False, "error": "Object has no shape keys"}
        name = str(params.get("name") or "")
        kb = obj.data.shape_keys.key_blocks.get(name)
        if not kb:
            return {"ok": False, "error": f"Shape key not found: {name}"}
        kb.value = float(params.get("value") or 0.0)
        if params.get("frame") is not None:
            kb.keyframe_insert(data_path="value", frame=int(params["frame"]))
        return {"ok": True, "object": obj.name, "shapeKey": kb.name, "value": kb.value}
    keys = [kb.name for kb in obj.data.shape_keys.key_blocks] if obj.data.shape_keys else []
    return {"ok": True, "object": obj.name, "shapeKeys": keys}


HANDLERS = {
    "build_pc_desk_set": build_pc_desk_set,
    "build_room": build_room,
    "build_backdrop": build_backdrop,
    "lighting_mood": lighting_mood,
    "camera_rig": camera_rig,
    "render_look": render_look,
    "toon_shading": toon_shading,
    "compositor_fx": compositor_fx,
    "render_preset": render_preset,
    "world_sky": world_sky,
    "preview_render": preview_render,
    "setup_tiktok_scene": setup_tiktok_scene,
    "set_performance_mode": set_performance_mode,
    "set_monitor_screen_texture": set_monitor_screen_texture,
    "animate_camera_zoom": animate_camera_zoom,
    "render_camera_shots": render_camera_shots,
    "manage_shape_keys": manage_shape_keys,
}
