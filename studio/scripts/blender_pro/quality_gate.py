"""
Zulvako v9.9.0 — Automatic Anti-Slop Quality Gate for Blender 5.x models.
Detects boxy un-beveled primitives, missing/flat materials, non-manifold edges,
floating parts (Z != 0), empty/degenerate geometry, and unrealistic scale.
"""

import bpy
import bmesh
from mathutils import Vector
from .bmesh_toolkit import world_bbox
from .surface_metrics import evaluated_surface_group, surface_gap_mm


def _is_procedural_pbr(mat):
    if not mat or not mat.use_nodes or not mat.node_tree:
        return False
    nt = mat.node_tree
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
            return True
    return False


def _has_color_depth_or_ao(mat):
    """Detect whether material uses AO crevice darkening, image textures, or multi-tone color variation."""
    if not mat or not mat.use_nodes or not mat.node_tree:
        return False
    for node in mat.node_tree.nodes:
        if node.type in ("AMBIENT_OCCLUSION", "TEX_IMAGE", "VALTORGB", "TEX_GRADIENT"):
            return True
    return False


def _is_loose_ellipsoid(obj):
    """Detect simple un-fused UV/ico-sphere primitives (sphere-bashing anti-pattern)."""
    me = obj.data
    n_verts = len(me.vertices)
    if n_verts < 40 or n_verts > 1200:
        return False
    xs = [v.co.x for v in me.vertices]
    ys = [v.co.y for v in me.vertices]
    zs = [v.co.z for v in me.vertices]
    dx = max(1e-5, max(xs) - min(xs)) * 0.5
    dy = max(1e-5, max(ys) - min(ys)) * 0.5
    dz = max(1e-5, max(zs) - min(zs)) * 0.5
    cx = (max(xs) + min(xs)) * 0.5
    cy = (max(ys) + min(ys)) * 0.5
    cz = (max(zs) + min(zs)) * 0.5
    step = max(1, n_verts // 40)
    radii = [
        (((me.vertices[i].co.x - cx) / dx) ** 2 + ((me.vertices[i].co.y - cy) / dy) ** 2 + ((me.vertices[i].co.z - cz) / dz) ** 2) ** 0.5
        for i in range(0, n_verts, step)
    ]
    if not radii:
        return False
    mean_r = sum(radii) / len(radii)
    spread = sum((r - mean_r) ** 2 for r in radii) / len(radii)
    return spread < 0.008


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


def audit_scene(exclude_prefixes=("ZStudio_",), min_parts=1, target_score=85, expected_min_z=None, z_tolerance=0.03):
    """Audit all subject mesh objects in the active scene and return score 0..100 + issues."""
    objs = [
        o for o in bpy.data.objects
        if o.type == "MESH" and not any(o.name.startswith(p) for p in exclude_prefixes)
        and not any(c.name in ("Reference", "Clay_Blockout", "Clay Blockout") for c in o.users_collection)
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
    loose_spheres = 0
    ao_mat_names = set()
    pbr_mat_names = set()
    flat_mat_names = set()
    missing_mat_objs = []

    for o in objs:
        me = o.data
        total_verts += len(me.vertices)
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.transform(o.matrix_world)
        non_manifold += sum(1 for e in bm.edges if not e.is_manifold)
        zero_area += sum(1 for f in bm.faces if f.calc_area() < 1e-14)
        total_tris += sum(max(1, len(f.verts) - 2) for f in bm.faces)
        bm.free()

        if _is_beveled_or_smooth(o):
            beveled_objects += 1
        if _is_boxy_primitive(o):
            boxy_objects += 1
        if _is_loose_ellipsoid(o):
            loose_spheres += 1

        mats = [m for m in me.materials if m is not None]
        if not mats:
            missing_mat_objs.append(o.name)
        else:
            for m in mats:
                if _is_procedural_pbr(m):
                    pbr_mat_names.add(m.name)
                    if _has_color_depth_or_ao(m):
                        ao_mat_names.add(m.name)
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
    expected_z = 0.0 if expected_min_z is None else float(expected_min_z)
    placement_ok = grounded_z if expected_min_z is None else abs(min_z - expected_z) <= max(0.0, float(z_tolerance))

    score = 100

    if total_verts < 8 or total_tris < 4:
        score -= 60
        issues.append({"code": "empty_or_degenerate_geometry", "severity": "critical", "message": f"Degenerate geometry ({total_verts} verts, {total_tris} tris)."})

    if zero_area:
        score -= min(20, 8 + zero_area)
        issues.append({"code": "degenerate_faces", "severity": "error", "message": f"{zero_area} caras degeneradas en espacio mundial."})

    if boxy_objects > 0:
        penalty = min(45, 22 + boxy_objects * 8)
        score -= penalty
        issues.append({"code": "boxy_primitive_detected", "severity": "error", "message": f"{boxy_objects} object(s) appear to be raw un-beveled boxy primitives."})

    if loose_spheres >= 10:
        penalty = min(35, 18 + (loose_spheres - 10) * 2)
        score -= penalty
        issues.append({"code": "sphere_bashing_detected", "severity": "error", "message": f"{loose_spheres} separate un-fused ellipsoid/sphere primitives detected. Use fuse_and_remesh_organic() to merge organic parts into seamless continuous topology."})

    if len(pbr_mat_names) > 0 and len(ao_mat_names) == 0:
        score -= 10
        issues.append({"code": "flat_color_no_ao", "severity": "warning", "message": "PBR materials lack Ambient Occlusion, color ramps, or image texture breakup (flat base color)."})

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

    if not placement_ok:
        score -= 15
        issues.append({"code": "unexpected_vertical_placement", "severity": "warning", "message": f"Lowest point min_z={min_z}m (expected {expected_z}m)."} if expected_min_z is not None else
                      {"code": "floating_above_ground", "severity": "warning", "message": f"Lowest point min_z={min_z}m (expected near 0.0m)."})

    max_dim = max(dims)
    if max_dim > 200.0 or max_dim < 0.005:
        score -= 15
        issues.append({"code": "unrealistic_scale", "severity": "warning", "message": f"Unrealistic scene scale dimensions_m={dims}."})

    score = max(0, min(100, int(score)))
    req_score = max(60, min(100, int(target_score)))
    has_blocking = any(
        i["severity"] == "critical" or i["code"] in ("boxy_primitive_detected", "cheap_blockout_detected", "sphere_bashing_detected", "degenerate_faces")
        for i in issues
    )
    passed = score >= req_score and not has_blocking

    return {
        "score": score, "scope": "technical_only", "visual_review_required": True,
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
            "loose_spheres": loose_spheres,
            "ao_materials": len(ao_mat_names),
            "grounded_z": grounded_z,
            "placement_ok": placement_ok,
            "expected_min_z": expected_z,
            "min_z": min_z,
            "dimensions_m": dims,
        },
    }


def _aabb_gap_m(min_a, max_a, min_b, max_b):
    """Minimum Euclidean gap in meters between two world-space AABBs (0.0 if touching/overlapping)."""
    dx = max(0.0, min_a.x - max_b.x, min_b.x - max_a.x)
    dy = max(0.0, min_a.y - max_b.y, min_b.y - max_a.y)
    dz = max(0.0, min_a.z - max_b.z, min_b.z - max_a.z)
    return (dx * dx + dy * dy + dz * dz) ** 0.5


def audit_assembly(parts_spec=None, exclude_prefixes=("ZStudio_",), max_gap_mm=2.0, triangle_budget=None, target_dimensions_cm=None, expected_min_z=None, z_tolerance=0.03):
    """
    Quantitative Assembly & Measurement Audit (Rule 09/10/11: Measure, don't eyeball).
    - Computes per-part world AABB dimensions in cm.
    - Measures parent-child contact gaps in mm (0 mm target when attach_to / parent is declared).
    - Checks total triangle budget and target bounding-box dimensions vs parts.json.
    - Returns at most 5 numbered actionable critic_fixes.
    """
    objs = [
        o for o in bpy.data.objects
        if o.type == "MESH" and not any(o.name.startswith(p) for p in exclude_prefixes)
        and not any(c.name in ("Reference", "Clay_Blockout", "Clay Blockout") for c in o.users_collection)
    ]
    by_name = {o.name: o for o in objs}
    by_lower = {o.name.lower(): o for o in objs}

    base = audit_scene(exclude_prefixes=exclude_prefixes, expected_min_z=expected_min_z, z_tolerance=z_tolerance)
    part_metrics = []
    bboxes = {}
    for o in objs:
        mn, mx = world_bbox([o])
        bboxes[o.name] = (mn, mx)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        tris = sum(max(1, len(f.verts) - 2) for f in bm.faces)
        bm.free()
        part_metrics.append({
            "name": o.name,
            "tris": tris,
            "min_m": [round(mn.x, 4), round(mn.y, 4), round(mn.z, 4)],
            "max_m": [round(mx.x, 4), round(mx.y, 4), round(mx.z, 4)],
            "size_cm": [
                round((mx.x - mn.x) * 100.0, 2),
                round((mx.y - mn.y) * 100.0, 2),
                round((mx.z - mn.z) * 100.0, 2),
            ],
        })

    gaps = []
    surfaces = {}
    missing = []
    groups = {}
    for obj in objs:
        groups.setdefault(str(obj.get("zulvako_part_id", obj.name)).lower(), []).append(obj)
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    def surface(obj):
        if obj.name not in surfaces:
            group = groups.get(str(obj.get("zulvako_part_id", obj.name)).lower(), [obj])
            surfaces[obj.name] = evaluated_surface_group(group, depsgraph)
        return surfaces[obj.name]
    spec_deltas = []
    critic_fixes = []

    if isinstance(parts_spec, list):
        for p in parts_spec:
            pid = str(p.get("id") or p.get("name") or "")
            obj = (groups.get(pid.lower()) or [None])[0] or by_name.get(pid) or by_lower.get(pid.lower())
            if not obj:
                missing.append(pid)
                critic_fixes.append(f"Missing part '{pid}' declared in parts.json.")
                continue
            mn, mx = world_bbox(groups.get(pid.lower(), [obj]))
            # Check parent / attach_to gap in mm
            attach = p.get("attach_to") or p.get("parent")
            if attach:
                parent_obj = (groups.get(str(attach).lower()) or [None])[0] or by_name.get(str(attach)) or by_lower.get(str(attach).lower())
                if parent_obj and parent_obj.name in bboxes:
                    p_mn, p_mx = world_bbox(groups.get(str(attach).lower(), [parent_obj]))
                    lower_mm = _aabb_gap_m(mn, mx, p_mn, p_mx) * 1000.0
                    gap, method = surface_gap_mm(surface(obj), surface(parent_obj))
                    gap_mm = round(gap, 3)
                    gaps.append({"part": obj.name, "parent": parent_obj.name, "gap_mm": gap_mm, "aabb_lower_bound_mm": round(lower_mm, 3), "method": method, "ok": gap <= float(max_gap_mm)})
                    if gap > float(max_gap_mm):
                        critic_fixes.append(
                            f"Part '{obj.name}' floats {gap_mm} mm away from parent '{parent_obj.name}' (max {max_gap_mm} mm) — translate to close gap to 0 mm."
                        )
                else:
                    missing.append(str(attach))
                    critic_fixes.append(f"Missing parent '{attach}' for '{pid}'.")
            # Check declared dimensions_cm if provided
            exp_cm = p.get("dimensions_cm") or p.get("size_cm")
            if isinstance(exp_cm, (list, tuple)) and len(exp_cm) == 3:
                act_cm = [(mx.x - mn.x) * 100.0, (mx.y - mn.y) * 100.0, (mx.z - mn.z) * 100.0]
                deltas = [round(act_cm[i] - float(exp_cm[i]), 2) for i in range(3)]
                max_d = max(abs(d) for d in deltas)
                spec_deltas.append({"part": obj.name, "expected_cm": list(exp_cm), "actual_cm": [round(x, 2) for x in act_cm], "delta_cm": deltas})
                if max_d > 1.5:
                    critic_fixes.append(
                        f"Part '{obj.name}' size delta is {deltas} cm vs parts.json {list(exp_cm)} cm — rescale to match target dimensions."
                    )

    total_tris = base["metrics"]["tris"]
    budget_ok = True
    if triangle_budget is not None and int(triangle_budget) > 0:
        budget_ok = total_tris <= int(triangle_budget)
        if not budget_ok:
            critic_fixes.append(
                f"Total triangles ({total_tris}) exceed triangle_budget ({int(triangle_budget)}) — decimate/simplify by {total_tris - int(triangle_budget)} tris."
            )

    overall_dimensions_ok = target_dimensions_cm is None
    overall_delta_cm = None
    if isinstance(target_dimensions_cm, (list, tuple)) and len(target_dimensions_cm) == 3 and objs:
        act_dims_cm = [round(d * 100.0, 2) for d in base["metrics"]["dimensions_m"]]
        deltas = [round(act_dims_cm[i] - float(target_dimensions_cm[i]), 2) for i in range(3)]
        overall_delta_cm = deltas
        overall_dimensions_ok = max(map(abs, deltas)) <= 2.0
        if not overall_dimensions_ok:
            critic_fixes.append(
                f"Overall bounding box is {act_dims_cm} cm vs target {list(target_dimensions_cm)} cm (delta {deltas} cm)."
            )

    for iss in base["issues"]:
        if len(critic_fixes) < 5:
            critic_fixes.append(iss["message"])

    floating_gaps = [g for g in gaps if not g["ok"]]
    dimensions_ok = overall_dimensions_ok and all(max(map(abs, d["delta_cm"])) <= max(0.1, max(map(abs, d["expected_cm"])) * 0.01) for d in spec_deltas)
    assembly_passed = bool(base["passed"] and budget_ok and not missing and dimensions_ok and len(floating_gaps) == 0)

    return {
        "ok": True,
        "assembly_passed": assembly_passed,
        "score": base["score"],
        "budget_ok": budget_ok,
        "triangle_budget": int(triangle_budget) if triangle_budget else None,
        "total_tris": total_tris,
        "grounded_z": base["metrics"]["grounded_z"],
        "min_z_m": base["metrics"]["min_z"],
        "dimensions_cm": [round(d * 100.0, 2) for d in base["metrics"]["dimensions_m"]],
        "part_count": len(objs),
        "parts": part_metrics,
        "parent_child_gaps": gaps,
        "contact_check": "evaluated_surface" if gaps else "not_declared",
        "missing_parts": missing,
        "dimensions_ok": dimensions_ok,
        "overall_delta_cm": overall_delta_cm,
        "spec_deltas": spec_deltas,
        "critic_fixes": critic_fixes[:5],
        "quality_issues": base["issues"],
    }


_SYMPTOM_TO_FIX = {
    "boxy_primitive_detected": (
        "Objeto se ve muy cuadrado o con bordes duros artificiales.",
        "Aplicar Bevel multi-segmento (2-3 seg, clamp_overlap=True) + Weighted Normal o Subsurf.",
    ),
    "cheap_blockout_detected": (
        "La silueta tiene muy pocas piezas y parece un borrador básico.",
        "Agregar formas secundarias y terciarias (marcos, molduras, tornillos, juntas, rejillas).",
    ),
    "flat_material_detected": (
        "El material se ve plano o de plástico barato sin variación de luz.",
        "Aplicar shader procedural de 3 escalas (variación macro, AO de contacto y micro-bump).",
    ),
    "ungrounded_floating": (
        "El modelo está flotando o hundido respecto al suelo.",
        "Alinear la caja envolvente mínima a Z = 0.0 con ground_objects_to_z().",
    ),
    "non_manifold_geometry": (
        "Existen agujeros, bordes abiertos o caras sueltas que rompen el sombreado.",
        "Recalcular normales hacia afuera, soldar vértices duplicados y cerrar aristas abiertas.",
    ),
    "loose_ellipsoid_detected": (
        "Partes orgánicas se ven como esferas sueltas pegadas entre sí.",
        "Fusionar con Voxel Remesh + Smooth (fuse_and_remesh_organic) para silueta continua.",
    ),
    "low_polycount": (
        "Curvas y cilindros se ven facetados o angulosos.",
        "Aumentar segmentos de lathe/curvas o aplicar Subdivision Surface nivel 1-2.",
    ),
}


def diagnose_top_cues(objects=None, limit=5, target_score=85):
    """
    Analyze the scene and return the top N artificial visual cues translated into
    beginner-friendly symptom -> exact Blender fix prescriptions.
    """
    res = audit_scene(target_score=int(target_score))
    cues = []
    for iss in res.get("issues", []):
        code = str(iss.get("code", "issue"))
        symptom, fix = _SYMPTOM_TO_FIX.get(
            code,
            (
                str(iss.get("message", "Defecto visual detectado.")),
                "Revisar en vista previa 2x2 y corregir geometría/material antes de avanzar.",
            ),
        )
        cues.append({
            "code": code,
            "severity": iss.get("severity", "warn"),
            "symptom": symptom,
            "fix": fix,
            "detail": iss.get("message", ""),
        })
        if len(cues) >= max(1, int(limit)):
            break
    return {
        "score": res["score"],
        "passed": res["passed"],
        "top_cues": cues,
        "metrics": res["metrics"],
    }

