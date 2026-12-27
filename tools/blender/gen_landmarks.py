#!/usr/bin/env python3
"""
ElDorado 2.0 Wave 3 — Blender 5.2 3D Scene Landmarks Generator
==============================================================
Generates 6 release-grade transparent-background PNG 3D scene landmarks
matching docs/v2.0-visual-juice-and-feel-spec.md §4.1:
  1. prop_landmark_campfire_altar     (256x192 -> 32x24, homeworld)
  2. prop_landmark_obs_telescope      (256x256 -> 34x34, homeworld)
  3. prop_landmark_hourglass_stele    (192x256 -> 24x32, hourglass)
  4. prop_landmark_frost_gate         (320x256 -> 44x36, comet)
  5. prop_landmark_core_ring_pedestal (320x192 -> 48x28, hollow)
  6. prop_landmark_z_portal_arch      (224x256 -> 28x32, all / Z-Passage)

Outputs inside repo (strict zero-conflict scope):
  - public/assets/landmarks/landmark_*.png (6 files, each <= 180 KiB, total <= 800 KiB)
  - public/assets/landmarks/landmarks_manifest.json

Outputs outside repo (review workbench, never committed):
  - <review-dir>/glb/landmark_*.glb (6 individual GLB models)
  - <review-dir>/eldorado_landmarks_v3_all.blend (combined showcase .blend)
  - <review-dir>/renders_png/landmark_*.png (2x high-res transparent renders)
  - <review-dir>/contact_sheet.png (dark-gray checkerboard QA overview + 1:1 strip)

Usage (inside Blender 5.2):
  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --factory-startup --python tools/blender/gen_landmarks.py

Optional flags after `--`:
  --only prop_landmark_campfire_altar,prop_landmark_frost_gate
  --samples 96                          Cycles SPP (default: 96)
  --supersample 2                       Supersample multiplier (default: 2)
  --review-dir <path>                   Out-of-repo review directory
  --no-blend                            Skip saving combined .blend
"""

from __future__ import annotations

import argparse
import io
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
# Asset Registry (Single Source of Truth aligned with Spec §4.1)
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parents[2]
LANDMARKS_DIR = REPO_ROOT / "public" / "assets" / "landmarks"
MANIFEST_PATH = LANDMARKS_DIR / "landmarks_manifest.json"
DEFAULT_REVIEW_DIR = Path(
    r"C:\Users\ChaosLuna\AppData\Roaming\orca\chat-scratch"
    r"\2a40a59f0ba6cbd1dfb0f59115c99f2c\eldorado_landmarks_v3_review"
)

STYLE_TAG = "blender-5.2:cycles-ortho-pixel"
SINGLE_MAX_BYTES = 180 * 1024  # 180 KiB strict limit per §4.1
TOTAL_MAX_BYTES = 800 * 1024   # 800 KiB combined 6-landmark limit per §4.1

LANDMARK_SPECS: list[dict[str, Any]] = [
    {
        "id": "prop_landmark_campfire_altar",
        "slug": "landmark_campfire_altar",
        "file": "landmark_campfire_altar.png",
        "title": "壁炉星营地篝火坛",
        "planet": "homeworld",
        "width": 256,
        "height": 192,
        "logicalWidth": 32,
        "logicalHeight": 24,
        "maxBytes": SINGLE_MAX_BYTES,
        "anchor": {"x": 0.50, "y": 0.94},
        "worldCoords": {"x": 104, "y": 155},
        "zSlice": 2,
        "hollowCenter": False,
        "reusablePlacements": [],
        "usage": "壁炉星正面 L1 营地篝火石坛（无大团火焰，预留实时 FIRE 粒子叠加）",
    },
    {
        "id": "prop_landmark_obs_telescope",
        "slug": "landmark_obs_telescope",
        "file": "landmark_obs_telescope.png",
        "title": "壁炉星观测站折射望远镜",
        "planet": "homeworld",
        "width": 256,
        "height": 256,
        "logicalWidth": 34,
        "logicalHeight": 34,
        "maxBytes": SINGLE_MAX_BYTES,
        "anchor": {"x": 0.42, "y": 0.96},
        "worldCoords": {"x": 469, "y": 107},
        "zSlice": 2,
        "hollowCenter": False,
        "reusablePlacements": [],
        "usage": "壁炉星正面 L1 观测站屋顶穹顶东侧黄铜折射天文望远镜",
    },
    {
        "id": "prop_landmark_hourglass_stele",
        "slug": "landmark_hourglass_stele",
        "file": "landmark_hourglass_stele.png",
        "title": "沙漏星风蚀砂岩方尖碑",
        "planet": "hourglass",
        "width": 192,
        "height": 256,
        "logicalWidth": 24,
        "logicalHeight": 32,
        "maxBytes": SINGLE_MAX_BYTES,
        "anchor": {"x": 0.50, "y": 0.96},
        "worldCoords": {"x": 136, "y": 92},
        "zSlice": 2,
        "hollowCenter": False,
        "reusablePlacements": [
            {"planet": "hourglass", "label": "hg_freq_stele", "x": 286, "y": 126, "zSlice": 2, "scale": 1.0}
        ],
        "usage": "沙漏星正面 L1 着陆观测台砂岩沙漏石碑（可复用于 hg_freq_stele）",
    },
    {
        "id": "prop_landmark_frost_gate",
        "slug": "landmark_frost_gate",
        "file": "landmark_frost_gate.png",
        "title": "冰彗星北裂隙霜晶门扉",
        "planet": "comet",
        "width": 320,
        "height": 256,
        "logicalWidth": 44,
        "logicalHeight": 36,
        "maxBytes": SINGLE_MAX_BYTES,
        "anchor": {"x": 0.50, "y": 0.95},
        "worldCoords": {"x": 258, "y": 96},
        "zSlice": 2,
        "hollowCenter": True,
        "hollowProbeBox": (0.38, 0.42, 0.62, 0.86),
        "reusablePlacements": [
            {"planet": "comet", "label": "comet_core_seal_door", "x": 950, "y": 96, "zSlice": 2, "scale": 0.85}
        ],
        "usage": "冰彗星正面 L1 北裂隙霜晶主入口（中空透明通道，不遮挡内部 THICK_ICE 融冰）",
    },
    {
        "id": "prop_landmark_core_ring_pedestal",
        "slug": "landmark_core_ring_pedestal",
        "file": "landmark_core_ring_pedestal.png",
        "title": "碎空星奇点星象仪环座",
        "planet": "hollow",
        "width": 320,
        "height": 192,
        "logicalWidth": 48,
        "logicalHeight": 28,
        "maxBytes": SINGLE_MAX_BYTES,
        "anchor": {"x": 0.50, "y": 0.82},
        "worldCoords": {"x": 320, "y": 228},
        "zSlice": 2,
        "hollowCenter": True,
        "hollowProbeBox": (0.43, 0.36, 0.57, 0.60),
        "reusablePlacements": [
            {"planet": "hollow", "label": "backVortex", "x": 976, "y": 105, "zSlice": 2, "scale": 0.72}
        ],
        "usage": "碎空星正面 L2 奇点圣殿悬浮玄武岩环座与黄铜星象仪陀螺环（中心镂空露出奇点漩涡）",
    },
    {
        "id": "prop_landmark_z_portal_arch",
        "slug": "landmark_z_portal_arch",
        "file": "landmark_z_portal_arch.png",
        "title": "跨切面 Z-Passage 古代拱门",
        "planet": "all",
        "primaryPlanet": "homeworld",
        "width": 224,
        "height": 256,
        "logicalWidth": 28,
        "logicalHeight": 32,
        "maxBytes": SINGLE_MAX_BYTES,
        "anchor": {"x": 0.50, "y": 0.96},
        "worldCoords": {"x": 402, "y": 152},
        "zSlice": 2,
        "zRange": [2, 3],
        "hollowCenter": True,
        "hollowProbeBox": (0.38, 0.36, 0.62, 0.82),
        "reusablePlacements": [
            {"planet": "homeworld", "label": "homeworld_back", "x": 1098, "y": 206, "zSlice": 2, "scale": 1.0},
            {"planet": "hourglass", "label": "hg_zp_mid_gallery", "x": 432, "y": 152, "zSlice": 2, "scale": 1.0},
            {"planet": "comet", "label": "cm_zp_ice_gallery", "x": 224, "y": 166, "zSlice": 2, "scale": 1.0},
            {"planet": "hollow", "label": "hollow_back_passage", "x": 936, "y": 96, "zSlice": 2, "scale": 1.0},
        ],
        "usage": "跨四星通用 Z-Passage 2.5D 纵深拱门框（中心 100% 镂空透视 Z+1/Z-1 切面）",
    },
]


# ===========================================================================
# MODE 2: System Python Post-Processor (Halo-Free RGBA PNG + Manifest + Contact Sheet)
# ===========================================================================

