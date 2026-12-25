"""
Composable bmesh geometry, modifier stack, placement, and assembly operations.
Strictly Blender 5.x compatible (no mesh.use_auto_smooth, socket-name only).
"""

import math
import bpy
import bmesh
from mathutils import Euler, Vector

from .session_manager import move_to_collection


def ensure_smooth_shading(obj):
    if not obj or obj.type != "MESH" or not obj.data:
        return obj
    mesh = obj.data
    n = len(mesh.polygons)
    if n > 0:
        mesh.polygons.foreach_set("use_smooth", [True] * n)
    if hasattr(mesh, "update"):
        mesh.update()
    return obj


def world_bbox(objs):
    pts = []
    for o in objs or []:
        if o and o.type == "MESH":
            pts.extend(o.matrix_world @ Vector(c) for c in o.bound_box)
    if not pts:
        return Vector((0.0, 0.0, 0.0)), Vector((0.0, 0.0, 0.0))
    return (
        Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))),
        Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))),
    )


def ground_objects_to_z(objs, target_z=0.0):
    valid = [o for o in (objs or []) if o and o.type == "MESH"]
    if not valid:
        return 0.0
    mn, _ = world_bbox(valid)
    dz = float(target_z) - mn.z
    for o in valid:
        o.location.z += dz
    bpy.context.view_layer.update()
    return dz


def recalc_normals_and_clean(obj, merge_dist=0.0001):
    if not obj or obj.type != "MESH":
        return obj
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if merge_dist > 0:
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=float(merge_dist))
    bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=list(bm.edges))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return ensure_smooth_shading(obj)


def apply_modifiers(obj):
    if not obj or obj.type != "MESH":
        return obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    for mod in list(obj.modifiers):
        try:
            bpy.ops.object.modifier_apply(modifier=mod.name)
        except Exception:
            pass
    return obj


def _finalize_mesh(name, bm, location=(0, 0, 0), rotation_deg=(0, 0, 0), collection="Primary"):
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    obj.rotation_euler = Euler([math.radians(a) for a in rotation_deg], "XYZ")
    move_to_collection(obj, collection)
    ensure_smooth_shading(obj)
    return obj


def create_mesh_primitive(name, kind="box", params=None, location=(0, 0, 0), rotation_deg=(0, 0, 0), collection="Primary"):
    p = dict(params or {})
    k = str(kind or "box").lower()
    bm = bmesh.new()

    if k in ("box", "cube"):
        sx, sy, sz = p.get("size") or [0.5, 0.5, 0.5]
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x *= float(sx)
            v.co.y *= float(sy)
            v.co.z *= float(sz)
        bw = float(p.get("bevel_width", 0.0))
        if bw > 0:
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bw, segments=max(1, int(p.get("bevel_segments", 3))), affect="EDGES", clamp_overlap=True)
    elif k == "cylinder":
        bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False,
            segments=max(8, int(p.get("segments", 32))),
            radius1=float(p.get("radius", 0.25)),
            radius2=float(p.get("radius_top", p.get("radius", 0.25))),
            depth=float(p.get("height", p.get("depth", 0.6))),
        )
    elif k == "sphere":
        bmesh.ops.create_uvsphere(
            bm, u_segments=max(8, int(p.get("segments", 32))),
            v_segments=max(6, int(p.get("rings", 16))),
            radius=float(p.get("radius", 0.25)),
        )
        sc = p.get("scale")
        if sc and len(sc) == 3:
            for v in bm.verts:
                v.co.x *= float(sc[0])
                v.co.y *= float(sc[1])
                v.co.z *= float(sc[2])
    elif k == "cone":
        bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False,
            segments=max(8, int(p.get("segments", 24))),
            radius1=float(p.get("radius1", p.get("radius", 0.25))),
            radius2=float(p.get("radius2", 0.02)),
            depth=float(p.get("height", 0.5)),
        )
    elif k == "lathe":
        profile = p.get("profile_rz") or [[0.0, 0.0], [0.2, 0.0], [0.22, 0.3], [0.15, 0.5], [0.0, 0.5]]
        segs = max(8, int(p.get("segments", 36)))
        verts = [bm.verts.new(Vector((float(r), 0.0, float(z)))) for r, z in profile]
        edges = [bm.edges.new((verts[i], verts[i + 1])) for i in range(len(verts) - 1)]
        bmesh.ops.spin(bm, geom=verts + edges, cent=(0, 0, 0), axis=(0, 0, 1), angle=math.tau, steps=segs)
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=1e-4)
    elif k == "loft":
        pts = [Vector(pt) for pt in (p.get("points") or [[0, 0, 0], [0, 0, 0.4], [0, 0, 0.8]])]
        rads = p.get("radii") or [0.12] * len(pts)
        ring_n = max(6, int(p.get("segments", 20)))
        rings = []
        prev_tan, side, up = None, None, None
        for i, (pt, r) in enumerate(zip(pts, rads)):
            if i == 0:
                tan = (pts[1] - pts[0]).normalized()
                ref = Vector((1, 0, 0)) if abs(tan.x) < 0.85 else Vector((0, 0, 1))
                side = (ref - tan * ref.dot(tan)).normalized()
                up = tan.cross(side).normalized()
            else:
                tan = (pts[i] - pts[i - 1]).normalized() if i == len(pts) - 1 else (pts[i + 1] - pts[i - 1]).normalized()
                side = (prev_tan.rotation_difference(tan) @ side).normalized()
                up = tan.cross(side).normalized()
            prev_tan = tan
            rx, rz = (float(r), float(r)) if isinstance(r, (int, float)) else (float(r[0]), float(r[1]))
            rings.append([bm.verts.new(pt + side * (math.cos(j / ring_n * math.tau) * rx) + up * (math.sin(j / ring_n * math.tau) * rz)) for j in range(ring_n)])
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for j in range(ring_n):
                nj = (j + 1) % ring_n
                bm.faces.new([r0[j], r0[nj], r1[nj], r1[j]])
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    else:
        bmesh.ops.create_cube(bm, size=float(p.get("size", 0.5)))

    return _finalize_mesh(name, bm, location=location, rotation_deg=rotation_deg, collection=collection)


