"""python pack_scenes.py <folder from bake_scenes.ts> : PNG -> web/media/*.webp"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
src, out = Path(sys.argv[1]), Path(__file__).parents[1] / "web" / "media"
to_linear = lambda v: np.where(v <= .04045, v / 12.92, ((v + .055) / 1.055) ** 2.4)
to_screen = lambda v: np.where(v <= .0031308, v * 12.92, 1.055 * np.maximum(v, 1e-6) ** (1 / 2.4) - .055)
read = lambda name: np.asarray(Image.open(src / name).convert("RGB"), float) / 255
def save(rgb, alpha, name, quality):
    h = rgb.shape[0]; rise = 1.3 * (1 - (np.arange(h) + .5) / h)          # scene units above the footer
    t = np.clip((1.28 - rise) / .34, 0, 1); fade = (t * t * (3 - 2 * t))[:, None]
    a = np.broadcast_to(alpha * fade, rgb.shape[:2])
    image = np.dstack([rgb, a]); Image.fromarray((np.clip(image, 0, 1) * 255 + .5).astype("uint8"), "RGBA").save(out / name, quality=quality, alpha_quality=80, method=6)
    print(name, image.shape[1], h, round((out / name).stat().st_size / 1024), "KB")
for kind in ("wide", "tall"):
    save(read(f"dawn-night-{kind}.png"), 1, f"dawn-night-{kind}.webp", 72)
    save(read(f"dawn-sky-{kind}.png"), 1, f"dawn-sky-{kind}.webp", 82)
    black, white = to_linear(read(f"dawn-black-{kind}.png")), to_linear(read(f"dawn-white-{kind}.png"))
    alpha = np.clip(1 - (white - black).mean(2), 0, 1)
    save(to_screen(black / np.maximum(alpha, .02)[..., None]), np.where(alpha < .012, 0, alpha), f"dawn-land-{kind}.webp", 76)
    save(read(f"forest-night-{kind}.png"), 1, f"forest-night-{kind}.webp", 74)
    save(read(f"forest-lit-{kind}.png"), 1, f"forest-lit-{kind}.webp", 76)
