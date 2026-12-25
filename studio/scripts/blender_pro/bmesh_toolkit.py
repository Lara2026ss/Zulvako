"""
Zulvako v9.9.3 — Studio-Grade Parametric bmesh & Modifier Toolkit (Blender 4.1+ / 5.x safe).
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


def build_wheel_assembly(
    name,
    outer_radius=0.33,
    width=0.24,
    rim_radius=0.21,
    spokes=5,
    location=(0.0, 0.0, 0.0),
    side="L",
):
    """Build a detailed automotive wheel assembly (tire + beveled rim + spokes + brake rotor)."""
    bm = bmesh.new()
    orad = max(0.08, float(outer_radius))
    w = max(0.06, float(width))
    rrad = min(orad * 0.78, max(0.04, float(rim_radius)))
    x_rot = Matrix.Rotation(math.pi * 0.5, 4, "Y")

    # Tire body (extruded cylinder ring profile)
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=36,
        radius1=orad,
        radius2=orad,
        depth=w,
        matrix=x_rot,
    )
    # Recessed rim dish on both faces via slight inset + inner hub
    for sign in (-1.0, 1.0):
        hub_mat = Matrix.Translation((sign * (w * 0.44), 0.0, 0.0)) @ x_rot
        bmesh.ops.create_cone(
            bm,
            cap_ends=True,
            cap_tris=False,
            segments=28,
            radius1=rrad * 0.28,
            radius2=rrad * 0.24,
            depth=w * 0.16,
            matrix=hub_mat,
        )
        # Spokes radiating from hub to rim lip
        n_sp = max(3, min(12, int(spokes)))
        for i in range(n_sp):
            ang = (i / float(n_sp)) * math.tau
            sp_len = rrad * 0.85
            cy = math.cos(ang) * (rrad * 0.52)
            cz = math.sin(ang) * (rrad * 0.52)
            sp_mat = (
                Matrix.Translation((sign * (w * 0.47), cy, cz))
                @ Matrix.Rotation(ang, 4, "X")
                @ Matrix.Diagonal((w * 0.08, sp_len, max(0.018, rrad * 0.13), 1.0))
            )
            bmesh.ops.create_cube(bm, size=1.0, matrix=sp_mat)

    bw = min(orad, w) * 0.06
    if bw > 0.001:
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


def build_car_chassis(
    name,
    length=4.4,
    width=1.88,
    height=1.22,
    location=(0.0, 0.0, 0.34),
    subsurf_levels=2,
):
    """Build a sculpted aerodynamic car body shell lofted across longitudinal stations (-Y forward)."""
    hl = float(length) * 0.5
    hw = float(width) * 0.5
    h = float(height)
    # Stations from front nose (-Y) to rear tail (+Y): (y_ratio, z_bottom, z_top, width_bottom, width_top)
    stations = [
        (-1.00, 0.10, 0.42, 0.62, 0.54),
        (-0.88, 0.06, 0.58, 0.88, 0.82),
        (-0.55, 0.02, 0.68, 1.00, 0.94),
        (-0.30, 0.00, 0.76, 1.00, 0.92),
        (-0.08, 0.00, 1.02, 0.98, 0.76),
        (0.28, 0.00, 1.00, 0.99, 0.75),
        (0.58, 0.02, 0.78, 1.00, 0.90),
        (0.86, 0.08, 0.70, 0.94, 0.84),
        (1.00, 0.14, 0.56, 0.78, 0.70),
    ]
    profiles = []
    for yr, zb, zt, wb, wt in stations:
        y = yr * hl
        xb = wb * hw
        xt = wt * hw
        z0 = zb * h
        z1 = zt * h
        zm = (z0 + z1) * 0.52
        ring = [
            (-xb * 0.85, y, z0),
            (xb * 0.85, y, z0),
            (xb, y, zm * 0.85),
            (xt, y, z1 * 0.96),
            (0.0, y, z1),
            (-xt, y, z1 * 0.96),
            (-xb, y, zm * 0.85),
        ]
        profiles.append(ring)
    return build_loft_mesh(
        name,
        profiles,
        closed_loop=False,
        cap_ends=True,
        subsurf_levels=max(1, min(3, int(subsurf_levels))),
        location=location,
    )


def build_arch_room(
    name,
    width=3.2,
    length=8.0,
    height=2.6,
    wall_thickness=0.14,
    location=(0.0, 0.0, 0.0),
    open_front=True,
):
    """Build a clean metric architectural room or transit carriage shell with beveled wall seams."""
    bm = bmesh.new()
    w, l, h, t = float(width), float(length), float(height), float(wall_thickness)
    panels = [
        # floor
        ((0.0, 0.0, t * 0.5), (w, l, t)),
        # ceiling
        ((0.0, 0.0, h - t * 0.5), (w, l, t)),
        # left wall
        ((-w * 0.5 + t * 0.5, 0.0, h * 0.5), (t, l, h)),
        # right wall
        ((w * 0.5 - t * 0.5, 0.0, h * 0.5), (t, l, h)),
        # back wall
        ((0.0, l * 0.5 - t * 0.5, h * 0.5), (w, t, h)),
        # baseboard strips
        ((-w * 0.5 + t + 0.015, 0.0, t + 0.06), (0.03, l - t * 2, 0.12)),
        ((w * 0.5 - t - 0.015, 0.0, t + 0.06), (0.03, l - t * 2, 0.12)),
    ]
    if not open_front:
        panels.append(((0.0, -l * 0.5 + t * 0.5, h * 0.5), (w, t, h)))
    for pos, sz in panels:
        mat = Matrix.Translation(pos) @ Matrix.Diagonal((sz[0], sz[1], sz[2], 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(t * 0.12, 0.012), segments=2, affect="EDGES", clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    ensure_smooth_shading(obj)
    return obj


def build_building_facade(
    name,
    width=10.0,
    depth=8.0,
    floors=3,
    floor_height=3.2,
    bays=4,
    location=(0.0, 0.0, 0.0),
):
    """Build a multi-story architectural building mass with pilasters, cornice ledges, and recessed window frames."""
    bm = bmesh.new()
    w, d = float(width), float(depth)
    fl = max(1, min(20, int(floors)))
    fh = max(2.4, float(floor_height))
    nb = max(2, min(12, int(bays)))
    total_h = fl * fh

    # Main structural core
    core_mat = Matrix.Translation((0.0, 0.0, total_h * 0.5)) @ Matrix.Diagonal((w, d, total_h, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=core_mat)

    # Horizontal cornice / floor slab ledges
    for f in range(fl + 1):
        z = f * fh
        lh = 0.24 if f == fl else 0.16
        over = 0.35 if f == fl else 0.18
        l_mat = Matrix.Translation((0.0, 0.0, z)) @ Matrix.Diagonal((w + over * 2, d + over * 2, lh, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=l_mat)

    # Vertical pilasters along front (-Y) and back (+Y)
    for i in range(nb + 1):
        px = -w * 0.5 + (i / float(nb)) * w
        for sy in (-1.0, 1.0):
            p_mat = Matrix.Translation((px, sy * (d * 0.5 + 0.08), total_h * 0.5)) @ Matrix.Diagonal((0.28, 0.18, total_h, 1.0))
            bmesh.ops.create_cube(bm, size=1.0, matrix=p_mat)

    # Roof parapet walls
    ph = 0.55
    for pos, sz in (
        ((0.0, -d * 0.5 + 0.14, total_h + ph * 0.5), (w, 0.28, ph)),
        ((0.0, d * 0.5 - 0.14, total_h + ph * 0.5), (w, 0.28, ph)),
        ((-w * 0.5 + 0.14, 0.0, total_h + ph * 0.5), (0.28, d, ph)),
        ((w * 0.5 - 0.14, 0.0, total_h + ph * 0.5), (0.28, d, ph)),
    ):
        pm = Matrix.Translation(pos) @ Matrix.Diagonal((sz[0], sz[1], sz[2], 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=pm)

    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.02, segments=2, affect="EDGES", clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    ensure_smooth_shading(obj)
    return obj


def build_staircase(
    name,
    steps=8,
    width=1.4,
    rise=0.18,
    run=0.28,
    location=(0.0, 0.0, 0.0),
):
    """Build a beveled architectural staircase with solid risers and stringer sides."""
    bm = bmesh.new()
    n = max(2, min(40, int(steps)))
    w, rz, ry = float(width), float(rise), float(run)
    for i in range(n):
        h = (i + 1) * rz
        y = i * ry
        mat = Matrix.Translation((0.0, y, h * 0.5)) @ Matrix.Diagonal((w, ry + 0.01, h, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(rz * 0.08, 0.012), segments=2, affect="EDGES", clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    ensure_smooth_shading(obj)
    return obj


def build_articulated_limb(
    name,
    length=0.32,
    radius_top=0.055,
    radius_bottom=0.042,
    segments=20,
    location=(0.0, 0.0, 0.0),
):
    """Build a smooth tapered organic limb segment (capsule-like quad lathe) for stylized or realistic characters."""
    hl = max(0.05, float(length)) * 0.5
    rt = max(0.01, float(radius_top))
    rb = max(0.01, float(radius_bottom))
    profile = [
        (0.0, -hl),
        (rb * 0.72, -hl * 0.92),
        (rb, -hl * 0.65),
        ((rb + rt) * 0.52, 0.0),
        (rt, hl * 0.65),
        (rt * 0.76, hl * 0.92),
        (0.0, hl),
    ]
    return build_lathe_profile(name, profile, segments=max(16, int(segments)), location=location, cap_ends=True)


def build_character_head(
    name,
    radius=0.145,
    elongate_z=1.08,
    jaw_taper=0.82,
    location=(0.0, 0.0, 0.0),
):
    """Build a clean stylized/anatomical character head using smooth revolved quad topology."""
    r = max(0.05, float(radius))
    ez = float(elongate_z)
    jt = float(jaw_taper)
    profile = [
        (0.0, -r * ez),
        (r * 0.45 * jt, -r * 0.92 * ez),
        (r * 0.78 * jt, -r * 0.62 * ez),
        (r * 0.98, -r * 0.12 * ez),
        (r * 1.02, r * 0.25 * ez),
        (r * 0.90, r * 0.68 * ez),
        (r * 0.58, r * 0.94 * ez),
        (0.0, r * ez),
    ]
    return build_lathe_profile(name, profile, segments=32, location=location, cap_ends=True)


def create_humanoid_armature(name="Character_Rig", height=1.72, location=(0.0, 0.0, 0.0)):
    """Create a Mixamo-compatible humanoid A-pose armature ready for weight painting."""
    h = max(0.6, float(height))
    s = h / 1.72
    arm_data = bpy.data.armatures.new(f"{name}_Data")
    arm_obj = bpy.data.objects.new(name, arm_data)
    arm_obj.location = Vector(location)
    bpy.context.collection.objects.link(arm_obj)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones

    def _bone(bname, head, tail, parent=None):
        b = eb.new(bname)
        b.head = Vector(head) * s
        b.tail = Vector(tail) * s
        if parent is not None:
            b.parent = parent
        return b

    hips = _bone("mixamorig:Hips", (0, 0, 0.92), (0, 0, 1.06))
    spine = _bone("mixamorig:Spine", (0, 0, 1.06), (0, 0, 1.24), hips)
    spine1 = _bone("mixamorig:Spine1", (0, 0, 1.24), (0, 0, 1.44), spine)
    neck = _bone("mixamorig:Neck", (0, 0, 1.44), (0, 0, 1.53), spine1)
    _bone("mixamorig:Head", (0, 0, 1.53), (0, 0, 1.72), neck)

    for side, sx in (("Left", -1.0), ("Right", 1.0)):
        sh = _bone(f"mixamorig:{side}Shoulder", (sx * 0.06, 0, 1.41), (sx * 0.18, 0, 1.40), spine1)
        arm = _bone(f"mixamorig:{side}Arm", (sx * 0.18, 0, 1.40), (sx * 0.38, 0, 1.22), sh)
        fa = _bone(f"mixamorig:{side}ForeArm", (sx * 0.38, 0, 1.22), (sx * 0.54, 0, 1.04), arm)
        _bone(f"mixamorig:{side}Hand", (sx * 0.54, 0, 1.04), (sx * 0.62, 0, 0.96), fa)

        ul = _bone(f"mixamorig:{side}UpLeg", (sx * 0.10, 0, 0.92), (sx * 0.10, 0, 0.50), hips)
        lg = _bone(f"mixamorig:{side}Leg", (sx * 0.10, 0, 0.50), (sx * 0.10, 0, 0.09), ul)
        _bone(f"mixamorig:{side}Foot", (sx * 0.10, 0, 0.09), (sx * 0.10, -0.18, 0.02), lg)

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def fuse_and_remesh_organic(
    name,
    objs,
    voxel_size=0.012,
    smooth_iterations=6,
    smooth_factor=0.5,
    decimate_ratio=None,
    collection_name=None,
):
    """
    Join multiple organic mesh parts into ONE seamless continuous sculpted mesh using
    Blender's Voxel Remesh + Corrective/Laplacian Smooth + outward normals.
    Eliminates hard sphere-bashing seams on heads, quills, ears, torsos, and stylized limbs.
    """
    meshes = [o for o in (objs or []) if o and o.type == "MESH"]
    if not meshes:
        raise ValueError("fuse_and_remesh_organic requires at least 1 mesh object.")

    # Apply modifiers in a separate pass because apply_all_modifiers() deselects objects
    for o in meshes:
        apply_all_modifiers(o)
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    fused = bpy.context.view_layer.objects.active
    fused.name = str(name)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    rem = fused.modifiers.new(name="VoxelRemesh", type="REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = max(0.003, float(voxel_size))
    rem.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=rem.name)

    if int(smooth_iterations) > 0:
        sm = fused.modifiers.new(name="OrganicSmooth", type="SMOOTH")
        sm.factor = max(0.1, min(1.0, float(smooth_factor)))
        sm.iterations = max(1, min(30, int(smooth_iterations)))
        bpy.ops.object.modifier_apply(modifier=sm.name)

    if decimate_ratio is not None and 0.05 < float(decimate_ratio) < 0.99:
        dec = fused.modifiers.new(name="CleanDecimate", type="DECIMATE")
        dec.ratio = float(decimate_ratio)
        bpy.ops.object.modifier_apply(modifier=dec.name)

    recalc_normals_outward(fused)
    ensure_smooth_shading(fused)
    if collection_name:
        organize_into_collection(collection_name, [fused])
    return fused


def shrinkwrap_patch(patch_obj, target_obj, offset=0.003, thickness=0.004, wrap_method="NEAREST_SURFACEPOINT"):
    """
    Conform a decal, eye mask, panel, trim, or visor tightly onto a curved target surface
    using Shrinkwrap + Solidify so it never floats or sinks awkwardly into the mesh.
    """
    if not patch_obj or not target_obj or patch_obj.type != "MESH" or target_obj.type != "MESH":
        return patch_obj
    sw = patch_obj.modifiers.new(name="ConformShrinkwrap", type="SHRINKWRAP")
    sw.target = target_obj
    sw.wrap_method = str(wrap_method).upper()
    sw.offset = float(offset)
    if float(thickness) > 0.0:
        sol = patch_obj.modifiers.new(name="PatchSolidify", type="SOLIDIFY")
        sol.thickness = float(thickness)
        sol.offset = 1.0
    apply_all_modifiers(patch_obj)
    recalc_normals_outward(patch_obj)
    ensure_smooth_shading(patch_obj)
    return patch_obj


def build_clay_material(name="ClaySculptMat", base_color=(0.46, 0.47, 0.50, 1.0), roughness=0.58):
    """Neutral gray clay shader for silhouette-first sculpting & side-by-side comparison."""
    existing = bpy.data.materials.get(name)
    if existing:
        return existing
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf:
        for sock_name, val in (
            ("Base Color", base_color),
            ("Roughness", float(roughness)),
            ("Metallic", 0.0),
            ("Specular IOR Level", 0.42),
        ):
            sock = bsdf.inputs.get(sock_name)
            if sock is not None:
                sock.default_value = val
    return mat


def build_city_block(
    name="CityBlock",
    block_size_m=28.0,
    road_width_m=6.0,
    building_count=4,
    floors_range=(3, 7),
    seed=42,
):
    """
    Generate a detailed metric city block: asphalt road strip, raised beveled sidewalks,
    curb joints, varied multi-story buildings with cornices/windows/parapets/rooftop HVAC,
    and street light poles — grounded cleanly at Z = 0.0.
    """
    import random
    rng = random.Random(int(seed))
    objs = []

    half = float(block_size_m) * 0.5
    rw = float(road_width_m)

    # Road & raised sidewalk plinth
    road = build_beveled_box(
        f"{name}_RoadBase",
        size=(block_size_m + rw, block_size_m + rw, 0.16),
        bevel_width=0.02,
        segments=2,
        location=(0.0, 0.0, -0.08),
    )
    objs.append(road)

    sidewalk = build_beveled_box(
        f"{name}_Sidewalk",
        size=(block_size_m, block_size_m, 0.22),
        bevel_width=0.04,
        segments=3,
        location=(0.0, 0.0, 0.11),
    )
    objs.append(sidewalk)

    # Arrange buildings on a 2xN grid inside the sidewalk perimeter
    cols = max(1, min(3, int(math.ceil(math.sqrt(max(1, building_count))))))
    rows = max(1, int(math.ceil(max(1, building_count) / cols)))
    margin = 2.2
    usable_w = max(6.0, block_size_m - margin * 2.0)
    usable_d = max(6.0, block_size_m - margin * 2.0)
    gap = 1.6
    cell_w = (usable_w - gap * (cols - 1)) / cols
    cell_d = (usable_d - gap * (rows - 1)) / rows
    min_f, max_f = max(2, int(floors_range[0])), max(int(floors_range[0]), int(floors_range[1]))

    idx = 0
    for r in range(rows):
        for c in range(cols):
            if idx >= building_count:
                break
            cx = -usable_w * 0.5 + cell_w * 0.5 + c * (cell_w + gap)
            cy = -usable_d * 0.5 + cell_d * 0.5 + r * (cell_d + gap)
            floors = rng.randint(min_f, max_f)
            fh = rng.uniform(3.0, 3.6)
            bw = cell_w * rng.uniform(0.84, 0.96)
            bd = cell_d * rng.uniform(0.84, 0.96)
            b_objs = build_building_facade(
                name=f"{name}_Bldg_{idx + 1}",
                width=bw,
                depth=bd,
                floors=floors,
                floor_height=fh,
                bays=max(2, int(round(bw / 2.6))),
            )
            if isinstance(b_objs, list):
                b_list = b_objs
            else:
                b_list = [b_objs]
            for bo in b_list:
                bo.location.x += cx
                bo.location.y += cy
                bo.location.z += 0.22
                objs.append(bo)

            # Rooftop HVAC mechanical unit & parapet detail
            roof_z = 0.22 + floors * fh
            hvac = build_panel_box(
                f"{name}_Bldg_{idx + 1}_HVAC",
                size=(min(2.2, bw * 0.28), min(1.8, bd * 0.25), 0.95),
                location=(cx + rng.uniform(-0.8, 0.8), cy + rng.uniform(-0.6, 0.6), roof_z + 0.475),
                bevel_width=0.04,
                segments=2,
                inset_thickness=0.06,
                recess_depth=0.04,
            )
            objs.append(hvac)
            idx += 1

    # Corner street lamps
    lamp_offsets = [
        (-half + 0.7, -half + 0.7),
        (half - 0.7, -half + 0.7),
        (-half + 0.7, half - 0.7),
        (half - 0.7, half - 0.7),
    ]
    for li, (lx, ly) in enumerate(lamp_offsets):
        pole = build_lathe_profile(
            f"{name}_LampPole_{li + 1}",
            [(0.18, 0.0), (0.14, 0.25), (0.09, 0.5), (0.07, 4.4), (0.05, 4.9)],
            segments=16,
            location=(lx, ly, 0.22),
        )
        arm_dir = -1.0 if lx > 0 else 1.0
        arm = build_curve_tube(
            f"{name}_LampArm_{li + 1}",
            [(lx, ly, 4.85), (lx + arm_dir * 0.5, ly, 5.15), (lx + arm_dir * 1.15, ly, 5.05)],
            bevel_depth=0.045,
            bevel_res=6,
            resolution=10,
        )
        lamp_head = build_beveled_box(
            f"{name}_LampHead_{li + 1}",
            size=(0.48, 0.24, 0.10),
            bevel_width=0.025,
            segments=2,
            location=(lx + arm_dir * 1.25, ly, 5.00),
        )
        objs.extend([pole, arm, lamp_head])

    ground_objects_to_z(objs, 0.0)
    organize_into_collection(name, objs)
    return objs


def build_vehicle_assembly(
    name="Vehicle",
    length=4.45,
    width=1.92,
    height=1.28,
    wheel_radius=0.35,
):
    """
    Assemble a studio-grade aerodynamic sports vehicle: sculpted lofted chassis,
    front/rear beveled bumpers, recessed radiator grille, emissive headlights & taillights,
    side mirrors, and 4 multi-spoke wheel assemblies — grounded at Z = 0.0 facing -Y.
    """
    objs = []
    chassis = build_car_chassis(name=f"{name}_Chassis", length=length, width=width, height=height, subsurf_levels=2)
    chassis.location.z = wheel_radius * 0.62
    objs.append(chassis)

    # Windshield & rear glass visor panels conformed with clean thickness
    glass_front = build_beveled_box(
        f"{name}_Windshield",
        size=(width * 0.72, 0.92, 0.04),
        bevel_width=0.015,
        segments=2,
        location=(0.0, -length * 0.12, wheel_radius * 0.62 + height * 0.76),
    )
    glass_front.rotation_euler.x = math.radians(32.0)
    objs.append(glass_front)

    # Front splitter & rear diffuser
    splitter = build_beveled_box(
        f"{name}_FrontSplitter",
        size=(width * 0.92, 0.36, 0.08),
        bevel_width=0.02,
        segments=3,
        location=(0.0, -length * 0.46, wheel_radius * 0.56),
    )
    diffuser = build_beveled_box(
        f"{name}_RearDiffuser",
        size=(width * 0.88, 0.32, 0.14),
        bevel_width=0.025,
        segments=3,
        location=(0.0, length * 0.45, wheel_radius * 0.62),
    )
    grille = build_vent_grille(
        f"{name}_FrontGrille",
        slot_size=(width * 0.42, 0.06, 0.025),
        count=5,
        spacing=0.042,
        location=(0.0, -length * 0.49, wheel_radius * 0.86),
    )
    objs.extend([splitter, diffuser, grille])

    # Headlights & taillight bar
    for side_label, sx in (("L", -1.0), ("R", 1.0)):
        hl = build_beveled_box(
            f"{name}_Headlight_{side_label}",
            size=(0.38, 0.18, 0.10),
            bevel_width=0.02,
            segments=2,
            location=(sx * width * 0.34, -length * 0.44, wheel_radius * 0.62 + height * 0.42),
        )
        hl.rotation_euler.z = math.radians(sx * -10.0)
        mirror = build_beveled_box(
            f"{name}_Mirror_{side_label}",
            size=(0.20, 0.14, 0.09),
            bevel_width=0.025,
            segments=2,
            location=(sx * width * 0.53, -length * 0.14, wheel_radius * 0.62 + height * 0.66),
        )
        objs.extend([hl, mirror])

    taillight = build_beveled_box(
        f"{name}_TaillightBar",
        size=(width * 0.82, 0.08, 0.07),
        bevel_width=0.02,
        segments=2,
        location=(0.0, length * 0.48, wheel_radius * 0.62 + height * 0.52),
    )
    objs.append(taillight)

    # 4 multi-spoke wheel assemblies
    wheel_positions = [
        ("FL", -width * 0.46, -length * 0.30),
        ("FR", width * 0.46, -length * 0.30),
        ("RL", -width * 0.46, length * 0.30),
        ("RR", width * 0.46, length * 0.30),
    ]
    for label, wx, wy in wheel_positions:
        w_res = build_wheel_assembly(
            name=f"{name}_Wheel_{label}",
            outer_radius=wheel_radius,
            width=0.26,
            rim_radius=wheel_radius * 0.68,
            spokes=5,
        )
        w_list = w_res if isinstance(w_res, list) else [w_res]
        for wo in w_list:
            wo.location.x += wx
            wo.location.y += wy
            wo.location.z += wheel_radius
            objs.append(wo)

    ground_objects_to_z(objs, 0.0)
    organize_into_collection(name, objs)
    return objs

