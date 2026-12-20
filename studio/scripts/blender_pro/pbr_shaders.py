"""
Zalvryx Plus v9.9.0 — Procedural PBR Material Library (Blender 4.x / 5.x safe).
Always looks up Principled BSDF sockets by name (never hardcoded integer index).
Every material includes procedural micro-variation (Noise/Voronoi/Bump/AO/ColorRamp)
so no object is ever shaded with a flat single-color plastic.
"""

import bpy


def _set_input(node, name, value):
    sock = node.inputs.get(name)
    if sock is not None:
        sock.default_value = value
        return True
    return False


def _link(nt, from_node, from_sock_name, to_node, to_sock_name):
    fs = from_node.outputs.get(from_sock_name)
    ts = to_node.inputs.get(to_sock_name)
    if fs is not None and ts is not None:
        nt.links.new(fs, ts)
        return True
    return False


PRESETS = {
    "brushed_metal": {
        "color_a": (0.68, 0.71, 0.75, 1.0),
        "color_b": (0.50, 0.54, 0.58, 1.0),
        "metallic": 0.96,
        "rough_min": 0.18,
        "rough_max": 0.34,
        "scale": 35.0,
        "stretch": (1.0, 14.0, 1.0),
        "bump": 0.04,
        "coat": 0.0,
    },
    "anodized_aluminum": {
        "color_a": (0.14, 0.16, 0.20, 1.0),
        "color_b": (0.09, 0.11, 0.14, 1.0),
        "metallic": 0.90,
        "rough_min": 0.22,
        "rough_max": 0.38,
        "scale": 80.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.025,
        "coat": 0.12,
    },
    "brass_gold": {
        "color_a": (0.86, 0.67, 0.32, 1.0),
        "color_b": (0.66, 0.48, 0.18, 1.0),
        "metallic": 1.0,
        "rough_min": 0.14,
        "rough_max": 0.30,
        "scale": 45.0,
        "stretch": (1.0, 8.0, 1.0),
        "bump": 0.03,
        "coat": 0.05,
    },
    "matte_ceramic": {
        "color_a": (0.88, 0.87, 0.84, 1.0),
        "color_b": (0.76, 0.74, 0.70, 1.0),
        "metallic": 0.0,
        "rough_min": 0.36,
        "rough_max": 0.56,
        "scale": 28.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.035,
        "coat": 0.18,
    },
    "glossy_ceramic": {
        "color_a": (0.92, 0.93, 0.95, 1.0),
        "color_b": (0.82, 0.84, 0.88, 1.0),
        "metallic": 0.0,
        "rough_min": 0.06,
        "rough_max": 0.18,
        "scale": 22.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.015,
        "coat": 0.85,
    },
    "satin_plastic": {
        "color_a": (0.18, 0.22, 0.30, 1.0),
        "color_b": (0.12, 0.15, 0.22, 1.0),
        "metallic": 0.0,
        "rough_min": 0.26,
        "rough_max": 0.42,
        "scale": 65.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.02,
        "coat": 0.25,
    },
    "rubber_grip": {
        "color_a": (0.07, 0.07, 0.08, 1.0),
        "color_b": (0.04, 0.04, 0.05, 1.0),
        "metallic": 0.0,
        "rough_min": 0.65,
        "rough_max": 0.88,
        "scale": 120.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.08,
        "coat": 0.0,
    },
    "warm_wood": {
        "color_a": (0.42, 0.24, 0.12, 1.0),
        "color_b": (0.24, 0.12, 0.05, 1.0),
        "metallic": 0.0,
        "rough_min": 0.38,
        "rough_max": 0.62,
        "scale": 12.0,
        "stretch": (1.0, 6.0, 1.0),
        "bump": 0.07,
        "coat": 0.15,
    },
    "fabric_weave": {
        "color_a": (0.20, 0.24, 0.34, 1.0),
        "color_b": (0.12, 0.15, 0.22, 1.0),
        "metallic": 0.0,
        "rough_min": 0.72,
        "rough_max": 0.94,
        "scale": 90.0,
        "stretch": (2.5, 2.5, 1.0),
        "bump": 0.11,
        "coat": 0.0,
    },
    "slate_stone": {
        "color_a": (0.22, 0.23, 0.26, 1.0),
        "color_b": (0.11, 0.12, 0.14, 1.0),
        "metallic": 0.0,
        "rough_min": 0.55,
        "rough_max": 0.82,
        "scale": 18.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.14,
        "coat": 0.0,
    },
    "frosted_glass": {
        "color_a": (0.78, 0.88, 0.98, 1.0),
        "color_b": (0.64, 0.78, 0.94, 1.0),
        "metallic": 0.0,
        "rough_min": 0.18,
        "rough_max": 0.30,
        "scale": 90.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.015,
        "coat": 0.65,
        "transmission": 0.82,
    },
    "google_iridescent": {
        "color_a": (0.26, 0.52, 0.98, 1.0),
        "color_b": (0.58, 0.34, 0.96, 1.0),
        "metallic": 0.18,
        "rough_min": 0.08,
        "rough_max": 0.20,
        "scale": 6.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.015,
        "coat": 0.95,
        "emission": (0.28, 0.48, 1.0, 1.0),
        "emission_strength": 0.18,
    },
    "emissive_warm": {
        "color_a": (1.0, 0.86, 0.62, 1.0),
        "color_b": (1.0, 0.74, 0.42, 1.0),
        "metallic": 0.0,
        "rough_min": 0.12,
        "rough_max": 0.26,
        "scale": 10.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.01,
        "coat": 0.2,
        "emission": (1.0, 0.82, 0.52, 1.0),
        "emission_strength": 4.2,
    },
}


