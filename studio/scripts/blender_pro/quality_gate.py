"""
Zalvryx Plus v9.9.0 — Automatic Anti-Slop Quality Gate for Blender 5.x models.
Detects boxy un-beveled primitives, missing/flat materials, non-manifold edges,
floating parts (Z != 0), empty/degenerate geometry, and unrealistic scale.
"""

import bpy
import bmesh
from mathutils import Vector
from .bmesh_toolkit import world_bbox


def _is_procedural_pbr(mat):
    if not mat or not mat.use_nodes or not mat.node_tree:
        return False
    nt = mat.node_tree
    has_variation = False
    for node in nt.nodes:
        if node.type in (
            "TEX_NOISE",
            "TEX_VORONOI",
            "TEX_WAVE",
            "TEX_MUSGRAVE",
            "TEX_IMAGE",
            "TEX_GRADIENT",
            "AMBIENT_OCCLUSION",
            "BUMP",
            "NORMAL_MAP",
        ):
            has_variation = True
            break
    return has_variation


def _is_beveled_or_smooth(obj):
    for mod in obj.modifiers:
        if mod.type in ("BEVEL", "SUBSURF"):
            return True
    me = obj.data
    n_verts = len(me.vertices)
    n_polys = len(me.polygons)
    if n_verts >= 24 and n_polys >= 18:
        smooth_polys = sum(1 for p in me.polygons if p.use_smooth)
        if smooth_polys > 0:
            return True
    return False


def _is_boxy_primitive(obj):
    me = obj.data
    n_verts = len(me.vertices)
    n_polys = len(me.polygons)
    if any(mod.type in ("BEVEL", "SUBSURF") for mod in obj.modifiers):
        return False
    # Classic raw cube: 8 verts, 6 faces
    if n_verts <= 12 and n_polys <= 12:
        return True
    # Raw sharp cylinder/prism without smooth shading
    smooth_polys = sum(1 for p in me.polygons if p.use_smooth)
    if n_verts <= 64 and smooth_polys == 0:
        return True
    return False


