#!/usr/bin/env python3
"""Generate a Gaussian-blurred frosted-glass backdrop with fine monochrome micro-grain."""

import os
import pathlib
import shutil
import subprocess
import sys


def render_pil(src: str, dst: str, radius: int, grain: int, lift: float, saturate: float) -> bool:
    try:
        from PIL import Image, ImageEnhance, ImageFilter
    except ImportError:
        return False

    im = Image.open(src).convert("RGB")
    out_w = min(im.width, 1920)
    out_h = max(1, round(im.height * (out_w / im.width)))
    if im.width != out_w or im.height != out_h:
        im = im.resize((out_w, out_h), Image.LANCZOS)
    blurred = im.filter(ImageFilter.GaussianBlur(radius=max(1.0, radius * 0.65)))
    if abs(saturate - 1.0) > 0.001:
        blurred = ImageEnhance.Color(blurred).enhance(saturate)

    try:
        import numpy as np

        arr = np.asarray(blurred, dtype=np.float32)
        if lift > 0:
            arr = arr * (1.0 - lift) + lift * 255.0
        if grain > 0:
            rng = np.random.default_rng(2463534242)
            noise = rng.integers(-grain, grain + 1, size=(out_h, out_w, 1), dtype=np.int16).astype(np.float32)
            arr = arr + noise
        out = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB")
    except ImportError:
        out = blurred

    tmp = dst + ".tmp.jpg"
    out.save(tmp, format="JPEG", quality=90)
    os.replace(tmp, dst)
    return True


def render_magick(src: str, dst: str, radius: int, grain: int, saturate: float) -> bool:
    exe = shutil.which("magick") or shutil.which("convert")
    if not exe:
        return False
    sigma = max(1.0, radius * 0.6)
    noise_att = round(min(0.35, grain / 45.0), 3)
    sat_pct = round(saturate * 100.0, 1)
    cmd = [
        exe,
        src,
        "-resize",
        "1920x1920>",
        "-blur",
        f"0x{sigma:.1f}",
        "-modulate",
        f"100,{sat_pct},100",
        "-attenuate",
        str(noise_att),
        "+noise",
        "Gaussian",
        "-quality",
        "90",
        dst,
    ]
    return subprocess.run(cmd, check=False).returncode == 0


def main() -> int:
    if len(sys.argv) < 6:
        sys.stderr.write("Usage: frost.py <src> <dst> <radius> <grain> <lift> [saturate]\n")
        return 2
    src, dst = sys.argv[1], sys.argv[2]
    radius = int(float(sys.argv[3]))
    grain = int(float(sys.argv[4]))
    lift = float(sys.argv[5])
    saturate = float(sys.argv[6]) if len(sys.argv) > 6 else 1.0
    pathlib.Path(dst).parent.mkdir(parents=True, exist_ok=True)
    if render_pil(src, dst, radius, grain, lift, saturate):
        return 0
    if render_magick(src, dst, radius, grain, saturate):
        return 0
    sys.stderr.write("Neither Pillow nor ImageMagick is installed for backdrop frosting.\n")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
