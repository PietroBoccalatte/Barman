#!/usr/bin/env python3
"""Draws Resources/dmg-background.png, the backdrop of the installer window (needs: pillow numpy).

The window is 660x400 pt; the image is drawn at 2x (1320x800) with 144 dpi so Finder shows it
crisp on Retina screens. Icon centres in make-dmg.sh are (170,190) and (490,190) pt.
Run:  python3 Tools/make_dmg_background.py
"""
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1320, 800

def _brand():
    """Reads BrandKit.json (the one file that controls name and colours)."""
    import json
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "BrandKit.json")
    try:
        with open(path) as f:
            kit = json.load(f)
    except Exception:
        kit = {}
    colors = kit.get("colors", {})

    def rgb(h, default):
        h = str(h or default).lstrip("#")
        try:
            return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
        except Exception:
            return np.array([int(default[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return (str(kit.get("appName") or "Aside"),
            rgb(colors.get("accent"), "#5C80FF"), rgb(colors.get("accent2"), "#9E66F2"))


APP_NAME, BRAND_A, BRAND_B = _brand()
BLUE = BRAND_A * 0.88                    # a touch deeper than the icon so Finder's labels stay readable
VIOLET = BRAND_B * 0.88                  # in both light and dark mode


def font(size, bold=False):
    names = (["DejaVuSans-Bold.ttf", "Helvetica Bold.ttf"] if bold else ["DejaVuSans.ttf", "Helvetica.ttf"])
    for base in ("/usr/share/fonts/truetype/dejavu/", "/System/Library/Fonts/", ""):
        for n in names:
            try:
                return ImageFont.truetype(base + n, size)
            except OSError:
                pass
    return ImageFont.load_default(size)


def main():
    ys, xs = np.mgrid[0:H, 0:W].astype(np.float64)
    t = np.clip((xs / W * 0.6 + ys / H * 0.4), 0, 1)
    rgb = BLUE[None, None, :] * (1 - t[..., None]) + VIOLET[None, None, :] * t[..., None]
    glow = np.exp(-(((xs - W * 0.15) ** 2 + (ys - H * 0.05) ** 2) / (2 * (W * 0.35) ** 2)))
    rgb = rgb + (1 - rgb) * glow[..., None] * 0.10
    img = Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8), "RGB").convert("RGBA")

    # Arrow between the two icon slots (icon centres at x=340 and x=980 px, y=380 px)
    arrow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(arrow)
    y = 380
    x0, x1 = 530, 790
    d.line([(x0, y), (x1 - 26, y)], fill=(255, 255, 255, 235), width=16)
    d.polygon([(x1 - 40, y - 42), (x1 + 16, y), (x1 - 40, y + 42)], fill=(255, 255, 255, 235))
    shadow = arrow.filter(ImageFilter.GaussianBlur(10))
    shadow = Image.merge("RGBA", (Image.new("L", (W, H), 20), Image.new("L", (W, H), 20),
                                  Image.new("L", (W, H), 60), shadow.getchannel("A").point(lambda v: int(v * 0.35))))
    img = Image.alpha_composite(img, shadow)
    img = Image.alpha_composite(img, arrow)

    # Text
    d = ImageDraw.Draw(img)
    title = f"Install {APP_NAME}"
    sub = f"Drag {APP_NAME} into your Applications folder"
    ft, fs = font(54, bold=True), font(32)
    for text, f, ty, alpha in ((title, ft, 78, 255), (sub, fs, 150, 215)):
        w = d.textlength(text, font=f)
        d.text(((W - w) / 2, ty), text, font=f, fill=(255, 255, 255, alpha))

    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "Resources", "dmg-background.png")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    img.convert("RGB").save(out, "PNG", dpi=(144, 144), optimize=True)
    print("Wrote", out)


if __name__ == "__main__":
    main()