def _hex_to_rgba(color):
    if isinstance(color, str):
        h = color.lstrip("#")
        if len(h) == 6:
            r = int(h[0:2], 16) / 255.0
            g = int(h[2:4], 16) / 255.0
            b = int(h[4:6], 16) / 255.0
            return (r, g, b, 1.0)
    if isinstance(color, (list, tuple)):
        if len(color) == 3:
            return (float(color[0]), float(color[1]), float(color[2]), 1.0)
        if len(color) >= 4:
            return (float(color[0]), float(color[1]), float(color[2]), float(color[3]))
    return None


def create_pbr_material(name, preset="anodized_aluminum", base_color=None, roughness=None, metallic=None, emission_strength=None):
    """Create a rich procedural PBR material compatible with Blender 5.x."""
    spec = PRESETS.get(str(preset).lower(), PRESETS["anodized_aluminum"])
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (250, 0)
    _link(nt, bsdf, "BSDF", out, "Surface")

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-850, 0)
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.location = (-650, 0)
    _set_input(mapping, "Scale", spec["stretch"])
    _link(nt, tex_coord, "Object", mapping, "Vector")

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.location = (-430, 120)
    _set_input(noise, "Scale", float(spec["scale"]))
    _set_input(noise, "Detail", 8.0)
    _set_input(noise, "Roughness", 0.58)
    _link(nt, mapping, "Vector", noise, "Vector")

    col_a = _hex_to_rgba(base_color) or spec["color_a"]
    if base_color is not None:
        col_b = (col_a[0] * 0.78, col_a[1] * 0.78, col_a[2] * 0.78, 1.0)
    else:
        col_b = spec["color_b"]

    ramp_col = nt.nodes.new("ShaderNodeValToRGB")
    ramp_col.location = (-180, 220)
    ramp_col.color_ramp.elements[0].position = 0.25
    ramp_col.color_ramp.elements[0].color = col_b
    ramp_col.color_ramp.elements[1].position = 0.78
    ramp_col.color_ramp.elements[1].color = col_a
    _link(nt, noise, "Fac", ramp_col, "Fac")

    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.location = (-180, 420)
    ao.samples = 4
    _set_input(ao, "Distance", 0.25)
    _link(nt, ramp_col, "Color", ao, "Color")

    mix_ao = nt.nodes.new("ShaderNodeMix")
    mix_ao.data_type = "RGBA"
    mix_ao.blend_type = "MULTIPLY"
    mix_ao.location = (40, 260)
    _set_input(mix_ao, "Factor", 0.28)
    _link(nt, ramp_col, "Color", mix_ao, "A")
    _link(nt, ao, "AO", mix_ao, "B")
    _link(nt, mix_ao, "Result", bsdf, "Base Color")

    # Micro-roughness variation via MapRange
    r_min = spec["rough_min"] if roughness is None else max(0.02, float(roughness) - 0.08)
    r_max = spec["rough_max"] if roughness is None else min(0.98, float(roughness) + 0.08)
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.location = (-160, -40)
    _set_input(mr, "From Min", 0.2)
    _set_input(mr, "From Max", 0.8)
    _set_input(mr, "To Min", r_min)
    _set_input(mr, "To Max", r_max)
    _link(nt, noise, "Fac", mr, "Value")
    _link(nt, mr, "Result", bsdf, "Roughness")

    # Procedural Bump micro-relief
    bump = nt.nodes.new("ShaderNodeBump")
    bump.location = (-20, -240)
    _set_input(bump, "Strength", float(spec["bump"]))
    _set_input(bump, "Distance", 0.008)
    _link(nt, noise, "Fac", bump, "Height")
    _link(nt, bump, "Normal", bsdf, "Normal")

    _set_input(bsdf, "Metallic", float(spec["metallic"] if metallic is None else metallic))
    if spec.get("coat", 0.0) > 0.0:
        _set_input(bsdf, "Coat Weight", float(spec["coat"]))
        _set_input(bsdf, "Coat Roughness", 0.08)
    if spec.get("transmission", 0.0) > 0.0:
        _set_input(bsdf, "Transmission Weight", float(spec["transmission"]))
        _set_input(bsdf, "IOR", 1.48)
    if spec.get("emission") is not None:
        _set_input(bsdf, "Emission Color", spec["emission"])
        _set_input(
            bsdf,
            "Emission Strength",
            float(spec.get("emission_strength", 1.0) if emission_strength is None else emission_strength),
        )

    return mat


def assign_material(obj, mat):
    if not obj or obj.type != "MESH" or mat is None:
        return obj
    if len(obj.data.materials) == 0:
        obj.data.materials.append(mat)
    else:
        obj.data.materials[0] = mat
    return obj
