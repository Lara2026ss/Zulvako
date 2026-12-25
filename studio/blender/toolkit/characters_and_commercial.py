"""
Characters and Commercial3D handlers for Zulvako Blender Daemon (Blender 4.1+ / 5.x safe).
"""

import math
import os
import sys
import bpy
from mathutils import Vector

from .scene_and_lookdev import _create_box, _ensure_collection, _get_or_create_mat, _hex_to_rgba, _link_obj, _smooth


def _set_mat_color(mat, color_hex):
    if not mat or not mat.use_nodes:
        return
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf and bsdf.inputs.get("Base Color"):
        bsdf.inputs["Base Color"].default_value = _hex_to_rgba(color_hex)


def _attach_shape_keys(obj, key_names):
    if not obj or obj.type != "MESH":
        return []
    if not obj.data.shape_keys:
        obj.shape_key_add(name="Basis")
    existing = set(obj.data.shape_keys.key_blocks.keys())
    added = []
    for k in key_names:
        if k not in existing:
            kb = obj.shape_key_add(name=k)
            for v in kb.data:
                if "Blink" in k or "Sleepy" in k or "Squint" in k:
                    v.co.z *= 0.25
                elif "Wide" in k or "Surprised" in k:
                    v.co.z *= 1.35
                elif "V_A" in k or "Shock" in k:
                    v.co.z *= 1.8
                elif "V_O" in k or "V_U" in k:
                    v.co.x *= 0.65
                    v.co.z *= 1.4
                elif "V_E" in k or "V_I" in k or "Smile" in k:
                    v.co.x *= 1.3
                elif "V_MBP" in k or "V_FV" in k:
                    v.co.z *= 0.2
                elif "Angry" in k or "Frown" in k:
                    v.co.z -= 0.004 if v.co.x > 0 else 0.0
            added.append(k)
    return added


def _create_organic_form(name, size, location, bevel, mat, col):
    """Editable rounded forms for stylized anatomy; props retain hard-surface boxes."""
    scripts = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "scripts"))
    if scripts not in sys.path:
        sys.path.insert(0, scripts)
    from blender_pro.organic_shapes import superellipsoid
    obj = superellipsoid(name, size, location=location, exponent=0.72, taper=0.08,
                         segments=40, rings=20, subdiv=1)
    obj.data.materials.append(mat)
    return _link_obj(obj, col)


