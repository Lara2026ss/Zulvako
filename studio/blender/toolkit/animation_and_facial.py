"""
Animation, Facial, and missing BlenderStudio character animation handlers (Blender 4.1+ / 5.x safe).
"""

import json
import math
import os
import random
import struct
import wave
import bpy
from mathutils import Vector

from .characters_and_commercial import _attach_shape_keys

POSE_ROT = {
    "idle": {"Head": (0, 0, 0), "Arm_L": (0, 0, 0.08), "Arm_R": (0, 0, -0.08)},
    "thinking": {"Head": (-0.18, 0.1, 0.22), "Arm_R": (-1.1, 0.15, -0.35), "Forearm_R": (-0.9, 0, 0)},
    "scared": {"Head": (-0.12, 0, 0), "Arm_L": (-1.2, 0, 0.45), "Arm_R": (-1.2, 0, -0.45)},
    "shout": {"Head": (-0.2, 0, 0), "Arm_L": (-0.8, 0, 0.6), "Arm_R": (-0.8, 0, -0.6)},
    "relieved": {"Head": (0.14, 0, 0), "Arm_L": (0.1, 0, 0.25), "Arm_R": (0.1, 0, -0.25)},
    "shrug": {"Head": (0, 0.16, 0.1), "Arm_L": (-0.5, 0, 0.7), "Arm_R": (-0.5, 0, -0.7)},
    "point_at_screen": {"Head": (0, 0, 0), "Arm_R": (-1.4, 0, -0.1), "Forearm_R": (-0.15, 0, 0)},
    "lean_to_screen": {"Torso": (0.18, 0, 0), "Head": (-0.14, 0, 0)},
    "facepalm": {"Head": (0.28, 0, 0), "Arm_R": (-1.55, 0.2, -0.25), "Forearm_R": (-1.2, 0, 0)},
    "celebrate": {"Head": (-0.15, 0, 0), "Arm_L": (-2.4, 0, 0.4), "Arm_R": (-2.4, 0, -0.4)},
    "typing": {"Arm_L": (-0.75, 0, 0.15), "Arm_R": (-0.75, 0, -0.15), "Forearm_L": (-0.95, 0, 0), "Forearm_R": (-0.95, 0, 0)},
}

EYE_PRESETS = {
    "neutral": {},
    "serious": {"Squint": 0.45},
    "squint": {"Squint": 0.75},
    "wide": {"Wide": 0.85},
    "suspicious": {"Suspicious": 0.85},
    "sleepy": {"Sleepy": 0.85},
    "angry": {"Angry": 0.9},
    "sad": {"Sad": 0.85},
    "happy": {"Happy": 0.9},
    "surprised": {"Surprised": 1.0},
    "wink_l": {"WinkL": 1.0},
    "wink_r": {"WinkR": 1.0},
    "blink": {"Blink": 1.0},
    "deadpan": {"Sleepy": 0.55, "Squint": 0.25},
}


def _find_pivot(ch, part):
    return bpy.data.objects.get(f"{ch}_{part}_Pivot") or bpy.data.objects.get(f"{ch}_{part}")


def body_pose(params):
    ch = str(params.get("character") or "Human")
    pose = str(params.get("pose") or "idle").lower()
    frame = int(params.get("frame") or bpy.context.scene.frame_current)
    blend = max(1, int(params.get("blendFrames") or 8))
    intensity = float(params.get("intensity") if params.get("intensity") is not None else 1.0)
    spec = POSE_ROT.get(pose, POSE_ROT["idle"])
    keyed = []
    for part, rot in spec.items():
        obj = _find_pivot(ch, part)
        if not obj:
            continue
        obj.keyframe_insert(data_path="rotation_euler", frame=max(1, frame - blend))
        obj.rotation_euler = (rot[0] * intensity, rot[1] * intensity, rot[2] * intensity)
        obj.keyframe_insert(data_path="rotation_euler", frame=frame)
        keyed.append(obj.name)
    return {"ok": True, "character": ch, "pose": pose, "frame": frame, "keyed": keyed}


