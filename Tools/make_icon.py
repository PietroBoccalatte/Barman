#!/usr/bin/env python3
"""Generates Resources/applet.icns for Aside (needs: pip install pillow numpy).

Draws a 1024px macOS-style icon (rounded "squircle" body on the standard 824px grid, brand
gradient, white sparkle), downsamples it to every size macOS wants, and writes the .icns
container by hand so it works on any OS.  Run:  python3 Tools/make_icon.py
"""
import io
import math
import os
import struct

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

S = 1024                 # master canvas
BODY = 824               # icon body, per Apple's macOS icon grid
SS = 2                   # supersampling for smooth edges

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
BLUE = BRAND_A                           # from BrandKit.json
VIOLET = BRAND_B


def squircle_mask(size, body, n=5.0):
    """Anti-aliased superellipse mask (|x|^n + |y|^n = 1), like Apple's continuous corners."""
    big = size * SS
    ys, xs = np.mgrid[0:big, 0:big].astype(np.float64)
    c = (big - 1) / 2
    r = body * SS / 2
    d = (np.abs(xs - c) / r) ** n + (np.abs(ys - c) / r) ** n
    edge = 1.5 / r                                   # ~1.5px soft edge at supersampled scale
    m = np.clip((1.0 - d) / (n * edge) + 0.5, 0, 1)
    img = Image.fromarray((m * 255).astype(np.uint8), "L")
    return img.resize((size, size), Image.LANCZOS)


def gradient(size):
    """Diagonal blue → violet gradient with a soft lighter glow in the top-left."""
    ys, xs = np.mgrid[0:size, 0:size].astype(np.float64)
    t = (xs + ys) / (2 * (size - 1))
    t = np.clip((t - 0.12) / 0.76, 0, 1)
    rgb = BLUE[None, None, :] * (1 - t[..., None]) + VIOLET[None, None, :] * t[..., None]
    glow = np.exp(-(((xs - size * 0.28) ** 2 + (ys - size * 0.18) ** 2) / (2 * (size * 0.34) ** 2)))
    rgb = rgb + (1 - rgb) * (glow[..., None] * 0.10)
    return Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8), "RGB")


def star_points(cx, cy, r, pinch=3.2, n=720, rot=0.0):
    """Four-pointed sparkle: an astroid-like curve with concave sides."""
    pts = []
    for i in range(n):
        a = 2 * math.pi * i / n
        x = math.copysign(abs(math.cos(a)) ** pinch, math.cos(a))
        y = math.copysign(abs(math.sin(a)) ** pinch, math.sin(a))
        xr = x * math.cos(rot) - y * math.sin(rot)
        yr = x * math.sin(rot) + y * math.cos(rot)
        pts.append((cx + r * xr, cy + r * yr))
    return pts


def sparkle_layer(size):
    """White main sparkle + small companion sparkle, with a soft drop shadow underneath."""
    glyph = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "Resources", ".glyph.png")
    if os.path.exists(glyph):
        # build.sh rendered the app's logo symbol (BrandKit.json -> logoSymbol): use it on the icon
        mask = Image.open(glyph).convert("RGBA").getchannel("A").resize((size, size), Image.LANCZOS)
    else:
        big = size * SS
        mask = Image.new("L", (big, big), 0)
        d = ImageDraw.Draw(mask)
        d.polygon(star_points(big * 0.475, big * 0.505, big * 0.285), fill=255)
        d.polygon(star_points(big * 0.700, big * 0.285, big * 0.100), fill=255)
        d.polygon(star_points(big * 0.725, big * 0.715, big * 0.062), fill=255)
        mask = mask.resize((size, size), Image.LANCZOS)

    shadow = Image.new("L", (size, size), 0)
    shadow.paste(mask, (0, int(size * 0.014)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(size * 0.016)).point(lambda v: int(v * 0.35))
    return mask, shadow


def make_master():
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    body_mask = squircle_mask(S, BODY)

    # Soft shadow under the whole icon body
    sh = Image.new("L", (S, S), 0)
    sh.paste(body_mask, (0, 10))
    sh = sh.filter(ImageFilter.GaussianBlur(14)).point(lambda v: int(v * 0.30))
    canvas.paste(Image.new("RGBA", (S, S), (10, 12, 40, 255)), (0, 0), sh)

    # Body: gradient clipped to the squircle
    body = gradient(S).convert("RGBA")
    body.putalpha(body_mask)

    # Subtle top sheen for depth
    sheen = Image.new("L", (S, S), 0)
    ImageDraw.Draw(sheen).ellipse((-S * 0.25, -S * 0.72, S * 1.25, S * 0.40), fill=40)
    sheen = sheen.filter(ImageFilter.GaussianBlur(40))
    sheen = Image.composite(sheen, Image.new("L", (S, S), 0), body_mask)
    body.paste(Image.new("RGBA", (S, S), (255, 255, 255, 255)), (0, 0), sheen)

    # Thin inner rim so the edge reads on light and dark backgrounds
    rim = body_mask.filter(ImageFilter.MaxFilter(3))
    rim = Image.eval(Image.composite(rim, Image.new("L", (S, S), 0), rim), lambda v: v)
    inner = body_mask.filter(ImageFilter.GaussianBlur(2))
    edge = Image.eval(inner, lambda v: 255 - v)
    edge = Image.composite(edge, Image.new("L", (S, S), 0), body_mask).point(lambda v: int(v * 0.22))
    body.paste(Image.new("RGBA", (S, S), (255, 255, 255, 255)), (0, 0), edge)

    canvas = Image.alpha_composite(canvas, body)

    # Sparkle
    mask, shadow = sparkle_layer(S)
    canvas.paste(Image.new("RGBA", (S, S), (30, 20, 90, 255)), (0, 0), shadow)
    canvas.paste(Image.new("RGBA", (S, S), (255, 255, 255, 255)), (0, 0), mask)
    return canvas


def png_bytes(img, px):
    out = io.BytesIO()
    img.resize((px, px), Image.LANCZOS).save(out, "PNG", optimize=True)
    return out.getvalue()


def write_icns(master, path):
    # (OSType, pixel size): every size macOS asks for, including the @2x variants
    entries = [
        (b"icp4", 16), (b"icp5", 32), (b"icp6", 64),
        (b"ic07", 128), (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024),
        (b"ic11", 32), (b"ic12", 64), (b"ic13", 256), (b"ic14", 512),
    ]
    cache = {}
    body = b""
    for ostype, px in entries:
        data = cache.setdefault(px, png_bytes(master, px))
        body += ostype + struct.pack(">I", len(data) + 8) + data
    with open(path, "wb") as f:
        f.write(b"icns" + struct.pack(">I", len(body) + 8) + body)


if __name__ == "__main__":
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    res = os.path.join(root, "Resources")
    os.makedirs(res, exist_ok=True)
    master = make_master()
    master.save(os.path.join(res, "icon_1024.png"))
    write_icns(master, os.path.join(res, "applet.icns"))
    print("Wrote", os.path.join(res, "applet.icns"))
