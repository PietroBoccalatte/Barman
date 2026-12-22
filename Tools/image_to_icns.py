#!/usr/bin/env python3
"""Turns any square picture into Resources/applet.icns (needs: pip install pillow numpy scipy).

    python3 Tools/image_to_icns.py path/to/icon.png            # standard macOS size + soft shadow
    python3 Tools/image_to_icns.py path/to/icon.png --fullbleed # icon fills the whole canvas, no shadow

If the picture has no transparency (a flat PNG with a plain or white-ringed background in its
corners), the corners are cut away automatically so the icon gets a clean rounded outline.
Set "iconImage" in BrandKit.json to make ./build.sh use a picture instead of drawing the sparkle icon.
"""
import os
import sys

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_icon import write_icns  # noqa: E402

S = 1024
BODY = 824


def cut_background(im):
    """Return the image with a proper alpha channel, removing corner/ring background if needed."""
    im = im.convert("RGBA")
    a = np.array(im)
    alpha = a[..., 3]
    if alpha[0, 0] < 200 and alpha[-1, -1] < 200:           # already has transparent corners
        return im
    rgb = a[..., :3].astype(int)
    ref = rgb[0, 0]
    near_ref = (np.abs(rgb - ref).max(axis=2) <= 6)
    # the white outline (including its grey anti-aliased edge) counts as background too
    near_white = (rgb.min(axis=2) >= 110) & ((rgb.max(axis=2) - rgb.min(axis=2)) <= 12)
    candidate = near_ref | near_white
    labels, _ = ndimage.label(candidate)
    h, w = candidate.shape
    outside = np.zeros_like(candidate)
    for y, x in ((0, 0), (0, w - 1), (h - 1, 0), (h - 1, w - 1)):
        if labels[y, x]:
            outside |= labels == labels[y, x]
    if outside.mean() < 0.002:                                # nothing to remove
        return im
    outside = ndimage.binary_dilation(outside, iterations=3)  # eat the anti-aliased fringe
    mask = Image.fromarray(((~outside) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))
    out = im.copy()
    out.putalpha(mask)
    return out


def build(src, fullbleed=False):
    im = cut_background(Image.open(src))
    box = im.getchannel("A").point(lambda v: 255 if v > 128 else 0).getbbox() or (0, 0, im.width, im.height)
    im = im.crop(box)
    side = max(im.size)
    sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    sq.paste(im, ((side - im.width) // 2, (side - im.height) // 2))
    size = S if fullbleed else BODY
    sq = sq.resize((size, size), Image.LANCZOS)
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    off = (S - size) // 2
    if not fullbleed:
        sh = Image.new("L", (S, S), 0)
        sh.paste(sq.getchannel("A"), (off, off + 10))
        sh = sh.filter(ImageFilter.GaussianBlur(14)).point(lambda v: int(v * 0.30))
        canvas.paste(Image.new("RGBA", (S, S), (0, 0, 0, 255)), (0, 0), sh)
    canvas.alpha_composite(sq, (off, off))
    return canvas


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if not args:
        sys.exit(__doc__)
    master = build(args[0], fullbleed="--fullbleed" in sys.argv)
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    res = os.path.join(root, "Resources")
    os.makedirs(res, exist_ok=True)
    master.save(os.path.join(res, "icon_1024.png"))
    write_icns(master, os.path.join(res, "applet.icns"))
    print("Wrote", os.path.join(res, "applet.icns"))
