#!/usr/bin/env python3
"""
ElDorado 2.0 — Blender 5.2 3D UI Props & Miniature Planets Generator
====================================================================
Generates 11 release-grade transparent-background 3D WebP assets:
  - 4 Miniature 3D Planets (256x256, <= 40 KB)
  - 4 Ancient Star-Kin Breaking-Seal 3D Medallions (128x128, <= 25 KB)
  - 3 Core Upgrade Collectible 3D Icons (128x128, <= 25 KB)
Plus:
  - public/assets/props/props_manifest.json
  - Out-of-repo review workbench outputs: individual .glb models, combined .blend,
    high-res PNG previews, and contact_sheet.png on a dark-gray checkerboard.

Usage (inside Blender 5.2):
  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --python tools/blender/gen_ui_props.py

Optional flags after `--`:
  --only planet_homeworld,seal_hearth   Render only selected asset IDs
  --samples 96                          Cycles sample count (default: 96)
  --review-dir <path>                   Out-of-repo review directory
  --no-blend                            Skip saving combined .blend
"""

from __future__ import annotations

import argparse
import json
import math
import os
import random
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# Asset Registry (Single Source of Truth)
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parents[2]
PROPS_DIR = REPO_ROOT / "public" / "assets" / "props"
MANIFEST_PATH = PROPS_DIR / "props_manifest.json"
DEFAULT_REVIEW_DIR = Path(
    r"C:\Users\ChaosLuna\AppData\Roaming\orca\chat-scratch"
    r"\2a40a59f0ba6cbd1dfb0f59115c99f2c\eldorado_ui_props_review"
)

ASSET_SPECS: list[dict[str, Any]] = [
    # A. 4 Miniature 3D Planets (256x256, <= 40 KB)
    {
        "id": "planet_homeworld",
        "title": "壁炉星",
        "category": "planet",
        "usage": "星图 HUD、标题页与切星导航 — 壁炉星微缩 3D 球体",
        "width": 256,
        "height": 256,
        "render_scale": 2,
        "max_bytes": 40960,
    },
    {
        "id": "planet_hourglass",
        "title": "沙漏星",
        "category": "planet",
        "usage": "星图 HUD、标题页与切星导航 — 沙漏星微缩 3D 球体",
        "width": 256,
        "height": 256,
        "render_scale": 2,
        "max_bytes": 40960,
    },
    {
        "id": "planet_comet",
        "title": "冰彗星",
        "category": "planet",
        "usage": "星图 HUD、标题页与切星导航 — 冰彗星微缩 3D 球体",
        "width": 256,
        "height": 256,
        "render_scale": 2,
        "max_bytes": 40960,
    },
    {
        "id": "planet_hollow",
        "title": "碎空星",
        "category": "planet",
        "usage": "星图 HUD、标题页与切星导航 — 碎空星微缩 3D 球体",
        "width": 256,
        "height": 256,
        "render_scale": 2,
        "max_bytes": 40960,
    },
    # B. 4 Ancient Star-Kin Breaking-Seal 3D Medallions (128x128, <= 25 KB)
    {
        "id": "seal_hearth",
        "title": "壁炉圣印",
        "category": "seal",
        "usage": "HUD 圣印进度槽 — 壁炉琥珀火炬黄铜徽章",
        "width": 128,
        "height": 128,
        "render_scale": 2,
        "max_bytes": 25600,
    },
    {
        "id": "seal_hourglass",
        "title": "沙漏圣印",
        "category": "seal",
        "usage": "HUD 圣印进度槽 — 黄金双锥沙漏黄铜徽章",
        "width": 128,
        "height": 128,
        "render_scale": 2,
        "max_bytes": 25600,
    },
    {
        "id": "seal_comet",
        "title": "冰晶圣印",
        "category": "seal",
        "usage": "HUD 圣印进度槽 — 青蓝六角冰晶黄铜徽章",
        "width": 128,
        "height": 128,
        "render_scale": 2,
        "max_bytes": 25600,
    },
    {
        "id": "seal_hollow",
        "title": "奇点圣印",
        "category": "seal",
        "usage": "HUD 圣印进度槽 — 紫金奇点星环黑曜石徽章",
        "width": 128,
        "height": 128,
        "render_scale": 2,
        "max_bytes": 25600,
    },
    # C. 3 Core Upgrade Collectible 3D Icons (128x128, <= 25 KB)
    {
        "id": "item_thruster",
        "title": "黄铜推进核",
        "category": "item",
        "usage": "单循环道具栏 — 黄铜喷气推进核心",
        "width": 128,
        "height": 128,
        "render_scale": 2,
        "max_bytes": 25600,
    },
    {
        "id": "item_fuel_cell",
        "title": "琥珀燃料瓶",
        "category": "item",
        "usage": "单循环道具栏 — 发光琥珀燃料晶瓶",
        "width": 128,
        "height": 128,
        "render_scale": 2,
        "max_bytes": 25600,
    },
    {
        "id": "item_echo_key",
        "title": "共鸣音叉密钥",
        "category": "item",
        "usage": "单循环道具栏 — 古星族共鸣音叉密钥",
        "width": 128,
        "height": 128,
        "render_scale": 2,
        "max_bytes": 25600,
    },
]


# ===========================================================================
# MODE 2: System Python Post-Processor (Pillow WebP + Manifest + Contact Sheet)
# ===========================================================================

