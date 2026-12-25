"""
Incremental checkpointed session manager for Blender 5.x authoring.
Enforces clean collections, metric blueprints, orthographic reference planes,
and versioned stage saves with atomic rollback.
"""

import json
import math
import os
import shutil
import bpy
from mathutils import Euler, Vector

STAGE_FILES = {
    "reference": "00_reference.blend",
    "blockout_clay": "01_blockout_clay.blend",
    "secondary": "02_secondary.blend",
    "tertiary_polish": "03_tertiary_polish.blend",
    "lookdev": "04_lookdev.blend",
    "animated": "05_animated.blend",
    "final": "final.blend",
}

STANDARD_COLLECTIONS = (
    "Reference",
    "Blockout",
    "Primary",
    "Secondary",
    "Tertiary",
    "Rig",
    "Lighting",
    "Cameras",
)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ensure_standard_collections()
    return bpy.context.scene


def ensure_standard_collections():
    scene = bpy.context.scene
    created = {}
    for name in STANDARD_COLLECTIONS:
        col = bpy.data.collections.get(name)
        if col is None:
            col = bpy.data.collections.new(name)
            scene.collection.children.link(col)
        created[name] = col
    return created


def move_to_collection(obj, collection_name):
    if obj is None:
        return None
    col = bpy.data.collections.get(collection_name)
    if col is None:
        col = bpy.data.collections.new(collection_name)
        bpy.context.scene.collection.children.link(col)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def _meta_path(workspace_dir):
    return os.path.join(workspace_dir, "session_meta.json")


def _blueprint_path(workspace_dir):
    return os.path.join(workspace_dir, "blueprint.json")