def build_human(params):
    ch = str(params.get("character") or "Human")
    loc = Vector(params.get("location") or [0.0, 0.0, 0.0])
    sc = float(params.get("scale") or 1.0)
    col = f"ZChar_{ch}"

    skin = _get_or_create_mat(f"{ch}_SkinMat", params.get("skinColor") or "#F1C2A3", roughness=0.58)
    outfit = _get_or_create_mat(f"{ch}_OutfitMat", params.get("outfitColor") or "#2563EB", roughness=0.65)
    pants = _get_or_create_mat(f"{ch}_PantsMat", params.get("pantsColor") or "#1E293B", roughness=0.72)
    hair = _get_or_create_mat(f"{ch}_HairMat", params.get("hairColor") or "#271C19", roughness=0.62)
    eye_m = _get_or_create_mat(f"{ch}_EyeMat", "#0F172A", roughness=0.08)
    spec_m = _get_or_create_mat(f"{ch}_EyeSpecMat", "#FFFFFF", emission="#FFFFFF", emission_strength=2.0)
    mouth_m = _get_or_create_mat(f"{ch}_MouthMat", "#450A0A", roughness=0.45)

    def _pivot(name, pos):
        e = bpy.data.objects.new(name, None)
        e.location = loc + Vector(pos) * sc
        _link_obj(e, col)
        return e

    root = _pivot(f"{ch}_Root", (0, 0, 0))
    torso_p = _pivot(f"{ch}_Torso_Pivot", (0, 0, 0.96))
    torso_p.parent = root
    torso_p.location = (0, 0, 0.96 * sc)

    head_p = _pivot(f"{ch}_Head_Pivot", (0, 0, 0.42))
    head_p.parent = torso_p
    head_p.location = (0, 0, 0.42 * sc)

    torso = _create_organic_form(f"{ch}_Torso", (0.42 * sc, 0.24 * sc, 0.56 * sc), (0, 0, 0), 0.04 * sc, outfit, col)
    torso.parent = torso_p
    torso.location = (0, 0, 0.14 * sc)

    head = _create_organic_form(f"{ch}_Head", (0.34 * sc, 0.30 * sc, 0.34 * sc), (0, 0, 0), 0.06 * sc, skin, col)
    head.parent = head_p
    head.location = (0, 0, 0.14 * sc)

    hair_top = _create_organic_form(f"{ch}_Hair", (0.36 * sc, 0.32 * sc, 0.11 * sc), (0, 0, 0), 0.04 * sc, hair, col)
    hair_top.parent = head_p
    hair_top.location = (0, 0.01 * sc, 0.29 * sc)

    eye_keys = ["Blink", "Squint", "Wide", "Happy", "Angry", "Sad", "Suspicious", "Sleepy", "Surprised", "WinkL", "WinkR"]
    for side, sx in (("L", -0.075), ("R", 0.075)):
        eye = _create_organic_form(f"{ch}_Eye_{side}", (0.045 * sc, 0.02 * sc, 0.055 * sc), (0, 0, 0), 0.012 * sc, eye_m, col)
        eye.parent = head_p
        eye.location = (sx * sc, -0.155 * sc, 0.16 * sc)
        _attach_shape_keys(eye, eye_keys)
        sp = _create_box(f"{ch}_EyeSpec_{side}", (0.016 * sc, 0.012 * sc, 0.016 * sc), (0, 0, 0), 0.004 * sc, spec_m, col)
        sp.parent = eye
        sp.location = (0.01 * sc, -0.012 * sc, 0.012 * sc)
        _attach_shape_keys(sp, eye_keys)

    mouth = _create_organic_form(f"{ch}_Mouth", (0.10 * sc, 0.02 * sc, 0.03 * sc), (0, 0, 0), 0.008 * sc, mouth_m, col)
    mouth.parent = head_p
    mouth.location = (0, -0.156 * sc, 0.065 * sc)
    _attach_shape_keys(mouth, ["Talk", "Smile", "Shock", "Frown", "V_A", "V_E", "V_I", "V_O", "V_U", "V_MBP", "V_FV"])

    if params.get("glasses", True):
        gl_mat = _get_or_create_mat(f"{ch}_GlassesMat", params.get("glassesColor") or "#111827", metallic=0.8, roughness=0.22)
        for side, sx in (("L", -0.075), ("R", 0.075)):
            rim = _create_box(f"{ch}_Glasses_{side}", (0.095 * sc, 0.018 * sc, 0.075 * sc), (0, 0, 0), 0.006 * sc, gl_mat, col)
            rim.parent = head_p
            rim.location = (sx * sc, -0.172 * sc, 0.16 * sc)

    for side, sx in (("L", -0.28), ("R", 0.28)):
        ap = _pivot(f"{ch}_Arm_{side}_Pivot", (sx, 0, 0.36))
        ap.parent = torso_p
        ap.location = (sx * sc, 0, 0.36 * sc)
        arm = _create_organic_form(f"{ch}_Arm_{side}", (0.12 * sc, 0.12 * sc, 0.30 * sc), (0, 0, 0), 0.03 * sc, outfit, col)
        arm.parent = ap
        arm.location = (0, 0, -0.15 * sc)
        fp = _pivot(f"{ch}_Forearm_{side}_Pivot", (0, 0, -0.30))
        fp.parent = ap
        fp.location = (0, 0, -0.30 * sc)
        farm = _create_organic_form(f"{ch}_Forearm_{side}", (0.105 * sc, 0.105 * sc, 0.28 * sc), (0, 0, 0), 0.025 * sc, skin, col)
        farm.parent = fp
        farm.location = (0, 0, -0.14 * sc)
        hand = _create_organic_form(f"{ch}_Hand_{side}", (0.11 * sc, 0.08 * sc, 0.10 * sc), (0, 0, 0), 0.02 * sc, skin, col)
        hand.parent = fp
        hand.location = (0, 0, -0.30 * sc)

    for side, sx in (("L", -0.11), ("R", 0.11)):
        leg = _create_organic_form(f"{ch}_Leg_{side}", (0.15 * sc, 0.16 * sc, 0.72 * sc), (0, 0, 0), 0.03 * sc, pants, col)
        leg.parent = root
        leg.location = (sx * sc, 0, 0.42 * sc)
        shoe = _create_box(f"{ch}_Shoe_{side}", (0.16 * sc, 0.24 * sc, 0.09 * sc), (0, 0, 0), 0.02 * sc, hair, col)
        shoe.parent = root
        shoe.location = (sx * sc, -0.04 * sc, 0.045 * sc)

    return {"ok": True, "character": ch, "collection": col, "root": root.name}