def run_postprocess(review_dir: Path, blender_version: str) -> None:
    from PIL import Image, ImageDraw, ImageFont

    renders_dir = review_dir / "renders_png"
    PROPS_DIR.mkdir(parents=True, exist_ok=True)
    review_dir.mkdir(parents=True, exist_ok=True)

    manifest_assets: list[dict[str, Any]] = []
    report_rows: list[dict[str, Any]] = []

    for spec in ASSET_SPECS:
        asset_id = spec["id"]
        png_path = renders_dir / f"{asset_id}.png"
        if not png_path.exists():
            raise FileNotFoundError(f"Missing rendered PNG: {png_path}")

        target_w = spec["width"]
        target_h = spec["height"]
        max_bytes = spec["max_bytes"]
        webp_path = PROPS_DIR / f"{asset_id}.webp"

        img = Image.open(png_path).convert("RGBA")
        if img.size != (target_w, target_h):
            # Premultiplied-alpha safe Lanczos downsample in Pillow 12
            img = img.resize((target_w, target_h), Image.Resampling.LANCZOS)

        # Verify alpha margins (threshold alpha > 12)
        alpha = img.getchannel("A")
        alpha_mask = alpha.point(lambda a: 255 if a > 12 else 0)
        bbox = alpha_mask.getbbox()
        if bbox is None:
            raise RuntimeError(f"Asset {asset_id} rendered completely transparent!")

        left_m = bbox[0] / target_w * 100.0
        top_m = bbox[1] / target_h * 100.0
        right_m = (target_w - bbox[2]) / target_w * 100.0
        bottom_m = (target_h - bbox[3]) / target_h * 100.0
        min_m = min(left_m, top_m, right_m, bottom_m)

        # Adaptive WebP encoding (highest quality <= max_bytes)
        chosen_q = None
        for q in (94, 90, 86, 82, 78, 74, 68, 62, 55, 48, 40):
            img.save(
                webp_path,
                format="WEBP",
                lossless=False,
                quality=q,
                alpha_quality=min(100, q + 6),
                method=6,
            )
            size_b = webp_path.stat().st_size
            if size_b <= max_bytes:
                chosen_q = q
                break

        final_bytes = webp_path.stat().st_size
        if chosen_q is None or final_bytes > max_bytes:
            raise RuntimeError(
                f"{asset_id} exceeded byte budget: {final_bytes} > {max_bytes}"
            )

        # Re-open encoded WebP to strictly validate format, mode, dimensions
        check = Image.open(webp_path)
        assert check.size == (target_w, target_h), f"{asset_id} size mismatch: {check.size}"
        assert "A" in check.getbands(), f"{asset_id} missing alpha band: {check.getbands()}"

        manifest_assets.append(
            {
                "id": asset_id,
                "category": spec["category"],
                "path": f"public/assets/props/{asset_id}.webp",
                "webPath": f"assets/props/{asset_id}.webp",
                "usage": spec["usage"],
                "width": target_w,
                "height": target_h,
                "bytes": final_bytes,
            }
        )
        report_rows.append(
            {
                "spec": spec,
                "webp_path": webp_path,
                "bytes": final_bytes,
                "quality": chosen_q,
                "margins": (left_m, top_m, right_m, bottom_m),
                "min_margin": min_m,
            }
        )
        print(
            f"[OK] {asset_id:18s} {target_w}x{target_h}  "
            f"{final_bytes:6d} B (q={chosen_q:2d}, limit={max_bytes})  "
            f"margins L={left_m:4.1f}% T={top_m:4.1f}% R={right_m:4.1f}% B={bottom_m:4.1f}%"
        )

    # Write public/assets/props/props_manifest.json
    # Includes both `props` (object map expected by tests/assets.test.mjs adaptive hook,
    # with `/assets/props/...` web paths) and `assets` (ordered list with repo + web paths).
    props_map: dict[str, Any] = {}
    for item in manifest_assets:
        props_map[item["id"]] = {
            "id": item["id"],
            "category": item["category"],
            "path": f"/{item['webPath']}",
            "repoPath": item["path"],
            "webPath": item["webPath"],
            "usage": item["usage"],
            "width": item["width"],
            "height": item["height"],
            "bytes": item["bytes"],
        }

    manifest_data = {
        "version": "2.0.0",
        "generator": "tools/blender/gen_ui_props.py",
        "blenderVersion": blender_version,
        "props": props_map,
        "assets": manifest_assets,
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest_data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"[OK] Wrote manifest: {MANIFEST_PATH}")

    # Build Contact Sheet on dark-gray checkerboard (4 cols x 3 rows)
    cell_w, cell_h = 320, 360
    pad = 20
    header_h = 64
    cols, rows = 4, 3
    sheet_w = pad + cols * (cell_w + pad)
    sheet_h = header_h + pad + rows * (cell_h + pad)

    sheet = Image.new("RGB", (sheet_w, sheet_h), (20, 22, 28))
    draw = ImageDraw.Draw(sheet)

    def load_font(size: int):
        for candidate in (
            r"C:\Windows\Fonts\msyhbd.ttc",
            r"C:\Windows\Fonts\msyh.ttc",
            r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\arial.ttf",
        ):
            if os.path.exists(candidate):
                try:
                    return ImageFont.truetype(candidate, size)
                except Exception:
                    pass
        return ImageFont.load_default()

    font_title = load_font(22)
    font_label = load_font(15)
    font_sub = load_font(13)

    draw.text(
        (pad, 18),
        f"ElDorado 2.0 — 3D UI Props & Miniature Planets (11 Assets) | Blender {blender_version}",
        fill=(242, 220, 170),
        font=font_title,
    )

    def make_checker(w: int, h: int, sq: int = 16) -> Image.Image:
        ck = Image.new("RGB", (w, h), (38, 41, 48))
        d = ImageDraw.Draw(ck)
        for y in range(0, h, sq):
            for x in range(0, w, sq):
                if ((x // sq) + (y // sq)) % 2 == 1:
                    d.rectangle([x, y, x + sq - 1, y + sq - 1], fill=(54, 58, 68))
        return ck

    checker_256 = make_checker(256, 256, 16)

    for idx, row in enumerate(report_rows):
        spec = row["spec"]
        c = idx % cols
        r = idx // cols
        x0 = pad + c * (cell_w + pad)
        y0 = header_h + pad + r * (cell_h + pad)

        # Card background & border
        draw.rounded_rectangle(
            [x0, y0, x0 + cell_w, y0 + cell_h],
            radius=10,
            fill=(30, 33, 42),
            outline=(86, 74, 54),
            width=2,
        )

        # Checker preview box (256x256 centered)
        px = x0 + (cell_w - 256) // 2
        py = y0 + 16
        tile = checker_256.copy().convert("RGBA")

        # Paste actual final WebP scaled nicely for visual inspection
        webp_img = Image.open(row["webp_path"]).convert("RGBA")
        if webp_img.size != (256, 256):
            # Display 128x128 icons at 2x (256x256) with crisp Lanczos so details are clear,
            # and also draw a tiny 1:1 badge in the corner
            disp = webp_img.resize((256, 256), Image.Resampling.NEAREST)
            tile.alpha_composite(disp)
        else:
            tile.alpha_composite(webp_img)

        sheet.paste(tile.convert("RGB"), (px, py))
        draw.rectangle([px, py, px + 255, py + 255], outline=(95, 100, 115), width=1)

        # Labels
        ty = py + 266
        draw.text(
            (x0 + 16, ty),
            f"{spec['id']}  ({spec['title']})",
            fill=(248, 240, 224),
            font=font_label,
        )
        kb = row["bytes"] / 1024.0
        lim_kb = spec["max_bytes"] / 1024.0
        lm, tm, rm, bm = row["margins"]
        draw.text(
            (x0 + 16, ty + 24),
            f"{spec['width']}x{spec['height']}  |  {kb:.1f} / {lim_kb:.0f} KB  |  q={row['quality']}",
            fill=(165, 210, 230),
            font=font_sub,
        )
        draw.text(
            (x0 + 16, ty + 44),
            f"margin L:{lm:.0f}% T:{tm:.0f}% R:{rm:.0f}% B:{bm:.0f}%",
            fill=(160, 175, 165) if row["min_margin"] >= 6.0 else (255, 130, 110),
            font=font_sub,
        )

    # Summary tile in slot 12 (bottom-right)
    sx = pad + 3 * (cell_w + pad)
    sy = header_h + pad + 2 * (cell_h + pad)
    draw.rounded_rectangle(
        [sx, sy, sx + cell_w, sy + cell_h],
        radius=10,
        fill=(25, 28, 36),
        outline=(120, 96, 56),
        width=2,
    )
    total_kb = sum(r["bytes"] for r in report_rows) / 1024.0
    draw.text((sx + 20, sy + 28), "ElDorado 2.0 QA Summary", fill=(245, 205, 120), font=font_label)
    summary_lines = [
        f"Total Assets: {len(report_rows)} / 11",
        f"Total WebP Size: {total_kb:.1f} KB",
        f"Planets (4x): 256x256 <= 40 KB",
        f"Seals   (4x): 128x128 <= 25 KB",
        f"Items   (3x): 128x128 <= 25 KB",
        f"Engine: Cycles OPTIX + OIDN",
        f"Color: AgX Medium High Contrast",
        f"Alpha: Film Transparent RGBA",
        "",
        "1:1 Actual Size Strip (Seals & Items):",
    ]
    for i, line in enumerate(summary_lines):
        draw.text((sx + 20, sy + 64 + i * 22), line, fill=(210, 218, 230), font=font_sub)

    # Draw 1:1 tiny previews (scaled to 48px) of the 7 icons on the summary card
    ix = sx + 20
    iy = sy + 292
    for row in report_rows[4:]:
        icon_ck = make_checker(36, 36, 6).convert("RGBA")
        im = Image.open(row["webp_path"]).convert("RGBA").resize((36, 36), Image.Resampling.LANCZOS)
        icon_ck.alpha_composite(im)
        sheet.paste(icon_ck.convert("RGB"), (ix, iy))
        ix += 41

    contact_path = review_dir / "contact_sheet.png"
    sheet.save(contact_path, format="PNG")
    print(f"[OK] Wrote contact sheet: {contact_path}")


# ===========================================================================
# MODE 1: Blender 5.2 Modeling, Shading, Lighting, Rendering & glTF Export
# ===========================================================================

def run_blender_pipeline(args: argparse.Namespace) -> None:
    import bpy
    import bmesh
    from mathutils import Euler, Matrix, Vector

    review_dir = Path(args.review_dir)
    renders_dir = review_dir / "renders_png"
    glb_dir = review_dir / "glb"
    renders_dir.mkdir(parents=True, exist_ok=True)
    glb_dir.mkdir(parents=True, exist_ok=True)
    PROPS_DIR.mkdir(parents=True, exist_ok=True)

    blender_version = bpy.app.version_string
    print(f"=== ElDorado 2.0 Blender Pipeline | Blender {blender_version} ===")

    # -----------------------------------------------------------------------
    # Locale-safe Node Helpers (Blender 5.2)
    # -----------------------------------------------------------------------

    def get_bsdf_and_out(mat):
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        if bsdf is None:
            bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        if out is None:
            out = nt.nodes.new("ShaderNodeOutputMaterial")
        return nt, bsdf, out

    def new_mat(name: str):
        mat = bpy.data.materials.new(name=name)
        return mat

    def make_brass_mat(
        name: str = "Brass",
        color=(0.86, 0.58, 0.21, 1.0),
        dark_color=(0.48, 0.29, 0.09, 1.0),
        metallic: float = 0.94,
        rough_min: float = 0.16,
        rough_max: float = 0.34,
        bump_strength: float = 0.08,
    ):
        mat = new_mat(name)
        nt, bsdf, out = get_bsdf_and_out(mat)
        texcoord = nt.nodes.new("ShaderNodeTexCoord")
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 14.0
        noise.inputs["Detail"].default_value = 8.0
        noise.inputs["Roughness"].default_value = 0.62

        mix_col = nt.nodes.new("ShaderNodeMix")
        mix_col.data_type = "RGBA"
        mix_col.inputs["A"].default_value = dark_color
        mix_col.inputs["B"].default_value = color

        ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
        ao.samples = 8
        ao.inputs["Distance"].default_value = 0.25

        map_r = nt.nodes.new("ShaderNodeMapRange")
        map_r.inputs["From Min"].default_value = 0.25
        map_r.inputs["From Max"].default_value = 0.78
        map_r.inputs["To Min"].default_value = rough_min
        map_r.inputs["To Max"].default_value = rough_max

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = 0.02

        nt.links.new(texcoord.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(ao.outputs["AO"], mix_col.inputs["Factor"])
        nt.links.new(mix_col.outputs["Result"], bsdf.inputs["Base Color"])
        nt.links.new(noise.outputs["Fac"], map_r.inputs["Value"])
        nt.links.new(map_r.outputs["Result"], bsdf.inputs["Roughness"])
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Coat Weight"].default_value = 0.25
        bsdf.inputs["Coat Roughness"].default_value = 0.14
        return mat

    def make_obsidian_mat(
        name: str = "Obsidian",
        base=(0.045, 0.038, 0.072, 1.0),
        highlight=(0.12, 0.09, 0.19, 1.0),
        rough_min: float = 0.14,
        rough_max: float = 0.34,
        bump_strength: float = 0.18,
    ):
        mat = new_mat(name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        tc = nt.nodes.new("ShaderNodeTexCoord")
        vor = nt.nodes.new("ShaderNodeTexVoronoi")
        vor.feature = "DISTANCE_TO_EDGE"
        vor.inputs["Scale"].default_value = 6.5

        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 10.0
        noise.inputs["Detail"].default_value = 6.0

        mix_c = nt.nodes.new("ShaderNodeMix")
        mix_c.data_type = "RGBA"
        mix_c.inputs["A"].default_value = base
        mix_c.inputs["B"].default_value = highlight

        map_r = nt.nodes.new("ShaderNodeMapRange")
        map_r.inputs["From Min"].default_value = 0.2
        map_r.inputs["From Max"].default_value = 0.8
        map_r.inputs["To Min"].default_value = rough_min
        map_r.inputs["To Max"].default_value = rough_max

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = 0.03

        nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(noise.outputs["Fac"], mix_c.inputs["Factor"])
        nt.links.new(mix_c.outputs["Result"], bsdf.inputs["Base Color"])
        nt.links.new(noise.outputs["Fac"], map_r.inputs["Value"])
        nt.links.new(map_r.outputs["Result"], bsdf.inputs["Roughness"])
        nt.links.new(vor.outputs["Distance"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

        bsdf.inputs["Metallic"].default_value = 0.18
        bsdf.inputs["Specular IOR Level"].default_value = 0.72
        bsdf.inputs["Coat Weight"].default_value = 0.75
        bsdf.inputs["Coat Roughness"].default_value = 0.10
        return mat

    def set_color_ramp(ramp_node, stops: list[tuple[float, tuple[float, float, float, float]]], interpolation: str = "LINEAR"):
        """Safely configure all ColorRamp stops without index-shift bugs."""
        cr = ramp_node.color_ramp
        cr.interpolation = interpolation
        while len(cr.elements) > 2:
            cr.elements.remove(cr.elements[-1])
        cr.elements[0].position = stops[0][0]
        cr.elements[0].color = stops[0][1]
        cr.elements[1].position = stops[-1][0]
        cr.elements[1].color = stops[-1][1]
        for pos, col in stops[1:-1]:
            el = cr.elements.new(pos)
            el.color = col
        return ramp_node

    def make_emission_mat(
        name: str,
        color=(1.0, 0.45, 0.06, 1.0),
        strength: float = 3.2,
        fresnel_core_color=None,
    ):
        """Saturated self-luminous shader using LayerWeight Facing (center=core, rim=outer color).
        Uses low-albedo dark base so studio lights don't blow out emissive hue into white under AgX."""
        mat = new_mat(name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        bsdf.inputs["Base Color"].default_value = (color[0] * 0.12, color[1] * 0.12, color[2] * 0.12, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.25
        bsdf.inputs["Specular IOR Level"].default_value = 0.15
        bsdf.inputs["Emission Strength"].default_value = strength
        if fresnel_core_color is not None:
            lw = nt.nodes.new("ShaderNodeLayerWeight")
            lw.inputs["Blend"].default_value = 0.48
            mix_c = nt.nodes.new("ShaderNodeMix")
            mix_c.data_type = "RGBA"
            mix_c.inputs["A"].default_value = fresnel_core_color
            mix_c.inputs["B"].default_value = color
            nt.links.new(lw.outputs["Facing"], mix_c.inputs["Factor"])
            nt.links.new(mix_c.outputs["Result"], bsdf.inputs["Emission Color"])
        else:
            bsdf.inputs["Emission Color"].default_value = color
        return mat

    def make_crystal_mat(
        name: str,
        base_color=(0.35, 0.88, 1.0, 1.0),
        emit_color=(0.18, 0.78, 1.0, 1.0),
        emit_strength: float = 2.4,
        transmission: float = 0.72,
        roughness: float = 0.08,
    ):
        mat = new_mat(name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        bsdf.inputs["Base Color"].default_value = base_color
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["IOR"].default_value = 1.44
        bsdf.inputs["Transmission Weight"].default_value = transmission
        bsdf.inputs["Coat Weight"].default_value = 0.9
        bsdf.inputs["Coat Roughness"].default_value = 0.04
        bsdf.inputs["Subsurface Weight"].default_value = 0.25

        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.inputs["Blend"].default_value = 0.42
        math_mul = nt.nodes.new("ShaderNodeMath")
        math_mul.operation = "MULTIPLY"
        math_mul.inputs[1].default_value = emit_strength

        nt.links.new(lw.outputs["Facing"], math_mul.inputs[0])
        bsdf.inputs["Emission Color"].default_value = emit_color
        nt.links.new(math_mul.outputs["Value"], bsdf.inputs["Emission Strength"])
        return mat

    def make_glass_mat(name: str = "ClearGlass", tint=(0.92, 0.97, 1.0, 1.0)):
        mat = new_mat(name)
        nt, bsdf, out = get_bsdf_and_out(mat)
        # Architectural thin-walled glass: mixes Transparent + glossy Principled via Fresnel
        # so internal glowing core shines crystal-clear while glass edge catches bright specular!
        transp = nt.nodes.new("ShaderNodeBsdfTransparent")
        transp.inputs["Color"].default_value = tint

        bsdf.inputs["Base Color"].default_value = tint
        bsdf.inputs["Roughness"].default_value = 0.05
        bsdf.inputs["IOR"].default_value = 1.48
        bsdf.inputs["Transmission Weight"].default_value = 0.92
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.03

        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.inputs["Blend"].default_value = 0.35

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.0
        ramp.color_ramp.elements[0].color = (0.22, 0.22, 0.22, 1.0)
        ramp.color_ramp.elements[1].position = 0.82
        ramp.color_ramp.elements[1].color = (0.95, 0.95, 0.95, 1.0)

        mix_s = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], mix_s.inputs["Fac"])
        nt.links.new(transp.outputs["BSDF"], mix_s.inputs[1])
        nt.links.new(bsdf.outputs["BSDF"], mix_s.inputs[2])
        nt.links.new(mix_s.outputs["Shader"], out.inputs["Surface"])
        return mat

    def make_atmosphere_halo_mat(
        name: str,
        color=(0.26, 0.74, 1.0, 1.0),
        strength: float = 2.6,
        inner_start: float = 0.66,
        peak_pos: float = 0.86,
        peak_alpha: float = 0.42,
    ):
        """True camera-ray-only limb aura: 0 alpha across planet center, soft glow strictly at outer limb."""
        mat = new_mat(name)
        nt, _, out = get_bsdf_and_out(mat)
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        transp = nt.nodes.new("ShaderNodeBsdfTransparent")
        emit = nt.nodes.new("ShaderNodeEmission")
        emit.inputs["Color"].default_value = color
        emit.inputs["Strength"].default_value = strength

        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.inputs["Blend"].default_value = 0.5

        # LayerWeight Facing: 0.0 at center facing camera -> 1.0 at grazing outer edge.
        # Keep strictly 0.0 over the entire planet interior so surface contrast stays 100% crisp!
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.0, (0.0, 0.0, 0.0, 1.0)),
                (inner_start, (0.0, 0.0, 0.0, 1.0)),
                (peak_pos, (peak_alpha, peak_alpha, peak_alpha, 1.0)),
                (0.99, (0.0, 0.0, 0.0, 1.0)),
            ],
            interpolation="LINEAR",
        )

        # Gate by Is Camera Ray so the halo NEVER washes out planet shadows or diffuse lighting!
        lp = nt.nodes.new("ShaderNodeLightPath")
        mul_cam = nt.nodes.new("ShaderNodeMath")
        mul_cam.operation = "MULTIPLY"

        mix_s = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], mul_cam.inputs[0])
        nt.links.new(lp.outputs["Is Camera Ray"], mul_cam.inputs[1])
        nt.links.new(mul_cam.outputs["Value"], mix_s.inputs["Fac"])
        nt.links.new(transp.outputs["BSDF"], mix_s.inputs[1])
        nt.links.new(emit.outputs["Emission"], mix_s.inputs[2])
        nt.links.new(mix_s.outputs["Shader"], out.inputs["Surface"])
        return mat

    # -----------------------------------------------------------------------
    # Scene / Geometry Utilities
    # -----------------------------------------------------------------------

    def clear_scene():
        bpy.ops.wm.read_factory_settings(use_empty=True)

    def ensure_collection(name: str):
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
        return col

    def link_obj(obj, col):
        for c in list(obj.users_collection):
            c.objects.unlink(obj)
        col.objects.link(obj)
        return obj

    def create_mesh_obj(name: str, bm: bmesh.types.BMesh, col, mat=None, smooth: bool = True):
        mesh = bpy.data.meshes.new(name)
        bm.normal_update()
        bm.to_mesh(mesh)
        bm.free()
        if smooth:
            mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        obj = bpy.data.objects.new(name, mesh)
        col.objects.link(obj)
        if mat is not None:
            obj.data.materials.append(mat)
        return obj

    def add_bevel(obj, width: float = 0.015, segments: int = 2):
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = width
        mod.segments = segments
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(30)
        return mod

    def add_subsurf(obj, levels: int = 2):
        mod = obj.modifiers.new("Subsurf", "SUBSURF")
        mod.levels = levels
        mod.render_levels = levels
        return mod

    def add_uv_sphere(name, col, radius=1.0, segs=48, rings=24, loc=(0, 0, 0), mat=None, smooth=True):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
        obj = create_mesh_obj(name, bm, col, mat, smooth)
        obj.location = loc
        return obj

    def add_icosphere(name, col, radius=1.0, subdiv=4, loc=(0, 0, 0), mat=None, smooth=True):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius)
        obj = create_mesh_obj(name, bm, col, mat, smooth)
        obj.location = loc
        return obj

    def add_cylinder(
        name, col, r1=0.5, r2=0.5, depth=1.0, segs=32, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, smooth=True
    ):
        bm = bmesh.new()
        bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth
        )
        obj = create_mesh_obj(name, bm, col, mat, smooth)
        obj.location = loc
        obj.rotation_euler = rot
        return obj

    def add_torus(
        name,
        col,
        major_r=1.0,
        minor_r=0.1,
        major_segs=64,
        minor_segs=20,
        loc=(0, 0, 0),
        rot=(0, 0, 0),
        mat=None,
        smooth=True,
    ):
        bm = bmesh.new()
        rings = []
        for i in range(major_segs):
            theta = 2.0 * math.pi * i / major_segs
            ct, st = math.cos(theta), math.sin(theta)
            ring = []
            for j in range(minor_segs):
                phi = 2.0 * math.pi * j / minor_segs
                cp, sp = math.cos(phi), math.sin(phi)
                r = major_r + minor_r * cp
                v = bm.verts.new((r * ct, r * st, minor_r * sp))
                ring.append(v)
            rings.append(ring)
        for i in range(major_segs):
            r0 = rings[i]
            r1 = rings[(i + 1) % major_segs]
            for j in range(minor_segs):
                jn = (j + 1) % minor_segs
                bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
        obj = create_mesh_obj(name, bm, col, mat, smooth)
        obj.location = loc
        obj.rotation_euler = rot
        return obj

    def add_box(name, col, size=(1, 1, 1), loc=(0, 0, 0), rot=(0, 0, 0), mat=None, smooth=False):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x *= size[0]
            v.co.y *= size[1]
            v.co.z *= size[2]
        obj = create_mesh_obj(name, bm, col, mat, smooth)
        obj.location = loc
        obj.rotation_euler = rot
        return obj

    def add_annulus_ring(
        name,
        col,
        inner_r=1.25,
        outer_r=1.95,
        radial_segs=96,
        ring_segs=16,
        wave_amp=0.0,
        loc=(0, 0, 0),
        rot=(0, 0, 0),
        mat=None,
    ):
        bm = bmesh.new()
        uv_layer = bm.loops.layers.uv.new("UVMap")
        grid = []
        for ir in range(ring_segs + 1):
            t = ir / ring_segs
            r = inner_r + (outer_r - inner_r) * t
            ring_verts = []
            for ia in range(radial_segs):
                ang = 2.0 * math.pi * ia / radial_segs
                z = wave_amp * math.sin(ang * 3.0 + t * 4.0) * math.sin(t * math.pi)
                v = bm.verts.new((r * math.cos(ang), r * math.sin(ang), z))
                ring_verts.append(v)
            grid.append(ring_verts)

        for ir in range(ring_segs):
            t0 = ir / ring_segs
            t1 = (ir + 1) / ring_segs
            for ia in range(radial_segs):
                ia_n = (ia + 1) % radial_segs
                u0 = ia / radial_segs
                u1 = (ia + 1) / radial_segs
                f = bm.faces.new(
                    (grid[ir][ia], grid[ir + 1][ia], grid[ir + 1][ia_n], grid[ir][ia_n])
                )
                uvs = [(u0, t0), (u0, t1), (u1, t1), (u1, t0)]
                for loop, uv in zip(f.loops, uvs):
                    loop[uv_layer].uv = uv

        obj = create_mesh_obj(name, bm, col, mat, smooth=True)
        obj.location = loc
        obj.rotation_euler = rot
        return obj

    def add_crystal_prism(
        name,
        col,
        radius=0.14,
        height=0.65,
        tip_ratio=0.32,
        sides=6,
        loc=(0, 0, 0),
        rot=(0, 0, 0),
        mat=None,
    ):
        bm = bmesh.new()
        body_h = height * (1.0 - tip_ratio)
        bot = [
            bm.verts.new((radius * 0.88 * math.cos(2 * math.pi * i / sides),
                          radius * 0.88 * math.sin(2 * math.pi * i / sides),
                          0.0))
            for i in range(sides)
        ]
        mid = [
            bm.verts.new((radius * math.cos(2 * math.pi * i / sides),
                          radius * math.sin(2 * math.pi * i / sides),
                          body_h))
            for i in range(sides)
        ]
        tip = bm.verts.new((0.0, 0.0, height))
        bm.faces.new(list(reversed(bot)))
        for i in range(sides):
            inext = (i + 1) % sides
            bm.faces.new((bot[i], bot[inext], mid[inext], mid[i]))
            bm.faces.new((mid[i], mid[inext], tip))
        obj = create_mesh_obj(name, bm, col, mat, smooth=False)
        obj.location = loc
        obj.rotation_euler = rot
        return obj

    def orient_to_normal(normal: Vector) -> Euler:
        q = Vector((0, 0, 1)).rotation_difference(normal.normalized())
        return q.to_euler()

    def setup_cycles(scene, width: int, height: int, samples: int):
        scene.render.engine = "CYCLES"
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.refresh_devices()
        gpu_ready = False
        for backend in ("OPTIX", "CUDA"):
            try:
                prefs.compute_device_type = backend
                prefs.refresh_devices()
                for d in prefs.devices:
                    d.use = (d.type == backend)
                if any(d.use for d in prefs.devices):
                    gpu_ready = True
                    break
            except Exception:
                pass
        scene.cycles.device = "GPU" if gpu_ready else "CPU"
        scene.cycles.samples = samples
        scene.cycles.use_adaptive_sampling = True
        scene.cycles.adaptive_threshold = 0.015
        scene.cycles.use_denoising = True
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
        scene.cycles.max_bounces = 8
        scene.cycles.diffuse_bounces = 4
        scene.cycles.glossy_bounces = 4
        scene.cycles.transmission_bounces = 8
        scene.cycles.transparent_max_bounces = 12

        scene.render.resolution_x = width
        scene.render.resolution_y = height
        scene.render.resolution_percentage = 100
        scene.render.film_transparent = True
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGBA"
        scene.render.image_settings.color_depth = "8"

        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Medium High Contrast"
        scene.view_settings.exposure = -0.10

    def setup_world_ibl(scene, top_col=(0.08, 0.14, 0.28, 1.0), bot_col=(0.24, 0.14, 0.06, 1.0), strength=0.65):
        world = bpy.data.worlds.new("StudioWorld")
        scene.world = world
        nt = world.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputWorld")
        bg = nt.nodes.new("ShaderNodeBackground")
        bg.inputs["Strength"].default_value = strength

        tc = nt.nodes.new("ShaderNodeTexCoord")
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.18, bot_col),
                (0.48, (0.36, 0.28, 0.22, 1.0)),
                (0.78, top_col),
            ],
        )

        nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
        nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
        nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    def add_area_light(name, col, loc, target=(0, 0, 0), energy=120.0, size=2.5, color=(1, 1, 1)):
        ldata = bpy.data.lights.new(name=name, type="AREA")
        ldata.energy = energy
        ldata.size = size
        ldata.color = color
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        col.objects.link(lobj)
        lobj.location = Vector(loc)
        direction = Vector(target) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        return lobj

    def add_point_light(name, col, loc, energy=25.0, radius=0.08, color=(1, 0.6, 0.2)):
        ldata = bpy.data.lights.new(name=name, type="POINT")
        ldata.energy = energy
        ldata.shadow_soft_size = radius
        ldata.color = color
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        col.objects.link(lobj)
        lobj.location = Vector(loc)
        return lobj

    def add_camera(scene, col, loc, target=(0, 0, 0), lens=65.0):
        cdata = bpy.data.cameras.new("Cam")
        cdata.lens = lens
        cdata.sensor_width = 36.0
        cdata.clip_start = 0.05
        cdata.clip_end = 100.0
        cobj = bpy.data.objects.new("Cam", cdata)
        col.objects.link(cobj)
        cobj.location = Vector(loc)
        direction = Vector(target) - Vector(loc)
        cobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.camera = cobj
        return cobj

    def setup_studio_lights(
        col,
        key_col=(1.0, 0.90, 0.74),
        key_energy=210.0,
        fill_col=(0.45, 0.68, 1.0),
        fill_energy=72.0,
        rim_col=(0.82, 0.92, 1.0),
        rim_energy=240.0,
        under_col=(0.95, 0.62, 0.28),
        under_energy=45.0,
    ):
        add_area_light("KeyLight", col, (-3.4, -3.2, 3.0), energy=key_energy, size=2.4, color=key_col)
        add_area_light("FillLight", col, (3.6, -2.6, 0.8), energy=fill_energy, size=3.0, color=fill_col)
        add_area_light("RimLight", col, (2.4, 3.6, 2.5), energy=rim_energy, size=2.2, color=rim_col)
        add_area_light("UnderBounce", col, (-0.5, -2.8, -3.2), energy=under_energy, size=2.8, color=under_col)

    # -----------------------------------------------------------------------
    # ASSET 1: planet_homeworld (壁炉星)
    # -----------------------------------------------------------------------
    def build_planet_homeworld(col):
        rng = random.Random(101)
        R = 1.0

        # Procedural terrain height function (continents + lakes + rolling hills)
        def terrain_h(p: Vector) -> float:
            x, y, z = p.x, p.y, p.z
            c1 = math.sin(x * 2.7 + 0.4) * math.cos(y * 2.5 - 0.3) + 0.55 * math.sin(z * 3.2 + x * 1.8)
            c2 = 0.28 * math.cos(x * 6.2 - z * 5.4) * math.sin(y * 5.8 + 0.7)
            c3 = 0.10 * math.sin((x + y + z) * 11.0)
            return c1 * 0.058 + c2 * 0.025 + c3 * 0.012

        # Sculpted land icosphere
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=5, radius=R)
        for v in bm.verts:
            n = v.co.normalized()
            h = terrain_h(n)
            v.co = n * (R + h)

        # Vertex-color/attribute height & biome shading via Object coords + material
        land_mat = new_mat("Homeworld_Terrain")
        nt, bsdf, _ = get_bsdf_and_out(land_mat)
        geom = nt.nodes.new("ShaderNodeNewGeometry")
        vlen = nt.nodes.new("ShaderNodeVectorMath")
        vlen.operation = "LENGTH"

        # Distance from origin controls water/shore/forest/rock transition
        map_h = nt.nodes.new("ShaderNodeMapRange")
        map_h.inputs["From Min"].default_value = R - 0.025
        map_h.inputs["From Max"].default_value = R + 0.075

        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 9.0
        noise.inputs["Detail"].default_value = 6.0

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.0, (0.02, 0.14, 0.22, 1.0)),   # deep lake edge
                (0.24, (0.08, 0.24, 0.14, 1.0)),  # coastal moss
                (0.46, (0.04, 0.21, 0.08, 1.0)),  # deep pine forest green
                (0.74, (0.11, 0.30, 0.11, 1.0)),  # sunlit conifer highland
                (0.95, (0.26, 0.21, 0.15, 1.0)),  # warm mossy granite peaks
            ],
        )

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.22
        bump.inputs["Distance"].default_value = 0.02

        nt.links.new(geom.outputs["Position"], vlen.inputs[0])
        nt.links.new(vlen.outputs["Value"], map_h.inputs["Value"])
        nt.links.new(map_h.outputs["Result"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(geom.outputs["Position"], noise.inputs["Vector"])
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
        bsdf.inputs["Roughness"].default_value = 0.72

        create_mesh_obj("Homeworld_Land", bm, col, land_mat, smooth=True)

        # Glossy deep-teal ocean/lake sphere sitting right at R - 0.014
        water_mat = new_mat("Homeworld_Water")
        _, wbsdf, _ = get_bsdf_and_out(water_mat)
        wbsdf.inputs["Base Color"].default_value = (0.02, 0.12, 0.24, 1.0)
        wbsdf.inputs["Roughness"].default_value = 0.14
        wbsdf.inputs["Coat Weight"].default_value = 0.85
        add_uv_sphere("Homeworld_Lakes", col, radius=R - 0.014, segs=48, rings=24, mat=water_mat)

        # Stylized miniature pine trees (combined into 2 meshes: trunks + foliage for clean GLB)
        trunk_mat = new_mat("Pine_Trunk")
        _, tbsdf, _ = get_bsdf_and_out(trunk_mat)
        tbsdf.inputs["Base Color"].default_value = (0.16, 0.08, 0.04, 1.0)
        tbsdf.inputs["Roughness"].default_value = 0.85

        pine_mat = new_mat("Pine_Foliage")
        _, pbsdf, _ = get_bsdf_and_out(pine_mat)
        pbsdf.inputs["Base Color"].default_value = (0.035, 0.22, 0.095, 1.0)
        pbsdf.inputs["Roughness"].default_value = 0.62
        pbsdf.inputs["Subsurface Weight"].default_value = 0.10

        obs_dir = Vector((0.46, -0.66, 0.59)).normalized()
        camp_dirs = [
            Vector((-0.34, -0.84, 0.42)).normalized(),   # hero campfire front-left highland
            Vector((-0.02, -0.94, 0.14)).normalized(),   # center-front clearing (dry land)
            Vector((-0.58, -0.72, -0.34)).normalized(),  # lower-left hearth
        ]

        bm_trunks = bmesh.new()
        bm_foliage = bmesh.new()

        def place_pine(normal: Vector, scale: float):
            r_surf = R + max(terrain_h(normal), -0.005)
            base_pos = normal * (r_surf - 0.012)
            rot_m = Vector((0, 0, 1)).rotation_difference(normal).to_matrix().to_4x4()
            xf = Matrix.Translation(base_pos) @ rot_m

            # Trunk
            t_h = 0.045 * scale
            res = bmesh.ops.create_cone(
                bm_trunks, cap_ends=True, segments=6, radius1=0.012 * scale, radius2=0.007 * scale, depth=t_h
            )
            bmesh.ops.translate(bm_trunks, verts=res["verts"], vec=(0, 0, t_h * 0.5))
            bmesh.ops.transform(bm_trunks, verts=res["verts"], matrix=xf)

            # 3-tier pine crown
            tiers = [
                (0.032 * scale, 0.058 * scale, 0.075 * scale),
                (0.072 * scale, 0.046 * scale, 0.068 * scale),
                (0.108 * scale, 0.032 * scale, 0.062 * scale),
            ]
            for z_off, rad, h in tiers:
                res_c = bmesh.ops.create_cone(
                    bm_foliage, cap_ends=True, segments=7, radius1=rad, radius2=0.003 * scale, depth=h
                )
                bmesh.ops.translate(bm_foliage, verts=res_c["verts"], vec=(0, 0, z_off + h * 0.5))
                bmesh.ops.transform(bm_foliage, verts=res_c["verts"], matrix=xf)

        # Distribute ~72 pines over land, avoiding observatory & campfire clearings
        placed = 0
        attempts = 0
        while placed < 72 and attempts < 800:
            attempts += 1
            z = rng.uniform(-0.88, 0.92)
            phi = rng.uniform(0, 2 * math.pi)
            rxy = math.sqrt(max(0.0, 1.0 - z * z))
            n = Vector((rxy * math.cos(phi), rxy * math.sin(phi), z)).normalized()
            if terrain_h(n) < -0.006:
                continue
            if n.angle(obs_dir) < 0.34:
                continue
            if any(n.angle(cd) < 0.22 for cd in camp_dirs):
                continue
            place_pine(n, rng.uniform(0.75, 1.28))
            placed += 1

        # Add hero silhouette pines right along the left & top limb so silhouette screams forest!
        limb_normals = [
            Vector((-0.94, -0.15, 0.30)).normalized(),
            Vector((-0.88, -0.10, 0.46)).normalized(),
            Vector((-0.76, -0.12, 0.64)).normalized(),
            Vector((-0.55, -0.05, 0.83)).normalized(),
            Vector((-0.25, -0.08, 0.96)).normalized(),
            Vector((0.08, -0.12, 0.99)).normalized(),
            Vector((0.92, -0.18, 0.35)).normalized(),
            Vector((0.96, -0.15, 0.08)).normalized(),
            Vector((-0.95, -0.18, -0.12)).normalized(),
        ]
        for ln in limb_normals:
            place_pine(ln, rng.uniform(1.05, 1.38))

        create_mesh_obj("Homeworld_PineTrunks", bm_trunks, col, trunk_mat, smooth=False)
        create_mesh_obj("Homeworld_Pines", bm_foliage, col, pine_mat, smooth=False)

        # Miniature Brass Observatory Dome (upper-right-front hero landmark)
        brass_mat = make_brass_mat("Homeworld_Brass")
        stone_mat = new_mat("Homeworld_Stone")
        _, sbsdf, _ = get_bsdf_and_out(stone_mat)
        sbsdf.inputs["Base Color"].default_value = (0.28, 0.26, 0.24, 1.0)
        sbsdf.inputs["Roughness"].default_value = 0.78

        warm_window_mat = make_emission_mat("Obs_Glow", (1.0, 0.74, 0.28, 1.0), strength=14.0)

        obs_root = bpy.data.objects.new("Observatory_Root", None)
        col.objects.link(obs_root)
        obs_r = R + max(terrain_h(obs_dir), 0.0) - 0.015
        obs_root.location = obs_dir * obs_r
        obs_root.rotation_euler = orient_to_normal(obs_dir)

        # Stone tower base
        base_cyl = add_cylinder("Obs_Base", col, r1=0.175, r2=0.16, depth=0.14, segs=18, loc=(0, 0, 0.065), mat=stone_mat)
        base_cyl.parent = obs_root

        # Brass mid collar ring
        collar = add_torus("Obs_Collar", col, major_r=0.165, minor_r=0.02, major_segs=32, minor_segs=12, loc=(0, 0, 0.135), mat=brass_mat)
        collar.parent = obs_root

        # Hemispherical brass dome
        bm_d = bmesh.new()
        bmesh.ops.create_uvsphere(bm_d, u_segments=28, v_segments=16, radius=0.162)
        for v in list(bm_d.verts):
            if v.co.z < -0.01:
                v.co.z = 0.0
        dome = create_mesh_obj("Obs_Dome", bm_d, col, brass_mat, smooth=True)
        dome.location = (0, 0, 0.135)
        dome.parent = obs_root

        # Dome ribs
        for i in range(4):
            rib = add_torus(f"Obs_Rib_{i}", col, major_r=0.164, minor_r=0.008, major_segs=28, minor_segs=8,
                            loc=(0, 0, 0.135), rot=(math.pi / 2, 0, i * math.pi / 4), mat=brass_mat)
            rib.parent = obs_root

        # Glowing viewing slit + protruding brass telescope tube
        slit = add_box("Obs_SlitGlow", col, size=(0.055, 0.12, 0.10), loc=(0, -0.11, 0.21), rot=(0.45, 0, 0), mat=warm_window_mat)
        slit.parent = obs_root

        scope = add_cylinder("Obs_Telescope", col, r1=0.026, r2=0.036, depth=0.19, segs=16,
                             loc=(0, -0.145, 0.235), rot=(math.radians(62), 0, 0), mat=brass_mat)
        scope.parent = obs_root

        # Warm glowing campfire points
        flame_outer_mat = make_emission_mat(
            "Campfire_Outer", (1.0, 0.22, 0.01, 1.0), strength=3.6, fresnel_core_color=(1.0, 0.62, 0.08, 1.0)
        )
        flame_inner_mat = make_emission_mat("Campfire_Inner", (1.0, 0.76, 0.18, 1.0), strength=5.0)

        for idx, cdir in enumerate(camp_dirs):
            sc = 1.45 if idx == 0 else 0.95
            cr = R + max(terrain_h(cdir), 0.0)
            croot = bpy.data.objects.new(f"Campfire_{idx}", None)
            col.objects.link(croot)
            croot.location = cdir * (cr - 0.005)
            croot.rotation_euler = orient_to_normal(cdir)

            # Tiny crossed logs
            for li in range(3):
                ang = li * math.pi / 3.0
                log = add_cylinder(
                    f"Log_{idx}_{li}", col, r1=0.014 * sc, r2=0.014 * sc, depth=0.11 * sc,
                    segs=8, loc=(0, 0, 0.014 * sc), rot=(math.pi / 2, 0, ang), mat=trunk_mat
                )
                log.parent = croot

            # Flame teardrops
            fl1 = add_cylinder(
                f"Flame_{idx}_a", col, r1=0.044 * sc, r2=0.004 * sc, depth=0.11 * sc,
                segs=12, loc=(0, 0, 0.062 * sc), mat=flame_outer_mat
            )
            fl1.parent = croot
            fl2 = add_uv_sphere(
                f"Flame_{idx}_core", col, radius=0.032 * sc, segs=12, rings=8,
                loc=(0, 0, 0.038 * sc), mat=flame_inner_mat
            )
            fl2.parent = croot

            # Warm local point light illuminating surrounding pines!
            add_point_light(
                f"CampLight_{idx}", col, cdir * (cr + 0.14),
                energy=42.0 * sc, radius=0.07, color=(1.0, 0.46, 0.08)
            )

        # Thin blue atmosphere glow rim (strictly limb-only, camera-ray gated!)
        atmo_mat = make_atmosphere_halo_mat(
            "Homeworld_Atmo", color=(0.14, 0.64, 1.0, 1.0), strength=2.4,
            inner_start=0.66, peak_pos=0.86, peak_alpha=0.58
        )
        add_uv_sphere("Homeworld_Atmosphere", col, radius=R * 1.135, segs=64, rings=32, mat=atmo_mat)

        # Lighting tuned for cozy twilight pine world
        setup_studio_lights(
            col,
            key_col=(1.0, 0.88, 0.70),
            key_energy=245.0,
            fill_col=(0.24, 0.54, 1.0),
            fill_energy=82.0,
            rim_col=(0.35, 0.78, 1.0),
            rim_energy=290.0,
            under_col=(0.95, 0.52, 0.20),
            under_energy=45.0,
        )
        return dict(cam_loc=(0.0, -5.35, 1.12), lens=65.0)

    # -----------------------------------------------------------------------
    # ASSET 2: planet_hourglass (沙漏星)
    # -----------------------------------------------------------------------
    def build_planet_hourglass(col):
        rng = random.Random(202)
        R = 0.88

        # Dual-layer sandstone sphere with sculpted equatorial canyon rift & terraced strata
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=5, radius=R)
        for v in bm.verts:
            n = v.co.normalized()
            lat = n.z  # -1..1
            # Deep equatorial canyon channel dividing upper/lower sandstone shells!
            equator_groove = -0.085 * math.exp(-((lat / 0.14) ** 2))
            # Stepped sandstone strata
            strata = 0.022 * math.sin(lat * 26.0 + 0.35 * math.sin(n.x * 5.0))
            dunes = 0.025 * math.sin(n.x * 5.2 + n.y * 4.4) * math.cos(n.z * 3.8)
            v.co = n * (R + equator_groove + strata + dunes)

        # Stratified sandstone procedural shader
        sand_mat = new_mat("Hourglass_Sandstone")
        nt, bsdf, _ = get_bsdf_and_out(sand_mat)
        tc = nt.nodes.new("ShaderNodeTexCoord")
        wave = nt.nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.bands_direction = "Z"
        wave.inputs["Scale"].default_value = 5.5
        wave.inputs["Distortion"].default_value = 3.8
        wave.inputs["Detail"].default_value = 6.0

        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 12.0
        noise.inputs["Detail"].default_value = 8.0

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.08, (0.42, 0.14, 0.03, 1.0)),  # deep canyon terracotta
                (0.36, (0.80, 0.40, 0.09, 1.0)),  # rich ochre sandstone
                (0.68, (0.96, 0.64, 0.18, 1.0)),  # golden sunlit sand
                (0.94, (1.0, 0.80, 0.38, 1.0)),   # pale gold crest
            ],
        )

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.28
        bump.inputs["Distance"].default_value = 0.025

        nt.links.new(tc.outputs["Object"], wave.inputs["Vector"])
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(wave.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
        bsdf.inputs["Roughness"].default_value = 0.52
        bsdf.inputs["Specular IOR Level"].default_value = 0.65

        planet_obj = create_mesh_obj("Hourglass_Planet", bm, col, sand_mat, smooth=True)
        planet_obj.rotation_euler = (math.radians(16), math.radians(-14), 0.0)

        # Glowing golden core band visible deep inside the equatorial canyon!
        canyon_glow_mat = make_emission_mat(
            "Hourglass_CoreBand", (1.0, 0.36, 0.02, 1.0), strength=2.6, fresnel_core_color=(1.0, 0.72, 0.12, 1.0)
        )
        core_band = add_uv_sphere("Hourglass_CanyonGlow", col, radius=R - 0.052, segs=40, rings=20, mat=canyon_glow_mat)
        core_band.rotation_euler = planet_obj.rotation_euler

        # Miniature golden sandstone obelisk spires perched on upper ridge
        gold_mat = make_brass_mat("Hourglass_Gold", color=(0.98, 0.72, 0.24, 1.0), rough_min=0.14, rough_max=0.28)
        spire_dirs = [
            Vector((0.22, -0.58, 0.78)).normalized(),
            Vector((-0.38, -0.52, 0.76)).normalized(),
            Vector((0.55, -0.45, 0.70)).normalized(),
            Vector((-0.18, -0.78, -0.58)).normalized(),
        ]
        for idx, sd in enumerate(spire_dirs):
            sp = add_cylinder(
                f"SandSpire_{idx}", col, r1=0.055, r2=0.018, depth=0.17 + 0.04 * (idx % 2),
                segs=4, loc=sd * (R + 0.04), rot=orient_to_normal(sd), mat=gold_mat, smooth=False
            )
            sp.parent = planet_obj

        # Tilted flowing golden sand/dust ring (rich concentric swirling bands!)
        ring_tilt = (math.radians(24), math.radians(-18), math.radians(10))

        ring_mat = new_mat("Hourglass_SandRing")
        nt, _, out = get_bsdf_and_out(ring_mat)
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        transp = nt.nodes.new("ShaderNodeBsdfTransparent")
        bsdf_r = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf_r.inputs["Roughness"].default_value = 0.40
        bsdf_r.inputs["Metallic"].default_value = 0.28

        tc = nt.nodes.new("ShaderNodeTexCoord")
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        # UV.y goes 0 (inner) -> 1 (outer); UV.x goes 0..1 around ring
        nt.links.new(tc.outputs["UV"], sep.inputs["Vector"])

        # Rich multi-band concentric ring alpha profile (dense golden dust bands with Cassini gap!)
        rad_ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            rad_ramp,
            [
                (0.0, (0.0, 0.0, 0.0, 1.0)),
                (0.14, (0.88, 0.88, 0.88, 1.0)),
                (0.38, (0.76, 0.76, 0.76, 1.0)),
                (0.49, (0.14, 0.14, 0.14, 1.0)),
                (0.62, (0.90, 0.90, 0.90, 1.0)),
                (0.84, (0.58, 0.58, 0.58, 1.0)),
                (0.99, (0.0, 0.0, 0.0, 1.0)),
            ],
            interpolation="LINEAR",
        )

        # Swirling sand streams via wave + noise stretched angularly
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (2.5, 16.0, 1.0)
        noise_r = nt.nodes.new("ShaderNodeTexNoise")
        noise_r.inputs["Scale"].default_value = 3.5
        noise_r.inputs["Detail"].default_value = 7.0
        noise_r.inputs["Distortion"].default_value = 1.4

        # Remap noise to 0.55..1.0 so the ring stays clearly visible and lush, never disappearing!
        map_n = nt.nodes.new("ShaderNodeMapRange")
        map_n.inputs["From Min"].default_value = 0.25
        map_n.inputs["From Max"].default_value = 0.78
        map_n.inputs["To Min"].default_value = 0.52
        map_n.inputs["To Max"].default_value = 1.0

        mul_alpha = nt.nodes.new("ShaderNodeMath")
        mul_alpha.operation = "MULTIPLY"
        mul_alpha.use_clamp = True

        col_ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            col_ramp,
            [
                (0.22, (0.72, 0.30, 0.05, 1.0)),
                (0.55, (0.96, 0.58, 0.14, 1.0)),
                (0.85, (1.0, 0.80, 0.30, 1.0)),
            ],
        )

        mix_s = nt.nodes.new("ShaderNodeMixShader")

        nt.links.new(sep.outputs["Y"], rad_ramp.inputs["Fac"])
        nt.links.new(tc.outputs["UV"], mapping.inputs["Vector"])
        nt.links.new(mapping.outputs["Vector"], noise_r.inputs["Vector"])
        nt.links.new(noise_r.outputs["Fac"], col_ramp.inputs["Fac"])
        nt.links.new(noise_r.outputs["Fac"], map_n.inputs["Value"])
        nt.links.new(col_ramp.outputs["Color"], bsdf_r.inputs["Base Color"])
        nt.links.new(col_ramp.outputs["Color"], bsdf_r.inputs["Emission Color"])
        bsdf_r.inputs["Emission Strength"].default_value = 0.85

        nt.links.new(rad_ramp.outputs["Color"], mul_alpha.inputs[0])
        nt.links.new(map_n.outputs["Result"], mul_alpha.inputs[1])

        nt.links.new(mul_alpha.outputs["Value"], mix_s.inputs["Fac"])
        nt.links.new(transp.outputs["BSDF"], mix_s.inputs[1])
        nt.links.new(bsdf_r.outputs["BSDF"], mix_s.inputs[2])
        nt.links.new(mix_s.outputs["Shader"], out.inputs["Surface"])

        ring_obj = add_annulus_ring(
            "Hourglass_SandRing", col, inner_r=1.06, outer_r=1.68,
            radial_segs=96, ring_segs=24, wave_amp=0.022, rot=ring_tilt, mat=ring_mat
        )

        # 3D orbiting golden sandstone boulders + sparkling gold dust pebbles along the ring!
        bm_rocks = bmesh.new()
        bm_sparks = bmesh.new()
        for i in range(60):
            ang = rng.uniform(0, 2 * math.pi)
            rad = rng.uniform(1.12, 1.64)
            z_off = rng.uniform(-0.045, 0.045)
            sz = rng.uniform(0.018, 0.046)
            target_bm = bm_sparks if i % 4 == 0 else bm_rocks
            res = bmesh.ops.create_icosphere(target_bm, subdivisions=1, radius=sz)
            rot_m = Euler((rng.uniform(0, 6), rng.uniform(0, 6), rng.uniform(0, 6))).to_matrix().to_4x4()
            scl_m = Matrix.Diagonal((rng.uniform(0.7, 1.4), rng.uniform(0.7, 1.3), rng.uniform(0.5, 1.1), 1.0))
            xf = Matrix.Translation((rad * math.cos(ang), rad * math.sin(ang), z_off)) @ rot_m @ scl_m
            bmesh.ops.transform(target_bm, verts=res["verts"], matrix=xf)

        rocks_obj = create_mesh_obj("Hourglass_RingRocks", bm_rocks, col, sand_mat, smooth=False)
        rocks_obj.rotation_euler = ring_tilt
        sparks_mat = make_emission_mat("Hourglass_Sparks", (1.0, 0.72, 0.22, 1.0), strength=4.5)
        sparks_obj = create_mesh_obj("Hourglass_RingSparks", bm_sparks, col, sparks_mat, smooth=True)
        sparks_obj.rotation_euler = ring_tilt

        # Subtle warm amber limb aura around planet (camera-ray only)
        haze_mat = make_atmosphere_halo_mat(
            "Hourglass_Haze", color=(1.0, 0.56, 0.14, 1.0), strength=2.4,
            inner_start=0.68, peak_pos=0.87, peak_alpha=0.45
        )
        add_uv_sphere("Hourglass_Aura", col, radius=R * 1.14, segs=56, rings=28, mat=haze_mat)

        # Dual binary-star warm orange & golden lighting
        add_area_light("BinarySunA", col, (-3.6, -3.0, 2.8), energy=280.0, size=2.2, color=(1.0, 0.86, 0.56))
        add_area_light("BinarySunB", col, (3.6, -2.5, -1.6), energy=170.0, size=2.4, color=(1.0, 0.44, 0.12))
        add_area_light("RimGold", col, (1.8, 3.8, 2.6), energy=240.0, size=2.4, color=(1.0, 0.78, 0.36))
        add_area_light("CoolSpaceFill", col, (-2.8, 2.2, -2.0), energy=45.0, size=3.0, color=(0.30, 0.52, 0.95))

        return dict(cam_loc=(0.0, -7.05, 1.85), target=(0.0, 0.0, -0.04), lens=65.0)

    # -----------------------------------------------------------------------
    # ASSET 3: planet_comet (冰彗星)
    # -----------------------------------------------------------------------
    def build_planet_comet(col):
        rng = random.Random(303)
        R = 0.86

        # Slightly sculpted crystalline ice comet body
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=5, radius=R)
        for v in bm.verts:
            n = v.co.normalized()
            crater = -0.04 * math.exp(-((n - Vector((-0.3, -0.8, 0.4)).normalized()).length / 0.35) ** 2)
            ridge = 0.045 * abs(math.sin(n.x * 4.5 + n.z * 3.8)) * math.cos(n.y * 3.2)
            v.co = n * (R + ridge + crater)

        ice_shell_mat = new_mat("Comet_IceShell")
        nt, bsdf, _ = get_bsdf_and_out(ice_shell_mat)
        tc = nt.nodes.new("ShaderNodeTexCoord")
        vor = nt.nodes.new("ShaderNodeTexVoronoi")
        vor.feature = "DISTANCE_TO_EDGE"
        vor.inputs["Scale"].default_value = 5.2

        col_ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            col_ramp,
            [
                (0.02, (0.04, 0.56, 0.90, 1.0)),  # deep glowing glacial crack
                (0.14, (0.14, 0.48, 0.76, 1.0)),  # translucent glacier blue
                (0.42, (0.58, 0.88, 0.98, 1.0)),  # frosted cyan-white ice shell
            ],
        )

        emit_ramp = nt.nodes.new("ShaderNodeValToRGB")
        emit_ramp.color_ramp.elements[0].position = 0.0
        emit_ramp.color_ramp.elements[0].color = (0.12, 0.88, 1.0, 1.0)
        emit_ramp.color_ramp.elements[1].position = 0.08
        emit_ramp.color_ramp.elements[1].color = (0.0, 0.04, 0.08, 1.0)

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.38
        bump.inputs["Distance"].default_value = 0.03

        nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])
        nt.links.new(vor.outputs["Distance"], col_ramp.inputs["Fac"])
        nt.links.new(vor.outputs["Distance"], emit_ramp.inputs["Fac"])
        nt.links.new(col_ramp.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(emit_ramp.outputs["Color"], bsdf.inputs["Emission Color"])
        nt.links.new(vor.outputs["Distance"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

        bsdf.inputs["Roughness"].default_value = 0.14
        bsdf.inputs["Transmission Weight"].default_value = 0.35
        bsdf.inputs["Subsurface Weight"].default_value = 0.35
        bsdf.inputs["Coat Weight"].default_value = 0.95
        bsdf.inputs["Coat Roughness"].default_value = 0.05
        bsdf.inputs["Emission Strength"].default_value = 1.45

        create_mesh_obj("Comet_Nucleus", bm, col, ice_shell_mat, smooth=True)

        # Glowing deep cyan inner core visible through translucent ice
        core_mat = make_emission_mat("Comet_InnerCore", (0.08, 0.72, 1.0, 1.0), strength=3.2)
        add_uv_sphere("Comet_Core", col, radius=R * 0.56, segs=32, rings=16, mat=core_mat)

        # Sharp crystalline ice spire clusters jutting out dramatically!
        spire_mat = make_crystal_mat(
            "Comet_CrystalSpire",
            base_color=(0.24, 0.80, 1.0, 1.0),
            emit_color=(0.06, 0.68, 0.98, 1.0),
            emit_strength=1.45,
            transmission=0.58,
            roughness=0.06,
        )

        # Hero cluster locations (creating an unmistakable spiky ice-comet silhouette!)
        cluster_centers = [
            Vector((-0.44, -0.35, 0.82)).normalized(),  # upper-left crown
            Vector((-0.88, -0.22, 0.42)).normalized(),  # left ridge
            Vector((0.26, -0.45, 0.85)).normalized(),   # top-right crown
            Vector((-0.55, -0.68, -0.48)).normalized(), # lower-left cluster
            Vector((0.55, -0.62, -0.55)).normalized(),  # lower-right cluster
            Vector((-0.10, -0.95, 0.25)).normalized(),  # front accent crystals
        ]
        for ci, cdir in enumerate(cluster_centers):
            n_spires = 5 if ci < 3 else 3
            for si in range(n_spires):
                jitter = Vector((rng.uniform(-0.22, 0.22), rng.uniform(-0.22, 0.22), rng.uniform(-0.22, 0.22)))
                sdir = (cdir + jitter).normalized()
                is_hero = (si == 0)
                h = rng.uniform(0.38, 0.50) if is_hero else rng.uniform(0.18, 0.32)
                rad = rng.uniform(0.080, 0.108) if is_hero else rng.uniform(0.044, 0.072)
                add_crystal_prism(
                    f"IceSpire_{ci}_{si}", col, radius=rad, height=h, tip_ratio=0.34, sides=6,
                    loc=sdir * (R - 0.08), rot=orient_to_normal(sdir), mat=spire_mat
                )

        # Aurora ice-blue limb halo around nucleus (strictly camera-ray limb glow!)
        aurora_halo_mat = make_atmosphere_halo_mat(
            "Comet_AuroraHalo", color=(0.10, 0.82, 1.0, 1.0), strength=2.8,
            inner_start=0.68, peak_pos=0.87, peak_alpha=0.56
        )
        add_uv_sphere("Comet_Halo", col, radius=R * 1.15, segs=64, rings=32, mat=aurora_halo_mat)

        # Dynamic curved aurora comet-tail ribbons sweeping toward upper-right!
        tail_mat = new_mat("Comet_TailAurora")
        nt, _, out = get_bsdf_and_out(tail_mat)
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        transp = nt.nodes.new("ShaderNodeBsdfTransparent")
        emit = nt.nodes.new("ShaderNodeEmission")
        emit.inputs["Strength"].default_value = 4.4

        tc = nt.nodes.new("ShaderNodeTexCoord")
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(tc.outputs["UV"], sep.inputs["Vector"])

        # U = along tail (0 at comet -> 1 at tip), V = across ribbon width (0..1)
        u_ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            u_ramp,
            [
                (0.0, (0.0, 0.0, 0.0, 1.0)),
                (0.14, (0.95, 0.95, 0.95, 1.0)),
                (0.65, (0.72, 0.72, 0.72, 1.0)),
                (0.98, (0.0, 0.0, 0.0, 1.0)),
            ],
            interpolation="LINEAR",
        )

        v_ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            v_ramp,
            [
                (0.0, (0.0, 0.0, 0.0, 1.0)),
                (0.5, (1.0, 1.0, 1.0, 1.0)),
                (1.0, (0.0, 0.0, 0.0, 1.0)),
            ],
            interpolation="LINEAR",
        )

        c_ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            c_ramp,
            [
                (0.0, (0.28, 0.88, 1.0, 1.0)),
                (0.45, (0.05, 0.74, 0.96, 1.0)),
                (1.0, (0.08, 0.90, 0.62, 1.0)),  # aurora mint-teal tip
            ],
        )

        mul_uv = nt.nodes.new("ShaderNodeMath")
        mul_uv.operation = "MULTIPLY"
        lp_t = nt.nodes.new("ShaderNodeLightPath")
        mul_cam = nt.nodes.new("ShaderNodeMath")
        mul_cam.operation = "MULTIPLY"
        mul_op = nt.nodes.new("ShaderNodeMath")
        mul_op.operation = "MULTIPLY"
        mul_op.inputs[1].default_value = 0.95

        mix_s = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(sep.outputs["X"], u_ramp.inputs["Fac"])
        nt.links.new(sep.outputs["Y"], v_ramp.inputs["Fac"])
        nt.links.new(sep.outputs["X"], c_ramp.inputs["Fac"])
        nt.links.new(u_ramp.outputs["Color"], mul_uv.inputs[0])
        nt.links.new(v_ramp.outputs["Color"], mul_uv.inputs[1])
        nt.links.new(mul_uv.outputs["Value"], mul_op.inputs[0])
        nt.links.new(mul_op.outputs["Value"], mul_cam.inputs[0])
        nt.links.new(lp_t.outputs["Is Camera Ray"], mul_cam.inputs[1])
        nt.links.new(c_ramp.outputs["Color"], emit.inputs["Color"])
        nt.links.new(mul_cam.outputs["Value"], mix_s.inputs["Fac"])
        nt.links.new(transp.outputs["BSDF"], mix_s.inputs[1])
        nt.links.new(emit.outputs["Emission"], mix_s.inputs[2])
        nt.links.new(mix_s.outputs["Shader"], out.inputs["Surface"])

        # Build 3 graceful sweeping aurora tail ribbons sweeping cleanly behind/right of the comet
        def build_tail_ribbon(name, start_xy, end_xy, ctrl_xy, width_max):
            bm_t = bmesh.new()
            uv_layer = bm_t.loops.layers.uv.new("UVMap")
            segs_u, segs_v = 28, 6
            grid = []
            p0 = Vector(start_xy)
            p1 = Vector(ctrl_xy)
            p2 = Vector(end_xy)
            for iu in range(segs_u + 1):
                u = iu / segs_u
                # Quadratic Bezier curve in XZ plane (sitting slightly behind Y=+0.35..+0.65)
                pos = ((1 - u) ** 2) * p0 + 2 * (1 - u) * u * p1 + (u ** 2) * p2
                tang = (2 * (1 - u) * (p1 - p0) + 2 * u * (p2 - p1)).normalized()
                perp = Vector((-tang.z, 0.0, tang.x)).normalized()
                w = width_max * (0.45 + 0.55 * math.sin(u * math.pi))
                row = []
                for iv in range(segs_v + 1):
                    v = iv / segs_v
                    off = (v - 0.5) * w
                    pt = pos + perp * off
                    row.append(bm_t.verts.new(pt))
                grid.append(row)
            for iu in range(segs_u):
                for iv in range(segs_v):
                    f = bm_t.faces.new(
                        (grid[iu][iv], grid[iu + 1][iv], grid[iu + 1][iv + 1], grid[iu][iv + 1])
                    )
                    u0, u1 = iu / segs_u, (iu + 1) / segs_u
                    v0, v1 = iv / segs_v, (iv + 1) / segs_v
                    for lp, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                        lp[uv_layer].uv = uv
            return create_mesh_obj(name, bm_t, col, tail_mat, smooth=True)

        build_tail_ribbon("Comet_Tail_Main", (-0.15, 0.45, 0.58), (1.38, 0.65, 0.92), (0.65, 0.55, 0.98), 0.58)
        build_tail_ribbon("Comet_Tail_Mid", (0.10, 0.42, 0.12), (1.42, 0.68, 0.44), (0.82, 0.55, 0.42), 0.54)
        build_tail_ribbon("Comet_Tail_Low", (-0.10, 0.48, -0.52), (1.28, 0.70, -0.05), (0.72, 0.58, -0.42), 0.48)

        # Tiny glowing ice-dust sparkles in the wake (kept cleanly within safe frame!)
        spark_mat = make_emission_mat("Comet_Sparkles", (0.55, 0.96, 1.0, 1.0), strength=6.0)
        bm_sp = bmesh.new()
        for _ in range(22):
            px = rng.uniform(0.35, 1.32)
            py = rng.uniform(-0.15, 0.45)
            pz = rng.uniform(-0.55, 0.95)
            if Vector((px, py, pz)).length < 1.02:
                continue
            r_s = rng.uniform(0.014, 0.030)
            res = bmesh.ops.create_icosphere(bm_sp, subdivisions=1, radius=r_s)
            bmesh.ops.translate(bm_sp, verts=res["verts"], vec=(px, py, pz))
        create_mesh_obj("Comet_Sparkles", bm_sp, col, spark_mat, smooth=True)

        # Crisp icy-cyan & warm solar rim lighting (with strong directional contrast!)
        add_area_light("IceKey", col, (-3.8, -3.0, 2.8), energy=260.0, size=2.0, color=(0.82, 0.95, 1.0))
        add_area_light("AuroraFill", col, (3.8, -2.0, 0.8), energy=95.0, size=2.6, color=(0.14, 0.84, 0.96))
        add_area_light("SunRim", col, (2.2, 3.8, 2.6), energy=300.0, size=2.0, color=(1.0, 0.92, 0.72))
        add_area_light("DeepBlueUnder", col, (-0.8, -2.6, -3.4), energy=65.0, size=2.6, color=(0.12, 0.46, 0.95))

        return dict(cam_loc=(0.08, -5.85, 0.88), target=(0.08, 0.0, 0.08), lens=65.0)

    # -----------------------------------------------------------------------
    # ASSET 4: planet_hollow (碎空星)
    # -----------------------------------------------------------------------
    def build_planet_hollow(col):
        rng = random.Random(404)
        R = 0.94

        # 1. Radiant Purple-Gold Singularity Core inside the fractured shell
        sing_core_mat = make_emission_mat(
            "Hollow_CoreCenter",
            color=(0.54, 0.08, 1.0, 1.0),
            strength=4.2,
            fresnel_core_color=(1.0, 0.68, 0.12, 1.0),
        )
        add_uv_sphere("Hollow_SingularityCore", col, radius=0.52, segs=40, rings=20, mat=sing_core_mat)

        # Swirling purple-gold plasma mantle just beneath the cracks
        mantle_mat = new_mat("Hollow_PlasmaMantle")
        nt, _, out = get_bsdf_and_out(mantle_mat)
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        emit = nt.nodes.new("ShaderNodeEmission")
        emit.inputs["Strength"].default_value = 3.2
        tc = nt.nodes.new("ShaderNodeTexCoord")
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 5.5
        noise.inputs["Detail"].default_value = 7.0
        noise.inputs["Distortion"].default_value = 2.4

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.25, (0.32, 0.03, 0.80, 1.0)),  # deep royal violet
                (0.54, (0.76, 0.12, 0.98, 1.0)),  # vibrant magenta-purple
                (0.78, (1.0, 0.62, 0.08, 1.0)),   # molten gold vein
            ],
        )

        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], emit.inputs["Color"])
        nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])

        add_uv_sphere("Hollow_PlasmaMantle", col, radius=0.77, segs=48, rings=24, mat=mantle_mat)
        add_point_light("CoreSingularityLight", col, (0, 0, 0), energy=120.0, radius=0.25, color=(0.82, 0.36, 1.0))

        # 2. Fractured Deep Obsidian Crust Plates (12 Voronoi-partitioned thick 3D plates!)
        obsidian_mat = make_obsidian_mat(
            "Hollow_Obsidian",
            base=(0.04, 0.032, 0.068, 1.0),
            highlight=(0.15, 0.11, 0.25, 1.0),
            rough_min=0.14,
            rough_max=0.30,
            bump_strength=0.22,
        )
        # Golden ancient rune edge material for inner fractured rims
        gold_vein_mat = make_brass_mat("Hollow_AncientBrass", color=(0.95, 0.70, 0.24, 1.0), rough_min=0.16, rough_max=0.28)

        # Generate well-spaced tectonic plate seeds on the unit sphere (Fibonacci sphere)
        num_plates = 11
        seeds = []
        golden_ang = math.pi * (3.0 - math.sqrt(5.0))
        for i in range(num_plates):
            y = 1.0 - (i / float(num_plates - 1)) * 2.0
            r_y = math.sqrt(max(0.0, 1.0 - y * y))
            th = golden_ang * i + 0.35
            seeds.append(Vector((math.cos(th) * r_y, math.sin(th) * r_y, y)).normalized())

        # Start with subdivided icosphere and assign each face to nearest seed
        bm_src = bmesh.new()
        bmesh.ops.create_icosphere(bm_src, subdivisions=4, radius=R)
        bm_src.faces.ensure_lookup_table()
        plate_faces: dict[int, list[list[Vector]]] = {i: [] for i in range(num_plates)}
        for f in bm_src.faces:
            c = f.calc_center_median().normalized()
            best = max(range(num_plates), key=lambda idx: c.dot(seeds[idx]))
            plate_faces[best].append([v.co.copy() for v in f.verts])
        bm_src.free()

        # Build each plate as an independent shrunk, outward-pushed, solidified obsidian chunk!
        # Leave 1 small front plate slightly lifted/gapped so the glowing core shines right at camera!
        for pi, seed in enumerate(seeds):
            tris = plate_faces[pi]
            if not tris:
                continue
            bm_p = bmesh.new()
            vmap: dict[tuple[int, int, int], Any] = {}

            # Slight radial push + gap shrink around plate centroid
            push = 0.055 if seed.y < -0.35 else rng.uniform(0.015, 0.065)
            shrink = 0.875 if seed.y < -0.2 else 0.895

            def get_v(co: Vector):
                key = (round(co.x * 10000), round(co.y * 10000), round(co.z * 10000))
                if key not in vmap:
                    # Shrink tangentially toward plate seed to open dramatic glowing cracks
                    n = co.normalized()
                    tang = n - seed * n.dot(seed)
                    n_shrunk = (seed * n.dot(seed) + tang * shrink).normalized()
                    # Slight rocky elevation variation
                    jitter = 0.022 * math.sin(co.x * 9.0 + co.z * 8.0)
                    vmap[key] = bm_p.verts.new(n_shrunk * (R + push + jitter))
                return vmap[key]

            for tri in tris:
                vs = [get_v(co) for co in tri]
                try:
                    bm_p.faces.new(vs)
                except ValueError:
                    pass

            bmesh.ops.remove_doubles(bm_p, verts=bm_p.verts, dist=0.001)
            obj_p = create_mesh_obj(f"Hollow_Plate_{pi}", bm_p, col, obsidian_mat, smooth=True)
            sol = obj_p.modifiers.new("Solidify", "SOLIDIFY")
            sol.thickness = 0.13
            sol.offset = -1.0
            add_bevel(obj_p, width=0.014, segments=2)

        # 3. Tilted Floating Ancient Ruin Debris Ring + Broken Gold Astrolabe Arcs
        ring_tilt = (math.radians(24), math.radians(-20), math.radians(12))

        # Two broken golden astrolabe ring arcs floating around the planet
        for ai, (r_arc, th_start, th_span, z_off) in enumerate([
            (1.36, 0.2, 2.35, 0.03),
            (1.42, 3.3, 2.15, -0.04),
        ]):
            bm_a = bmesh.new()
            segs = 36
            rings_v = []
            for i in range(segs + 1):
                t = th_start + th_span * (i / segs)
                ct, st = math.cos(t), math.sin(t)
                # Rectangular beveled ring cross-section
                profile = [(-0.024, -0.012), (0.024, -0.012), (0.024, 0.012), (-0.024, 0.012)]
                rv = [bm_a.verts.new(((r_arc + dr) * ct, (r_arc + dr) * st, z_off + dz)) for dr, dz in profile]
                rings_v.append(rv)
            for i in range(segs):
                for j in range(4):
                    jn = (j + 1) % 4
                    bm_a.faces.new((rings_v[i][j], rings_v[i + 1][j], rings_v[i + 1][jn], rings_v[i][jn]))
            bm_a.faces.new(list(reversed(rings_v[0])))
            bm_a.faces.new(rings_v[-1])
            arc_obj = create_mesh_obj(f"Hollow_GoldArc_{ai}", bm_a, col, gold_vein_mat, smooth=False)
            arc_obj.rotation_euler = ring_tilt

        # Floating obsidian monolith chunks & glowing violet crystals in tilted debris ring
        bm_debris = bmesh.new()
        bm_crys = bmesh.new()
        for i in range(34):
            ang = 2.0 * math.pi * i / 34.0 + rng.uniform(-0.08, 0.08)
            rad = rng.uniform(1.22, 1.66)
            z_off = rng.uniform(-0.14, 0.14)
            is_crys = (i % 4 == 0)
            if is_crys:
                res = bmesh.ops.create_icosphere(bm_crys, subdivisions=1, radius=rng.uniform(0.032, 0.058))
                scl = Matrix.Diagonal((0.7, 0.7, 1.8, 1.0))
            else:
                # Ancient ruined stone blocks & faceted obsidian shards
                if i % 3 == 0:
                    res = bmesh.ops.create_cube(bm_debris, size=rng.uniform(0.07, 0.13))
                    scl = Matrix.Diagonal((rng.uniform(0.6, 1.6), rng.uniform(0.5, 1.1), rng.uniform(0.4, 0.9), 1.0))
                else:
                    res = bmesh.ops.create_icosphere(bm_debris, subdivisions=1, radius=rng.uniform(0.045, 0.088))
                    scl = Matrix.Diagonal((rng.uniform(0.7, 1.4), rng.uniform(0.6, 1.3), rng.uniform(0.5, 1.1), 1.0))
            rot_m = Euler((rng.uniform(0, 6), rng.uniform(0, 6), rng.uniform(0, 6))).to_matrix().to_4x4()
            xf = Matrix.Translation((rad * math.cos(ang), rad * math.sin(ang), z_off)) @ rot_m @ scl
            target = bm_crys if is_crys else bm_debris
            bmesh.ops.transform(target, verts=res["verts"], matrix=xf)

        deb_obj = create_mesh_obj("Hollow_DebrisRing", bm_debris, col, obsidian_mat, smooth=False)
        deb_obj.rotation_euler = ring_tilt
        crys_mat = make_emission_mat("Hollow_ShardGlow", (0.64, 0.16, 1.0, 1.0), strength=4.8, fresnel_core_color=(1.0, 0.72, 0.20, 1.0))
        crys_obj = create_mesh_obj("Hollow_CrystalRing", bm_crys, col, crys_mat, smooth=False)
        crys_obj.rotation_euler = ring_tilt

        # Subtle violet-gold limb halo framing the shattered orb (strictly camera-ray limb!)
        halo_mat = make_atmosphere_halo_mat(
            "Hollow_Halo", color=(0.58, 0.16, 1.0, 1.0), strength=2.6,
            inner_start=0.68, peak_pos=0.87, peak_alpha=0.52
        )
        add_uv_sphere("Hollow_Aura", col, radius=R * 1.18, segs=56, rings=28, mat=halo_mat)

        # High-contrast purple-gold + crisp edge rim lighting so obsidian plates gleam!
        add_area_light("HollowKey", col, (-3.4, -3.2, 2.8), energy=260.0, size=2.4, color=(1.0, 0.88, 0.68))
        add_area_light("HollowVioletFill", col, (3.6, -2.5, 1.0), energy=155.0, size=2.8, color=(0.62, 0.28, 1.0))
        add_area_light("HollowRimGold", col, (2.2, 3.6, 2.4), energy=320.0, size=2.2, color=(1.0, 0.82, 0.38))
        add_area_light("HollowRimPurple", col, (-2.6, 3.2, -1.6), energy=185.0, size=2.4, color=(0.52, 0.22, 1.0))

        return dict(cam_loc=(0.04, -6.95, 1.68), target=(0.04, 0.0, -0.05), lens=65.0)

    # -----------------------------------------------------------------------
    # Shared Medallion Base Builder for Category B Seals
    # -----------------------------------------------------------------------
    def build_medallion_frame(
        col,
        prefix: str,
        rim_mat,
        back_mat,
        accent_mat,
        outer_r: float = 1.0,
        inner_r: float = 0.78,
        thickness: float = 0.14,
        notch_count: int = 12,
        cardinal_prongs: bool = True,
    ):
        root = bpy.data.objects.new(f"{prefix}_Root", None)
        col.objects.link(root)

        # Recessed dark backing disc (creates crisp high contrast behind glowing emblem)
        back = add_cylinder(
            f"{prefix}_BackDisc", col, r1=outer_r * 0.94, r2=outer_r * 0.94,
            depth=thickness * 0.65, segs=48, loc=(0, 0.025, 0), rot=(math.pi / 2, 0, 0), mat=back_mat
        )
        back.parent = root

        # Main sculpted beveled outer brass/obsidian torus rim
        outer_torus = add_torus(
            f"{prefix}_OuterRim", col, major_r=(outer_r + inner_r) * 0.5,
            minor_r=(outer_r - inner_r) * 0.52, major_segs=64, minor_segs=24,
            loc=(0, 0, 0), rot=(math.pi / 2, 0, 0), mat=rim_mat
        )
        outer_torus.scale = (1.0, 1.0, 0.82)
        outer_torus.parent = root

        # Inner stepped bevel ring
        inner_torus = add_torus(
            f"{prefix}_InnerRim", col, major_r=inner_r, minor_r=0.042,
            major_segs=48, minor_segs=16, loc=(0, -0.055, 0), rot=(math.pi / 2, 0, 0), mat=accent_mat
        )
        inner_torus.parent = root

        # Astrolabe rivets around the bezel face
        bm_riv = bmesh.new()
        riv_r = (outer_r + inner_r) * 0.5
        for i in range(notch_count):
            ang = 2.0 * math.pi * i / notch_count
            rx = riv_r * math.cos(ang)
            rz = riv_r * math.sin(ang)
            res = bmesh.ops.create_uvsphere(bm_riv, u_segments=10, v_segments=8, radius=0.036)
            bmesh.ops.translate(bm_riv, verts=res["verts"], vec=(rx, -0.095, rz))
        rivs = create_mesh_obj(f"{prefix}_Rivets", bm_riv, col, accent_mat, smooth=True)
        rivs.parent = root

        # 4 Cardinal ornamental diamond prongs on outer perimeter
        if cardinal_prongs:
            for i in range(4):
                ang = i * math.pi / 2.0
                px = (outer_r + 0.03) * math.cos(ang)
                pz = (outer_r + 0.03) * math.sin(ang)
                prong = add_box(
                    f"{prefix}_Prong_{i}", col, size=(0.14, 0.14, 0.14),
                    loc=(px, -0.02, pz), rot=(0, math.pi / 4 + ang, 0), mat=accent_mat
                )
                add_bevel(prong, width=0.018, segments=2)
                prong.parent = root

        return root

    # -----------------------------------------------------------------------
    # ASSET 5: seal_hearth (壁炉琥珀火炬黄铜徽章)
    # -----------------------------------------------------------------------
    def build_seal_hearth(col):
        brass = make_brass_mat("SealHearth_Brass", color=(0.88, 0.60, 0.22, 1.0), rough_min=0.14, rough_max=0.28)
        bright_gold = make_brass_mat("SealHearth_Gold", color=(1.0, 0.78, 0.30, 1.0), rough_min=0.10, rough_max=0.20)
        dark_bronze = make_obsidian_mat("SealHearth_Back", base=(0.08, 0.045, 0.025, 1.0), highlight=(0.16, 0.09, 0.04, 1.0))

        root = build_medallion_frame(col, "SealHearth", brass, dark_bronze, bright_gold, notch_count=12)

        # 3D Sculpted Brass Torch Handle & Brazier Cup (centered, rising boldly)
        handle = add_cylinder(
            "Torch_Handle", col, r1=0.075, r2=0.125, depth=0.46, segs=16,
            loc=(0, -0.14, -0.44), mat=brass
        )
        handle.parent = root

        # Flared torch cup bowl
        cup = add_cylinder(
            "Torch_Cup", col, r1=0.13, r2=0.29, depth=0.20, segs=24,
            loc=(0, -0.14, -0.16), mat=bright_gold
        )
        cup.parent = root

        cup_rim = add_torus(
            "Torch_CupRim", col, major_r=0.29, minor_r=0.036, major_segs=32, minor_segs=12,
            loc=(0, -0.14, -0.06), mat=bright_gold
        )
        cup_rim.parent = root

        # Carved fluted collar on handle
        grip_ring = add_torus(
            "Torch_GripRing", col, major_r=0.115, minor_r=0.028, major_segs=24, minor_segs=10,
            loc=(0, -0.14, -0.34), mat=bright_gold
        )
        grip_ring.parent = root

        # Layered 3D Sculpted Burning Amber Flame (main tongue + 2 side licks + radiant core)
        flame_outer = make_emission_mat(
            "SealHearth_FlameOuter",
            color=(1.0, 0.18, 0.005, 1.0),
            strength=2.2,
            fresnel_core_color=(1.0, 0.54, 0.02, 1.0),
        )
        flame_core = make_emission_mat("SealHearth_FlameCore", (1.0, 0.74, 0.12, 1.0), strength=3.4)

        def make_flame_lobe(name, h, r, loc, tilt_y=0.0, twist=0.0, mat=flame_outer):
            bm = bmesh.new()
            bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=18, radius=1.0)
            for v in bm.verts:
                t = (v.co.z + 1.0) * 0.5  # 0 at bottom, 1 at tip
                taper = math.sin(t * math.pi) ** 0.72 * (1.0 - 0.55 * (t ** 1.6))
                swirl = 0.22 * (t ** 1.5) * math.sin(t * 4.5 + twist)
                v.co.x = v.co.x * r * taper + swirl
                v.co.y = v.co.y * r * 0.85 * taper
                v.co.z = t * h
            obj = create_mesh_obj(name, bm, col, mat, smooth=True)
            obj.location = loc
            obj.rotation_euler = (0, tilt_y, 0)
            obj.parent = root
            return obj

        make_flame_lobe("Flame_Main", 0.78, 0.28, (0.0, -0.15, -0.08), tilt_y=0.04, twist=0.2)
        make_flame_lobe("Flame_Left", 0.52, 0.17, (-0.15, -0.13, -0.06), tilt_y=-0.26, twist=1.4)
        make_flame_lobe("Flame_Right", 0.48, 0.16, (0.16, -0.13, -0.06), tilt_y=0.28, twist=-1.2)
        make_flame_lobe("Flame_InnerCore", 0.48, 0.15, (0.0, -0.22, -0.04), tilt_y=0.0, twist=0.0, mat=flame_core)

        # Tiny glowing ember droplets floating near flame tip
        for ei, pos in enumerate([(-0.22, -0.18, 0.48), (0.24, -0.18, 0.42), (0.08, -0.20, 0.68)]):
            emb = add_uv_sphere(f"Ember_{ei}", col, radius=0.036, segs=12, rings=8, loc=pos, mat=flame_core)
            emb.parent = root

        # Subtle warm local point light illuminating the brass medallion
        add_point_light("TorchBounce", col, (0, -0.45, 0.18), energy=36.0, radius=0.14, color=(1.0, 0.55, 0.14))

        root.rotation_euler = (math.radians(8), math.radians(-6), 0.0)
        setup_studio_lights(
            col,
            key_col=(1.0, 0.90, 0.72), key_energy=230.0,
            fill_col=(0.55, 0.72, 1.0), fill_energy=70.0,
            rim_col=(1.0, 0.84, 0.48), rim_energy=260.0,
            under_col=(1.0, 0.54, 0.18), under_energy=65.0,
        )
        return dict(cam_loc=(0.0, -5.45, 0.50), lens=70.0)

    # -----------------------------------------------------------------------
    # ASSET 6: seal_hourglass (黄金双锥沙漏黄铜徽章)
    # -----------------------------------------------------------------------
    def build_seal_hourglass(col):
        brass = make_brass_mat("SealHG_Brass", color=(0.86, 0.58, 0.20, 1.0), rough_min=0.14, rough_max=0.26)
        gold = make_brass_mat("SealHG_Gold", color=(1.0, 0.80, 0.30, 1.0), rough_min=0.09, rough_max=0.18)
        dark_back = make_obsidian_mat("SealHG_Back", base=(0.06, 0.045, 0.035, 1.0), highlight=(0.14, 0.10, 0.06, 1.0))
        glass = make_glass_mat("SealHG_Glass", tint=(0.98, 0.96, 0.90, 1.0))
        sand_glow = make_emission_mat(
            "SealHG_SandGlow", color=(1.0, 0.40, 0.02, 1.0), strength=2.6, fresnel_core_color=(1.0, 0.76, 0.14, 1.0)
        )

        root = build_medallion_frame(col, "SealHG", brass, dark_back, gold, notch_count=16)

        # Golden Hourglass Caps (top & bottom)
        for name, zc in [("HG_TopCap", 0.54), ("HG_BotCap", -0.54)]:
            cap = add_cylinder(name, col, r1=0.38, r2=0.38, depth=0.09, segs=24, loc=(0, -0.15, zc), mat=gold)
            add_bevel(cap, width=0.016, segments=2)
            cap.parent = root
            ring = add_torus(f"{name}_Rim", col, major_r=0.39, minor_r=0.025, major_segs=32, minor_segs=10,
                             loc=(0, -0.15, zc), mat=brass)
            ring.parent = root

        # 4 Slender vertical golden struts framing the hourglass
        for i in range(4):
            ang = math.pi / 4.0 + i * math.pi / 2.0
            sx = 0.32 * math.cos(ang)
            sy = -0.15 + 0.16 * math.sin(ang)
            strut = add_cylinder(f"HG_Strut_{i}", col, r1=0.024, r2=0.024, depth=1.06, segs=12,
                                 loc=(sx, sy, 0), mat=gold)
            strut.parent = root

        # Twin glass cones (biconical hourglass bulbs)
        top_cone = add_cylinder("HG_TopGlass", col, r1=0.045, r2=0.30, depth=0.48, segs=28,
                                loc=(0, -0.15, 0.25), mat=glass)
        top_cone.parent = root
        bot_cone = add_cylinder("HG_BotGlass", col, r1=0.30, r2=0.045, depth=0.48, segs=28,
                                loc=(0, -0.15, -0.25), mat=glass)
        bot_cone.parent = root

        # Pinched golden waist collar
        waist = add_torus("HG_Waist", col, major_r=0.09, minor_r=0.026, major_segs=24, minor_segs=12,
                          loc=(0, -0.15, 0.0), mat=gold)
        waist.parent = root

        # Glowing golden sand cones inside top & bottom + streaming sand thread!
        sand_top = add_cylinder("HG_SandTop", col, r1=0.025, r2=0.22, depth=0.28, segs=24,
                                loc=(0, -0.15, 0.18), mat=sand_glow)
        sand_top.parent = root
        sand_bot = add_cylinder("HG_SandBot", col, r1=0.24, r2=0.03, depth=0.26, segs=24,
                                loc=(0, -0.15, -0.34), mat=sand_glow)
        sand_bot.parent = root
        sand_stream = add_cylinder("HG_SandStream", col, r1=0.026, r2=0.026, depth=0.44, segs=12,
                                   loc=(0, -0.15, -0.10), mat=sand_glow)
        sand_stream.parent = root

        add_point_light("SandGlowLight", col, (0, -0.45, 0.0), energy=30.0, radius=0.12, color=(1.0, 0.72, 0.22))

        root.rotation_euler = (math.radians(8), math.radians(-6), 0.0)
        setup_studio_lights(
            col,
            key_col=(1.0, 0.92, 0.74), key_energy=245.0,
            fill_col=(0.48, 0.68, 1.0), fill_energy=72.0,
            rim_col=(1.0, 0.86, 0.48), rim_energy=270.0,
            under_col=(1.0, 0.64, 0.24), under_energy=60.0,
        )
        return dict(cam_loc=(0.0, -5.45, 0.50), lens=70.0)

    # -----------------------------------------------------------------------
    # ASSET 7: seal_comet (青蓝六角冰晶黄铜徽章)
    # -----------------------------------------------------------------------
    def build_seal_comet(col):
        brass = make_brass_mat("SealComet_Brass", color=(0.86, 0.62, 0.26, 1.0), rough_min=0.14, rough_max=0.26)
        gold = make_brass_mat("SealComet_Gold", color=(1.0, 0.80, 0.34, 1.0), rough_min=0.10, rough_max=0.18)
        navy_back = make_obsidian_mat("SealComet_Back", base=(0.02, 0.055, 0.11, 1.0), highlight=(0.05, 0.14, 0.24, 1.0))
        ice_crys = make_crystal_mat(
            "SealComet_Ice",
            base_color=(0.18, 0.82, 1.0, 1.0),
            emit_color=(0.06, 0.68, 1.0, 1.0),
            emit_strength=1.8,
            transmission=0.58,
            roughness=0.05,
        )
        core_gem = make_emission_mat(
            "SealComet_CoreGem", color=(0.08, 0.76, 1.0, 1.0), strength=4.8, fresnel_core_color=(0.72, 0.96, 1.0, 1.0)
        )

        root = build_medallion_frame(
            col, "SealComet", brass, navy_back, gold, notch_count=12, cardinal_prongs=False
        )

        # 6 Astrolabe star points around the outer brass rim (hexagonal symmetry!)
        for i in range(6):
            ang = math.pi / 2.0 + i * math.pi / 3.0
            px = 1.03 * math.cos(ang)
            pz = 1.03 * math.sin(ang)
            pt = add_crystal_prism(
                f"SealComet_StarPt_{i}", col, radius=0.075, height=0.16, tip_ratio=0.55, sides=4,
                loc=(px * 0.92, -0.02, pz * 0.92), rot=orient_to_normal(Vector((px, 0, pz))), mat=gold
            )
            pt.parent = root

        # Bold 3D Hexagonal Ice-Crystal Snowflake Star in high relief!
        # Center faceted hexagonal gem
        center_hex = add_cylinder(
            "Comet_CenterHex", col, r1=0.22, r2=0.16, depth=0.22, segs=6,
            loc=(0, -0.15, 0), rot=(math.pi / 2, 0, 0), mat=core_gem, smooth=False
        )
        center_hex.parent = root

        # 6 Main radial crystal arms + 12 side crystal chevrons!
        for i in range(6):
            ang = math.pi / 2.0 + i * math.pi / 3.0
            dir_v = Vector((math.cos(ang), 0.0, math.sin(ang)))
            arm = add_crystal_prism(
                f"Comet_Arm_{i}", col, radius=0.095, height=0.68, tip_ratio=0.34, sides=6,
                loc=(dir_v.x * 0.12, -0.16, dir_v.z * 0.12), rot=orient_to_normal(dir_v), mat=ice_crys
            )
            arm.parent = root

            # Twin side crystal branches (snowflake chevrons)
            for sgn in (-1.0, 1.0):
                b_ang = ang + sgn * math.radians(48)
                b_dir = Vector((math.cos(b_ang), 0.0, math.sin(b_ang)))
                base_p = dir_v * 0.42
                branch = add_crystal_prism(
                    f"Comet_Branch_{i}_{'L' if sgn < 0 else 'R'}", col,
                    radius=0.052, height=0.27, tip_ratio=0.40, sides=6,
                    loc=(base_p.x, -0.15, base_p.z), rot=orient_to_normal(b_dir), mat=ice_crys
                )
                branch.parent = root

        add_point_light("CometCrystalLight", col, (0, -0.52, 0.0), energy=36.0, radius=0.14, color=(0.25, 0.90, 1.0))

        root.rotation_euler = (math.radians(8), math.radians(-6), 0.0)
        setup_studio_lights(
            col,
            key_col=(0.94, 0.98, 1.0), key_energy=230.0,
            fill_col=(0.28, 0.82, 1.0), fill_energy=100.0,
            rim_col=(1.0, 0.88, 0.56), rim_energy=260.0,
            under_col=(0.24, 0.72, 1.0), under_energy=70.0,
        )
        return dict(cam_loc=(0.0, -5.45, 0.50), lens=70.0)

    # -----------------------------------------------------------------------
    # ASSET 8: seal_hollow (紫金奇点星环黑曜石徽章)
    # -----------------------------------------------------------------------
    def build_seal_hollow(col):
        obsidian = make_obsidian_mat(
            "SealHollow_Obs", base=(0.04, 0.032, 0.072, 1.0), highlight=(0.16, 0.11, 0.26, 1.0),
            rough_min=0.12, rough_max=0.26
        )
        obs_back = make_obsidian_mat("SealHollow_Back", base=(0.022, 0.016, 0.042, 1.0), highlight=(0.07, 0.045, 0.13, 1.0))
        gold = make_brass_mat("SealHollow_Gold", color=(1.0, 0.76, 0.26, 1.0), rough_min=0.10, rough_max=0.20)
        sing_mat = make_emission_mat(
            "SealHollow_Singularity",
            color=(0.46, 0.04, 1.0, 1.0),
            strength=2.6,
            fresnel_core_color=(1.0, 0.64, 0.06, 1.0),
        )
        violet_node_mat = make_emission_mat("SealHollow_Node", (0.62, 0.12, 1.0, 1.0), strength=3.2)

        root = build_medallion_frame(col, "SealHollow", obsidian, obs_back, gold, notch_count=8, cardinal_prongs=True)

        # Central radiant Purple-Gold Singularity Orb
        core = add_uv_sphere("HollowSeal_Core", col, radius=0.25, segs=36, rings=20, loc=(0, -0.18, 0), mat=sing_mat)
        core.parent = root

        # Subtle glowing violet corona disc around the core (camera-ray limb only!)
        corona_mat = make_atmosphere_halo_mat(
            "HollowSeal_Corona", color=(0.68, 0.16, 1.0, 1.0), strength=3.0,
            inner_start=0.58, peak_pos=0.84, peak_alpha=0.62
        )
        corona = add_uv_sphere("HollowSeal_Corona", col, radius=0.35, segs=32, rings=16, loc=(0, -0.18, 0), mat=corona_mat)
        corona.parent = root

        # Two dramatic intersecting golden 3D star/armillary rings!
        ring1 = add_torus(
            "HollowSeal_Ring1", col, major_r=0.58, minor_r=0.044, major_segs=64, minor_segs=18,
            loc=(0, -0.18, 0), rot=(math.radians(52), math.radians(38), 0), mat=gold
        )
        ring1.parent = root

        ring2 = add_torus(
            "HollowSeal_Ring2", col, major_r=0.58, minor_r=0.044, major_segs=64, minor_segs=18,
            loc=(0, -0.18, 0), rot=(math.radians(52), math.radians(-38), 0), mat=gold
        )
        ring2.parent = root

        # 4 Small glowing amethyst star nodes pinned at the ring crossings / cardinal ends
        for i in range(4):
            ang = math.pi / 4.0 + i * math.pi / 2.0
            nx = 0.54 * math.cos(ang)
            nz = 0.54 * math.sin(ang)
            node = add_uv_sphere(f"HollowSeal_StarNode_{i}", col, radius=0.055, segs=14, rings=10,
                                 loc=(nx, -0.20, nz), mat=violet_node_mat)
            node.parent = root

        add_point_light("HollowSealGlow", col, (0, -0.52, 0.0), energy=42.0, radius=0.14, color=(0.82, 0.42, 1.0))

        root.rotation_euler = (math.radians(8), math.radians(-6), 0.0)
        setup_studio_lights(
            col,
            key_col=(1.0, 0.90, 0.72), key_energy=230.0,
            fill_col=(0.68, 0.36, 1.0), fill_energy=115.0,
            rim_col=(1.0, 0.82, 0.42), rim_energy=280.0,
            under_col=(0.64, 0.30, 1.0), under_energy=80.0,
        )
        return dict(cam_loc=(0.0, -5.45, 0.50), lens=70.0)

    # -----------------------------------------------------------------------
    # ASSET 9: item_thruster (黄铜喷气推进核心)
    # -----------------------------------------------------------------------
    def build_item_thruster(col):
        brass = make_brass_mat("Thruster_Brass", color=(0.88, 0.60, 0.22, 1.0), rough_min=0.14, rough_max=0.26)
        copper = make_brass_mat("Thruster_Copper", color=(0.86, 0.42, 0.18, 1.0), rough_min=0.16, rough_max=0.28)
        steel = make_obsidian_mat("Thruster_Steel", base=(0.09, 0.10, 0.13, 1.0), highlight=(0.24, 0.27, 0.34, 1.0), rough_min=0.18, rough_max=0.34)
        plasma_blue = make_emission_mat(
            "Thruster_BlueCore", color=(0.04, 0.64, 1.0, 1.0), strength=3.8, fresnel_core_color=(0.56, 0.94, 1.0, 1.0)
        )
        flame_amber = make_emission_mat(
            "Thruster_AmberFlame", color=(1.0, 0.24, 0.01, 1.0), strength=2.8, fresnel_core_color=(1.0, 0.66, 0.08, 1.0)
        )

        root = bpy.data.objects.new("Thruster_Root", None)
        col.objects.link(root)

        # Top domed intake cap (local +Z)
        top_dome = add_uv_sphere("Thruster_TopCap", col, radius=0.40, segs=32, rings=16, loc=(0, 0, 0.50), mat=brass)
        top_dome.scale = (1.0, 1.0, 0.58)
        top_dome.parent = root

        intake_ring = add_torus("Thruster_IntakeRing", col, major_r=0.24, minor_r=0.055, major_segs=32, minor_segs=14,
                                loc=(0, 0, 0.68), mat=copper)
        intake_ring.parent = root

        # Main ribbed brass turbine body
        body = add_cylinder("Thruster_Body", col, r1=0.42, r2=0.42, depth=0.68, segs=32, loc=(0, 0, 0.18), mat=brass)
        body.parent = root

        # Dark gunmetal structural bands + glowing pressure slit vents
        for z_b in (0.42, 0.18, -0.06):
            band = add_torus(f"Thruster_Band_{z_b:.2f}", col, major_r=0.43, minor_r=0.042, major_segs=36, minor_segs=12,
                             loc=(0, 0, z_b), mat=steel)
            band.parent = root

        # Glowing side core energy rings peeking through turbine ribs
        glow_vent = add_cylinder("Thruster_CoreVent", col, r1=0.432, r2=0.432, depth=0.08, segs=32,
                                 loc=(0, 0, 0.30), mat=flame_amber)
        glow_vent.parent = root

        # Conical waist & flared copper-brass thruster bell nozzle (local -Z)
        waist = add_cylinder("Thruster_Waist", col, r1=0.28, r2=0.38, depth=0.20, segs=28, loc=(0, 0, -0.22), mat=steel)
        waist.parent = root

        nozzle = add_cylinder("Thruster_NozzleBell", col, r1=0.52, r2=0.28, depth=0.34, segs=32, loc=(0, 0, -0.45), mat=copper)
        nozzle.parent = root

        nozzle_lip = add_torus("Thruster_NozzleLip", col, major_r=0.52, minor_r=0.042, major_segs=36, minor_segs=14,
                               loc=(0, 0, -0.61), mat=brass)
        nozzle_lip.parent = root

        # 4 Sculpted aerodynamic brass turbine fins / nozzle vanes!
        for i in range(4):
            ang = i * math.pi / 2.0 + math.pi / 4.0
            bm_f = bmesh.new()
            # Fin polygon in XZ plane extruded slightly in Y
            pts = [(0.34, 0.36), (0.64, 0.10), (0.68, -0.42), (0.48, -0.52), (0.30, -0.22)]
            front = [bm_f.verts.new((x, -0.04, z)) for x, z in pts]
            back = [bm_f.verts.new((x, 0.04, z)) for x, z in pts]
            bm_f.faces.new(front)
            bm_f.faces.new(list(reversed(back)))
            n = len(pts)
            for k in range(n):
                kn = (k + 1) % n
                bm_f.faces.new((front[k], back[k], back[kn], front[kn]))
            fin = create_mesh_obj(f"Thruster_Fin_{i}", bm_f, col, brass, smooth=False)
            add_bevel(fin, width=0.015, segments=2)
            fin.rotation_euler = (0, 0, ang)
            fin.parent = root

        # Radiant Dual-Tone Exhaust Plume (warm amber outer cone + electric cyan-blue core!)
        plume_outer = add_cylinder(
            "Thruster_PlumeAmber", col, r1=0.04, r2=0.40, depth=0.68, segs=24,
            loc=(0, 0, -0.92), mat=flame_amber
        )
        plume_outer.parent = root

        plume_inner = add_cylinder(
            "Thruster_PlumeBlue", col, r1=0.03, r2=0.24, depth=0.46, segs=20,
            loc=(0, 0, -0.78), mat=plasma_blue
        )
        plume_inner.parent = root

        # Heroic 3/4 diagonal tilt (top intake upper-left, blazing nozzle lower-right)
        root.rotation_euler = (math.radians(24), math.radians(-38), math.radians(-18))

        add_point_light("ThrusterExhaustLight", col, (0.45, -0.55, -0.75), energy=55.0, radius=0.16, color=(1.0, 0.58, 0.22))

        setup_studio_lights(
            col,
            key_col=(1.0, 0.92, 0.78), key_energy=240.0,
            fill_col=(0.38, 0.74, 1.0), fill_energy=90.0,
            rim_col=(1.0, 0.88, 0.56), rim_energy=290.0,
            under_col=(1.0, 0.56, 0.22), under_energy=75.0,
        )
        return dict(cam_loc=(0.0, -3.90, 0.40), target=(0.04, 0.0, -0.10), lens=68.0)

    # -----------------------------------------------------------------------
    # ASSET 10: item_fuel_cell (发光琥珀燃料晶瓶)
    # -----------------------------------------------------------------------
    def build_item_fuel_cell(col):
        brass = make_brass_mat("Fuel_Brass", color=(0.88, 0.60, 0.22, 1.0), rough_min=0.13, rough_max=0.26)
        gold = make_brass_mat("Fuel_Gold", color=(1.0, 0.78, 0.28, 1.0), rough_min=0.09, rough_max=0.18)
        glass = make_glass_mat("Fuel_Glass", tint=(0.98, 0.96, 0.92, 1.0))

        # Glowing amber liquid + super-bright inner faceted amber crystal core!
        amber_liq = make_crystal_mat(
            "Fuel_AmberLiquid",
            base_color=(0.90, 0.26, 0.01, 1.0),
            emit_color=(1.0, 0.28, 0.01, 1.0),
            emit_strength=1.15,
            transmission=0.68,
            roughness=0.06,
        )
        amber_core = make_emission_mat(
            "Fuel_CrystalCore",
            color=(1.0, 0.38, 0.015, 1.0),
            strength=3.0,
            fresnel_core_color=(1.0, 0.76, 0.14, 1.0),
        )

        root = bpy.data.objects.new("FuelCell_Root", None)
        col.objects.link(root)

        # Top & Bottom sculpted brass pressure end-caps
        top_cap = add_cylinder("Fuel_TopCap", col, r1=0.44, r2=0.38, depth=0.22, segs=28, loc=(0, 0, 0.66), mat=brass)
        add_bevel(top_cap, width=0.02, segments=2)
        top_cap.parent = root

        bot_cap = add_cylinder("Fuel_BotCap", col, r1=0.38, r2=0.44, depth=0.22, segs=28, loc=(0, 0, -0.66), mat=brass)
        add_bevel(bot_cap, width=0.02, segments=2)
        bot_cap.parent = root

        # Top valve neck & carrying handle ring
        neck = add_cylinder("Fuel_ValveNeck", col, r1=0.18, r2=0.16, depth=0.14, segs=20, loc=(0, 0, 0.82), mat=gold)
        neck.parent = root
        handle = add_torus("Fuel_Handle", col, major_r=0.16, minor_r=0.036, major_segs=28, minor_segs=12,
                           loc=(0, 0, 0.94), rot=(math.pi / 2, 0, 0), mat=gold)
        handle.parent = root

        # Decorative rim collars at glass seals
        for zc in (0.54, -0.54, 0.0):
            r_col = 0.455 if zc != 0.0 else 0.445
            m_r = 0.044 if zc != 0.0 else 0.032
            ring = add_torus(f"Fuel_Seal_{zc:.2f}", col, major_r=r_col, minor_r=m_r, major_segs=36, minor_segs=14,
                             loc=(0, 0, zc), mat=gold)
            ring.parent = root

        # 4 Vertical protective brass cage ribs
        for i in range(4):
            ang = math.pi / 4.0 + i * math.pi / 2.0
            rx = 0.45 * math.cos(ang)
            ry = 0.45 * math.sin(ang)
            bar = add_cylinder(f"Fuel_CageBar_{i}", col, r1=0.040, r2=0.040, depth=1.18, segs=12,
                               loc=(rx, ry, 0), mat=brass)
            bar.parent = root

        # Clear outer glass cylinder
        glass_cyl = add_cylinder("Fuel_GlassCyl", col, r1=0.39, r2=0.39, depth=1.10, segs=36, loc=(0, 0, 0), mat=glass)
        glass_cyl.parent = root

        # Glowing amber liquid fill inside (~80% full)
        liq = add_cylinder("Fuel_Liquid", col, r1=0.34, r2=0.34, depth=0.88, segs=32, loc=(0, 0, -0.06), mat=amber_liq)
        liq.parent = root

        # Suspended glowing faceted amber crystal core right inside the liquid!
        bm_c = bmesh.new()
        bmesh.ops.create_cone(bm_c, cap_ends=False, segments=6, radius1=0.22, radius2=0.0, depth=0.36)
        bmesh.ops.translate(bm_c, verts=bm_c.verts, vec=(0, 0, 0.18))
        res2 = bmesh.ops.create_cone(bm_c, cap_ends=False, segments=6, radius1=0.0, radius2=0.22, depth=0.36)
        bmesh.ops.translate(bm_c, verts=res2["verts"], vec=(0, 0, -0.18))
        bmesh.ops.remove_doubles(bm_c, verts=bm_c.verts, dist=0.002)
        crys = create_mesh_obj("Fuel_CoreCrystal", bm_c, col, amber_core, smooth=False)
        crys.parent = root

        # Tiny luminous energy bubbles rising inside the vial
        for bi, pos in enumerate([(0.12, -0.18, 0.24), (-0.14, -0.16, -0.22), (0.06, -0.20, 0.36), (-0.10, -0.18, 0.10)]):
            bub = add_uv_sphere(f"Fuel_Bubble_{bi}", col, radius=0.042, segs=12, rings=8, loc=pos, mat=amber_core)
            bub.parent = root

        # Heroic 3/4 diagonal tilt
        root.rotation_euler = (math.radians(18), math.radians(-22), math.radians(14))

        add_point_light("FuelInternalGlow", col, (0.0, -0.35, 0.0), energy=42.0, radius=0.16, color=(1.0, 0.62, 0.14))

        setup_studio_lights(
            col,
            key_col=(1.0, 0.94, 0.82), key_energy=240.0,
            fill_col=(0.45, 0.72, 1.0), fill_energy=82.0,
            rim_col=(1.0, 0.88, 0.52), rim_energy=280.0,
            under_col=(1.0, 0.58, 0.18), under_energy=75.0,
        )
        return dict(cam_loc=(0.0, -4.65, 0.45), target=(0.0, 0.0, 0.08), lens=68.0)

    # -----------------------------------------------------------------------
    # ASSET 11: item_echo_key (古星族共鸣音叉密钥)
    # -----------------------------------------------------------------------
    def build_item_echo_key(col):
        brass = make_brass_mat("Echo_Brass", color=(0.90, 0.64, 0.24, 1.0), rough_min=0.12, rough_max=0.24)
        gold = make_brass_mat("Echo_Gold", color=(1.0, 0.80, 0.30, 1.0), rough_min=0.09, rough_max=0.18)
        obsidian = make_obsidian_mat("Echo_Obsidian", base=(0.045, 0.04, 0.08, 1.0), highlight=(0.16, 0.13, 0.28, 1.0))
        cyan_gold_crys = make_emission_mat(
            "Echo_Crystal",
            color=(1.0, 0.62, 0.06, 1.0),
            strength=2.2,
            fresnel_core_color=(0.02, 0.62, 0.96, 1.0),
        )
        halo_ring_mat = make_emission_mat("Echo_ResonanceHalo", (0.04, 0.72, 1.0, 1.0), strength=2.6)

        root = bpy.data.objects.new("EchoKey_Root", None)
        col.objects.link(root)

        # Lower obsidian grip handle with golden pommel & collar rings
        handle = add_cylinder("Echo_Handle", col, r1=0.10, r2=0.12, depth=0.72, segs=8,
                              loc=(0, 0, -0.58), mat=obsidian, smooth=False)
        add_bevel(handle, width=0.014, segments=2)
        handle.parent = root

        # Pommel cap & glowing cyan end-stud
        pommel = add_cylinder("Echo_Pommel", col, r1=0.06, r2=0.145, depth=0.16, segs=8,
                              loc=(0, 0, -0.98), mat=gold, smooth=False)
        pommel.parent = root
        pommel_gem = add_uv_sphere("Echo_PommelGem", col, radius=0.07, segs=16, rings=10,
                                   loc=(0, 0, -1.07), mat=cyan_gold_crys)
        pommel_gem.parent = root

        # Brass grip bands
        for zg in (-0.82, -0.56, -0.30):
            band = add_torus(f"Echo_Band_{zg:.2f}", col, major_r=0.125, minor_r=0.028, major_segs=24, minor_segs=10,
                             loc=(0, 0, zg), mat=gold)
            band.parent = root

        # Ornate Y-shaped tuning fork yoke / bridge
        yoke_center = add_box("Echo_YokeHub", col, size=(0.34, 0.16, 0.22), loc=(0, 0, -0.16), mat=brass)
        add_bevel(yoke_center, width=0.028, segments=2)
        yoke_center.parent = root

        # Curved shoulders spreading out to the two parallel prongs
        for sgn, lbl in [(-1.0, "L"), (1.0, "R")]:
            sh = add_box(
                f"Echo_Shoulder_{lbl}", col, size=(0.28, 0.14, 0.13),
                loc=(sgn * 0.22, 0, -0.05), rot=(0, -sgn * math.radians(38), 0), mat=brass
            )
            add_bevel(sh, width=0.02, segments=2)
            sh.parent = root

            # Sleek beveled parallel resonating prong
            prong = add_box(
                f"Echo_Prong_{lbl}", col, size=(0.11, 0.12, 0.92),
                loc=(sgn * 0.34, 0, 0.46), mat=gold
            )
            add_bevel(prong, width=0.018, segments=2)
            prong.parent = root

            # Tapered prong tip
            tip = add_crystal_prism(
                f"Echo_ProngTip_{lbl}", col, radius=0.072, height=0.16, tip_ratio=0.65, sides=4,
                loc=(sgn * 0.34, 0, 0.90), rot=(0, 0, math.pi / 4), mat=gold
            )
            tip.parent = root

            # Inlaid glowing cyan-gold resonance channel along inner side of each prong
            inlay = add_box(
                f"Echo_Inlay_{lbl}", col, size=(0.032, 0.045, 0.72),
                loc=(sgn * 0.285, 0, 0.48), mat=halo_ring_mat
            )
            inlay.parent = root

        # Floating Faceted Cyan-Gold Energy Crystal suspended right between the twin prongs!
        bm_c = bmesh.new()
        bmesh.ops.create_cone(bm_c, cap_ends=False, segments=6, radius1=0.18, radius2=0.0, depth=0.34)
        bmesh.ops.translate(bm_c, verts=bm_c.verts, vec=(0, 0, 0.17))
        r2 = bmesh.ops.create_cone(bm_c, cap_ends=False, segments=6, radius1=0.0, radius2=0.18, depth=0.34)
        bmesh.ops.translate(bm_c, verts=r2["verts"], vec=(0, 0, -0.17))
        bmesh.ops.remove_doubles(bm_c, verts=bm_c.verts, dist=0.002)
        crys = create_mesh_obj("Echo_FloatingCrystal", bm_c, col, cyan_gold_crys, smooth=False)
        crys.location = (0, 0, 0.56)
        crys.parent = root

        # Delicate glowing tilted resonance halo ring encircling the floating crystal!
        res_ring = add_torus(
            "Echo_ResonanceRing", col, major_r=0.26, minor_r=0.025, major_segs=48, minor_segs=10,
            loc=(0, 0, 0.56), rot=(math.radians(64), math.radians(24), 0), mat=halo_ring_mat
        )
        res_ring.parent = root

        # Diagonal heroic presentation (handle lower-left, resonating prongs upper-right)
        root.rotation_euler = (math.radians(14), math.radians(40), math.radians(-14))

        add_point_light("EchoCrystalLight", col, (0.28, -0.45, 0.42), energy=40.0, radius=0.14, color=(0.18, 0.86, 1.0))

        setup_studio_lights(
            col,
            key_col=(1.0, 0.92, 0.76), key_energy=240.0,
            fill_col=(0.30, 0.82, 1.0), fill_energy=100.0,
            rim_col=(1.0, 0.86, 0.48), rim_energy=280.0,
            under_col=(0.28, 0.74, 1.0), under_energy=72.0,
        )
        return dict(cam_loc=(0.0, -4.95, 0.35), target=(0.04, 0.0, 0.09), lens=68.0)

    # -----------------------------------------------------------------------
    # Dispatch Table
    # -----------------------------------------------------------------------
    BUILDERS = {
        "planet_homeworld": build_planet_homeworld,
        "planet_hourglass": build_planet_hourglass,
        "planet_comet": build_planet_comet,
        "planet_hollow": build_planet_hollow,
        "seal_hearth": build_seal_hearth,
        "seal_hourglass": build_seal_hourglass,
        "seal_comet": build_seal_comet,
        "seal_hollow": build_seal_hollow,
        "item_thruster": build_item_thruster,
        "item_fuel_cell": build_item_fuel_cell,
        "item_echo_key": build_item_echo_key,
    }

    selected_ids = (
        [s.strip() for s in args.only.split(",") if s.strip()]
        if args.only
        else [spec["id"] for spec in ASSET_SPECS]
    )

    for spec in ASSET_SPECS:
        asset_id = spec["id"]
        if asset_id not in selected_ids:
            continue

        print(f"\n--- Building & Rendering: {asset_id} ({spec['title']}) ---")
        clear_scene()
        scene = bpy.context.scene
        render_w = spec["width"] * spec["render_scale"]
        render_h = spec["height"] * spec["render_scale"]
        setup_cycles(scene, render_w, render_h, samples=args.samples)
        setup_world_ibl(scene)

        asset_col = ensure_collection(asset_id)
        cam_cfg = BUILDERS[asset_id](asset_col)
        add_camera(
            scene,
            asset_col,
            loc=cam_cfg["cam_loc"],
            target=cam_cfg.get("target", (0, 0, 0)),
            lens=cam_cfg.get("lens", 65.0),
        )

        # Export individual GLB (meshes only, excluding lights & camera)
        bpy.ops.object.select_all(action="DESELECT")
        for obj in asset_col.objects:
            if obj.type in ("MESH", "EMPTY"):
                obj.select_set(True)
        glb_path = glb_dir / f"{asset_id}.glb"
        bpy.ops.export_scene.gltf(
            filepath=str(glb_path),
            export_format="GLB",
            use_selection=True,
            export_apply=True,
        )
        print(f"[GLB] {glb_path}")

        # Render RGBA PNG
        png_path = renders_dir / f"{asset_id}.png"
        scene.render.filepath = str(png_path)
        bpy.ops.render.render(write_still=True)
        print(f"[PNG] {png_path}")

    # Save a combined showcase .blend containing all 11 assets side by side in the review dir
    if not args.no_blend and not args.only:
        print("\n--- Building combined review .blend scene ---")
        clear_scene()
        scene = bpy.context.scene
        setup_cycles(scene, 1024, 1024, samples=64)
        setup_world_ibl(scene)
        for idx, spec in enumerate(ASSET_SPECS):
            asset_id = spec["id"]
            col = ensure_collection(asset_id)
            BUILDERS[asset_id](col)
            # Remove lights from combined showcase to keep it tidy, offset each asset on a grid
            gx = (idx % 4) * 4.0
            gy = -(idx // 4) * 4.0
            for obj in list(col.objects):
                if obj.type == "LIGHT":
                    bpy.data.objects.remove(obj, do_unlink=True)
                elif obj.parent is None:
                    obj.location.x += gx
                    obj.location.y += gy
        blend_path = review_dir / "eldorado_ui_props_all.blend"
        bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
        print(f"[BLEND] {blend_path}")

    # Trigger system Python post-processing (WebP encoding, manifest, contact sheet)
    if not args.skip_post:
        py_exe = shutil.which("python") or shutil.which("python3")
        if not py_exe:
            raise RuntimeError("System python not found in PATH for WebP post-processing.")
        cmd = [
            py_exe,
            str(Path(__file__).resolve()),
            "--postprocess",
            "--blender-version",
            blender_version,
            "--review-dir",
            str(review_dir),
        ]
        print(f"\n--- Running post-processor: {' '.join(cmd)} ---")
        subprocess.run(cmd, check=True)


# ===========================================================================
# Entry Point
# ===========================================================================

def parse_args(argv: list[str]) -> argparse.Namespace:
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    parser = argparse.ArgumentParser(description="ElDorado 2.0 3D UI Props Generator")
    parser.add_argument("--postprocess", action="store_true", help="Run Pillow WebP & manifest post-processor")
    parser.add_argument("--blender-version", default="5.2.0 LTS", help="Blender version string for manifest")
    parser.add_argument("--review-dir", default=str(DEFAULT_REVIEW_DIR), help="Out-of-repo review output dir")
    parser.add_argument("--only", default="", help="Comma-separated asset IDs to render")
    parser.add_argument("--samples", type=int, default=96, help="Cycles samples")
    parser.add_argument("--no-blend", action="store_true", help="Skip saving combined .blend")
    parser.add_argument("--skip-post", action="store_true", help="Skip running post-processor")
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args(sys.argv[1:])
    if args.postprocess:
        run_postprocess(Path(args.review_dir), args.blender_version)
    else:
        run_blender_pipeline(args)


if __name__ == "__main__":
    main()
