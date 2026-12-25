"""
Multi-style lookdev & material pipelines (Blender 5.x strict socket names).
Supports: photoreal (single-pass 3-scale PBR), cute_clay, stylized, npr_2d (cel + ink outline + Grease Pencil), game_ready.
"""

import bpy


MATERIAL_RECIPES = {
    "brushed_metal": {"color": (0.72, 0.74, 0.77, 1.0), "metallic": 1.0, "roughness": 0.28, "bump": 0.04, "scale": 42.0},
    "chrome": {"color": (0.90, 0.92, 0.95, 1.0), "metallic": 1.0, "roughness": 0.14, "bump": 0.015, "scale": 60.0},
    "anodized_dark": {"color": (0.14, 0.15, 0.17, 1.0), "metallic": 0.9, "roughness": 0.34, "bump": 0.03, "scale": 50.0},
    "car_paint": {"color": (0.72, 0.04, 0.04, 1.0), "metallic": 0.45, "roughness": 0.22, "coat": 1.0, "coat_rough": 0.04, "bump": 0.01},
    "matte_rubber": {"color": (0.08, 0.08, 0.09, 1.0), "metallic": 0.0, "roughness": 0.78, "bump": 0.08, "scale": 140.0},
    "warm_wood": {"color": (0.36, 0.22, 0.12, 1.0), "metallic": 0.0, "roughness": 0.48, "bump": 0.07, "scale": 18.0},
    "concrete": {"color": (0.48, 0.48, 0.46, 1.0), "metallic": 0.0, "roughness": 0.84, "bump": 0.12, "scale": 12.0},
    "glass": {"color": (0.92, 0.96, 0.98, 1.0), "metallic": 0.0, "roughness": 0.04, "transmission": 0.95, "ior": 1.52, "bump": 0.0},
    "clay_pastel": {"color": (0.86, 0.72, 0.68, 1.0), "metallic": 0.0, "roughness": 0.68, "sss": 0.18, "bump": 0.04, "scale": 90.0},
    "emissive_warm": {"color": (1.0, 0.82, 0.56, 1.0), "metallic": 0.0, "roughness": 0.2, "emission": 6.0, "bump": 0.0},
}


def _set_input(node, name, value):
    sock = node.inputs.get(name)
    if sock is not None:
        sock.default_value = value


def _rgba(color, fallback=(0.7, 0.7, 0.72, 1.0)):
    if not color:
        return fallback
    if len(color) == 3:
        return (float(color[0]), float(color[1]), float(color[2]), 1.0)
    return tuple(float(x) for x in color[:4])


