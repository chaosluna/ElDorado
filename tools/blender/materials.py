"""Procedural PBR material library for ElDorado 2.0 warm indie sci-fi sprites (Blender 5.2)."""

from __future__ import annotations

import bpy


def _new_bsdf_material(name: str) -> tuple[bpy.types.Material, bpy.types.NodeTree, bpy.types.Node, bpy.types.Node]:
    mat = bpy.data.materials.new(name=name)
    nt = mat.node_tree
    if nt is None:
        mat.use_nodes = True
        nt = mat.node_tree
    nt.nodes.clear()
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (0, 0)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (320, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, nt, bsdf, out


def _add_micro_bump(
    nt: bpy.types.NodeTree,
    bsdf: bpy.types.Node,
    scale: float = 28.0,
    detail: float = 4.0,
    strength: float = 0.08,
) -> None:
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = detail
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = strength
    bump.inputs["Distance"].default_value = 0.01
    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])


def make_ivory_armor(name: str = "IvoryArmor") -> bpy.types.Material:
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    # Warm sunlit ivory ceramic with very subtle tonal warmth
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 14.0
    noise.inputs["Detail"].default_value = 3.0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.20
    ramp.color_ramp.elements[0].color = (0.76, 0.66, 0.52, 1.0)
    ramp.color_ramp.elements[1].position = 0.82
    ramp.color_ramp.elements[1].color = (0.94, 0.88, 0.76, 1.0)
    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])

    bsdf.inputs["Metallic"].default_value = 0.05
    bsdf.inputs["Roughness"].default_value = 0.34
    bsdf.inputs["Coat Weight"].default_value = 0.22
    bsdf.inputs["Coat Roughness"].default_value = 0.18
    _add_micro_bump(nt, bsdf, scale=35.0, strength=0.04)
    return mat


def make_suit_fabric(name: str = "SuitFabric") -> bpy.types.Material:
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    bsdf.inputs["Base Color"].default_value = (0.14, 0.19, 0.27, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.78
    bsdf.inputs["Sheen Weight"].default_value = 0.35
    bsdf.inputs["Sheen Roughness"].default_value = 0.6
    _add_micro_bump(nt, bsdf, scale=65.0, detail=5.0, strength=0.12)
    return mat


def make_aged_brass(name: str = "AgedBrass") -> bpy.types.Material:
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 18.0
    noise.inputs["Detail"].default_value = 5.0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.22
    ramp.color_ramp.elements[0].color = (0.48, 0.28, 0.06, 1.0)
    ramp.color_ramp.elements[1].position = 0.78
    ramp.color_ramp.elements[1].color = (0.88, 0.58, 0.16, 1.0)
    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])

    bsdf.inputs["Metallic"].default_value = 0.90
    bsdf.inputs["Roughness"].default_value = 0.28
    bsdf.inputs["Coat Weight"].default_value = 0.15
    _add_micro_bump(nt, bsdf, scale=42.0, strength=0.06)
    return mat