def select_faces_semantic(bm, mode="by_normal", params=None):
    p = dict(params or {})
    m = str(mode or "by_normal").lower()
    selected = []
    if m == "by_normal":
        target_dir = Vector(p.get("dir") or (0.0, 0.0, 1.0))
        if target_dir.length > 1e-6:
            target_dir.normalize()
        min_dot = float(p.get("min_dot", 0.7))
        for f in bm.faces:
            hit = f.normal.dot(target_dir) >= min_dot
            f.select = hit
            if hit:
                selected.append(f)
    elif m == "by_sharp_angle":
        min_rad = math.radians(float(p.get("min_deg", 35.0)))
        sharp_faces = set()
        for e in bm.edges:
            if len(e.link_faces) == 2 and e.calc_face_angle(0.0) >= min_rad:
                sharp_faces.update(e.link_faces)
        for f in bm.faces:
            hit = f in sharp_faces
            f.select = hit
            if hit:
                selected.append(f)
    elif m == "by_z_band":
        z_min = float(p.get("z_min", -1e9))
        z_max = float(p.get("z_max", 1e9))
        for f in bm.faces:
            z = f.calc_center_median().z
            hit = z_min <= z <= z_max
            f.select = hit
            if hit:
                selected.append(f)
    else:
        raise ValueError(f"Unsupported semantic selector mode: {mode}")
    return selected


def verify_manifold_after_boolean(obj):
    if not obj or obj.type != "MESH" or not obj.data:
        return {"ok": False, "code": "INVALID_OBJECT", "error": "Target must be a MESH object."}
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    non_manifold_edges = sum(1 for e in bm.edges if not e.is_manifold)
    volume = round(float(bm.calc_volume(signed=False)), 6) if len(bm.faces) > 0 else 0.0
    bm.free()
    is_manifold = non_manifold_edges == 0 and volume > 1e-8
    return {
        "ok": True,
        "object": obj.name,
        "is_manifold": is_manifold,
        "non_manifold_edges": non_manifold_edges,
        "volume": volume,
    }


def apply_mesh_edit(obj, op, params=None):
    if not obj or obj.type != "MESH":
        raise ValueError("Target must be a MESH object.")
    p = dict(params or {})
    op_l = str(op or "").lower()
    if op_l == "verify_manifold":
        return verify_manifold_after_boolean(obj)
    bm = bmesh.new()
    bm.from_mesh(obj.data)

    sel_cfg = p.get("select")
    target_faces = (
        select_faces_semantic(bm, sel_cfg.get("mode", "by_normal"), sel_cfg.get("params"))
        if isinstance(sel_cfg, dict)
        else list(bm.faces)
    )

    if op_l == "subdivide":
        bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=max(1, int(p.get("cuts", 1))), use_grid_fill=True)
    elif op_l == "inset":
        bmesh.ops.inset_individual(bm, faces=target_faces, thickness=float(p.get("thickness", 0.02)), depth=float(p.get("depth", -0.01)))
    elif op_l == "bevel_edges":
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=float(p.get("width", 0.01)), segments=max(1, int(p.get("segments", 3))), affect="EDGES", clamp_overlap=True)
    elif op_l == "extrude_region":
        res = bmesh.ops.extrude_face_region(bm, geom=target_faces)
        verts = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
        bmesh.ops.translate(bm, verts=verts, vec=Vector(p.get("offset") or [0.0, 0.0, 0.1]))
    elif op_l == "fill_holes":
        bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=int(p.get("sides", 8)))
    elif op_l == "merge_by_distance":
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=float(p.get("distance", 0.0005)))
    elif op_l == "taper":
        axis = str(p.get("axis", "Z")).upper()
        factor = float(p.get("factor", 0.7))
        zs = [getattr(v.co, axis.lower()) for v in bm.verts]
        zmin, zmax = min(zs), max(zs)
        span = max(1e-5, zmax - zmin)
        for v in bm.verts:
            t = (getattr(v.co, axis.lower()) - zmin) / span
            s = 1.0 + (factor - 1.0) * t
            if axis == "Z":
                v.co.x *= s
                v.co.y *= s
            elif axis == "Y":
                v.co.x *= s
                v.co.z *= s
            else:
                v.co.y *= s
                v.co.z *= s
    else:
        bm.free()
        raise ValueError(f"Unsupported mesh_edit op: {op}")

    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return ensure_smooth_shading(obj)


