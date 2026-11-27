#!/usr/bin/env python3
"""Generate Gaussian-blurred frosted-glass backdrops, cover thumbnails, and normalized imports."""

import os
import pathlib
import shutil
import subprocess
import sys


def _save_jpeg_atomic(img, dst: str, quality: int) -> None:
    pathlib.Path(dst).parent.mkdir(parents=True, exist_ok=True)
    tmp = f"{dst}.tmp.{os.getpid()}.jpg"
    try:
        img.save(tmp, format="JPEG", quality=quality)
        os.replace(tmp, dst)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass


def _render_thumb_im(im, dst: str, tw: int, th: int) -> None:
    from PIL import Image

    src_aspect = im.width / max(1, im.height)
    dst_aspect = tw / max(1, th)
    sx, sy, sw, sh = 0, 0, im.width, im.height
    if src_aspect > dst_aspect:
        sw = max(1, round(im.height * dst_aspect))
        sx = (im.width - sw) // 2
    elif src_aspect < dst_aspect:
        sh = max(1, round(im.width / dst_aspect))
        sy = (im.height - sh) // 2
    cropped = im.crop((sx, sy, sx + sw, sy + sh)).resize((tw, th), Image.LANCZOS)
    _save_jpeg_atomic(cropped, dst, 85)


def _blur_sigma(radius: int) -> float:
    # Small radii blur at output resolution, matching the Windows helper's 3-pass box blur.
    return max(1.0, radius * 1.1) if radius <= 6 else max(1.0, radius * 0.65)


def _render_frost_im(im, dst: str, radius: int, grain: int, lift: float, saturate: float, max_out: int = 1920) -> None:
    from PIL import Image, ImageEnhance, ImageFilter

    out_w = min(im.width, max_out if max_out > 0 else 1920)
    out_h = max(1, round(im.height * (out_w / im.width)))
    work = im if (im.width == out_w and im.height == out_h) else im.resize((out_w, out_h), Image.LANCZOS)
    blurred = work.filter(ImageFilter.GaussianBlur(radius=_blur_sigma(radius)))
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

    _save_jpeg_atomic(out, dst, 90)


def _execute_specs_pil(im, specs) -> None:
    for raw in specs:
        if not raw:
            continue
        force = raw.startswith("force:")
        spec = raw[6:] if force else raw
        parts = spec.split("|")
        if len(parts) < 4:
            continue
        kind, dst = parts[0], parts[1]
        if not force and os.path.exists(dst):
            continue
        if kind == "thumb":
            _render_thumb_im(im, dst, int(float(parts[2])), int(float(parts[3])))
        elif kind == "frost" and len(parts) >= 6:
            _render_frost_im(
                im,
                dst,
                int(float(parts[2])),
                int(float(parts[3])),
                float(parts[4]),
                float(parts[5]),
                _max_out(parts),
            )


def _max_out(parts) -> int:
    return int(float(parts[6])) if len(parts) >= 7 else 1920


def _render_magick_single(src: str, dst: str, radius: int, grain: int, saturate: float, max_out: int = 1920) -> bool:
    exe = shutil.which("magick") or shutil.which("convert")
    if not exe:
        return False
    pathlib.Path(dst).parent.mkdir(parents=True, exist_ok=True)
    sigma = _blur_sigma(radius)
    noise_att = round(min(0.35, grain / 45.0), 3)
    sat_pct = round(saturate * 100.0, 1)
    cmd = [
        exe,
        src,
        "-resize",
        f"{max_out}x{max_out}>",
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


def _render_magick_thumb(src: str, dst: str, tw: int, th: int) -> bool:
    exe = shutil.which("magick") or shutil.which("convert")
    if not exe:
        return False
    pathlib.Path(dst).parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        exe,
        src,
        "-resize",
        f"{tw}x{th}^",
        "-gravity",
        "center",
        "-extent",
        f"{tw}x{th}",
        "-quality",
        "85",
        dst,
    ]
    return subprocess.run(cmd, check=False).returncode == 0


