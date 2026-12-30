"""Bake the first scene of the opening: the brushed × and the two studio names.

    python tools/bake_versus.py [sheet.png]

versus.webp   lossless atlas, 1024 x 1152. R = ink, G = when the brush lays it down (0-255).
              rows 0-575 the ×, 576-863 過疎スタ, 864-1151 るる談所

The × is versus-source.webp untouched apart from removing its smoke. The names are set in
HG行書体 (installed with Windows/Office) and roughened; their stroke order is KanjiVG's
(CC BY-SA 3.0, name-strokes.json holds the centre lines).
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

sys.path.insert(0, str(Path(__file__).parent))
from bake_title import blobs

HERE = Path(__file__).resolve().parent
MEDIA = HERE.parent / "web" / "media"
rng = np.random.default_rng(1231)


def even(points, step=2.0):
    p = np.array(points, float)
    length = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    at = np.linspace(0, length[-1], max(4, int(length[-1] / step)))
    return np.column_stack([np.interp(at, length, p[:, 0]), np.interp(at, length, p[:, 1]), at])


def project(pts, line):
    """Distance, position along (px) and signed offset of every point to one stroke."""
    dist, along, side = (np.zeros(len(pts)) for _ in range(3))
    tangent = np.gradient(line[:, :2], axis=0)
    tangent /= np.hypot(*tangent.T)[:, None] + 1e-9
    for at in range(0, len(pts), 20000):
        delta = pts[at:at + 20000, None] - line[None, :, :2]
        d = np.hypot(delta[..., 0], delta[..., 1])
        j = d.argmin(1); row = np.arange(len(j)); off = delta[row, j]
        dist[at:at + 20000] = d[row, j]
        along[at:at + 20000] = line[j, 2] + np.clip((off * tangent[j]).sum(1), -60, 60)
        side[at:at + 20000] = off[:, 0] * -tangent[j, 1] + off[:, 1] * tangent[j, 0]
    return dist, along, side


def hairs(side, width, seed, count=120):
    hair = np.random.default_rng(seed).normal(size=count)
    return np.interp(np.clip(side / width / 2 + .5, 0, 1) * (count - 1), np.arange(count), hair)


def noise(shape, cell):
    small = rng.random((int(shape[0] / cell[0]) + 2, int(shape[1] / cell[1]) + 2)) * 255
    return np.asarray(Image.fromarray(small.astype(np.uint8)).resize(shape[::-1], Image.BICUBIC), float) / 255


def spread(time, ink):
    """Continue the write times past the edge of the ink, so that filtering never mixes in a zero."""
    time = np.where(ink, time, 0)
    for _ in range(6):
        best = np.maximum.reduce([np.roll(time, s, (0, 1)) for s in ((0, 1), (1, 0), (0, -1), (-1, 0))])
        time = np.where(time == 0, best, time)
    return time


def cross():
    source = Image.open(HERE / "versus-source.webp").convert("L").resize((1024, 576), Image.LANCZOS)
    lum = np.asarray(source, float)
    alpha = np.clip((lum - 120) / 110, 0, 1)
    solid = lum > 120
    for blob in blobs(solid):                               # smoke never gets as bright as ink
        if lum[blob].max() < 215:
            solid[blob] = False
    near = np.asarray(Image.fromarray((solid * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3))) > 0
    alpha[~near] = 0
    k = 1024 / 1672
    fall = even(np.array([(1270, 95), (1130, 185), (820, 435), (560, 640), (385, 745), (345, 850)]) * k)
    slash = even(np.array([(385, 190), (500, 190), (640, 270), (830, 440), (1080, 640), (1300, 780), (1490, 900)]) * k)
    ys, xs = np.nonzero(alpha > 0)
    pts = np.column_stack([xs, ys]).astype(float)
    a, b = project(pts, fall), project(pts, slash)
    first = a[0] < b[0]
    # the crossing belongs to the first stroke, with the same ragged edge as the rest of it
    torn = lambda f, seed: 31 + 7 * hairs(f[1] - f[1].mean(), 700, seed, 260)
    both = (a[0] < torn(a, 21)) & (b[0] < torn(b, 22))
    first |= both
    time = np.zeros(len(pts))
    for mine, (dist, along, side), line, start, end, seed in ((first, a, fall, .03, .40, 4), (~first, b, slash, .56, .92, 9)):
        u = np.clip(along / line[-1, 2], -.05, 1.05) + hairs(side, 55, seed) * .022
        spray = np.clip((dist - 62) / 200, 0, 1) * .3
        time[mine] = (start + (end - start) * np.clip(u, 0, 1) ** .9 + spray)[mine]
    field = np.zeros(lum.shape)
    field[ys, xs] = np.clip(time, .01, 1)
    return alpha, spread(field, alpha > 0)


def name(text, seed):
    data = json.loads((HERE / "name-strokes.json").read_text("utf-8"))
    height, width = 288, 1024
    ink = np.zeros((height, width)); field = np.zeros((height, width))
    sizes = (236, 226, 238, 232) if text[0] == "過" else (222, 236, 236, 238)
    lifts = (0, -8, 6, -4) if text[0] == "過" else (4, -6, 2, -4)
    lengths = [sum(even(s)[-1, 2] for s in data[c]) + 26 * len(data[c]) for c in text]
    clock, whole = 0., sum(lengths)
    for k, char in enumerate(text):
        glyph = Image.new("L", (width, height))
        ImageDraw.Draw(glyph).text((132 + k * 252, 144 + lifts[k]), char, 255, ImageFont.truetype("C:/Windows/Fonts/HGRGY.TTC", sizes[k]), anchor="mm", stroke_width=2)
        box = glyph.getbbox()
        lines = [np.array(s, float) for s in data[char]]
        every = np.vstack(lines); low, high = every.min(0), every.max(0)
        inset = 11
        to = lambda s: (s - low) / (high - low) * (np.array(box[2:]) - box[:2] - 2 * inset) + np.array(box[:2]) + inset
        lines = [even(to(s)) for s in lines]
        body = np.asarray(glyph, float) / 255
        ys, xs = np.nonzero(body > 0); pts = np.column_stack([xs, ys]).astype(float)
        found = [project(pts, line) for line in lines]
        owner = np.array([f[0] for f in found]).argmin(0)
        value = body[ys, xs].copy()
        for n, line in enumerate(lines):
            mine = owner == n
            dist, along, side = (f[mine] for f in found[n])
            span = (line[-1, 2] / (high - low).max() * 0 + even(data[char][n])[-1, 2] + 26) / whole
            u = np.clip(along / max(line[-1, 2], 20), 0, 1)
            hair = hairs(side, 26, seed + k * 31 + n)
            field[ys[mine], xs[mine]] = np.clip(clock + span * .94 * np.clip(u + hair * .03, 0, 1), .006, 1)
            # the brush runs dry toward the end of a long stroke
            dry = np.clip((u - .5) * 2, 0, 1) * np.clip(line[-1, 2] / 130, 0, 1)
            value[mine] *= 1 - np.clip((hair - .55) * 2.4, 0, 1) * dry * .92
            clock += span
        ink[ys, xs] = np.maximum(ink[ys, xs], value)
    edge = noise((height, width), (5, 5)) - .5
    soft = np.asarray(Image.fromarray((ink * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.6)), float) / 255
    ink = np.clip((soft + edge * .5 - .42) * 5, 0, 1) * (field > 0)
    field = spread(field, field > 0)
    spots = Image.new("L", (width * 2, height * 2)); pen = ImageDraw.Draw(spots)
    for _ in range(46):                                     # thrown off by fast strokes
        x, y = rng.uniform(20, width - 20), rng.uniform(12, height - 12)
        r = rng.pareto(2.4) * 1.6 + .8
        if r < 8: pen.ellipse([2 * x - 2 * r, 2 * y - 2 * r * .8, 2 * x + 2 * r, 2 * y + 2 * r * .8], fill=255)
    spots = np.asarray(spots.resize((width, height), Image.LANCZOS), float) / 255
    column = np.array([field[:, max(0, x - 60):x + 60].max() for x in range(width)])
    field = np.where((field == 0) & (spots > 0), np.clip(column[None], .02, 1), field)
    return np.maximum(ink, spots), field


def main():
    parts = [cross(), name("過疎スタ", 100), name("るる談所", 500)]
    ink = np.vstack([p[0] for p in parts]); time = np.vstack([p[1] for p in parts])
    ink = np.round(ink * 32) / 32                           # fewer levels, much smaller file
    out = np.zeros((*ink.shape, 3), np.uint8)
    out[..., 0] = np.round(ink * 255); out[..., 1] = np.round(np.clip(time, 0, 1) * 127) * 2 * (time > 0)
    Image.fromarray(out).save(MEDIA / "versus.webp", lossless=True, quality=100, method=6)
    if len(sys.argv) > 1:
        sheet = Image.new("L", (1536, 1152))
        for n in range(6):
            now = (n + 1) / 6
            sheet.paste(Image.fromarray((ink * (time <= now) * 255).astype(np.uint8)).resize((512, 576)), (n % 3 * 512, n // 3 * 576))
        sheet.save(sys.argv[1])


if __name__ == "__main__":
    main()