def build_gemini_star(params):
    name = str(params.get("name") or "Gemini4_Star_Root")
    loc = Vector(params.get("location") or [0.45, 0.0, 1.55])
    radius = float(params.get("radius") or 0.24)
    thickness = float(params.get("thickness") or 0.11)
    variant = str(params.get("variant") or "neon").lower()
    col_map = {"neon": "#4285F4", "hydrogen": "#38BDF8", "carbon": "#9B72CB"}
    hex_col = params.get("color") or col_map.get(variant, "#4285F4")
    mat = _get_or_create_mat(f"{name}_Mat", hex_col, metallic=0.2, roughness=0.14, emission=hex_col, emission_strength=0.45)

    bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=radius, depth=thickness, location=loc, rotation=(math.pi * 0.5, 0, 0))
    star = bpy.context.active_object
    star.name = name
    for v in star.data.vertices:
        ang = math.atan2(v.co.y, v.co.x)
        if abs(math.cos(2.0 * ang)) < 0.7:
            v.co.x *= 0.42
            v.co.y *= 0.42
    bev = star.modifiers.new("Bevel", "BEVEL")
    bev.width = min(0.02, radius * 0.08)
    bev.segments = 3
    _smooth(star)
    star.data.materials.append(mat)
    _link_obj(star, "ZChar_Gem")
    _attach_shape_keys(star, ["Blink", "Wide", "Happy", "Talk"])
    return {"ok": True, "name": star.name, "variant": variant, "color": hex_col}


def build_prop(params):
    prop = str(params.get("prop") or "mug").lower()
    loc = Vector(params.get("location") or [0.0, 0.0, 0.0])
    name = str(params.get("name") or f"Prop_{prop}")
    color = params.get("color") or "#64748B"
    mat = _get_or_create_mat(f"{name}_Mat", color, roughness=0.42)
    sizes = {
        "mug": (0.09, 0.09, 0.11),
        "plant": (0.22, 0.22, 0.34),
        "lamp": (0.20, 0.20, 0.46),
        "keyboard": (0.44, 0.14, 0.025),
        "chair": (0.52, 0.52, 0.94),
        "books": (0.24, 0.18, 0.12),
    }
    sz = sizes.get(prop, (0.2, 0.2, 0.2))
    obj = _create_box(name, sz, loc + Vector((0, 0, sz[2] * 0.5)), min(sz) * 0.12, mat, "ZProps")
    return {"ok": True, "prop": prop, "object": obj.name}


def customize_character(params):
    ch = str(params.get("character") or "Human")
    mapping = {
        "skinColor": f"{ch}_SkinMat",
        "outfitColor": f"{ch}_OutfitMat",
        "pantsColor": f"{ch}_PantsMat",
        "hairColor": f"{ch}_HairMat",
        "glassesColor": f"{ch}_GlassesMat",
    }
    updated = []
    for key, mat_name in mapping.items():
        if params.get(key):
            mat = bpy.data.materials.get(mat_name)
            if mat:
                _set_mat_color(mat, params[key])
                updated.append(mat_name)
    return {"ok": True, "character": ch, "updatedMaterials": updated}


def character_report(params):
    ch = str(params.get("character") or "Human")
    objs = [o for o in bpy.data.objects if o.name.startswith(ch)]
    tris = 0
    skeys = {}
    for o in objs:
        if o.type == "MESH":
            tris += sum(max(1, len(p.vertices) - 2) for p in o.data.polygons)
            if o.data.shape_keys:
                skeys[o.name] = [kb.name for kb in o.data.shape_keys.key_blocks]
    return {"ok": True, "character": ch, "objectCount": len(objs), "triangles": tris, "shapeKeys": skeys}