def audit_scene(exclude_prefixes=("ZStudio_",), min_parts=1, target_score=85):
    """Audit all subject mesh objects in the active scene and return score 0..100 + issues."""
    objs = [
        o for o in bpy.data.objects
        if o.type == "MESH" and not any(o.name.startswith(p) for p in exclude_prefixes)
    ]

    issues = []
    if not objs:
        return {
            "score": 0,
            "passed": False,
            "issues": [{"code": "empty_or_degenerate_geometry", "severity": "critical", "message": "No mesh objects found in scene."}],
            "metrics": {
                "object_count": 0,
                "verts": 0,
                "tris": 0,
                "non_manifold": 0,
                "zero_area_faces": 0,
                "beveled_objects": 0,
                "bevel_ratio": 0.0,
                "silhouette_detail": 0.0,
                "material_richness": 0,
                "pbr_materials": 0,
                "flat_materials": 0,
                "boxy_objects": 0,
                "grounded_z": False,
                "min_z": None,
                "dimensions_m": [0.0, 0.0, 0.0],
            },
        }

    total_verts = 0
    total_tris = 0
    non_manifold = 0
    zero_area = 0
    beveled_objects = 0
    boxy_objects = 0
    pbr_mat_names = set()
    flat_mat_names = set()
    missing_mat_objs = []

    for o in objs:
        me = o.data
        total_verts += len(me.vertices)
        bm = bmesh.new()
        bm.from_mesh(me)
        non_manifold += sum(1 for e in bm.edges if not e.is_manifold)
        zero_area += sum(1 for f in bm.faces if f.calc_area() < 1e-8)
        total_tris += sum(max(1, len(f.verts) - 2) for f in bm.faces)
        bm.free()

        if _is_beveled_or_smooth(o):
            beveled_objects += 1
        if _is_boxy_primitive(o):
            boxy_objects += 1

        mats = [m for m in me.materials if m is not None]
        if not mats:
            missing_mat_objs.append(o.name)
        else:
            for m in mats:
                if _is_procedural_pbr(m):
                    pbr_mat_names.add(m.name)
                else:
                    flat_mat_names.add(m.name)

    mins, maxs = world_bbox(objs)
    dims = [
        round(max(0.0, maxs.x - mins.x), 4),
        round(max(0.0, maxs.y - mins.y), 4),
        round(max(0.0, maxs.z - mins.z), 4),
    ]
    min_z = round(float(mins.z), 4)
    grounded_z = -0.05 <= min_z <= 0.03

    score = 100

    if total_verts < 8 or total_tris < 4:
        score -= 60
        issues.append({"code": "empty_or_degenerate_geometry", "severity": "critical", "message": f"Degenerate geometry ({total_verts} verts, {total_tris} tris)."})

    if boxy_objects > 0:
        penalty = min(45, 22 + boxy_objects * 8)
        score -= penalty
        issues.append({"code": "boxy_primitive_detected", "severity": "error", "message": f"{boxy_objects} object(s) appear to be raw un-beveled boxy primitives."})

    req_parts = max(1, int(min_parts))
    if len(objs) < req_parts:
        score -= min(30, 12 * (req_parts - len(objs)))
        issues.append({"code": "cheap_blockout_detected", "severity": "error", "message": f"Model has only {len(objs)} part(s), fewer than required min_parts={req_parts} (secondary/tertiary detail missing)."})
    elif len(objs) <= 2 and total_verts < 180:
        score -= 28
        issues.append({"code": "cheap_blockout_detected", "severity": "error", "message": f"Cheap 1-2 primitive blockout detected ({len(objs)} part(s), {total_verts} verts). Add secondary/tertiary detail and bevels."})

    bevel_ratio = round(beveled_objects / float(max(1, len(objs))), 3)
    silhouette_detail = round(min(1.0, total_verts / float(max(120, len(objs) * 90))), 3)
    material_richness = len(pbr_mat_names)

    if beveled_objects == 0:
        score -= 20
        issues.append({"code": "no_bevel_or_smooth", "severity": "warning", "message": "No object has bevel/subdivision or smooth shading."})

    if missing_mat_objs:
        score -= min(30, 18 + len(missing_mat_objs) * 4)
        issues.append({"code": "missing_material", "severity": "error", "message": f"Missing material on: {', '.join(missing_mat_objs[:5])}."})

    if len(pbr_mat_names) == 0:
        score -= 22
        issues.append({"code": "flat_material_detected", "severity": "error", "message": "No procedural/textured PBR material detected (all flat or missing)."})
    elif flat_mat_names:
        score -= min(12, len(flat_mat_names) * 4)
        issues.append({"code": "flat_material_detected", "severity": "warning", "message": f"Flat single-color material(s): {', '.join(sorted(flat_mat_names)[:5])}."})

    if non_manifold > 0:
        score -= min(20, 6 + int(non_manifold / 4))
        issues.append({"code": "non_manifold_edges", "severity": "warning", "message": f"{non_manifold} non-manifold edge(s) detected."})

    if not grounded_z:
        score -= 15
        issues.append({"code": "floating_above_ground", "severity": "warning", "message": f"Lowest point min_z={min_z}m (expected near 0.0m)."})

    max_dim = max(dims)
    if max_dim > 200.0 or max_dim < 0.005:
        score -= 15
        issues.append({"code": "unrealistic_scale", "severity": "warning", "message": f"Unrealistic scene scale dimensions_m={dims}."})

    score = max(0, min(100, int(score)))
    req_score = max(60, min(100, int(target_score)))
    has_blocking = any(
        i["severity"] == "critical" or i["code"] in ("boxy_primitive_detected", "cheap_blockout_detected")
        for i in issues
    )
    passed = score >= req_score and not has_blocking

    return {
        "score": score,
        "passed": passed,
        "issues": issues,
        "metrics": {
            "object_count": len(objs),
            "verts": total_verts,
            "tris": total_tris,
            "non_manifold": non_manifold,
            "zero_area_faces": zero_area,
            "beveled_objects": beveled_objects,
            "bevel_ratio": bevel_ratio,
            "silhouette_detail": silhouette_detail,
            "material_richness": material_richness,
            "pbr_materials": len(pbr_mat_names),
            "flat_materials": len(flat_mat_names),
            "boxy_objects": boxy_objects,
            "grounded_z": grounded_z,
            "min_z": min_z,
            "dimensions_m": dims,
        },
    }