def make_dark_iron(name: str = "DarkIron") -> bpy.types.Material:
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    bsdf.inputs["Base Color"].default_value = (0.16, 0.17, 0.20, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.85
    bsdf.inputs["Roughness"].default_value = 0.42
    _add_micro_bump(nt, bsdf, scale=45.0, strength=0.09)
    return mat


def make_copper(name: str = "CopperPipe") -> bpy.types.Material:
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    bsdf.inputs["Base Color"].default_value = (0.82, 0.38, 0.18, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.92
    bsdf.inputs["Roughness"].default_value = 0.26
    _add_micro_bump(nt, bsdf, scale=40.0, strength=0.05)
    return mat


def make_terracotta_accent(name: str = "TerracottaAccent") -> bpy.types.Material:
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    bsdf.inputs["Base Color"].default_value = (0.72, 0.28, 0.14, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Roughness"].default_value = 0.48
    _add_micro_bump(nt, bsdf, scale=30.0, strength=0.06)
    return mat


def make_leather(name: str = "LeatherStrap", color=(0.28, 0.13, 0.06, 1.0)) -> bpy.types.Material:
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.58
    _add_micro_bump(nt, bsdf, scale=55.0, detail=6.0, strength=0.14)
    return mat


def make_boot_sole(name: str = "BootSole") -> bpy.types.Material:
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    # Distinct warm dark rubber-charcoal so lifted soles pop cleanly in walk_into_z!
    bsdf.inputs["Base Color"].default_value = (0.11, 0.10, 0.11, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.72
    _add_micro_bump(nt, bsdf, scale=45.0, strength=0.15)
    return mat


def make_cyan_visor(name: str = "CyanVisor") -> bpy.types.Material:
    """Soft glowing cyan-blue curved glass visor with crisp specular rim."""
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.35

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.05
    ramp.color_ramp.elements[0].color = (0.02, 0.36, 0.66, 1.0)  # deep ocean cyan center
    e_mid = ramp.color_ramp.elements.new(0.55)
    e_mid.color = (0.06, 0.72, 0.95, 1.0)  # luminous soft cyan-blue
    ramp.color_ramp.elements[2].position = 0.92
    ramp.color_ramp.elements[2].color = (0.38, 0.94, 1.0, 1.0)  # crisp bright aqua rim

    nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Emission Color"])

    bsdf.inputs["Metallic"].default_value = 0.14
    bsdf.inputs["Roughness"].default_value = 0.05
    bsdf.inputs["Coat Weight"].default_value = 1.0
    bsdf.inputs["Coat Roughness"].default_value = 0.03
    bsdf.inputs["Emission Strength"].default_value = 1.35
    return mat


def make_emissive(
    name: str,
    color: tuple[float, float, float, float],
    strength: float = 3.0,
    roughness: float = 0.15,
) -> bpy.types.Material:
    mat, _, bsdf, _ = _new_bsdf_material(name)
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Emission Color"].default_value = color
    bsdf.inputs["Emission Strength"].default_value = strength
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def make_thruster_flame(name: str = "ThrusterFlameOuter", inner: bool = False) -> bpy.types.Material:
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    if inner:
        col = (0.22, 0.92, 1.0, 1.0)
        strength = 5.0
    else:
        col = (1.0, 0.36, 0.03, 1.0)
        strength = 3.8
    bsdf.inputs["Base Color"].default_value = col
    bsdf.inputs["Emission Color"].default_value = col
    bsdf.inputs["Emission Strength"].default_value = strength
    bsdf.inputs["Roughness"].default_value = 0.2
    return mat


def make_warm_wood(name: str = "WarmWoodPlank") -> bpy.types.Material:
    """Procedural warm cedar/walnut wood-grain plank material for the Explorer Ship."""
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (1.8, 1.8, 6.5)

    wave = nt.nodes.new("ShaderNodeTexWave")
    wave.wave_type = "BANDS"
    wave.bands_direction = "Z"
    wave.wave_profile = "SAW"
    wave.inputs["Scale"].default_value = 3.2
    wave.inputs["Distortion"].default_value = 5.5
    wave.inputs["Detail"].default_value = 4.0
    wave.inputs["Detail Scale"].default_value = 1.8

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.12
    ramp.color_ramp.elements[0].color = (0.11, 0.04, 0.015, 1.0)  # deep warm walnut grain
    e_mid = ramp.color_ramp.elements.new(0.50)
    e_mid.color = (0.34, 0.14, 0.045, 1.0)  # rich hearthian cedar
    ramp.color_ramp.elements[2].position = 0.88
    ramp.color_ramp.elements[2].color = (0.50, 0.24, 0.08, 1.0)  # sunlit honey timber

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.18
    bump.inputs["Distance"].default_value = 0.02

    nt.links.new(tc.outputs["Object"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], wave.inputs["Vector"])
    nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(wave.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.40
    bsdf.inputs["Coat Weight"].default_value = 0.32
    bsdf.inputs["Coat Roughness"].default_value = 0.22
    return mat


def make_canopy_glass(name: str = "CanopyGlass") -> bpy.types.Material:
    """Translucent curved cyan-tinted cockpit glass revealing warm interior dashboard."""
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    bsdf.inputs["Base Color"].default_value = (0.24, 0.72, 0.92, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.05
    bsdf.inputs["Roughness"].default_value = 0.05
    bsdf.inputs["IOR"].default_value = 1.48
    bsdf.inputs["Transmission Weight"].default_value = 0.72
    bsdf.inputs["Alpha"].default_value = 0.62
    bsdf.inputs["Coat Weight"].default_value = 1.0
    bsdf.inputs["Coat Roughness"].default_value = 0.02
    bsdf.inputs["Emission Color"].default_value = (0.06, 0.48, 0.74, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.35
    return mat


def make_ancient_stone(name: str = "AncientStone") -> bpy.types.Material:
    """Weathered ancient temple sandstone-basalt with procedural chiseling & mossy crevices."""
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    tc = nt.nodes.new("ShaderNodeTexCoord")

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 7.5
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.65

    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.feature = "DISTANCE_TO_EDGE"
    vor.inputs["Scale"].default_value = 5.5

    mix_tex = nt.nodes.new("ShaderNodeMix")
    mix_tex.data_type = "FLOAT"
    mix_tex.inputs["Factor"].default_value = 0.32

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.16
    ramp.color_ramp.elements[0].color = (0.08, 0.11, 0.13, 1.0)  # deep basalt-moss crevice
    e_mid = ramp.color_ramp.elements.new(0.52)
    e_mid.color = (0.21, 0.23, 0.22, 1.0)  # rich weathered ancient basalt-sandstone
    ramp.color_ramp.elements[2].position = 0.88
    ramp.color_ramp.elements[2].color = (0.38, 0.36, 0.30, 1.0)  # sunlit carved stone edge

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.34
    bump.inputs["Distance"].default_value = 0.025

    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], mix_tex.inputs[2])
    nt.links.new(vor.outputs["Distance"], mix_tex.inputs[3])
    nt.links.new(mix_tex.outputs[0], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])

    nt.links.new(mix_tex.outputs[0], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Roughness"].default_value = 0.74
    return mat


def make_cloth(
    name: str,
    color1: tuple[float, float, float, float],
    color2: tuple[float, float, float, float] | None = None,
    roughness: float = 0.82,
    stripe_scale: float = 0.0,
) -> bpy.types.Material:
    mat, nt, bsdf, _ = _new_bsdf_material(name)
    if color2 is not None and stripe_scale > 0.0:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        wave = nt.nodes.new("ShaderNodeTexWave")
        wave.inputs["Scale"].default_value = stripe_scale
        wave.inputs["Distortion"].default_value = 1.2
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.35
        ramp.color_ramp.elements[0].color = color1
        ramp.color_ramp.elements[1].position = 0.65
        ramp.color_ramp.elements[1].color = color2
        nt.links.new(tc.outputs["Object"], wave.inputs["Vector"])
        nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = color1
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Sheen Weight"].default_value = 0.55
    bsdf.inputs["Sheen Roughness"].default_value = 0.55
    _add_micro_bump(nt, bsdf, scale=75.0, detail=6.0, strength=0.14)
    return mat