def gesture_sequence(params):
    ch = str(params.get("character") or "Human")
    gestures = params.get("gestures") or []
    count = 0
    for g in gestures:
        name = str(g.get("gesture") or "nod").lower()
        fr = int(g.get("frame") or 1)
        dur = max(4, int(g.get("durationFrames") or 24))
        amp = float(g.get("amplitude") or 1.0)
        head = _find_pivot(ch, "Head")
        if name == "nod" and head:
            head.rotation_euler = (0, 0, 0)
            head.keyframe_insert("rotation_euler", frame=fr)
            head.rotation_euler = (0.22 * amp, 0, 0)
            head.keyframe_insert("rotation_euler", frame=fr + dur // 2)
            head.rotation_euler = (0, 0, 0)
            head.keyframe_insert("rotation_euler", frame=fr + dur)
            count += 1
        elif name == "shake_head" and head:
            head.rotation_euler = (0, 0, 0)
            head.keyframe_insert("rotation_euler", frame=fr)
            head.rotation_euler = (0, 0, 0.28 * amp)
            head.keyframe_insert("rotation_euler", frame=fr + dur // 3)
            head.rotation_euler = (0, 0, -0.28 * amp)
            head.keyframe_insert("rotation_euler", frame=fr + (2 * dur) // 3)
            head.rotation_euler = (0, 0, 0)
            head.keyframe_insert("rotation_euler", frame=fr + dur)
            count += 1
        else:
            body_pose({"character": ch, "pose": "point_at_screen" if name == "point" else "celebrate" if name in ("wave", "raise_arm") else "shrug" if name == "shrug" else "typing", "frame": fr, "blendFrames": max(2, dur // 3), "intensity": amp})
            count += 1
    return {"ok": True, "character": ch, "gesturesApplied": count}


def ease_preset(params):
    preset = str(params.get("preset") or "disney").lower()
    interp_map = {"disney": "BEZIER", "snap": "EXPO", "overshoot": "BACK", "bounce": "BOUNCE", "elastic": "ELASTIC", "linear-robot": "LINEAR", "smooth": "SINE"}
    interp = interp_map.get(preset, "BEZIER")
    names = set(params.get("objects") or [])
    changed = 0
    for act in bpy.data.actions:
        fcurves = getattr(act, "fcurves", None) or []
        for fc in fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = interp
                changed += 1
    return {"ok": True, "preset": preset, "interpolation": interp, "keyframesUpdated": changed, "filterCount": len(names)}


def apply_disney_principles(params):
    ss = params.get("squashStretch")
    if isinstance(ss, dict) and ss.get("object"):
        obj = bpy.data.objects.get(ss["object"])
        amt = float(ss.get("amount") or 0.25)
        if obj:
            for fr in ss.get("frames") or []:
                f = int(fr)
                obj.scale = (1 + amt * 0.5, 1 + amt * 0.5, 1 - amt)
                obj.keyframe_insert("scale", frame=f)
                obj.scale = (1, 1, 1)
                obj.keyframe_insert("scale", frame=f + 6)
    return {"ok": True, "applied": True}


def procedural_idle(params):
    ch = str(params.get("character") or "Human")
    fs = int(params.get("frameStart") or 1)
    fe = int(params.get("frameEnd") or 120)
    step = max(4, int(params.get("stepFrames") or 12))
    rng = random.Random(int(params.get("seed") or 42))
    amt = float(params.get("amount") or 1.0)
    head = _find_pivot(ch, "Head")
    torso = _find_pivot(ch, "Torso")
    for f in range(fs, fe + 1, step):
        if head:
            head.rotation_euler = (rng.uniform(-0.04, 0.04) * amt, rng.uniform(-0.03, 0.03) * amt, rng.uniform(-0.06, 0.06) * amt)
            head.keyframe_insert("rotation_euler", frame=f)
        if torso:
            torso.scale = (1.0, 1.0, 1.0 + 0.015 * amt * math.sin(f * 0.12))
            torso.keyframe_insert("scale", frame=f)
    return {"ok": True, "character": ch, "frameStart": fs, "frameEnd": fe}


def camera_move(params):
    cam = bpy.data.objects.get(params.get("camera") or "Cam_Human") or bpy.context.scene.camera
    if not cam:
        return {"ok": False, "error": "Camera not found"}
    move = str(params.get("move") or "push_in").lower()
    fs = int(params.get("frameStart") or 1)
    fe = int(params.get("frameEnd") or 60)
    amt = float(params.get("amount") or 0.5)
    cam.keyframe_insert("location", frame=fs)
    cam.keyframe_insert("rotation_euler", frame=fs)
    fwd = cam.matrix_world.to_quaternion() @ Vector((0, 0, -1))
    if move == "push_in":
        cam.location += fwd * amt
    elif move == "pull_out":
        cam.location -= fwd * amt
    elif move == "dolly":
        cam.location.x += amt
    elif move == "dutch":
        cam.rotation_euler.y += math.radians(amt * 12.0)
    elif move == "whip_pan":
        cam.rotation_euler.z += math.radians(amt * 25.0)
    cam.keyframe_insert("location", frame=fe)
    cam.keyframe_insert("rotation_euler", frame=fe)
    return {"ok": True, "camera": cam.name, "move": move, "frameStart": fs, "frameEnd": fe}


def camera_cut_sequence(params):
    cuts = params.get("cuts") or []
    scene = bpy.context.scene
    created = 0
    for c in cuts:
        cam = bpy.data.objects.get(c.get("camera") or "")
        if not cam:
            continue
        m = scene.timeline_markers.new(name=f"Cut_{cam.name}_{c.get('frame')}", frame=int(c.get("frame") or 1))
        m.camera = cam
        created += 1
    return {"ok": True, "cutsCreated": created}


def timeline_from_json(params):
    data = params.get("timeline")
    if data is None and params.get("timelinePath") and os.path.exists(params["timelinePath"]):
        with open(params["timelinePath"], "r", encoding="utf-8") as f:
            data = json.load(f)
    beats = data if isinstance(data, list) else (data or {}).get("beats", [])
    fps = float(bpy.context.scene.render.fps or 30)
    cmap = params.get("character_map") or {"human": "Human"}
    applied = 0
    for b in beats:
        ch = cmap.get(str(b.get("speaker") or "human").lower(), "Human")
        fr = max(1, int(float(b.get("start") or 0) * fps) + 1)
        if b.get("emotion"):
            set_eye_shape({"character": ch, "preset": b["emotion"], "frame": fr})
        if b.get("gesture"):
            gesture_sequence({"character": ch, "gestures": [{"gesture": b["gesture"], "frame": fr}]})
        applied += 1
    return {"ok": True, "beatsApplied": applied}


def animation_report(params):
    lim = int(params.get("limit") or 60)
    animated = [o.name for o in bpy.data.objects if o.animation_data and o.animation_data.action][:lim]
    markers = [{"name": m.name, "frame": m.frame, "camera": m.camera.name if m.camera else None} for m in bpy.context.scene.timeline_markers]
    return {"ok": True, "fps": bpy.context.scene.render.fps, "animatedObjects": animated, "markers": markers}


def build_face_shapes(params):
    ch = str(params.get("character") or "Human")
    eye_keys = ["Blink", "Squint", "Wide", "Happy", "Angry", "Sad", "Suspicious", "Sleepy", "Surprised", "WinkL", "WinkR"]
    mouth_keys = ["Talk", "Smile", "Shock", "Frown", "V_A", "V_E", "V_I", "V_O", "V_U", "V_MBP", "V_FV"]
    updated = {}
    for suffix in ("Eye_L", "Eye_R", "EyeSpec_L", "EyeSpec_R"):
        o = bpy.data.objects.get(f"{ch}_{suffix}")
        if o:
            updated[o.name] = _attach_shape_keys(o, eye_keys)
    m = bpy.data.objects.get(f"{ch}_Mouth")
    if m:
        updated[m.name] = _attach_shape_keys(m, mouth_keys)
    return {"ok": True, "character": ch, "updated": updated}


def set_eye_shape(params):
    ch = str(params.get("character") or "Human")
    preset = str(params.get("preset") or "neutral").lower()
    weights = params.get("weights") or EYE_PRESETS.get(preset, {})
    intensity = float(params.get("intensity") if params.get("intensity") is not None else 1.0)
    fr = int(params.get("frame") or bpy.context.scene.frame_current)
    updated = []
    for suffix in ("Eye_L", "Eye_R", "EyeSpec_L", "EyeSpec_R"):
        o = bpy.data.objects.get(f"{ch}_{suffix}")
        if not o or not o.data.shape_keys:
            continue
        for kb in o.data.shape_keys.key_blocks:
            if kb.name == "Basis":
                continue
            kb.value = float(weights.get(kb.name, 0.0)) * intensity
            kb.keyframe_insert("value", frame=fr)
        updated.append(o.name)
    return {"ok": True, "character": ch, "preset": preset, "frame": fr, "objects": updated}


def blink_cycle(params):
    ch = str(params.get("character") or "Human")
    fs = int(params.get("frameStart") or 1)
    fe = int(params.get("frameEnd") or 180)
    fps = float(bpy.context.scene.render.fps or 30)
    min_g = max(12, int(float(params.get("minGapSec") or 2.0) * fps))
    max_g = max(min_g + 1, int(float(params.get("maxGapSec") or 5.0) * fps))
    rng = random.Random(int(params.get("seed") or 7))
    fr = fs + rng.randint(min_g // 2, min_g)
    blinks = 0
    while fr < fe - 6:
        set_eye_shape({"character": ch, "preset": "neutral", "frame": fr})
        set_eye_shape({"character": ch, "preset": "blink", "frame": fr + 2})
        set_eye_shape({"character": ch, "preset": "neutral", "frame": fr + 5})
        blinks += 1
        fr += rng.randint(min_g, max_g)
    return {"ok": True, "character": ch, "blinks": blinks}


def eye_look(params):
    ch = str(params.get("character") or "Human")
    direction = params.get("direction") or [0, 0]
    amt = float(params.get("amount") or 0.012)
    fr = int(params.get("frame") or bpy.context.scene.frame_current)
    dx, dz = float(direction[0]) * amt, float(direction[1]) * amt
    moved = []
    for suffix in ("Eye_L", "Eye_R"):
        o = bpy.data.objects.get(f"{ch}_{suffix}")
        if o:
            o.location.x += dx
            o.location.z += dz
            o.keyframe_insert("location", frame=fr)
            moved.append(o.name)
    return {"ok": True, "character": ch, "moved": moved}


def mouth_shape(params):
    ch = str(params.get("character") or "Human")
    m = bpy.data.objects.get(params.get("mouth") or f"{ch}_Mouth")
    if not m or not m.data.shape_keys:
        return {"ok": False, "error": f"Mouth object or shape keys not found for {ch}"}
    fr = int(params.get("frame") or bpy.context.scene.frame_current)
    weights = params.get("weights") or ({params["shape"]: float(params.get("value", 1.0))} if params.get("shape") else {})
    for kb in m.data.shape_keys.key_blocks:
        if kb.name == "Basis":
            continue
        kb.value = float(weights.get(kb.name, 0.0))
        kb.keyframe_insert("value", frame=fr)
    return {"ok": True, "mouth": m.name, "frame": fr, "weights": weights}


def viseme_lipsync(params):
    wav_path = params.get("wavPath")
    if not wav_path or not os.path.exists(wav_path):
        return {"ok": False, "error": f"WAV not found: {wav_path}"}
    m_name = params.get("mouthObject") or "Human_Mouth"
    m = bpy.data.objects.get(m_name)
    if not m:
        return {"ok": False, "error": f"Mouth object not found: {m_name}"}
    _attach_shape_keys(m, ["Talk", "V_A", "V_E", "V_I", "V_O", "V_U", "V_MBP", "V_FV"])
    fps = float(bpy.context.scene.render.fps or 30)
    f0 = int(params.get("frameStart") or 1)
    gain = float(params.get("gain") or 6.0)
    openness = float(params.get("openness") or 1.0)
    sil = float(params.get("silenceThreshold") or 0.02)
    frames_keyed = 0
    with wave.open(wav_path, "rb") as wf:
        sr = wf.getframerate()
        nch = wf.getnchannels()
        spf = max(1, int(sr / fps))
        raw = wf.readframes(wf.getnframes())
        samples = struct.unpack(f"<{len(raw) // 2}h", raw)
        mono = samples[::nch] if nch > 1 else samples
        for i in range(0, len(mono), spf):
            chunk = mono[i:i + spf]
            if not chunk:
                break
            rms = math.sqrt(sum((s / 32768.0) ** 2 for s in chunk) / len(chunk))
            val = 0.0 if rms < sil else min(1.0, rms * gain * openness)
            kb = m.data.shape_keys.key_blocks.get("V_A") or m.data.shape_keys.key_blocks.get("Talk")
            if kb:
                kb.value = val
                kb.keyframe_insert("value", frame=f0 + frames_keyed)
            frames_keyed += 1
    return {"ok": True, "mouth": m.name, "framesKeyed": frames_keyed}


def emotion_blend(params):
    ch = str(params.get("character") or "Human")
    set_eye_shape({"character": ch, "preset": params.get("from") or "neutral", "frame": int(params.get("frameStart") or 1)})
    set_eye_shape({"character": ch, "preset": params.get("to") or "happy", "frame": int(params.get("frameEnd") or 15)})
    return {"ok": True, "character": ch, "from": params.get("from"), "to": params.get("to")}


def brow_pose(params):
    ch = str(params.get("character") or "Human")
    lift = float(params.get("lift") or 0.0)
    tilt = math.radians(float(params.get("tiltDeg") or 0.0))
    fr = int(params.get("frame") or bpy.context.scene.frame_current)
    moved = []
    for o in bpy.data.objects:
        if o.name.startswith(f"{ch}_Brow") or o.name.startswith(f"{ch}_Lid"):
            o.location.z += lift
            o.rotation_euler.y = tilt if o.name.endswith("_L") else -tilt
            o.keyframe_insert("location", frame=fr)
            o.keyframe_insert("rotation_euler", frame=fr)
            moved.append(o.name)
    return {"ok": True, "character": ch, "moved": moved}


def face_report(params):
    ch = str(params.get("character") or "Human")
    res = {}
    for o in bpy.data.objects:
        if o.name.startswith(ch) and o.type == "MESH" and o.data.shape_keys:
            res[o.name] = [kb.name for kb in o.data.shape_keys.key_blocks]
    return {"ok": True, "character": ch, "shapeKeys": res}


def animate_character_action(params):
    return body_pose({"character": params.get("character") or "Human", "pose": params.get("action") or params.get("pose") or "idle", "frame": params.get("frame") or 1})


def apply_emotion_state(params):
    return set_eye_shape({"character": params.get("character") or "Human", "preset": params.get("emotion") or params.get("preset") or "neutral", "frame": params.get("frame") or 1})


def apply_audio_lipsync(params):
    return viseme_lipsync(params)


HANDLERS = {
    "body_pose": body_pose,
    "gesture_sequence": gesture_sequence,
    "ease_preset": ease_preset,
    "apply_disney_principles": apply_disney_principles,
    "procedural_idle": procedural_idle,
    "camera_move": camera_move,
    "camera_cut_sequence": camera_cut_sequence,
    "timeline_from_json": timeline_from_json,
    "animation_report": animation_report,
    "build_face_shapes": build_face_shapes,
    "set_eye_shape": set_eye_shape,
    "blink_cycle": blink_cycle,
    "eye_look": eye_look,
    "mouth_shape": mouth_shape,
    "viseme_lipsync": viseme_lipsync,
    "emotion_blend": emotion_blend,
    "brow_pose": brow_pose,
    "face_report": face_report,
    "animate_character_action": animate_character_action,
    "apply_emotion_state": apply_emotion_state,
    "apply_audio_lipsync": apply_audio_lipsync,
}
