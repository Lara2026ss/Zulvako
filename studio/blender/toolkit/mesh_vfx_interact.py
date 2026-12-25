"""
MeshEdit, VFX, and Interact handlers for Zulvako Blender Daemon (Blender 4.1+ / 5.x safe).
"""

import math
import os
import random
import shutil
import subprocess
import tempfile
import bpy
import bmesh
from mathutils import Vector

from .scene_and_lookdev import _ensure_collection, _get_or_create_mat, _link_obj, _smooth


def _region_match(co, region):
    if not region or region.get("type", "all") == "all":
        return True
    rt = region.get("type")
    if rt == "sphere":
        c = Vector(region.get("center") or [0, 0, 0])
        return (co - c).length <= float(region.get("radius") or 1.0)
    if rt == "box":
        mn = region.get("min") or [-1e9, -1e9, -1e9]
        mx = region.get("max") or [1e9, 1e9, 1e9]
        return mn[0] <= co.x <= mx[0] and mn[1] <= co.y <= mx[1] and mn[2] <= co.z <= mx[2]
    if rt == "axis":
        ax = {"x": 0, "y": 1, "z": 2}.get(str(region.get("axis") or "z").lower(), 2)
        val = float(region.get("value") or 0.0)
        op = str(region.get("op") or ">=")
        if op == ">=":
            return co[ax] >= val
        if op == "<=":
            return co[ax] <= val
        if op == ">":
            return co[ax] > val
        if op == "<":
            return co[ax] < val
    return True


