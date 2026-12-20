"""
Zalvryx Plus v9.9.0 — Parametric bmesh & Modifier Toolkit (Blender 4.1+ / 5.x safe).
Provides clean, non-boxy geometry builders, multi-segment bevels, adaptive subsurf,
curves-to-mesh, safe booleans, smart UVs, and exact Z=0 grounding.
"""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix


def ensure_smooth_shading(obj):
    """Enable smooth polygon shading without deprecated use_auto_smooth."""
    if not obj or obj.type != "MESH" or not obj.data:
        return obj
    me = obj.data
    n = len(me.polygons)
    if n > 0:
        me.polygons.foreach_set("use_smooth", [True] * n)
        me.update()
    return obj


def recalc_normals_outward(obj):
    """Recalculate all face normals outward using bmesh."""
    if not obj or obj.type != "MESH" or not obj.data:
        return obj
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if len(bm.faces) > 0:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return obj


def apply_all_modifiers(obj):
    """Apply all modifiers on a single mesh object safely."""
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


def bevel_object(obj, width=0.015, segments=3, angle_limit_deg=30.0, add_weighted_normal=True):
    """Add multi-segment bevel with clamp_overlap and optional WeightedNormal."""
    if not obj or obj.type != "MESH":
        return obj
    bev = obj.modifiers.new(name="Bevel", type="BEVEL")
    bev.width = max(0.0005, float(width))
    bev.segments = max(2, int(segments))
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(float(angle_limit_deg))
    bev.use_clamp_overlap = True
    if hasattr(bev, "harden_normals"):
        bev.harden_normals = False
    if add_weighted_normal:
        ensure_smooth_shading(obj)
        wn = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
        wn.keep_sharp = True
    return obj


def add_subsurf(obj, levels=2, render_levels=2):
    """Add adaptive Subdivision Surface modifier."""
    if not obj or obj.type != "MESH":
        return obj
    sub = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    sub.levels = max(1, min(3, int(levels)))
    sub.render_levels = max(1, min(3, int(render_levels)))
    ensure_smooth_shading(obj)
    return obj


def add_solidify(obj, thickness=0.02, offset=0.0):
    """Add Solidify modifier with clean thickness."""
    if not obj or obj.type != "MESH":
        return obj
    sol = obj.modifiers.new(name="Solidify", type="SOLIDIFY")
    sol.thickness = max(0.001, float(thickness))
    sol.offset = float(offset)
    return obj


def add_mirror(obj, axis="X", use_clip=True):
    """Add Mirror modifier on requested axis."""
    if not obj or obj.type != "MESH":
        return obj
    mir = obj.modifiers.new(name="Mirror", type="MIRROR")
    ax = str(axis).upper()
    mir.use_axis[0] = "X" in ax
    mir.use_axis[1] = "Y" in ax
    mir.use_axis[2] = "Z" in ax
    mir.use_clip = bool(use_clip)
    return obj


def clean_boolean(target, cutter, operation="DIFFERENCE", delete_cutter=True):
    """Perform a clean boolean operation with normal recalculation."""
    if not target or not cutter:
        return target
    op = str(operation).upper()
    if op not in ("DIFFERENCE", "UNION", "INTERSECT"):
        op = "DIFFERENCE"
    mod = target.modifiers.new(name=f"Bool_{op}", type="BOOLEAN")
    mod.operation = op
    mod.object = cutter
    if hasattr(mod, "solver"):
        mod.solver = "EXACT"
    bpy.ops.object.select_all(action="DESELECT")
    target.select_set(True)
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=mod.name)
    recalc_normals_outward(target)
    if delete_cutter:
        bpy.data.objects.remove(cutter, do_unlink=True)
    return target


def build_lathe_profile(name, profile_rz, segments=32, location=(0.0, 0.0, 0.0), cap_ends=True):
    """
    Build a smooth revolved mesh from a list of (radius, z) profile points.
    Automatically removes doubles, caps ends if requested, and recalculates normals.
    """
    pts = [(max(0.0, float(r)), float(z)) for r, z in profile_rz]
    if len(pts) < 2:
        raise ValueError("profile_rz must contain at least 2 (radius, z) points.")

    bm = bmesh.new()
    verts = [bm.verts.new((r, 0.0, z)) for r, z in pts]
    edges = []
    for i in range(len(verts) - 1):
        edges.append(bm.edges.new((verts[i], verts[i + 1])))

    geom = list(verts) + edges
    bmesh.ops.spin(
        bm,
        geom=geom,
        cent=(0.0, 0.0, 0.0),
        axis=(0.0, 0.0, 1.0),
        angle=math.tau,
        steps=max(12, int(segments)),
        use_merge=True,
    )
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    try:
        bmesh.ops.dissolve_degenerate(bm, dist=0.0001, edges=bm.edges)
    except Exception:
        pass
    if cap_ends:
        boundary_edges = [e for e in bm.edges if e.is_boundary]
        if boundary_edges:
            try:
                bmesh.ops.contextual_create(bm, geom=boundary_edges)
            except Exception:
                try:
                    bmesh.ops.holes_fill(bm, edges=boundary_edges, sides=0)
                except Exception:
                    pass
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    ensure_smooth_shading(obj)
    return obj


