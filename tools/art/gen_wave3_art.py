#!/usr/bin/env python3
"""Generate ElDorado v2.0 Wave 3 ComfyUI artworks (4 underground parallax backdrops + 2 CG plates).

Uses the local ComfyUI HTTP API (`comfyui:zimage` workflow, 1280x720 16:9) matching the
exact visual pipeline and WebP encoding conventions of PR #67 and PR #75.

Zero hardcoded secrets. Run with ComfyUI's Python environment:
  E:\\AI\\ComfyUI\\.venv\\Scripts\\python.exe tools/art/gen_wave3_art.py
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from PIL import Image

COMFY_URL = os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188")
COMFY_PYTHON = os.environ.get("COMFYUI_PYTHON", r"E:\AI\ComfyUI\.venv\Scripts\python.exe")
COMFY_MAIN = os.environ.get(
    "COMFYUI_MAIN", r"C:\Users\ChaosLuna\ComfyUI-Installs\ComfyUI\ComfyUI\main.py"
)
COMFY_BASE = os.environ.get("COMFYUI_BASE", r"E:\AI\ComfyUI")
COMFY_OUTPUT = os.environ.get("COMFYUI_OUTPUT", r"E:\AI\ComfyUI\output")

REPO_ROOT = Path(__file__).resolve().parents[2]
ART_DIR = REPO_ROOT / "public" / "assets" / "art"

TARGET_WIDTH = 1280
TARGET_HEIGHT = 720
MAX_FILE_BYTES = 160 * 1024  # 160 KiB hard cap per Wave 3 artwork
TARGET_TOTAL_BYTES = int(0.9 * 1024 * 1024)  # <= 0.9 MiB total addition

SHARED_STYLE = (
    "2D hand-painted indie game illustration, cohesive painterly cel-shaded storybook "
    "sci-fi fantasy art style, crisp readable silhouettes, clean stylized brushwork, "
    "rich atmospheric depth and layered volumetric fog, warm brass and amber highlights "
    "contrasting with deep cosmic indigo and teal shadows, widescreen 16:9 cinematic "
    "composition, masterpiece, best quality"
)

BG_ENV_STYLE = (
    "2D hand-painted architectural landscape background painting, pure empty uninhabited "
    "scenery without any people or figures, cohesive painterly cel-shaded storybook "
    "sci-fi fantasy art style, crisp dark ink outlines, layered atmospheric depth and "
    "volumetric mist, warm brass and amber highlights contrasting with deep cosmic indigo "
    "and teal shadows, widescreen 16:9 scenic vista, masterpiece, best quality"
)

SHARED_NEGATIVE = (
    "text, letters, words, title, logo, watermark, signature, UI, HUD, health bar, "
    "borders, frame, letterbox, blurry, lowres, jpeg artifacts, photorealistic photo, "
    "3d render plastic, deformed anatomy, extra limbs, extra fingers, distorted face, "
    "cluttered messy noise"
)

ARTWORKS: list[dict] = [
    {
        "id": "bg_underground_homeworld",
        "filename": "bg_underground_homeworld.webp",
        "seed": 20260311,
        "description": "壁炉星深地水渠洞窟视差背景：苔藓古石拱廊、垂挂微光巨根与琥珀孢子雾潭",
        "prompt": (
            f"{BG_ENV_STYLE}, deep subterranean cavern beneath a mossy ancient forest, "
            "towering moss-draped carved stone aqueduct arches receding into misty depth, "
            "giant gnarled tree roots with warm bioluminescent amber lanterns and glowing "
            "spores hanging down from the high vaulted stone ceiling, tranquil misty "
            "subterranean teal water pool at the bottom reflecting the warm golden glow, "
            "soft lantern depth fog contrasting with deep cosmic indigo-teal cavern shadows"
        ),
        "negative": f"{SHARED_NEGATIVE}, person, human, character, silhouette, creature",
    },
    {
        "id": "bg_underground_hourglass",
        "filename": "bg_underground_hourglass.webp",
        "seed": 20260312,
        "description": "沙漏星深地沙瀑星象厅视差背景：裂隙天光砂岩巨谷、流金沙瀑与巨型古黄铜齿轮",
        "prompt": (
            f"{BG_ENV_STYLE}, colossal sunlit underground sandstone canyon vault inside a "
            "desert planet, bright shafts of warm golden sunlight streaming from high rocky "
            "ceiling fissures, smooth cascading golden sand waterfalls pouring into sweeping "
            "rippled desert sand dunes below, monumental weathered ancient brass astrolabe "
            "wheels, interlocking clockwork gears, and carved sandstone temple pillars lining "
            "the cavern walls, deep warm umber and indigo shadow recesses creating grand depth"
        ),
        "negative": f"{SHARED_NEGATIVE}, person, human, character, silhouette, creature",
    },
    {
        "id": "bg_underground_comet",
        "filename": "bg_underground_comet.webp",
        "seed": 20260313,
        "description": "冰彗星冰川晶殿深地视差背景：半透明湛蓝冰晶穹顶、青碧折射光束与冰封古黄铜观测肋骨",
        "prompt": (
            f"{BG_ENV_STYLE}, cathedral-like subterranean ice glacier cavern inside a "
            "frozen comet, towering translucent cerulean and sapphire crystal spires and "
            "faceted frozen cathedral arches, luminous turquoise and cyan light beams "
            "refracting down through crystalline ice domes, massive sunken ancient weathered "
            "brass observatory ribs and gilded mechanical arcs frozen inside clear glacial "
            "ice walls amidst deep cosmic blue mist and reflective frozen lake floor"
        ),
        "negative": f"{SHARED_NEGATIVE}, person, human, character, silhouette, creature",
    },
    {
        "id": "bg_underground_hollow",
        "filename": "bg_underground_hollow.webp",
        "seed": 20260304,
        "description": "碎空星地心熔炉视差背景：黑曜深紫裂渊、悬浮玄武岩残拱与古黄铜稳态环中的熔金星核",
        "prompt": (
            f"{SHARED_STYLE}, wide 2D side-scrolling parallax game environment backdrop, "
            "dramatic vast deep underground obsidian-violet chasm inside a hollow shattered planet, "
            "radiant pulsing molten-gold Star Core suspended in the center inside monumental "
            "ancient weathered brass concentric stabilizer rings and glowing golden runes, "
            "floating fractured dark basalt arches and suspended ruins drifting in low gravity "
            "around the glowing core against deep indigo-violet abyssal fog, "
            "empty atmospheric vista with no characters and no people"
        ),
        "negative": f"{SHARED_NEGATIVE}, person, human, character, astronaut, creature",
    },
    {
        "id": "cg_awakening_campfire",
        "filename": "cg_awakening_campfire.webp",
        "seed": 20260305,
        "description": "开篇篝火初醒过场插画：身着黄铜饰边宇航服的旅人静坐苔藓悬崖篝火旁，远眺双星环夜空与古黄铜望远镜剪影",
        "prompt": (
            f"{SHARED_STYLE}, cozy emotional indie game opening key scene CG illustration, "
            "a lone stylized explorer wearing a warm rustic brass-trimmed olive and ochre space suit "
            "with rounded glass visor helmet resting peacefully on a mossy log beside a glowing "
            "crackling timber campfire on a cliff edge, an antique brass tripod telescope silhouetted "
            "next to the fire, dark pine tree silhouettes framing the mossy cliff overlooking a misty "
            "twilight valley, breathtaking vast golden-indigo starry night sky above featuring "
            "distant glowing ringed twin planets and shimmering stardust nebulae, warm firelight "
            "rim lighting on the explorer and rocks"
        ),
        "negative": f"{SHARED_NEGATIVE}, multiple people, crowd, modern city, sci-fi armor gun",
    },
    {
        "id": "cg_star_core_bridge",
        "filename": "cg_star_core_bridge.webp",
        "seed": 20260306,
        "description": "星核共鸣之桥高潮插画：四颗行星在浩瀚星海中连成金色谐振光束，汇聚唤醒悬浮太空的古黄铜星核星象拱门",
        "prompt": (
            f"{SHARED_STYLE}, climactic epic cosmic indie game storybook CG illustration, "
            "four distinct distant planets across a deep indigo-teal starry nebula — a verdant mossy "
            "homeworld, a sunlit golden desert twin, a glowing cerulean icy comet, and a violet "
            "fractured hollow world — aligned in celestial harmony emitting four luminous golden "
            "harmonic resonance light beams that converge dramatically into a monumental awakened "
            "ancient weathered brass Star Core astrolabe archway floating in starry outer space, "
            "radiant golden stardust ribbons, concentric sacred geometric light rings, awe-inspiring "
            "warm amber and celestial teal illumination"
        ),
        "negative": f"{SHARED_NEGATIVE}, spaceship cockpit HUD, lasers battle, explosion chaos",
    },
]


def ensure_comfyui_running(timeout_sec: int = 120) -> None:
    """Ensure local ComfyUI server is running; start it if unreachable."""
    try:
        with urllib.request.urlopen(f"{COMFY_URL}/system_stats", timeout=2) as resp:
            if resp.status == 200:
                print(f"ComfyUI already running at {COMFY_URL}.", flush=True)
                return
    except Exception:
        pass

    print("ComfyUI not running. Starting local ComfyUI server...", flush=True)
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    subprocess.Popen(
        [COMFY_PYTHON, COMFY_MAIN, "--base-directory", COMFY_BASE, "--port", "8188"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )

    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{COMFY_URL}/system_stats", timeout=2) as resp:
                if resp.status == 200:
                    print("ComfyUI server is ready.", flush=True)
                    return
        except Exception:
            pass
        time.sleep(2)
    raise RuntimeError(f"ComfyUI failed to start within {timeout_sec}s.")


def build_zimage_workflow(prompt: str, negative: str, seed: int, prefix: str) -> dict:
    return {
        "1": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": {"ckpt_name": r"ZImageTurbo\moodyV900001.ewMB.safetensors"},
        },
        "2": {
            "class_type": "CLIPLoader",
            "inputs": {
                "clip_name": r"Qwen\qwen_3_4b.safetensors",
                "type": "qwen_image",
                "device": "default",
            },
        },
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": "ae.safetensors"}},
        "4": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["2", 0]}},
        "5": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["2", 0]}},
        "6": {
            "class_type": "EmptyLatentImage",
            "inputs": {"width": TARGET_WIDTH, "height": TARGET_HEIGHT, "batch_size": 1},
        },
        "7": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["1", 0],
                "seed": seed,
                "steps": 12,
                "cfg": 1.0,
                "sampler_name": "euler",
                "scheduler": "sgm_uniform",
                "positive": ["4", 0],
                "negative": ["5", 0],
                "latent_image": ["6", 0],
                "denoise": 1.0,
            },
        },
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["7", 0], "vae": ["3", 0]}},
        "9": {
            "class_type": "SaveImage",
            "inputs": {"images": ["8", 0], "filename_prefix": prefix},
        },
    }


def submit_and_wait(workflow: dict, output_node: str = "9") -> Path:
    req = urllib.request.Request(
        f"{COMFY_URL}/prompt",
        data=json.dumps({"prompt": workflow}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req) as resp:
        res = json.loads(resp.read().decode("utf-8"))
    prompt_id = res["prompt_id"]
    print(f"  Submitted prompt_id={prompt_id}", flush=True)

    while True:
        with urllib.request.urlopen(f"{COMFY_URL}/history/{prompt_id}") as resp:
            hist = json.loads(resp.read().decode("utf-8"))
        if prompt_id in hist:
            entry = hist[prompt_id]
            status = entry.get("status", {})
            if status.get("status_str") == "error":
                raise RuntimeError(f"ComfyUI error: {json.dumps(status, indent=2)}")
            outputs = entry.get("outputs", {})
            if output_node in outputs and "images" in outputs[output_node]:
                info = outputs[output_node]["images"][0]
                subfolder = info.get("subfolder", "")
                filename = info["filename"]
                return Path(COMFY_OUTPUT) / subfolder / filename if subfolder else Path(COMFY_OUTPUT) / filename
        time.sleep(1.5)


def encode_webp_within_budget(src_png: Path, dst_webp: Path, max_bytes: int = MAX_FILE_BYTES) -> tuple[int, int]:
    """Resize if needed to 1280x720 and encode high-quality WebP within max_bytes."""
    dst_webp.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src_png) as img:
        rgb = img.convert("RGB")
        if rgb.size != (TARGET_WIDTH, TARGET_HEIGHT):
            rgb = rgb.resize((TARGET_WIDTH, TARGET_HEIGHT), Image.Resampling.LANCZOS)

        for quality in (84, 80, 76, 72, 68, 64, 60, 56):
            rgb.save(dst_webp, format="WEBP", quality=quality, method=6)
            size = dst_webp.stat().st_size
            if size <= max_bytes:
                return size, quality
        raise RuntimeError(
            f"Unable to compress {dst_webp.name} under {max_bytes} B (last size: {dst_webp.stat().st_size} B)"
        )


def parse_seed_overrides(items: list[str]) -> dict[str, int]:
    overrides: dict[str, int] = {}
    for item in items:
        if "=" not in item:
            raise ValueError(f"Invalid --seed-override '{item}', expected id=seed")
        k, v = item.split("=", 1)
        overrides[k.strip()] = int(v.strip())
    return overrides


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Wave 3 ComfyUI WebP artworks for ElDorado v2.0")
    parser.add_argument(
        "--only",
        default="",
        help="Comma-separated artwork IDs to generate (default: all 6)",
    )
    parser.add_argument(
        "--seed-override",
        action="append",
        default=[],
        help="Override seed for an artwork ID, e.g. --seed-override bg_underground_comet=12345",
    )
    parser.add_argument(
        "--max-bytes",
        type=int,
        default=MAX_FILE_BYTES,
        help=f"Per-file byte cap (default: {MAX_FILE_BYTES})",
    )
    args = parser.parse_args()

    selected_ids = {s.strip() for s in args.only.split(",") if s.strip()} if args.only else None
    seed_overrides = parse_seed_overrides(args.seed_override)

    targets = [a for a in ARTWORKS if selected_ids is None or a["id"] in selected_ids]
    if not targets:
        print("No matching artwork IDs selected.", file=sys.stderr)
        return 1

    ensure_comfyui_running()

    results = []
    for art in targets:
        art_id = art["id"]
        seed = seed_overrides.get(art_id, art["seed"])
        dst_path = ART_DIR / art["filename"]
        print(f"[{art_id}] Generating 1280x720 (seed={seed})...", flush=True)
        wf = build_zimage_workflow(
            prompt=art["prompt"],
            negative=art["negative"],
            seed=seed,
            prefix=f"eldorado_w3_{art_id}",
        )
        raw_png = submit_and_wait(wf)
        size_bytes, quality = encode_webp_within_budget(raw_png, dst_path, max_bytes=args.max_bytes)
        print(
            f"[{art_id}] Saved {dst_path.relative_to(REPO_ROOT)} "
            f"({size_bytes} B / {size_bytes / 1024:.1f} KiB, q={quality})",
            flush=True,
        )
        results.append(
            {
                "id": art_id,
                "path": f"/assets/art/{art['filename']}",
                "size_bytes": size_bytes,
                "size_kb": round(size_bytes / 1024.0, 1),
                "quality": quality,
                "seed": seed,
            }
        )

    total_bytes = sum((ART_DIR / a["filename"]).stat().st_size for a in ARTWORKS if (ART_DIR / a["filename"]).exists())
    print("\n=== Summary ===", flush=True)
    for r in results:
        print(f"  {r['id']}: {r['size_bytes']} B ({r['size_kb']} KiB, q={r['quality']}, seed={r['seed']})", flush=True)
    print(f"Total across present Wave 3 WebPs: {total_bytes} B ({total_bytes / (1024 * 1024):.3f} MiB)", flush=True)
    if total_bytes > TARGET_TOTAL_BYTES:
        print(
            f"WARNING: Total Wave 3 size ({total_bytes} B) exceeds target {TARGET_TOTAL_BYTES} B (0.9 MiB)!",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
