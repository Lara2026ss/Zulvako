"""
Zalvryx Plus v9.9.3 — Studio-Grade Parametric bmesh & Modifier Toolkit (Blender 4.1+ / 5.x safe).
Provides clean multi-part hard-surface (panel seams, lofts, vents, radial bolts), organic subsurf
with controlled creases/deformers, revolved lathes, NURBS curve tubes, safe booleans, collection
hierarchy, Smart UVs, and exact Z=0 grounding.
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


def build_panel_box(
    name,
    size=(1.0, 1.0, 1.0),
    location=(0.0, 0.0, 0.0),
    bevel_width=0.02,
    segments=3,
    inset_thickness=0.04,
    recess_depth=0.015,
    panel_axes=("Y", "Z"),
):
    """Hard-surface housing with recessed panel seams, compound bevels, and weighted normals."""
    sx, sy, sz = float(size[0]), float(size[1]), float(size[2])
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((sx, sy, sz, 1.0)))

    axes = {str(a).upper() for a in (panel_axes or ("Y",))}
    target_faces = []
    for f in bm.faces:
        n = f.normal
        if ("X" in axes and abs(n.x) > 0.8) or ("Y" in axes and abs(n.y) > 0.8) or ("Z" in axes and abs(n.z) > 0.8):
            target_faces.append(f)

    min_dim = min(sx, sy, sz)
    ins = min(float(inset_thickness), min_dim * 0.24)
    dep = min(abs(float(recess_depth)), min_dim * 0.16)
    if target_faces and ins > 0.001:
        bmesh.ops.inset_individual(
            bm,
            faces=target_faces,
            thickness=ins,
            depth=-dep,
            use_even_offset=True,
        )

    bw = min(float(bevel_width), min_dim * 0.14)
    if bw > 0.0005:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bw,
            segments=max(2, int(segments)),
            affect="EDGES",
            clamp_overlap=True,
            profile=0.55,
        )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    ensure_smooth_shading(obj)
    wn = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
    wn.keep_sharp = True
    apply_all_modifiers(obj)
    return obj


def build_loft_mesh(name, profiles_xyz, closed_loop=False, cap_ends=True, subsurf_levels=1, location=(0.0, 0.0, 0.0)):
    """Loft clean quad topology across a sequence of equal-length 3D cross-section rings."""
    if not profiles_xyz or len(profiles_xyz) < 2:
        raise ValueError("profiles_xyz requires at least 2 cross-section rings.")
    ring_len = len(profiles_xyz[0])
    if ring_len < 3:
        raise ValueError("Each loft profile ring must have at least 3 points.")

    bm = bmesh.new()
    rings = []
    for ring in profiles_xyz:
        if len(ring) != ring_len:
            raise ValueError("All loft profile rings must have identical point counts.")
        rings.append([bm.verts.new((float(p[0]), float(p[1]), float(p[2]))) for p in ring])

    num_rings = len(rings)
    limit = num_rings if closed_loop else (num_rings - 1)
    for r_idx in range(limit):
        r_a = rings[r_idx]
        r_b = rings[(r_idx + 1) % num_rings]
        for i in range(ring_len):
            j = (i + 1) % ring_len
            try:
                bm.faces.new((r_a[i], r_a[j], r_b[j], r_b[i]))
            except ValueError:
                pass

    if cap_ends and not closed_loop:
        try:
            bm.faces.new(list(reversed(rings[0])))
            bm.faces.new(rings[-1])
        except ValueError:
            pass

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0002)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    ensure_smooth_shading(obj)
    if int(subsurf_levels) > 0:
        add_subsurf(obj, levels=int(subsurf_levels), render_levels=int(subsurf_levels))
        apply_all_modifiers(obj)
    return obj


def build_vent_grille(name, slot_size=(0.14, 0.018, 0.012), count=5, spacing=0.024, location=(0.0, 0.0, 0.0)):
    """Build a single combined hard-surface louver/vent grille mesh with beveled slats."""
    bm = bmesh.new()
    sx, sy, sz = float(slot_size[0]), float(slot_size[1]), float(slot_size[2])
    n = max(2, min(24, int(count)))
    step = float(spacing)
    start_z = -0.5 * (n - 1) * step
    for i in range(n):
        mat = Matrix.Translation((0.0, 0.0, start_z + i * step)) @ Matrix.Diagonal((sx, sy, sz, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=mat)

    bw = min(sx, sy, sz) * 0.22
    if bw > 0.0004:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bw, segments=2, affect="EDGES", clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    ensure_smooth_shading(obj)
    return obj


def build_radial_bolts(name, count=6, radius=0.08, z=0.02, bolt_r=0.007, bolt_h=0.006, location=(0.0, 0.0, 0.0)):
    """Create a unified ring of chamfered hex/dome tertiary fasteners for authentic mechanical detail."""
    bm = bmesh.new()
    n = max(3, min(32, int(count)))
    rad = float(radius)
    br = max(0.001, float(bolt_r))
    bh = max(0.001, float(bolt_h))
    for i in range(n):
        ang = (i / float(n)) * math.tau
        cx = math.cos(ang) * rad
        cy = math.sin(ang) * rad
        mat = Matrix.Translation((cx, cy, float(z) + bh * 0.5))
        bmesh.ops.create_cone(
            bm,
            cap_ends=True,
            cap_tris=False,
            segments=6,
            radius1=br,
            radius2=br * 0.86,
            depth=bh,
            matrix=mat,
        )
    bw = min(br, bh) * 0.24
    if bw > 0.0002:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bw, segments=2, affect="EDGES", clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    ensure_smooth_shading(obj)
    return obj


def build_organic_subsurf(
    name,
    size=(0.3, 0.3, 0.4),
    location=(0.0, 0.0, 0.0),
    subsurf_levels=2,
    taper_factor=0.0,
    twist_angle_deg=0.0,
    top_crease=0.0,
    bottom_crease=0.35,
):
    """Build an organic sculptural volume with Subdivision Surface, controlled boundary creases, and deformers."""
    sx, sy, sz = float(size[0]), float(size[1]), float(size[2])
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((sx, sy, sz, 1.0)))
    bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=1, use_grid_fill=True)

    crease_layer = bm.edges.layers.float.get("crease_edge") or bm.edges.layers.float.new("crease_edge")
    half_z = sz * 0.5
    for e in bm.edges:
        avg_z = (e.verts[0].co.z + e.verts[1].co.z) * 0.5
        if avg_z < -half_z * 0.85 and bottom_crease > 0:
            e[crease_layer] = min(1.0, float(bottom_crease))
        elif avg_z > half_z * 0.85 and top_crease > 0:
            e[crease_layer] = min(1.0, float(top_crease))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    add_subsurf(obj, levels=max(2, min(3, int(subsurf_levels))), render_levels=max(2, min(3, int(subsurf_levels))))

    if abs(float(taper_factor)) > 1e-4:
        mod = obj.modifiers.new(name="Taper", type="SIMPLE_DEFORM")
        mod.deform_method = "TAPER"
        mod.deform_axis = "Z"
        mod.factor = float(taper_factor)

    if abs(float(twist_angle_deg)) > 1e-3:
        mod = obj.modifiers.new(name="Twist", type="SIMPLE_DEFORM")
        mod.deform_method = "TWIST"
        mod.deform_axis = "Z"
        mod.angle = math.radians(float(twist_angle_deg))

    apply_all_modifiers(obj)
    recalc_normals_outward(obj)
    ensure_smooth_shading(obj)
    return obj


def organize_into_collection(collection_name, objs):
    """Group objects cleanly into a named Blender Collection for structured scene hierarchy."""
    col = bpy.data.collections.get(collection_name)
    if col is None:
        col = bpy.data.collections.new(collection_name)
        bpy.context.scene.collection.children.link(col)
    for o in objs:
        if not o:
            continue
        if o.name not in col.objects:
            col.objects.link(o)
        for other in list(o.users_collection):
            if other != col:
                other.objects.unlink(o)
    return col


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