def build_curve_tube(name, points, bevel_depth=0.025, bevel_res=8, resolution=16, closed=False, convert_to_mesh=True):
    """Create a smooth Bezier/NURBS tube along 3D points and optionally convert to mesh."""
    if not points or len(points) < 2:
        raise ValueError("points must contain at least 2 [x, y, z] coordinates.")
    curve_data = bpy.data.curves.new(name=f"{name}_Curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.resolution_u = max(8, int(resolution))
    curve_data.bevel_depth = max(0.001, float(bevel_depth))
    curve_data.bevel_resolution = max(2, int(bevel_res))
    curve_data.use_fill_caps = True

    spline = curve_data.splines.new(type="NURBS")
    spline.points.add(len(points) - 1)
    for i, pt in enumerate(points):
        spline.points[i].co = (float(pt[0]), float(pt[1]), float(pt[2]), 1.0)
    spline.use_endpoint_u = not closed
    spline.use_cyclic_u = bool(closed)
    spline.resolution_u = max(8, int(resolution))

    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.collection.objects.link(obj)
    if convert_to_mesh:
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.convert(target="MESH")
        obj = bpy.context.active_object
        obj.name = name
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
        boundary_edges = [e for e in bm.edges if e.is_boundary]
        if boundary_edges:
            try:
                bmesh.ops.holes_fill(bm, edges=boundary_edges, sides=0)
            except Exception:
                pass
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(obj.data)
        bm.free()
        obj.data.update()
        ensure_smooth_shading(obj)
    return obj


def build_beveled_box(name, size=(1.0, 1.0, 1.0), location=(0.0, 0.0, 0.0), bevel_width=0.025, segments=3):
    """Create a clean beveled box (never a raw sharp cube)."""
    sx, sy, sz = float(size[0]), float(size[1]), float(size[2])
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((sx, sy, sz, 1.0)))
    bw = min(float(bevel_width), min(sx, sy, sz) * 0.22)
    if bw > 0.0005:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bw,
            segments=max(2, int(segments)),
            affect="EDGES",
            clamp_overlap=True,
            profile=0.5,
        )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    ensure_smooth_shading(obj)
    return obj


def world_bbox(objs):
    """Compute combined world-space bounding box (mins, maxs) for mesh objects."""
    meshes = [o for o in objs if o and o.type == "MESH"]
    if not meshes:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    bpy.context.view_layer.update()
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for o in meshes:
        for corner in o.bound_box:
            wc = o.matrix_world @ Vector(corner)
            mins.x = min(mins.x, wc.x)
            mins.y = min(mins.y, wc.y)
            mins.z = min(mins.z, wc.z)
            maxs.x = max(maxs.x, wc.x)
            maxs.y = max(maxs.y, wc.y)
            maxs.z = max(maxs.z, wc.z)
    return mins, maxs


def ground_objects_to_z(objs, z=0.0):
    """Translate the group vertically so its lowest world vertex rests exactly on Z=z."""
    meshes = [o for o in objs if o and o.type == "MESH"]
    if not meshes:
        return 0.0
    mins, _ = world_bbox(meshes)
    dz = float(z) - mins.z
    if abs(dz) > 1e-6:
        for o in meshes:
            if o.parent is None:
                o.location.z += dz
        bpy.context.view_layer.update()
    return dz


def auto_smart_uv(objs, angle_limit_deg=66.0, island_margin=0.02):
    """Generate Smart UV Project coordinates for a list of mesh objects."""
    meshes = [o for o in objs if o and o.type == "MESH"]
    if not meshes:
        return 0
    count = 0
    for o in meshes:
        if len(o.data.polygons) == 0:
            continue
        if not o.data.uv_layers:
            o.data.uv_layers.new(name="UVMap")
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        try:
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.select_all(action="SELECT")
            bpy.ops.uv.smart_project(
                angle_limit=math.radians(float(angle_limit_deg)),
                island_margin=float(island_margin),
            )
            bpy.ops.object.mode_set(mode="OBJECT")
            count += 1
        except Exception:
            try:
                bpy.ops.object.mode_set(mode="OBJECT")
            except Exception:
                pass
    return count
