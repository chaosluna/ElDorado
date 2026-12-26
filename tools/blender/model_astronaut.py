"""Procedural 3D Astronaut protagonist model, Armature rig & 6 animations for ElDorado 2.0."""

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
    # Uniform +Z bone orientation with roll=0 ensures deterministic local XYZ axes:
    # local X = world +X, local Y = world +Z (up/yaw), local Z = world -Y (forward/roll)
    bone.tail = Vector((head[0], head[1], head[2] + length))
    bone.roll = 0.0
    if parent_name is not None:
        bone.parent = edit_bones[parent_name]
        bone.use_connect = False
    return bone


def build_astronaut() -> tuple[bpy.types.Object, dict[str, Any]]:
    """Build the warm indie sci-fi Astronaut model & full Armature rig standing at Z=0 facing -Y."""
    mats = {
        "ivory": M.make_ivory_armor(),
        "fabric": M.make_suit_fabric(),
        "brass": M.make_aged_brass(),
        "copper": M.make_copper(),
        "terracotta": M.make_terracotta_accent(),
        "leather": M.make_leather(),
        "sole": M.make_boot_sole(),
        "iron": M.make_dark_iron(),
        "visor": M.make_cyan_visor(),
        "amber": M.make_emissive("AmberGlow", (1.0, 0.52, 0.08, 1.0), strength=2.6),
        "cyan_glow": M.make_emissive("CyanGlow", (0.06, 0.84, 1.0, 1.0), strength=2.8),
        "flame_outer": M.make_thruster_flame("JetFlameOuter", inner=False),
        "flame_inner": M.make_thruster_flame("JetFlameInner", inner=True),
        "muzzle_cyan": M.make_emissive("MuzzleCyan", (0.08, 0.88, 1.0, 1.0), strength=4.5),
        "muzzle_gold": M.make_emissive("MuzzleGold", (1.0, 0.58, 0.08, 1.0), strength=4.2),
    }

    # 1. Create Armature in rest pose
    arm_data = bpy.data.armatures.new("AstronautArmature")
    arm_obj = bpy.data.objects.new("AstronautRig", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    eb = arm_data.edit_bones
    _add_bone(eb, "root", (0.0, 0.0, 0.0), None)
    _add_bone(eb, "pelvis", (0.0, 0.0, 0.78), "root")
    _add_bone(eb, "spine", (0.0, 0.0, 0.90), "pelvis")
    _add_bone(eb, "backpack", (0.0, 0.22, 1.04), "spine")
    _add_bone(eb, "head", (0.0, 0.0, 1.24), "spine")
    _add_bone(eb, "antenna", (0.18, 0.16, 1.66), "head", length=0.10)

    # Left (+X) & Right (-X) arms (remember character faces -Y)
    _add_bone(eb, "upper_arm_L", (0.29, 0.0, 1.15), "spine")
    _add_bone(eb, "forearm_L", (0.31, 0.0, 0.89), "upper_arm_L")

    _add_bone(eb, "upper_arm_R", (-0.29, 0.0, 1.15), "spine")
    _add_bone(eb, "forearm_R", (-0.31, 0.0, 0.89), "upper_arm_R")
    _add_bone(eb, "emitter", (-0.31, -0.05, 0.65), "forearm_R")
    _add_bone(eb, "muzzle_fx", (-0.31, -0.52, 0.68), "emitter", length=0.08)

    # Legs
    _add_bone(eb, "thigh_L", (0.145, 0.0, 0.74), "pelvis")
    _add_bone(eb, "shin_L", (0.15, 0.0, 0.45), "thigh_L")
    _add_bone(eb, "foot_L", (0.15, 0.0, 0.16), "shin_L")

    _add_bone(eb, "thigh_R", (-0.145, 0.0, 0.74), "pelvis")
    _add_bone(eb, "shin_R", (-0.15, 0.0, 0.45), "thigh_R")
    _add_bone(eb, "foot_R", (-0.15, 0.0, 0.16), "shin_R")

    # Jetpack thrust flame pivots (attached to backpack)
    _add_bone(eb, "flame_L", (0.135, 0.36, 0.72), "backpack", length=0.10)
    _add_bone(eb, "flame_R", (-0.135, 0.36, 0.72), "backpack", length=0.10)

    bpy.ops.object.mode_set(mode="OBJECT")

    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"

    def bind(obj: bpy.types.Object, bone_name: str) -> bpy.types.Object:
        SU.bind_mesh_to_bone(obj, arm_obj, bone_name)
        return obj

    # ------------------------------------------------------------------
    # 2. Pelvis & Utility Belt
    # ------------------------------------------------------------------
    bind(SU.make_uv_sphere("PelvisCore", 0.21, location=(0.0, 0.0, 0.76), scale=(1.08, 0.90, 0.76), mat=mats["fabric"]), "pelvis")
    bind(SU.make_cylinder("BeltBand", 0.232, 0.236, depth=0.095, location=(0.0, 0.0, 0.81), scale=(1.04, 0.88, 1.0), bevel=0.014, mat=mats["leather"]), "pelvis")
    bind(SU.make_box("BeltBuckle", (0.12, 0.06, 0.085), location=(0.0, -0.20, 0.81), bevel=0.015, mat=mats["brass"]), "pelvis")
    bind(SU.make_box("BeltBuckleGem", (0.05, 0.03, 0.04), location=(0.0, -0.222, 0.81), bevel=0.008, mat=mats["cyan_glow"]), "pelvis")
    # Side explorer pouches
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        bind(SU.make_box(f"BeltPouch_{tag}", (0.085, 0.11, 0.105), location=(sx * 0.235, 0.02, 0.79), bevel=0.02, mat=mats["leather"]), "pelvis")
        bind(SU.make_box(f"BeltClasp_{tag}", (0.03, 0.03, 0.035), location=(sx * 0.275, 0.02, 0.805), bevel=0.005, mat=mats["brass"]), "pelvis")

    # ------------------------------------------------------------------
    # 3. Torso / Chest Armor
    # ------------------------------------------------------------------
    bind(SU.make_uv_sphere("TorsoCore", 0.25, location=(0.0, 0.0, 1.03), scale=(1.04, 0.86, 1.04), mat=mats["ivory"]), "spine")
    # Warm terracotta shoulder yoke accent & brass chest trim
    bind(SU.make_torus("ChestShoulderYoke", 0.215, 0.038, location=(0.0, 0.0, 1.18), scale=(1.08, 0.92, 1.0), mat=mats["terracotta"]), "spine")
    # Harness straps over chest
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        bind(
            SU.make_box(
                f"ChestStrap_{tag}",
                (0.052, 0.29, 0.30),
                location=(sx * 0.125, 0.02, 1.04),
                rotation=(0.0, 0.0, sx * 0.08),
                bevel=0.012,
                mat=mats["leather"],
            ),
            "spine",
        )
    # Front chest instrument pack (reads crisply in walk_out_z & side!)
    bind(SU.make_box("ChestControlBox", (0.20, 0.09, 0.145), location=(0.0, -0.205, 1.03), bevel=0.022, mat=mats["brass"]), "spine")
    bind(SU.make_box("ChestControlPlate", (0.155, 0.04, 0.10), location=(0.0, -0.242, 1.03), bevel=0.01, mat=mats["iron"]), "spine")
    bind(SU.make_uv_sphere("ChestLED_Cyan", 0.024, location=(-0.038, -0.260, 1.04), mat=mats["cyan_glow"]), "spine")
    bind(SU.make_uv_sphere("ChestLED_Amber", 0.022, location=(0.038, -0.260, 1.04), mat=mats["amber"]), "spine")
    bind(SU.make_box("ChestBarGlow", (0.09, 0.02, 0.018), location=(0.0, -0.260, 0.995), bevel=0.004, mat=mats["cyan_glow"]), "spine")

    # ------------------------------------------------------------------
    # 4. Rounded Exploration Backpack & Dual Thruster Nozzles
    # ------------------------------------------------------------------
    # Main chunky rounded ivory pack
    bind(SU.make_box("PackBody", (0.37, 0.25, 0.44), location=(0.0, 0.30, 1.04), bevel=0.085, bevel_segments=4, mat=mats["ivory"]), "backpack")
    # Warm terracotta center band (super recognizable in walk_into_z!)
    bind(SU.make_box("PackBand", (0.386, 0.265, 0.12), location=(0.0, 0.30, 1.08), bevel=0.032, mat=mats["terracotta"]), "backpack")
    # Brass protective roll-cage arch over the top of backpack
    bind(
        SU.make_torus(
            "PackRollBar",
            0.16,
            0.022,
            location=(0.0, 0.31, 1.24),
            rotation=(math.radians(90.0), 0.0, 0.0),
            arc_radians=math.pi,
            mat=mats["brass"],
        ),
        "backpack",
    )
    # Brass corner rivets / side trim bars
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        bind(SU.make_capsule(f"PackRail_{tag}", (sx * 0.175, 0.38, 0.86), (sx * 0.175, 0.38, 1.22), 0.018, mat=mats["brass"]), "backpack")
    # Back glowing cyan pressure gauge + warm amber lamp (signature back silhouette for W key walk_into_z!)
    bind(SU.make_box("PackGaugeBezel", (0.20, 0.055, 0.10), location=(0.0, 0.42, 1.08), bevel=0.015, mat=mats["brass"]), "backpack")
    bind(SU.make_box("PackGaugeGlow", (0.145, 0.03, 0.045), location=(0.0, 0.445, 1.08), bevel=0.008, mat=mats["cyan_glow"]), "backpack")
    bind(SU.make_cylinder("PackTopBeacon", 0.042, 0.032, depth=0.06, location=(0.0, 0.34, 1.28), mat=mats["brass"]), "backpack")
    bind(SU.make_uv_sphere("PackTopBeaconBulb", 0.034, location=(0.0, 0.34, 1.32), mat=mats["amber"]), "backpack")
    # Copper side oxygen canister
    bind(SU.make_capsule("PackCopperTank", (0.215, 0.30, 0.89), (0.215, 0.30, 1.18), 0.052, mat=mats["copper"]), "backpack")
    bind(SU.make_torus("PackTankRing1", 0.055, 0.012, location=(0.215, 0.30, 0.96), mat=mats["brass"]), "backpack")
    bind(SU.make_torus("PackTankRing2", 0.055, 0.012, location=(0.215, 0.30, 1.12), mat=mats["brass"]), "backpack")

    # Dual angled brass thruster nozzles!
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        bell_loc = (sx * 0.135, 0.345, 0.77)
        bell_rot = (math.radians(-16.0), sx * math.radians(10.0), 0.0)
        bind(SU.make_cylinder(f"ThrusterMount_{tag}", 0.055, 0.068, depth=0.09, location=(sx * 0.13, 0.32, 0.84), rotation=bell_rot, mat=mats["iron"]), "backpack")
        bind(SU.make_cylinder(f"ThrusterBell_{tag}", 0.088, 0.046, depth=0.145, location=bell_loc, rotation=bell_rot, bevel=0.008, mat=mats["brass"]), "backpack")
        bind(SU.make_torus(f"ThrusterLip_{tag}", 0.086, 0.013, location=(sx * 0.142, 0.365, 0.715), rotation=bell_rot, mat=mats["copper"]), "backpack")
        bind(SU.make_uv_sphere(f"ThrusterCore_{tag}", 0.046, location=(sx * 0.140, 0.358, 0.73), mat=mats["cyan_glow"]), "backpack")

    # Jetpack flame plumes (hidden at scale=0 except during jump_jetpack!)
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        bname = f"flame_{tag}"
        # Outer orange-gold cone pointing downward & slightly back
        bind(
            SU.make_cylinder(
                f"JetFlameOuter_{tag}",
                radius1=0.005,
                radius2=0.082,
                depth=0.44,
                location=(sx * 0.15, 0.40, 0.50),
                rotation=(math.radians(-16.0), sx * math.radians(10.0), 0.0),
                mat=mats["flame_outer"],
            ),
            bname,
        )
        # Inner bright cyan-white core
        bind(
            SU.make_cylinder(
                f"JetFlameInner_{tag}",
                radius1=0.004,
                radius2=0.046,
                depth=0.28,
                location=(sx * 0.146, 0.385, 0.57),
                rotation=(math.radians(-16.0), sx * math.radians(10.0), 0.0),
                mat=mats["flame_inner"],
            ),
            bname,
        )

    # ------------------------------------------------------------------
    # 5. Helmet, Panoramic Glowing Cyan Visor & Spring Antenna
    # ------------------------------------------------------------------
    # Brass neck collar ring
    bind(SU.make_torus("NeckCollar", 0.195, 0.042, location=(0.0, 0.0, 1.24), mat=mats["brass"]), "head")
    # Oversized cozy helmet shell
    bind(SU.make_uv_sphere("HelmetDome", 0.305, location=(0.0, 0.01, 1.49), scale=(1.02, 1.00, 0.92), segments=36, rings=24, mat=mats["ivory"]), "head")
    # Decorative brass crest ridge across top of helmet
    bind(
        SU.make_torus(
            "HelmetCrest",
            0.295,
            0.022,
            location=(0.0, 0.01, 1.49),
            rotation=(0.0, math.radians(90.0), 0.0),
            scale=(0.94, 1.02, 1.0),
            arc_radians=math.pi * 0.85,
            mat=mats["brass"],
        ),
        "head",
    )
    # Recessed dark interior rim + thick brass panoramic visor bezel
    bind(
        SU.make_torus(
            "VisorBezel",
            0.215,
            0.032,
            location=(0.0, -0.175, 1.49),
            rotation=(math.radians(86.0), 0.0, 0.0),
            scale=(1.12, 0.82, 1.0),
            mat=mats["brass"],
        ),
        "head",
    )
    # Soft glowing cyan-blue glass visor dome!
    bind(
        SU.make_uv_sphere(
            "CyanGlassVisor",
            0.235,
            location=(0.0, -0.115, 1.49),
            scale=(1.04, 0.88, 0.78),
            segments=32,
            rings=20,
            mat=mats["visor"],
        ),
        "head",
    )
    # Side brass comms ear-pods
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        bind(
            SU.make_cylinder(
                f"EarPod_{tag}",
                0.088,
                0.072,
                depth=0.07,
                location=(sx * 0.305, 0.01, 1.48),
                rotation=(0.0, sx * math.radians(90.0), 0.0),
                bevel=0.012,
                mat=mats["brass"],
            ),
            "head",
        )
        bind(
            SU.make_uv_sphere(
                f"EarPodCap_{tag}",
                0.044,
                location=(sx * 0.34, 0.01, 1.48),
                mat=mats["terracotta"],
            ),
            "head",
        )
    # Warm amber helmet headlamp on right temple
    bind(
        SU.make_cylinder(
            "HeadlampBody",
            0.044,
            0.036,
            depth=0.075,
            location=(-0.255, -0.155, 1.59),
            rotation=(math.radians(82.0), 0.0, math.radians(-22.0)),
            mat=mats["brass"],
        ),
        "head",
    )
    bind(SU.make_uv_sphere("HeadlampBulb", 0.036, location=(-0.270, -0.190, 1.595), mat=mats["amber"]), "head")

    # Back-left flexible brass radio antenna + glowing bead tip
    bind(SU.make_cylinder("AntennaBase", 0.036, 0.024, depth=0.06, location=(0.18, 0.16, 1.66), mat=mats["brass"]), "antenna")
    bind(SU.make_capsule("AntennaRod", (0.18, 0.16, 1.67), (0.22, 0.21, 1.91), 0.014, 0.008, mat=mats["brass"]), "antenna")
    bind(SU.make_uv_sphere("AntennaTip", 0.032, location=(0.22, 0.21, 1.92), mat=mats["cyan_glow"]), "antenna")

    # ------------------------------------------------------------------
    # 6. Arms, Pauldrons & Insulated Gloves
    # ------------------------------------------------------------------
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        # Chunky rounded shoulder pauldron (ivory + brass ring)
        bind(SU.make_uv_sphere(f"Pauldron_{tag}", 0.118, location=(sx * 0.285, 0.0, 1.15), scale=(1.08, 1.0, 0.94), mat=mats["ivory"]), f"upper_arm_{tag}")
        bind(SU.make_torus(f"PauldronTrim_{tag}", 0.105, 0.018, location=(sx * 0.295, 0.0, 1.10), rotation=(0.0, sx * math.radians(15.0), 0.0), mat=mats["brass"]), f"upper_arm_{tag}")
        # Dark suit upper arm
        bind(SU.make_capsule(f"UpperArm_{tag}", (sx * 0.295, 0.0, 1.11), (sx * 0.31, 0.0, 0.90), 0.068, 0.062, mat=mats["fabric"]), f"upper_arm_{tag}")
        # Brass elbow cuff + ivory forearm gauntlet + leather explorer glove
        bind(SU.make_uv_sphere(f"Elbow_{tag}", 0.068, location=(sx * 0.31, 0.0, 0.89), mat=mats["brass"]), f"forearm_{tag}")
        bind(SU.make_capsule(f"Forearm_{tag}", (sx * 0.31, 0.0, 0.88), (sx * 0.31, -0.01, 0.70), 0.070, 0.078, mat=mats["ivory"]), f"forearm_{tag}")
        bind(SU.make_torus(f"WristRing_{tag}", 0.072, 0.014, location=(sx * 0.31, -0.01, 0.695), mat=mats["brass"]), f"forearm_{tag}")
        bind(SU.make_uv_sphere(f"Glove_{tag}", 0.076, location=(sx * 0.31, -0.02, 0.635), scale=(0.95, 1.08, 1.05), mat=mats["leather"]), f"forearm_{tag}")

    # ------------------------------------------------------------------
    # 7. Handheld Sampling Emitter (attached to right hand emitter bone)
    # ------------------------------------------------------------------
    ex, ey, ez = -0.31, -0.06, 0.66
    # Pistol handle in glove
    bind(SU.make_capsule("EmitterGrip", (ex, ey, ez - 0.08), (ex, ey - 0.03, ez + 0.02), 0.030, 0.032, mat=mats["leather"]), "emitter")
    # Main cylindrical ivory receiver
    bind(SU.make_cylinder("EmitterBody", 0.056, 0.052, depth=0.22, location=(ex, ey - 0.14, ez + 0.03), rotation=(math.radians(90.0), 0.0, 0.0), bevel=0.008, mat=mats["ivory"]), "emitter")
    # Glowing cyan sampling crystal core window!
    bind(SU.make_cylinder("EmitterCrystal", 0.060, 0.060, depth=0.085, location=(ex, ey - 0.16, ez + 0.03), rotation=(math.radians(90.0), 0.0, 0.0), mat=mats["cyan_glow"]), "emitter")
    # Brass focus rings
    for dy in (-0.05, -0.11, -0.21, -0.28):
        bind(SU.make_torus(f"EmitterRing_{dy:.2f}", 0.062, 0.013, location=(ex, ey + dy, ez + 0.03), rotation=(math.radians(90.0), 0.0, 0.0), mat=mats["brass"]), "emitter")
    # Flared brass sampling funnel nozzle
    bind(
        SU.make_cylinder(
            "EmitterNozzle",
            radius1=0.092,
            radius2=0.044,
            depth=0.14,
            location=(ex, ey - 0.35, ez + 0.03),
            rotation=(math.radians(90.0), 0.0, 0.0),
            bevel=0.006,
            mat=mats["brass"],
        ),
        "emitter",
    )
    bind(SU.make_uv_sphere("EmitterCoreTip", 0.048, location=(ex, ey - 0.39, ez + 0.03), mat=mats["amber"]), "emitter")

    # Muzzle energy burst FX (hidden at scale=0 except during aim_fire!)
    mx, my, mz = ex, ey - 0.46, ez + 0.03
    bind(
        SU.make_cylinder(
            "MuzzleBlastCone",
            radius1=0.16,
            radius2=0.025,
            depth=0.34,
            location=(mx, my - 0.14, mz),
            rotation=(math.radians(90.0), 0.0, 0.0),
            mat=mats["muzzle_cyan"],
        ),
        "muzzle_fx",
    )
    bind(SU.make_uv_sphere("MuzzleBlastCore", 0.11, location=(mx, my - 0.03, mz), scale=(1.0, 1.25, 1.0), mat=mats["muzzle_gold"]), "muzzle_fx")
    bind(SU.make_torus("MuzzleBlastRing", 0.15, 0.024, location=(mx, my - 0.12, mz), rotation=(math.radians(90.0), 0.0, 0.0), mat=mats["muzzle_cyan"]), "muzzle_fx")

    # ------------------------------------------------------------------
    # 8. Legs & Chunky Explorer Boots (standing cleanly at Z = 0.00!)
    # ------------------------------------------------------------------
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        # Thigh
        bind(SU.make_capsule(f"Thigh_{tag}", (sx * 0.145, 0.0, 0.72), (sx * 0.15, 0.0, 0.47), 0.088, 0.076, mat=mats["fabric"]), f"thigh_{tag}")
        bind(SU.make_box(f"ThighPlate_{tag}", (0.06, 0.12, 0.16), location=(sx * 0.21, 0.0, 0.60), bevel=0.02, mat=mats["ivory"]), f"thigh_{tag}")
        # Brass knee pad + ivory shin greave
        bind(SU.make_uv_sphere(f"KneePad_{tag}", 0.074, location=(sx * 0.15, -0.055, 0.46), scale=(0.95, 0.78, 0.92), mat=mats["brass"]), f"shin_{tag}")
        bind(SU.make_capsule(f"Shin_{tag}", (sx * 0.15, 0.0, 0.44), (sx * 0.15, 0.0, 0.20), 0.080, 0.084, mat=mats["ivory"]), f"shin_{tag}")
        bind(SU.make_torus(f"AnkleRing_{tag}", 0.082, 0.015, location=(sx * 0.15, 0.0, 0.21), mat=mats["brass"]), f"shin_{tag}")

        # Big chunky weighted indie explorer boot (Z = 0.00 to 0.20)
        # Distinct dark treaded sole + terracotta/brown upper + ivory toe cap + brass heel accent
        bind(SU.make_box(f"BootSole_{tag}", (0.165, 0.27, 0.052), location=(sx * 0.15, -0.04, 0.026), bevel=0.014, mat=mats["sole"]), f"foot_{tag}")
        # Brass tread bars on bottom of sole so lifted soles glint clearly during walk_into_z!
        bind(SU.make_box(f"BootTread1_{tag}", (0.13, 0.036, 0.016), location=(sx * 0.15, -0.10, 0.006), bevel=0.004, mat=mats["brass"]), f"foot_{tag}")
        bind(SU.make_box(f"BootTread2_{tag}", (0.13, 0.036, 0.016), location=(sx * 0.15, 0.03, 0.006), bevel=0.004, mat=mats["brass"]), f"foot_{tag}")
        # Upper boot body
        bind(SU.make_box(f"BootUpper_{tag}", (0.155, 0.23, 0.13), location=(sx * 0.15, -0.03, 0.11), bevel=0.042, mat=mats["terracotta"]), f"foot_{tag}")
        # Rounded ivory toe cap
        bind(SU.make_uv_sphere(f"BootToe_{tag}", 0.088, location=(sx * 0.15, -0.125, 0.095), scale=(0.94, 0.92, 0.72), mat=mats["ivory"]), f"foot_{tag}")
        # Brass heel bumper (pops in walk_into_z!)
        bind(SU.make_box(f"BootHeel_{tag}", (0.125, 0.055, 0.075), location=(sx * 0.15, 0.075, 0.085), bevel=0.016, mat=mats["brass"]), f"foot_{tag}")

    return arm_obj, mats


# ---------------------------------------------------------------------------
# Pose helper & all 6 Astronaut animations
# ---------------------------------------------------------------------------


def reset_pose(arm_obj: bpy.types.Object) -> None:
    for pb in arm_obj.pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)
    # Hide jetpack flames & muzzle flash by default
    for fx_bone in ("flame_L", "flame_R", "muzzle_fx"):
        if fx_bone in arm_obj.pose.bones:
            arm_obj.pose.bones[fx_bone].scale = (0.0, 0.0, 0.0)