def _premul_downsample_rgba(img_rgba, target_w: int, target_h: int):
    """Premultiplied-alpha area/Lanczos downsample that guarantees ZERO gray/white halo."""
    import numpy as np
    from PIL import Image

    arr = np.asarray(img_rgba, dtype=np.float32) / 255.0
    src_h, src_w, _ = arr.shape
    rgb = arr[:, :, :3]
    a = arr[:, :, 3:4]
    premul = np.concatenate([rgb * a, a], axis=-1)

    if src_w % target_w == 0 and src_h % target_h == 0 and (src_w // target_w) == (src_h // target_h):
        f = src_w // target_w
        ds = premul.reshape(target_h, f, target_w, f, 4).mean(axis=(1, 3))
    else:
        # Channel-wise Lanczos on premultiplied float buffers
        chans = []
        for c in range(4):
            ch_img = Image.fromarray(premul[:, :, c], mode="F")
            ch_rs = ch_img.resize((target_w, target_h), Image.Resampling.LANCZOS)
            chans.append(np.asarray(ch_rs, dtype=np.float32))
        ds = np.stack(chans, axis=-1)

    out_a = np.clip(ds[:, :, 3:4], 0.0, 1.0)
    out_rgb = np.zeros_like(ds[:, :, :3])
    mask = out_a[:, :, 0] > 1e-4
    out_rgb[mask] = np.clip(ds[:, :, :3][mask] / out_a[mask], 0.0, 1.0)

    # Clean edge alpha: eliminate micro-alpha haze (< 3.5%) and snap near-opaque (> 97.5%)
    a2 = out_a[:, :, 0]
    a2 = np.where(a2 < 0.035, 0.0, a2)
    a2 = np.clip((a2 - 0.025) / 0.955, 0.0, 1.0)
    a2 = np.where(a2 > 0.975, 1.0, a2)
    zero_mask = a2 <= 0.0
    out_rgb[zero_mask] = 0.0

    out_u8 = np.zeros((target_h, target_w, 4), dtype=np.uint8)
    out_u8[:, :, :3] = np.round(np.clip(out_rgb, 0.0, 1.0) * 255.0).astype(np.uint8)
    out_u8[:, :, 3] = np.round(np.clip(a2, 0.0, 1.0) * 255.0).astype(np.uint8)
    return Image.fromarray(out_u8, mode="RGBA")


def _save_compact_rgba_png(img_rgba, out_path: Path, max_bytes: int) -> tuple[int, str]:
    """Save clean RGBA PNG strictly <= max_bytes, preferring lossless 32-bit RGBA."""
    buf = io.BytesIO()
    img_rgba.save(buf, format="PNG", optimize=True, compress_level=9)
    data = buf.getvalue()
    if len(data) <= max_bytes:
        out_path.write_bytes(data)
        return len(data), "rgba32-lossless"

    # Fallback: gently quantize RGB on opaque pixels while keeping alpha intact (only if > 180 KiB)
    from PIL import Image
    for colors in (256, 224, 192, 160):
        q_img = img_rgba.quantize(colors=colors, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
        q_buf = io.BytesIO()
        q_img.save(q_buf, format="PNG", optimize=True, compress_level=9)
        q_data = q_buf.getvalue()
        if len(q_data) <= max_bytes:
            out_path.write_bytes(q_data)
            return len(q_data), f"palette-{colors}"

    raise RuntimeError(f"Unable to compress {out_path.name} under {max_bytes} B (got {len(data)} B)")


def run_postprocess(review_dir: Path, blender_version: str) -> None:
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont

    renders_dir = review_dir / "renders_png"
    LANDMARKS_DIR.mkdir(parents=True, exist_ok=True)
    review_dir.mkdir(parents=True, exist_ok=True)

    manifest_assets: list[dict[str, Any]] = []
    report_rows: list[dict[str, Any]] = []

    for spec in LANDMARK_SPECS:
        slug = spec["slug"]
        png_src = renders_dir / f"{slug}.png"
        if not png_src.exists():
            raise FileNotFoundError(f"Missing rendered high-res PNG: {png_src}")

        target_w = spec["width"]
        target_h = spec["height"]
        max_bytes = spec["maxBytes"]
        out_png = LANDMARKS_DIR / spec["file"]

        raw_img = Image.open(png_src).convert("RGBA")
        if raw_img.size != (target_w, target_h):
            final_img = _premul_downsample_rgba(raw_img, target_w, target_h)
        else:
            final_img = _premul_downsample_rgba(raw_img, target_w, target_h)

        # Verify opaque bounding box & margins
        alpha_arr = np.asarray(final_img.getchannel("A"), dtype=np.uint8)
        ys, xs = np.where(alpha_arr > 12)
        if len(xs) == 0:
            raise RuntimeError(f"Landmark {slug} rendered completely transparent!")
        x_min, x_max = int(xs.min()), int(xs.max()) + 1
        y_min, y_max = int(ys.min()), int(ys.max()) + 1

        left_m = x_min / target_w * 100.0
        top_m = y_min / target_h * 100.0
        right_m = (target_w - x_max) / target_w * 100.0
        bottom_m = (target_h - y_max) / target_h * 100.0
        min_m = min(left_m, top_m, right_m, bottom_m)

        # Verify hollow center transparency for portals & ring pedestal
        hollow_clear_pct = None
        if spec.get("hollowCenter") and "hollowProbeBox" in spec:
            fx0, fy0, fx1, fy1 = spec["hollowProbeBox"]
            px0, py0 = int(fx0 * target_w), int(fy0 * target_h)
            px1, py1 = int(fx1 * target_w), int(fy1 * target_h)
            probe = alpha_arr[py0:py1, px0:px1]
            hollow_clear_pct = float((probe == 0).mean() * 100.0)

        final_bytes, enc_mode = _save_compact_rgba_png(final_img, out_png, max_bytes)

        # Re-open saved PNG to validate PNG magic, dimensions & alpha band
        check_bytes = out_png.read_bytes()
        assert check_bytes[:8] == b"\x89PNG\r\n\x1a\n", f"{out_png.name} invalid PNG signature"
        check_img = Image.open(out_png)
        assert check_img.size == (target_w, target_h), f"{out_png.name} size mismatch {check_img.size}"
        assert "A" in check_img.convert("RGBA").getbands(), f"{out_png.name} missing alpha"

        asset_entry: dict[str, Any] = {
            "id": spec["id"],
            "title": spec["title"],
            "file": spec["file"],
            "path": f"public/assets/landmarks/{spec['file']}",
            "webPath": f"/assets/landmarks/{spec['file']}",
            "format": "png",
            "planet": spec["planet"],
            "width": target_w,
            "height": target_h,
            "logicalWidth": spec["logicalWidth"],
            "logicalHeight": spec["logicalHeight"],
            "bytes": final_bytes,
            "maxBytes": max_bytes,
            "anchor": spec["anchor"],
            "worldCoords": spec["worldCoords"],
            "zSlice": spec["zSlice"],
            "hollowCenter": spec["hollowCenter"],
            "usage": spec["usage"],
        }
        if "primaryPlanet" in spec:
            asset_entry["primaryPlanet"] = spec["primaryPlanet"]
        if "zRange" in spec:
            asset_entry["zRange"] = spec["zRange"]
        if spec["reusablePlacements"]:
            asset_entry["reusablePlacements"] = spec["reusablePlacements"]

        manifest_assets.append(asset_entry)
        report_rows.append(
            {
                "spec": spec,
                "png_path": out_png,
                "bytes": final_bytes,
                "enc_mode": enc_mode,
                "margins": (left_m, top_m, right_m, bottom_m),
                "min_margin": min_m,
                "hollow_clear_pct": hollow_clear_pct,
            }
        )
        hollow_str = f"  hollow_clear={hollow_clear_pct:5.1f}%" if hollow_clear_pct is not None else ""
        print(
            f"[OK] {spec['id']:33s} {target_w}x{target_h}  "
            f"{final_bytes:6d} B ({final_bytes/1024:5.1f} KiB / 180 KiB, {enc_mode})  "
            f"margins L={left_m:4.1f}% T={top_m:4.1f}% R={right_m:4.1f}% B={bottom_m:4.1f}%{hollow_str}"
        )

    total_bytes = sum(r["bytes"] for r in report_rows)
    if total_bytes > TOTAL_MAX_BYTES:
        raise RuntimeError(f"Combined 6 landmarks ({total_bytes} B) exceed 800 KiB budget ({TOTAL_MAX_BYTES} B)")
    print(f"[OK] Combined 6 landmarks total: {total_bytes} B ({total_bytes / 1024:.1f} KiB / 800 KiB)")

    landmarks_map: dict[str, Any] = {}
    for item in manifest_assets:
        entry = dict(item)
        entry["path"] = item["webPath"]
        entry["repoPath"] = item["path"]
        landmarks_map[item["id"]] = entry

    manifest_data = {
        "version": "2.0.0",
        "wave": "wave-3-landmarks",
        "generator": "tools/blender/gen_landmarks.py",
        "blenderVersion": blender_version,
        "style": STYLE_TAG,
        "summary": {
            "count": len(manifest_assets),
            "totalBytes": total_bytes,
            "singleBudgetBytes": SINGLE_MAX_BYTES,
            "totalBudgetBytes": TOTAL_MAX_BYTES,
        },
        "landmarks": landmarks_map,
        "assets": manifest_assets,
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest_data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"[OK] Wrote manifest: {MANIFEST_PATH}")

    # -----------------------------------------------------------------------
    # Build Contact Sheet (dark-gray checkerboard + metadata + 1:1 & logical strip)
    # -----------------------------------------------------------------------
    cell_w, cell_h = 408, 410
    pad = 22
    header_h = 68
    strip_h = 228
    cols, rows = 3, 2
    sheet_w = pad + cols * (cell_w + pad)
    sheet_h = header_h + pad + rows * (cell_h + pad) + strip_h + pad

    sheet = Image.new("RGB", (sheet_w, sheet_h), (18, 20, 26))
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
    font_label = load_font(13)
    font_sub = load_font(12)
    font_tiny = load_font(11)

    draw.text(
        (pad, 14),
        f"ElDorado 2.0 Wave 3 — 6 Scene 3D Landmarks ({STYLE_TAG}) | Blender {blender_version}",
        fill=(244, 218, 162),
        font=font_title,
    )
    draw.text(
        (pad, 44),
        f"Cycles OPTIX + OpenImageDenoise + AgX Medium High Contrast | Film Transparent RGBA | Total: {total_bytes/1024:.1f} / 800 KiB",
        fill=(160, 185, 210),
        font=font_sub,
    )

    def make_checker(w: int, h: int, sq: int = 14) -> Image.Image:
        ck = Image.new("RGB", (w, h), (36, 40, 48))
        d = ImageDraw.Draw(ck)
        for y in range(0, h, sq):
            for x in range(0, w, sq):
                if ((x // sq) + (y // sq)) % 2 == 1:
                    d.rectangle([x, y, x + sq - 1, y + sq - 1], fill=(52, 56, 66))
        return ck

    box_w, box_h = 368, 276

    for idx, row in enumerate(report_rows):
        spec = row["spec"]
        c = idx % cols
        r = idx // cols
        x0 = pad + c * (cell_w + pad)
        y0 = header_h + pad + r * (cell_h + pad)

        draw.rounded_rectangle(
            [x0, y0, x0 + cell_w, y0 + cell_h],
            radius=10,
            fill=(28, 31, 40),
            outline=(92, 78, 54),
            width=2,
        )

        px = x0 + (cell_w - box_w) // 2
        py = y0 + 14
        tile = make_checker(box_w, box_h, 14).convert("RGBA")

        im = Image.open(row["png_path"]).convert("RGBA")
        # Fit inside box_w x box_h preserving aspect ratio (1:1 or slight fit)
        scale = min((box_w - 16) / im.width, (box_h - 16) / im.height)
        disp_w = int(round(im.width * scale))
        disp_h = int(round(im.height * scale))
        disp = im if (disp_w == im.width and disp_h == im.height) else im.resize((disp_w, disp_h), Image.Resampling.LANCZOS)
        ox = (box_w - disp_w) // 2
        oy = (box_h - disp_h) // 2
        tile.alpha_composite(disp, (ox, oy))

        # Subtle frame outline of the exact PNG bounds + tiny golden anchor cross on border
        td = ImageDraw.Draw(tile)
        td.rectangle([ox, oy, ox + disp_w - 1, oy + disp_h - 1], outline=(115, 130, 155, 180), width=1)
        ax_px = ox + int(round(spec["anchor"]["x"] * disp_w))
        ay_px = oy + int(round(spec["anchor"]["y"] * disp_h))
        td.line([(ax_px - 8, ay_px), (ax_px + 8, ay_px)], fill=(255, 212, 92, 230), width=2)
        td.line([(ax_px, ay_px - 8), (ax_px, ay_px + 8)], fill=(255, 212, 92, 230), width=2)

        sheet.paste(tile.convert("RGB"), (px, py))
        draw.rectangle([px, py, px + box_w - 1, py + box_h - 1], outline=(88, 94, 110), width=1)

        ty = py + box_h + 10
        draw.text((x0 + 16, ty), f"{spec['slug']}  ({spec['title']})", fill=(248, 240, 224), font=font_label)
        kb = row["bytes"] / 1024.0
        lm, tm, rm, bm = row["margins"]
        draw.text(
            (x0 + 16, ty + 24),
            f"{spec['width']}x{spec['height']} -> {spec['logicalWidth']}x{spec['logicalHeight']}px  |  {kb:.1f}/180 KiB",
            fill=(160, 216, 238),
            font=font_sub,
        )
        draw.text(
            (x0 + 16, ty + 46),
            f"planet: {spec['planet']} @ ({spec['worldCoords']['x']},{spec['worldCoords']['y']},Z={spec['zSlice']})  anchor=({spec['anchor']['x']:.2f},{spec['anchor']['y']:.2f})",
            fill=(226, 198, 134),
            font=font_tiny,
        )
        hollow_txt = f" | hollow {row['hollow_clear_pct']:.0f}%" if row["hollow_clear_pct"] is not None else ""
        draw.text(
            (x0 + 16, ty + 68),
            f"margins L:{lm:.1f}% T:{tm:.1f}% R:{rm:.1f}% B:{bm:.1f}%{hollow_txt}",
            fill=(152, 210, 168) if row["min_margin"] >= 3.0 else (255, 136, 118),
            font=font_tiny,
        )

    # Bottom 1:1 & Game-Scale Preview Strip
    sy = header_h + pad + rows * (cell_h + pad)
    strip_w = sheet_w - 2 * pad
    draw.rounded_rectangle(
        [pad, sy, pad + strip_w, sy + strip_h],
        radius=10,
        fill=(24, 27, 36),
        outline=(118, 94, 54),
        width=2,
    )
    draw.text(
        (pad + 18, sy + 12),
        "1:1 Native Scale & In-Game 2x Logical Scale Preview Strip (Check Silhouette Readability & Alpha Cleanliness)",
        fill=(244, 214, 148),
        font=font_label,
    )

    # Row A: 50% native (clean medium strip) + Row B: 2x logical pixel size on deep indie night sky
    slot_w = (strip_w - 36) // 6
    for idx, row in enumerate(report_rows):
        spec = row["spec"]
        im = Image.open(row["png_path"]).convert("RGBA")
        sx = pad + 18 + idx * slot_w

        # Native 1:1 cropped/fitted box (max 156x118 on dark checkerboard)
        nw = min(im.width, 152)
        nh = min(im.height, 114)
        sc = min(nw / im.width, nh / im.height)
        sw, sh = int(round(im.width * sc)), int(round(im.height * sc))
        ck = make_checker(158, 122, 8).convert("RGBA")
        ck.alpha_composite(im.resize((sw, sh), Image.Resampling.LANCZOS), ((158 - sw) // 2, (122 - sh) // 2))
        sheet.paste(ck.convert("RGB"), (sx, sy + 40))
        draw.rectangle([sx, sy + 40, sx + 157, sy + 161], outline=(76, 82, 98), width=1)

        # In-game logical 1x & 2x preview on dark starry terrain backdrop
        lw, lh = spec["logicalWidth"], spec["logicalHeight"]
        bg_box = Image.new("RGBA", (158, 48), (22, 28, 42, 255))
        im_1x = im.resize((lw, lh), Image.Resampling.LANCZOS)
        im_2x = im.resize((lw * 2, lh * 2), Image.Resampling.LANCZOS)
        # Fit 2x inside 44px height if taller
        if im_2x.height > 44:
            r2 = 44 / im_2x.height
            im_2x = im.resize((int(round(im_2x.width * r2)), 44), Image.Resampling.LANCZOS)
        bg_box.alpha_composite(im_1x, (10, (48 - im_1x.height) // 2))
        bg_box.alpha_composite(im_2x, (10 + lw + 12, (48 - im_2x.height) // 2))
        sheet.paste(bg_box.convert("RGB"), (sx, sy + 168))
        draw.rectangle([sx, sy + 168, sx + 157, sy + 215], outline=(76, 88, 112), width=1)

    contact_path = review_dir / "contact_sheet.png"
    sheet.save(contact_path, format="PNG")
    print(f"[OK] Wrote contact sheet: {contact_path}")


# ===========================================================================
# MODE 1: Blender 5.2 Modeling, Shading, Lighting, Rendering & GLB Export
# ===========================================================================

def run_blender_pipeline(args: argparse.Namespace) -> None:
    import bmesh
    import bpy
    from mathutils import Euler, Matrix, Vector

    review_dir = Path(args.review_dir)
    renders_dir = review_dir / "renders_png"
    glb_dir = review_dir / "glb"
    renders_dir.mkdir(parents=True, exist_ok=True)
    glb_dir.mkdir(parents=True, exist_ok=True)
    LANDMARKS_DIR.mkdir(parents=True, exist_ok=True)

    blender_version = bpy.app.version_string
    print(f"=== ElDorado 2.0 Wave 3 Landmarks Pipeline | Blender {blender_version} ===")

    # -----------------------------------------------------------------------
    # Material Library (Unified Aged Brass + Indigo Stone + Planet Biomes)
    # -----------------------------------------------------------------------

    def get_bsdf_and_out(mat):
        if mat.node_tree is None:
            mat.use_nodes = True
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        if bsdf is None:
            bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        if out is None:
            out = nt.nodes.new("ShaderNodeOutputMaterial")
        return nt, bsdf, out

    def set_color_ramp(ramp_node, stops, interpolation: str = "LINEAR"):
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

    def make_aged_brass(
        name: str = "AgedBrass",
        color=(0.79, 0.56, 0.24, 1.0),
        dark_color=(0.36, 0.22, 0.08, 1.0),
        metallic: float = 0.92,
        rough_min: float = 0.16,
        rough_max: float = 0.34,
        bump_strength: float = 0.08,
    ):
        mat = bpy.data.materials.new(name=name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        tc = nt.nodes.new("ShaderNodeTexCoord")
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 16.0
        noise.inputs["Detail"].default_value = 7.0
        noise.inputs["Roughness"].default_value = 0.6

        ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
        ao.samples = 8
        ao.inputs["Distance"].default_value = 0.32

        mix_c = nt.nodes.new("ShaderNodeMix")
        mix_c.data_type = "RGBA"
        mix_c.inputs["A"].default_value = dark_color
        mix_c.inputs["B"].default_value = color

        map_r = nt.nodes.new("ShaderNodeMapRange")
        map_r.inputs["From Min"].default_value = 0.25
        map_r.inputs["From Max"].default_value = 0.78
        map_r.inputs["To Min"].default_value = rough_min
        map_r.inputs["To Max"].default_value = rough_max

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = 0.018

        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(ao.outputs["AO"], mix_c.inputs["Factor"])
        nt.links.new(mix_c.outputs["Result"], bsdf.inputs["Base Color"])
        nt.links.new(noise.outputs["Fac"], map_r.inputs["Value"])
        nt.links.new(map_r.outputs["Result"], bsdf.inputs["Roughness"])
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Coat Weight"].default_value = 0.24
        bsdf.inputs["Coat Roughness"].default_value = 0.14
        return mat

    def make_indigo_stone(
        name: str = "IndigoAncientStone",
        crevice=(0.06, 0.08, 0.15, 1.0),
        mid=(0.18, 0.23, 0.36, 1.0),
        edge=(0.34, 0.40, 0.56, 1.0),
        roughness: float = 0.74,
        bump_strength: float = 0.30,
    ):
        """Carved ancient indigo-slate stone (#5d6b8e family) with AO & chiseled micro-fractures."""
        mat = bpy.data.materials.new(name=name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        tc = nt.nodes.new("ShaderNodeTexCoord")

        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 9.0
        noise.inputs["Detail"].default_value = 8.0
        noise.inputs["Roughness"].default_value = 0.65

        vor = nt.nodes.new("ShaderNodeTexVoronoi")
        vor.feature = "DISTANCE_TO_EDGE"
        vor.inputs["Scale"].default_value = 6.5

        mix_f = nt.nodes.new("ShaderNodeMix")
        mix_f.data_type = "FLOAT"
        mix_f.inputs["Factor"].default_value = 0.30

        ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
        ao.samples = 8
        ao.inputs["Distance"].default_value = 0.45

        mul_ao = nt.nodes.new("ShaderNodeMath")
        mul_ao.operation = "MULTIPLY"

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.14, crevice),
                (0.52, mid),
                (0.88, edge),
            ],
        )

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = 0.025

        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])
        nt.links.new(noise.outputs["Fac"], mix_f.inputs[2])
        nt.links.new(vor.outputs["Distance"], mix_f.inputs[3])
        nt.links.new(mix_f.outputs[0], mul_ao.inputs[0])
        nt.links.new(ao.outputs["AO"], mul_ao.inputs[1])
        nt.links.new(mul_ao.outputs["Value"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(mix_f.outputs[0], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

        bsdf.inputs["Metallic"].default_value = 0.04
        bsdf.inputs["Roughness"].default_value = roughness
        return mat

    def make_sandstone_mat(name: str = "ErodedSandstone"):
        """Wind-eroded warm ochre sandstone with horizontal stratification & golden sand dust."""
        mat = bpy.data.materials.new(name=name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        tc = nt.nodes.new("ShaderNodeTexCoord")

        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (1.0, 1.0, 1.5)

        wave = nt.nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.bands_direction = "Z"
        wave.inputs["Scale"].default_value = 1.35
        wave.inputs["Distortion"].default_value = 6.8
        wave.inputs["Detail"].default_value = 6.0

        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 10.5
        noise.inputs["Detail"].default_value = 8.0

        mix_f = nt.nodes.new("ShaderNodeMix")
        mix_f.data_type = "FLOAT"
        mix_f.inputs["Factor"].default_value = 0.64

        ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
        ao.samples = 8
        ao.inputs["Distance"].default_value = 0.40

        mul_ao = nt.nodes.new("ShaderNodeMath")
        mul_ao.operation = "MULTIPLY"

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.14, (0.20, 0.11, 0.045, 1.0)),
                (0.48, (0.50, 0.31, 0.14, 1.0)),
                (0.76, (0.72, 0.50, 0.23, 1.0)),
                (0.95, (0.86, 0.68, 0.34, 1.0)),
            ],
        )

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.36
        bump.inputs["Distance"].default_value = 0.028

        nt.links.new(tc.outputs["Object"], mapping.inputs["Vector"])
        nt.links.new(mapping.outputs["Vector"], wave.inputs["Vector"])
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(wave.outputs["Fac"], mix_f.inputs[2])
        nt.links.new(noise.outputs["Fac"], mix_f.inputs[3])
        nt.links.new(mix_f.outputs[0], mul_ao.inputs[0])
        nt.links.new(ao.outputs["AO"], mul_ao.inputs[1])
        nt.links.new(mul_ao.outputs["Value"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(mix_f.outputs[0], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

        bsdf.inputs["Metallic"].default_value = 0.02
        bsdf.inputs["Roughness"].default_value = 0.80
        return mat

    def make_basalt_mat(name: str = "VioletBlackBasalt"):
        """Fractured deep purple-black obsidian-basalt for the Hollow Core pedestal."""
        mat = bpy.data.materials.new(name=name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        tc = nt.nodes.new("ShaderNodeTexCoord")

        vor = nt.nodes.new("ShaderNodeTexVoronoi")
        vor.feature = "DISTANCE_TO_EDGE"
        vor.inputs["Scale"].default_value = 5.5

        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 11.0
        noise.inputs["Detail"].default_value = 7.0

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.15, (0.04, 0.028, 0.075, 1.0)),
                (0.55, (0.11, 0.075, 0.19, 1.0)),
                (0.90, (0.24, 0.16, 0.36, 1.0)),
            ],
        )

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.32
        bump.inputs["Distance"].default_value = 0.025

        nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(vor.outputs["Distance"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

        bsdf.inputs["Metallic"].default_value = 0.14
        bsdf.inputs["Roughness"].default_value = 0.38
        bsdf.inputs["Coat Weight"].default_value = 0.45
        bsdf.inputs["Coat Roughness"].default_value = 0.18
        return mat

    def make_charred_wood(name: str = "CharredLog"):
        """Scorched cedar firewood with deep charcoal bark and subtle warm ember cracks."""
        mat = bpy.data.materials.new(name=name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        tc = nt.nodes.new("ShaderNodeTexCoord")
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (4.5, 4.5, 1.2)

        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 9.0
        noise.inputs["Detail"].default_value = 8.0

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.20, (0.04, 0.025, 0.018, 1.0)),
                (0.55, (0.16, 0.075, 0.032, 1.0)),
                (0.86, (0.28, 0.13, 0.052, 1.0)),
            ],
        )

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.28
        bump.inputs["Distance"].default_value = 0.02

        nt.links.new(tc.outputs["Object"], mapping.inputs["Vector"])
        nt.links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
        nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

        bsdf.inputs["Roughness"].default_value = 0.84
        return mat

    def make_dark_iron(name: str = "CastIron"):
        mat = bpy.data.materials.new(name=name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        tc = nt.nodes.new("ShaderNodeTexCoord")
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 20.0
        noise.inputs["Detail"].default_value = 5.0
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.12
        bump.inputs["Distance"].default_value = 0.015
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

        bsdf.inputs["Base Color"].default_value = (0.11, 0.13, 0.17, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.86
        bsdf.inputs["Roughness"].default_value = 0.40
        bsdf.inputs["Coat Weight"].default_value = 0.15
        return mat

    def make_emissive_mat(
        name: str,
        color=(1.0, 0.72, 0.24, 1.0),
        strength: float = 3.2,
        core_color=None,
    ):
        mat = bpy.data.materials.new(name=name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        bsdf.inputs["Base Color"].default_value = (color[0] * 0.25, color[1] * 0.25, color[2] * 0.25, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.20
        bsdf.inputs["Emission Strength"].default_value = strength
        if core_color is not None:
            lw = nt.nodes.new("ShaderNodeLayerWeight")
            lw.inputs["Blend"].default_value = 0.45
            mix_c = nt.nodes.new("ShaderNodeMix")
            mix_c.data_type = "RGBA"
            mix_c.inputs["A"].default_value = core_color
            mix_c.inputs["B"].default_value = color
            nt.links.new(lw.outputs["Facing"], mix_c.inputs["Factor"])
            nt.links.new(mix_c.outputs["Result"], bsdf.inputs["Emission Color"])
        else:
            bsdf.inputs["Emission Color"].default_value = color
        return mat

    def make_frost_crystal_mat(
        name: str = "FrostCrystal",
        base_color=(0.30, 0.86, 1.0, 1.0),
        emit_color=(0.14, 0.78, 1.0, 1.0),
        emit_strength: float = 2.0,
        transmission: float = 0.62,
    ):
        mat = bpy.data.materials.new(name=name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        bsdf.inputs["Base Color"].default_value = base_color
        bsdf.inputs["Roughness"].default_value = 0.08
        bsdf.inputs["IOR"].default_value = 1.38
        bsdf.inputs["Transmission Weight"].default_value = transmission
        bsdf.inputs["Coat Weight"].default_value = 0.95
        bsdf.inputs["Coat Roughness"].default_value = 0.04
        bsdf.inputs["Subsurface Weight"].default_value = 0.22

        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.inputs["Blend"].default_value = 0.42
        mul = nt.nodes.new("ShaderNodeMath")
        mul.operation = "MULTIPLY"
        mul.inputs[1].default_value = emit_strength

        nt.links.new(lw.outputs["Facing"], mul.inputs[0])
        bsdf.inputs["Emission Color"].default_value = emit_color
        nt.links.new(mul.outputs["Value"], bsdf.inputs["Emission Strength"])
        return mat

    def make_coated_lens_mat(name: str = "SapphireCoatedLens"):
        """Deep blue multi-coated telescope objective lens with cyan-indigo optical sheen."""
        mat = bpy.data.materials.new(name=name)
        nt, bsdf, _ = get_bsdf_and_out(mat)
        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.inputs["Blend"].default_value = 0.36
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.05, (0.015, 0.08, 0.26, 1.0)),
                (0.55, (0.04, 0.26, 0.68, 1.0)),
                (0.92, (0.28, 0.80, 1.0, 1.0)),
            ],
        )
        nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Metallic"].default_value = 0.22
        bsdf.inputs["Roughness"].default_value = 0.04
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.02
        bsdf.inputs["Emission Strength"].default_value = 0.85
        return mat

    def make_clear_glass_mat(name: str = "HourglassGlass", tint=(0.94, 0.98, 1.0, 1.0)):
        mat = bpy.data.materials.new(name=name)
        nt, bsdf, out = get_bsdf_and_out(mat)
        transp = nt.nodes.new("ShaderNodeBsdfTransparent")
        transp.inputs["Color"].default_value = tint

        bsdf.inputs["Base Color"].default_value = tint
        bsdf.inputs["Roughness"].default_value = 0.05
        bsdf.inputs["IOR"].default_value = 1.48
        bsdf.inputs["Transmission Weight"].default_value = 0.90
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.03

        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.inputs["Blend"].default_value = 0.34
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        set_color_ramp(
            ramp,
            [
                (0.0, (0.16, 0.16, 0.16, 1.0)),
                (0.84, (0.92, 0.92, 0.92, 1.0)),
            ],
        )
        mix_s = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], mix_s.inputs["Fac"])
        nt.links.new(transp.outputs["BSDF"], mix_s.inputs[1])
        nt.links.new(bsdf.outputs["BSDF"], mix_s.inputs[2])
        nt.links.new(mix_s.outputs["Shader"], out.inputs["Surface"])
        return mat

    # -----------------------------------------------------------------------
    # Scene, Geometry & Auto-Framing Ortho Camera Helpers
    # -----------------------------------------------------------------------

    def clear_scene():
        bpy.ops.wm.read_factory_settings(use_empty=True)

    def ensure_collection(name: str):
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
        return col

    def create_mesh_obj(name: str, bm: bmesh.types.BMesh, col, mat=None, smooth: bool = True, parent=None):
        mesh = bpy.data.meshes.new(name)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.normal_update()
        bm.to_mesh(mesh)
        bm.free()
        if smooth and len(mesh.polygons) > 0:
            mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        obj = bpy.data.objects.new(name, mesh)
        col.objects.link(obj)
        if mat is not None:
            obj.data.materials.append(mat)
        if parent is not None:
            obj.parent = parent
        return obj

    def add_bevel(obj, width: float = 0.018, segments: int = 2):
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = width
        mod.segments = segments
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(28)
        return mod

    def add_box(name, col, size=(1, 1, 1), loc=(0, 0, 0), rot=(0, 0, 0), mat=None, bevel=0.0, parent=None):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x *= size[0]
            v.co.y *= size[1]
            v.co.z *= size[2]
        obj = create_mesh_obj(name, bm, col, mat, smooth=False, parent=parent)
        obj.location = loc
        obj.rotation_euler = rot
        if bevel > 0.0:
            add_bevel(obj, width=bevel, segments=2)
        return obj

    def add_cylinder(
        name, col, r1=0.5, r2=0.5, depth=1.0, segs=28, loc=(0, 0, 0), rot=(0, 0, 0),
        scale=(1, 1, 1), mat=None, smooth=True, bevel=0.0, cap_ends=True, parent=None,
    ):
        bm = bmesh.new()
        bmesh.ops.create_cone(
            bm, cap_ends=cap_ends, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth
        )
        obj = create_mesh_obj(name, bm, col, mat, smooth=smooth, parent=parent)
        obj.location = loc
        obj.rotation_euler = rot
        obj.scale = scale
        if bevel > 0.0:
            add_bevel(obj, width=bevel, segments=2)
        return obj

    def add_uv_sphere(
        name, col, radius=1.0, segs=28, rings=18, loc=(0, 0, 0), rot=(0, 0, 0),
        scale=(1, 1, 1), mat=None, smooth=True, parent=None,
    ):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
        obj = create_mesh_obj(name, bm, col, mat, smooth=smooth, parent=parent)
        obj.location = loc
        obj.rotation_euler = rot
        obj.scale = scale
        return obj

    def add_torus(
        name, col, major_r=1.0, minor_r=0.1, major_segs=48, minor_segs=16,
        loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), arc_rad=math.tau, mat=None, smooth=True, parent=None,
    ):
        bm = bmesh.new()
        closed = abs(arc_rad - math.tau) < 1e-4
        ring_count = major_segs if closed else major_segs + 1
        rings = []
        for i in range(ring_count):
            theta = arc_rad * i / major_segs
            ct, st = math.cos(theta), math.sin(theta)
            ring = []
            for j in range(minor_segs):
                phi = math.tau * j / minor_segs
                cp, sp = math.cos(phi), math.sin(phi)
                r = major_r + minor_r * cp
                ring.append(bm.verts.new((r * ct, r * st, minor_r * sp)))
            rings.append(ring)
        for i in range(major_segs):
            r0 = rings[i]
            r1 = rings[(i + 1) % ring_count]
            for j in range(minor_segs):
                jn = (j + 1) % minor_segs
                bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
        if not closed:
            bm.faces.new(list(reversed(rings[0])))
            bm.faces.new(rings[-1])
        obj = create_mesh_obj(name, bm, col, mat, smooth=smooth, parent=parent)
        obj.location = loc
        obj.rotation_euler = rot
        obj.scale = scale
        return obj

    def add_strut(name, col, p0, p1, r0=0.04, r1=None, segs=14, mat=None, parent=None):
        if r1 is None:
            r1 = r0
        v0 = Vector(p0)
        v1 = Vector(p1)
        vec = v1 - v0
        length = vec.length
        mid = (v0 + v1) * 0.5
        quat = vec.normalized().to_track_quat("Z", "Y")
        return add_cylinder(
            name, col, r1=r0, r2=r1, depth=length, segs=segs,
            loc=mid, rot=quat.to_euler(), mat=mat, smooth=True, parent=parent,
        )

    def add_crystal_prism(
        name, col, radius=0.14, height=0.65, tip_ratio=0.30, sides=6,
        loc=(0, 0, 0), rot=(0, 0, 0), mat=None, parent=None,
    ):
        bm = bmesh.new()
        body_h = height * (1.0 - tip_ratio)
        bot = [
            bm.verts.new((radius * 0.86 * math.cos(math.tau * i / sides),
                          radius * 0.86 * math.sin(math.tau * i / sides), 0.0))
            for i in range(sides)
        ]
        mid = [
            bm.verts.new((radius * math.cos(math.tau * i / sides),
                          radius * math.sin(math.tau * i / sides), body_h))
            for i in range(sides)
        ]
        tip = bm.verts.new((0.0, 0.0, height))
        bm.faces.new(list(reversed(bot)))
        for i in range(sides):
            inext = (i + 1) % sides
            bm.faces.new((bot[i], bot[inext], mid[inext], mid[i]))
            bm.faces.new((mid[i], mid[inext], tip))
        obj = create_mesh_obj(name, bm, col, mat, smooth=False, parent=parent)
        obj.location = loc
        obj.rotation_euler = rot
        return obj

    def add_diamond_prism(
        name, col, rx=0.18, ry=0.12, hz=0.30, sides=4,
        loc=(0, 0, 0), rot=(0, 0, 0), mat=None, parent=None,
    ):
        """Double-terminated faceted diamond prism (for Frost Gate lintel gems)."""
        bm = bmesh.new()
        eq = [
            bm.verts.new((rx * math.cos(math.tau * i / sides),
                          ry * math.sin(math.tau * i / sides), 0.0))
            for i in range(sides)
        ]
        top = bm.verts.new((0.0, 0.0, hz))
        bot = bm.verts.new((0.0, 0.0, -hz))
        for i in range(sides):
            inext = (i + 1) % sides
            bm.faces.new((eq[i], eq[inext], top))
            bm.faces.new((eq[inext], eq[i], bot))
        obj = create_mesh_obj(name, bm, col, mat, smooth=False, parent=parent)
        obj.location = loc
        obj.rotation_euler = rot
        return obj

    def add_arch_ring_extruded(
        name, col, inner_rx, inner_rz, thickness, depth_y, segs=24,
        z_base=0.0, y_center=0.0, mat=None, bevel=0.014, parent=None,
    ):
        """Semi-elliptical stone arch ring extruded along Y (guaranteed 100% open archway)."""
        bm = bmesh.new()
        hy = depth_y * 0.5
        outer_rx = inner_rx + thickness
        outer_rz = inner_rz + thickness
        ring_front_in = []
        ring_front_out = []
        ring_back_in = []
        ring_back_out = []
        for i in range(segs + 1):
            ang = math.pi * i / segs
            ca, sa = math.cos(ang), math.sin(ang)
            ix, iz = inner_rx * ca, z_base + inner_rz * sa
            ox, oz = outer_rx * ca, z_base + outer_rz * sa
            ring_front_in.append(bm.verts.new((ix, y_center - hy, iz)))
            ring_front_out.append(bm.verts.new((ox, y_center - hy, oz)))
            ring_back_in.append(bm.verts.new((ix, y_center + hy, iz)))
            ring_back_out.append(bm.verts.new((ox, y_center + hy, oz)))

        for i in range(segs):
            # Front face
            bm.faces.new((ring_front_in[i], ring_front_out[i], ring_front_out[i + 1], ring_front_in[i + 1]))
            # Back face
            bm.faces.new((ring_back_out[i], ring_back_in[i], ring_back_in[i + 1], ring_back_out[i + 1]))
            # Outer rim
            bm.faces.new((ring_front_out[i], ring_back_out[i], ring_back_out[i + 1], ring_front_out[i + 1]))
            # Inner intrados
            bm.faces.new((ring_back_in[i], ring_front_in[i], ring_front_in[i + 1], ring_back_in[i + 1]))
        # End caps at springline
        bm.faces.new((ring_front_in[0], ring_back_in[0], ring_back_out[0], ring_front_out[0]))
        bm.faces.new((ring_front_out[-1], ring_back_out[-1], ring_back_in[-1], ring_front_in[-1]))

        obj = create_mesh_obj(name, bm, col, mat, smooth=False, parent=parent)
        if bevel > 0.0:
            add_bevel(obj, width=bevel, segments=2)
        return obj

    def add_chipped_rock_arc(
        name, col, r_in, r_out, height, ang0, ang1, segs=8, seed=1,
        z_offset=0.0, mat=None, parent=None,
    ):
        """Fractured floating basalt arc segment with organic rock chiseling."""
        rng = random.Random(seed)
        bm = bmesh.new()
        hz = height * 0.5
        rings = []
        for i in range(segs + 1):
            t = i / segs
            ang = ang0 + (ang1 - ang0) * t
            # Taper slightly at broken fracture ends
            end_taper = 0.72 + 0.28 * math.sin(t * math.pi)
            j_in = rng.uniform(-0.04, 0.04)
            j_out = rng.uniform(-0.05, 0.06)
            j_top = rng.uniform(-0.04, 0.05) * end_taper
            j_bot = rng.uniform(-0.06, 0.03) * end_taper
            ca, sa = math.cos(ang), math.sin(ang)
            ri = r_in + j_in
            ro = r_out + j_out
            v_bi = bm.verts.new((ri * ca, ri * sa, z_offset - hz * end_taper + j_bot))
            v_bo = bm.verts.new((ro * ca, ro * sa, z_offset - hz * end_taper + j_bot * 0.8))
            v_to = bm.verts.new((ro * ca, ro * sa, z_offset + hz * end_taper + j_top))
            v_ti = bm.verts.new((ri * ca, ri * sa, z_offset + hz * end_taper + j_top * 0.8))
            rings.append((v_bi, v_bo, v_to, v_ti))
        for i in range(segs):
            a = rings[i]
            b = rings[i + 1]
            for k in range(4):
                kn = (k + 1) % 4
                bm.faces.new((a[k], b[k], b[kn], a[kn]))
        bm.faces.new((rings[0][0], rings[0][3], rings[0][2], rings[0][1]))
        bm.faces.new((rings[-1][0], rings[-1][1], rings[-1][2], rings[-1][3]))
        obj = create_mesh_obj(name, bm, col, mat, smooth=False, parent=parent)
        add_bevel(obj, width=0.015, segments=1)
        return obj

    def setup_cycles(scene, width: int, height: int, samples: int):
        scene.render.engine = "CYCLES"
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.refresh_devices()
        gpu_ready = False
        for backend in ("OPTIX", "CUDA"):
            try:
                prefs.compute_device_type = backend
                prefs.refresh_devices()
                matching = [d for d in prefs.devices if d.type == backend]
                if matching:
                    for d in prefs.devices:
                        d.use = (d.type == backend)
                    gpu_ready = True
                    print(f"  [Cycles] Using GPU backend: {backend}")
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
        scene.cycles.transparent_max_bounces = 10
        scene.cycles.sample_clamp_indirect = 8.0
        scene.cycles.pixel_filter_type = "BLACKMAN_HARRIS"
        scene.cycles.filter_width = 1.10

        scene.render.resolution_x = width
        scene.render.resolution_y = height
        scene.render.resolution_percentage = 100
        scene.render.film_transparent = True
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGBA"
        scene.render.image_settings.color_depth = "8"
        scene.render.image_settings.compression = 15

        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Medium High Contrast"
        scene.view_settings.exposure = -0.18
        scene.view_settings.gamma = 1.0

    def setup_world_ibl(scene, top_col=(0.08, 0.14, 0.26, 1.0), bot_col=(0.24, 0.14, 0.07, 1.0), strength=0.38):
        world = bpy.data.worlds.new("LandmarkWorld")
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
                (0.50, (0.28, 0.24, 0.22, 1.0)),
                (0.80, top_col),
            ],
        )
        nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
        nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
        nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    def add_area_light(name, col, loc, target=(0, 0, 0.8), energy=180.0, size=2.6, color=(1, 1, 1)):
        ldata = bpy.data.lights.new(name=name, type="AREA")
        ldata.shape = "DISK"
        ldata.energy = energy
        ldata.size = size
        ldata.color = color
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        col.objects.link(lobj)
        lobj.location = Vector(loc)
        lobj.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        return lobj

    def add_point_light(name, col, loc, energy=35.0, radius=0.14, color=(1.0, 0.65, 0.25)):
        ldata = bpy.data.lights.new(name=name, type="POINT")
        ldata.energy = energy
        ldata.shadow_soft_size = radius
        ldata.color = color
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        col.objects.link(lobj)
        lobj.location = Vector(loc)
        return lobj

    def setup_landmark_lights(
        col,
        target=(0.0, 0.0, 1.0),
        scale: float = 1.0,
        key_col=(1.0, 0.91, 0.76),
        key_energy: float = 240.0,
        fill_col=(0.36, 0.66, 1.0),
        fill_energy: float = 95.0,
        rim_col=(0.68, 0.86, 1.0),
        rim_energy: float = 220.0,
        warm_rim_col=(1.0, 0.82, 0.48),
        warm_rim_energy: float = 170.0,
    ):
        """Spec §4.1 unified lighting: upper-left 45° warm-white key + lower-right cool-blue rim/fill."""
        tgt = Vector(target)
        s2 = scale * scale
        # 1. Upper-Left 45° Warm-White Key Light (aligned with §1 pixel terrain top-left normal)
        add_area_light(
            "KeyLight_UL45", col,
            tgt + Vector((-3.8 * scale, -3.6 * scale, 3.8 * scale)),
            target=tgt, energy=key_energy * s2, size=2.6 * scale, color=key_col,
        )
        # 2. Lower-Right Cool-Blue Rim/Fill (spec §4.1)
        add_area_light(
            "FillLight_LR_Cool", col,
            tgt + Vector((4.0 * scale, -2.4 * scale, -1.0 * scale)),
            target=tgt, energy=fill_energy * s2, size=3.4 * scale, color=fill_col,
        )
        # 3. Back-Right Cool Blue-White Silhouette Rim
        add_area_light(
            "RimLight_BR_Cool", col,
            tgt + Vector((3.2 * scale, 3.8 * scale, 2.0 * scale)),
            target=tgt, energy=rim_energy * s2, size=2.4 * scale, color=rim_col,
        )
        # 4. Back-Left Warm Gold Rim Accent
        add_area_light(
            "RimLight_BL_Warm", col,
            tgt + Vector((-3.0 * scale, 3.6 * scale, 2.8 * scale)),
            target=tgt, energy=warm_rim_energy * s2, size=2.2 * scale, color=warm_rim_col,
        )

    def fit_ortho_camera_to_collection(
        scene,
        col,
        res_w: int,
        res_h: int,
        pitch_deg: float = 10.0,
        yaw_deg: float = 0.0,
        anchor_world=(0.0, 0.0, 0.0),
        anchor_uv=(0.50, 0.95),
        min_margin_x: float = 0.06,
        min_margin_top: float = 0.06,
        min_margin_bot: float = 0.04,
        pin_anchor_x: bool = False,
        pin_anchor_y: bool = False,
        distance: float = 16.0,
    ):
        """Compute exact ORTHO camera position & ortho_scale so asset fills frame cleanly with zero clipping."""
        bpy.context.view_layer.update()
        depsgraph = bpy.context.evaluated_depsgraph_get()

        # Build camera orientation basis from pitch_deg and yaw_deg
        pitch = math.radians(pitch_deg)
        yaw = math.radians(yaw_deg)
        cam_dir = Vector((
            math.sin(yaw) * math.cos(pitch),
            -math.cos(yaw) * math.cos(pitch),
            math.sin(pitch),
        )).normalized()
        look_quat = (-cam_dir).to_track_quat("-Z", "Y")
        rot_inv = look_quat.to_matrix().transposed()

        xs, ys = [], []
        for obj in col.objects:
            if obj.type != "MESH":
                continue
            eval_obj = obj.evaluated_get(depsgraph)
            mesh = eval_obj.to_mesh()
            mw = eval_obj.matrix_world
            for v in mesh.vertices:
                p_cam = rot_inv @ (mw @ v.co)
                xs.append(p_cam.x)
                ys.append(p_cam.y)
            eval_obj.to_mesh_clear()

        if not xs:
            raise RuntimeError("No mesh vertices found for camera framing!")

        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        anc_cam = rot_inv @ Vector(anchor_world)

        aspect = res_w / float(res_h)
        ax, ay = anchor_uv  # ay is top-down [0..1]

        # Compute required span_x and span_y honoring margins & optional X anchor pinning.
        # For Y, ground-anchored landmarks place the visual bottom edge (min_y) cleanly at
        # target_bot_v = min(1.0 - min_margin_bot, ay) so 3D depth foreshortening never shrinks the model!
        if pin_anchor_x:
            left_need = max(0.01, anc_cam.x - min_x) / max(0.05, ax - min_margin_x)
            right_need = max(0.01, max_x - anc_cam.x) / max(0.05, (1.0 - min_margin_x) - ax)
            req_span_x = max(left_need, right_need)
        else:
            req_span_x = (max_x - min_x) / (1.0 - 2.0 * min_margin_x)

        target_bot_v = (1.0 - min_margin_bot) if not pin_anchor_y else ay
        req_span_y = (max_y - min_y) / max(0.20, target_bot_v - min_margin_top)

        # Harmonize with image aspect ratio
        if req_span_x / req_span_y > aspect:
            span_x = req_span_x
            span_y = span_x / aspect
        else:
            span_y = req_span_y
            span_x = span_y * aspect

        # Blender ORTHO ortho_scale is the longer axis span
        ortho_scale = span_x if res_w >= res_h else span_y

        # Camera center in camera-XY plane
        if pin_anchor_x:
            cx = anc_cam.x - (ax - 0.5) * span_x
        else:
            cx = 0.5 * (min_x + max_x)

        if pin_anchor_y:
            # Pin visual bottom edge (min_y) cleanly right onto anchor_uv.y!
            cy = min_y + (target_bot_v - 0.5) * span_y
        else:
            cy = 0.5 * (min_y + max_y)

        # Convert camera-plane target center back to world space
        rot_mat = look_quat.to_matrix()
        mid_z_cam = (rot_inv @ Vector(anchor_world)).z
        target_world = rot_mat @ Vector((cx, cy, mid_z_cam))

        cdata = bpy.data.cameras.new("OrthoCam")
        cdata.type = "ORTHO"
        cdata.ortho_scale = ortho_scale
        cdata.clip_start = 0.1
        cdata.clip_end = 100.0
        cobj = bpy.data.objects.new("OrthoCam", cdata)
        col.objects.link(cobj)
        cobj.location = target_world + cam_dir * distance
        cobj.rotation_euler = look_quat.to_euler()
        scene.camera = cobj
        return cobj, target_world

    # =======================================================================
    # LANDMARK 1: prop_landmark_campfire_altar (壁炉星营地篝火坛)
    # =======================================================================
    def build_campfire_altar(col):
        stone = make_indigo_stone(
            "Campfire_Stone",
            crevice=(0.08, 0.09, 0.14, 1.0),
            mid=(0.24, 0.27, 0.37, 1.0),
            edge=(0.44, 0.44, 0.50, 1.0),
        )
        scorched_stone = make_indigo_stone(
            "Campfire_ScorchedStone",
            crevice=(0.05, 0.03, 0.025, 1.0),
            mid=(0.18, 0.11, 0.08, 1.0),
            edge=(0.40, 0.22, 0.12, 1.0),
        )
        brass = make_aged_brass("Campfire_Brass", color=(0.84, 0.58, 0.22, 1.0))
        iron = make_dark_iron("Campfire_Iron")
        wood = make_charred_wood("Campfire_Wood")
        ember_glow = make_emissive_mat(
            "Campfire_EmberGlow",
            color=(1.0, 0.16, 0.008, 1.0),
            strength=2.2,
            core_color=(1.0, 0.46, 0.03, 1.0),
        )
        ash_mat = make_indigo_stone(
            "Campfire_AshBed",
            crevice=(0.03, 0.025, 0.025, 1.0),
            mid=(0.09, 0.075, 0.07, 1.0),
            edge=(0.18, 0.14, 0.12, 1.0),
            roughness=0.92,
        )

        root = bpy.data.objects.new("CampfireAltar_Root", None)
        col.objects.link(root)

        # 1. Stepped carved circular altar curb (12 individual beveled hearth stones!)
        rng = random.Random(101)
        num_stones = 12
        ring_r = 1.12
        for i in range(num_stones):
            ang = math.tau * i / num_stones + 0.12
            sx = ring_r * math.cos(ang)
            sy = ring_r * math.sin(ang)
            h_var = 0.36 + rng.uniform(-0.04, 0.05)
            w_var = 0.54 + rng.uniform(-0.03, 0.04)
            d_var = 0.40 + rng.uniform(-0.03, 0.04)
            st = add_box(
                f"HearthStone_{i:02d}", col,
                size=(w_var, d_var, h_var),
                loc=(sx, sy, h_var * 0.5),
                rot=(rng.uniform(-0.05, 0.05), rng.uniform(-0.05, 0.05), ang + math.pi * 0.5),
                mat=stone if i % 3 != 0 else scorched_stone,
                bevel=0.045,
                parent=root,
            )
            # Small decorative brass clasp plate on every 3rd outer stone
            if i % 3 == 1:
                cx = (ring_r + 0.20) * math.cos(ang)
                cy = (ring_r + 0.20) * math.sin(ang)
                add_box(
                    f"StoneBrassClasp_{i:02d}", col,
                    size=(0.22, 0.06, 0.20),
                    loc=(cx, cy, 0.20),
                    rot=(0, 0, ang + math.pi * 0.5),
                    mat=brass, bevel=0.012, parent=root,
                )

        # Low outer foundation apron ring so altar sits firmly on terrain
        add_cylinder(
            "HearthBaseApron", col, r1=1.38, r2=1.30, depth=0.10, segs=24,
            loc=(0, 0, 0.05), mat=stone, smooth=False, bevel=0.02, parent=root,
        )

        # Inner scorched stone fire-bowl liner
        add_torus(
            "InnerScorchedRim", col, major_r=0.88, minor_r=0.10, major_segs=32, minor_segs=12,
            loc=(0, 0, 0.25), mat=scorched_stone, parent=root,
        )

        # 2. Ash bed & low glowing ember coals (NO tall flames! Left for real-time Material.FIRE)
        add_cylinder(
            "AshMound", col, r1=0.78, r2=0.58, depth=0.14, segs=24,
            loc=(0, 0, 0.10), mat=ash_mat, smooth=True, parent=root,
        )
        for ci in range(18):
            ca = rng.uniform(0, math.tau)
            cr = rng.uniform(0.05, 0.52)
            rad = rng.uniform(0.055, 0.11)
            add_uv_sphere(
                f"EmberCoal_{ci:02d}", col, radius=rad, segs=10, rings=8,
                loc=(cr * math.cos(ca), cr * math.sin(ca), 0.17 + rng.uniform(0.0, 0.05)),
                scale=(1.2, 0.9, 0.65), mat=ember_glow if ci % 2 == 0 else ash_mat,
                smooth=False, parent=root,
            )

        # 3. Crossed charred firewood logs forming a classic cozy camp-hearth teepee base
        log_configs = [
            ((-0.58, -0.22, 0.24), (0.48, 0.20, 0.56), 0.095, 0.080),
            ((0.56, -0.24, 0.23), (-0.42, 0.24, 0.58), 0.092, 0.078),
            ((-0.12, -0.58, 0.24), (0.14, 0.48, 0.52), 0.088, 0.075),
            ((0.36, 0.42, 0.25), (-0.36, -0.36, 0.48), 0.085, 0.072),
            ((-0.44, 0.34, 0.25), (0.34, -0.34, 0.46), 0.082, 0.070),
        ]
        for li, (p0, p1, r0, r1) in enumerate(log_configs):
            add_strut(f"FirewoodLog_{li}", col, p0, p1, r0=r0, r1=r1, segs=10, mat=wood, parent=root)

        # Subtle glowing ember cracks nestled between the lower logs
        for ei, pos in enumerate([(-0.14, -0.14, 0.25), (0.16, -0.10, 0.26), (0.0, 0.08, 0.28)]):
            add_uv_sphere(
                f"LogEmber_{ei}", col, radius=0.075, segs=10, rings=8,
                loc=pos, scale=(1.3, 1.0, 0.6), mat=ember_glow, parent=root,
            )

        # 4. Three sturdy aged-brass tripod legs straddling the altar + apex ring & ember grate bowl!
        apex = Vector((0.0, 0.0, 1.62))
        leg_angles = [math.radians(-148), math.radians(-32), math.radians(90)]
        for idx, ang in enumerate(leg_angles):
            foot = Vector((1.24 * math.cos(ang), 1.24 * math.sin(ang), 0.04))
            add_strut(f"TripodLeg_{idx}", col, foot, apex, r0=0.055, r1=0.042, segs=14, mat=brass, parent=root)
            # Cast-iron foot shoe & brass bolt clamp where leg grips the stone ring
            add_cylinder(
                f"TripodFoot_{idx}", col, r1=0.095, r2=0.072, depth=0.10, segs=12,
                loc=(foot.x, foot.y, 0.06), mat=iron, smooth=False, parent=root,
            )
            mid_pt = foot.lerp(apex, 0.36)
            add_torus(
                f"LegCollar_{idx}", col, major_r=0.064, minor_r=0.022, major_segs=18, minor_segs=8,
                loc=mid_pt, rot=(0, 0, ang), mat=iron, parent=root,
            )

        # Ornate brass apex crown hub + hanging ring + chain links + brass ember/cooking bowl!
        add_cylinder("TripodApexHub", col, r1=0.14, r2=0.11, depth=0.14, segs=18, loc=apex, mat=brass, bevel=0.015, parent=root)
        add_uv_sphere("TripodApexFinial", col, radius=0.085, segs=16, rings=10, loc=(0, 0, apex.z + 0.11), mat=brass, parent=root)
        add_torus(
            "TripodApexRing", col, major_r=0.18, minor_r=0.028, major_segs=28, minor_segs=10,
            loc=(0, 0, apex.z - 0.04), mat=iron, parent=root,
        )

        # Chain & hanging hammered-brass ember / kettle bowl suspended safely above the logs
        for cl in range(4):
            cz = 1.44 - cl * 0.105
            add_torus(
                f"ChainLink_{cl}", col, major_r=0.052, minor_r=0.016, major_segs=16, minor_segs=8,
                loc=(0, 0, cz), rot=(math.pi * 0.5, 0, (cl % 2) * math.pi * 0.5), mat=iron, parent=root,
            )

        # Brass hanging hearth cauldron / ember bowl
        bowl_z = 0.92
        add_cylinder(
            "BrassBowlBody", col, r1=0.22, r2=0.34, depth=0.24, segs=24,
            loc=(0, 0, bowl_z), mat=brass, smooth=True, parent=root,
        )
        add_torus(
            "BrassBowlRim", col, major_r=0.345, minor_r=0.032, major_segs=28, minor_segs=10,
            loc=(0, 0, bowl_z + 0.12), mat=brass, parent=root,
        )
        add_torus(
            "BrassBowlBail", col, major_r=0.33, minor_r=0.020, major_segs=24, minor_segs=8,
            loc=(0, 0, bowl_z + 0.12), rot=(math.pi * 0.5, 0, 0), arc_rad=math.pi, mat=iron, parent=root,
        )
        # Warm glowing broth/ember core inside bowl top
        add_cylinder(
            "BowlInnerGlow", col, r1=0.28, r2=0.28, depth=0.04, segs=20,
            loc=(0, 0, bowl_z + 0.09), mat=ember_glow, parent=root,
        )

        # Warm internal hearth point light illuminating inner stones & brass tripod undersides!
        add_point_light("HearthWarmGlow", col, (0.0, -0.05, 0.42), energy=85.0, radius=0.26, color=(1.0, 0.48, 0.12))
        setup_landmark_lights(col, target=(0.0, 0.0, 0.72), scale=1.0, key_energy=230.0, fill_energy=88.0)

        return dict(
            pitch_deg=11.0, yaw_deg=0.0,
            anchor_world=(0.0, 0.0, 0.0), anchor_uv=(0.50, 0.94),
            min_margin_x=0.07, min_margin_top=0.07, min_margin_bot=0.05,
            pin_anchor_x=True, pin_anchor_y=True,
        )

    # =======================================================================
    # LANDMARK 2: prop_landmark_obs_telescope (壁炉星观测站折射望远镜)
    # =======================================================================
    def build_obs_telescope(col):
        brass = make_aged_brass("Tele_Brass", color=(0.86, 0.60, 0.22, 1.0), rough_min=0.14, rough_max=0.28)
        copper = make_aged_brass("Tele_Copper", color=(0.82, 0.40, 0.16, 1.0), dark_color=(0.38, 0.16, 0.06, 1.0))
        iron = make_dark_iron("Tele_Iron")
        stone_pad = make_indigo_stone("Tele_RoofPad")
        lens_mat = make_coated_lens_mat("Tele_ObjectiveLens")
        indicator_gold = make_emissive_mat("Tele_DialGlow", (1.0, 0.74, 0.24, 1.0), strength=2.2)

        root = bpy.data.objects.new("ObsTelescope_Root", None)
        col.objects.link(root)

        # 1. Bolted Observatory Roof Pedestal & Heavy Brass Tripod (centered at X=0, Z=0 -> anchor 0.42, 0.96)
        add_cylinder(
            "BasePlate", col, r1=0.62, r2=0.56, depth=0.10, segs=24,
            loc=(0, 0, 0.05), mat=iron, smooth=False, bevel=0.015, parent=root,
        )
        # 6 heavy brass anchor bolts around base plate
        for bi in range(6):
            ba = math.tau * bi / 6.0 + 0.3
            add_cylinder(
                f"BaseBolt_{bi}", col, r1=0.045, r2=0.045, depth=0.06, segs=6,
                loc=(0.48 * math.cos(ba), 0.48 * math.sin(ba), 0.11),
                mat=brass, smooth=False, parent=root,
            )

        # 3 Splayed riveted tripod legs rising to equatorial column hub (Z = 0.92)
        hub_z = 0.92
        leg_angles = [math.radians(-155), math.radians(-25), math.radians(90)]
        for li, ang in enumerate(leg_angles):
            foot = Vector((0.52 * math.cos(ang), 0.52 * math.sin(ang), 0.08))
            top = Vector((0.14 * math.cos(ang), 0.14 * math.sin(ang), hub_z))
            add_strut(f"TeleLeg_{li}", col, foot, top, r0=0.065, r1=0.050, segs=12, mat=brass, parent=root)
            # Cross-brace to central column
            brace_a = foot.lerp(top, 0.45)
            add_strut(f"TeleBrace_{li}", col, brace_a, Vector((0, 0, 0.44)), r0=0.032, r1=0.032, segs=10, mat=iron, parent=root)

        # Central pier column & brass locking collars
        add_cylinder("CenterPier", col, r1=0.13, r2=0.11, depth=0.88, segs=20, loc=(0, 0, 0.52), mat=iron, parent=root)
        add_torus("PierCollar1", col, major_r=0.14, minor_r=0.035, major_segs=24, minor_segs=10, loc=(0, 0, 0.44), mat=brass, parent=root)
        add_torus("PierCollar2", col, major_r=0.17, minor_r=0.042, major_segs=24, minor_segs=10, loc=(0, 0, hub_z), mat=brass, parent=root)

        # 2. Equatorial Mount Head + Toothed Gear Wheel + Graduated Declination Arc!
        pivot = Vector((0.0, 0.0, 1.18))
        add_box("MountForkBase", col, size=(0.34, 0.30, 0.22), loc=(0, 0, 1.04), mat=iron, bevel=0.025, parent=root)
        # Brass polar gear wheel facing front (-Y), cleanly clear of the optical tube cradle above
        add_cylinder(
            "EquatorialGear", col, r1=0.27, r2=0.27, depth=0.065, segs=28,
            loc=(0.0, -0.20, pivot.z - 0.02), rot=(math.pi * 0.5, 0, 0), mat=brass, smooth=False, bevel=0.01, parent=root,
        )
        # Gear teeth around circumference
        for ti in range(16):
            ta = math.tau * ti / 16.0
            add_box(
                f"GearTooth_{ti:02d}", col, size=(0.052, 0.060, 0.060),
                loc=(0.28 * math.cos(ta), -0.20, pivot.z - 0.02 + 0.28 * math.sin(ta)),
                rot=(0, -ta, 0), mat=brass, parent=root,
            )
        add_cylinder(
            "GearHubCap", col, r1=0.095, r2=0.085, depth=0.10, segs=18,
            loc=(0.0, -0.22, pivot.z - 0.02), rot=(math.pi * 0.5, 0, 0), mat=copper, parent=root,
        )
        # Graduated declination brass semi-arc below tube
        add_torus(
            "DeclinationArc", col, major_r=0.44, minor_r=0.034, major_segs=32, minor_segs=10,
            loc=(0.04, -0.14, pivot.z - 0.04), rot=(math.pi * 0.5, math.radians(-150), 0),
            arc_rad=math.radians(145), mat=brass, parent=root,
        )
        # Glowing brass vernier marker jewel
        add_uv_sphere("VernierGem", col, radius=0.040, segs=14, rings=10, loc=(0.0, -0.275, pivot.z - 0.02), mat=indicator_gold, parent=root)

        # Counterweight rod & brass counterweight hanging down-left
        cw_end = pivot + Vector((-0.42, 0.06, -0.50))
        add_strut("CounterweightRod", col, pivot, cw_end, r0=0.026, r1=0.026, segs=10, mat=iron, parent=root)
        cw_dir = (cw_end - pivot).normalized()
        add_cylinder(
            "CounterweightDrum", col, r1=0.14, r2=0.14, depth=0.18, segs=20,
            loc=pivot.lerp(cw_end, 0.78), rot=cw_dir.to_track_quat("Z", "Y").to_euler(),
            mat=brass, bevel=0.018, parent=root,
        )

        # 3. Main Refracting Telescope Optical Tube angled UP-RIGHT at exact 32° (spec §4.1!)
        tube_root = bpy.data.objects.new("TelescopeTube_Root", None)
        col.objects.link(tube_root)
        tube_root.location = pivot + Vector((0.08, 0.04, 0.25))
        # Local +Z points up-right at 32° above +X => rotate around Y by (90 - 32) = 58°!
        tube_root.rotation_euler = (0.0, math.radians(90.0 - 32.0), 0.0)
        tube_root.parent = root
        # Sturdy saddle riser connecting mount fork cleanly to optical barrel
        add_box("MountSaddlePost", col, size=(0.24, 0.16, 0.22), loc=(0.04, 0.02, pivot.z + 0.12), mat=iron, bevel=0.02, parent=root)

        # Saddle cradle clamps
        for cz in (-0.22, 0.22):
            add_torus(
                f"CradleRing_{cz:+.2f}", col, major_r=0.22, minor_r=0.036, major_segs=28, minor_segs=10,
                loc=(0, 0, cz), mat=iron, parent=tube_root,
            )

        # Stepped tapered vintage brass main barrel (from eyepiece at z=-0.95 to objective at z=+1.25)
        add_cylinder("Barrel_Rear", col, r1=0.14, r2=0.18, depth=0.68, segs=32, loc=(0, 0, -0.40), mat=brass, parent=tube_root)
        add_cylinder("Barrel_Mid", col, r1=0.18, r2=0.22, depth=0.88, segs=32, loc=(0, 0, 0.36), mat=brass, parent=tube_root)
        # Hollow open-ended flared copper-brass dew shield so the deep-blue coated lens shines through!
        dew_shield = add_cylinder(
            "DewShield", col, r1=0.225, r2=0.275, depth=0.44, segs=32,
            loc=(0, 0, 1.00), mat=copper, cap_ends=False, parent=tube_root,
        )
        solid = dew_shield.modifiers.new("Solidify", "SOLIDIFY")
        solid.thickness = 0.026
        solid.offset = 0.0
        add_torus("DewShieldLip", col, major_r=0.275, minor_r=0.030, major_segs=32, minor_segs=12, loc=(0, 0, 1.22), mat=brass, parent=tube_root)

        # Decorative reinforcing brass & copper rings along barrel
        for rz, mr, mmat in [(-0.72, 0.15, copper), (-0.06, 0.19, copper), (0.78, 0.235, brass)]:
            add_torus(f"BarrelBand_{rz:+.2f}", col, major_r=mr, minor_r=0.028, major_segs=32, minor_segs=10, loc=(0, 0, rz), mat=mmat, parent=tube_root)

        # Deep sapphire-blue multi-coated objective glass lens nestled cleanly inside the hollow dew shield!
        add_uv_sphere(
            "ObjectiveLens", col, radius=0.255, segs=32, rings=18,
            loc=(0, 0, 1.11), scale=(1.0, 1.0, 0.34), mat=lens_mat, parent=tube_root,
        )

        # Eyepiece drawtube, focuser brass thumbwheels & ocular cup at lower-left end (z = -0.74..-1.18)
        add_cylinder("DrawTube", col, r1=0.09, r2=0.105, depth=0.28, segs=24, loc=(0, 0, -0.88), mat=copper, parent=tube_root)
        add_cylinder("OcularCup", col, r1=0.11, r2=0.075, depth=0.16, segs=24, loc=(0, 0, -1.08), mat=iron, parent=tube_root)
        add_torus("OcularRim", col, major_r=0.105, minor_r=0.022, major_segs=24, minor_segs=8, loc=(0, 0, -1.15), mat=brass, parent=tube_root)
        # Focuser rack knob on camera-facing side (-Y)
        add_cylinder(
            "FocuserKnob", col, r1=0.085, r2=0.085, depth=0.06, segs=18,
            loc=(0.0, -0.14, -0.82), rot=(math.pi * 0.5, 0, 0), mat=brass, smooth=False, parent=tube_root,
        )

        # Side-mounted miniature brass finder scope on twin brackets (upper side of barrel, local -X)
        for fz in (-0.15, 0.42):
            add_box(f"FinderBracket_{fz:+.2f}", col, size=(0.18, 0.05, 0.06), loc=(-0.25, 0, fz), mat=iron, bevel=0.008, parent=tube_root)
            add_torus(
                f"FinderRing_{fz:+.2f}", col, major_r=0.072, minor_r=0.018, major_segs=20, minor_segs=8,
                loc=(-0.33, 0, fz), mat=brass, parent=tube_root,
            )
        add_cylinder("FinderTube", col, r1=0.055, r2=0.068, depth=0.86, segs=20, loc=(-0.33, 0, 0.16), mat=brass, parent=tube_root)
        add_uv_sphere("FinderLens", col, radius=0.062, segs=16, rings=10, loc=(-0.33, 0, 0.58), scale=(1, 1, 0.4), mat=lens_mat, parent=tube_root)

        setup_landmark_lights(col, target=(0.25, 0.0, 1.05), scale=1.15, key_energy=260.0, fill_energy=105.0, rim_energy=250.0)

        return dict(
            pitch_deg=11.0, yaw_deg=22.0,
            anchor_world=(0.0, 0.0, 0.0), anchor_uv=(0.42, 0.96),
            min_margin_x=0.055, min_margin_top=0.055, min_margin_bot=0.04,
            pin_anchor_x=True, pin_anchor_y=True,
        )

    # =======================================================================
    # LANDMARK 3: prop_landmark_hourglass_stele (沙漏星风蚀砂岩方尖碑)
    # =======================================================================
    def build_hourglass_stele(col):
        sandstone = make_sandstone_mat("Stele_Sandstone")
        sand_pile = make_emissive_mat(
            "Stele_GoldSandDust", color=(0.88, 0.68, 0.32, 1.0), strength=0.12
        )
        # Non-emissive fine golden sand mat for side crevices
        sand_mat = bpy.data.materials.new("Stele_FineSand")
        _, sbsdf, _ = get_bsdf_and_out(sand_mat)
        sbsdf.inputs["Base Color"].default_value = (0.86, 0.66, 0.28, 1.0)
        sbsdf.inputs["Roughness"].default_value = 0.72

        brass = make_aged_brass("Stele_Brass", color=(0.90, 0.64, 0.22, 1.0))
        glass = make_clear_glass_mat("Stele_Glass", tint=(1.0, 0.96, 0.88, 1.0))
        glow_sand = make_emissive_mat(
            "Stele_GlowSand",
            color=(1.0, 0.44, 0.04, 1.0),
            strength=1.95,
            core_color=(1.0, 0.72, 0.12, 1.0),
        )

        root = bpy.data.objects.new("HourglassStele_Root", None)
        col.objects.link(root)

        # 1. Heavy high-gravity stepped sandstone plinth (Z = 0.00 .. 0.42)
        add_box("PlinthBase1", col, size=(1.54, 1.04, 0.22), loc=(0, 0, 0.11), mat=sandstone, bevel=0.04, parent=root)
        add_box("PlinthBase2", col, size=(1.30, 0.88, 0.20), loc=(0, 0, 0.32), mat=sandstone, bevel=0.036, parent=root)
        # Golden sand drifts pooled in plinth step corners
        for sx in (-1.0, 1.0):
            add_uv_sphere(
                f"SandDrift_{sx:+.0f}", col, radius=0.22, segs=16, rings=10,
                loc=(sx * 0.62, -0.34, 0.22), scale=(1.2, 0.85, 0.32), mat=sand_mat, parent=root,
            )

        # 2. Wind-eroded monumental tapered sandstone obelisk body with CHIPPED TOP CORNER!
        # Built cleanly with bmesh so we can sculpt the recessed niche & asymmetric weathered top
        # Back slab + left/right carved cheek piers framing the central hourglass niche
        add_box("SteleBackCore", col, size=(1.02, 0.34, 1.72), loc=(0, 0.20, 1.28), mat=sandstone, bevel=0.04, parent=root)
        for sx, lbl in [(-1.0, "L"), (1.0, "R")]:
            # Side monolith pillar with wind-erosion step notches
            add_box(f"StelePier_{lbl}", col, size=(0.30, 0.68, 1.66), loc=(sx * 0.44, 0.0, 1.25), mat=sandstone, bevel=0.038, parent=root)
            # Wind-worn erosion groove notches filled with pale gold sand
            for gz in (0.76, 1.18, 1.62):
                add_box(f"SandGroove_{lbl}_{gz:.2f}", col, size=(0.33, 0.70, 0.055), loc=(sx * 0.44, 0.0, gz), mat=sand_mat, bevel=0.01, parent=root)
            # Glowing golden vertical sand-rune strip inlaid on front face of each pier
            add_box(f"PierRuneV_{lbl}", col, size=(0.048, 0.045, 0.88), loc=(sx * 0.44, -0.345, 1.24), mat=glow_sand, bevel=0.008, parent=root)
            add_box(f"PierRuneDiamond_{lbl}", col, size=(0.11, 0.05, 0.11), loc=(sx * 0.44, -0.348, 1.82), rot=(0, math.radians(45), 0), mat=glow_sand, bevel=0.01, parent=root)

        # Upper cornice & CHIPPED / asymmetrically eroded pyramidion apex! (Z = 2.08 .. 2.74)
        add_box("SteleCornice", col, size=(1.14, 0.74, 0.18), loc=(0, 0.0, 2.12), mat=sandstone, bevel=0.032, parent=root)

        bm_top = bmesh.new()
        # Pyramidion with right-top corner broken/chipped diagonally for weathered relic storytelling
        b_pts = [(-0.50, -0.32, 2.20), (0.50, -0.32, 2.20), (0.50, 0.32, 2.20), (-0.50, 0.32, 2.20)]
        t_pts = [(-0.18, -0.14, 2.76), (0.28, -0.18, 2.48), (0.28, 0.18, 2.48), (-0.18, 0.14, 2.76)]
        bv = [bm_top.verts.new(p) for p in b_pts]
        tv = [bm_top.verts.new(p) for p in t_pts]
        bm_top.faces.new(list(reversed(bv)))
        bm_top.faces.new(tv)
        for i in range(4):
            inext = (i + 1) % 4
            bm_top.faces.new((bv[i], bv[inext], tv[inext], tv[i]))
        apex_obj = create_mesh_obj("SteleChippedApex", bm_top, col, sandstone, smooth=False, parent=root)
        add_bevel(apex_obj, width=0.025, segments=2)

        # Brass crest band wrapping the cornice + carved golden sun-crest glyph on intact upper-left apex
        add_box("CorniceBrassTrim", col, size=(1.18, 0.78, 0.055), loc=(0, 0, 2.04), mat=brass, bevel=0.012, parent=root)
        add_box(
            "ApexSunGlyph", col, size=(0.14, 0.05, 0.14),
            loc=(-0.14, -0.24, 2.40), rot=(math.radians(-18), math.radians(45), 0),
            mat=glow_sand, bevel=0.010, parent=root,
        )

        # 3. Recessed Aged-Brass Twin-Cone Hourglass Frame & Glowing Golden Sand (#ffd87a)!
        hg_z = 1.24
        hg_y = -0.14
        # Top & bottom sculpted brass end-caps
        add_cylinder("HG_TopCap", col, r1=0.28, r2=0.31, depth=0.09, segs=24, loc=(0, hg_y, hg_z + 0.56), mat=brass, bevel=0.012, parent=root)
        add_cylinder("HG_BotCap", col, r1=0.31, r2=0.28, depth=0.09, segs=24, loc=(0, hg_y, hg_z - 0.56), mat=brass, bevel=0.012, parent=root)
        # Twin brass frame pillars + center waist collar
        for sx in (-1.0, 1.0):
            add_cylinder(f"HG_Rod_{sx:+.0f}", col, r1=0.030, r2=0.030, depth=1.12, segs=12, loc=(sx * 0.26, hg_y - 0.04, hg_z), mat=brass, parent=root)
        add_torus("HG_WaistRing", col, major_r=0.11, minor_r=0.026, major_segs=24, minor_segs=10, loc=(0, hg_y, hg_z), mat=brass, parent=root)

        # Clear twin-cone glass bulbs
        add_cylinder("HG_GlassTop", col, r1=0.05, r2=0.24, depth=0.50, segs=28, loc=(0, hg_y, hg_z + 0.27), mat=glass, parent=root)
        add_cylinder("HG_GlassBot", col, r1=0.24, r2=0.05, depth=0.50, segs=28, loc=(0, hg_y, hg_z - 0.27), mat=glass, parent=root)

        # Glowing golden sand cones + bright falling sand stream!
        add_cylinder("HG_SandTop", col, r1=0.035, r2=0.19, depth=0.30, segs=24, loc=(0, hg_y, hg_z + 0.19), mat=glow_sand, parent=root)
        add_cylinder("HG_SandBot", col, r1=0.20, r2=0.04, depth=0.32, segs=24, loc=(0, hg_y, hg_z - 0.36), mat=glow_sand, parent=root)
        add_cylinder("HG_SandStream", col, r1=0.020, r2=0.020, depth=0.46, segs=12, loc=(0, hg_y, hg_z - 0.04), mat=glow_sand, parent=root)

        # Front plinth glowing glyph bar
        add_box("PlinthRuneBar", col, size=(0.74, 0.05, 0.055), loc=(0, -0.455, 0.32), mat=glow_sand, bevel=0.008, parent=root)

        add_point_light("SteleSandGlow", col, (0.0, -0.42, hg_z), energy=55.0, radius=0.18, color=(1.0, 0.78, 0.28))
        setup_landmark_lights(col, target=(0.0, 0.0, 1.35), scale=1.2, key_col=(1.0, 0.90, 0.70), key_energy=255.0, fill_energy=90.0)

        return dict(
            pitch_deg=9.0, yaw_deg=5.0,
            anchor_world=(0.0, 0.0, 0.0), anchor_uv=(0.50, 0.96),
            min_margin_x=0.07, min_margin_top=0.05, min_margin_bot=0.04,
            pin_anchor_x=True, pin_anchor_y=True,
        )

    # =======================================================================
    # LANDMARK 4: prop_landmark_frost_gate (冰彗星北裂隙霜晶门扉)
    # =======================================================================
    def build_frost_gate(col):
        stone = make_indigo_stone(
            "Frost_IndigoStone",
            crevice=(0.04, 0.07, 0.16, 1.0),
            mid=(0.15, 0.22, 0.39, 1.0),
            edge=(0.34, 0.45, 0.66, 1.0),
            roughness=0.66,
        )
        brass = make_aged_brass("Frost_Brass", color=(0.82, 0.60, 0.26, 1.0))
        ice_crystal = make_frost_crystal_mat(
            "Frost_HexCrystal",
            base_color=(0.36, 0.90, 1.0, 1.0),
            emit_color=(0.14, 0.80, 1.0, 1.0),
            emit_strength=1.85,
            transmission=0.64,
        )
        prism_gem = make_frost_crystal_mat(
            "Frost_DiamondPrism",
            base_color=(0.18, 0.78, 1.0, 1.0),
            emit_color=(0.08, 0.72, 1.0, 1.0),
            emit_strength=1.55,
            transmission=0.58,
        )
        rune_cyan = make_emissive_mat(
            "Frost_RuneCyan", color=(0.04, 0.72, 1.0, 1.0), strength=2.2, core_color=(0.36, 0.92, 1.0, 1.0)
        )

        root = bpy.data.objects.new("FrostGate_Root", None)
        col.objects.link(root)

        # IMPORTANT: Central archway (X in [-0.74, +0.74], Z in [0.0, 1.88]) is 100% OPEN & TRANSPARENT!
        pillar_x = 1.12

        for sx, lbl in [(-1.0, "L"), (1.0, "R")]:
            px = sx * pillar_x
            # Stepped stone plinth bases (no bottom connecting bar across doorway so ice rift shows cleanly!)
            add_box(f"PillarPlinth1_{lbl}", col, size=(0.86, 0.86, 0.24), loc=(px, 0, 0.12), mat=stone, bevel=0.038, parent=root)
            add_box(f"PillarPlinth2_{lbl}", col, size=(0.70, 0.72, 0.20), loc=(px, 0, 0.34), mat=stone, bevel=0.032, parent=root)

            # Main fluted indigo ancient stone column (Z = 0.44 .. 1.94)
            add_box(f"PillarShaft_{lbl}", col, size=(0.54, 0.56, 1.50), loc=(px, 0, 1.19), mat=stone, bevel=0.04, parent=root)
            # Capital block at top of column
            add_box(f"PillarCap_{lbl}", col, size=(0.72, 0.70, 0.22), loc=(px, 0, 2.02), mat=stone, bevel=0.032, parent=root)

            # Aged-brass structural collar bands + glowing frost-cyan rune channel on front face
            for bz in (0.58, 1.19, 1.82):
                add_box(f"PillarBrassBand_{lbl}_{bz:.2f}", col, size=(0.59, 0.61, 0.075), loc=(px, 0, bz), mat=brass, bevel=0.014, parent=root)
            add_box(f"PillarRuneLine_{lbl}", col, size=(0.055, 0.05, 1.12), loc=(px, -0.295, 1.19), mat=rune_cyan, bevel=0.008, parent=root)

            # Intertwined hexagonal ice-crystal prisms sprouting outward & upward from each stone pillar!
            crystals = [
                # (dx, dy, dz, rad, h, rx, ry, rz)
                (sx * 0.30, -0.14, 0.26, 0.14, 0.82, 0.10, -sx * 0.38, 0.2),
                (sx * 0.38, 0.08, 0.72, 0.13, 0.94, -0.06, -sx * 0.46, 0.5),
                (sx * 0.26, -0.20, 1.24, 0.12, 0.78, 0.14, -sx * 0.30, 0.1),
                (sx * 0.36, 0.02, 1.72, 0.14, 0.88, 0.04, -sx * 0.50, 0.8),
                (-sx * 0.24, -0.16, 1.62, 0.085, 0.42, 0.10, sx * 0.22, 0.3),  # small inner frost spire above shoulder
            ]
            for ci, (dx, dy, dz, rad, ch, rx, ry, rz) in enumerate(crystals):
                add_crystal_prism(
                    f"PillarIceCrystal_{lbl}_{ci}", col,
                    radius=rad, height=ch, tip_ratio=0.34, sides=6,
                    loc=(px + dx, dy, dz), rot=(rx, ry, rz), mat=ice_crystal, parent=root,
                )

        # Grand carved stone & brass arched lintel spanning across top (Z >= 1.90, leaving center open!)
        add_arch_ring_extruded(
            "FrostArchStone", col,
            inner_rx=0.86, inner_rz=0.56, thickness=0.30, depth_y=0.60, segs=22,
            z_base=1.68, y_center=0.0, mat=stone, bevel=0.024, parent=root,
        )
        add_arch_ring_extruded(
            "FrostArchBrassTrim", col,
            inner_rx=0.82, inner_rz=0.52, thickness=0.065, depth_y=0.64, segs=22,
            z_base=1.68, y_center=0.0, mat=brass, bevel=0.010, parent=root,
        )

        # Sculpted stepped stone lintel crown beam resting on top of the arch
        add_box("LintelBeam", col, size=(2.62, 0.54, 0.26), loc=(0, 0.04, 2.32), mat=stone, bevel=0.036, parent=root)
        add_box("LintelBrassBar", col, size=(2.70, 0.58, 0.065), loc=(0, 0.04, 2.20), mat=brass, bevel=0.012, parent=root)

        # THREE iconic faceted diamond ice-crystal prisms inlaid into the lintel (spec §4.1!)
        prism_specs = [
            ("Center", (0.0, -0.22, 2.62), 0.24, 0.16, 0.36, (0, 0, 0)),
            ("Left", (-0.68, -0.20, 2.46), 0.17, 0.12, 0.28, (0, math.radians(-16), 0)),
            ("Right", (0.68, -0.20, 2.46), 0.17, 0.12, 0.28, (0, math.radians(16), 0)),
        ]
        for plbl, ploc, rx, ry, hz, prot in prism_specs:
            add_diamond_prism(
                f"LintelDiamondPrism_{plbl}", col, rx=rx, ry=ry, hz=hz, sides=4,
                loc=ploc, rot=prot, mat=prism_gem, parent=root,
            )
            # Brass prong collar cradling each diamond prism
            add_torus(
                f"LintelPrismSetting_{plbl}", col, major_r=rx * 0.92, minor_r=0.032, major_segs=16, minor_segs=8,
                loc=(ploc[0], ploc[1] + 0.04, ploc[2] - hz * 0.25),
                rot=(math.radians(82), prot[1], 0), mat=brass, parent=root,
            )

        # Crisp frost-cyan point lights highlighting the 3 lintel prisms & side crystal clusters
        add_point_light("FrostCrownLight", col, (0.0, -0.70, 2.50), energy=65.0, radius=0.22, color=(0.30, 0.92, 1.0))
        setup_landmark_lights(
            col, target=(0.0, 0.0, 1.35), scale=1.35,
            key_col=(1.0, 0.94, 0.84), key_energy=245.0,
            fill_col=(0.24, 0.72, 1.0), fill_energy=125.0,
            rim_col=(0.48, 0.92, 1.0), rim_energy=280.0,
        )

        return dict(
            pitch_deg=9.0, yaw_deg=0.0,
            anchor_world=(0.0, 0.0, 0.0), anchor_uv=(0.50, 0.95),
            min_margin_x=0.055, min_margin_top=0.055, min_margin_bot=0.045,
            pin_anchor_x=True, pin_anchor_y=True,
        )

    # =======================================================================
    # LANDMARK 5: prop_landmark_core_ring_pedestal (碎空星奇点星象仪环座)
    # =======================================================================
    def build_core_ring_pedestal(col):
        basalt = make_basalt_mat("Hollow_Basalt")
        brass = make_aged_brass("Hollow_Brass", color=(0.90, 0.64, 0.22, 1.0), rough_min=0.12, rough_max=0.25)
        gold = make_aged_brass("Hollow_Gold", color=(1.0, 0.80, 0.30, 1.0), rough_min=0.10, rough_max=0.20)
        rune_violet = make_emissive_mat(
            "Hollow_RuneViolet", color=(0.46, 0.10, 1.0, 1.0), strength=1.9, core_color=(0.70, 0.32, 1.0, 1.0)
        )
        rune_gold = make_emissive_mat(
            "Hollow_RuneGold", color=(1.0, 0.56, 0.08, 1.0), strength=2.2, core_color=(1.0, 0.78, 0.24, 1.0)
        )

        root = bpy.data.objects.new("CoreRingPedestal_Root", None)
        col.objects.link(root)

        # IMPORTANT: Center MUST remain 100% HOLLOW & TRANSPARENT for real-time singularity vortex!
        # Pitch the entire ring assembly slightly forward (around X) so its concentric rings & central
        # hollow aperture read unmistakably under the 10-deg ortho camera!
        ring_tilt = bpy.data.objects.new("RingAssembly_Tilt", None)
        col.objects.link(ring_tilt)
        ring_tilt.location = (0.0, 0.0, 0.55)
        ring_tilt.rotation_euler = (math.radians(24.0), 0.0, 0.0)
        ring_tilt.parent = root

        # 1. Floating Fractured Violet-Black Basalt Ring Base (6 jagged hovering stone arc segments)
        arc_specs = [
            (math.radians(-168), math.radians(-116), 0.00, 11),
            (math.radians(-106), math.radians(-50), -0.05, 12),
            (math.radians(-38), math.radians(18), 0.04, 13),
            (math.radians(28), math.radians(82), -0.03, 14),
            (math.radians(94), math.radians(146), 0.05, 15),
            (math.radians(156), math.radians(186), -0.04, 16),
        ]
        for idx, (a0, a1, zoff, seed) in enumerate(arc_specs):
            add_chipped_rock_arc(
                f"BasaltArc_{idx}", col,
                r_in=1.26, r_out=1.74, height=0.34,
                ang0=a0, ang1=a1, segs=7, seed=seed,
                z_offset=-0.12 + zoff, mat=basalt, parent=ring_tilt,
            )
            # Glowing precursor resonance runes inlaid along inner rim of each basalt arc!
            mid_a = 0.5 * (a0 + a1)
            rm = rune_violet if idx % 2 == 0 else rune_gold
            add_box(
                f"ArcInnerRune_{idx}", col,
                size=(0.30, 0.07, 0.085),
                loc=(1.24 * math.cos(mid_a), 1.24 * math.sin(mid_a), -0.10 + zoff),
                rot=(0, 0, mid_a + math.pi * 0.5),
                mat=rm, bevel=0.012, parent=ring_tilt,
            )

        # Small floating fractured basalt debris shards orbiting below the outer ring
        rng = random.Random(505)
        shard_angles = [-145, -75, -15, 55, 135, -110]
        for si, deg in enumerate(shard_angles):
            ang = math.radians(deg)
            sr = rng.uniform(1.52, 1.88)
            sz = rng.uniform(-0.56, -0.34)
            add_box(
                f"FloatShard_{si}", col,
                size=(rng.uniform(0.14, 0.24), rng.uniform(0.12, 0.20), rng.uniform(0.12, 0.22)),
                loc=(sr * math.cos(ang), sr * math.sin(ang), sz),
                rot=(rng.uniform(-0.6, 0.6), rng.uniform(-0.6, 0.6), ang),
                mat=basalt, bevel=0.02, parent=ring_tilt,
            )

        # 2. Concentric Twin Tilted Aged-Brass Astrolabe Gyroscope Rings (spec §4.1!)
        # Outer brass gyroscope ring (horizontal/gently tilted, major_r = 1.38)
        outer_gyro = bpy.data.objects.new("GyroOuter_Root", None)
        col.objects.link(outer_gyro)
        outer_gyro.location = (0, 0, 0.16)
        outer_gyro.rotation_euler = (math.radians(-10.0), math.radians(12.0), 0.0)
        outer_gyro.parent = ring_tilt

        add_torus(
            "GyroRingOuter", col, major_r=1.38, minor_r=0.072, major_segs=64, minor_segs=14,
            scale=(1.0, 1.0, 1.35), mat=brass, parent=outer_gyro,
        )
        # Inner glowing violet-gold carved rune channel encircling outer gyro ring
        add_torus(
            "GyroOuterRuneStrip", col, major_r=1.31, minor_r=0.026, major_segs=64, minor_segs=10,
            mat=rune_violet, parent=outer_gyro,
        )
        # 12 Astronomical brass degree lugs / star-kin ticks on outer ring
        for di in range(12):
            da = math.tau * di / 12.0
            add_box(
                f"OuterTick_{di:02d}", col, size=(0.11, 0.07, 0.12),
                loc=(1.46 * math.cos(da), 1.46 * math.sin(da), 0.0),
                rot=(0, 0, da), mat=gold if di % 3 == 0 else brass, bevel=0.012, parent=outer_gyro,
            )

        # Inner concentric brass gyroscope ring (counter-tilted, major_r = 1.02 — leaves center R < 0.90 100% OPEN!)
        inner_gyro = bpy.data.objects.new("GyroInner_Root", None)
        col.objects.link(inner_gyro)
        inner_gyro.location = (0, 0, 0.24)
        inner_gyro.rotation_euler = (math.radians(16.0), math.radians(-19.0), math.radians(12.0))
        inner_gyro.parent = ring_tilt

        add_torus(
            "GyroRingInner", col, major_r=1.02, minor_r=0.058, major_segs=56, minor_segs=14,
            scale=(1.0, 1.0, 1.3), mat=gold, parent=inner_gyro,
        )
        add_torus(
            "GyroInnerRuneStrip", col, major_r=0.96, minor_r=0.022, major_segs=56, minor_segs=10,
            mat=rune_gold, parent=inner_gyro,
        )
        # Twin brass gimbal pivot pins bridging outer & inner rings along +/-X
        for sx in (-1.0, 1.0):
            add_cylinder(
                f"GimbalPin_{sx:+.0f}", col, r1=0.048, r2=0.048, depth=0.34, segs=14,
                loc=(sx * 1.18, 0.0, 0.20), rot=(0, math.pi * 0.5, 0), mat=gold, parent=ring_tilt,
            )
            # Crowned faceted violet resonance crystals cradled in brass collars at cardinal flanks
            add_diamond_prism(
                f"GimbalCrystal_{sx:+.0f}", col, rx=0.095, ry=0.095, hz=0.145, sides=6,
                loc=(sx * 1.56, 0.0, 0.18), mat=rune_violet, parent=ring_tilt,
            )
            add_torus(
                f"GimbalCollar_{sx:+.0f}", col, major_r=0.095, minor_r=0.022, major_segs=18, minor_segs=8,
                loc=(sx * 1.56, 0.0, 0.18), mat=gold, parent=ring_tilt,
            )

        # 4 Sculpted brass bracket claws rising from basalt segments to hold the astrolabe ring
        for bi, deg in enumerate([-150, -30, 35, 145]):
            ang = math.radians(deg)
            p0 = Vector((1.48 * math.cos(ang), 1.48 * math.sin(ang), -0.02))
            p1 = Vector((1.40 * math.cos(ang), 1.40 * math.sin(ang), 0.18))
            add_strut(f"AstrolabeClaw_{bi}", col, p0, p1, r0=0.055, r1=0.040, segs=10, mat=brass, parent=ring_tilt)

        # Subtle violet-gold singularity rim lights emanating from the hollow core onto the inner rings
        add_point_light("CoreVioletBounce", col, (0.0, -0.35, 0.65), energy=55.0, radius=0.22, color=(0.76, 0.44, 1.0))
        add_point_light("CoreGoldBounce", col, (0.0, 0.25, 0.45), energy=40.0, radius=0.20, color=(1.0, 0.78, 0.30))
        setup_landmark_lights(
            col, target=(0.0, 0.0, 0.55), scale=1.3,
            key_col=(1.0, 0.90, 0.74), key_energy=250.0,
            fill_col=(0.56, 0.42, 1.0), fill_energy=115.0,
            rim_col=(1.0, 0.84, 0.46), rim_energy=260.0,
            warm_rim_col=(0.78, 0.52, 1.0), warm_rim_energy=185.0,
        )

        # Anchor (0.50, 0.82) aligns with the pedestal horizontal plane (z = 0.20 in world)
        return dict(
            pitch_deg=11.0, yaw_deg=0.0,
            anchor_world=(0.0, 0.0, 0.18), anchor_uv=(0.50, 0.82),
            min_margin_x=0.055, min_margin_top=0.06, min_margin_bot=0.05,
            pin_anchor_x=True, pin_anchor_y=False,
        )

    # =======================================================================
    # LANDMARK 6: prop_landmark_z_portal_arch (跨切面 Z-Passage 古代拱门)
    # =======================================================================
    def build_z_portal_arch(col):
        stone_outer = make_indigo_stone(
            "ZPortal_StoneOuter",
            crevice=(0.05, 0.07, 0.14, 1.0),
            mid=(0.18, 0.23, 0.36, 1.0),
            edge=(0.38, 0.43, 0.58, 1.0),
        )
        stone_inner = make_indigo_stone(
            "ZPortal_StoneRecessed",
            crevice=(0.03, 0.04, 0.09, 1.0),
            mid=(0.11, 0.15, 0.25, 1.0),
            edge=(0.24, 0.29, 0.42, 1.0),
        )
        brass = make_aged_brass("ZPortal_Brass", color=(0.88, 0.62, 0.24, 1.0), rough_min=0.14, rough_max=0.28)
        gold = make_aged_brass("ZPortal_Gold", color=(1.0, 0.78, 0.32, 1.0), rough_min=0.10, rough_max=0.20)
        guide_glow = make_emissive_mat(
            "ZPortal_BrassGuideGlow",
            color=(1.0, 0.54, 0.08, 1.0),
            strength=2.0,
            core_color=(1.0, 0.80, 0.26, 1.0),
        )
        cyan_accent = make_emissive_mat(
            "ZPortal_CyanKeystone",
            color=(0.04, 0.70, 1.0, 1.0),
            strength=2.0,
            core_color=(0.28, 0.90, 1.0, 1.0),
        )

        root = bpy.data.objects.new("ZPortalArch_Root", None)
        col.objects.link(root)

        # IMPORTANT: Doorway interior MUST be 100% HOLLOW & TRANSPARENT for Z+1/Z-1 pixel terrain!
        # Build 3 telescoping nested 2.5D perspective stepped arch frames receding along +Y!
        tiers = [
            # (tag, inner_rx, pillar_w, spring_z, arch_rz, y_center, depth_y, mat_s)
            ("Front", 0.80, 0.34, 1.66, 0.66, -0.34, 0.34, stone_outer),
            ("Mid",   0.69, 0.22, 1.56, 0.56,  0.02, 0.32, stone_inner),
            ("Deep",  0.60, 0.16, 1.48, 0.48,  0.34, 0.26, stone_inner),
        ]

        for ti, (tag, irx, pw, spz, arz, yc, dy, smat) in enumerate(tiers):
            # Left & right vertical stone jamb columns
            for sx, side in [(-1.0, "L"), (1.0, "R")]:
                cx = sx * (irx + pw * 0.5)
                add_box(
                    f"Jamb_{tag}_{side}", col,
                    size=(pw, dy, spz),
                    loc=(cx, yc, spz * 0.5),
                    mat=smat, bevel=0.024, parent=root,
                )
            # Semi-elliptical arch header matching this stepped depth tier
            add_arch_ring_extruded(
                f"Arch_{tag}", col,
                inner_rx=irx, inner_rz=arz, thickness=pw, depth_y=dy, segs=24,
                z_base=spz, y_center=yc, mat=smat, bevel=0.018, parent=root,
            )

        # Grounded stepped threshold plinths under outer pillars + thin low threshold sill at Z = 0.05
        for sx, side in [(-1.0, "L"), (1.0, "R")]:
            add_box(
                f"PlinthFoot_{side}", col,
                size=(0.50, 0.52, 0.22),
                loc=(sx * 0.96, -0.28, 0.11),
                mat=stone_outer, bevel=0.032, parent=root,
            )
            # Carved stone capital corbels at springline
            add_box(
                f"Corbel_{side}", col,
                size=(0.44, 0.44, 0.16),
                loc=(sx * 0.96, -0.34, 1.66),
                mat=stone_outer, bevel=0.025, parent=root,
            )
            # Fine inlaid aged-brass light-guide trim strips running up both front columns (spec §4.1!)
            add_box(
                f"BrassGuideCol_{side}", col,
                size=(0.068, 0.05, 1.38),
                loc=(sx * 0.95, -0.52, 0.94),
                mat=brass, bevel=0.010, parent=root,
            )
            add_box(
                f"GlowGuideLine_{side}", col,
                size=(0.028, 0.04, 1.24),
                loc=(sx * 0.95, -0.535, 0.94),
                mat=guide_glow, bevel=0.005, parent=root,
            )
            # Brass collar bands around front columns
            for bz in (0.48, 1.06, 1.56):
                add_box(
                    f"ColBrassBand_{side}_{bz:.2f}", col,
                    size=(0.38, 0.38, 0.055),
                    loc=(sx * 0.95, -0.34, bz),
                    mat=brass, bevel=0.010, parent=root,
                )
            # Inner stepped brass perspective guide rails receding into Z-depth!
            add_strut(
                f"DepthRailMid_{side}", col,
                (sx * 0.79, -0.46, 0.14), (sx * 0.61, 0.42, 0.14),
                r0=0.024, r1=0.020, segs=10, mat=gold, parent=root,
            )
            add_strut(
                f"DepthRailTop_{side}", col,
                (sx * 0.79, -0.46, 1.58), (sx * 0.61, 0.42, 1.44),
                r0=0.024, r1=0.020, segs=10, mat=gold, parent=root,
            )

        # Low recessed stone threshold slab spanning the bottom (Z = 0.0..0.09, keeps doorway wide open above!)
        add_box("ThresholdSill", col, size=(2.26, 0.96, 0.09), loc=(0, 0.0, 0.045), mat=stone_inner, bevel=0.018, parent=root)
        add_box("ThresholdBrassInlay", col, size=(1.50, 0.06, 0.03), loc=(0, -0.45, 0.092), mat=brass, bevel=0.006, parent=root)

        # Fine brass arch light-guide trim along front arch crown & recessed mid arch
        add_arch_ring_extruded(
            "FrontArchBrassTrim", col,
            inner_rx=0.79, inner_rz=0.65, thickness=0.055, depth_y=0.06, segs=24,
            z_base=1.66, y_center=-0.515, mat=gold, bevel=0.008, parent=root,
        )
        add_arch_ring_extruded(
            "MidArchBrassTrim", col,
            inner_rx=0.68, inner_rz=0.55, thickness=0.045, depth_y=0.05, segs=22,
            z_base=1.56, y_center=-0.15, mat=brass, bevel=0.006, parent=root,
        )

        # Ornate carved stone + brass keystone crown with subtle cyan-gold Z-passage emblem at apex
        add_box("KeystoneBlock", col, size=(0.40, 0.44, 0.46), loc=(0, -0.34, 2.48), mat=stone_outer, bevel=0.034, parent=root)
        add_box("KeystoneBrassFrame", col, size=(0.30, 0.07, 0.30), loc=(0, -0.56, 2.48), rot=(0, math.radians(45), 0), mat=gold, bevel=0.015, parent=root)
        add_box("KeystoneGem", col, size=(0.15, 0.08, 0.15), loc=(0, -0.575, 2.48), rot=(0, math.radians(45), 0), mat=cyan_accent, bevel=0.012, parent=root)

        add_point_light("PortalKeystoneGlow", col, (0.0, -0.78, 2.46), energy=35.0, radius=0.16, color=(0.32, 0.88, 1.0))
        setup_landmark_lights(col, target=(0.0, 0.0, 1.32), scale=1.25, key_energy=245.0, fill_energy=100.0, rim_energy=235.0)

        return dict(
            pitch_deg=9.0, yaw_deg=0.0,
            anchor_world=(0.0, 0.0, 0.0), anchor_uv=(0.50, 0.96),
            min_margin_x=0.06, min_margin_top=0.05, min_margin_bot=0.04,
            pin_anchor_x=True, pin_anchor_y=True,
        )

    # -----------------------------------------------------------------------
    # Dispatch Table & Pipeline Execution
    # -----------------------------------------------------------------------
    BUILDERS = {
        "prop_landmark_campfire_altar": build_campfire_altar,
        "prop_landmark_obs_telescope": build_obs_telescope,
        "prop_landmark_hourglass_stele": build_hourglass_stele,
        "prop_landmark_frost_gate": build_frost_gate,
        "prop_landmark_core_ring_pedestal": build_core_ring_pedestal,
        "prop_landmark_z_portal_arch": build_z_portal_arch,
    }

    selected_ids = (
        [s.strip() for s in args.only.split(",") if s.strip()]
        if args.only
        else [spec["id"] for spec in LANDMARK_SPECS]
    )

    for spec in LANDMARK_SPECS:
        asset_id = spec["id"]
        slug = spec["slug"]
        if asset_id not in selected_ids and slug not in selected_ids:
            continue

        print(f"\n--- Building & Rendering: {asset_id} ({spec['title']}) ---")
        clear_scene()
        scene = bpy.context.scene
        render_w = spec["width"] * args.supersample
        render_h = spec["height"] * args.supersample
        setup_cycles(scene, render_w, render_h, samples=args.samples)
        setup_world_ibl(scene)

        asset_col = ensure_collection(slug)
        cam_cfg = BUILDERS[asset_id](asset_col)
        fit_ortho_camera_to_collection(
            scene,
            asset_col,
            res_w=render_w,
            res_h=render_h,
            **cam_cfg,
        )

        # Export individual GLB (meshes & empties only, excluding lights & camera)
        bpy.ops.object.select_all(action="DESELECT")
        for obj in asset_col.objects:
            if obj.type in ("MESH", "EMPTY"):
                obj.select_set(True)
        glb_path = glb_dir / f"{slug}.glb"
        bpy.ops.export_scene.gltf(
            filepath=str(glb_path),
            export_format="GLB",
            use_selection=True,
            export_apply=True,
        )
        print(f"  [GLB] {glb_path}")

        # Render high-res RGBA PNG
        png_path = renders_dir / f"{slug}.png"
        scene.render.filepath = str(png_path)
        bpy.ops.render.render(write_still=True)
        print(f"  [PNG] {png_path} ({render_w}x{render_h})")

    # Save combined showcase .blend containing all 6 landmarks side by side
    if not args.no_blend and not args.only:
        print("\n--- Building combined review .blend scene ---")
        clear_scene()
        scene = bpy.context.scene
        setup_cycles(scene, 1280, 720, samples=64)
        setup_world_ibl(scene)
        for idx, spec in enumerate(LANDMARK_SPECS):
            slug = spec["slug"]
            col = ensure_collection(slug)
            BUILDERS[spec["id"]](col)
            gx = (idx % 3) * 5.0
            gy = -(idx // 3) * 5.0
            for obj in list(col.objects):
                if obj.type == "LIGHT":
                    bpy.data.objects.remove(obj, do_unlink=True)
                elif obj.parent is None:
                    obj.location.x += gx
                    obj.location.y += gy
        # Add clean showcase studio lights for the combined scene
        master_lights = ensure_collection("ShowcaseLights")
        setup_landmark_lights(master_lights, target=(5.0, -2.5, 1.2), scale=3.0, key_energy=260.0)
        blend_path = review_dir / "eldorado_landmarks_v3_all.blend"
        bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
        print(f"  [BLEND] {blend_path}")

    # Run system Python post-processor for halo-free downsampling, manifest & contact sheet
    if not args.skip_post:
        py_exe = shutil.which("python") or shutil.which("python3")
        if not py_exe:
            raise RuntimeError("System python not found in PATH for PNG post-processing.")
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
        user_argv = argv[argv.index("--") + 1 :]
    elif "bpy" in sys.modules or Path(sys.executable).stem.lower().startswith("blender"):
        user_argv = []
    else:
        user_argv = argv
    parser = argparse.ArgumentParser(description="ElDorado 2.0 Wave 3 3D Landmarks Generator")
    parser.add_argument("--postprocess", action="store_true", help="Run Pillow RGBA PNG & manifest post-processor")
    parser.add_argument("--blender-version", default="5.2.0 LTS", help="Blender version string for manifest")
    parser.add_argument("--review-dir", default=str(DEFAULT_REVIEW_DIR), help="Out-of-repo review output dir")
    parser.add_argument("--only", default="", help="Comma-separated landmark IDs or slugs to render")
    parser.add_argument("--samples", type=int, default=96, help="Cycles samples per pixel")
    parser.add_argument("--supersample", type=int, default=2, help="Supersample factor (default 2)")
    parser.add_argument("--no-blend", action="store_true", help="Skip saving combined .blend")
    parser.add_argument("--skip-post", action="store_true", help="Skip running post-processor")
    return parser.parse_args(user_argv)


def main() -> None:
    args = parse_args(sys.argv[1:])
    if args.postprocess:
        run_postprocess(Path(args.review_dir), args.blender_version)
    else:
        run_blender_pipeline(args)


if __name__ == "__main__":
    main()