def _render_magick_import(src: str, norm_dst: str, max_w: int, thumb_dst: str, tw: int, th: int, specs) -> bool:
    exe = shutil.which("magick") or shutil.which("convert")
    if not exe:
        return False
    pathlib.Path(norm_dst).parent.mkdir(parents=True, exist_ok=True)
    if subprocess.run([exe, src, "-resize", f"{max_w}x{max_w}>", "-quality", "92", norm_dst], check=False).returncode != 0:
        return False
    _render_magick_thumb(norm_dst, thumb_dst, tw, th)
    for raw in specs:
        spec = raw[6:] if raw.startswith("force:") else raw
        parts = spec.split("|")
        if len(parts) >= 6 and parts[0] == "frost":
            _render_magick_single(norm_dst, parts[1], int(float(parts[2])), int(float(parts[3])), float(parts[5]), _max_out(parts))
    return True


def main() -> int:
    args = sys.argv[1:]
    if not args:
        sys.stderr.write("Usage: frost.py <batch|import|src> ...\n")
        return 2

    mode = args[0]
    if mode not in ("batch", "import", "single"):
        if len(args) < 5:
            return 2
        args = ["single"] + args
        mode = "single"

    try:
        from PIL import Image
    except ImportError:
        Image = None

    if mode == "single":
        if len(args) < 6:
            return 2
        src, dst = args[1], args[2]
        radius = int(float(args[3]))
        grain = int(float(args[4]))
        lift = float(args[5])
        saturate = float(args[6]) if len(args) > 6 else 1.0
        max_out = int(float(args[7])) if len(args) > 7 else 1920
        if Image is not None:
            with Image.open(src) as raw_im:
                _render_frost_im(raw_im.convert("RGB"), dst, radius, grain, lift, saturate, max_out)
            return 0
        return 0 if _render_magick_single(src, dst, radius, grain, saturate, max_out) else 1

    if mode == "batch":
        if len(args) < 3:
            return 0
        src, specs = args[1], args[2:]
        pending = []
        for raw in specs:
            force = raw.startswith("force:")
            parts = (raw[6:] if force else raw).split("|")
            if len(parts) >= 4 and (force or not os.path.exists(parts[1])):
                pending.append(raw)
        if not pending:
            return 0
        if Image is not None:
            with Image.open(src) as raw_im:
                _execute_specs_pil(raw_im.convert("RGB"), pending)
            return 0
        ok = True
        for raw in pending:
            parts = (raw[6:] if raw.startswith("force:") else raw).split("|")
            if parts[0] == "thumb":
                ok = _render_magick_thumb(src, parts[1], int(float(parts[2])), int(float(parts[3]))) and ok
            elif parts[0] == "frost" and len(parts) >= 6:
                ok = _render_magick_single(src, parts[1], int(float(parts[2])), int(float(parts[3])), float(parts[5]), _max_out(parts)) and ok
        return 0 if ok else 1

    if mode == "import":
        if len(args) < 7:
            return 2
        src, norm_dst, max_w, thumb_dst, tw, th = args[1], args[2], int(float(args[3])), args[4], int(float(args[5])), int(float(args[6]))
        extra = args[7:]
        if Image is not None:
            with Image.open(src) as raw_im:
                im = raw_im.convert("RGB")
                out_w = min(im.width, max(640, max_w))
                out_h = max(1, round(im.height * (out_w / im.width)))
                norm = im if (im.width == out_w and im.height == out_h) else im.resize((out_w, out_h), Image.LANCZOS)
                _save_jpeg_atomic(norm, norm_dst, 92)
                _render_thumb_im(norm, thumb_dst, tw, th)
                if extra:
                    _execute_specs_pil(norm, extra)
            return 0
        return 0 if _render_magick_import(src, norm_dst, max_w, thumb_dst, tw, th, extra) else 1

    return 2


if __name__ == "__main__":
    raise SystemExit(main())
