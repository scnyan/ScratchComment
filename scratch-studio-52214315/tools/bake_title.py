"""Bake web/media/campaign-title.webp into the assets the brush animation uses.

The lettering itself is never redrawn. Every ink pixel of the original keeps its
place and value; this script only works out *when* a brush would have laid it down.

    python tools/bake_title.py            # writes title-ink, title-order and brush-stroke into web/media

title-ink.webp    the lettering with transparency (smoke removed)
title-order.webp  lossless; R,G = 16-bit write time, B = ink that has to be hidden until then
brush-stroke.webp one stroke lifted out of the lettering, used as the interface mark
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

MEDIA = Path(__file__).resolve().parent.parent / "web" / "media"

# (x, y, half width) along each stroke in standard stroke order, in source pixels.
KANJI = {
    "悪": [
        [(395, 118, 34), (450, 122, 40), (540, 88, 36), (620, 60, 30), (672, 62, 26)],
        [(398, 208, 22), (425, 232, 30), (455, 258, 30), (478, 270, 20)],
        [(455, 212, 14), (520, 172, 15), (600, 142, 15), (665, 128, 22), (700, 150, 32), (665, 180, 34), (630, 212, 24)],
        [(488, 252, 13), (540, 226, 14), (590, 214, 13), (632, 212, 14)],
        [(518, 118, 20), (517, 180, 18), (514, 240, 18), (508, 288, 18)],
        [(598, 100, 24), (588, 160, 20), (570, 220, 20), (556, 268, 18)],
        [(318, 388, 34), (350, 375, 34), (420, 330, 22), (500, 294, 20), (570, 268, 18), (626, 258, 20)],
        [(456, 345, 12), (442, 385, 26), (434, 425, 24)],
        [(488, 335, 10), (506, 372, 26), (560, 402, 34), (630, 406, 34), (695, 392, 34), (700, 368, 32), (668, 335, 20), (622, 316, 8)],
        [(566, 310, 24), (582, 340, 30), (600, 330, 26), (625, 298, 12), (668, 272, 12)],
        [(776, 270, 20), (740, 268, 36), (708, 276, 30), (680, 300, 16)],
    ],
    "魔": [
        [(952, 36, 22), (985, 45, 36), (995, 70, 30), (935, 86, 14)],
        [(838, 150, 38), (890, 138, 34), (970, 104, 26), (1050, 82, 26), (1105, 78, 28)],
        [(888, 160, 24), (868, 220, 24), (840, 290, 30), (800, 355, 28), (750, 420, 18), (688, 497, 8)],
        [(908, 184, 18), (945, 172, 16), (990, 160, 14)],
        [(956, 132, 20), (952, 180, 18), (944, 236, 18)],
        [(940, 188, 13), (915, 218, 13), (875, 248, 13)],
        [(966, 194, 10), (988, 198, 14)],
        [(1008, 166, 16), (1050, 150, 16), (1098, 136, 16)],
        [(1056, 112, 20), (1056, 165, 18), (1052, 216, 18)],
        [(1044, 172, 11), (1022, 192, 11), (1000, 208, 9)],
        [(1066, 172, 11), (1108, 188, 20), (1140, 206, 20), (1172, 198, 10)],
        [(998, 220, 20), (984, 236, 15), (945, 262, 12), (926, 272, 8)],
        [(904, 262, 14), (912, 298, 22), (928, 332, 22)],
        [(935, 285, 10), (985, 252, 12), (1040, 236, 14), (1078, 246, 26), (1062, 280, 26), (1040, 308, 18)],
        [(992, 248, 16), (984, 285, 16), (978, 318, 16)],
        [(944, 286, 9), (985, 274, 10), (1030, 268, 11)],
        [(946, 318, 11), (985, 306, 10), (1040, 304, 14)],
        [(988, 312, 16), (950, 340, 18), (895, 388, 18), (842, 424, 24)],
        [(1002, 328, 20), (980, 360, 22), (984, 392, 28), (1050, 412, 28), (1130, 408, 32), (1185, 380, 44), (1225, 335, 44), (1268, 270, 38)],
        [(1086, 298, 18), (1052, 336, 22), (1036, 362, 20), (1070, 352, 14), (1100, 344, 9)],
        [(1104, 322, 14), (1122, 346, 24), (1134, 362, 16)],
    ],
    "合": [
        [(520, 464, 24), (562, 480, 36), (520, 530, 36), (450, 600, 32), (380, 658, 32), (310, 692, 30), (240, 730, 28), (165, 768, 24)],
        [(566, 514, 16), (620, 568, 26), (670, 610, 36), (705, 628, 34), (745, 600, 28), (796, 560, 10)],
        [(482, 628, 22), (530, 612, 26), (590, 600, 24), (560, 624, 18), (505, 654, 10), (455, 704, 10)],
        [(424, 698, 18), (442, 745, 28), (465, 795, 30), (478, 820, 20)],
        [(470, 712, 12), (530, 684, 17), (606, 664, 22), (655, 688, 32), (615, 732, 30), (565, 768, 24)],
        [(516, 798, 22), (570, 790, 24), (625, 796, 20)],
    ],
    "体": [
        [(862, 484, 22), (905, 502, 36), (868, 560, 34), (815, 630, 32), (760, 690, 22), (698, 752, 9)],
        [(856, 622, 22), (846, 680, 22), (838, 740, 28), (846, 798, 24), (872, 730, 12), (912, 650, 7)],
        [(912, 598, 20), (955, 602, 30), (1020, 578, 26), (1090, 540, 28), (1140, 530, 26)],
        [(1010, 456, 26), (1030, 480, 32), (1025, 580, 26), (1022, 700, 24), (1018, 790, 30), (1010, 838, 18)],
        [(1005, 612, 22), (960, 668, 22), (915, 720, 18), (872, 758, 12)],
        [(1050, 598, 14), (1090, 650, 26), (1140, 700, 36), (1200, 722, 36), (1290, 762, 32), (1385, 832, 16)],
        [(958, 728, 24), (1010, 714, 22), (1070, 704, 24)],
    ],
}
SPEED = 1000          # source pixels per second on a long stroke
LIFT = .012           # seconds the brush is off the paper between strokes
REST = .13            # and between characters
SCALE = 6.0           # seconds represented by the full 16-bit range


def resample(points, step=2.0):
    """Catmull-Rom through the points, evenly spaced, with radius and arc length."""
    p = np.array(points, float)
    q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    for i in range(1, len(q) - 2):
        t = np.linspace(0, 1, 40, endpoint=False)[:, None]
        a, b, c, d = q[i - 1:i + 3]
        out.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3))
    dense = np.vstack([*out, p[-1:]])
    length = np.r_[0, np.cumsum(np.hypot(*np.diff(dense[:, :2], axis=0).T))]
    even = np.linspace(0, length[-1], max(4, int(length[-1] / step)))
    return np.column_stack([np.interp(even, length, dense[:, k]) for k in range(3)] + [even])


def blobs(mask):
    """Connected areas of a mask, as index tuples."""
    todo = mask.copy()
    height, width = mask.shape
    for y, x in zip(*np.nonzero(mask)):
        if not todo[y, x]:
            continue
        todo[y, x] = False
        stack, found = [(y, x)], []
        while stack:
            cy, cx = stack.pop()
            found.append((cy, cx))
            for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1)):
                if 0 <= ny < height and 0 <= nx < width and todo[ny, nx]:
                    todo[ny, nx] = False
                    stack.append((ny, nx))
        yield tuple(np.array(found).T)


def bristles(rng, lateral, count=97):
    """A ragged brush edge: each hair is a little ahead of or behind the rest."""
    hair = rng.normal(size=count)
    hair = np.convolve(np.r_[hair, hair[:2]], [.25, .5, .25], "valid")
    x = np.clip((lateral + 1.6) / 3.2, 0, 1) * (count - 1)
    return np.interp(x, np.arange(count), hair)


def main():
    source = Image.open(MEDIA / "campaign-title.webp").convert("RGB")
    lum = np.asarray(source.convert("L"), float)
    height, width = lum.shape
    soft = np.asarray(source.convert("L").filter(ImageFilter.MaxFilter(3)), float)
    wide = np.asarray(source.convert("L").filter(ImageFilter.MaxFilter(9)), float)
    ink = (soft > 105) & (wide > 214)                   # grey grain counts only next to solid ink
    for blob in blobs(ink):                             # background smoke is never bright; ink always is
        if lum[blob].max() < 226:
            ink[blob] = False
    ys, xs = np.nonzero(ink)
    pts = np.column_stack([xs, ys]).astype(np.float32)
    rng = np.random.default_rng(52214315)

    strokes = [(char, resample(s)) for char, group in KANJI.items() for s in group]
    count = len(pts)
    owner = np.full(count, -1)
    near = np.full(count, np.inf)
    ratio = np.full((len(strokes), count), np.inf, np.float32)
    along = np.zeros((len(strokes), count), np.float32)
    for k, (_, s) in enumerate(strokes):
        for at in range(0, count, 20000):
            chunk = pts[at:at + 20000]
            delta = chunk[:, None] - s[None, :, :2]
            dist = np.hypot(delta[..., 0], delta[..., 1])
            j = np.argmin(dist - s[None, :, 2] * .55, axis=1)
            row = np.arange(len(chunk))
            tangent = np.gradient(s[:, :2], axis=0)
            tangent /= np.hypot(*tangent.T)[:, None] + 1e-9
            off = delta[row, j]
            lateral = (off[:, 0] * -tangent[j, 1] + off[:, 1] * tangent[j, 0]) / s[j, 2]
            ahead = (off * tangent[j]).sum(1)
            d = dist[row, j]
            ratio[k, at:at + 20000] = d / s[j, 2]
            along[k, at:at + 20000] = s[j, 3] + np.clip(ahead, -45, 60) + .34 * np.abs(lateral) * s[j, 2] \
                + 5.5 * bristles(rng_for(k), lateral)
    near = ratio.min(0)
    for k in range(len(strokes)):                       # the earliest brush over a crossing wets it
        take = (owner < 0) & (ratio[k] < 1.0)
        owner[take] = k
    left = owner < 0
    owner[left] = ratio[:, left].argmin(0)

    time = np.zeros(count)
    clock, previous, timing = 0.0, "悪", []
    for k, (char, s) in enumerate(strokes):
        if char != previous:
            clock += REST
            previous = char
        mine = owner == k
        length = s[-1, 3]
        duration = .018 + (length / SPEED) ** .78 * .232
        u = along[k][mine] / length
        # press, travel, then flick: slow to start, quick through the middle
        uu = np.clip(u, 0, 1)
        eased = np.where(uu < 1, 1 - (1 - uu ** .86) ** .92, 1)
        over = np.where(u < 0, u * .35, np.where(u > 1, (u - 1) * .5, 0))
        time[mine] = clock + duration * (eased + over)
        timing.append([char, round(clock, 3), round(clock + duration, 3)])
        clock += duration + LIFT

    # Spatter is thrown by the nearest stroke as it lands, and flies outward.
    spray = near > 2.1
    ends = np.array([t[2] for t in timing])
    time[spray] = ends[owner[spray]] - .03 + np.minimum(.22, (near[spray] - 2.1) * .03)
    time = np.clip(time, 0.002, None)

    total = float(time.max())
    print("strokes", len(strokes), "seconds", round(total, 2), "ink px", count)
    code = np.zeros((height, width), np.uint16)
    value = np.clip(time / SCALE * 4095, 1, 4095).astype(np.uint16)
    code[ys, xs] = value
    # Let the time field run a few pixels past the edge so antialiased rims are never early.
    for _ in range(3):
        empty = code == 0
        best = np.zeros_like(code)
        for dy, dx in ((0, 1), (1, 0), (0, -1), (-1, 0)):
            best = np.maximum(best, np.roll(code, (dy, dx), (0, 1)))
        code[empty] = best[empty]
    order = np.zeros((height, width, 3), np.uint8)
    order[..., 0] = code >> 5
    order[..., 1] = (code & 31) << 3
    Image.fromarray(order).save(MEDIA / "title-order.webp", lossless=True, quality=100, method=6)

    alpha = np.clip((lum - 70) / 150, 0, 1)
    alpha[~ink] = 0
    rgba = np.dstack([np.full((height, width, 3), 250, np.uint8), (alpha * 255).astype(np.uint8)])
    # keep the grain that sits inside the strokes
    rgba[..., :3] = np.where(alpha[..., None] > .98, np.asarray(source), 250)
    Image.fromarray(rgba).save(MEDIA / "title-ink.webp", quality=86, alpha_quality=90, method=6)

    labels = np.full((height, width), -1)
    labels[ys, xs] = np.where(spray, -2, owner)
    index = lambda char, n: sum(len(v) for c, v in list(KANJI.items())[:list(KANJI).index(char)]) + n
    k = index("合", 0)                                   # the long falling stroke of 合, laid flat
    s = strokes[k][1]
    dx, dy = s[-1, :2] - s[int(len(s) * .12), :2]
    layer = Image.fromarray(np.where(labels == k, alpha * 255, 0).astype(np.uint8))
    layer = layer.rotate(np.degrees(np.arctan2(dy, dx)), resample=Image.BICUBIC, expand=True)
    flat = np.array(layer)
    parts = sorted(blobs(flat > 40), key=lambda part: -len(part[0]))
    tail = parts[0][1].min() + np.ptp(parts[0][1]) * .55
    keep = np.zeros(flat.shape, bool)
    for n, part in enumerate(parts):
        if n == 0 or part[1].min() > tail:
            keep[part] = True
    layer = Image.fromarray(np.where(keep, flat, 0).astype(np.uint8))
    layer = layer.crop(layer.getbbox())
    mark = Image.new("RGBA", layer.size, (255, 255, 255, 0))
    mark.putalpha(layer)
    mark = mark.resize((760, round(layer.height * 760 / layer.width)), Image.LANCZOS)
    mark.save(MEDIA / "brush-stroke.webp", quality=70, alpha_quality=80, method=6)

    centres = {c: [round(float(np.median(xs[np.isin(owner, [i for i, (cc, _) in enumerate(strokes) if cc == c]) & ~spray])) / width, 4),
                   round(float(np.median(ys[np.isin(owner, [i for i, (cc, _) in enumerate(strokes) if cc == c]) & ~spray])) / height, 4)]
               for c in KANJI}
    marks = {c: [min(t[1] for t in timing if t[0] == c), max(t[2] for t in timing if t[0] == c)] for c in KANJI}
    print(json.dumps({"scale": SCALE, "total": round(total, 3), "centres": centres, "marks": marks}, ensure_ascii=False))

    if len(sys.argv) > 1:                               # contact sheet for checking the order by eye
        sheet = Image.new("RGB", (1536, 1152))
        for i in range(12):
            now = total * (i + 1) / 12
            frame = lum * ((code > 0) & (code / 4095 * SCALE <= now))
            sheet.paste(Image.fromarray(frame.astype(np.uint8)).resize((512, 288)), (i % 3 * 512, i // 3 * 288))
        sheet.save(sys.argv[1])
        rand = np.random.default_rng(3).integers(60, 255, (len(strokes) + 2, 3))
        colours = np.where((labels >= -5)[..., None] & ink[..., None], rand[labels], 0).astype(np.uint8)
        Image.fromarray(colours).save(sys.argv[1].replace(".png", "-map.png"))


def rng_for(k):
    return np.random.default_rng(1000 + k)


if __name__ == "__main__":
    main()
