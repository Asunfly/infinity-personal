#!/usr/bin/env python3
"""Generate local stand-ins for the mock server:
- 8 gradient wallpapers (1920x1080 JPG) served by /v2/get_wallpaper_list etc.
- placeholder.png / placeholder.jpg for dynamic CDN paths with no local file
- captcha.png showing the fixed verify code 123456
"""
import math
import os
import random

from PIL import Image, ImageDraw, ImageFont

OUT = "/home/hatch/workspace/infinity-pro-tab/mock-server/assets"
os.makedirs(os.path.join(OUT, "wallpapers"), exist_ok=True)

random.seed(20261113)

PALETTES = [
    ((30, 80, 160), (120, 180, 240)),
    ((160, 60, 90), (250, 170, 120)),
    ((20, 120, 90), (140, 220, 170)),
    ((90, 50, 140), (200, 130, 230)),
    ((200, 120, 30), (250, 220, 130)),
    ((40, 60, 90), (90, 130, 180)),
    ((150, 40, 40), (230, 110, 110)),
    ((10, 100, 120), (90, 200, 210)),
]


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def wallpaper(path, c1, c2):
    w, h = 1920, 1080
    img = Image.new("RGB", (w, h))
    px = img.load()
    angle = random.uniform(0.2, 0.9)
    dx, dy = math.cos(angle), math.sin(angle)
    for y in range(0, h, 4):
        for x in range(0, w, 4):
            t = (x * dx + y * dy) / (w * dx + h * dy)
            t = max(0.0, min(1.0, t))
            px[x, y] = lerp(c1, c2, t)
    img = img.resize((w, h))
    ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    for _ in range(6):
        cx, cy = random.randint(0, w), random.randint(0, h)
        r = random.randint(150, 480)
        d.ellipse([cx - r, cy - r, cx + r, cy + r],
                  fill=(255, 255, 255, random.randint(8, 22)))
    img = Image.alpha_composite(img.convert("RGBA"), ov).convert("RGB")
    img.save(path, quality=85)


for i, (c1, c2) in enumerate(PALETTES, 1):
    wallpaper(os.path.join(OUT, "wallpapers", f"wallpaper-{i}.jpg"), c1, c2)
print("wallpapers done")


def placeholder(path, size, fmt):
    img = Image.new("RGB", size, (180, 185, 195))
    d = ImageDraw.Draw(img)
    d.rectangle([4, 4, size[0] - 5, size[1] - 5], outline=(140, 145, 155), width=3)
    img.save(path, fmt)


placeholder(os.path.join(OUT, "placeholder.png"), (128, 128), "PNG")
placeholder(os.path.join(OUT, "placeholder.jpg"), (128, 128), "JPEG")
print("placeholders done")

# captcha
try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 44)
except OSError:
    font = ImageFont.load_default()
cap = Image.new("RGB", (220, 80), (255, 255, 255))
d = ImageDraw.Draw(cap)
for _ in range(8):
    x1, y1 = random.randint(0, 220), random.randint(0, 80)
    x2, y2 = random.randint(0, 220), random.randint(0, 80)
    d.line([x1, y1, x2, y2], fill=(200, 200, 200), width=1)
d.text((28, 16), "123456", font=font, fill=(40, 40, 40))
cap.save(os.path.join(OUT, "captcha.png"))
print("captcha done")
