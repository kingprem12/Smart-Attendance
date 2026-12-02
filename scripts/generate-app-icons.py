#!/usr/bin/env python3
"""
Generate app icons for both platforms from the Dendo People mark.

The mark is drawn here in code rather than rasterised from the SVG because no
SVG rasteriser is installed on this machine and adding one for an occasional
asset build is not worth the dependency. The geometry matches
packages/brand/icon.svg exactly — if one changes, change the other.

Run:  python3 scripts/generate-app-icons.py
"""
from PIL import Image, ImageDraw
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MOBILE = ROOT / "apps/mobile"
MASTER = 1024

GROUND = (244, 247, 251)

def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))

def gradient(size, start, end, horizontal=False):
    """A linear gradient the size of the canvas, to be masked by a polygon."""
    img = Image.new("RGB", size)
    px = img.load()
    w, h = size
    for y in range(h):
        for x in range(w):
            t = (x / max(w - 1, 1)) if horizontal else (1 - y / max(h - 1, 1))
            px[x, y] = lerp(start, end, t)
    return img

def facet(canvas, points, start, end, horizontal=False, opacity=255):
    """Fill a polygon with a gradient, anti-aliased by supersampling."""
    size = canvas.size
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).polygon(points, fill=opacity)
    canvas.paste(gradient(size, start, end, horizontal), (0, 0), mask)

def draw_mark(canvas, scale, offset):
    """The mark, in the same coordinate space as packages/brand/icon.svg."""
    ox, oy = offset
    def p(x, y):
        return (ox + x * scale, oy + y * scale)

    # Shoulders sit behind so the main peak reads as nearer.
    facet(canvas, [p(41, 59), p(74, 111), p(1, 111)], (0x2f, 0x6f, 0xbe), (0x3f, 0x86, 0xc4))
    facet(canvas, [p(94, 59), p(128, 111), p(56, 111)], (0x3b, 0x7f, 0xb0), (0x5a, 0xa9, 0xc2))
    # Main peak: shadowed left face, lit right face, split on the ridge.
    facet(canvas, [p(66, 15), p(70, 111), p(20, 111)], (0x2a, 0x5f, 0xa4), (0x42, 0x85, 0xa2))
    facet(canvas, [p(66, 15), p(112, 111), p(70, 111)], (0x5f, 0xb7, 0x9b), (0x9a, 0xd3, 0xac))
    # The deep wedge at the base, which is what gives the mark its depth.
    facet(canvas, [p(70, 111), p(20, 111), p(44, 76)], (0x1f, 0x4a, 0x86), (0x1f, 0x4a, 0x86), opacity=217)
    facet(canvas, [p(70, 111), p(112, 111), p(90, 78)], (0x2a, 0x5f, 0xa4), (0x2a, 0x5f, 0xa4), opacity=140)

    draw = ImageDraw.Draw(canvas)
    draw.rectangle([p(65, 0), p(66.8, 17)], fill=(0xb9, 0xc4, 0xdc))
    draw.polygon([p(66.8, 1), p(88, 6.5), p(66.8, 12.5)], fill=(0x3b, 0x68, 0xb3))

def master(size=MASTER, ground=GROUND):
    """Rendered at 4x then downsampled, so every edge is anti-aliased."""
    ss = size * 4
    canvas = Image.new("RGB", (ss, ss), ground)
    # Matches the SVG's translate(56 61) scale(3.05) at 512, scaled to ss.
    # The mark fills ~78% of the canvas: smaller reads as a logo floating in a
    # box, larger gets clipped by the iOS squircle.
    k = ss / 512
    draw_mark(canvas, 3.05 * k, (56 * k, 61 * k))
    return canvas.resize((size, size), Image.LANCZOS)

def write(img, path, size):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.resize((size, size), Image.LANCZOS).save(path)
    print(f"  {path.relative_to(ROOT)}  {size}px")

def main():
    art = master()
    (ROOT / "packages/brand").mkdir(parents=True, exist_ok=True)
    art.save(ROOT / "packages/brand/icon-1024.png")
    print("iOS:")
    ios = MOBILE / "ios/DendoPeople/Images.xcassets/AppIcon.appiconset"
    # Xcode 14+ takes a single 1024 and derives the rest.
    write(art, ios / "icon-1024.png", 1024)

    print("Android:")
    android = MOBILE / "android/app/src/main/res"
    for folder, size in [("mipmap-mdpi", 48), ("mipmap-hdpi", 72), ("mipmap-xhdpi", 96),
                         ("mipmap-xxhdpi", 144), ("mipmap-xxxhdpi", 192)]:
        write(art, android / folder / "ic_launcher.png", size)
        # Android masks this to a circle itself; a pre-rounded copy keeps
        # launchers that ignore the mask consistent.
        rounded = art.resize((size, size), Image.LANCZOS).convert("RGBA")
        mask = Image.new("L", (size * 4, size * 4), 0)
        ImageDraw.Draw(mask).ellipse([0, 0, size * 4, size * 4], fill=255)
        rounded.putalpha(mask.resize((size, size), Image.LANCZOS))
        rounded.save(android / folder / "ic_launcher_round.png")

    # Adaptive icon: the mark alone on transparency, inset so the system mask
    # cannot clip it. The background is a flat colour resource.
    print("Adaptive foreground:")
    for folder, size in [("mipmap-mdpi", 108), ("mipmap-hdpi", 162), ("mipmap-xhdpi", 216),
                         ("mipmap-xxhdpi", 324), ("mipmap-xxxhdpi", 432)]:
        ss = size * 4
        fg = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
        solid = Image.new("RGB", (ss, ss), GROUND)
        k = ss / 512
        # Inset further: the outer third of an adaptive icon can be cropped.
        # Android crops the outer third of an adaptive icon, so the mark is
        # inset well inside the safe area rather than filling the layer.
        draw_mark(solid, 2.05 * k, (122 * k, 128 * k))
        alpha = Image.new("L", (ss, ss), 0)
        ImageDraw.Draw(alpha).rectangle([0, 0, ss, ss], fill=255)
        fg = solid.convert("RGBA")
        out = android / folder / "ic_launcher_foreground.png"
        out.parent.mkdir(parents=True, exist_ok=True)
        fg.resize((size, size), Image.LANCZOS).save(out)
        print(f"  {out.relative_to(ROOT)}  {size}px")

if __name__ == "__main__":
    main()