def mesh_edit_region(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Mesh not found: {params.get('object')}"}
    if obj.data.shape_keys:
        return {"ok": False, "error": "La malla tiene shape keys. Edita las claves de forma antes de cambiar su topología."}
    reg = params.get("region") or {"type": "all"}
    if reg.get("type", "all") not in ("all", "sphere", "box", "axis"):
        return {"ok": False, "error": "Tipo de región desconocido."}
    op = str(params.get("editOp") or "translate").lower()
    if op not in ("translate", "scale", "rotate", "extrude", "inset", "smooth", "taper", "bevel", "subdivide", "delete", "assign_material"):
        return {"ok": False, "error": f"Operación desconocida: {op}"}
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    verts = [v for v in bm.verts if _region_match(v.co, reg)]
    vert_set = set(verts)
    if op == "translate":
        d = Vector(params.get("delta") or [0, 0, 0])
        for v in verts:
            v.co += d
    elif op == "scale":
        s = Vector(params.get("scale") or [1, 1, 1])
        if verts:
            center = sum((v.co for v in verts), Vector()) / len(verts)
            for v in verts:
                v.co = center + Vector(((v.co.x - center.x) * s.x, (v.co.y - center.y) * s.y, (v.co.z - center.z) * s.z))
    elif op == "rotate":
        from mathutils import Euler
        rot_deg = params.get("rotationDeg") or [0, 0, 0]
        rot_m = Euler((math.radians(rot_deg[0]), math.radians(rot_deg[1]), math.radians(rot_deg[2])), "XYZ").to_matrix()
        if verts:
            center = sum((v.co for v in verts), Vector()) / len(verts)
            for v in verts:
                v.co = center + (rot_m @ (v.co - center))
    elif op == "extrude":
        faces = [f for f in bm.faces if all(v in vert_set for v in f.verts)]
        if faces:
            res = bmesh.ops.extrude_face_region(bm, geom=faces)
            ex_verts = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
            d = Vector(params.get("delta") or [0, 0, float(params.get("depth") or 0.1)])
            for v in ex_verts:
                v.co += d
    elif op == "inset":
        faces = [f for f in bm.faces if all(v in vert_set for v in f.verts)]
        if faces:
            bmesh.ops.inset_individual(bm, faces=faces, thickness=float(params.get("thickness") or 0.02), depth=float(params.get("depth") or 0.0))
    elif op == "smooth":
        bmesh.ops.smooth_vert(bm, verts=verts, factor=float(params.get("factor") or 0.5), use_axis_x=True, use_axis_y=True, use_axis_z=True)
    elif op == "taper":
        fac = float(params.get("factor") or 0.25)
        if verts:
            zs = [v.co.z for v in verts]
            zmin, zmax = min(zs), max(zs)
            span = max(1e-5, zmax - zmin)
            for v in verts:
                t = (v.co.z - zmin) / span
                sc = 1.0 + fac * (t - 0.5)
                v.co.x *= sc
                v.co.y *= sc
    elif op == "bevel":
        edges = [e for e in bm.edges if all(v in vert_set for v in e.verts)]
        bmesh.ops.bevel(bm, geom=edges, offset=float(params.get("offset") or 0.015), segments=int(params.get("segments") or 2), affect="EDGES", clamp_overlap=True)
    elif op == "subdivide":
        edges = [e for e in bm.edges if all(v in vert_set for v in e.verts)]
        bmesh.ops.subdivide_edges(bm, edges=edges, cuts=int(params.get("cuts") or 1), use_grid_fill=True)
    elif op == "delete":
        bmesh.ops.delete(bm, geom=verts, context="VERTS")
    elif op == "assign_material":
        mat = _get_or_create_mat(str(params.get("material") or "EditedMat"), params.get("color") or "#64748B")
        existing_names = [m.name if m else "" for m in obj.data.materials]
        if mat.name in existing_names:
            mat_idx = existing_names.index(mat.name)
        else:
            obj.data.materials.append(mat)
            mat_idx = len(obj.data.materials) - 1
        vert_set = set(verts)
        for f in bm.faces:
            if all(v in vert_set for v in f.verts):
                f.material_index = mat_idx
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return {"ok": True, "object": obj.name, "editOp": op, "affectedVerts": len(verts)}


def mesh_sculpt_zone(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Mesh not found: {params.get('object')}"}
    if obj.data.shape_keys:
        return {"ok": False, "error": "La malla tiene shape keys. Edita la clave de forma correspondiente."}
    mode = str(params.get("mode") or "inflate").lower()
    if mode not in ("inflate", "push", "pull", "pinch", "flatten", "smooth"):
        return {"ok": False, "error": f"Modo de escultura desconocido: {mode}"}
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    c = Vector(params.get("center") or [0, 0, 0])
    r = max(1e-4, float(params.get("radius", 0.4)))
    s = float(params.get("strength", 0.08))
    direction = Vector(params.get("direction") or [0, 0, 1]).normalized()
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    moved = 0
    for v in bm.verts:
        d = (v.co - c).length
        if d > r:
            continue
        w = 0.5 * (1.0 + math.cos(math.pi * d / r))
        if mode == "inflate":
            v.co += v.normal * (s * w)
        elif mode == "push":
            v.co += direction * (s * w)
        elif mode == "pull":
            v.co -= direction * (s * w)
        elif mode == "pinch":
            v.co = v.co.lerp(c, min(0.9, abs(s) * w))
        elif mode == "flatten":
            proj = (v.co - c).dot(direction)
            v.co -= direction * (proj * min(1.0, abs(s) * 4.0 * w))
        elif mode == "smooth":
            if v.link_edges:
                avg = sum((e.other_vert(v).co for e in v.link_edges), Vector()) / len(v.link_edges)
                v.co = v.co.lerp(avg, min(0.85, max(0.05, abs(s) * 4.0) * w))
        moved += 1
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return {"ok": True, "object": obj.name, "mode": mode, "movedVerts": moved}


def mesh_bevel_edges(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Mesh not found: {params.get('object')}"}
    mod = obj.modifiers.new("ZBevel", "BEVEL")
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(float(params.get("angleDeg") or 30.0))
    mod.width = float(params.get("offset") or 0.015)
    mod.segments = max(1, int(params.get("segments") or 2))
    mod.use_clamp_overlap = True
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    _smooth(obj)
    return {"ok": True, "object": obj.name}


def mesh_symmetrize(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Mesh not found: {params.get('object')}"}
    direction = str(params.get("direction") or "NEGATIVE_X").upper()
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.symmetrize(bm, input=bm.verts[:] + bm.edges[:] + bm.faces[:], direction=direction, dist=float(params.get("threshold") or 0.001))
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return {"ok": True, "object": obj.name, "direction": direction}


def mesh_detach_region(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Mesh not found: {params.get('object')}"}
    reg = params.get("region") or {"type": "all"}
    remove_src = bool(params.get("removeFromSource", True))
    new_name = str(params.get("newName") or f"{obj.name}_Detached")

    # Build detached copy keeping only region faces/verts
    dup = obj.copy()
    dup.data = obj.data.copy()
    dup.name = new_name
    bpy.context.collection.objects.link(dup)

    bm_dup = bmesh.new()
    bm_dup.from_mesh(dup.data)
    drop_verts = [v for v in bm_dup.verts if not _region_match(v.co, reg)]
    if drop_verts:
        bmesh.ops.delete(bm_dup, geom=drop_verts, context="VERTS")
    detached_verts = len(bm_dup.verts)
    bm_dup.to_mesh(dup.data)
    bm_dup.free()
    dup.data.update()

    if remove_src and reg.get("type", "all") != "all":
        bm_src = bmesh.new()
        bm_src.from_mesh(obj.data)
        src_drop = [v for v in bm_src.verts if _region_match(v.co, reg)]
        if src_drop:
            bmesh.ops.delete(bm_src, geom=src_drop, context="VERTS")
        bm_src.to_mesh(obj.data)
        bm_src.free()
        obj.data.update()

    return {"ok": True, "source": obj.name, "detached": dup.name, "detachedVerts": detached_verts, "removedFromSource": remove_src}


def inspect_mesh_quality(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Mesh not found: {params.get('object')}"}
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    tris = sum(max(1, len(f.verts) - 2) for f in bm.faces)
    ngons = sum(1 for f in bm.faces if len(f.verts) > 4)
    non_man = sum(1 for e in bm.edges if not e.is_manifold)
    loose = sum(1 for v in bm.verts if not v.link_edges)
    bm.free()
    dims = [round(d, 4) for d in obj.dimensions]
    max_t = int(params.get("maxTriangles") or 10000)
    return {
        "ok": True,
        "object": obj.name,
        "triangles": tris,
        "withinBudget": tris <= max_t,
        "ngons": ngons,
        "nonManifoldEdges": non_man,
        "looseVerts": loose,
        "hasUV": bool(obj.data.uv_layers),
        "dimensionsM": dims,
        "dimensionsStuds": [round(d * 3.571, 3) for d in dims],
    }


def game_asset_prepare(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Mesh not found: {params.get('object')}"}
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    loose = [v for v in bm.verts if not v.link_edges]
    if loose:
        bmesh.ops.delete(bm, geom=loose, context="VERTS")
    if params.get("triangulateNgons", True):
        ngons = [f for f in bm.faces if len(f.verts) > 4]
        if ngons:
            bmesh.ops.triangulate(bm, faces=ngons)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    if params.get("shadeSmooth", True):
        _smooth(obj)
    max_t = int(params.get("maxTriangles") or 10000)
    cur_t = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
    if cur_t > max_t and cur_t > 0:
        dec = obj.modifiers.new("ZDecimate", "DECIMATE")
        dec.ratio = max(0.05, min(1.0, max_t / float(cur_t)))
        bpy.ops.object.modifier_apply(modifier=dec.name)
    if params.get("forceUv") or not obj.data.uv_layers:
        if not obj.data.uv_layers:
            obj.data.uv_layers.new(name="UVMap")
    return inspect_mesh_quality({"object": obj.name, "maxTriangles": max_t})


def generate_lod_chain(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj or obj.type != "MESH":
        return {"ok": False, "error": f"Mesh not found: {params.get('object')}"}
    ratios = params.get("ratios") or [0.5, 0.2]
    off_x = float(params.get("offsetX") or 0.0)
    created = []
    for idx, r in enumerate(ratios, start=1):
        dup = obj.copy()
        dup.data = obj.data.copy()
        dup.name = f"{obj.name}_LOD{idx}"
        dup.location.x += off_x * idx
        bpy.context.collection.objects.link(dup)
        dec = dup.modifiers.new("Decimate", "DECIMATE")
        dec.ratio = max(0.05, min(1.0, float(r)))
        bpy.ops.object.select_all(action="DESELECT")
        dup.select_set(True)
        bpy.context.view_layer.objects.active = dup
        bpy.ops.object.modifier_apply(modifier=dec.name)
        created.append(dup.name)
    return {"ok": True, "source": obj.name, "lods": created}


def impact_burst(params):
    loc = Vector(params.get("location") or [0, 0, 1])
    fr = int(params.get("frame") or 1)
    dur = int(params.get("durationFrames") or 14)
    cnt = max(3, int(params.get("count") or 12))
    rad = float(params.get("radius") or 0.5)
    mat = _get_or_create_mat("ZVFX_BurstMat", params.get("color") or "#FBBF24", emission=params.get("color") or "#FBBF24", emission_strength=6.0)
    rng = random.Random(int(params.get("seed") or 1))
    col = _ensure_collection("ZVFX")
    created = []
    for i in range(cnt):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.035, location=loc)
        sp = bpy.context.active_object
        sp.name = f"ZVFX_Burst_{fr}_{i}"
        sp.data.materials.append(mat)
        _link_obj(sp, col.name)
        sp.scale = (0.01, 0.01, 0.01)
        sp.keyframe_insert("scale", frame=max(1, fr - 1))
        sp.keyframe_insert("location", frame=fr)
        d = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))).normalized() * rad
        sp.location = loc + d
        sp.scale = (1, 1, 1)
        sp.keyframe_insert("location", frame=fr + dur)
        sp.scale = (0.01, 0.01, 0.01)
        sp.keyframe_insert("scale", frame=fr + dur)
        created.append(sp.name)
    return {"ok": True, "objects": created}


def speed_lines(params):
    loc = Vector(params.get("location") or [0, 0, 1])
    fr = int(params.get("frame") or 1)
    cnt = max(4, int(params.get("count") or 16))
    rad = float(params.get("radius") or 0.9)
    mat = _get_or_create_mat("ZVFX_SpeedMat", params.get("color") or "#FFFFFF", emission=params.get("color") or "#FFFFFF", emission_strength=5.0)
    created = []
    for i in range(cnt):
        ang = (i / float(cnt)) * math.tau
        bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.008, depth=0.35, location=loc + Vector((math.cos(ang) * rad, 0, math.sin(ang) * rad)), rotation=(0, ang + math.pi * 0.5, 0))
        o = bpy.context.active_object
        o.name = f"ZVFX_Speed_{fr}_{i}"
        o.data.materials.append(mat)
        _link_obj(o, "ZVFX")
        created.append(o.name)
    return {"ok": True, "objects": created}


def sparkle_trail(params):
    tgt = bpy.data.objects.get(str(params.get("target") or ""))
    base = tgt.location.copy() if tgt else Vector((0, 0, 1))
    cnt = max(3, int(params.get("count") or 8))
    mat = _get_or_create_mat("ZVFX_SparkleMat", params.get("color") or "#38BDF8", emission=params.get("color") or "#38BDF8", emission_strength=6.0)
    created = []
    for i in range(cnt):
        ang = (i / float(cnt)) * math.tau
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.025, location=base + Vector((math.cos(ang) * 0.35, math.sin(ang) * 0.35, 0)))
        o = bpy.context.active_object
        o.name = f"ZVFX_Sparkle_{i}"
        o.data.materials.append(mat)
        _link_obj(o, "ZVFX")
        created.append(o.name)
    return {"ok": True, "objects": created}


def shock_ring(params):
    loc = Vector(params.get("location") or [0, 0, 1])
    fr = int(params.get("frame") or 1)
    dur = int(params.get("durationFrames") or 12)
    mat = _get_or_create_mat("ZVFX_ShockMat", params.get("color") or "#60A5FA", emission=params.get("color") or "#60A5FA", emission_strength=5.5)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.2, minor_radius=0.02, location=loc)
    ring = bpy.context.active_object
    ring.name = f"ZVFX_ShockRing_{fr}"
    ring.data.materials.append(mat)
    _link_obj(ring, "ZVFX")
    ring.scale = (0.1, 0.1, 0.1)
    ring.keyframe_insert("scale", frame=fr)
    ring.scale = (3.5, 3.5, 1.0)
    ring.keyframe_insert("scale", frame=fr + dur)
    return {"ok": True, "object": ring.name}


def emission_pulse(params):
    mat = bpy.data.materials.get(str(params.get("material") or ""))
    if not mat or not mat.use_nodes:
        return {"ok": False, "error": f"Material not found: {params.get('material')}"}
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    sock = bsdf.inputs.get("Emission Strength") if bsdf else None
    if not sock:
        return {"ok": False, "error": "Material has no Emission Strength socket"}
    fs = int(params.get("frameStart") or 1)
    fe = int(params.get("frameEnd") or 60)
    period = max(4, int(params.get("periodFrames") or 20))
    lo = float(params.get("minStrength") or 0.5)
    hi = float(params.get("maxStrength") or 5.0)
    for f in range(fs, fe + 1, period // 2):
        sock.default_value = hi if ((f - fs) // (period // 2)) % 2 == 0 else lo
        sock.keyframe_insert("default_value", frame=f)
    return {"ok": True, "material": mat.name}


def cartoon_text_pop(params):
    txt = str(params.get("text") or "BOOM!")
    loc = Vector(params.get("location") or [0, 0, 1.5])
    fr = int(params.get("frame") or 1)
    sc = float(params.get("scale") or 0.25)
    bpy.ops.object.text_add(location=loc, rotation=(math.pi * 0.5, 0, 0))
    o = bpy.context.active_object
    o.name = f"ZVFX_Text_{fr}"
    o.data.body = txt
    o.data.align_x = "CENTER"
    o.data.extrude = 0.04
    o.data.materials.append(_get_or_create_mat(f"{o.name}_Mat", params.get("color") or "#FACC15", emission=params.get("color") or "#FACC15", emission_strength=2.5))
    _link_obj(o, "ZVFX")
    o.scale = (0.01, 0.01, 0.01)
    o.keyframe_insert("scale", frame=fr)
    o.scale = (sc, sc, sc)
    o.keyframe_insert("scale", frame=fr + 4)
    return {"ok": True, "object": o.name, "text": txt}


def vfx_clear(_params):
    col = bpy.data.collections.get("ZVFX")
    removed = 0
    if col:
        for o in list(col.objects):
            bpy.data.objects.remove(o, do_unlink=True)
            removed += 1
    return {"ok": True, "removed": removed}


def add_constraint(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj:
        return {"ok": False, "error": f"Object not found: {params.get('object')}"}
    ctype = str(params.get("type") or "TRACK_TO").upper()
    con = obj.constraints.new(type=ctype)
    if params.get("name"):
        con.name = str(params["name"])
    if params.get("target"):
        tgt = bpy.data.objects.get(str(params["target"]))
        if tgt and hasattr(con, "target"):
            con.target = tgt
    if params.get("trackAxis") and hasattr(con, "track_axis"):
        con.track_axis = str(params["trackAxis"])
    if params.get("upAxis") and hasattr(con, "up_axis"):
        con.up_axis = str(params["upAxis"])
    con.influence = float(params.get("influence") if params.get("influence") is not None else 1.0)
    return {"ok": True, "object": obj.name, "constraint": con.name, "type": ctype}


def animate_follow_path(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    pts = params.get("points") or []
    if not obj or len(pts) < 2:
        return {"ok": False, "error": "Object and >= 2 points required"}
    cd = bpy.data.curves.new(f"{obj.name}_Path", "CURVE")
    cd.dimensions = "3D"
    sp = cd.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for i, p in enumerate(pts):
        sp.points[i].co = (float(p[0]), float(p[1]), float(p[2]), 1.0)
    path_obj = bpy.data.objects.new(f"{obj.name}_PathObj", cd)
    bpy.context.collection.objects.link(path_obj)
    con = obj.constraints.new("FOLLOW_PATH")
    con.target = path_obj
    con.use_fixed_location = True
    con.offset_factor = 0.0
    con.keyframe_insert("offset_factor", frame=int(params.get("frameStart") or 1))
    con.offset_factor = 1.0
    con.keyframe_insert("offset_factor", frame=int(params.get("frameEnd") or 90))
    return {"ok": True, "object": obj.name, "pathObject": path_obj.name}


def animate_material_property(params):
    mat = bpy.data.materials.get(str(params.get("material") or ""))
    if not mat or not mat.use_nodes:
        return {"ok": False, "error": f"Material not found: {params.get('material')}"}
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    prop = str(params.get("property") or "Emission Strength")
    sock = bsdf.inputs.get(prop) if bsdf else None
    if not sock:
        return {"ok": False, "error": f"Property not found on Principled BSDF: {prop}"}
    for kf in params.get("keyframes") or []:
        sock.default_value = kf.get("value")
        sock.keyframe_insert("default_value", frame=int(kf.get("frame") or 1))
    return {"ok": True, "material": mat.name, "property": prop}


def setup_motion_blur_dof(params):
    scene = bpy.context.scene
    if params.get("motionBlur") is not None:
        scene.render.use_motion_blur = bool(params["motionBlur"])
    if params.get("shutter") is not None:
        scene.render.motion_blur_shutter = float(params["shutter"])
    cam = bpy.data.objects.get(str(params.get("camera") or "")) or scene.camera
    if cam and cam.type == "CAMERA":
        cam.data.dof.use_dof = bool(params.get("useDof", True))
        if params.get("focusObject"):
            cam.data.dof.focus_object = bpy.data.objects.get(str(params["focusObject"]))
        if params.get("focusDistance") is not None:
            cam.data.dof.focus_distance = float(params["focusDistance"])
        if params.get("fstop") is not None:
            cam.data.dof.aperture_fstop = float(params["fstop"])
    return {"ok": True, "motionBlur": scene.render.use_motion_blur, "camera": cam.name if cam else None}


def object_transform_snap(params):
    obj = bpy.data.objects.get(str(params.get("object") or ""))
    if not obj:
        return {"ok": False, "error": f"Object not found: {params.get('object')}"}
    mode = str(params.get("mode") or "origin_to_bottom").lower()
    if mode == "snap_to_surface" and params.get("surface"):
        surf = bpy.data.objects.get(str(params["surface"]))
        if surf:
            sz = max((surf.matrix_world @ Vector(c)).z for c in surf.bound_box)
            oz = min((obj.matrix_world @ Vector(c)).z for c in obj.bound_box)
            obj.location.z += (sz - oz) + float(params.get("offsetZ") or 0.0)
    elif mode == "array_duplicate":
        cnt = max(2, int(params.get("count") or 3))
        step = Vector(params.get("step") or [1, 0, 0])
        for i in range(1, cnt):
            d = obj.copy()
            if not params.get("linked"):
                d.data = obj.data.copy()
            d.location = obj.location + step * i
            bpy.context.collection.objects.link(d)
    elif mode in ("origin_to_bottom", "origin_to_center"):
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.origin_set(type="ORIGIN_GEOMETRY", center="BOUNDS")
    return {"ok": True, "object": obj.name, "mode": mode}


def viewport_interact(params):
    if params.get("object"):
        obj = bpy.data.objects.get(str(params["object"]))
        if obj:
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
    return {"ok": True, "selected": params.get("object"), "note": "Applied selection/mode state safely."}


def render_animation_mp4(params):
    out_mp4 = os.path.abspath(params.get("outputPath") or os.path.join(os.path.expanduser("~"), "zulvako_anim.mp4"))
    os.makedirs(os.path.dirname(out_mp4), exist_ok=True)
    scene = bpy.context.scene
    fs = int(params.get("frameStart") or scene.frame_start)
    fe = int(params.get("frameEnd") or scene.frame_end)
    if params.get("width"):
        scene.render.resolution_x = int(params["width"])
    if params.get("height"):
        scene.render.resolution_y = int(params["height"])
    tmp_dir = tempfile.mkdtemp(prefix="zulvako_mp4_")
    try:
        scene.frame_start = fs
        scene.frame_end = fe
        scene.render.filepath = os.path.join(tmp_dir, "f_####")
        bpy.ops.render.render(animation=True)
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            return {"ok": False, "error": "ffmpeg not found on PATH"}
        cmd = [ffmpeg, "-y", "-framerate", str(scene.render.fps), "-start_number", str(fs), "-i", os.path.join(tmp_dir, "f_%04d.png"), "-c:v", "libx264", "-crf", str(int(params.get("crf") or 19)), "-pix_fmt", "yuv420p", out_mp4]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode != 0:
            return {"ok": False, "error": proc.stderr[-800:]}
        return {"ok": True, "outputPath": out_mp4, "frames": fe - fs + 1}
    finally:
        if not params.get("keepFrames"):
            shutil.rmtree(tmp_dir, ignore_errors=True)


def fuse_remesh_organic(params):
    import sys as _sys
    _bp = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "scripts"))
    if _bp not in _sys.path:
        _sys.path.insert(0, _bp)
    from blender_pro import bmesh_toolkit as bmt
    names = params.get("objects") or []
    objs = [bpy.data.objects.get(str(n)) for n in names if bpy.data.objects.get(str(n))]
    if not objs:
        return {"ok": False, "error": "No valid mesh objects provided for fuse_remesh_organic."}
    fused = bmt.fuse_and_remesh_organic(
        params.get("name") or f"{objs[0].name}_Fused",
        objs,
        voxel_size=float(params.get("voxelSize") or 0.012),
        smooth_iterations=int(params.get("smoothIterations") if params.get("smoothIterations") is not None else 6),
        smooth_factor=float(params.get("smoothFactor") or 0.5),
        decimate_ratio=params.get("decimateRatio"),
        collection_name=params.get("collection"),
    )
    return {"ok": True, "object": fused.name, "verts": len(fused.data.vertices), "faces": len(fused.data.polygons)}


def shrinkwrap_conform(params):
    import sys as _sys
    _bp = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "scripts"))
    if _bp not in _sys.path:
        _sys.path.insert(0, _bp)
    from blender_pro import bmesh_toolkit as bmt
    patch = bpy.data.objects.get(str(params.get("object") or ""))
    target = bpy.data.objects.get(str(params.get("target") or ""))
    if not patch or not target:
        return {"ok": False, "error": "Both 'object' and 'target' mesh objects are required."}
    bmt.shrinkwrap_patch(
        patch,
        target,
        offset=float(params.get("offset") or 0.003),
        thickness=float(params.get("thickness") or 0.004),
        wrap_method=str(params.get("wrapMethod") or "NEAREST_SURFACEPOINT"),
    )
    return {"ok": True, "object": patch.name, "target": target.name}


HANDLERS = {
    "fuse_remesh_organic": fuse_remesh_organic,
    "shrinkwrap_conform": shrinkwrap_conform,
    "mesh_edit_region": mesh_edit_region,
    "mesh_sculpt_zone": mesh_sculpt_zone,
    "mesh_bevel_edges": mesh_bevel_edges,
    "mesh_symmetrize": mesh_symmetrize,
    "mesh_detach_region": mesh_detach_region,
    "inspect_mesh_quality": inspect_mesh_quality,
    "game_asset_prepare": game_asset_prepare,
    "generate_lod_chain": generate_lod_chain,
    "impact_burst": impact_burst,
    "speed_lines": speed_lines,
    "sparkle_trail": sparkle_trail,
    "shock_ring": shock_ring,
    "emission_pulse": emission_pulse,
    "cartoon_text_pop": cartoon_text_pop,
    "vfx_clear": vfx_clear,
    "add_constraint": add_constraint,
    "animate_follow_path": animate_follow_path,
    "animate_material_property": animate_material_property,
    "setup_motion_blur_dof": setup_motion_blur_dof,
    "object_transform_snap": object_transform_snap,
    "viewport_interact": viewport_interact,
    "render_animation_mp4": render_animation_mp4,
}
