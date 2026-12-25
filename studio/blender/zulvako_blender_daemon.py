"""
ZULVAKO BLENDER + ROBLOX STUDIO SUITE v3.0 — ENHANCED BLENDER REMOTE DAEMON
Runs inside Blender (--background or live GUI) and listens on 127.0.0.1:<port>
for newline-delimited JSON-RPC commands from the unified Zulvako MCP server.
"""
import bpy
import bmesh
import io
import json
import math
import os
import queue
import socket
import sys
import threading
import traceback
from contextlib import redirect_stdout, redirect_stderr
from mathutils import Vector, Euler

_raw_host = os.environ.get("BLENDER_MCP_HOST", "127.0.0.1").strip()
HOST = _raw_host if _raw_host in ("127.0.0.1", "localhost", "::1") else "127.0.0.1"
PORT = int(os.environ.get("BLENDER_MCP_PORT", "9876"))
IS_BACKGROUND = bpy.app.background

cmd_queue = queue.Queue()
shutdown_flag = threading.Event()


def _get_scene():
    sc = getattr(bpy.context, "scene", None)
    if sc is not None:
        return sc
    return bpy.data.scenes[0]


def _get_collection():
    col = getattr(bpy.context, "collection", None)
    if col is not None:
        return col
    return _get_scene().collection


def _find_view3d_context():
    wm = getattr(bpy.data, "window_managers", None)
    if not wm:
        return {}
    for window in bpy.context.window_manager.windows:
        screen = window.screen
        if not screen:
            continue
        for area in screen.areas:
            if area.type == "VIEW_3D":
                region = next((r for r in area.regions if r.type == "WINDOW"), None)
                space = next((s for s in area.spaces if s.type == "VIEW_3D"), None)
                ctx = {"window": window, "screen": screen, "area": area}
                if region:
                    ctx["region"] = region
                if space:
                    ctx["space_data"] = space
                return ctx
    return {}


def _refresh_live_viewports(shading_type=None, frame_all=False):
    if IS_BACKGROUND:
        return {"gui": False}
    updated_areas = 0
    try:
        for window in bpy.context.window_manager.windows:
            if not window.screen:
                continue
            for area in window.screen.areas:
                if area.type == "VIEW_3D":
                    for space in area.spaces:
                        if space.type == "VIEW_3D":
                            if shading_type:
                                space.shading.type = shading_type
                            space.clip_end = max(space.clip_end, 2000.0)
                    if frame_all:
                        region = next((r for r in area.regions if r.type == "WINDOW"), None)
                        if region:
                            try:
                                with bpy.context.temp_override(window=window, screen=window.screen, area=area, region=region):
                                    bpy.ops.view3d.view_all(center=False)
                            except Exception:
                                pass
                    area.tag_redraw()
                    updated_areas += 1
                else:
                    area.tag_redraw()
    except Exception:
        pass
    return {"gui": True, "updatedViewports": updated_areas}


def _parse_vec3(val, default=(0.0, 0.0, 0.0)):
    if val is None:
        return Vector(default)
    if isinstance(val, (list, tuple)) and len(val) >= 3:
        return Vector((float(val[0]), float(val[1]), float(val[2])))
    if isinstance(val, dict):
        return Vector((float(val.get("x", 0)), float(val.get("y", 0)), float(val.get("z", 0))))
    return Vector(default)


def _parse_rgba(val, default=(0.8, 0.8, 0.8, 1.0)):
    if val is None:
        return default
    if isinstance(val, str):
        hx = val.strip().lstrip("#")
        if len(hx) == 6:
            r = int(hx[0:2], 16) / 255.0
            g = int(hx[2:4], 16) / 255.0
            b = int(hx[4:6], 16) / 255.0
            return (r, g, b, 1.0)
    if isinstance(val, (list, tuple)) and len(val) >= 3:
        r, g, b = float(val[0]), float(val[1]), float(val[2])
        a = float(val[3]) if len(val) >= 4 else 1.0
        if r > 1.0 or g > 1.0 or b > 1.0:
            r, g, b = r / 255.0, g / 255.0, b / 255.0
            if a > 1.0:
                a = a / 255.0
        return (r, g, b, a)
    return default


def _count_tris(obj):
    if obj.type != "MESH" or not obj.data:
        return 0
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def _world_bbox(obj):
    corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    xs = [c.x for c in corners]
    ys = [c.y for c in corners]
    zs = [c.z for c in corners]
    mn = [round(min(xs), 4), round(min(ys), 4), round(min(zs), 4)]
    mx = [round(max(xs), 4), round(max(ys), 4), round(max(zs), 4)]
    size = [round(mx[i] - mn[i], 4) for i in range(3)]
    center = [round((mn[i] + mx[i]) * 0.5, 4) for i in range(3)]
    return {"min": mn, "max": mx, "size": size, "center": center}


def _safe_scene_summary():
    scene = _get_scene()
    objs = []
    total_tris = 0
    for obj in scene.objects:
        tri_count = _count_tris(obj)
        total_tris += tri_count
        objs.append({
            "name": obj.name,
            "type": obj.type,
            "location": [round(v, 4) for v in obj.location],
            "rotation_deg": [round(math.degrees(v), 2) for v in obj.rotation_euler],
            "scale": [round(v, 4) for v in obj.scale],
            "triangles": tri_count,
            "modifiers": [m.name for m in obj.modifiers],
            "materials": [m.name for m in obj.data.materials if m] if hasattr(obj.data, "materials") and obj.data else [],
        })
    return {
        "blender_version": bpy.app.version_string,
        "background": IS_BACKGROUND,
        "filepath": bpy.data.filepath,
        "render_engine": scene.render.engine,
        "resolution": [scene.render.resolution_x, scene.render.resolution_y],
        "fps": scene.render.fps,
        "frame_range": [scene.frame_start, scene.frame_end],
        "total_triangles": total_tris,
        "object_count": len(objs),
        "objects": objs,
        "cameras": [o.name for o in scene.objects if o.type == "CAMERA"],
        "lights": [o.name for o in scene.objects if o.type == "LIGHT"],
        "armatures": [o.name for o in scene.objects if o.type == "ARMATURE"],
    }


def _select_only(objs):
    scene = _get_scene()
    for o in scene.objects:
        try:
            o.select_set(False)
        except Exception:
            pass
    for o in objs:
        try:
            o.select_set(True)
        except Exception:
            pass
    if objs:
        try:
            vl = getattr(bpy.context, "view_layer", None) or scene.view_layers[0]
            vl.objects.active = objs[0]
        except Exception:
            pass


def _set_render_engine(scene, engine):
    available = [e.identifier for e in scene.render.bl_rna.properties["engine"].enum_items]
    if not engine:
        return
    if engine in available:
        scene.render.engine = engine
        return
    # Blender 4.2 uses BLENDER_EEVEE_NEXT, Blender 5.x restored BLENDER_EEVEE
    fallbacks = {
        "BLENDER_EEVEE_NEXT": ["BLENDER_EEVEE", "CYCLES"],
        "BLENDER_EEVEE": ["BLENDER_EEVEE_NEXT", "CYCLES"],
        "CYCLES": ["BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"],
    }
    for cand in fallbacks.get(engine, available):
        if cand in available:
            scene.render.engine = cand
            return


def _point_object_at(obj, target_vec):
    direction = target_vec - obj.location
    if direction.length < 1e-6:
        return
    rot_quat = direction.to_track_quat("-Z", "Y")
    obj.rotation_euler = rot_quat.to_euler()


def _create_pbr_material(params):
    name = params.get("name") or "ZulvakoMaterial"
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new(type="ShaderNodeOutputMaterial")
    out_node.location = (400, 0)

    bsdf = nodes.new(type="ShaderNodeBsdfPrincipled")
    bsdf.location = (0, 0)
    links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    if params.get("baseColor") is not None:
        bsdf.inputs["Base Color"].default_value = _parse_rgba(params["baseColor"])
    if params.get("metallic") is not None:
        bsdf.inputs["Metallic"].default_value = float(params["metallic"])
    if params.get("roughness") is not None:
        bsdf.inputs["Roughness"].default_value = float(params["roughness"])
    if params.get("alpha") is not None and "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = float(params["alpha"])
    if params.get("emissionColor") is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = _parse_rgba(params["emissionColor"])
    if params.get("emissionStrength") is not None and "Emission Strength" in bsdf.inputs:
        bsdf.inputs["Emission Strength"].default_value = float(params["emissionStrength"])

    def _attach_tex(img_path, input_name, colorspace="sRGB", is_normal=False, y_off=0):
        if not img_path or not os.path.exists(img_path):
            return
        tex = nodes.new(type="ShaderNodeTexImage")
        tex.location = (-450, y_off)
        img = bpy.data.images.load(os.path.abspath(img_path), check_existing=True)
        try:
            img.colorspace_settings.name = colorspace
        except Exception:
            pass
        tex.image = img
        if is_normal:
            nrm = nodes.new(type="ShaderNodeNormalMap")
            nrm.location = (-200, y_off)
            links.new(tex.outputs["Color"], nrm.inputs["Color"])
            links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])
        elif input_name in bsdf.inputs:
            links.new(tex.outputs["Color"], bsdf.inputs[input_name])

    _attach_tex(params.get("albedoMap"), "Base Color", "sRGB", False, 260)
    _attach_tex(params.get("metallicMap"), "Metallic", "Non-Color", False, 20)
    _attach_tex(params.get("roughnessMap"), "Roughness", "Non-Color", False, -220)
    _attach_tex(params.get("normalMap"), "Normal", "Non-Color", True, -460)

    assigned = []
    target_names = params.get("objects") or ([params["object"]] if params.get("object") else [])
    for obj_name in target_names:
        obj = bpy.data.objects.get(obj_name)
        if obj and hasattr(obj.data, "materials"):
            if len(obj.data.materials) == 0:
                obj.data.materials.append(mat)
            else:
                obj.data.materials[0] = mat
            assigned.append(obj.name)

    return {"ok": True, "material": mat.name, "assignedTo": assigned}


