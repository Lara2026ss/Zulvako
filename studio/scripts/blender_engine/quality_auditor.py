"""
Style-aware quality gate & Top-5 artificial cue detector for Blender 5.x.
"""

import bpy
import bmesh
from .geometry_ops import world_bbox


def _is_procedural_mat(mat):
    if not mat or not mat.use_nodes or not mat.node_tree:
        return False
    types = {n.type for n in mat.node_tree.nodes}
    return bool(types & {"TEX_NOISE", "TEX_IMAGE", "AMBIENT_OCCLUSION", "BUMP", "SHADERTORGB", "VALTORGB"})


def _is_boxy_cube(obj):
    if not obj or obj.type != "MESH" or not obj.data:
        return False
    verts = len(obj.data.vertices)
    polys = len(obj.data.polygons)
    has_bevel = any(m.type in ("BEVEL", "SUBSURF") for m in obj.modifiers)
    return verts == 8 and polys == 6 and not has_bevel


def audit_scene(style="photoreal", target_dims_m=None, min_parts=2, target_score=85):
    objs = [
        o for o in bpy.data.objects
        if o.type == "MESH" and not o.name.startswith(("ZStudio_", "Studio_"))
    ]
    st = str(style or "photoreal").lower()
    score = 100
    issues = []
    fixes = []

    if not objs:
        return {
            "ok": True,
            "passed": False,
            "score": 0,
            "style": st,
            "metrics": {"part_count": 0, "tris": 0, "verts": 0, "non_manifold": 0, "grounded_z": False},
            "top_defects": [{"code": "empty_scene", "severity": "critical", "message": "No editable meshes in scene."}],
            "actionable_fixes": ["Create primary blockout geometry before running audit_quality."],
        }

    total_tris = 0
    total_verts = 0
    non_manifold = 0
    boxy_objs = []
    flat_mats = []
    missing_uv = 0

    for o in objs:
        total_verts += len(o.data.vertices)
        total_tris += sum(max(1, len(p.vertices) - 2) for p in o.data.polygons)
        if _is_boxy_cube(o):
            boxy_objs.append(o.name)
        if not o.data.uv_layers:
            missing_uv += 1
        if st not in ("npr_2d", "toon"):
            if len(o.data.materials) == 0 or not any(_is_procedural_mat(m) for m in o.data.materials if m):
                flat_mats.append(o.name)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        non_manifold += sum(1 for e in bm.edges if not e.is_manifold)
        bm.free()

    mn, mx = world_bbox(objs)
    dims = [round(mx.x - mn.x, 4), round(mx.y - mn.y, 4), round(mx.z - mn.z, 4)]
    grounded_z = abs(mn.z) <= 0.025

    if boxy_objs:
        score -= min(40, 20 + len(boxy_objs) * 10)
        issues.append({"code": "boxy_primitive_detected", "severity": "high", "message": f"Un-beveled cubes: {boxy_objs[:5]}"})
        fixes.append("Apply multi-segment BEVEL (clamp_overlap=True) or SUBSURF via modifier_stack.")

    if len(objs) < int(min_parts):
        score -= 20
        issues.append({"code": "insufficient_hierarchy", "severity": "high", "message": f"Part count {len(objs)} < {int(min_parts)}."})
        fixes.append("Add secondary and tertiary structural parts (frames, trims, fasteners, rims).")

    if flat_mats and st in ("photoreal", "stylized", "cute_clay"):
        score -= min(25, 10 + len(flat_mats) * 4)
        issues.append({"code": "flat_material_detected", "severity": "medium", "message": f"Flat/missing procedural material on: {flat_mats[:5]}"})
        fixes.append("Assign multi-scale PBR / clay shaders using material_build.")

    if not grounded_z:
        score -= 12
        issues.append({"code": "ungrounded_floating", "severity": "medium", "message": f"min_z={round(mn.z, 4)} m (expected ~0.0)."})
        fixes.append("Ground the assembly to Z = 0.0 using assembly_align(mode='ground_z').")

    if non_manifold > 0:
        score -= min(18, 6 + non_manifold // 10)
        issues.append({"code": "non_manifold_geometry", "severity": "warn", "message": f"{non_manifold} non-manifold edges detected."})
        fixes.append("Run mesh_edit(op='merge_by_distance') and mesh_edit(op='fill_holes').")

    dim_audit = None
    if target_dims_m and len(target_dims_m) == 3:
        deltas = [round(dims[i] - float(target_dims_m[i]), 4) for i in range(3)]
        max_pct = max(abs(deltas[i]) / max(0.05, float(target_dims_m[i])) for i in range(3))
        dim_audit = {"target_m": list(target_dims_m), "actual_m": dims, "delta_m": deltas, "within_tolerance": max_pct <= 0.25}
        if not dim_audit["within_tolerance"]:
            score -= 10
            issues.append({"code": "dimension_drift", "severity": "medium", "message": f"Actual dims {dims} m differ >25% from blueprint {list(target_dims_m)} m."})
            fixes.append("Rescale geometry to match blueprint target_dims_m.")

    score = max(0, min(100, int(score)))
    passed = score >= int(target_score) and len(boxy_objs) == 0 and grounded_z

    return {
        "ok": True,
        "passed": passed,
        "score": score,
        "style": st,
        "dimensional_audit": dim_audit,
        "metrics": {
            "part_count": len(objs),
            "tris": total_tris,
            "verts": total_verts,
            "non_manifold": non_manifold,
            "missing_uv": missing_uv,
            "dimensions_m": dims,
            "min_z": round(mn.z, 4),
            "grounded_z": grounded_z,
        },
        "top_defects": issues[:5],
        "actionable_fixes": fixes[:5],
    }
