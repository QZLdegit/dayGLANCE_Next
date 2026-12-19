"""Generate the dayGLANCE Next product icon from the in-app calendar brand glyph.

Source of truth: the calendar glyph used by packages/ui/icons.tsx (`today`) and the
brand tile in the sidebar. Outputs are generated artifacts (ignored by Git):

  build/icon.ico               Windows exe, installer, uninstaller, shortcuts
  build/icon.png               512 px master (dev window icon)
  build/android-res/drawable-*/ic_launcher.png
                               Android launcher icon at the standard densities

Run: python scripts/make_icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "build"
MASTER = 1024
BRAND = (72, 120, 181, 255)       # #4878B5
BRAND_DEEP = (54, 95, 151, 255)   # subtle vertical gradient end
WHITE = (255, 255, 255, 255)


def rounded_mask(size, radius):
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def make_master(rounded=True):
    gradient = Image.new("RGBA", (MASTER, MASTER))
    top, bottom = BRAND, BRAND_DEEP
    for y in range(MASTER):
        t = y / (MASTER - 1)
        color = tuple(round(top[i] * (1 - t) + bottom[i] * t) for i in range(4))
        ImageDraw.Draw(gradient).line((0, y, MASTER, y), fill=color)

    icon = Image.new("RGBA", (MASTER, MASTER), (0, 0, 0, 0))
    if rounded:
        icon.paste(gradient, (0, 0), rounded_mask(MASTER, 224))
    else:
        icon.paste(gradient, (0, 0))

    draw = ImageDraw.Draw(icon)
    # Calendar body: viewBox 24 -> 1024, rect x3 y5 w18 h16 rx3
    left, top_y = 128, 213
    right, bottom_y = 896, 896
    stroke = 64
    radius = 106
    draw.rounded_rectangle((left, top_y, right, bottom_y), radius=radius, outline=WHITE, width=stroke)

    # Hangers (M7 3v4 m10 -4v4) and header line (M3 10h18)
    draw.line((299, 128, 299, 384), fill=WHITE, width=stroke)
    draw.line((725, 128, 725, 384), fill=WHITE, width=stroke)
    draw.line((left + stroke // 2, 427, right - stroke // 2, 427), fill=WHITE, width=stroke)

    # One entry dash (m-13 5h4 after the header line)
    draw.line((341, 640, 512, 640), fill=WHITE, width=stroke)
    return icon


def save_ico(master):
    sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)]
    frames = [master.resize(size, Image.LANCZOS) for size in sizes]
    frames[0].save(BUILD / "icon.ico", format="ICO", sizes=sizes)


def save_android(master):
    # Legacy launcher icons are full-bleed squares; the launcher applies its own mask.
    square = make_master(rounded=False)
    densities = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for name, px in densities.items():
        target = BUILD / "android-res" / f"drawable-{name}"
        target.mkdir(parents=True, exist_ok=True)
        square.resize((px, px), Image.LANCZOS).save(target / "ic_launcher.png", "PNG")


def main():
    BUILD.mkdir(parents=True, exist_ok=True)
    master = make_master()
    master.save(BUILD / "icon.png", "PNG")
    master.resize((512, 512), Image.LANCZOS).save(BUILD / "icon-512.png", "PNG")
    save_ico(master)
    save_android(master)
    print("icons: build/icon.ico, build/icon.png, build/android-res/drawable-*/ic_launcher.png")


if __name__ == "__main__":
    main()
