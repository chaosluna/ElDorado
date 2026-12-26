"""Procedural 3D Retro Brass, Wood-Grain & Glass Canopy Explorer Ship ('黄金乡号') for ElDorado 2.0."""

from __future__ import annotations

import math

import bpy

import materials as M
import scene_utils as SU


def build_explorer_ship() -> bpy.types.Object:
    """Build an exquisite Hearthian-inspired retro wood, riveted brass & cyan glass exploration vessel."""
    mats = {
        "wood": M.make_warm_wood("ShipWood"),
        "brass": M.make_aged_brass("ShipBrass"),
        "copper": M.make_copper("ShipCopper"),
        "iron": M.make_dark_iron("ShipIron"),
        "ivory": M.make_ivory_armor("ShipIvoryStripe"),
        "terracotta": M.make_terracotta_accent("ShipRedStripe"),
        "glass": M.make_canopy_glass("ShipCanopyGlass"),
        "amber": M.make_emissive("ShipAmberGlow", (1.0, 0.56, 0.10, 1.0), strength=3.2),
        "cyan": M.make_emissive("ShipCyanGlow", (0.06, 0.86, 1.0, 1.0), strength=3.0),
    }

    root = bpy.data.objects.new("ExplorerShipRoot", None)
    bpy.context.scene.collection.objects.link(root)

    def add(obj: bpy.types.Object) -> bpy.types.Object:
        obj.parent = root
        return obj

    # ------------------------------------------------------------------
    # 1. Main Wooden-Plank Octagonal/Rounded Cabin Hull (Z = 0.72 .. 2.38)
    # ------------------------------------------------------------------
    # Lower wood hull drum
    add(
        SU.make_cylinder(
            "HullLowerWood",
            radius1=0.92,
            radius2=1.08,
            depth=0.82,
            segments=12,
            location=(0.0, 0.0, 1.18),
            bevel=0.055,
            mat=mats["wood"],
        )
    )
    # Upper tapered wooden dome-deck
    add(
        SU.make_cylinder(
            "HullUpperWood",
            radius1=1.08,
            radius2=0.72,
            depth=0.72,
            segments=12,
            location=(0.0, 0.0, 1.92),
            bevel=0.055,
            mat=mats["wood"],
        )
    )
    # Cozy rounded wooden/brass cupola roof cap
    add(SU.make_uv_sphere("HullRoofCap", 0.72, location=(0.0, 0.0, 2.24), scale=(1.0, 1.0, 0.44), mat=mats["wood"]))

    # Painted warm ivory & terracotta expedition livery bands around the wooden hull (tucked slightly inside canopy dome)
    add(SU.make_cylinder("HullIvoryStripe", 1.085, 1.085, depth=0.14, segments=24, location=(0.0, 0.04, 1.56), bevel=0.015, mat=mats["ivory"]))
    add(SU.make_cylinder("HullRedStripe", 1.095, 1.095, depth=0.055, segments=24, location=(0.0, 0.04, 1.56), bevel=0.008, mat=mats["terracotta"]))

    # Heavy riveted aged-brass exo-frame hoops & vertical ribs!
    for z_ring, r_ring, thick in ((0.80, 0.93, 0.048), (1.46, 1.09, 0.042), (1.66, 1.08, 0.042), (2.26, 0.73, 0.046)):
        add(SU.make_torus(f"BrassHoop_{z_ring:.2f}", r_ring, thick, major_segments=36, location=(0.0, 0.0, z_ring), mat=mats["brass"]))

    # 8 vertical curved brass hull ribs + decorative rivets
    for i in range(8):
        ang = (math.tau * i) / 8.0 + math.pi / 8.0
        ca, sa = math.cos(ang), math.sin(ang)
        pts = [
            (ca * 0.92, sa * 0.92, 0.80),
            (ca * 1.10, sa * 1.10, 1.55),
            (ca * 0.96, sa * 0.96, 1.94),
            (ca * 0.72, sa * 0.72, 2.28),
        ]
        add(SU.make_tube_along_points(f"BrassRib_{i}", pts, 0.036, segments=10, mat=mats["brass"]))
        # Brass rivets along belt
        add(SU.make_uv_sphere(f"BrassRivet_{i}", 0.034, location=(ca * 1.12, sa * 1.12, 1.46), mat=mats["brass"]))

    # ------------------------------------------------------------------
    # 2. Panoramic Glass Cockpit Canopy & Warm Illuminated Interior!
    # ------------------------------------------------------------------
    # Recessed dark cockpit interior bay + warm glowing instrument console & pilot seat (cleanly forward of hull wall!)
    add(SU.make_uv_sphere("CockpitBackBay", 0.58, location=(0.0, -0.78, 1.66), scale=(1.02, 0.58, 0.88), mat=mats["iron"]))
    add(SU.make_box("CockpitConsole", (0.56, 0.24, 0.18), location=(0.0, -1.04, 1.48), rotation=(math.radians(18.0), 0.0, 0.0), bevel=0.03, mat=mats["brass"]))
    add(SU.make_box("CockpitScreenMain", (0.30, 0.05, 0.12), location=(0.0, -1.10, 1.56), rotation=(math.radians(-22.0), 0.0, 0.0), bevel=0.01, mat=mats["amber"]))
    add(SU.make_uv_sphere("CockpitDialL", 0.058, location=(-0.22, -1.08, 1.54), mat=mats["cyan"]))
    add(SU.make_uv_sphere("CockpitDialR", 0.058, location=(0.22, -1.08, 1.54), mat=mats["amber"]))
    # Cozy warm pilot seat headrest visible through glass
    add(SU.make_box("PilotHeadrest", (0.28, 0.14, 0.30), location=(0.0, -0.82, 1.72), bevel=0.04, mat=mats["terracotta"]))

    # Translucent cyan-tinted hemispherical glass canopy dome
    add(
        SU.make_uv_sphere(
            "CockpitGlassDome",
            0.66,
            location=(0.0, -0.84, 1.66),
            scale=(1.02, 0.84, 0.90),
            segments=36,
            rings=24,
            mat=mats["glass"],
        )
    )
    # Heavy brass canopy collar & curved mullion bars
    add(
        SU.make_torus(
            "CanopyBrassFrame",
            0.64,
            0.055,
            major_segments=36,
            location=(0.0, -0.80, 1.66),
            rotation=(math.radians(82.0), 0.0, 0.0),
            scale=(1.02, 0.92, 1.0),
            mat=mats["brass"],
        )
    )
    # Cross mullion arches over the canopy glass
    add(
        SU.make_torus(
            "CanopyMullionV",
            0.59,
            0.024,
            location=(0.0, -0.84, 1.66),
            rotation=(0.0, math.radians(90.0), 0.0),
            scale=(0.90, 0.96, 1.0),
            arc_radians=math.pi,
            mat=mats["brass"],
        )
    )
    add(
        SU.make_torus(
            "CanopyMullionH",
            0.64,
            0.024,
            location=(0.0, -0.84, 1.72),
            rotation=(math.radians(8.0), 0.0, math.radians(180.0)),
            scale=(1.04, 0.86, 1.0),
            arc_radians=math.pi,
            mat=mats["brass"],
        )
    )

    # Round brass side porthole window on the flanks!
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        add(
            SU.make_torus(
                f"SidePortholeRim_{tag}",
                0.24,
                0.038,
                location=(sx * 1.02, -0.10, 1.68),
                rotation=(0.0, sx * math.radians(90.0), 0.0),
                mat=mats["brass"],
            )
        )
        add(
            SU.make_uv_sphere(
                f"SidePortholeGlow_{tag}",
                0.21,
                location=(sx * 0.99, -0.10, 1.68),
                scale=(0.35, 1.0, 1.0),
                mat=mats["amber"],
            )
        )

    # ------------------------------------------------------------------
    # 3. Twin Flank Thruster Pods, Main Engine Bell & Copper Fuel Tanks
    # ------------------------------------------------------------------
    # Bottom central iron bulkhead & main brass rocket bell
    add(SU.make_cylinder("BottomBulkhead", 0.78, 0.88, depth=0.22, location=(0.0, 0.0, 0.72), bevel=0.02, mat=mats["iron"]))
    add(SU.make_cylinder("MainEngineBell", 0.44, 0.24, depth=0.42, location=(0.0, 0.0, 0.44), bevel=0.015, mat=mats["brass"]))
    add(SU.make_torus("MainEngineLip", 0.44, 0.032, location=(0.0, 0.0, 0.24), mat=mats["copper"]))
    add(SU.make_uv_sphere("MainEngineCore", 0.24, location=(0.0, 0.0, 0.34), mat=mats["cyan"]))

    # Twin outboard gimbal thruster pods & strapped ivory oxygen/fuel tanks!
    for sx, tag in ((1.0, "L"), (-1.0, "R")):
        # Strut arm connecting hull to thruster pod
        add(SU.make_box(f"PodStrut_{tag}", (0.42, 0.24, 0.20), location=(sx * 1.12, 0.12, 1.08), bevel=0.03, mat=mats["iron"]))
        # Spherical brass gimbal housing
        add(SU.make_uv_sphere(f"PodHousing_{tag}", 0.28, location=(sx * 1.32, 0.12, 1.12), mat=mats["brass"]))
        # Flared outboard thruster bell angled slightly outward
        add(
            SU.make_cylinder(
                f"SideThrusterBell_{tag}",
                radius1=0.30,
                radius2=0.14,
                depth=0.44,
                location=(sx * 1.38, 0.14, 0.76),
                rotation=(0.0, sx * math.radians(-12.0), 0.0),
                bevel=0.014,
                mat=mats["brass"],
            )
        )
        add(
            SU.make_torus(
                f"SideThrusterLip_{tag}",
                0.30,
                0.026,
                location=(sx * 1.43, 0.14, 0.56),
                rotation=(0.0, sx * math.radians(-12.0), 0.0),
                mat=mats["copper"],
            )
        )
        add(SU.make_uv_sphere(f"SideThrusterGlow_{tag}", 0.16, location=(sx * 1.40, 0.14, 0.65), mat=mats["cyan"]))

        # Cream-ivory pressurized fuel tank strapped above the thruster pod
        add(SU.make_capsule(f"FuelTank_{tag}", (sx * 1.18, 0.36, 1.24), (sx * 1.10, 0.36, 1.84), 0.19, 0.18, mat=mats["ivory"]))
        add(SU.make_torus(f"FuelTankBandA_{tag}", 0.195, 0.022, location=(sx * 1.16, 0.36, 1.38), mat=mats["brass"]))
        add(SU.make_torus(f"FuelTankBandB_{tag}", 0.19, 0.022, location=(sx * 1.12, 0.36, 1.70), mat=mats["brass"]))

        # Coiled copper fuel pipe linking tank to engine pod
        pipe_pts = [
            (sx * 1.14, 0.36, 1.88),
            (sx * 1.00, 0.42, 2.02),
            (sx * 0.76, 0.48, 2.02),
        ]
        add(SU.make_tube_along_points(f"CopperPipe_{tag}", pipe_pts, 0.034, segments=10, mat=mats["copper"]))

    # ------------------------------------------------------------------
    # 4. Three Splayed Brass-and-Iron Landing Legs (touching Z = 0.00!)
    # ------------------------------------------------------------------
    for idx, deg in enumerate((-55.0, 55.0, 180.0)):
        rad = math.radians(deg)
        ca, sa = math.cos(rad), math.sin(rad)
        hip = (ca * 0.84, sa * 0.84, 0.88)
        knee = (ca * 1.26, sa * 1.26, 0.52)
        foot = (ca * 1.44, sa * 1.44, 0.06)

        add(SU.make_capsule(f"LegUpper_{idx}", hip, knee, 0.064, 0.056, mat=mats["iron"]))
        add(SU.make_capsule(f"LegLower_{idx}", knee, foot, 0.056, 0.048, mat=mats["brass"]))
        # Hydraulic shock brace
        add(SU.make_capsule(f"LegBrace_{idx}", (ca * 0.74, sa * 0.74, 0.66), knee, 0.036, mat=mats["copper"]))
        add(SU.make_uv_sphere(f"LegJoint_{idx}", 0.082, location=knee, mat=mats["brass"]))
        # Wide circular brass landing footpad resting cleanly on Z = 0.00
        add(SU.make_cylinder(f"LegPad_{idx}", 0.24, 0.16, depth=0.08, location=(foot[0], foot[1], 0.04), bevel=0.014, mat=mats["brass"]))
        add(SU.make_cylinder(f"LegPadRim_{idx}", 0.25, 0.25, depth=0.03, location=(foot[0], foot[1], 0.015), mat=mats["iron"]))

    # ------------------------------------------------------------------
    # 5. Roof Antenna Dish, Expedition Lantern Mast & Side Wooden Ladder
    # ------------------------------------------------------------------
    # Mast & warm glowing navigation beacon
    add(SU.make_capsule("RoofMast", (0.0, 0.0, 2.48), (0.0, 0.0, 2.94), 0.036, 0.024, mat=mats["brass"]))
    add(SU.make_torus("RoofMastRing", 0.11, 0.018, location=(0.0, 0.0, 2.74), mat=mats["copper"]))
    add(SU.make_uv_sphere("RoofBeaconGlow", 0.105, location=(0.0, 0.0, 2.98), mat=mats["amber"]))
    add(SU.make_torus("RoofBeaconCage", 0.125, 0.016, location=(0.0, 0.0, 2.98), rotation=(math.radians(90.0), 0.0, 0.0), mat=mats["brass"]))

    # Retro brass parabolic dish on roof-left
    add(SU.make_capsule("DishStalk", (-0.42, 0.16, 2.34), (-0.54, 0.20, 2.66), 0.03, mat=mats["iron"]))
    add(
        SU.make_cylinder(
            "DishBowl",
            radius1=0.28,
            radius2=0.06,
            depth=0.14,
            location=(-0.60, 0.16, 2.74),
            rotation=(math.radians(-42.0), math.radians(-30.0), 0.0),
            bevel=0.012,
            mat=mats["brass"],
        )
    )
    add(SU.make_uv_sphere("DishFeed", 0.045, location=(-0.66, 0.06, 2.82), mat=mats["cyan"]))

    # Small wooden/brass supply crate strapped on opposite roof shoulder
    add(SU.make_box("RoofCrate", (0.36, 0.32, 0.26), location=(0.44, 0.18, 2.42), rotation=(0.0, math.radians(16.0), 0.2), bevel=0.03, mat=mats["wood"]))
    add(SU.make_box("RoofCrateTrim", (0.38, 0.08, 0.28), location=(0.44, 0.18, 2.42), rotation=(0.0, math.radians(16.0), 0.2), bevel=0.01, mat=mats["brass"]))

    return root