def _make_bark_material(name="Zulvako_HD_Bark"):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.88
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (3.0, 3.0, 14.0)
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 8.5
    noise.inputs["Detail"].default_value = 10.0
    noise.inputs["Roughness"].default_value = 0.65
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.25
    ramp.color_ramp.elements[0].color = (0.11, 0.065, 0.035, 1.0)
    ramp.color_ramp.elements[1].position = 0.78
    ramp.color_ramp.elements[1].color = (0.29, 0.18, 0.10, 1.0)
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.55
    bump.inputs["Distance"].default_value = 0.08

    nt.links.new(tex_coord.outputs["Object"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def _make_foliage_material(season="summer", name="Zulvako_HD_Foliage"):
    palettes = {
        "summer": ((0.05, 0.22, 0.04, 1.0), (0.18, 0.48, 0.09, 1.0)),
        "autumn": ((0.55, 0.14, 0.03, 1.0), (0.92, 0.52, 0.06, 1.0)),
        "cherry_blossom": ((0.78, 0.28, 0.46, 1.0), (0.98, 0.72, 0.82, 1.0)),
        "snow_pine": ((0.06, 0.20, 0.10, 1.0), (0.86, 0.92, 0.96, 1.0)),
        "deadwood": ((0.18, 0.14, 0.10, 1.0), (0.30, 0.24, 0.18, 1.0)),
    }
    c_dark, c_light = palettes.get(season, palettes["summer"])
    mat_name = f"{name}_{season}"
    mat = bpy.data.materials.get(mat_name) or bpy.data.materials.new(name=mat_name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.58
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 5.5
    noise.inputs["Detail"].default_value = 6.0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.28
    ramp.color_ramp.elements[0].color = c_dark
    ramp.color_ramp.elements[1].position = 0.75
    ramp.color_ramp.elements[1].color = c_light
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.25
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def _build_tapered_tube(bm, points, radii, radial_segs=16, furrow_amp=0.0, seed=0.0):
    rings = []
    for idx, (pt, rad) in enumerate(zip(points, radii)):
        if idx < len(points) - 1:
            tangent = (points[idx + 1] - pt).normalized()
        else:
            tangent = (pt - points[idx - 1]).normalized()
        up_ref = Vector((1, 0, 0)) if abs(tangent.z) > 0.92 else Vector((0, 0, 1))
        side1 = tangent.cross(up_ref).normalized()
        side2 = tangent.cross(side1).normalized()
        ring = []
        t_norm = idx / max(1, len(points) - 1)
        for s in range(radial_segs):
            ang = (s / radial_segs) * math.pi * 2.0
            furrow = 1.0 + furrow_amp * (1.0 - 0.65 * t_norm) * math.sin(ang * 7.0 + t_norm * 4.5 + seed)
            r_eff = max(0.015, rad * furrow)
            pos = pt + (side1 * math.cos(ang) + side2 * math.sin(ang)) * r_eff
            ring.append(bm.verts.new(pos))
        rings.append(ring)

    for r_i in range(len(rings) - 1):
        rA, rB = rings[r_i], rings[r_i + 1]
        for s in range(radial_segs):
            s_next = (s + 1) % radial_segs
            try:
                f = bm.faces.new((rA[s], rA[s_next], rB[s_next], rB[s]))
                f.smooth = True
            except ValueError:
                pass
    if rings:
        try:
            cap = bm.faces.new(rings[-1])
            cap.smooth = True
        except ValueError:
            pass


def _create_mesh_obj(name, bm, collection, material=None, parent=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    if material:
        obj.data.materials.append(material)
    if parent:
        obj.parent = parent
    return obj


def _generate_procedural_model(params):
    import random
    preset = str(params.get("preset") or "hd_tree").lower()
    seed = int(params.get("seed", 42))
    rng = random.Random(seed)
    col = _get_collection()
    origin = _parse_vec3(params.get("location"), (0, 0, 0))
    detail = str(params.get("detailLevel") or "hd").lower()
    is_roblox = detail in ("roblox", "roblox_ready", "lowpoly")

    if params.get("clearScene"):
        _handle_command({"action": "new_scene", "params": {"clearDefaults": True}})
        col = _get_collection()

    created_objs = []

    if preset in ("hd_tree", "tree"):
        season = str(params.get("season") or "summer").lower()
        height = float(params.get("height", 8.5))
        base_r = height * 0.085
        root_name = params.get("name") or "HD_Tree"

        root_empty = bpy.data.objects.new(root_name, None)
        root_empty.empty_display_type = "PLAIN_AXES"
        root_empty.location = origin
        col.objects.link(root_empty)
        created_objs.append(root_empty.name)

        bark_mat = _make_bark_material()
        leaf_mat = _make_foliage_material(season=season)

        # 1. Sculpted Trunk + Roots + Branches (Wood BMesh)
        bm_wood = bmesh.new()
        trunk_steps = 16 if not is_roblox else 9
        radial_trunk = 24 if not is_roblox else 10
        trunk_pts, trunk_rads = [], []
        for i in range(trunk_steps):
            t = i / (trunk_steps - 1)
            sway_x = math.sin(t * 2.4 + seed) * (height * 0.045 * t)
            sway_y = math.cos(t * 1.9 + seed) * (height * 0.035 * t)
            flare = 1.45 * ((1.0 - t) ** 3.2) if t < 0.25 else 0.0
            rad = base_r * (1.0 - 0.72 * (t ** 0.85)) + base_r * flare
            trunk_pts.append(Vector((sway_x, sway_y, t * height * 0.72)))
            trunk_rads.append(rad)
        _build_tapered_tube(bm_wood, trunk_pts, trunk_rads, radial_segs=radial_trunk, furrow_amp=0.14, seed=seed)

        # 6 Roots curving into the ground
        num_roots = 6 if not is_roblox else 4
        for r_idx in range(num_roots):
            ang = (r_idx / num_roots) * math.pi * 2.0 + rng.uniform(-0.2, 0.2)
            dx, dy = math.cos(ang), math.sin(ang)
            r_pts, r_rads = [], []
            r_len = base_r * rng.uniform(2.6, 3.6)
            for s in range(7):
                u = s / 6.0
                dist = base_r * 0.55 + u * r_len
                z = base_r * 1.1 * ((1.0 - u) ** 1.6) - (0.18 * (u ** 2))
                wiggle = math.sin(u * 3.5 + r_idx) * 0.12
                r_pts.append(Vector((dx * dist - dy * wiggle, dy * dist + dx * wiggle, z)))
                r_rads.append(base_r * 0.48 * (1.0 - 0.78 * u))
            _build_tapered_tube(bm_wood, r_pts, r_rads, radial_segs=10 if not is_roblox else 6, furrow_amp=0.08, seed=r_idx)

        # 7 Primary Branches + Secondary Sub-branches + Canopy Anchor Tips
        canopy_centers = []
        num_branches = 7 if not is_roblox else 5
        golden_angle = 2.39996323
        for b_idx in range(num_branches):
            t_start = 0.44 + (b_idx / max(1, num_branches - 1)) * 0.48
            idx_f = min(len(trunk_pts) - 1, int(t_start * (len(trunk_pts) - 1)))
            start_pt = trunk_pts[idx_f].copy()
            az = b_idx * golden_angle + rng.uniform(-0.22, 0.22)
            b_len = height * rng.uniform(0.28, 0.42) * (1.12 - 0.45 * t_start)
            pitch = rng.uniform(0.42, 0.78)
            dir_vec = Vector((math.cos(az) * math.cos(pitch), math.sin(az) * math.cos(pitch), math.sin(pitch))).normalized()

            b_pts, b_rads = [], []
            for s in range(8):
                u = s / 7.0
                arch = Vector((0, 0, math.sin(u * math.pi) * 0.25 + 0.15 * (u ** 2)))
                pt = start_pt + dir_vec * (b_len * u) + arch
                b_pts.append(pt)
                b_rads.append(base_r * 0.34 * (1.0 - 0.75 * u))
            _build_tapered_tube(bm_wood, b_pts, b_rads, radial_segs=10 if not is_roblox else 6, furrow_amp=0.05, seed=b_idx)
            canopy_centers.append((b_pts[-1], height * rng.uniform(0.16, 0.23)))
            canopy_centers.append((b_pts[5], height * rng.uniform(0.14, 0.19)))

            # 2 Secondary twigs per primary branch
            for sub in (-1, 1):
                mid_pt = b_pts[4].copy()
                sub_az = az + sub * rng.uniform(0.55, 0.95)
                sub_dir = Vector((math.cos(sub_az) * 0.78, math.sin(sub_az) * 0.78, rng.uniform(0.45, 0.75))).normalized()
                sub_len = b_len * rng.uniform(0.48, 0.65)
                s_pts = [mid_pt + sub_dir * (sub_len * (k / 4.0)) for k in range(5)]
                s_rads = [base_r * 0.17 * (1.0 - 0.75 * (k / 4.0)) for k in range(5)]
                _build_tapered_tube(bm_wood, s_pts, s_rads, radial_segs=7 if not is_roblox else 5)
                canopy_centers.append((s_pts[-1], height * rng.uniform(0.13, 0.18)))

        # Crown apex cluster
        crown_pt = trunk_pts[-1] + Vector((0, 0, height * 0.16))
        canopy_centers.append((crown_pt, height * 0.24))

        trunk_obj = _create_mesh_obj(f"{root_name}_TrunkAndBranches", bm_wood, col, material=bark_mat, parent=root_empty)
        created_objs.append(trunk_obj.name)

        # 2. Volumetric Organic Canopy + Individual Leaf Clusters (Foliage BMesh)
        if season != "deadwood":
            bm_foliage = bmesh.new()
            subdiv_canopy = 3 if not is_roblox else 1
            for c_idx, (c_pos, c_rad) in enumerate(canopy_centers):
                res = bmesh.ops.create_icosphere(bm_foliage, subdivisions=subdiv_canopy, radius=c_rad)
                for v in res["verts"]:
                    # Organic bumpy silhouette + slight vertical flattening like real tree crowns
                    n = math.sin(v.co.x * 3.1 + c_idx) * math.cos(v.co.y * 2.9 - c_idx) * math.sin(v.co.z * 3.4 + seed)
                    v.co.x *= 1.15 + 0.22 * n
                    v.co.y *= 1.15 + 0.22 * n
                    v.co.z *= 0.82 + 0.18 * n
                    v.co += c_pos
                for v in res["verts"]:
                    for f in v.link_faces:
                        f.smooth = True

            # Add hundreds of crisp angled outer leaf cards for HD silhouette detail
            leaf_cards = 450 if not is_roblox else 60
            for l_i in range(leaf_cards):
                c_pos, c_rad = canopy_centers[l_i % len(canopy_centers)]
                theta = rng.uniform(0, math.pi * 2.0)
                phi = math.acos(rng.uniform(-0.55, 0.98))
                shell_r = c_rad * rng.uniform(0.88, 1.18)
                lp = c_pos + Vector((
                    math.sin(phi) * math.cos(theta) * shell_r * 1.12,
                    math.sin(phi) * math.sin(theta) * shell_r * 1.12,
                    math.cos(phi) * shell_r * 0.85,
                ))
                normal_out = (lp - c_pos).normalized()
                up_v = Vector((1, 0, 0)) if abs(normal_out.z) > 0.9 else Vector((0, 0, 1))
                t1 = normal_out.cross(up_v).normalized() * rng.uniform(0.14, 0.24)
                t2 = normal_out.cross(t1).normalized() * rng.uniform(0.20, 0.34)
                v1 = bm_foliage.verts.new(lp - t1)
                v2 = bm_foliage.verts.new(lp + t2 * 0.5 + normal_out * 0.04)
                v3 = bm_foliage.verts.new(lp + t1)
                v4 = bm_foliage.verts.new(lp + t2 * 1.4)
                try:
                    f1 = bm_foliage.faces.new((v1, v2, v4))
                    f2 = bm_foliage.faces.new((v2, v3, v4))
                    f1.smooth = True
                    f2.smooth = True
                except ValueError:
                    pass

            foliage_obj = _create_mesh_obj(f"{root_name}_Foliage", bm_foliage, col, material=leaf_mat, parent=root_empty)
            created_objs.append(foliage_obj.name)

        # 3. Optional Grass Meadow Ground Disc
        if params.get("withGround", True):
            bm_ground = bmesh.new()
            bmesh.ops.create_circle(bm_ground, cap_ends=True, cap_tris=False, segments=48 if not is_roblox else 20, radius=height * 0.65)
            for f in bm_ground.faces:
                f.smooth = True
            ground_mat = _make_foliage_material(season="summer", name="Zulvako_MeadowGround")
            ground_obj = _create_mesh_obj(f"{root_name}_Ground", bm_ground, col, material=ground_mat, parent=root_empty)
            created_objs.append(ground_obj.name)

    elif preset == "rock_formation":
        bm = bmesh.new()
        for idx in range(5):
            ang = idx * 1.25
            dist = 0.0 if idx == 0 else rng.uniform(0.9, 1.8)
            rad = 1.6 if idx == 0 else rng.uniform(0.65, 1.2)
            res = bmesh.ops.create_icosphere(bm, subdivisions=3 if not is_roblox else 2, radius=rad)
            offset = Vector((math.cos(ang) * dist, math.sin(ang) * dist, rad * 0.45))
            for v in res["verts"]:
                n = math.sin(v.co.x * 2.4 + idx) * math.cos(v.co.y * 2.7 - idx)
                v.co.x *= 1.1 + 0.35 * n
                v.co.y *= 1.0 + 0.30 * n
                v.co.z = max(-rad * 0.45, v.co.z * (0.85 + 0.25 * n))
                v.co += origin + offset
        rock_mat = bpy.data.materials.new("Zulvako_Rock_PBR")
        rock_mat.use_nodes = True
        rock_mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.28, 0.30, 0.33, 1.0)
        rock_mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.85
        rock_obj = _create_mesh_obj(params.get("name") or "HD_RockFormation", bm, col, material=rock_mat)
        created_objs.append(rock_obj.name)

    elif preset == "crystal_cluster":
        bm = bmesh.new()
        for idx in range(9):
            ang = idx * 0.78
            dist = 0.0 if idx == 0 else rng.uniform(0.35, 1.1)
            h_c = 2.6 if idx == 0 else rng.uniform(1.0, 2.1)
            r_c = 0.38 if idx == 0 else rng.uniform(0.16, 0.30)
            tilt_x = 0.0 if idx == 0 else math.cos(ang) * rng.uniform(0.2, 0.55)
            tilt_y = 0.0 if idx == 0 else math.sin(ang) * rng.uniform(0.2, 0.55)
            base_p = origin + Vector((math.cos(ang) * dist, math.sin(ang) * dist, 0.0))
            mid_p = base_p + Vector((tilt_x * h_c * 0.7, tilt_y * h_c * 0.7, h_c * 0.72))
            tip_p = base_p + Vector((tilt_x * h_c, tilt_y * h_c, h_c))
            _build_tapered_tube(bm, [base_p, mid_p, tip_p], [r_c, r_c * 0.88, 0.015], radial_segs=6)
        for f in bm.faces:
            f.smooth = False
        c_obj = _create_mesh_obj(params.get("name") or "HD_CrystalCluster", bm, col)
        _create_pbr_material({
            "name": "Zulvako_Crystal_PBR",
            "baseColor": params.get("color") or "#38BDF8",
            "roughness": 0.12,
            "metallic": 0.1,
            "emissionColor": params.get("color") or "#38BDF8",
            "emissionStrength": 1.8,
            "object": c_obj.name,
        })
        created_objs.append(c_obj.name)

    elif preset == "sword_weapon":
        bm_blade = bmesh.new()
        _build_tapered_tube(
            bm_blade,
            [origin + Vector((0, 0, 0.6)), origin + Vector((0, 0, 2.8)), origin + Vector((0, 0, 3.35))],
            [0.14, 0.11, 0.01],
            radial_segs=4,
        )
        for v in bm_blade.verts:
            v.co.y *= 0.28
        for f in bm_blade.faces:
            f.smooth = False
        blade_obj = _create_mesh_obj("Sword_Blade", bm_blade, col)
        _create_pbr_material({"name": "Sword_Steel", "baseColor": "#E2E8F0", "metallic": 0.95, "roughness": 0.18, "object": blade_obj.name})

        bm_hilt = bmesh.new()
        _build_tapered_tube(bm_hilt, [origin, origin + Vector((0, 0, 0.6))], [0.055, 0.06], radial_segs=12)
        _build_tapered_tube(bm_hilt, [origin + Vector((-0.45, 0, 0.6)), origin + Vector((0.45, 0, 0.6))], [0.07, 0.07], radial_segs=8)
        hilt_obj = _create_mesh_obj("Sword_Hilt", bm_hilt, col, parent=blade_obj)
        _create_pbr_material({"name": "Sword_GoldGuard", "baseColor": "#F59E0B", "metallic": 0.85, "roughness": 0.28, "object": hilt_obj.name})
        created_objs.extend([blade_obj.name, hilt_obj.name])

    else:
        return {"ok": False, "error": f"Unknown procedural preset: '{preset}'. Supported: hd_tree, rock_formation, crystal_cluster, sword_weapon"}

    # Setup lighting + sky + camera if requested (default True)
    if params.get("setupScene", True):
        _handle_command({"action": "setup_studio_lighting", "params": {"preset": "three_point", "target": [origin.x, origin.y, origin.z + 3.0]}})
        _handle_command({"action": "set_world_environment", "params": {"color": "#87B5E5", "strength": 0.85}})
        _handle_command({"action": "frame_object_camera", "params": {"distanceMultiplier": 2.1, "elevationDeg": 18.0, "azimuthDeg": 32.0}})

    # Switch live GUI viewport to MATERIAL preview & frame all so user immediately sees colors & textures!
    vp_info = _refresh_live_viewports(shading_type="MATERIAL", frame_all=True)

    total_tris = sum(_count_tris(bpy.data.objects[n]) for n in created_objs if n in bpy.data.objects)
    return {
        "ok": True,
        "preset": preset,
        "detailLevel": detail,
        "createdObjects": created_objs,
        "totalTriangles": total_tris,
        "liveViewport": vp_info,
    }


def _export_roblox_asset(params):
    out_path = os.path.abspath(params.get("output_path") or params.get("outputPath") or os.path.join(os.getcwd(), "roblox_asset.fbx"))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    fmt = (params.get("format") or os.path.splitext(out_path)[1].lstrip(".") or "fbx").lower()
    include_anim = bool(params.get("include_animation", params.get("includeAnimation", False)))
    apply_transforms = bool(params.get("apply_transforms", params.get("applyTransforms", True)))
    global_scale = float(params.get("global_scale", params.get("globalScale", 0.01)))
    object_names = params.get("objects")

    targets = []
    for obj in bpy.context.scene.objects:
        if object_names and obj.name not in object_names:
            continue
        if obj.type in ("MESH", "ARMATURE"):
            targets.append(obj)

    if not targets:
        return {"ok": False, "error": "No MESH or ARMATURE objects found to export"}

    _select_only(targets)
    if apply_transforms:
        try:
            bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        except Exception:
            pass

    warnings = []
    tri_report = {}
    for obj in targets:
        if obj.type == "MESH" and obj.data:
            tris = _count_tris(obj)
            tri_report[obj.name] = tris
            if tris > 10000:
                warnings.append(f"Mesh '{obj.name}' has {tris} triangles (exceeds Roblox 10,000-tri MeshPart limit)")

    if fmt in ("glb", "gltf"):
        bpy.ops.export_scene.gltf(
            filepath=out_path,
            use_selection=True,
            export_format="GLB" if fmt == "glb" else "GLTF_SEPARATE",
            export_animations=include_anim,
        )
    elif fmt == "obj":
        if hasattr(bpy.ops.wm, "obj_export"):
            bpy.ops.wm.obj_export(filepath=out_path, export_selected_objects=True)
        else:
            bpy.ops.export_scene.obj(filepath=out_path, use_selection=True)
    else:
        bpy.ops.export_scene.fbx(
            filepath=out_path,
            use_selection=True,
            global_scale=global_scale,
            apply_unit_scale=True,
            apply_scale_options="FBX_SCALE_ALL",
            use_mesh_modifiers=True,
            mesh_smooth_type="FACE",
            add_leaf_bones=False,
            use_armature_deform_only=True,
            bake_anim=include_anim,
            path_mode="COPY",
            embed_textures=True,
        )

    return {
        "ok": True,
        "output_path": out_path,
        "format": fmt,
        "sizeBytes": os.path.getsize(out_path) if os.path.exists(out_path) else 0,
        "exported_objects": [o.name for o in targets],
        "triangles": tri_report,
        "warnings": warnings,
    }


def _handle_command(req):
    action = req.get("action")
    params = req.get("params") or {}

    if action == "ping":
        return {"ok": True, "blender_version": bpy.app.version_string, "background": IS_BACKGROUND, "port": PORT}

    if action == "shutdown":
        shutdown_flag.set()
        return {"ok": True, "message": "Shutting down Blender remote daemon"}

    if action == "get_scene_info":
        return {"ok": True, "scene": _safe_scene_summary()}

    if action == "new_scene":
        scene = _get_scene()
        for obj in list(bpy.data.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        for mesh in list(bpy.data.meshes):
            if mesh.users == 0:
                bpy.data.meshes.remove(mesh)
        for mat in list(bpy.data.materials):
            if mat.users == 0:
                bpy.data.materials.remove(mat)
        return {"ok": True, "objectCount": len(scene.objects)}

    if action == "open_blend":
        fp = os.path.abspath(params.get("filePath") or params.get("filepath") or "")
        if not fp or not os.path.exists(fp):
            return {"ok": False, "error": f"Blend file not found: {fp}"}
        bpy.ops.wm.open_mainfile(filepath=fp)
        return {"ok": True, "filepath": fp, "scene": _safe_scene_summary()}

    if action == "save_blend":
        out_path = os.path.abspath(params.get("output_path") or params.get("outputPath") or bpy.data.filepath or os.path.join(os.getcwd(), "scene.blend"))
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=out_path)
        return {"ok": True, "filepath": out_path}

    if action == "inspect_object":
        obj = bpy.data.objects.get(params.get("name", ""))
        if not obj:
            return {"ok": False, "error": f"Object not found: {params.get('name')}"}
        info = {
            "name": obj.name,
            "type": obj.type,
            "location": [round(v, 4) for v in obj.location],
            "rotation_deg": [round(math.degrees(v), 2) for v in obj.rotation_euler],
            "scale": [round(v, 4) for v in obj.scale],
            "parent": obj.parent.name if obj.parent else None,
            "children": [c.name for c in obj.children],
            "boundingBox": _world_bbox(obj),
            "modifiers": [{"name": m.name, "type": m.type} for m in obj.modifiers],
            "vertexGroups": [g.name for g in obj.vertex_groups],
        }
        if obj.type == "MESH" and obj.data:
            info["vertices"] = len(obj.data.vertices)
            info["edges"] = len(obj.data.edges)
            info["polygons"] = len(obj.data.polygons)
            info["triangles"] = _count_tris(obj)
            info["uvLayers"] = [uv.name for uv in obj.data.uv_layers]
            info["materials"] = [m.name for m in obj.data.materials if m]
        return {"ok": True, "object": info}

    if action == "create_primitive":
        prim = str(params.get("type") or params.get("primitive") or "cube").lower()
        loc = tuple(_parse_vec3(params.get("location"), (0, 0, 0)))
        rot_deg = _parse_vec3(params.get("rotation"), (0, 0, 0))
        rot = tuple(math.radians(a) for a in rot_deg)
        scale = _parse_vec3(params.get("scale"), (1, 1, 1))
        size = float(params.get("size", 2.0))

        if prim == "cube":
            bpy.ops.mesh.primitive_cube_add(size=size, location=loc, rotation=rot)
        elif prim in ("sphere", "uv_sphere"):
            bpy.ops.mesh.primitive_uv_sphere_add(radius=size * 0.5, segments=int(params.get("segments", 32)), ring_count=int(params.get("rings", 16)), location=loc, rotation=rot)
        elif prim == "icosphere":
            bpy.ops.mesh.primitive_ico_sphere_add(radius=size * 0.5, subdivisions=int(params.get("subdivisions", 2)), location=loc, rotation=rot)
        elif prim == "cylinder":
            bpy.ops.mesh.primitive_cylinder_add(vertices=int(params.get("vertices", 32)), radius=size * 0.5, depth=float(params.get("depth", size)), location=loc, rotation=rot)
        elif prim == "cone":
            bpy.ops.mesh.primitive_cone_add(vertices=int(params.get("vertices", 32)), radius1=size * 0.5, depth=float(params.get("depth", size)), location=loc, rotation=rot)
        elif prim == "torus":
            bpy.ops.mesh.primitive_torus_add(major_radius=size * 0.5, minor_radius=size * 0.15, location=loc, rotation=rot)
        elif prim == "plane":
            bpy.ops.mesh.primitive_plane_add(size=size, location=loc, rotation=rot)
        elif prim == "monkey":
            bpy.ops.mesh.primitive_monkey_add(size=size, location=loc, rotation=rot)
        elif prim == "empty":
            bpy.ops.object.empty_add(type="PLAIN_AXES", location=loc, rotation=rot)
        elif prim == "text":
            bpy.ops.object.text_add(location=loc, rotation=rot)
            if params.get("text"):
                bpy.context.active_object.data.body = str(params["text"])
        else:
            return {"ok": False, "error": f"Unknown primitive type: {prim}"}

        obj = bpy.context.active_object
        obj.scale = scale
        if params.get("name"):
            obj.name = str(params["name"])
        if params.get("color") and obj.type == "MESH":
            _create_pbr_material({"name": f"{obj.name}_Mat", "baseColor": params["color"], "object": obj.name})
        return {"ok": True, "name": obj.name, "type": obj.type, "triangles": _count_tris(obj)}

    if action == "transform_object":
        obj = bpy.data.objects.get(params.get("name", ""))
        if not obj:
            return {"ok": False, "error": f"Object not found: {params.get('name')}"}
        if params.get("location") is not None:
            obj.location = _parse_vec3(params["location"])
        if params.get("rotation") is not None:
            deg = _parse_vec3(params["rotation"])
            obj.rotation_euler = Euler((math.radians(deg.x), math.radians(deg.y), math.radians(deg.z)), "XYZ")
        if params.get("scale") is not None:
            obj.scale = _parse_vec3(params["scale"], (1, 1, 1))
        if params.get("applyTransforms"):
            _select_only([obj])
            bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        return {
            "ok": True,
            "name": obj.name,
            "location": [round(v, 4) for v in obj.location],
            "rotation_deg": [round(math.degrees(v), 2) for v in obj.rotation_euler],
            "scale": [round(v, 4) for v in obj.scale],
        }

    if action == "duplicate_object":
        obj = bpy.data.objects.get(params.get("name", ""))
        if not obj:
            return {"ok": False, "error": f"Object not found: {params.get('name')}"}
        count = max(1, int(params.get("count", 1)))
        offset = _parse_vec3(params.get("offset"), (2, 0, 0))
        created = []
        for i in range(1, count + 1):
            dup = obj.copy()
            if obj.data:
                dup.data = obj.data.copy()
            dup.location = obj.location + (offset * i)
            if params.get("newName"):
                dup.name = f"{params['newName']}_{i}" if count > 1 else str(params["newName"])
            bpy.context.collection.objects.link(dup)
            created.append(dup.name)
        return {"ok": True, "count": len(created), "created": created}

    if action == "delete_objects":
        names = params.get("names") or ([params["name"]] if params.get("name") else [])
        deleted = []
        for n in names:
            obj = bpy.data.objects.get(n)
            if obj:
                bpy.data.objects.remove(obj, do_unlink=True)
                deleted.append(n)
        return {"ok": True, "deletedCount": len(deleted), "deleted": deleted}

    if action == "add_modifier":
        obj = bpy.data.objects.get(params.get("object") or params.get("name") or "")
        if not obj:
            return {"ok": False, "error": "Target object not found"}
        mod_type = str(params.get("modifierType") or params.get("type") or "BEVEL").upper()
        mod_name = params.get("modifierName") or mod_type.title()
        mod = obj.modifiers.new(name=mod_name, type=mod_type)
        for k, v in (params.get("settings") or {}).items():
            if hasattr(mod, k):
                if k == "object" and isinstance(v, str):
                    setattr(mod, k, bpy.data.objects.get(v))
                else:
                    setattr(mod, k, v)
        applied = False
        if params.get("apply"):
            _select_only([obj])
            bpy.ops.object.modifier_apply(modifier=mod.name)
            applied = True
        return {"ok": True, "object": obj.name, "modifier": mod_name, "type": mod_type, "applied": applied, "triangles": _count_tris(obj)}

    if action == "boolean_op":
        target = bpy.data.objects.get(params.get("target", ""))
        cutter = bpy.data.objects.get(params.get("cutter", ""))
        if not target or not cutter:
            return {"ok": False, "error": "Both 'target' and 'cutter' objects must exist"}
        op = str(params.get("operation") or params.get("mode") or "DIFFERENCE").upper()
        mod = target.modifiers.new(name="ZulvakoBoolean", type="BOOLEAN")
        mod.operation = op
        mod.object = cutter
        if params.get("apply", True):
            _select_only([target])
            bpy.ops.object.modifier_apply(modifier=mod.name)
        if params.get("deleteCutter", True):
            bpy.data.objects.remove(cutter, do_unlink=True)
        return {"ok": True, "target": target.name, "mode": op, "triangles": _count_tris(target)}

    if action == "auto_uv_unwrap":
        names = params.get("objects") or ([params["object"]] if params.get("object") else [o.name for o in bpy.context.scene.objects if o.type == "MESH"])
        method = str(params.get("method") or "smart").lower()
        unwrapped = []
        for n in names:
            obj = bpy.data.objects.get(n)
            if not obj or obj.type != "MESH":
                continue
            _select_only([obj])
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.select_all(action="SELECT")
            if method == "cube":
                bpy.ops.uv.cube_project()
            elif method == "lightmap":
                bpy.ops.uv.lightmap_pack()
            else:
                bpy.ops.uv.smart_project(angle_limit=math.radians(float(params.get("angleLimit", 66.0))), island_margin=float(params.get("margin", 0.02)))
            bpy.ops.object.mode_set(mode="OBJECT")
            unwrapped.append(obj.name)
        return {"ok": True, "method": method, "unwrapped": unwrapped}

    if action == "optimize_for_roblox":
        names = params.get("objects") or [o.name for o in bpy.context.scene.objects if o.type == "MESH"]
        max_tris = int(params.get("maxTriangles", 10000))
        report = []
        for n in names:
            obj = bpy.data.objects.get(n)
            if not obj or obj.type != "MESH":
                continue
            _select_only([obj])
            before = _count_tris(obj)
            try:
                bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
            except Exception:
                pass
            if params.get("recalcNormals", True):
                bpy.ops.object.mode_set(mode="EDIT")
                bpy.ops.mesh.select_all(action="SELECT")
                bpy.ops.mesh.normals_make_consistent(inside=False)
                bpy.ops.object.mode_set(mode="OBJECT")
            if before > max_tris and before > 0:
                ratio = max(0.05, min(0.98, (max_tris * 0.92) / float(before)))
                dec = obj.modifiers.new(name="ZulvakoRobloxDecimate", type="DECIMATE")
                dec.ratio = ratio
                bpy.ops.object.modifier_apply(modifier=dec.name)
            if not obj.data.uv_layers:
                bpy.ops.object.mode_set(mode="EDIT")
                bpy.ops.mesh.select_all(action="SELECT")
                bpy.ops.uv.smart_project(island_margin=0.02)
                bpy.ops.object.mode_set(mode="OBJECT")
            after = _count_tris(obj)
            report.append({"name": obj.name, "trianglesBefore": before, "trianglesAfter": after, "robloxReady": after <= max_tris})
        return {"ok": True, "maxTriangles": max_tris, "optimized": report}

    if action == "validate_roblox_asset":
        names = params.get("objects") or [o.name for o in bpy.context.scene.objects if o.type == "MESH"]
        max_tris = int(params.get("maxTriangles", 10000))
        checks = []
        all_ok = True
        for n in names:
            obj = bpy.data.objects.get(n)
            if not obj or obj.type != "MESH":
                continue
            tris = _count_tris(obj)
            issues = []
            if tris > max_tris:
                issues.append(f"Triangles ({tris}) exceed Roblox limit ({max_tris})")
            if not obj.data.uv_layers:
                issues.append("Missing UV map (required for textures / SurfaceAppearance)")
            if any(abs(s - 1.0) > 1e-3 for s in obj.scale):
                issues.append(f"Unapplied non-uniform/non-unit scale: {[round(s,3) for s in obj.scale]}")
            if issues:
                all_ok = False
            checks.append({"name": obj.name, "triangles": tris, "uvLayers": len(obj.data.uv_layers), "issues": issues, "ready": len(issues) == 0})
        return {"ok": True, "allReady": all_ok, "checked": checks}

    if action == "create_armature":
        rig_type = str(params.get("rigType") or "R15").upper()
        name = params.get("name") or f"Zulvako_{rig_type}_Rig"
        arm_data = bpy.data.armatures.new(name)
        arm_obj = bpy.data.objects.new(name, arm_data)
        bpy.context.collection.objects.link(arm_obj)
        _select_only([arm_obj])
        bpy.ops.object.mode_set(mode="EDIT")

        bones_def = (
            [
                ("HumanoidRootPart", (0, 0, 1.0), (0, 0, 1.15), None),
                ("LowerTorso", (0, 0, 1.0), (0, 0, 1.25), "HumanoidRootPart"),
                ("UpperTorso", (0, 0, 1.25), (0, 0, 1.55), "LowerTorso"),
                ("Head", (0, 0, 1.55), (0, 0, 1.85), "UpperTorso"),
                ("LeftUpperArm", (-0.28, 0, 1.5), (-0.42, 0, 1.2), "UpperTorso"),
                ("LeftLowerArm", (-0.42, 0, 1.2), (-0.46, 0, 0.92), "LeftUpperArm"),
                ("LeftHand", (-0.46, 0, 0.92), (-0.48, 0, 0.8), "LeftLowerArm"),
                ("RightUpperArm", (0.28, 0, 1.5), (0.42, 0, 1.2), "UpperTorso"),
                ("RightLowerArm", (0.42, 0, 1.2), (0.46, 0, 0.92), "RightUpperArm"),
                ("RightHand", (0.46, 0, 0.92), (0.48, 0, 0.8), "RightLowerArm"),
                ("LeftUpperLeg", (-0.12, 0, 1.0), (-0.12, 0, 0.55), "LowerTorso"),
                ("LeftLowerLeg", (-0.12, 0, 0.55), (-0.12, 0, 0.12), "LeftUpperLeg"),
                ("LeftFoot", (-0.12, 0, 0.12), (-0.12, -0.15, 0.0), "LeftLowerLeg"),
                ("RightUpperLeg", (0.12, 0, 1.0), (0.12, 0, 0.55), "LowerTorso"),
                ("RightLowerLeg", (0.12, 0, 0.55), (0.12, 0, 0.12), "RightUpperLeg"),
                ("RightFoot", (0.12, 0, 0.12), (0.12, -0.15, 0.0), "RightLowerLeg"),
            ]
            if rig_type == "R15"
            else [
                ("HumanoidRootPart", (0, 0, 1.0), (0, 0, 1.2), None),
                ("Torso", (0, 0, 1.0), (0, 0, 1.55), "HumanoidRootPart"),
                ("Head", (0, 0, 1.55), (0, 0, 1.85), "Torso"),
                ("Left Arm", (-0.32, 0, 1.5), (-0.32, 0, 0.85), "Torso"),
                ("Right Arm", (0.32, 0, 1.5), (0.32, 0, 0.85), "Torso"),
                ("Left Leg", (-0.13, 0, 1.0), (-0.13, 0, 0.0), "Torso"),
                ("Right Leg", (0.13, 0, 1.0), (0.13, 0, 0.0), "Torso"),
            ]
        )
        created_bones = {}
        for bname, head, tail, parent_name in bones_def:
            eb = arm_data.edit_bones.new(bname)
            eb.head = Vector(head)
            eb.tail = Vector(tail)
            if parent_name and parent_name in created_bones:
                eb.parent = created_bones[parent_name]
            created_bones[bname] = eb
        bpy.ops.object.mode_set(mode="OBJECT")
        return {"ok": True, "name": arm_obj.name, "rigType": rig_type, "bonesCount": len(created_bones)}

    if action == "import_model":
        fp = os.path.abspath(params.get("filePath") or params.get("filepath") or "")
        if not fp or not os.path.exists(fp):
            return {"ok": False, "error": f"Model file not found: {fp}"}
        ext = os.path.splitext(fp)[1].lower().lstrip(".")
        before = set(o.name for o in bpy.context.scene.objects)
        if ext == "fbx":
            bpy.ops.import_scene.fbx(filepath=fp)
        elif ext in ("glb", "gltf"):
            bpy.ops.import_scene.gltf(filepath=fp)
        elif ext == "obj":
            if hasattr(bpy.ops.wm, "obj_import"):
                bpy.ops.wm.obj_import(filepath=fp)
            else:
                bpy.ops.import_scene.obj(filepath=fp)
        elif ext == "stl":
            if hasattr(bpy.ops.wm, "stl_import"):
                bpy.ops.wm.stl_import(filepath=fp)
            else:
                bpy.ops.import_mesh.stl(filepath=fp)
        else:
            return {"ok": False, "error": f"Unsupported import format: .{ext}"}
        added = [o.name for o in bpy.context.scene.objects if o.name not in before]
        return {"ok": True, "filePath": fp, "format": ext, "importedObjects": added}

    if action == "create_pbr_material":
        return _create_pbr_material(params)

    if action == "assign_material":
        mat = bpy.data.materials.get(params.get("material", ""))
        if not mat:
            return {"ok": False, "error": f"Material not found: {params.get('material')}"}
        names = params.get("objects") or ([params["object"]] if params.get("object") else [])
        assigned = []
        for n in names:
            obj = bpy.data.objects.get(n)
            if obj and hasattr(obj.data, "materials"):
                if len(obj.data.materials) == 0:
                    obj.data.materials.append(mat)
                else:
                    obj.data.materials[0] = mat
                assigned.append(obj.name)
        return {"ok": True, "material": mat.name, "assignedTo": assigned}

    if action == "setup_studio_lighting":
        preset = str(params.get("preset") or "three_point").lower()
        if params.get("clearExistingLights", True):
            for o in list(bpy.context.scene.objects):
                if o.type == "LIGHT":
                    bpy.data.objects.remove(o, do_unlink=True)
        configs = {
            "three_point": [
                ("Key_Light", "AREA", (5, -5, 6), 500, (1.0, 0.96, 0.92), 4.0),
                ("Fill_Light", "AREA", (-6, -3, 3.5), 180, (0.85, 0.92, 1.0), 5.0),
                ("Rim_Light", "AREA", (0, 6, 5), 320, (0.95, 0.98, 1.0), 3.0),
            ],
            "product": [
                ("Top_Softbox", "AREA", (0, 0, 7), 450, (1.0, 1.0, 1.0), 6.0),
                ("Left_Softbox", "AREA", (-6, -4, 3), 260, (0.95, 0.98, 1.0), 5.0),
                ("Right_Softbox", "AREA", (6, -4, 3), 260, (1.0, 0.96, 0.9), 5.0),
            ],
            "dramatic": [
                ("Key_Spot", "SPOT", (5, -4, 7), 1200, (1.0, 0.88, 0.72), 2.0),
                ("Back_Rim", "AREA", (-4, 5, 4), 400, (0.35, 0.65, 1.0), 2.5),
            ],
            "cyberpunk": [
                ("Neon_Cyan", "AREA", (-5, -4, 4), 450, (0.1, 0.9, 1.0), 4.0),
                ("Neon_Magenta", "AREA", (5, -3, 4), 450, (1.0, 0.15, 0.75), 4.0),
                ("Rim_Violet", "AREA", (0, 6, 5), 300, (0.6, 0.25, 1.0), 3.0),
            ],
            "outdoor": [
                ("Sun_Main", "SUN", (6, -6, 10), 4.0, (1.0, 0.96, 0.88), 1.0),
            ],
            "softbox": [
                ("Softbox_Main", "AREA", (4, -5, 6), 400, (1.0, 1.0, 1.0), 7.0),
                ("Softbox_Fill", "AREA", (-5, -4, 4), 220, (0.95, 0.97, 1.0), 7.0),
            ],
        }
        chosen = configs.get(preset, configs["three_point"])
        target = _parse_vec3(params.get("target"), (0, 0, 0.5))
        created = []
        for lname, ltype, pos, energy, col, sz in chosen:
            ldata = bpy.data.lights.new(name=lname, type=ltype)
            ldata.energy = energy
            ldata.color = col
            if ltype == "AREA":
                ldata.size = sz
            lobj = bpy.data.objects.new(name=lname, object_data=ldata)
            lobj.location = Vector(pos)
            bpy.context.collection.objects.link(lobj)
            _point_object_at(lobj, target)
            created.append(lobj.name)
        return {"ok": True, "preset": preset, "lights": created}

    if action == "set_world_environment":
        world = bpy.context.scene.world
        if not world:
            world = bpy.data.worlds.new("World")
            bpy.context.scene.world = world
        world.use_nodes = True
        nodes = world.node_tree.nodes
        links = world.node_tree.links
        nodes.clear()
        out = nodes.new("ShaderNodeOutputWorld")
        bg = nodes.new("ShaderNodeBackground")
        bg.inputs["Strength"].default_value = float(params.get("strength", 1.0))
        links.new(bg.outputs["Background"], out.inputs["Surface"])
        hdri = params.get("hdriPath")
        if hdri and os.path.exists(hdri):
            env = nodes.new("ShaderNodeTexEnvironment")
            env.image = bpy.data.images.load(os.path.abspath(hdri), check_existing=True)
            links.new(env.outputs["Color"], bg.inputs["Color"])
        elif params.get("color") is not None:
            bg.inputs["Color"].default_value = _parse_rgba(params["color"], (0.05, 0.06, 0.08, 1.0))
        return {"ok": True, "world": world.name, "hdri": bool(hdri)}

    if action == "setup_camera":
        cam_name = params.get("name") or "Camera"
        cam_obj = bpy.data.objects.get(cam_name)
        if not cam_obj or cam_obj.type != "CAMERA":
            cam_data = bpy.data.cameras.new(cam_name)
            cam_obj = bpy.data.objects.new(cam_name, cam_data)
            bpy.context.collection.objects.link(cam_obj)
        cam_obj.location = _parse_vec3(params.get("location"), (6, -6, 4))
        target = _parse_vec3(params.get("lookAt"), (0, 0, 0.5))
        _point_object_at(cam_obj, target)
        if params.get("focalLength"):
            cam_obj.data.lens = float(params["focalLength"])
        bpy.context.scene.camera = cam_obj
        return {"ok": True, "camera": cam_obj.name, "location": [round(v, 3) for v in cam_obj.location]}

    if action == "frame_object_camera":
        target_name = params.get("object")
        targets = [bpy.data.objects[target_name]] if target_name and target_name in bpy.data.objects else [o for o in bpy.context.scene.objects if o.type == "MESH"]
        if not targets:
            return {"ok": False, "error": "No mesh objects found to frame"}
        all_corners = [o.matrix_world @ Vector(c) for o in targets for c in o.bound_box]
        mn = Vector((min(c.x for c in all_corners), min(c.y for c in all_corners), min(c.z for c in all_corners)))
        mx = Vector((max(c.x for c in all_corners), max(c.y for c in all_corners), max(c.z for c in all_corners)))
        center = (mn + mx) * 0.5
        radius = max((mx - mn).length * 0.5, 0.5)
        dist = radius * float(params.get("distanceMultiplier", 2.6))
        az = math.radians(float(params.get("azimuthDeg", 35.0)))
        el = math.radians(float(params.get("elevationDeg", 25.0)))
        cam_pos = center + Vector((math.sin(az) * math.cos(el) * dist, -math.cos(az) * math.cos(el) * dist, math.sin(el) * dist))
        return _handle_command({"action": "setup_camera", "params": {"location": list(cam_pos), "lookAt": list(center), "focalLength": params.get("focalLength", 50)}})

    if action == "set_keyframe":
        obj = bpy.data.objects.get(params.get("object") or params.get("name") or "")
        if not obj:
            return {"ok": False, "error": "Target object not found"}
        frame = int(params.get("frame", 1))
        bpy.context.scene.frame_set(frame)
        if params.get("location") is not None:
            obj.location = _parse_vec3(params["location"])
            obj.keyframe_insert(data_path="location", frame=frame)
        if params.get("rotation") is not None:
            deg = _parse_vec3(params["rotation"])
            obj.rotation_euler = Euler((math.radians(deg.x), math.radians(deg.y), math.radians(deg.z)), "XYZ")
            obj.keyframe_insert(data_path="rotation_euler", frame=frame)
        if params.get("scale") is not None:
            obj.scale = _parse_vec3(params["scale"], (1, 1, 1))
            obj.keyframe_insert(data_path="scale", frame=frame)
        return {"ok": True, "object": obj.name, "frame": frame}

    if action == "set_timeline":
        scene = bpy.context.scene
        if params.get("fps"):
            scene.render.fps = int(params["fps"])
        if params.get("frameStart") is not None:
            scene.frame_start = int(params["frameStart"])
        if params.get("frameEnd") is not None:
            scene.frame_end = int(params["frameEnd"])
        return {"ok": True, "fps": scene.render.fps, "frameRange": [scene.frame_start, scene.frame_end]}

    if action == "bake_pbr_textures":
        obj = bpy.data.objects.get(params.get("object") or params.get("name") or "")
        if not obj or obj.type != "MESH":
            return {"ok": False, "error": "Target mesh object not found"}
        out_dir = os.path.abspath(params.get("outputDir") or os.getcwd())
        os.makedirs(out_dir, exist_ok=True)
        res = int(params.get("resolution", 1024))
        passes = params.get("passes") or ["DIFFUSE", "ROUGHNESS", "NORMAL"]
        scene = bpy.context.scene
        prev_engine = scene.render.engine
        scene.render.engine = "CYCLES"
        scene.cycles.samples = int(params.get("samples", 16))
        _select_only([obj])
        if not obj.data.uv_layers:
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.select_all(action="SELECT")
            bpy.ops.uv.smart_project(island_margin=0.02)
            bpy.ops.object.mode_set(mode="OBJECT")
        baked = {}
        for p in passes:
            pass_type = str(p).upper()
            img_name = f"{obj.name}_{pass_type.lower()}"
            img = bpy.data.images.new(img_name, width=res, height=res)
            for mat in obj.data.materials:
                if mat and mat.use_nodes:
                    tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
                    tex.image = img
                    mat.node_tree.nodes.active = tex
            bake_kwargs = {"type": pass_type}
            if pass_type == "DIFFUSE":
                scene.render.bake.use_pass_direct = False
                scene.render.bake.use_pass_indirect = False
                scene.render.bake.use_pass_color = True
            bpy.ops.object.bake(**bake_kwargs)
            fp = os.path.join(out_dir, f"{img_name}.png")
            img.filepath_raw = fp
            img.file_format = "PNG"
            img.save()
            baked[pass_type.lower()] = fp
        scene.render.engine = prev_engine
        return {"ok": True, "object": obj.name, "resolution": res, "bakedFiles": baked}

    if action == "execute_python":
        code = params.get("code", "")
        if not code.strip():
            return {"ok": False, "error": "Empty python code"}
        stdout_buf = io.StringIO()
        stderr_buf = io.StringIO()
        script_file = params.get("filePath") or "<zulvako_blender_mcp>"
        ns = {
            "__name__": "__main__",
            "__file__": script_file,
            "bpy": bpy,
            "bmesh": bmesh,
            "math": math,
            "Vector": Vector,
            "Euler": Euler,
            "RESULT": None,
        }
        try:
            with redirect_stdout(stdout_buf), redirect_stderr(stderr_buf):
                exec(compile(code, script_file, "exec"), ns, ns)
            return {
                "ok": True,
                "stdout": stdout_buf.getvalue(),
                "stderr": stderr_buf.getvalue(),
                "result": ns.get("RESULT"),
                "scene_summary": {"object_count": len(bpy.context.scene.objects), "filepath": bpy.data.filepath},
            }
        except Exception:
            return {
                "ok": False,
                "stdout": stdout_buf.getvalue(),
                "stderr": stderr_buf.getvalue(),
                "error": traceback.format_exc(),
            }

    if action == "render_image":
        out_path = os.path.abspath(params.get("output_path") or params.get("outputPath") or os.path.join(os.getcwd(), "render.png"))
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        scene = bpy.context.scene
        if not scene.camera:
            _handle_command({"action": "frame_object_camera", "params": {}})
        _set_render_engine(scene, params.get("engine"))
        if params.get("width"):
            scene.render.resolution_x = int(params["width"])
        if params.get("height"):
            scene.render.resolution_y = int(params["height"])
        if params.get("samples"):
            if scene.render.engine == "CYCLES":
                scene.cycles.samples = int(params["samples"])
            elif hasattr(scene.eevee, "taa_render_samples"):
                scene.eevee.taa_render_samples = int(params["samples"])
        if params.get("transparent") is not None:
            scene.render.film_transparent = bool(params["transparent"])
        if params.get("frame") is not None:
            scene.frame_set(int(params["frame"]))
        scene.render.image_settings.file_format = params.get("format", "PNG")
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        return {"ok": True, "output_path": out_path, "engine": scene.render.engine, "resolution": [scene.render.resolution_x, scene.render.resolution_y]}

    if action == "render_turntable_preview":
        out_dir = os.path.abspath(params.get("outputDir") or os.getcwd())
        os.makedirs(out_dir, exist_ok=True)
        angles = params.get("angles") or [0, 45, 90, 180]
        width = int(params.get("width", 640))
        height = int(params.get("height", 480))
        samples = int(params.get("samples", 32))
        engine = params.get("engine") or "BLENDER_EEVEE"
        renders = []
        for ang in angles:
            _handle_command({"action": "frame_object_camera", "params": {"object": params.get("object"), "azimuthDeg": ang, "elevationDeg": params.get("elevationDeg", 25)}})
            fp = os.path.join(out_dir, f"preview_{ang}deg.png")
            r = _handle_command({"action": "render_image", "params": {"outputPath": fp, "engine": engine, "width": width, "height": height, "samples": samples}})
            renders.append({"angleDeg": ang, "path": r.get("output_path")})
        return {"ok": True, "renders": renders}

    if action == "render_video":
        out_path = os.path.abspath(params.get("output_path") or params.get("outputPath") or os.path.join(os.getcwd(), "animation.mp4"))
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        scene = bpy.context.scene
        _set_render_engine(scene, params.get("engine"))
        if params.get("width"):
            scene.render.resolution_x = int(params["width"])
        if params.get("height"):
            scene.render.resolution_y = int(params["height"])
        if params.get("fps"):
            scene.render.fps = int(params["fps"])
        if params.get("frame_start", params.get("frameStart")) is not None:
            scene.frame_start = int(params.get("frame_start", params.get("frameStart")))
        if params.get("frame_end", params.get("frameEnd")) is not None:
            scene.frame_end = int(params.get("frame_end", params.get("frameEnd")))
        if params.get("samples") and scene.render.engine == "CYCLES":
            scene.cycles.samples = int(params["samples"])
        if hasattr(scene.render.image_settings, "media_type"):
            scene.render.image_settings.media_type = "VIDEO"
        else:
            scene.render.image_settings.file_format = "FFMPEG"
        scene.render.ffmpeg.format = "MPEG4"
        scene.render.ffmpeg.codec = "H264"
        scene.render.ffmpeg.constant_rate_factor = "HIGH"
        scene.render.filepath = out_path
        bpy.ops.render.render(animation=True)
        return {"ok": True, "output_path": out_path, "frames": [scene.frame_start, scene.frame_end], "fps": scene.render.fps}

    if action == "export_roblox_asset":
        return _export_roblox_asset(params)

    if action == "set_viewport_shading":
        mode = str(params.get("mode") or params.get("shading") or "MATERIAL").upper()
        if mode not in ("WIREFRAME", "SOLID", "MATERIAL", "RENDERED"):
            mode = "MATERIAL"
        info = _refresh_live_viewports(shading_type=mode, frame_all=bool(params.get("frameAll", True)))
        return {"ok": True, "shading": mode, **info}

    if action == "capture_viewport_screenshot":
        out_path = os.path.abspath(params.get("outputPath") or params.get("output_path") or os.path.join(os.getcwd(), "viewport_live.png"))
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        scene = _get_scene()
        if IS_BACKGROUND:
            return _handle_command({"action": "render_image", "params": {"outputPath": out_path, "width": params.get("width", 1280), "height": params.get("height", 720), "samples": 32}})
        if params.get("shading"):
            _refresh_live_viewports(shading_type=str(params["shading"]).upper(), frame_all=bool(params.get("frameAll", False)))
        vctx = _find_view3d_context()
        scene.render.image_settings.file_format = "PNG"
        scene.render.filepath = out_path
        if vctx:
            with bpy.context.temp_override(**vctx):
                bpy.ops.render.opengl(write_still=True, view_context=True)
        else:
            bpy.ops.render.render(write_still=True)
        return {"ok": True, "outputPath": out_path, "liveViewport": bool(vctx)}

    if action == "edit_mesh":
        obj = bpy.data.objects.get(params.get("object") or params.get("name") or "")
        if not obj or obj.type != "MESH":
            return {"ok": False, "error": f"Mesh object not found: {params.get('object') or params.get('name')}"}
        op = str(params.get("editOp") or params.get("mode") or "shade_smooth").lower()
        _select_only([obj])
        bm = bmesh.new()
        bm.from_mesh(obj.data)

        if op == "subdivide":
            cuts = max(1, min(6, int(params.get("cuts", 1))))
            smooth = float(params.get("smoothness", 0.0))
            bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=cuts, smooth=smooth, use_grid_fill=True)
            bm.to_mesh(obj.data)
        elif op == "bevel_edges":
            offset = float(params.get("offset", 0.05))
            segments = max(1, min(8, int(params.get("segments", 2))))
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=offset, segments=segments, affect="EDGES")
            bm.to_mesh(obj.data)
        elif op == "extrude_top":
            dist = float(params.get("distance", 0.5))
            top_faces = [f for f in bm.faces if f.normal.z > 0.6]
            if top_faces:
                res = bmesh.ops.extrude_face_region(bm, geom=top_faces)
                verts = [e for e in res["geom"] if isinstance(e, bmesh.types.BMVert)]
                bmesh.ops.translate(bm, vec=Vector((0, 0, dist)), verts=verts)
                bm.to_mesh(obj.data)
        elif op == "recalc_normals":
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
            bm.to_mesh(obj.data)
        elif op == "triangulate":
            bmesh.ops.triangulate(bm, faces=bm.faces[:])
            bm.to_mesh(obj.data)
        elif op == "merge_by_distance":
            dist = float(params.get("distance", 0.001))
            bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=dist)
            bm.to_mesh(obj.data)
        elif op in ("shade_smooth", "shade_flat"):
            smooth_val = op == "shade_smooth"
            for f in bm.faces:
                f.smooth = smooth_val
            bm.to_mesh(obj.data)
        elif op == "origin_to_bottom":
            bm.free()
            bbox = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
            min_z = min(v.z for v in bbox)
            cx = sum(v.x for v in bbox) / 8.0
            cy = sum(v.y for v in bbox) / 8.0
            delta_local = obj.matrix_world.inverted() @ Vector((cx, cy, min_z))
            obj.data.transform(obj.matrix_world.to_3x3().to_4x4().inverted() @ obj.matrix_world.to_3x3().to_4x4())
            for v in obj.data.vertices:
                v.co -= delta_local
            obj.location = Vector((cx, cy, min_z))
            obj.data.update()
            _refresh_live_viewports()
            return {"ok": True, "object": obj.name, "editOp": op, "triangles": _count_tris(obj)}
        else:
            bm.free()
            return {"ok": False, "error": f"Unknown editOp: {op}"}

        bm.free()
        obj.data.update()
        _refresh_live_viewports()
        return {"ok": True, "object": obj.name, "editOp": op, "vertices": len(obj.data.vertices), "triangles": _count_tris(obj)}

    if action == "sculpt_deform":
        obj = bpy.data.objects.get(params.get("object") or params.get("name") or "")
        if not obj or obj.type != "MESH":
            return {"ok": False, "error": f"Mesh object not found: {params.get('object') or params.get('name')}"}
        mode = str(params.get("mode") or "noise").lower()
        strength = float(params.get("strength", 0.15))
        freq = float(params.get("frequency", 2.5))
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bm.verts.ensure_lookup_table()
        bm.normal_update()
        for v in bm.verts:
            if mode == "noise":
                n = math.sin(v.co.x * freq * 1.7 + 0.5) * math.cos(v.co.y * freq * 1.9 - 0.3) * math.sin(v.co.z * freq * 1.3 + 1.1)
                v.co += v.normal * (n * strength)
            elif mode == "taper":
                factor = max(0.05, 1.0 - (v.co.z * strength))
                v.co.x *= factor
                v.co.y *= factor
            elif mode == "twist":
                ang = v.co.z * strength
                ca, sa = math.cos(ang), math.sin(ang)
                nx = v.co.x * ca - v.co.y * sa
                ny = v.co.x * sa + v.co.y * ca
                v.co.x, v.co.y = nx, ny
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.to_mesh(obj.data)
        bm.free()
        obj.data.update()
        _refresh_live_viewports()
        return {"ok": True, "object": obj.name, "mode": mode, "triangles": _count_tris(obj)}

    if action == "join_objects":
        names = params.get("objects") or []
        objs = [bpy.data.objects.get(n) for n in names if bpy.data.objects.get(n) and bpy.data.objects.get(n).type == "MESH"]
        if len(objs) < 2:
            return {"ok": False, "error": "Provide at least 2 existing MESH objects in 'objects'"}
        _select_only(objs)
        vctx = _find_view3d_context()
        if vctx:
            with bpy.context.temp_override(**vctx, active_object=objs[0], selected_objects=objs, selected_editable_objects=objs):
                bpy.ops.object.join()
        else:
            with bpy.context.temp_override(active_object=objs[0], selected_objects=objs, selected_editable_objects=objs):
                bpy.ops.object.join()
        if params.get("newName"):
            objs[0].name = str(params["newName"])
        _refresh_live_viewports()
        return {"ok": True, "joinedObject": objs[0].name, "triangles": _count_tris(objs[0])}

    if action == "parent_objects":
        parent_obj = bpy.data.objects.get(params.get("parent") or "")
        if not parent_obj:
            return {"ok": False, "error": f"Parent object not found: {params.get('parent')}"}
        children = []
        for cname in params.get("children") or []:
            ch = bpy.data.objects.get(cname)
            if ch and ch != parent_obj:
                mw = ch.matrix_world.copy()
                ch.parent = parent_obj
                ch.matrix_world = mw
                children.append(ch.name)
        _refresh_live_viewports()
        return {"ok": True, "parent": parent_obj.name, "children": children}

    if action == "generate_procedural_model":
        return _generate_procedural_model(params)

    if action == "create_curve_tube":
        pts = [_parse_vec3(p) for p in (params.get("points") or [[0, 0, 0], [0, 0, 2], [1, 0, 4]])]
        if len(pts) < 2:
            return {"ok": False, "error": "Provide at least 2 3D points"}
        name = params.get("name") or "CurveTube"
        curve_data = bpy.data.curves.new(name=name, type="CURVE")
        curve_data.dimensions = "3D"
        curve_data.bevel_depth = float(params.get("bevelDepth", 0.15))
        curve_data.bevel_resolution = max(0, min(16, int(params.get("bevelResolution", 6))))
        curve_data.use_fill_caps = bool(params.get("fillCaps", True))

        spline_type = str(params.get("splineType") or "CATMULL_ROM").upper()
        if spline_type == "POLY":
            sp = curve_data.splines.new("POLY")
            sp.points.add(len(pts) - 1)
            for i, p in enumerate(pts):
                sp.points[i].co = (p.x, p.y, p.z, 1.0)
        else:
            sp = curve_data.splines.new("BEZIER")
            sp.bezier_points.add(len(pts) - 1)
            for i, p in enumerate(pts):
                bp = sp.bezier_points[i]
                bp.co = p
                bp.handle_left_type = "AUTO"
                bp.handle_right_type = "AUTO"
                if params.get("taperEnd") is not None and len(pts) > 1:
                    t = i / (len(pts) - 1)
                    bp.radius = (1.0 - t) + float(params["taperEnd"]) * t

        sp.use_cyclic_u = bool(params.get("closed", False))
        obj = bpy.data.objects.new(name, curve_data)
        _get_collection().objects.link(obj)

        if params.get("convertToMesh", True):
            _select_only([obj])
            depsgraph = bpy.context.evaluated_depsgraph_get()
            eval_obj = obj.evaluated_get(depsgraph)
            mesh = bpy.data.meshes.new_from_object(eval_obj)
            mesh_obj = bpy.data.objects.new(name, mesh)
            mesh_obj.matrix_world = obj.matrix_world.copy()
            _get_collection().objects.link(mesh_obj)
            bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.curves.remove(curve_data)
            obj = mesh_obj

        if params.get("color"):
            _create_pbr_material({"name": f"{obj.name}_Mat", "baseColor": params["color"], "roughness": float(params.get("roughness", 0.5)), "object": obj.name})
        _refresh_live_viewports(shading_type="MATERIAL")
        return {"ok": True, "name": obj.name, "type": obj.type, "triangles": _count_tris(obj)}

    if action == "sculpt_brush_stroke":
        obj = bpy.data.objects.get(params.get("object") or params.get("name") or "")
        if not obj or obj.type != "MESH":
            return {"ok": False, "error": f"Mesh object not found: {params.get('object') or params.get('name')}"}
        brush = str(params.get("brush") or "draw").lower()
        center_w = _parse_vec3(params.get("center"), (0, 0, 0))
        center_l = obj.matrix_world.inverted() @ center_w
        radius = max(0.01, float(params.get("radius", 1.0)))
        strength = float(params.get("strength", 0.25))
        delta_l = obj.matrix_world.to_3x3().inverted() @ _parse_vec3(params.get("delta"), (0, 0, strength))

        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bm.verts.ensure_lookup_table()
        bm.normal_update()

        affected = 0
        in_radius = []
        for v in bm.verts:
            d = (v.co - center_l).length
            if d <= radius:
                falloff = (1.0 - (d / radius) ** 2) ** 2
                in_radius.append((v, falloff))

        avg_co = sum((v.co for v, _ in in_radius), Vector((0, 0, 0))) / max(1, len(in_radius))
        avg_n = sum((v.normal for v, _ in in_radius), Vector((0, 0, 1))).normalized()

        for v, w in in_radius:
            affected += 1
            if brush == "draw":
                v.co += avg_n * (strength * w)
            elif brush == "inflate":
                v.co += v.normal * (strength * w)
            elif brush == "flatten":
                proj = (v.co - avg_co).dot(avg_n)
                v.co -= avg_n * (proj * min(1.0, abs(strength)) * w)
            elif brush == "grab":
                v.co += delta_l * w
            elif brush == "pinch":
                v.co += (center_l - v.co) * (min(0.95, strength) * w)
            elif brush == "crease":
                v.co += (center_l - v.co) * (0.35 * w) - avg_n * (strength * w)
            elif brush == "smooth":
                nbrs = [e.other_vert(v).co for e in v.link_edges]
                if nbrs:
                    mean_n = sum(nbrs, Vector((0, 0, 0))) / len(nbrs)
                    v.co = v.co.lerp(mean_n, min(1.0, abs(strength)) * w)

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.to_mesh(obj.data)
        bm.free()
        obj.data.update()
        _refresh_live_viewports()
        return {"ok": True, "object": obj.name, "brush": brush, "affectedVertices": affected, "triangles": _count_tris(obj)}

    if action == "paint_vertex_colors":
        obj = bpy.data.objects.get(params.get("object") or params.get("name") or "")
        if not obj or obj.type != "MESH":
            return {"ok": False, "error": f"Mesh object not found: {params.get('object') or params.get('name')}"}
        attr_name = params.get("attributeName") or "Col"
        mode = str(params.get("mode") or "gradient_z").lower()
        c_bot = _parse_rgba(params.get("colorBottom") or params.get("color") or "#1E293B")
        c_top = _parse_rgba(params.get("colorTop") or "#38BDF8")

        mesh = obj.data
        ca = mesh.color_attributes.get(attr_name)
        if not ca:
            ca = mesh.color_attributes.new(name=attr_name, type="BYTE_COLOR", domain="CORNER")

        zs = [(obj.matrix_world @ v.co).z for v in mesh.vertices]
        z_min, z_max = (min(zs), max(zs)) if zs else (0.0, 1.0)
        z_span = max(1e-4, z_max - z_min)

        for poly in mesh.polygons:
            for loop_idx in poly.loop_indices:
                v_idx = mesh.loops[loop_idx].vertex_index
                v = mesh.vertices[v_idx]
                wz = (obj.matrix_world @ v.co).z
                if mode == "solid":
                    t = 0.0
                elif mode == "normal_up":
                    t = max(0.0, min(1.0, (v.normal.z + 1.0) * 0.5))
                elif mode == "noise":
                    t = max(0.0, min(1.0, 0.5 + 0.5 * math.sin(v.co.x * 3.3 + v.co.y * 2.7 + v.co.z * 4.1)))
                else:
                    t = max(0.0, min(1.0, (wz - z_min) / z_span))
                ca.data[loop_idx].color = tuple(c_bot[k] * (1.0 - t) + c_top[k] * t for k in range(4))

        if params.get("bindMaterial", True):
            mat = bpy.data.materials.new(name=f"{obj.name}_VColMat")
            mat.use_nodes = True
            nt = mat.node_tree
            bsdf = nt.nodes.get("Principled BSDF")
            ca_node = nt.nodes.new("ShaderNodeVertexColor")
            ca_node.layer_name = attr_name
            if bsdf:
                nt.links.new(ca_node.outputs["Color"], bsdf.inputs["Base Color"])
                bsdf.inputs["Roughness"].default_value = float(params.get("roughness", 0.65))
            if len(mesh.materials) == 0:
                mesh.materials.append(mat)
            else:
                mesh.materials[0] = mat

        mesh.update()
        _refresh_live_viewports(shading_type="MATERIAL")
        return {"ok": True, "object": obj.name, "colorAttribute": attr_name, "mode": mode}

    if action == "apply_geometry_nodes":
        obj = bpy.data.objects.get(params.get("object") or params.get("name") or "")
        if not obj or obj.type != "MESH":
            return {"ok": False, "error": f"Mesh object not found: {params.get('object') or params.get('name')}"}
        preset = str(params.get("preset") or "subdivide_smooth").lower()
        ng = bpy.data.node_groups.new(name=params.get("groupName") or f"ZulvakoGN_{preset}", type="GeometryNodeTree")
        ng.interface.new_socket(name="Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
        ng.interface.new_socket(name="Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
        n_in = ng.nodes.new("NodeGroupInput")
        n_out = ng.nodes.new("NodeGroupOutput")
        n_in.location = (-400, 0)
        n_out.location = (400, 0)

        if params.get("builderCode"):
            ns = {"bpy": bpy, "node_group": ng, "obj": obj, "n_in": n_in, "n_out": n_out}
            exec(compile(params["builderCode"], "<zulvako_geonodes>", "exec"), ns, ns)
        elif preset == "voxel_blocky":
            m2v = ng.nodes.new("GeometryNodeMeshToVolume")
            v2m = ng.nodes.new("GeometryNodeVolumeToMesh")
            m2v.inputs["Voxel Amount"].default_value = float(params.get("voxelAmount", 32.0))
            ng.links.new(n_in.outputs["Geometry"], m2v.inputs["Mesh"])
            ng.links.new(m2v.outputs["Volume"], v2m.inputs["Volume"])
            ng.links.new(v2m.outputs["Mesh"], n_out.inputs["Geometry"])
        else:
            sub = ng.nodes.new("GeometryNodeSubdivisionSurface")
            sub.inputs["Level"].default_value = max(1, min(4, int(params.get("level", 2))))
            ng.links.new(n_in.outputs["Geometry"], sub.inputs["Mesh"])
            ng.links.new(sub.outputs["Mesh"], n_out.inputs["Geometry"])

        mod = obj.modifiers.new(name="ZulvakoGeoNodes", type="NODES")
        mod.node_group = ng
        applied = False
        if params.get("apply", True):
            depsgraph = bpy.context.evaluated_depsgraph_get()
            eval_obj = obj.evaluated_get(depsgraph)
            new_mesh = bpy.data.meshes.new_from_object(eval_obj)
            old_mesh = obj.data
            obj.modifiers.remove(mod)
            obj.data = new_mesh
            if old_mesh.users == 0:
                bpy.data.meshes.remove(old_mesh)
            applied = True
        _refresh_live_viewports()
        return {"ok": True, "object": obj.name, "preset": preset, "applied": applied, "triangles": _count_tris(obj)}

    if action == "batch_operations":
        steps = params.get("steps") or []
        results = []
        stop_on_error = params.get("stopOnError", True)
        for idx, st in enumerate(steps):
            sub_act = st.get("action") or st.get("operation")
            sub_params = st.get("params") or st.get("args") or {}
            r = _handle_command({"action": sub_act, "params": sub_params})
            results.append({"step": idx + 1, "action": sub_act, "ok": bool(r.get("ok")), "result": r})
            if not r.get("ok") and stop_on_error:
                break
        _refresh_live_viewports(shading_type="MATERIAL")
        return {"ok": all(x["ok"] for x in results), "executedSteps": len(results), "results": results}

    # Fallback to modular Zulvako Blender Toolkit (Animation, Facial, Characters, Sets, VFX, Lookdev, MeshEdit, Interact, Commercial3D)
    try:
        import sys as _sys
        _daemon_dir = os.path.dirname(os.path.abspath(__file__))
        if _daemon_dir not in _sys.path:
            _sys.path.insert(0, _daemon_dir)
        from toolkit import dispatch as _toolkit_dispatch
        _tk_res = _toolkit_dispatch(action, params)
        if _tk_res is not None:
            _refresh_live_viewports()
            return _tk_res
    except Exception as _tk_err:
        return {"ok": False, "error": f"Toolkit dispatch error for '{action}': {_tk_err}"}

    return {"ok": False, "error": f"Unknown Blender daemon action: {action}"}


def _client_thread(conn):
    try:
        buf = b""
        while True:
            chunk = conn.recv(65536)
            if not chunk:
                break
            buf += chunk
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                if not line.strip():
                    continue
                req = json.loads(line.decode("utf-8"))
                resp_queue = queue.Queue()
                cmd_queue.put((req, resp_queue))
                resp = resp_queue.get()
                conn.sendall((json.dumps(resp, default=str) + "\n").encode("utf-8"))
    except Exception as e:
        try:
            conn.sendall((json.dumps({"ok": False, "error": str(e)}) + "\n").encode("utf-8"))
        except Exception:
            pass
    finally:
        conn.close()


def _server_thread():
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((HOST, PORT))
    srv.listen(8)
    srv.settimeout(0.5)
    print(f"[ZULVAKO_BLENDER_DAEMON] Listening on {HOST}:{PORT} (background={IS_BACKGROUND})", flush=True)
    while not shutdown_flag.is_set():
        try:
            conn, _ = srv.accept()
            t = threading.Thread(target=_client_thread, args=(conn,), daemon=True)
            t.start()
        except socket.timeout:
            continue
        except Exception:
            break
    srv.close()


def _process_queue_once():
    if not hasattr(bpy.data, "objects"):
        return 0.1
    while not cmd_queue.empty():
        req, resp_queue = cmd_queue.get()
        try:
            if not IS_BACKGROUND:
                vctx = _find_view3d_context()
                if vctx:
                    with bpy.context.temp_override(**vctx):
                        resp = _handle_command(req)
                else:
                    resp = _handle_command(req)
            else:
                resp = _handle_command(req)
        except Exception:
            resp = {"ok": False, "error": traceback.format_exc()}
        resp_queue.put(resp)
    if shutdown_flag.is_set():
        return None
    return 0.05


def main():
    t = threading.Thread(target=_server_thread, daemon=True)
    t.start()

    if IS_BACKGROUND:
        import time
        while not shutdown_flag.is_set():
            _process_queue_once()
            time.sleep(0.05)
    else:
        bpy.app.timers.register(_process_queue_once, persistent=True)


if __name__ == "__main__":
    main()
