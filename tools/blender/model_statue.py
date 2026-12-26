"""Procedural 3D Ancient Memory Statue ('古代记忆雕像') with glowing runes for ElDorado 2.0."""

from __future__ import annotations

import math

import bpy

import materials as M
import scene_utils as SU


def build_memory_statue() -> bpy.types.Object:
    """Build the mystical carved ancient stone memory statue with luminous cyan-gold runes & floating halo."""
    mats = {
        "stone": M.make_ancient_stone("StatueStone"),
        "stone_dark": M.make_ancient_stone("StatueStoneDark"),
        "brass": M.make_aged_brass("StatueAncientBrass"),
        "rune_cyan": M.make_emissive("StatueRuneCyan", (0.04, 0.88, 1.0, 1.0), strength=3.6),
        "rune_gold": M.make_emissive("StatueRuneGold", (1.0, 0.62, 0.08, 1.0), strength=3.4),
    }

    root = bpy.data.objects.new("MemoryStatueRoot", None)
    bpy.context.scene.collection.objects.link(root)

    def add(obj: bpy.types.Object) -> bpy.types.Object:
        obj.parent = root
        return obj

    # ------------------------------------------------------------------
    # 1. Stepped Ancient Temple Stone Plinth (Z = 0.00 .. 0.54)
    # ------------------------------------------------------------------
    add(SU.make_box("PlinthTier1", (1.28, 1.08, 0.20), location=(0.0, 0.0, 0.10), bevel=0.04, mat=mats["stone"]))
    add(SU.make_box("PlinthTier2", (1.06, 0.90, 0.18), location=(0.0, 0.0, 0.28), bevel=0.036, mat=mats["stone"]))
    add(SU.make_box("PlinthTier3", (0.86, 0.74, 0.16), location=(0.0, 0.0, 0.44), bevel=0.03, mat=mats["stone"]))
    # Glowing cyan rune strip inlaid into plinth tier 2
    add(SU.make_box("PlinthRuneBar", (0.76, 0.04, 0.045), location=(0.0, -0.452, 0.28), bevel=0.008, mat=mats["rune_cyan"]))
    add(SU.make_box("PlinthRuneCenter", (0.14, 0.05, 0.10), location=(0.0, -0.455, 0.28), rotation=(0.0, math.radians(45.0), 0.0), bevel=0.01, mat=mats["rune_gold"]))
    # Ancient brass corner studs on plinth
    for sx in (-1.0, 1.0):
        add(SU.make_box(f"PlinthCorner_{sx}", (0.10, 0.10, 0.16), location=(sx * 0.50, -0.42, 0.28), bevel=0.016, mat=mats["brass"]))

    # ------------------------------------------------------------------
    # 2. Carved Fluted Stone Pedestal / Ceremonial Torso (Z = 0.52 .. 1.46)
    # ------------------------------------------------------------------
    add(
        SU.make_cylinder(
            "TorsoPillar",
            radius1=0.40,
            radius2=0.48,
            depth=0.92,
            segments=8,
            location=(0.0, 0.0, 0.98),
            scale=(1.08, 0.84, 1.0),
            bevel=0.04,
            mat=mats["stone"],
        )
    )
    # Sculpted stone ceremonial collar & broad carved shoulder blocks
    add(SU.make_box("ShoulderMantle", (1.12, 0.62, 0.26), location=(0.0, 0.02, 1.32), bevel=0.06, mat=mats["stone"]))
    add(SU.make_torus("NeckStoneCollar", 0.34, 0.062, major_segments=24, location=(0.0, -0.02, 1.45), scale=(1.1, 0.88, 1.0), mat=mats["brass"]))

    # Glowing carved ancient chest medallion & vertical glyph lines!
    add(SU.make_torus("ChestRuneOuter", 0.21, 0.024, location=(0.0, -0.37, 1.02), rotation=(math.radians(86.0), 0.0, 0.0), mat=mats["rune_cyan"]))
    add(SU.make_torus("ChestRuneInner", 0.11, 0.020, location=(0.0, -0.385, 1.02), rotation=(math.radians(86.0), 0.0, 0.0), mat=mats["rune_gold"]))
    add(SU.make_uv_sphere("ChestRuneCore", 0.055, location=(0.0, -0.39, 1.02), mat=mats["rune_cyan"]))
    # Vertical flanking glyph strokes down chest
    for sx in (-1.0, 1.0):
        add(SU.make_box(f"ChestGlyphV_{sx}", (0.042, 0.04, 0.42), location=(sx * 0.28, -0.35, 0.96), bevel=0.008, mat=mats["rune_cyan"]))
        add(SU.make_box(f"ChestGlyphTick1_{sx}", (0.10, 0.04, 0.036), location=(sx * 0.24, -0.355, 1.12), bevel=0.006, mat=mats["rune_cyan"]))
        add(SU.make_box(f"ChestGlyphTick2_{sx}", (0.10, 0.04, 0.036), location=(sx * 0.24, -0.355, 0.82), bevel=0.006, mat=mats["rune_cyan"]))
        # Shoulder glowing glyph diamonds
        add(
            SU.make_box(
                f"ShoulderRune_{sx}",
                (0.11, 0.05, 0.11),
                location=(sx * 0.42, -0.295, 1.32),
                rotation=(0.0, math.radians(45.0), 0.0),
                bevel=0.012,
                mat=mats["rune_gold"],
            )
        )

    # ------------------------------------------------------------------
    # 3. Iconic Sculpted Ancient Stone Mask / Head (Z = 1.48 .. 2.40)
    # ------------------------------------------------------------------
    # Tall stylized carved stone visage (serene & monumental)
    add(SU.make_uv_sphere("HeadCore", 0.39, location=(0.0, 0.0, 1.92), scale=(0.92, 0.86, 1.24), segments=28, rings=20, mat=mats["stone"]))
    # Chiseled geometric cheek & jaw planes
    add(SU.make_box("JawBlock", (0.48, 0.44, 0.34), location=(0.0, -0.06, 1.66), bevel=0.09, mat=mats["stone"]))
    # Dramatic sculpted brow ridge & nose bridge
    add(SU.make_box("BrowRidge", (0.64, 0.24, 0.13), location=(0.0, -0.26, 2.08), bevel=0.035, mat=mats["stone"]))
    add(SU.make_box("NoseBridge", (0.11, 0.16, 0.30), location=(0.0, -0.33, 1.90), rotation=(math.radians(-8.0), 0.0, 0.0), bevel=0.028, mat=mats["stone"]))
    # Serene carved chin / mouth line
    add(SU.make_box("MouthLine", (0.22, 0.06, 0.032), location=(0.0, -0.31, 1.66), bevel=0.008, mat=mats["rune_cyan"]))

    # Three luminous meditative eyes (outer pair + mystical third forehead eye — iconic Nomai/ancient vibe!)
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        add(
            SU.make_uv_sphere(
                f"EyeGlow_{tag}",
                0.088,
                location=(sx * 0.155, -0.32, 1.97),
                rotation=(0.0, sx * math.radians(-14.0), sx * math.radians(16.0)),
                scale=(1.25, 0.45, 0.56),
                mat=mats["rune_cyan"],
            )
        )
        # Glowing carved cheek rune lines under eyes
        add(
            SU.make_box(
                f"CheekRune_{tag}",
                (0.14, 0.04, 0.032),
                location=(sx * 0.20, -0.30, 1.80),
                rotation=(0.0, sx * math.radians(20.0), sx * math.radians(24.0)),
                bevel=0.006,
                mat=mats["rune_gold"],
            )
        )
    # Glowing third eye diamond on forehead
    add(
        SU.make_box(
            "ThirdEyeGlow",
            (0.11, 0.06, 0.16),
            location=(0.0, -0.33, 2.22),
            rotation=(0.0, math.radians(45.0), 0.0),
            bevel=0.014,
            mat=mats["rune_gold"],
        )
    )

    # Sweeping symmetrical stone crown / temple horns framing the head!
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        horn_pts = [
            (sx * 0.30, 0.02, 2.02),
            (sx * 0.54, 0.00, 2.18),
            (sx * 0.62, -0.02, 2.48),
            (sx * 0.44, -0.02, 2.74),
            (sx * 0.26, -0.02, 2.86),
        ]
        horn_rads = [0.11, 0.105, 0.09, 0.07, 0.04]
        add(SU.make_tube_along_points(f"StoneHorn_{tag}", horn_pts, horn_rads, segments=12, mat=mats["stone"]))
        # Brass band wrapping each horn
        add(
            SU.make_torus(
                f"HornBrassBand_{tag}",
                0.098,
                0.022,
                location=(sx * 0.61, -0.02, 2.46),
                rotation=(math.radians(90.0), sx * math.radians(22.0), 0.0),
                mat=mats["brass"],
            )
        )
        # Glowing rune bead along horn inner arch
        add(SU.make_uv_sphere(f"HornRuneBead_{tag}", 0.048, location=(sx * 0.50, -0.06, 2.60), mat=mats["rune_cyan"]))

    # ------------------------------------------------------------------
    # 4. Levitating Ancient Brass-and-Rune Halo & Suspended Memory Crystal!
    # ------------------------------------------------------------------
    # Tilted floating brass orrery ring hovering between the stone horns
    add(
        SU.make_torus(
            "FloatingHaloBrass",
            0.34,
            0.028,
            major_segments=36,
            location=(0.0, -0.02, 2.66),
            rotation=(math.radians(68.0), math.radians(14.0), 0.0),
            mat=mats["brass"],
        )
    )
    add(
        SU.make_torus(
            "FloatingHaloRune",
            0.25,
            0.018,
            major_segments=32,
            location=(0.0, -0.02, 2.66),
            rotation=(math.radians(-62.0), math.radians(-18.0), 0.0),
            mat=mats["rune_cyan"],
        )
    )
    # Floating luminous golden-cyan memory crystal octahedron at center of halo!
    add(
        SU.make_cylinder(
            "CrystalTop",
            radius1=0.125,
            radius2=0.005,
            depth=0.22,
            segments=6,
            location=(0.0, -0.02, 2.77),
            mat=mats["rune_gold"],
            smooth=False,
        )
    )
    add(
        SU.make_cylinder(
            "CrystalBot",
            radius1=0.005,
            radius2=0.125,
            depth=0.22,
            segments=6,
            location=(0.0, -0.02, 2.55),
            mat=mats["rune_cyan"],
            smooth=False,
        )
    )

    return root
