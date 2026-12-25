"""
Style-aware quality gate & Top-5 artificial cue detector for Blender 5.x.
"""

import os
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


def _uv_zero_area_faces(mesh):
    if not mesh or not mesh.uv_layers or len(mesh.polygons) == 0:
        return 0
    uv_data = mesh.uv_layers.active.data
    zero_count = 0
    for poly in mesh.polygons:
        pts = [uv_data[i].uv for i in poly.loop_indices]
        if len(pts) < 3:
            zero_count += 1
            continue
        area2 = 0.0
        for i in range(len(pts)):
            x1, y1 = pts[i].x, pts[i].y
            x2, y2 = pts[(i + 1) % len(pts)].x, pts[(i + 1) % len(pts)].y
            area2 += x1 * y2 - x2 * y1
        if abs(area2) * 0.5 < 1e-8:
            zero_count += 1
    return zero_count


def audit_scene(style="photoreal", target_dims_m=None, min_parts=2, target_score=85, max_tris=None):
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
    zero_area_uv_faces = 0

    for o in objs:
        total_verts += len(o.data.vertices)
        total_tris += sum(max(1, len(p.vertices) - 2) for p in o.data.polygons)
        if _is_boxy_cube(o):
            boxy_objs.append(o.name)
        if not o.data.uv_layers:
            missing_uv += 1
        else:
            zero_area_uv_faces += _uv_zero_area_faces(o.data)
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

    if (missing_uv > 0 and st not in ("npr_2d", "toon")) or zero_area_uv_faces > 0:
        score -= min(12, 4 + missing_uv * 2 + (4 if zero_area_uv_faces > 0 else 0))
        issues.append({"code": "uv_health_issue", "severity": "warn", "message": f"missing_uv={missing_uv}, zero_area_uv_faces={zero_area_uv_faces}."})
        fixes.append("Run Smart UV unwrap or fix degenerate zero-area UV islands.")

    face_budget_ok = True
    if max_tris is not None and total_tris > int(max_tris):
        face_budget_ok = False
        score -= 15
        issues.append({"code": "face_budget_exceeded", "severity": "high", "message": f"Triangle count {total_tris} > budget {int(max_tris)}."})
        fixes.append("Apply DECIMATE modifier or reduce bevel/subsurf segments to meet face_budget.")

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
    passed = score >= int(target_score) and len(boxy_objs) == 0 and grounded_z and face_budget_ok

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
            "zero_area_uv_faces": zero_area_uv_faces,
            "face_budget": int(max_tris) if max_tris is not None else None,
            "dimensions_m": dims,
            "min_z": round(mn.z, 4),
            "grounded_z": grounded_z,
        },
        "top_defects": issues[:5],
        "actionable_fixes": fixes[:5],
    }


def export_roundtrip_check(glb_path, expected_dims_m=None, max_tris=None):
    if not glb_path or not os.path.exists(glb_path):
        return {"ok": True, "passed": False, "exists": False, "size_bytes": 0, "error": f"GLB not found: {glb_path}"}
    size_bytes = os.path.getsize(glb_path)
    if size_bytes <= 0:
        return {"ok": True, "passed": False, "exists": True, "size_bytes": 0, "error": "GLB file is empty."}

    existing_objs = set(bpy.data.objects)
    existing_meshes = set(bpy.data.meshes)
    temp_col = bpy.data.collections.new("Z_RoundtripCheck")
    bpy.context.scene.collection.children.link(temp_col)
    imported_objs = []
    imported_meshes = []
    try:
        bpy.ops.import_scene.gltf(filepath=glb_path)
        imported_objs = [o for o in bpy.data.objects if o not in existing_objs]
        imported_meshes = [m for m in bpy.data.meshes if m not in existing_meshes]
        for o in imported_objs:
            for c in list(o.users_collection):
                c.objects.unlink(o)
            temp_col.objects.link(o)
        meshes = [o for o in imported_objs if o.type == "MESH" and o.data]
        tri_count = sum(sum(max(1, len(p.vertices) - 2) for p in o.data.polygons) for o in meshes)
        has_uvs = bool(meshes) and all(bool(o.data.uv_layers) for o in meshes)
        mn, mx = world_bbox(meshes)
        bbox_m = [round(mx.x - mn.x, 4), round(mx.y - mn.y, 4), round(mx.z - mn.z, 4)]
        dims_ok = True
        if expected_dims_m and len(expected_dims_m) == 3:
            dims_ok = max(abs(bbox_m[i] - float(expected_dims_m[i])) / max(0.05, float(expected_dims_m[i])) for i in range(3)) <= 0.25
        budget_ok = True if max_tris is None else tri_count <= int(max_tris)
        return {
            "ok": True,
            "exists": True,
            "size_bytes": size_bytes,
            "tri_count": tri_count,
            "has_uvs": has_uvs,
            "bbox_m": bbox_m,
            "dims_ok": dims_ok,
            "budget_ok": budget_ok,
            "passed": bool(meshes) and dims_ok and budget_ok,
        }
    finally:
        for o in imported_objs:
            if o.name in bpy.data.objects:
                bpy.data.objects.remove(o, do_unlink=True)
        for m in imported_meshes:
            if m.name in bpy.data.meshes and m.users == 0:
                bpy.data.meshes.remove(m)
        if temp_col.name in bpy.data.collections:
            bpy.data.collections.remove(temp_col)