def set_bone(
    arm_obj: bpy.types.Object,
    name: str,
    rot_deg: tuple[float, float, float] = (0.0, 0.0, 0.0),
    loc: tuple[float, float, float] = (0.0, 0.0, 0.0),
    scale: tuple[float, float, float] = (1.0, 1.0, 1.0),
) -> None:
    pb = arm_obj.pose.bones[name]
    pb.rotation_euler = tuple(math.radians(a) for a in rot_deg)
    # Note: bone local axes have local Y = world +Z, local Z = world -Y!
    # Keep loc in world (dx, dy, dz) and map cleanly to bone local (dx, dz, -dy)!
    pb.location = (loc[0], loc[2], -loc[1])
    pb.scale = scale


def pose_idle_side(arm_obj: bpy.types.Object, frame_idx: int, total: int = 4) -> None:
    """4-frame warm breathing idle facing right (+X, mirrorable left/right)."""
    reset_pose(arm_obj)
    phase = (math.tau * frame_idx) / total
    breath = math.sin(phase)  # -1..1
    breath_lag = math.sin(phase - 0.8)

    # Turn character to face right (+X) with subtle 3/4 charm
    set_bone(arm_obj, "root", rot_deg=(0.0, 82.0, 0.0))
    set_bone(arm_obj, "pelvis", rot_deg=(2.0 + 1.5 * breath, 0.0, 0.0), loc=(0.0, 0.0, 0.015 * breath))
    set_bone(arm_obj, "spine", rot_deg=(4.0 - 2.5 * breath, -4.0, 0.0), loc=(0.0, 0.0, 0.016 * breath))
    set_bone(arm_obj, "backpack", rot_deg=(-2.0 + 3.0 * breath_lag, 0.0, 0.0), loc=(0.0, 0.0, 0.012 * breath_lag))
    set_bone(arm_obj, "head", rot_deg=(-3.0 + 2.5 * breath, 6.0, 0.0))
    set_bone(arm_obj, "antenna", rot_deg=(-6.0 * breath_lag, 0.0, 4.0 * breath))

    # Relaxed grounded stance
    set_bone(arm_obj, "thigh_R", rot_deg=(-8.0, 0.0, -3.0))
    set_bone(arm_obj, "shin_R", rot_deg=(10.0, 0.0, 0.0))
    set_bone(arm_obj, "foot_R", rot_deg=(-2.0, 0.0, 0.0))

    set_bone(arm_obj, "thigh_L", rot_deg=(9.0, 0.0, 3.0))
    set_bone(arm_obj, "shin_L", rot_deg=(6.0, 0.0, 0.0))
    set_bone(arm_obj, "foot_L", rot_deg=(-15.0, 0.0, 0.0))

    # Right arm holds sampling emitter gently ready at hip
    set_bone(arm_obj, "upper_arm_R", rot_deg=(10.0 - 3.5 * breath, 0.0, -10.0 - 2.0 * breath))
    set_bone(arm_obj, "forearm_R", rot_deg=(-46.0 - 4.0 * breath, 0.0, 0.0))
    set_bone(arm_obj, "emitter", rot_deg=(18.0 + 2.0 * breath, 0.0, 0.0))

    # Left arm relaxed
    set_bone(arm_obj, "upper_arm_L", rot_deg=(-10.0 + 3.0 * breath, 0.0, 12.0 + 2.0 * breath))
    set_bone(arm_obj, "forearm_L", rot_deg=(-22.0, 0.0, 0.0))


