"""
Zulvako Blender Daemon Toolkit (Blender 4.1+ / 5.x safe).
Provides real handlers for Animation, Facial, Characters, Sets, VFX, Lookdev,
MeshEdit, Interact, Commercial3D, and missing BlenderStudio actions.
"""

import bpy

from .scene_and_lookdev import HANDLERS as SCENE_HANDLERS
from .characters_and_commercial import HANDLERS as CHAR_COMMERCIAL_HANDLERS
from .animation_and_facial import HANDLERS as ANIM_FACIAL_HANDLERS
from .mesh_vfx_interact import HANDLERS as MESH_VFX_INTERACT_HANDLERS

ALL_HANDLERS = {}
ALL_HANDLERS.update(SCENE_HANDLERS)
ALL_HANDLERS.update(CHAR_COMMERCIAL_HANDLERS)
ALL_HANDLERS.update(ANIM_FACIAL_HANDLERS)
ALL_HANDLERS.update(MESH_VFX_INTERACT_HANDLERS)


def has_action(action):
    return str(action) in ALL_HANDLERS


def dispatch(action, params=None):
    fn = ALL_HANDLERS.get(str(action))
    if fn is None:
        return None
    try:
        return fn(params or {})
    except Exception as exc:
        import traceback
        return {"ok": False, "action": str(action), "error": str(exc), "traceback": traceback.format_exc()[-1600:]}
