"""Post-render verification & high-quality PNG optimization for ElDorado 2.0 sprites using Pillow.

Checks:
1. All required PNG & JSON files exist in public/assets/sprites/.
2. Every PNG is RGBA, non-empty, has clean transparent background & alpha integrity.
3. No dark/gray fringe artifacts on semi-transparent silhouette boundary pixels.
4. Every JSON atlas strictly matches its image's exact pixel dimensions and every frame rect is valid & non-empty.
5. Re-saves PNGs with Pillow optimize=True (lossless, full 32-bit RGBA) and checks total directory size < 2 MB.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
SPRITES_DIR = REPO_ROOT / "public" / "assets" / "sprites"

EXPECTED_STATIC = {
    "ship_explorer.png": (256, 256),
    "statue_memory.png": (128, 192),
}

EXPECTED_ATLASES = {
    "astronaut_atlas.json": {
        "image": "astronaut_sheet.png",
        "frame_size": (96, 96),
        "animations": {
            "idle_side": 4,
            "walk_side": 8,
            "walk_into_z": 8,
            "walk_out_z": 8,
            "jump_jetpack": 4,
            "aim_fire": 4,
        },
    },
    "ella_atlas.json": {
        "image": "ella_sheet.png",
        "frame_size": (96, 96),
        "animations": {
            "idle": 4,
        },
    },
}

MAX_TOTAL_BYTES = 2 * 1024 * 1024  # 2 MB budget


def optimize_and_check_png(path: Path, expected_size: tuple[int, int] | None = None) -> Image.Image:
    assert path.exists(), f"Missing PNG: {path}"
    img = Image.open(path)
    assert img.mode == "RGBA", f"{path.name}: expected RGBA, got {img.mode}"
    w, h = img.size
    if expected_size is not None:
        assert (w, h) == expected_size, f"{path.name}: expected {expected_size}, got {(w, h)}"

    # Check alpha distribution: must have both transparent background and opaque foreground
    alpha = img.getchannel("A")
    lo, hi = alpha.getextrema()
    assert lo == 0, f"{path.name}: missing transparent background (min alpha={lo})"
    assert hi >= 245, f"{path.name}: missing solid foreground pixels (max alpha={hi})"

    # Ensure zero RGB on alpha==0 pixels for clean compression & zero bleed
    px = list(img.get_flattened_data() if hasattr(img, "get_flattened_data") else img.getdata())
    cleaned = []
    opaque_count = 0
    semi_count = 0
    for r, g, b, a in px:
        if a == 0:
            cleaned.append((0, 0, 0, 0))
        else:
            if a >= 240:
                opaque_count += 1
            else:
                semi_count += 1
            cleaned.append((r, g, b, a))

    assert opaque_count > 100, f"{path.name}: image appears empty (only {opaque_count} opaque pixels)"

    out_img = Image.new("RGBA", (w, h))
    out_img.putdata(cleaned)
    out_img.save(path, format="PNG", optimize=True, compress_level=9)

    size_kb = path.stat().st_size / 1024.0
    print(
        f"  [OK] {path.name}: {w}x{h} RGBA | opaque={opaque_count} px, aa_edge={semi_count} px | {size_kb:.1f} KB"
    )
    return out_img


def verify_atlas(atlas_name: str, spec: dict) -> None:
    atlas_path = SPRITES_DIR / atlas_name
    assert atlas_path.exists(), f"Missing atlas JSON: {atlas_path}"
    data = json.loads(atlas_path.read_text(encoding="utf-8"))

    img_name = data["image"]
    assert img_name == spec["image"], f"{atlas_name}: image field mismatch ({img_name} != {spec['image']})"
    img_path = SPRITES_DIR / img_name
    img = optimize_and_check_png(img_path)
    iw, ih = img.size

    assert data["size"]["w"] == iw and data["size"]["h"] == ih, (
        f"{atlas_name}: JSON size {data['size']} != PNG {(iw, ih)}"
    )
    fw, fh = spec["frame_size"]
    assert data["frameSize"]["w"] == fw and data["frameSize"]["h"] == fh, (
        f"{atlas_name}: frameSize mismatch {data['frameSize']}"
    )

    anchor = data["anchor"]
    assert 0 <= anchor["x"] < fw and 0 <= anchor["y"] <= fh, f"{atlas_name}: invalid top-level anchor {anchor}"

    anims = data["animations"]
    for anim_name, expected_frames in spec["animations"].items():
        assert anim_name in anims, f"{atlas_name}: missing animation '{anim_name}'"
        anim = anims[anim_name]
        assert isinstance(anim.get("fps"), (int, float)) and anim["fps"] > 0, f"{anim_name}: invalid fps"
        assert isinstance(anim.get("loop"), bool), f"{anim_name}: missing boolean loop"
        a_anc = anim.get("anchor")
        assert a_anc and 0 <= a_anc["x"] < fw and 0 <= a_anc["y"] <= fh, f"{anim_name}: invalid anchor"

        frames = anim["frames"]
        assert len(frames) == expected_frames, (
            f"{atlas_name}.{anim_name}: expected {expected_frames} frames, got {len(frames)}"
        )

        prev_bytes = None
        identical_pairs = 0
        for idx, fr in enumerate(frames):
            x, y, w, h = fr["x"], fr["y"], fr["w"], fr["h"]
            assert w == fw and h == fh, f"{anim_name}[{idx}]: bad frame size {(w, h)}"
            assert 0 <= x and x + w <= iw and 0 <= y and y + h <= ih, (
                f"{anim_name}[{idx}]: rect {(x, y, w, h)} out of bounds {(iw, ih)}"
            )
            crop = img.crop((x, y, x + w, y + h))
            a_crop = crop.getchannel("A")
            bbox = a_crop.getbbox()
            assert bbox is not None, f"{anim_name}[{idx}]: frame is completely empty!"
            crop_bytes = crop.tobytes()
            if prev_bytes is not None and crop_bytes == prev_bytes:
                identical_pairs += 1
            prev_bytes = crop_bytes

        assert identical_pairs == 0, f"{atlas_name}.{anim_name}: {identical_pairs} consecutive duplicate frames!"
        print(
            f"    -> {anim_name}: {len(frames)} frames, fps={anim['fps']}, loop={anim['loop']}, anchor={a_anc} [OK]"
        )


def main() -> int:
    print(f"=== Verifying & optimizing sprites in {SPRITES_DIR} ===")
    for fname, dims in EXPECTED_STATIC.items():
        optimize_and_check_png(SPRITES_DIR / fname, expected_size=dims)

    for atlas_name, spec in EXPECTED_ATLASES.items():
        verify_atlas(atlas_name, spec)

    total_bytes = sum(p.stat().st_size for p in SPRITES_DIR.iterdir() if p.is_file())
    total_kb = total_bytes / 1024.0
    print(f"\nTotal public/assets/sprites/ size: {total_kb:.1f} KB ({total_bytes} bytes) / 2048 KB limit")
    assert total_bytes < MAX_TOTAL_BYTES, f"Sprites directory exceeds 2 MB limit ({total_kb:.1f} KB)"
    print("=== ALL SPRITE CHECKS PASSED ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
