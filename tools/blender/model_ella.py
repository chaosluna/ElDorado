"""Procedural 3D Navigator Ella (warm scarf explorer NPC) model, Armature rig & 4-frame idle animation."""

from __future__ import annotations

import math
from typing import Any

import bpy
from mathutils import Vector

import materials as M
import scene_utils as SU


def _add_bone(
    edit_bones: bpy.types.ArmatureEditBones,
    name: str,
    head: tuple[float, float, float],
    parent_name: str | None = None,
    length: float = 0.14,
) -> bpy.types.EditBone:
    bone = edit_bones.new(name)
    bone.head = Vector(head)
    bone.tail = Vector((head[0], head[1], head[2] + length))
    bone.roll = 0.0
    if parent_name is not None:
        bone.parent = edit_bones[parent_name]
        bone.use_connect = False
    return bone


def build_ella() -> tuple[bpy.types.Object, dict[str, Any]]:
    """Build Navigator Ella (warm terracotta scarf, explorer parka, aviator goggles & brass lantern)."""
    mats = {
        "parka": M.make_cloth("EllaParka", (0.36, 0.28, 0.14, 1.0), (0.28, 0.21, 0.10, 1.0), roughness=0.84, stripe_scale=8.0),
        "trim": M.make_cloth("EllaTrim", (0.14, 0.26, 0.22, 1.0), roughness=0.82),
        "scarf": M.make_cloth("EllaScarf", (0.76, 0.14, 0.06, 1.0), (0.94, 0.44, 0.10, 1.0), roughness=0.86, stripe_scale=10.0),
        "pants": M.make_cloth("EllaPants", (0.12, 0.16, 0.24, 1.0), roughness=0.80),
        "skin": M.make_cloth("EllaSkin", (0.86, 0.62, 0.46, 1.0), roughness=0.52),
        "blush": M.make_cloth("EllaBlush", (0.85, 0.34, 0.28, 1.0), roughness=0.60),
        "hair": M.make_cloth("EllaHair", (0.14, 0.07, 0.04, 1.0), roughness=0.48),
        "eye": M.make_dark_iron("EllaEye"),
        "leather": M.make_leather("EllaLeather", (0.22, 0.09, 0.04, 1.0)),
        "brass": M.make_aged_brass("EllaBrass"),
        "lens": M.make_cyan_visor("EllaGoggleLens"),
        "parchment": M.make_ivory_armor("EllaStarChart"),
        "lantern_glow": M.make_emissive("EllaLanternGlow", (1.0, 0.64, 0.12, 1.0), strength=3.4),
    }

    arm_data = bpy.data.armatures.new("EllaArmature")
    arm_obj = bpy.data.objects.new("EllaRig", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    eb = arm_data.edit_bones
    _add_bone(eb, "root", (0.0, 0.0, 0.0), None)
    _add_bone(eb, "pelvis", (0.0, 0.0, 0.68), "root")
    _add_bone(eb, "spine", (0.0, 0.0, 0.84), "pelvis")
    _add_bone(eb, "head", (0.0, 0.0, 1.24), "spine")
    # 3-bone fluttering scarf chain streaming dramatically out behind her back!
    _add_bone(eb, "scarf_1", (0.04, 0.18, 1.18), "spine", length=0.10)
    _add_bone(eb, "scarf_2", (0.06, 0.36, 1.08), "scarf_1", length=0.10)
    _add_bone(eb, "scarf_3", (0.08, 0.54, 0.96), "scarf_2", length=0.10)

    _add_bone(eb, "arm_L", (0.24, 0.0, 1.12), "spine")
    _add_bone(eb, "arm_R", (-0.24, 0.0, 1.12), "spine")
    _add_bone(eb, "lantern", (-0.29, -0.22, 0.80), "arm_R", length=0.10)

    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"

    def bind(obj: bpy.types.Object, bone_name: str) -> bpy.types.Object:
        SU.bind_mesh_to_bone(obj, arm_obj, bone_name)
        return obj

    # ------------------------------------------------------------------
    # Legs & Explorer Boots (grounded solidly at Z=0)
    # ------------------------------------------------------------------
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        bind(SU.make_capsule(f"EllaLeg_{tag}", (sx * 0.125, 0.0, 0.65), (sx * 0.13, 0.0, 0.20), 0.074, 0.064, mat=mats["pants"]), "pelvis")
        bind(SU.make_box(f"EllaBoot_{tag}", (0.14, 0.23, 0.15), location=(sx * 0.13, -0.03, 0.085), bevel=0.04, mat=mats["leather"]), "pelvis")
        bind(SU.make_torus(f"EllaBootCuff_{tag}", 0.072, 0.022, location=(sx * 0.13, 0.0, 0.19), mat=mats["trim"]), "pelvis")
        bind(SU.make_box(f"EllaBootBuckle_{tag}", (0.045, 0.04, 0.035), location=(sx * 0.195, -0.02, 0.14), bevel=0.008, mat=mats["brass"]), "pelvis")

    # ------------------------------------------------------------------
    # Cozy Flared Explorer Parka Coat & Satchel
    # ------------------------------------------------------------------
    # Flared skirt/hem of explorer coat
    bind(
        SU.make_cylinder(
            "EllaCoatHem",
            radius1=0.29,
            radius2=0.215,
            depth=0.44,
            location=(0.0, 0.01, 0.72),
            scale=(1.02, 0.92, 1.0),
            bevel=0.025,
            mat=mats["parka"],
        ),
        "pelvis",
    )
    bind(SU.make_torus("EllaCoatHemTrim", 0.285, 0.026, location=(0.0, 0.01, 0.51), scale=(1.02, 0.92, 1.0), mat=mats["trim"]), "pelvis")
    # Upper torso jacket
    bind(SU.make_uv_sphere("EllaTorso", 0.23, location=(0.0, 0.0, 1.01), scale=(1.0, 0.88, 1.10), mat=mats["parka"]), "spine")
    # Belt & brass buttons down front
    bind(SU.make_cylinder("EllaBelt", 0.228, 0.228, depth=0.075, location=(0.0, 0.0, 0.82), scale=(1.02, 0.90, 1.0), bevel=0.012, mat=mats["leather"]), "pelvis")
    bind(SU.make_box("EllaBeltBuckle", (0.095, 0.05, 0.07), location=(0.0, -0.205, 0.82), bevel=0.012, mat=mats["brass"]), "pelvis")
    for bz in (0.94, 1.04, 1.12):
        bind(SU.make_uv_sphere(f"EllaButton_{bz:.2f}", 0.022, location=(0.0, -0.205, bz), mat=mats["brass"]), "spine")

    # Cross-body navigator satchel + rolled star-chart tube on her back!
    bind(SU.make_box("EllaSatchel", (0.14, 0.16, 0.17), location=(0.24, 0.04, 0.74), rotation=(0.0, 0.0, 0.15), bevel=0.03, mat=mats["leather"]), "pelvis")
    bind(SU.make_box("EllaSatchelClasp", (0.04, 0.04, 0.045), location=(0.305, 0.04, 0.75), bevel=0.006, mat=mats["brass"]), "pelvis")
    # Explorer pack + parchment star-chart scroll sticking diagonally behind shoulder
    bind(SU.make_box("EllaPack", (0.28, 0.17, 0.30), location=(0.0, 0.23, 0.97), bevel=0.055, mat=mats["leather"]), "spine")
    bind(
        SU.make_cylinder(
            "EllaScrollTube",
            0.048,
            0.048,
            depth=0.44,
            location=(-0.08, 0.28, 1.12),
            rotation=(0.0, math.radians(-38.0), 0.0),
            bevel=0.008,
            mat=mats["parchment"],
        ),
        "spine",
    )
    bind(
        SU.make_torus(
            "EllaScrollBand",
            0.051,
            0.012,
            location=(-0.15, 0.28, 1.21),
            rotation=(0.0, math.radians(-38.0), 0.0),
            mat=mats["brass"],
        ),
        "spine",
    )

    # ------------------------------------------------------------------
    # Chunky Warm Terracotta Knitted Scarf + Multi-Bone Fluttering Tails!
    # ------------------------------------------------------------------
    bind(SU.make_torus("EllaScarfNeck1", 0.185, 0.068, location=(0.0, -0.01, 1.21), scale=(1.08, 1.05, 0.95), mat=mats["scarf"]), "spine")
    bind(SU.make_torus("EllaScarfNeck2", 0.195, 0.055, location=(0.0, -0.02, 1.15), scale=(1.08, 1.05, 0.85), mat=mats["scarf"]), "spine")

    # Main flowing scarf tail streaming outward behind her shoulder (vivid silhouette!)
    tail_pts = [
        (0.04, 0.12, 1.18),
        (0.05, 0.25, 1.14),
        (0.06, 0.38, 1.08),
        (0.08, 0.50, 1.00),
        (0.10, 0.62, 0.92),
    ]
    tail_rads = [0.072, 0.068, 0.064, 0.058, 0.048]
    scarf_tail = SU.make_tube_along_points("EllaScarfTailA", tail_pts, tail_rads, segments=16, mat=mats["scarf"])

    def scarf_weights(co: Vector) -> dict[str, float]:
        # Smooth linear blend along distance from neck (y=0.12..0.62)
        t = max(0.0, min(1.0, (co.y - 0.12) / 0.50))
        w1 = max(0.0, 1.0 - t * 2.0)
        w2 = max(0.0, 1.0 - abs(t - 0.5) * 2.0)
        w3 = max(0.0, (t - 0.5) * 2.0)
        return {"scarf_1": w1 + 0.05, "scarf_2": w2, "scarf_3": w3}

    SU.bind_mesh_multi_bone(scarf_tail, arm_obj, scarf_weights)

    # Secondary shorter scarf tail layered below for cozy volume!
    tail_b_pts = [
        (-0.02, 0.14, 1.14),
        (-0.02, 0.26, 1.04),
        (-0.01, 0.38, 0.94),
        (0.00, 0.48, 0.84),
    ]
    scarf_tail_b = SU.make_tube_along_points("EllaScarfTailB", tail_b_pts, [0.058, 0.054, 0.048, 0.038], segments=14, mat=mats["scarf"])
    SU.bind_mesh_multi_bone(scarf_tail_b, arm_obj, scarf_weights)

    # ------------------------------------------------------------------
    # Head, Expressive Stylized Face, Hair & Brass Aviator Goggles!
    # ------------------------------------------------------------------
    bind(SU.make_uv_sphere("EllaHead", 0.215, location=(0.0, -0.01, 1.44), scale=(1.0, 0.98, 1.02), segments=32, rings=22, mat=mats["skin"]), "head")
    # Cute button nose & rosy cheeks & expressive eyes
    bind(SU.make_uv_sphere("EllaNose", 0.026, location=(0.0, -0.22, 1.425), mat=mats["skin"]), "head")
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        bind(SU.make_uv_sphere(f"EllaEye_{tag}", 0.034, location=(sx * 0.075, -0.198, 1.455), scale=(0.85, 0.55, 1.05), mat=mats["eye"]), "head")
        bind(SU.make_uv_sphere(f"EllaEyeHighlight_{tag}", 0.012, location=(sx * 0.068, -0.216, 1.468), mat=mats["parchment"]), "head")
        bind(SU.make_uv_sphere(f"EllaBlush_{tag}", 0.034, location=(sx * 0.115, -0.185, 1.41), scale=(1.1, 0.5, 0.7), mat=mats["blush"]), "head")

    # Cozy sculpted chestnut explorer bob hair + bangs
    bind(SU.make_uv_sphere("EllaHairBack", 0.232, location=(0.0, 0.03, 1.47), scale=(1.06, 1.06, 0.98), mat=mats["hair"]), "head")
    bind(SU.make_uv_sphere("EllaHairTuftL", 0.115, location=(0.17, 0.01, 1.37), scale=(0.82, 0.95, 1.15), mat=mats["hair"]), "head")
    bind(SU.make_uv_sphere("EllaHairTuftR", 0.115, location=(-0.17, 0.01, 1.37), scale=(0.82, 0.95, 1.15), mat=mats["hair"]), "head")
    bind(SU.make_uv_sphere("EllaHairBangs", 0.15, location=(-0.05, -0.145, 1.56), scale=(1.25, 0.65, 0.60), mat=mats["hair"]), "head")

    # Warm olive explorer cap/beanie with brass rim + iconic Aviator Goggles on forehead!
    bind(SU.make_uv_sphere("EllaCap", 0.238, location=(0.0, 0.02, 1.53), scale=(1.04, 1.04, 0.72), mat=mats["trim"]), "head")
    bind(SU.make_torus("EllaGoggleStrap", 0.234, 0.022, location=(0.0, 0.01, 1.565), rotation=(math.radians(-10.0), 0.0, 0.0), mat=mats["leather"]), "head")
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        gx = sx * 0.088
        bind(
            SU.make_torus(
                f"EllaGoggleRim_{tag}",
                0.068,
                0.018,
                location=(gx, -0.215, 1.575),
                rotation=(math.radians(78.0), 0.0, sx * math.radians(-12.0)),
                mat=mats["brass"],
            ),
            "head",
        )
        bind(
            SU.make_uv_sphere(
                f"EllaGoggleLens_{tag}",
                0.060,
                location=(gx, -0.205, 1.575),
                scale=(1.0, 0.55, 1.0),
                mat=mats["lens"],
            ),
            "head",
        )

    # ------------------------------------------------------------------
    # Arms & Warm Glowing Brass Astrolabe Lantern (right hand)
    # ------------------------------------------------------------------
    # Left arm (relaxed resting near satchel)
    bind(SU.make_capsule("EllaArmL_Up", (0.23, 0.0, 1.11), (0.28, -0.02, 0.87), 0.066, 0.062, mat=mats["parka"]), "arm_L")
    bind(SU.make_torus("EllaCuffL", 0.066, 0.018, location=(0.28, -0.02, 0.86), mat=mats["trim"]), "arm_L")
    bind(SU.make_uv_sphere("EllaHandL", 0.056, location=(0.28, -0.03, 0.80), mat=mats["leather"]), "arm_L")

    # Right arm (bent slightly forward holding glowing brass lantern!)
    bind(SU.make_capsule("EllaArmR_Up", (-0.23, 0.0, 1.11), (-0.28, -0.06, 0.92), 0.066, 0.062, mat=mats["parka"]), "arm_R")
    bind(SU.make_capsule("EllaArmR_Fore", (-0.28, -0.06, 0.92), (-0.29, -0.21, 0.86), 0.062, 0.064, mat=mats["parka"]), "arm_R")
    bind(SU.make_torus("EllaCuffR", 0.065, 0.018, location=(-0.29, -0.20, 0.86), rotation=(math.radians(72.0), 0.0, 0.0), mat=mats["trim"]), "arm_R")
    bind(SU.make_uv_sphere("EllaHandR", 0.056, location=(-0.29, -0.24, 0.84), mat=mats["leather"]), "arm_R")

    # Glowing brass astrolabe lantern hanging from right hand!
    lx, ly, lz = -0.29, -0.26, 0.68
    bind(SU.make_torus("LanternHandle", 0.048, 0.010, location=(lx, ly, lz + 0.13), rotation=(math.radians(90.0), 0.0, 0.0), mat=mats["brass"]), "lantern")
    bind(SU.make_cylinder("LanternCapTop", 0.085, 0.035, depth=0.05, location=(lx, ly, lz + 0.095), mat=mats["brass"]), "lantern")
    bind(SU.make_cylinder("LanternCapBot", 0.072, 0.082, depth=0.04, location=(lx, ly, lz - 0.075), mat=mats["brass"]), "lantern")
    bind(SU.make_uv_sphere("LanternCoreGlow", 0.068, location=(lx, ly, lz + 0.01), scale=(0.95, 0.95, 1.18), mat=mats["lantern_glow"]), "lantern")
    for ang_deg in (0, 90, 180, 270):
        rad = math.radians(ang_deg)
        bind(
            SU.make_capsule(
                f"LanternBar_{ang_deg}",
                (lx + math.cos(rad) * 0.074, ly + math.sin(rad) * 0.074, lz - 0.06),
                (lx + math.cos(rad) * 0.074, ly + math.sin(rad) * 0.074, lz + 0.08),
                0.009,
                mat=mats["brass"],
            ),
            "lantern",
        )

    return arm_obj, mats


def pose_ella_idle(arm_obj: bpy.types.Object, frame_idx: int, total: int = 4) -> None:
    """4-frame warm idle: gentle breathing, fluttering terracotta scarf & softly swaying lantern."""
    for pb in arm_obj.pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)

    def set_b(name: str, rot_deg=(0.0, 0.0, 0.0), loc=(0.0, 0.0, 0.0)) -> None:
        pb = arm_obj.pose.bones[name]
        pb.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        pb.location = (loc[0], loc[2], -loc[1])

    phase = (math.tau * frame_idx) / total
    breath = math.sin(phase)
    wave1 = math.sin(phase)
    wave2 = math.sin(phase - 1.15)
    wave3 = math.sin(phase - 2.25)

    # Charming 3/4 side-front orientation facing right-front (scarf streams clearly to left!)
    set_b("root", rot_deg=(0.0, 56.0, 0.0))
    set_b("pelvis", rot_deg=(2.0 * breath, 0.0, 0.0), loc=(0.0, 0.0, 0.015 * breath))
    set_b("spine", rot_deg=(3.0 - 3.0 * breath, 2.5 * breath, 0.0), loc=(0.0, 0.0, 0.018 * breath))
    set_b("head", rot_deg=(-2.5 + 3.5 * breath, -7.0 + 3.0 * math.cos(phase), 3.0 * breath))

    # Vivid traveling breeze wave down her warm terracotta scarf!
    set_b("scarf_1", rot_deg=(-12.0 * wave1, 6.0 * wave1, 8.0 * wave1))
    set_b("scarf_2", rot_deg=(-22.0 * wave2, 10.0 * wave2, 14.0 * wave2))
    set_b("scarf_3", rot_deg=(-30.0 * wave3, 14.0 * wave3, 18.0 * wave3))

    # Lantern hand & subtle pendulum sway
    set_b("arm_R", rot_deg=(-5.0 - 5.5 * breath, 0.0, -4.0))
    set_b("lantern", rot_deg=(9.0 * wave2, 0.0, 10.0 * wave1))
    set_b("arm_L", rot_deg=(4.0 * breath, 0.0, 4.0 + 3.0 * breath))