def pose_walk_side(arm_obj: bpy.types.Object, frame_idx: int, total: int = 8) -> None:
    """8-frame brisk side gait facing right (+X, mirrorable left/right)."""
    reset_pose(arm_obj)
    phase = (math.tau * frame_idx) / total
    s = math.sin(phase)
    c = math.cos(phase)
    bob = abs(math.sin(phase)) * 0.065 - 0.015
    lag = math.sin(phase - 0.7)

    set_bone(arm_obj, "root", rot_deg=(0.0, 82.0, 0.0))
    set_bone(arm_obj, "pelvis", rot_deg=(5.0, 8.0 * s, 3.0 * s), loc=(0.0, 0.0, bob))
    set_bone(arm_obj, "spine", rot_deg=(8.0 + 2.0 * abs(c), -10.0 * s, -2.0 * s))
    set_bone(arm_obj, "backpack", rot_deg=(-4.0 + 5.0 * abs(lag), 0.0, 4.0 * lag), loc=(0.0, 0.0, 0.018 * lag))
    set_bone(arm_obj, "head", rot_deg=(-6.0 + 3.0 * math.cos(2 * phase), 5.0 * s, 0.0))
    set_bone(arm_obj, "antenna", rot_deg=(-10.0 - 9.0 * lag, 0.0, 6.0 * s))

    # Right leg (phase) & Left leg (phase + pi)
    for tag, ph in (("R", phase), ("L", phase + math.pi)):
        stride = math.sin(ph)  # +1 forward, -1 backward
        lift = max(0.0, math.cos(ph))  # knee lift during passing forward
        push = max(0.0, -math.cos(ph))

        thigh_x = -38.0 * stride - 12.0 * lift
        shin_x = 12.0 + 48.0 * lift + 18.0 * push
        foot_x = -8.0 * stride - 16.0 * lift + 18.0 * push

        set_bone(arm_obj, f"thigh_{tag}", rot_deg=(thigh_x, 0.0, 0.0))
        set_bone(arm_obj, f"shin_{tag}", rot_deg=(shin_x, 0.0, 0.0))
        set_bone(arm_obj, f"foot_{tag}", rot_deg=(foot_x, 0.0, 0.0))

    # Opposite arm swing: R arm swings with L leg (opposite R leg)
    arm_r_swing = -s  # forward when R leg is back
    set_bone(arm_obj, "upper_arm_R", rot_deg=(-26.0 * arm_r_swing + 8.0, 0.0, -12.0))
    set_bone(arm_obj, "forearm_R", rot_deg=(-48.0 - 10.0 * max(0.0, arm_r_swing), 0.0, 0.0))
    set_bone(arm_obj, "emitter", rot_deg=(24.0 + 8.0 * arm_r_swing, 0.0, 0.0))

    arm_l_swing = s
    set_bone(arm_obj, "upper_arm_L", rot_deg=(-36.0 * arm_l_swing, 0.0, 14.0))
    set_bone(arm_obj, "forearm_L", rot_deg=(-28.0 - 18.0 * max(0.0, arm_l_swing), 0.0, 0.0))