def configure_modifier(obj, mod_type, config=None, apply_now=False):
    cfg = dict(config or {})
    mtype = str(mod_type).upper()
    mod = obj.modifiers.new(name=cfg.get("name", f"Z_{mtype}"), type=mtype)
    if mtype == "BEVEL":
        mod.width = float(cfg.get("width", 0.01))
        mod.segments = max(1, int(cfg.get("segments", 3)))
        mod.use_clamp_overlap = True
        if hasattr(mod, "limit_method"):
            mod.limit_method = str(cfg.get("limit_method", "ANGLE"))
    elif mtype == "SUBSURF":
        mod.levels = max(1, min(3, int(cfg.get("levels", 2))))
        mod.render_levels = max(1, min(3, int(cfg.get("render_levels", mod.levels))))
    elif mtype == "SOLIDIFY":
        mod.thickness = float(cfg.get("thickness", 0.012))
        mod.offset = float(cfg.get("offset", 1.0))
    elif mtype == "MIRROR":
        axes = cfg.get("axes") or ["X"]
        mod.use_axis[0] = "X" in axes
        mod.use_axis[1] = "Y" in axes
        mod.use_axis[2] = "Z" in axes
        mod.use_clip = True
    elif mtype == "SHRINKWRAP":
        tgt = bpy.data.objects.get(str(cfg.get("target", "")))
        if tgt:
            mod.target = tgt
        mod.offset = float(cfg.get("offset", 0.003))
    elif mtype == "ARRAY":
        mod.count = max(1, int(cfg.get("count", 3)))
        mod.use_relative_offset = True
        rel = cfg.get("relative_offset") or [1.0, 0.0, 0.0]
        mod.relative_offset_displace = tuple(float(x) for x in rel)
    elif mtype == "REMESH":
        mod.mode = str(cfg.get("mode", "VOXEL"))
        if mod.mode == "VOXEL":
            mod.voxel_size = max(0.003, float(cfg.get("voxel_size", 0.015)))
            mod.use_smooth_shade = True
    elif mtype == "WEIGHTED_NORMAL":
        mod.keep_sharp = True
    elif mtype == "DECIMATE":
        mod.ratio = max(0.05, min(1.0, float(cfg.get("ratio", 0.5))))
    elif mtype == "BOOLEAN":
        mod.operation = str(cfg.get("operation", "DIFFERENCE")).upper()
        tgt = bpy.data.objects.get(str(cfg.get("object") or cfg.get("target") or ""))
        if tgt:
            mod.object = tgt
    if apply_now:
        apply_modifiers(obj)
        if mtype == "BOOLEAN":
            obj["last_boolean_manifold"] = verify_manifold_after_boolean(obj).get("is_manifold", False)
    return mod


def smart_uv_unwrap(objs, angle_limit_deg=66.0):
    count = 0
    for o in objs or []:
        if not o or o.type != "MESH" or len(o.data.polygons) == 0:
            continue
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        if not o.data.uv_layers:
            o.data.uv_layers.new(name="UVMap")
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        try:
            bpy.ops.uv.smart_project(angle_limit=math.radians(angle_limit_deg), island_margin=0.02)
            count += 1
        except Exception:
            pass
        finally:
            bpy.ops.object.mode_set(mode="OBJECT")
    return count


def measure_gap_mm(parent_obj, child_obj):
    p_min, p_max = world_bbox([parent_obj])
    c_min, c_max = world_bbox([child_obj])
    dx = max(0.0, max(p_min.x - c_max.x, c_min.x - p_max.x))
    dy = max(0.0, max(p_min.y - c_max.y, c_min.y - p_max.y))
    dz = max(0.0, max(p_min.z - c_max.z, c_min.z - p_max.z))
    return round(math.sqrt(dx * dx + dy * dy + dz * dz) * 1000.0, 2)


def align_object(obj, target_obj=None, mode="ground_z", target_z=0.0):
    if mode == "ground_z" or target_obj is None:
        return ground_objects_to_z([obj], target_z)
    t_min, t_max = world_bbox([target_obj])
    o_min, o_max = world_bbox([obj])
    if mode == "stack_top":
        obj.location.z += t_max.z - o_min.z
    elif mode == "center_xy":
        t_c = (t_min + t_max) * 0.5
        o_c = (o_min + o_max) * 0.5
        obj.location.x += t_c.x - o_c.x
        obj.location.y += t_c.y - o_c.y
    bpy.context.view_layer.update()
    return 0.0
