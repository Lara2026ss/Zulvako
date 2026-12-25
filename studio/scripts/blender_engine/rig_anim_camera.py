"""
Rigging, object keyframes, and smooth continuous-curve camera animation (Blender 5.x).
"""

import math
import bpy
from mathutils import Vector

from .geometry_ops import world_bbox
from .session_manager import move_to_collection


def _aim(obj, target):
    direction = Vector(target) - obj.location
    if direction.length > 1e-6:
        obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def create_simple_armature(name="ZRig", height=1.6, bones=None):
    arm_data = bpy.data.armatures.new(name + "Data")
    arm = bpy.data.objects.new(name, arm_data)
    move_to_collection(arm, "Rig")
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    try:
        defs = bones or [
            {"name": "root", "head": (0, 0, 0.0), "tail": (0, 0, height * 0.45), "parent": None},
            {"name": "spine", "head": (0, 0, height * 0.45), "tail": (0, 0, height * 0.78), "parent": "root"},
            {"name": "head", "head": (0, 0, height * 0.78), "tail": (0, 0, height), "parent": "spine"},
        ]
        created = {}
        for bd in defs:
            eb = arm_data.edit_bones.new(str(bd["name"]))
            eb.head = Vector(bd["head"])
            eb.tail = Vector(bd["tail"])
            par = bd.get("parent")
            if par and par in created:
                eb.parent = created[par]
            created[str(bd["name"])] = eb
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")
    return arm


def bind_with_auto_weights(mesh_objs, arm_obj):
    if not arm_obj or not mesh_objs:
        return False
    bpy.ops.object.select_all(action="DESELECT")
    for o in mesh_objs:
        if o and o.type == "MESH":
            o.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    try:
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")
        return True
    except Exception:
        return False


def animate_object_keyframes(obj, keyframes):
    for kf in keyframes or []:
        frame = int(kf.get("frame", 1))
        if kf.get("location") is not None:
            obj.location = Vector(kf["location"])
            obj.keyframe_insert(data_path="location", frame=frame)
        if kf.get("rotation_deg") is not None:
            obj.rotation_euler = tuple(math.radians(float(a)) for a in kf["rotation_deg"])
            obj.keyframe_insert(data_path="rotation_euler", frame=frame)
        if kf.get("scale") is not None:
            obj.scale = Vector(kf["scale"])
            obj.keyframe_insert(data_path="scale", frame=frame)
    return {"object": obj.name, "keyframes": len(keyframes or [])}


def animate_camera(objs, mode="orbit", duration_sec=6.0, fps=24, lens_mm=32.0, height_m=1.65):
    scene = bpy.context.scene
    scene.render.fps = int(fps)
    total = max(24, int(round(float(duration_sec) * int(fps))))
    scene.frame_start = 1
    scene.frame_end = total

    mn, mx = world_bbox(objs)
    center = (mn + mx) * 0.5
    span = max((mx - mn).length, 0.8)
    dist = span * 1.55

    cd = bpy.data.cameras.new("ZEngineCamData")
    cd.lens = float(lens_mm)
    cam = bpy.data.objects.new("ZEngineCam", cd)
    move_to_collection(cam, "Cameras")
    scene.camera = cam

    mode_l = str(mode or "orbit").lower()
    steps = 9
    for i in range(steps):
        t = i / float(steps - 1)
        frame = 1 + int(round(t * (total - 1)))
        if mode_l == "push_in":
            d = dist * (1.35 - 0.5 * t)
            cam.location = center + Vector((d * 0.4, -d, max(0.3, span * 0.22)))
        elif mode_l == "walkthrough":
            y_pos = center.y - dist * (1.2 - 1.5 * t)
            sway = math.sin(t * math.pi * 4.0) * 0.05
            bob = math.sin(t * math.pi * 8.0) * 0.025
            cam.location = Vector((center.x + sway, y_pos, max(height_m * 0.55, center.z) + bob))
        else:
            ang = t * math.pi * 2.0 - math.pi * 0.5
            cam.location = Vector((center.x + math.cos(ang) * dist, center.y + math.sin(ang) * dist, center.z + span * 0.26))
        _aim(cam, center)
        cam.keyframe_insert(data_path="location", frame=frame)
        cam.keyframe_insert(data_path="rotation_euler", frame=frame)

    return {"camera_name": cam.name, "mode": mode_l, "frame_start": 1, "frame_end": total, "fps": int(fps), "lens_mm": float(lens_mm)}