def init_session(workspace_dir, name="Asset", style="photoreal", target_dims_m=None):
    os.makedirs(workspace_dir, exist_ok=True)
    clear_scene()
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    if hasattr(scene.view_settings, "view_transform"):
        try:
            scene.view_settings.view_transform = "AgX"
        except Exception:
            scene.view_settings.view_transform = "Filmic"

    meta = {
        "name": str(name),
        "style": str(style or "photoreal"),
        "target_dims_m": list(target_dims_m) if target_dims_m else None,
        "checkpoints": [],
        "active_stage": "reference",
        "blender_version": bpy.app.version_string,
    }
    with open(_meta_path(workspace_dir), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    out_blend = os.path.join(workspace_dir, STAGE_FILES["reference"])
    bpy.ops.wm.save_as_mainfile(filepath=out_blend)
    meta["checkpoints"].append({"stage": "reference", "file": STAGE_FILES["reference"]})
    with open(_meta_path(workspace_dir), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    return {"ok": True, "workspace_dir": workspace_dir, "blend_path": out_blend, "meta": meta}


def set_blueprint(workspace_dir, blueprint):
    os.makedirs(workspace_dir, exist_ok=True)
    bp = dict(blueprint or {})
    bp.setdefault("units", "meters")
    bp.setdefault("forward", "-Y")
    bp.setdefault("ground_z", 0.0)
    bp.setdefault("style", "photoreal")
    with open(_blueprint_path(workspace_dir), "w", encoding="utf-8") as f:
        json.dump(bp, f, indent=2)
    meta = load_meta(workspace_dir)
    if bp.get("target_dims_m"):
        meta["target_dims_m"] = list(bp["target_dims_m"])
    if bp.get("style"):
        meta["style"] = str(bp["style"])
    with open(_meta_path(workspace_dir), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    return {"ok": True, "blueprint_path": _blueprint_path(workspace_dir), "blueprint": bp}


def load_meta(workspace_dir):
    mp = _meta_path(workspace_dir)
    if not os.path.exists(mp):
        return {"name": "Asset", "style": "photoreal", "checkpoints": [], "active_stage": None}
    with open(mp, "r", encoding="utf-8") as f:
        return json.load(f)


def load_blueprint(workspace_dir):
    bp = _blueprint_path(workspace_dir)
    if not os.path.exists(bp):
        return None
    with open(bp, "r", encoding="utf-8") as f:
        return json.load(f)


def open_latest_or_file(workspace_dir, model_path=None):
    if model_path and os.path.exists(model_path):
        bpy.ops.wm.open_mainfile(filepath=model_path)
        ensure_standard_collections()
        return model_path
    meta = load_meta(workspace_dir)
    for stage in reversed(list(STAGE_FILES.keys())):
        candidate = os.path.join(workspace_dir, STAGE_FILES[stage])
        if os.path.exists(candidate):
            bpy.ops.wm.open_mainfile(filepath=candidate)
            ensure_standard_collections()
            return candidate
    if meta.get("checkpoints"):
        last = os.path.join(workspace_dir, meta["checkpoints"][-1]["file"])
        if os.path.exists(last):
            bpy.ops.wm.open_mainfile(filepath=last)
            ensure_standard_collections()
            return last
    return None


def save_checkpoint(workspace_dir, stage="blockout_clay"):
    os.makedirs(workspace_dir, exist_ok=True)
    ensure_standard_collections()
    stage_key = str(stage or "blockout_clay").lower()
    fname = STAGE_FILES.get(stage_key, f"{stage_key}.blend")
    dest = os.path.join(workspace_dir, fname)
    tmp = dest + ".tmp.blend"
    bpy.ops.wm.save_as_mainfile(filepath=tmp)
    if os.path.exists(dest):
        shutil.copy2(dest, dest + ".bak")
    os.replace(tmp, dest)

    meta = load_meta(workspace_dir)
    meta["active_stage"] = stage_key
    meta.setdefault("checkpoints", [])
    if not any(c.get("file") == fname for c in meta["checkpoints"]):
        meta["checkpoints"].append({"stage": stage_key, "file": fname})
    with open(_meta_path(workspace_dir), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    return {"ok": True, "stage": stage_key, "blend_path": dest}


def rollback_checkpoint(workspace_dir, stage):
    stage_key = str(stage or "reference").lower()
    fname = STAGE_FILES.get(stage_key, f"{stage_key}.blend")
    target = os.path.join(workspace_dir, fname)
    if not os.path.exists(target):
        return {"ok": False, "code": "CHECKPOINT_NOT_FOUND", "error": f"No checkpoint found for stage '{stage_key}'."}
    bpy.ops.wm.open_mainfile(filepath=target)
    ensure_standard_collections()
    meta = load_meta(workspace_dir)
    meta["active_stage"] = stage_key
    with open(_meta_path(workspace_dir), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    return {"ok": True, "stage": stage_key, "blend_path": target}


def load_reference_plane(image_path, view="front", target_dims_m=(1.0, 1.0, 1.0)):
    if not os.path.exists(image_path):
        raise FileNotFoundError(f"Reference image not found: {image_path}")
    img = bpy.data.images.load(image_path, check_existing=True)
    w, d, h = [float(x) for x in (target_dims_m or (1.0, 1.0, 1.0))]
    v = str(view or "front").lower()
    empty = bpy.data.objects.new(f"Ref_{v.capitalize()}", None)
    empty.empty_display_type = "IMAGE"
    empty.data = img
    empty.use_empty_image_alpha = True
    empty.color = (1.0, 1.0, 1.0, 0.55)
    offset = max(w, d, h) * 0.65
    if v == "side":
        empty.location = Vector((-offset, 0.0, h * 0.5))
        empty.rotation_euler = Euler((math.radians(90.0), 0.0, math.radians(-90.0)), "XYZ")
        empty.empty_display_size = max(d, h)
    elif v == "back":
        empty.location = Vector((0.0, offset, h * 0.5))
        empty.rotation_euler = Euler((math.radians(90.0), 0.0, math.radians(180.0)), "XYZ")
        empty.empty_display_size = max(w, h)
    elif v == "top":
        empty.location = Vector((0.0, 0.0, h + offset * 0.45))
        empty.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
        empty.empty_display_size = max(w, d)
    else:
        empty.location = Vector((0.0, offset, h * 0.5))
        empty.rotation_euler = Euler((math.radians(90.0), 0.0, 0.0), "XYZ")
        empty.empty_display_size = max(w, h)
    move_to_collection(empty, "Reference")
    return empty


def _snapshot_path(workspace_dir):
    return os.path.join(workspace_dir, "last_snapshot.json")


def snapshot_scene():
    objects = {}
    for o in bpy.data.objects:
        loc = o.matrix_world.translation
        verts = len(o.data.vertices) if (o.type == "MESH" and o.data) else 0
        objects[o.name] = {
            "type": o.type,
            "verts": verts,
            "loc": [round(float(loc.x), 3), round(float(loc.y), 3), round(float(loc.z), 3)],
        }
    return {
        "objects": objects,
        "materials": sorted(m.name for m in bpy.data.materials),
    }


def scene_diff(workspace_dir=None, baseline=None, save_snapshot=True):
    curr = snapshot_scene()
    prev = baseline
    if prev is None and workspace_dir:
        sp_path = _snapshot_path(workspace_dir)
        if os.path.exists(sp_path):
            with open(sp_path, "r", encoding="utf-8") as f:
                prev = json.load(f)
    prev = prev if isinstance(prev, dict) else {"objects": {}, "materials": []}
    prev_objs = prev.get("objects") or {}
    curr_objs = curr.get("objects") or {}
    added_objects = sorted(k for k in curr_objs if k not in prev_objs)
    removed_objects = sorted(k for k in prev_objs if k not in curr_objs)
    modified_objects = []
    for k in sorted(curr_objs):
        if k in prev_objs and (curr_objs[k].get("verts") != prev_objs[k].get("verts") or curr_objs[k].get("loc") != prev_objs[k].get("loc")):
            modified_objects.append({
                "name": k,
                "verts_before": prev_objs[k].get("verts", 0),
                "verts_after": curr_objs[k].get("verts", 0),
                "loc_before": prev_objs[k].get("loc"),
                "loc_after": curr_objs[k].get("loc"),
            })
    prev_mats = set(prev.get("materials") or [])
    added_materials = sorted(m for m in curr["materials"] if m not in prev_mats)
    if save_snapshot and workspace_dir:
        os.makedirs(workspace_dir, exist_ok=True)
        with open(_snapshot_path(workspace_dir), "w", encoding="utf-8") as f:
            json.dump(curr, f, indent=2)
    return {
        "ok": True,
        "added_objects": added_objects,
        "removed_objects": removed_objects,
        "modified_objects": modified_objects,
        "added_materials": added_materials,
        "snapshot": curr,
    }


def _scalar_value(val):
    if isinstance(val, (int, float, bool, str)):
        return round(val, 4) if isinstance(val, float) else val
    try:
        seq = list(val)
        if len(seq) <= 4 and all(isinstance(x, (int, float)) for x in seq):
            return [round(float(x), 4) for x in seq]
    except TypeError:
        pass
    return None


def inspect_node_graph(target_name, kind="material", max_nodes=80):
    nt = None
    resolved_kind = str(kind or "material").lower()
    if resolved_kind == "material":
        mat = bpy.data.materials.get(str(target_name))
        if mat and mat.use_nodes and mat.node_tree:
            nt = mat.node_tree
    if nt is None and resolved_kind in ("geometry", "modifier", "geonodes", "node_group", "material"):
        ng = bpy.data.node_groups.get(str(target_name))
        if ng:
            nt = ng
            resolved_kind = "node_group"
        else:
            obj = bpy.data.objects.get(str(target_name))
            if obj:
                for m in obj.modifiers:
                    if m.type == "NODES" and m.node_group:
                        nt = m.node_group
                        resolved_kind = "geometry"
                        break
            if nt is None:
                for o in bpy.data.objects:
                    mod = o.modifiers.get(str(target_name))
                    if mod and mod.type == "NODES" and mod.node_group:
                        nt = mod.node_group
                        resolved_kind = "geometry"
                        break
    if nt is None:
        return {"ok": False, "code": "NODE_GRAPH_NOT_FOUND", "error": f"No node graph found for '{target_name}'."}
    nodes = []
    for n in list(nt.nodes)[: int(max_nodes)]:
        inputs = {}
        for s in n.inputs:
            if not s.is_linked and hasattr(s, "default_value"):
                sv = _scalar_value(s.default_value)
                if sv is not None:
                    inputs[s.name] = sv
        nodes.append({"name": n.name, "bl_idname": n.bl_idname, "inputs": inputs})
    links = [
        {"from_node": l.from_node.name, "from_socket": l.from_socket.name, "to_node": l.to_node.name, "to_socket": l.to_socket.name}
        for l in nt.links
    ]
    return {
        "ok": True,
        "target": str(target_name),
        "kind": resolved_kind,
        "node_count": len(nt.nodes),
        "link_count": len(nt.links),
        "nodes": nodes,
        "links": links,
    }