def pose_walk_into_z(arm_obj: bpy.types.Object, frame_idx: int, total: int = 8) -> None:
    """8-frame back-facing depth walk (W key): unmistakable movement away into the Z axis!"""
    reset_pose(arm_obj)
    phase = (math.tau * frame_idx) / total
    s = math.sin(phase)
    c = math.cos(phase)
    bob = abs(math.sin(phase)) * 0.075 - 0.015
    sway_x = 0.055 * s
    lag = math.sin(phase - 0.85)

    # Back directly toward camera (rot_y = 180 deg)
    set_bone(arm_obj, "root", rot_deg=(0.0, 180.0, 0.0))
    # Clear hip sway, Z-twist, and forward lean into depth
    set_bone(arm_obj, "pelvis", rot_deg=(7.0, 14.0 * s, 6.5 * s), loc=(sway_x, 0.0, bob))
    set_bone(arm_obj, "spine", rot_deg=(9.0 + 3.0 * abs(c), -16.0 * s, -4.5 * s))
    # Prominent backpack secondary sway & tilt (player sees the backpack front-and-center!)
    set_bone(arm_obj, "backpack", rot_deg=(-4.0 + 6.0 * abs(lag), -5.0 * lag, 9.0 * lag), loc=(0.0, 0.0, 0.025 * lag))
    set_bone(arm_obj, "head", rot_deg=(-5.0 + 3.5 * math.cos(2 * phase), 7.0 * s, -3.0 * s))
    set_bone(arm_obj, "antenna", rot_deg=(-14.0 - 10.0 * lag, 0.0, 14.0 * lag))

    # Pronounced depth leg stride + dramatic sole reveal when pushing off toward camera!
    for sx, tag, ph in ((-1.0, "R", phase), (1.0, "L", phase + math.pi)):
        stride = math.sin(ph)  # +1 stepping deep into Z, -1 pushing off toward camera
        lift = max(0.0, -math.cos(ph))  # boot lifts HIGH backward toward camera showing sole!
        step_lift = max(0.0, math.cos(ph))

        thigh_x = -36.0 * stride - 10.0 * step_lift
        shin_x = 10.0 + 68.0 * lift + 24.0 * step_lift
        foot_x = -10.0 * stride + 28.0 * lift  # tilts sole clearly toward camera!
        # Slight outward stance keeps both legs cleanly separated in back silhouette
        set_bone(arm_obj, f"thigh_{tag}", rot_deg=(thigh_x, 0.0, sx * 5.0))
        set_bone(arm_obj, f"shin_{tag}", rot_deg=(shin_x, 0.0, 0.0))
        set_bone(arm_obj, f"foot_{tag}", rot_deg=(foot_x, 0.0, 0.0))

    # Bold pumping arm swing angled slightly outward so both arms pop outside backpack silhouette!
    arm_r_swing = -s
    set_bone(arm_obj, "upper_arm_R", rot_deg=(-40.0 * arm_r_swing + 6.0, 0.0, -18.0 - 5.0 * abs(arm_r_swing)))
    set_bone(arm_obj, "forearm_R", rot_deg=(-38.0 - 22.0 * max(0.0, arm_r_swing), 0.0, 0.0))
    set_bone(arm_obj, "emitter", rot_deg=(20.0, 0.0, -10.0))

    arm_l_swing = s
    set_bone(arm_obj, "upper_arm_L", rot_deg=(-44.0 * arm_l_swing + 4.0, 0.0, 18.0 + 5.0 * abs(arm_l_swing)))
    set_bone(arm_obj, "forearm_L", rot_deg=(-32.0 - 26.0 * max(0.0, arm_l_swing), 0.0, 0.0))