def setup_commercial_studio(params):
    preset = str(params.get("preset") or "pearl").lower()
    bg_map = {"pearl": "#E8ECF2", "obsidian": "#0B0D12", "brand_vermilion": "#FF4D1C"}
    bg_hex = bg_map.get(preset, "#E8ECF2")
    scene = bpy.context.scene
    scene.render.resolution_x = int(params.get("width") or 1920)
    scene.render.resolution_y = int(params.get("height") or 1080)
    scene.render.fps = int(params.get("fps") or 30)
    if params.get("transparent"):
        scene.render.film_transparent = True
    floor_z = float(params.get("floorZ") if params.get("floorZ") is not None else -0.85)
    created = []
    if params.get("addFloor", True):
        mat = _get_or_create_mat(f"CommStudio_Floor_{preset}", bg_hex, roughness=0.28)
        fl = _create_box("CommStudio_Floor", (20.0, 20.0, 0.04), (0, 0, floor_z - 0.02), 0.002, mat, "ZCommercial")
        created.append(fl.name)
    cd = bpy.data.cameras.get("CommStudio_Cam") or bpy.data.cameras.new("CommStudio_Cam")
    cd.lens = float(params.get("lensMm") or 58.0)
    co = bpy.data.objects.get("CommStudio_Cam") or bpy.data.objects.new("CommStudio_Cam", cd)
    co.location = (0.0, -4.6, 0.4)
    direction = Vector((0, 0, 0)) - co.location
    co.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    _link_obj(co, "ZCommercial")
    scene.camera = co
    return {"ok": True, "preset": preset, "objects": created, "camera": co.name}