def build_material(name, style="photoreal", recipe=None, base_color=None, overrides=None, projection=None):
    ov = dict(overrides or {})
    rec = dict(MATERIAL_RECIPES.get(recipe or "", {}))
    color = _rgba(base_color or ov.get("color") or rec.get("color"))
    st = str(style or "photoreal").lower()
    proj = str(projection or ov.get("projection") or "").lower()

    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (520, 0)

    if st in ("npr_2d", "toon", "cel", "anime"):
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.location = (-220, 0)
        _set_input(bsdf, "Base Color", color)
        _set_input(bsdf, "Roughness", 0.5)
        s2r = nt.nodes.new("ShaderNodeShaderToRGB")
        s2r.location = (20, 0)
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.location = (220, 0)
        ramp.color_ramp.interpolation = "CONSTANT"
        ramp.color_ramp.elements[0].position = 0.0
        ramp.color_ramp.elements[0].color = (color[0] * 0.48, color[1] * 0.48, color[2] * 0.55, 1.0)
        ramp.color_ramp.elements[1].position = 0.42
        ramp.color_ramp.elements[1].color = color
        nt.links.new(bsdf.outputs["BSDF"], s2r.inputs["Shader"])
        nt.links.new(s2r.outputs["Color"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], out.inputs["Surface"])
        return mat

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (180, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    rough = float(ov.get("roughness", rec.get("roughness", 0.65 if st == "cute_clay" else 0.42)))
    metal = float(ov.get("metallic", rec.get("metallic", 0.0)))
    bump_amt = float(ov.get("bump", rec.get("bump", 0.035 if st != "game_ready" else 0.015)))
    noise_scale = float(ov.get("scale", rec.get("scale", 32.0)))

    # Single-pass 3-scale imperfection rig (macro noise + AO wear + micro bump; no duplicate AO nodes)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    tc.location = (-760, -120)
    vec_out = tc.outputs["Object"]
    if proj == "box":
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.location = (-640, -140)
        bscale = float(ov.get("box_scale", 1.0))
        _set_input(mapping, "Scale", (bscale, bscale, bscale))
        nt.links.new(tc.outputs["Object"], mapping.inputs["Vector"])
        vec_out = mapping.outputs["Vector"]
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.location = (-520, -160)
    _set_input(noise, "Scale", noise_scale)
    _set_input(noise, "Detail", 6.0 if st == "photoreal" else 3.0)
    _set_input(noise, "Roughness", 0.58)
    nt.links.new(vec_out, noise.inputs["Vector"])

    if st in ("photoreal", "stylized", "cute_clay"):
        ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
        ao.samples = 4
        ao.location = (-360, 120)
        _set_input(ao, "Distance", 0.22)
        _set_input(ao, "Color", color)
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.location = (-100, 100)
        _set_input(mix, "Factor", 0.28 if st == "photoreal" else 0.16)
        mix.inputs[6].default_value = color
        nt.links.new(ao.outputs["AO"], mix.inputs[7])
        nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    else:
        _set_input(bsdf, "Base Color", color)

    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.location = (-220, -140)
    _set_input(mr, "To Min", max(0.02, rough - 0.06))
    _set_input(mr, "To Max", min(0.96, rough + 0.06))
    nt.links.new(noise.outputs["Fac"], mr.inputs["Value"])
    nt.links.new(mr.outputs["Result"], bsdf.inputs["Roughness"])

    if bump_amt > 0.0:
        bump = nt.nodes.new("ShaderNodeBump")
        bump.location = (-40, -280)
        _set_input(bump, "Strength", bump_amt)
        _set_input(bump, "Distance", 0.005)
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    _set_input(bsdf, "Metallic", metal)
    coat = float(ov.get("coat", rec.get("coat", 0.0)))
    if coat > 0.0:
        _set_input(bsdf, "Coat Weight", coat)
        _set_input(bsdf, "Coat Roughness", float(ov.get("coat_rough", rec.get("coat_rough", 0.05))))
    sss = float(ov.get("sss", rec.get("sss", 0.16 if st == "cute_clay" else 0.0)))
    if sss > 0.0:
        _set_input(bsdf, "Subsurface Weight", sss)
        _set_input(bsdf, "Subsurface Scale", 0.025)
    trans = float(ov.get("transmission", rec.get("transmission", 0.0)))
    if trans > 0.0:
        _set_input(bsdf, "Transmission Weight", trans)
        _set_input(bsdf, "IOR", float(ov.get("ior", rec.get("ior", 1.52))))
    em = float(ov.get("emission", rec.get("emission", 0.0)))
    if em > 0.0:
        _set_input(bsdf, "Emission Color", color)
        _set_input(bsdf, "Emission Strength", em)
    return mat


def add_inverted_hull_outline(obj, thickness=0.004, color=(0.02, 0.02, 0.03, 1.0)):
    """Classic clean anime/2D NPR inverted-hull outline using Solidify + flipped normals."""
    if not obj or obj.type != "MESH":
        return None
    mat = bpy.data.materials.get("ZInkOutlineMat")
    if mat is None:
        mat = bpy.data.materials.new("ZInkOutlineMat")
        mat.use_nodes = True
        mat.use_backface_culling = True
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf:
            _set_input(bsdf, "Base Color", _rgba(color))
            _set_input(bsdf, "Roughness", 1.0)
    if mat.name not in [m.name for m in obj.data.materials if m]:
        obj.data.materials.append(mat)
    idx = list(obj.data.materials).index(mat)
    mod = obj.modifiers.new("Z_InkOutline", "SOLIDIFY")
    mod.thickness = float(thickness)
    mod.offset = 1.0
    mod.use_flip_normals = True
    mod.material_offset = idx
    return mod


def assign_material(obj, mat):
    if not obj or obj.type != "MESH" or mat is None:
        return obj
    if len(obj.data.materials) == 0:
        obj.data.materials.append(mat)
    else:
        obj.data.materials[0] = mat
    return obj