def pose_walk_out_z(arm_obj: bpy.types.Object, frame_idx: int, total: int = 8) -> None:
    """8-frame front-facing depth walk (S key): unmistakable stride walking out toward player!"""
    reset_pose(arm_obj)
    phase = (math.tau * frame_idx) / total
    s = math.sin(phase)
    c = math.cos(phase)
    bob = abs(math.sin(phase)) * 0.075 - 0.015
    sway_x = -0.055 * s
    lag = math.sin(phase - 0.8)

    # Facing directly toward camera (rot_y = 0 deg)
    set_bone(arm_obj, "root", rot_deg=(0.0, 0.0, 0.0))
    set_bone(arm_obj, "pelvis", rot_deg=(5.0, 14.0 * s, -6.0 * s), loc=(sway_x, 0.0, bob))
    set_bone(arm_obj, "spine", rot_deg=(7.0 + 2.5 * abs(c), -16.0 * s, 4.5 * s))
    set_bone(arm_obj, "backpack", rot_deg=(-3.0 + 5.0 * abs(lag), 0.0, -7.0 * lag), loc=(0.0, 0.0, 0.02 * lag))
    set_bone(arm_obj, "head", rot_deg=(-4.0 + 3.5 * math.cos(2 * phase), 7.0 * s, 3.0 * s))
    set_bone(arm_obj, "antenna", rot_deg=(-10.0 - 8.0 * lag, 0.0, -12.0 * lag))

    # Forward-approaching knee drive & boot plant toward viewer!
    for sx, tag, ph in ((-1.0, "R", phase), (1.0, "L", phase + math.pi)):
        stride = math.sin(ph)  # +1 stepping forward toward camera, -1 trailing behind
        knee_lift = max(0.0, math.cos(ph))  # high knee raise toward camera on passing!
        push = max(0.0, -math.cos(ph))

        thigh_x = -42.0 * stride - 22.0 * knee_lift
        shin_x = 12.0 + 58.0 * knee_lift + 22.0 * push
        foot_x = -12.0 * stride - 16.0 * knee_lift + 18.0 * push
        set_bone(arm_obj, f"thigh_{tag}", rot_deg=(thigh_x, 0.0, sx * 5.0))
        set_bone(arm_obj, f"shin_{tag}", rot_deg=(shin_x, 0.0, 0.0))
        set_bone(arm_obj, f"foot_{tag}", rot_deg=(foot_x, 0.0, 0.0))

    # Clear opposite arm swing (emitter swings toward viewer on alternating stride!)
    arm_r_swing = -s
    set_bone(arm_obj, "upper_arm_R", rot_deg=(-38.0 * arm_r_swing + 6.0, 0.0, -17.0 - 4.0 * abs(arm_r_swing)))
    set_bone(arm_obj, "forearm_R", rot_deg=(-44.0 - 20.0 * max(0.0, arm_r_swing), 0.0, 0.0))
    set_bone(arm_obj, "emitter", rot_deg=(24.0 + 10.0 * arm_r_swing, 0.0, -6.0))

    arm_l_swing = s
    set_bone(arm_obj, "upper_arm_L", rot_deg=(-44.0 * arm_l_swing + 4.0, 0.0, 17.0 + 4.0 * abs(arm_l_swing)))
    set_bone(arm_obj, "forearm_L", rot_deg=(-34.0 - 24.0 * max(0.0, arm_l_swing), 0.0, 0.0))