def apply_commercial_material(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Object not found: {params.get('object')}"}
    preset = str(params.get("preset") or "brushed_titanium").lower()
    pbr_map = {
        "brushed_titanium": ("#94A3B8", 0.94, 0.24),
        "frosted_acrylic": ("#E2E8F0", 0.0, 0.18),
        "anodized_aluminum": ("#1E293B", 0.90, 0.26),
        "matte_ceramic": ("#F1F5F9", 0.0, 0.42),
        "glossy_brand": ("#FF4D1C", 0.22, 0.14),
        "oled_screen_noglare": ("#05080F", 0.0, 0.08),
    }
    def_col, met, rough = pbr_map.get(preset, ("#64748B", 0.5, 0.35))
    mat = _get_or_create_mat(f"{obj.name}_{preset}", params.get("color") or def_col, metallic=met, roughness=rough)
    if len(obj.data.materials) == 0:
        obj.data.materials.append(mat)
    else:
        obj.data.materials[0] = mat
    return {"ok": True, "object": obj.name, "material": mat.name, "preset": preset}


def build_flagship_phone(params):
    name = str(params.get("name") or "FlagshipPhone")
    loc = Vector(params.get("location") or [0, 0, 0])
    yaw = math.radians(float(params.get("yawDeg") if params.get("yawDeg") is not None else -16))
    frame_mat = _get_or_create_mat(f"{name}_Frame", params.get("frameColor") or "#475569", metallic=0.95, roughness=0.22)
    scr_mat = _get_or_create_mat(f"{name}_Screen", "#090D16", metallic=0.0, roughness=0.08, emission="#1E293B", emission_strength=0.45)
    body = _create_box(name, (0.72, 0.075, 1.48), loc, 0.035, frame_mat, "ZCommercial")
    body.rotation_euler = (0, 0, yaw)
    scr = _create_box(f"{name}_Display", (0.66, 0.01, 1.41), (0, -0.039, 0), 0.018, scr_mat, "ZCommercial")
    scr.parent = body
    return {"ok": True, "object": body.name, "screenObject": scr.name}


def build_laptop_pro(params):
    name = str(params.get("name") or "LaptopPro")
    loc = Vector(params.get("location") or [0, 0, 0])
    lid_deg = float(params.get("lidAngleDeg") if params.get("lidAngleDeg") is not None else 108)
    body_mat = _get_or_create_mat(f"{name}_Body", params.get("bodyColor") or "#334155", metallic=0.92, roughness=0.24)
    scr_mat = _get_or_create_mat(f"{name}_Screen", "#0B1120", metallic=0.0, roughness=0.10, emission="#1E3A8A", emission_strength=0.5)
    base = _create_box(name, (1.55, 1.05, 0.06), loc, 0.016, body_mat, "ZCommercial")
    lid = _create_box(f"{name}_Lid", (1.55, 0.04, 1.00), (0, 0.50, 0.50), 0.014, body_mat, "ZCommercial")
    lid.parent = base
    lid.rotation_euler = (math.radians(lid_deg - 90.0), 0, 0)
    scr = _create_box(f"{name}_Display", (1.46, 0.01, 0.90), (0, -0.021, 0), 0.004, scr_mat, "ZCommercial")
    scr.parent = lid
    return {"ok": True, "object": base.name, "lid": lid.name, "screenObject": scr.name}


def build_frosted_glass_plaque(params):
    name = str(params.get("name") or "FrostedPlaque")
    w = float(params.get("width") or 1.92)
    h = float(params.get("height") or 1.14)
    d = float(params.get("depth") or 0.056)
    loc = Vector(params.get("location") or [0, 0, 0])
    mat = _get_or_create_mat(f"{name}_Acrylic", "#DCE7F7", metallic=0.0, roughness=0.18)
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf and bsdf.inputs.get("Transmission Weight"):
        bsdf.inputs["Transmission Weight"].default_value = 0.82
    plaque = _create_box(name, (w, d, h), loc, min(w, h, d) * 0.25, mat, "ZCommercial")
    return {"ok": True, "object": plaque.name}


def build_3d_metric_pillars(params):
    values = params.get("values") or [0.4, 0.7, 1.0]
    colors = params.get("colors") or ["#38BDF8", "#6366F1", "#EC4899"]
    spacing = float(params.get("spacing") or 1.05)
    sf = int(params.get("startFrame") or 1)
    ef = int(params.get("endFrame") or 64)
    fz = float(params.get("floorZ") if params.get("floorZ") is not None else -0.85)
    created = []
    start_x = -0.5 * (len(values) - 1) * spacing
    for i, val in enumerate(values):
        h = max(0.15, float(val) * 2.0)
        mat = _get_or_create_mat(f"MetricPillar_{i}_Mat", colors[i % len(colors)], metallic=0.25, roughness=0.18)
        obj = _create_box(f"MetricPillar_{i + 1}", (0.62, 0.62, h), (start_x + i * spacing, 0, fz + h * 0.5), 0.04, mat, "ZCommercial")
        obj.scale = (1, 1, 0.02)
        obj.keyframe_insert(data_path="scale", frame=sf)
        obj.scale = (1, 1, 1.0)
        obj.keyframe_insert(data_path="scale", frame=ef)
        created.append(obj.name)
    return {"ok": True, "pillars": created}


def build_3d_logo_extrude(params):
    name = str(params.get("name") or "Logo3D")
    text = str(params.get("text") or "ZULVAKO")
    loc = Vector(params.get("location") or [0, 0, 0])
    bpy.ops.object.text_add(location=loc, rotation=(math.pi * 0.5, 0, 0))
    obj = bpy.context.active_object
    obj.name = name
    obj.data.body = text
    obj.data.align_x = "CENTER"
    obj.data.align_y = "CENTER"
    obj.data.extrude = float(params.get("extrude") or 0.08)
    obj.data.bevel_depth = float(params.get("bevel") or 0.015)
    mat = _get_or_create_mat(f"{name}_Mat", params.get("color") or "#FF4D1C", metallic=float(params.get("metallic") or 0.25), roughness=float(params.get("roughness") or 0.18))
    obj.data.materials.append(mat)
    _link_obj(obj, "ZCommercial")
    return {"ok": True, "object": obj.name, "text": text}


def render_commercial_job(params):
    out_dir = os.path.abspath(params.get("outputDir") or os.path.expanduser("~"))
    os.makedirs(out_dir, exist_ok=True)
    blend_path = os.path.abspath(params.get("blendPath") or os.path.join(out_dir, "commercial_scene.blend"))
    scene = bpy.context.scene
    scene.render.resolution_x = int(params.get("width") or 1920)
    scene.render.resolution_y = int(params.get("height") or 1080)
    scene.render.fps = int(params.get("fps") or 30)
    scene.frame_start = int(params.get("startFrame") or 1)
    scene.frame_end = int(params.get("endFrame") or 90)
    scene.render.filepath = os.path.join(out_dir, "f_####")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    if params.get("renderPreviewOnly"):
        scene.frame_set(int(params.get("previewFrame") or 1))
        prev = os.path.join(out_dir, "preview.png")
        scene.render.filepath = prev
        bpy.ops.render.render(write_still=True)
        return {"ok": True, "blendPath": blend_path, "outputDir": out_dir, "previewPath": prev}
    return {"ok": True, "blendPath": blend_path, "outputDir": out_dir}


HANDLERS = {
    "build_human": build_human,
    "build_gemini_star": build_gemini_star,
    "build_prop": build_prop,
    "customize_character": customize_character,
    "character_report": character_report,
    "setup_commercial_studio": setup_commercial_studio,
    "apply_commercial_material": apply_commercial_material,
    "build_flagship_phone": build_flagship_phone,
    "build_laptop_pro": build_laptop_pro,
    "build_frosted_glass_plaque": build_frosted_glass_plaque,
    "build_3d_metric_pillars": build_3d_metric_pillars,
    "build_3d_logo_extrude": build_3d_logo_extrude,
    "render_commercial_job": render_commercial_job,
}
