"""ElDorado 2.0 Blender 5.2 procedural 3D character & entity sprite atlas generator.

Usage:
  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --factory-startup --python tools/blender/generate_sprites.py
  Optional args after `--`:
    --only astronaut|ella|ship|statue|all   (default: all)
    --samples 48                            (Cycles SPP, default: 48)
    --supersample 2                         (2x premul AA downsample, default: 2)
    --out public/assets/sprites             (output directory relative to repo root)
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from typing import Any

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import bpy
import numpy as np

import model_astronaut
import model_ella
import model_ship
import model_statue
import scene_utils as SU


def _parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        user_args = argv[argv.index("--") + 1 :]
    else:
        user_args = []
    parser = argparse.ArgumentParser(description="ElDorado 2.0 Blender 5.2 Sprite Generator")
    parser.add_argument(
        "--only",
        choices=["all", "astronaut", "ella", "ship", "statue"],
        default="all",
        help="Which asset(s) to render.",
    )
    parser.add_argument("--samples", type=int, default=48, help="Cycles samples per pixel.")
    parser.add_argument("--supersample", type=int, default=2, help="Supersampling factor before premul downsample.")
    parser.add_argument(
        "--out",
        default=os.path.join(REPO_ROOT, "public", "assets", "sprites"),
        help="Output directory for sprites and atlas JSONs.",
    )
    return parser.parse_args(user_args)


def generate_astronaut(out_dir: str, samples: int, supersample: int) -> None:
    """Render Astronaut protagonist 6 animations (36 frames, 96x96 RGBA) & atlas JSON."""
    t0 = time.time()
    SU.clear_scene()
    frame_w, frame_h = 96, 96
    scene = SU.configure_render(frame_w * supersample, frame_h * supersample, samples=samples)

    # Orthographic camera with subtle 12-deg elevation for clear 2.5D volume & Z-depth walk readability
    cam_target = (0.0, 0.0, 0.96)
    ortho_scale = 2.30
    cam = SU.setup_ortho_camera(target=cam_target, ortho_scale=ortho_scale, pitch_deg=12.0, yaw_deg=0.0)
    SU.setup_studio_lights(target=cam_target, scale=1.0, yaw_deg=0.0)

    arm_obj, _ = model_astronaut.build_astronaut()

    # Exact projected ground-plane foot center anchor inside the 96x96 cell
    ax_f, ay_f = SU.project_world_to_pixel(cam, (0.0, 0.0, 0.0), frame_w, frame_h)
    anchor_x = int(round(ax_f))
    anchor_y = int(round(ay_f))

    anims = model_astronaut.ASTRONAUT_ANIMATIONS
    max_cols = max(count for _, count, _, _, _, _ in anims)  # 8 columns
    num_rows = len(anims)  # 6 rows
    sheet_w = max_cols * frame_w  # 768
    sheet_h = num_rows * frame_h  # 576
    sheet = np.zeros((sheet_h, sheet_w, 4), dtype=np.float32)

    atlas_anims: dict[str, Any] = {}
    for row_idx, (anim_name, frame_count, fps, loop, mirrorable, pose_fn) in enumerate(anims):
        frames_meta = []
        # Slightly increase pitch to 14 deg for Z-depth walks so front/back boot stepping reads unmistakably!
        pitch = 14.5 if anim_name in ("walk_into_z", "walk_out_z") else 11.5
        cam.location = (0.0, 0.0, 0.0)
        # Re-aim camera cleanly keeping exact ground anchor consistent
        bpy.data.objects.remove(cam, do_unlink=True)
        cam = SU.setup_ortho_camera(target=cam_target, ortho_scale=ortho_scale, pitch_deg=pitch, yaw_deg=0.0)
        anim_ax_f, anim_ay_f = SU.project_world_to_pixel(cam, (0.0, 0.0, 0.0), frame_w, frame_h)
        anim_anchor = {"x": int(round(anim_ax_f)), "y": int(round(anim_ay_f))}

        for col_idx in range(frame_count):
            pose_fn(arm_obj, col_idx, frame_count)
            bpy.context.view_layer.update()
            rgba = SU.render_frame_rgba(scene, frame_w, frame_h, supersample=supersample)

            x0 = col_idx * frame_w
            y0 = row_idx * frame_h
            sheet[y0 : y0 + frame_h, x0 : x0 + frame_w, :] = rgba
            frames_meta.append({"x": x0, "y": y0, "w": frame_w, "h": frame_h})

        atlas_anims[anim_name] = {
            "fps": fps,
            "loop": loop,
            "mirrorable": mirrorable,
            "anchor": anim_anchor,
            "frames": frames_meta,
        }
        print(f"  [astronaut] {anim_name}: {frame_count} frames rendered (anchor={anim_anchor})")

    sheet_path = os.path.join(out_dir, "astronaut_sheet.png")
    atlas_path = os.path.join(out_dir, "astronaut_atlas.json")
    SU.save_rgba_png(sheet, sheet_path)

    atlas = {
        "version": "2.0",
        "image": "astronaut_sheet.png",
        "size": {"w": sheet_w, "h": sheet_h},
        "frameSize": {"w": frame_w, "h": frame_h},
        "anchor": {
            "x": anchor_x,
            "y": anchor_y,
            "nx": round(anchor_x / float(frame_w), 4),
            "ny": round(anchor_y / float(frame_h), 4),
        },
        "animations": atlas_anims,
    }
    with open(atlas_path, "w", encoding="utf-8") as f:
        json.dump(atlas, f, indent=2, ensure_ascii=False)
        f.write("\n")

    print(f"[astronaut] Saved {sheet_path} ({sheet_w}x{sheet_h}) & {atlas_path} in {time.time() - t0:.1f}s")


def generate_ella(out_dir: str, samples: int, supersample: int) -> None:
    """Render Navigator Ella 4-frame warm scarf explorer idle (96x96 RGBA) & atlas JSON."""
    t0 = time.time()
    SU.clear_scene()
    frame_w, frame_h = 96, 96
    scene = SU.configure_render(frame_w * supersample, frame_h * supersample, samples=samples)

    cam_target = (0.0, 0.0, 0.88)
    ortho_scale = 2.18
    cam = SU.setup_ortho_camera(target=cam_target, ortho_scale=ortho_scale, pitch_deg=11.0, yaw_deg=0.0)
    SU.setup_studio_lights(target=cam_target, scale=1.0, yaw_deg=0.0)

    arm_obj, _ = model_ella.build_ella()

    ax_f, ay_f = SU.project_world_to_pixel(cam, (0.0, 0.0, 0.0), frame_w, frame_h)
    anchor_x = int(round(ax_f))
    anchor_y = int(round(ay_f))

    frame_count = 4
    sheet_w = frame_count * frame_w  # 384
    sheet_h = frame_h  # 96
    sheet = np.zeros((sheet_h, sheet_w, 4), dtype=np.float32)

    frames_meta = []
    for col_idx in range(frame_count):
        model_ella.pose_ella_idle(arm_obj, col_idx, frame_count)
        bpy.context.view_layer.update()
        rgba = SU.render_frame_rgba(scene, frame_w, frame_h, supersample=supersample)
        x0 = col_idx * frame_w
        sheet[0:frame_h, x0 : x0 + frame_w, :] = rgba
        frames_meta.append({"x": x0, "y": 0, "w": frame_w, "h": frame_h})

    sheet_path = os.path.join(out_dir, "ella_sheet.png")
    atlas_path = os.path.join(out_dir, "ella_atlas.json")
    SU.save_rgba_png(sheet, sheet_path)

    atlas = {
        "version": "2.0",
        "image": "ella_sheet.png",
        "size": {"w": sheet_w, "h": sheet_h},
        "frameSize": {"w": frame_w, "h": frame_h},
        "anchor": {
            "x": anchor_x,
            "y": anchor_y,
            "nx": round(anchor_x / float(frame_w), 4),
            "ny": round(anchor_y / float(frame_h), 4),
        },
        "animations": {
            "idle": {
                "fps": 6,
                "loop": True,
                "mirrorable": True,
                "anchor": {"x": anchor_x, "y": anchor_y},
                "frames": frames_meta,
            }
        },
    }
    with open(atlas_path, "w", encoding="utf-8") as f:
        json.dump(atlas, f, indent=2, ensure_ascii=False)
        f.write("\n")

    print(f"[ella] Saved {sheet_path} ({sheet_w}x{sheet_h}) & {atlas_path} in {time.time() - t0:.1f}s")


def generate_ship(out_dir: str, samples: int, supersample: int) -> None:
    """Render retro brass/wood/glass Explorer Ship (256x256 RGBA)."""
    t0 = time.time()
    SU.clear_scene()
    out_w, out_h = 256, 256
    scene = SU.configure_render(out_w * supersample, out_h * supersample, samples=max(samples, 64))

    cam_target = (0.0, 0.0, 1.48)
    ortho_scale = 3.75
    SU.setup_ortho_camera(target=cam_target, ortho_scale=ortho_scale, pitch_deg=15.0, yaw_deg=26.0, distance=16.0)
    SU.setup_studio_lights(target=cam_target, scale=1.65, yaw_deg=26.0)

    model_ship.build_explorer_ship()
    bpy.context.view_layer.update()

    rgba = SU.render_frame_rgba(scene, out_w, out_h, supersample=supersample)
    out_path = os.path.join(out_dir, "ship_explorer.png")
    SU.save_rgba_png(rgba, out_path)
    print(f"[ship] Saved {out_path} ({out_w}x{out_h}) in {time.time() - t0:.1f}s")


def generate_statue(out_dir: str, samples: int, supersample: int) -> None:
    """Render Ancient Memory Statue with glowing runes (128x192 RGBA)."""
    t0 = time.time()
    SU.clear_scene()
    out_w, out_h = 128, 192
    scene = SU.configure_render(out_w * supersample, out_h * supersample, samples=max(samples, 64))

    cam_target = (0.0, 0.0, 1.48)
    # Note: for portrait 128x192 (aspect 2:3), Blender ortho_scale controls the LONGER axis (height = 3.32m)
    ortho_scale = 3.32
    SU.setup_ortho_camera(target=cam_target, ortho_scale=ortho_scale, pitch_deg=10.0, yaw_deg=14.0, distance=14.0)
    SU.setup_studio_lights(target=cam_target, scale=1.35, yaw_deg=14.0)

    model_statue.build_memory_statue()
    bpy.context.view_layer.update()

    rgba = SU.render_frame_rgba(scene, out_w, out_h, supersample=supersample)
    out_path = os.path.join(out_dir, "statue_memory.png")
    SU.save_rgba_png(rgba, out_path)
    print(f"[statue] Saved {out_path} ({out_w}x{out_h}) in {time.time() - t0:.1f}s")


def main() -> None:
    args = _parse_args()
    out_dir = os.path.abspath(args.out)
    os.makedirs(out_dir, exist_ok=True)

    print(f"=== ElDorado 2.0 Blender {bpy.app.version_string} Sprite Generator ===")
    print(f"Output directory: {out_dir}")
    print(f"Target: {args.only} | Samples: {args.samples} | Supersample: {args.supersample}x")

    if args.only in ("all", "astronaut"):
        generate_astronaut(out_dir, args.samples, args.supersample)
    if args.only in ("all", "ella"):
        generate_ella(out_dir, args.samples, args.supersample)
    if args.only in ("all", "ship"):
        generate_ship(out_dir, args.samples, args.supersample)
    if args.only in ("all", "statue"):
        generate_statue(out_dir, args.samples, args.supersample)

    print("=== Sprite generation complete! ===")


if __name__ == "__main__":
    main()