def pose_jump_jetpack(arm_obj: bpy.types.Object, frame_idx: int, total: int = 4) -> None:
    """4-frame launch & hovering jetpack flight with animated twin thruster plumes."""
    reset_pose(arm_obj)
    set_bone(arm_obj, "root", rot_deg=(0.0, 82.0, 0.0))

    if frame_idx == 0:
        # Frame 0: Ignition spring-launch (tucked knees, starter flames!)
        set_bone(arm_obj, "pelvis", rot_deg=(12.0, 0.0, 0.0), loc=(0.0, 0.0, 0.04))
        set_bone(arm_obj, "spine", rot_deg=(10.0, -4.0, 0.0))
        set_bone(arm_obj, "backpack", rot_deg=(-6.0, 0.0, 0.0))
        set_bone(arm_obj, "head", rot_deg=(-12.0, 4.0, 0.0))
        set_bone(arm_obj, "antenna", rot_deg=(-16.0, 0.0, 0.0))
        set_bone(arm_obj, "thigh_R", rot_deg=(-46.0, 0.0, -4.0))
        set_bone(arm_obj, "shin_R", rot_deg=(64.0, 0.0, 0.0))
        set_bone(arm_obj, "foot_R", rot_deg=(12.0, 0.0, 0.0))
        set_bone(arm_obj, "thigh_L", rot_deg=(-22.0, 0.0, 4.0))
        set_bone(arm_obj, "shin_L", rot_deg=(48.0, 0.0, 0.0))
        set_bone(arm_obj, "foot_L", rot_deg=(18.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_R", rot_deg=(-8.0, 0.0, -18.0))
        set_bone(arm_obj, "forearm_R", rot_deg=(-52.0, 0.0, 0.0))
        set_bone(arm_obj, "emitter", rot_deg=(18.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_L", rot_deg=(24.0, 0.0, 22.0))
        set_bone(arm_obj, "forearm_L", rot_deg=(-36.0, 0.0, 0.0))
        set_bone(arm_obj, "flame_L", scale=(0.82, 0.65, 0.82))
        set_bone(arm_obj, "flame_R", scale=(0.82, 0.65, 0.82))
    elif frame_idx == 1:
        # Frame 1: Rising thrust!
        set_bone(arm_obj, "pelvis", rot_deg=(14.0, 0.0, 0.0), loc=(0.0, 0.0, 0.16))
        set_bone(arm_obj, "spine", rot_deg=(8.0, -5.0, 0.0))
        set_bone(arm_obj, "backpack", rot_deg=(-8.0, 0.0, 0.0))
        set_bone(arm_obj, "head", rot_deg=(-14.0, 5.0, 0.0))
        set_bone(arm_obj, "antenna", rot_deg=(-24.0, 0.0, 4.0))
        set_bone(arm_obj, "thigh_R", rot_deg=(-38.0, 0.0, -4.0))
        set_bone(arm_obj, "shin_R", rot_deg=(54.0, 0.0, 0.0))
        set_bone(arm_obj, "foot_R", rot_deg=(22.0, 0.0, 0.0))
        set_bone(arm_obj, "thigh_L", rot_deg=(14.0, 0.0, 4.0))
        set_bone(arm_obj, "shin_L", rot_deg=(30.0, 0.0, 0.0))
        set_bone(arm_obj, "foot_L", rot_deg=(26.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_R", rot_deg=(-14.0, 0.0, -22.0))
        set_bone(arm_obj, "forearm_R", rot_deg=(-48.0, 0.0, 0.0))
        set_bone(arm_obj, "emitter", rot_deg=(16.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_L", rot_deg=(18.0, 0.0, 28.0))
        set_bone(arm_obj, "forearm_L", rot_deg=(-32.0, 0.0, 0.0))
        set_bone(arm_obj, "flame_L", scale=(1.05, 1.15, 1.05))
        set_bone(arm_obj, "flame_R", scale=(1.08, 1.22, 1.08))
    elif frame_idx == 2:
        # Frame 2: Peak jetpack hover (brightest twin flames)
        set_bone(arm_obj, "pelvis", rot_deg=(10.0, 0.0, 0.0), loc=(0.0, 0.0, 0.21))
        set_bone(arm_obj, "spine", rot_deg=(6.0, -3.0, 0.0))
        set_bone(arm_obj, "backpack", rot_deg=(-5.0, 0.0, 0.0))
        set_bone(arm_obj, "head", rot_deg=(-10.0, 3.0, 0.0))
        set_bone(arm_obj, "antenna", rot_deg=(-18.0, 0.0, -4.0))
        set_bone(arm_obj, "thigh_R", rot_deg=(-26.0, 0.0, -4.0))
        set_bone(arm_obj, "shin_R", rot_deg=(42.0, 0.0, 0.0))
        set_bone(arm_obj, "foot_R", rot_deg=(28.0, 0.0, 0.0))
        set_bone(arm_obj, "thigh_L", rot_deg=(22.0, 0.0, 4.0))
        set_bone(arm_obj, "shin_L", rot_deg=(26.0, 0.0, 0.0))
        set_bone(arm_obj, "foot_L", rot_deg=(30.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_R", rot_deg=(-18.0, 0.0, -20.0))
        set_bone(arm_obj, "forearm_R", rot_deg=(-42.0, 0.0, 0.0))
        set_bone(arm_obj, "emitter", rot_deg=(14.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_L", rot_deg=(10.0, 0.0, 26.0))
        set_bone(arm_obj, "forearm_L", rot_deg=(-28.0, 0.0, 0.0))
        set_bone(arm_obj, "flame_L", scale=(1.15, 1.32, 1.15))
        set_bone(arm_obj, "flame_R", scale=(1.10, 1.24, 1.10))
    else:
        # Frame 3: Hover sustain drift (alternate flame pulse & subtle leg scissor)
        set_bone(arm_obj, "pelvis", rot_deg=(11.0, 0.0, 0.0), loc=(0.0, 0.0, 0.14))
        set_bone(arm_obj, "spine", rot_deg=(7.0, -4.0, 0.0))
        set_bone(arm_obj, "backpack", rot_deg=(-6.0, 0.0, 0.0))
        set_bone(arm_obj, "head", rot_deg=(-11.0, 4.0, 0.0))
        set_bone(arm_obj, "antenna", rot_deg=(-22.0, 0.0, 3.0))
        set_bone(arm_obj, "thigh_R", rot_deg=(-16.0, 0.0, -4.0))
        set_bone(arm_obj, "shin_R", rot_deg=(34.0, 0.0, 0.0))
        set_bone(arm_obj, "foot_R", rot_deg=(24.0, 0.0, 0.0))
        set_bone(arm_obj, "thigh_L", rot_deg=(6.0, 0.0, 4.0))
        set_bone(arm_obj, "shin_L", rot_deg=(44.0, 0.0, 0.0))
        set_bone(arm_obj, "foot_L", rot_deg=(26.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_R", rot_deg=(-12.0, 0.0, -18.0))
        set_bone(arm_obj, "forearm_R", rot_deg=(-46.0, 0.0, 0.0))
        set_bone(arm_obj, "emitter", rot_deg=(16.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_L", rot_deg=(20.0, 0.0, 24.0))
        set_bone(arm_obj, "forearm_L", rot_deg=(-34.0, 0.0, 0.0))
        set_bone(arm_obj, "flame_L", scale=(0.96, 1.00, 0.96))
        set_bone(arm_obj, "flame_R", scale=(1.04, 1.12, 1.04))


def pose_aim_fire(arm_obj: bpy.types.Object, frame_idx: int, total: int = 4) -> None:
    """4-frame raise-aim-charge-fire-recoil pose with sampling emitter."""
    reset_pose(arm_obj)
    set_bone(arm_obj, "root", rot_deg=(0.0, 82.0, 0.0))

    # Planted sturdy wide stance across all 4 frames
    set_bone(arm_obj, "thigh_R", rot_deg=(-20.0, 0.0, -4.0))
    set_bone(arm_obj, "shin_R", rot_deg=(22.0, 0.0, 0.0))
    set_bone(arm_obj, "foot_R", rot_deg=(-2.0, 0.0, 0.0))
    set_bone(arm_obj, "thigh_L", rot_deg=(24.0, 0.0, 4.0))
    set_bone(arm_obj, "shin_L", rot_deg=(10.0, 0.0, 0.0))
    set_bone(arm_obj, "foot_L", rot_deg=(-34.0, 0.0, 0.0))

    if frame_idx == 0:
        # Frame 0: Raising emitter to aim
        set_bone(arm_obj, "pelvis", rot_deg=(4.0, 8.0, 0.0), loc=(-0.05, 0.0, -0.02))
        set_bone(arm_obj, "spine", rot_deg=(6.0, -8.0, 0.0))
        set_bone(arm_obj, "head", rot_deg=(-4.0, 8.0, 0.0))
        set_bone(arm_obj, "upper_arm_R", rot_deg=(-48.0, 0.0, -10.0))
        set_bone(arm_obj, "forearm_R", rot_deg=(-24.0, 0.0, 0.0))
        set_bone(arm_obj, "emitter", rot_deg=(58.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_L", rot_deg=(-36.0, -20.0, 12.0))
        set_bone(arm_obj, "forearm_L", rot_deg=(-42.0, 0.0, 0.0))
        set_bone(arm_obj, "muzzle_fx", scale=(0.0, 0.0, 0.0))
    elif frame_idx == 1:
        # Frame 1: Full aim & glowing charge orb at nozzle!
        set_bone(arm_obj, "pelvis", rot_deg=(6.0, 10.0, 0.0), loc=(-0.08, 0.0, -0.025))
        set_bone(arm_obj, "spine", rot_deg=(9.0, -12.0, 0.0))
        set_bone(arm_obj, "head", rot_deg=(-6.0, 10.0, 0.0))
        set_bone(arm_obj, "antenna", rot_deg=(-10.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_R", rot_deg=(-72.0, 0.0, -8.0))
        set_bone(arm_obj, "forearm_R", rot_deg=(-14.0, 0.0, 0.0))
        set_bone(arm_obj, "emitter", rot_deg=(76.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_L", rot_deg=(-58.0, -28.0, 6.0))
        set_bone(arm_obj, "forearm_L", rot_deg=(-36.0, 0.0, 0.0))
        set_bone(arm_obj, "muzzle_fx", scale=(0.48, 0.48, 0.38))
    elif frame_idx == 2:
        # Frame 2: FIRE! Crisp recoil + bright cyan-gold vortex blast!
        set_bone(arm_obj, "pelvis", rot_deg=(0.0, 6.0, 0.0), loc=(-0.12, 0.03, -0.02))
        set_bone(arm_obj, "spine", rot_deg=(-5.0, -6.0, 0.0))
        set_bone(arm_obj, "backpack", rot_deg=(8.0, 0.0, 0.0))
        set_bone(arm_obj, "head", rot_deg=(5.0, 6.0, 0.0))
        set_bone(arm_obj, "antenna", rot_deg=(16.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_R", rot_deg=(-82.0, 0.0, -10.0))
        set_bone(arm_obj, "forearm_R", rot_deg=(-18.0, 0.0, 0.0))
        set_bone(arm_obj, "emitter", rot_deg=(90.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_L", rot_deg=(-66.0, -24.0, 8.0))
        set_bone(arm_obj, "forearm_L", rot_deg=(-34.0, 0.0, 0.0))
        set_bone(arm_obj, "muzzle_fx", scale=(1.05, 1.05, 1.15))
    else:
        # Frame 3: Follow-through / recovery with residual glow
        set_bone(arm_obj, "pelvis", rot_deg=(4.0, 8.0, 0.0), loc=(-0.08, 0.01, -0.02))
        set_bone(arm_obj, "spine", rot_deg=(5.0, -10.0, 0.0))
        set_bone(arm_obj, "backpack", rot_deg=(-2.0, 0.0, 0.0))
        set_bone(arm_obj, "head", rot_deg=(-3.0, 8.0, 0.0))
        set_bone(arm_obj, "antenna", rot_deg=(-6.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_R", rot_deg=(-68.0, 0.0, -8.0))
        set_bone(arm_obj, "forearm_R", rot_deg=(-16.0, 0.0, 0.0))
        set_bone(arm_obj, "emitter", rot_deg=(74.0, 0.0, 0.0))
        set_bone(arm_obj, "upper_arm_L", rot_deg=(-54.0, -24.0, 8.0))
        set_bone(arm_obj, "forearm_L", rot_deg=(-36.0, 0.0, 0.0))
        set_bone(arm_obj, "muzzle_fx", scale=(0.30, 0.30, 0.25))


ASTRONAUT_ANIMATIONS = [
    ("idle_side", 4, 6, True, True, pose_idle_side),
    ("walk_side", 8, 12, True, True, pose_walk_side),
    ("walk_into_z", 8, 12, True, False, pose_walk_into_z),
    ("walk_out_z", 8, 12, True, False, pose_walk_out_z),
    ("jump_jetpack", 4, 10, True, True, pose_jump_jetpack),
    ("aim_fire", 4, 10, False, True, pose_aim_fire),
]
