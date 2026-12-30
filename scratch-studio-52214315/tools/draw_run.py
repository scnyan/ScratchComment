"""python draw_run.py : scribbles the two-frame runners, web/media/run-<name>-<1|2>.png (400 x 400, transparent). Replace the PNGs to use your own drawings."""
import math, random
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
out = Path(__file__).parents[1] / "web" / "media"
INK = (30, 22, 30, 255)

def curve(p, closed):
    n, r = len(p), []
    at = lambda i: p[i % n] if closed else p[max(0, min(n - 1, i))]
    for i in range(n if closed else n - 1):
        a, b, c, d = at(i - 1), at(i), at(i + 1), at(i + 2)
        for k in range(10):
            t = k / 10
            r.append(tuple(.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3) for q in (0, 1)))
    return r + [r[0] if closed else p[-1]]

class Scribble:
    def __init__(self, seed):
        self.r = random.Random(seed); self.im = Image.new("RGBA", (400, 400)); self.d = ImageDraw.Draw(self.im)
    def shaky(self, p, closed, much=3.2):
        s = [self.r.random() * 9 for _ in range(4)]
        return [(x + much * (math.sin(i * .31 + s[0]) + .6 * math.sin(i * .83 + s[1])), y + much * (math.sin(i * .27 + s[2]) + .6 * math.sin(i * .91 + s[3]))) for i, (x, y) in enumerate(curve(p, closed))]
    def line(self, p, wide=7, colour=INK, closed=False):
        for x, y in (q := self.shaky(p, closed)): self.d.ellipse((x - wide / 2, y - wide / 2, x + wide / 2, y + wide / 2), fill=colour)
        self.d.line(q, fill=colour, width=wide)
    def blob(self, p, colour, wide=7):                       # bucket fill that misses the outline a little
        ox, oy = self.r.uniform(-5, 5), self.r.uniform(-4, 4)
        self.d.polygon([(x + ox, y + oy) for x, y in self.shaky(p, True)], fill=colour); self.line(p, wide, closed=True)
    def dot(self, x, y, w, h, colour=INK): self.d.ellipse((x - w, y - h, x + w, y + h), fill=colour)

def limbs(s, f, skin, top):
    legs = [[(196, 286), (246, 316), (300, 306), (318, 318)], [(184, 288), (150, 330), (96, 326), (84, 310)]] if f == 1 else [[(196, 286), (228, 322), (206, 364), (228, 368)], [(184, 288), (178, 328), (138, 346), (126, 334)]]
    for leg in legs: s.line(leg, 9)
    s.blob([(164, 214), (214, 212), (222, 290), (190, 298), (158, 290)], top)
    for arm in ([[(210, 230), (262, 216), (296, 184)], [(166, 232), (118, 250), (84, 224)]] if f == 1 else [[(210, 232), (256, 254), (292, 236)], [(166, 232), (124, 216), (92, 248)]]): s.line(arm, 9)

def face(s, skin, y=138):
    s.blob([(130, y - 40), (190, y - 62), (252, y - 38), (266, y + 14), (238, y + 58), (188, y + 68), (142, y + 54), (120, y + 10)], skin)

def neko(s, f):
    limbs(s, f, None, (222, 200, 164, 255))
    s.blob([(112, 96), (190, 62), (270, 92), (288, 170), (296, 236), (262, 222), (190, 214), (118, 226), (84, 240), (96, 164)], (246, 168, 44, 255))
    for ear in ([(120, 96), (112, 30), (172, 68)], [(212, 66), (268, 24), (268, 96)]): s.blob(ear, (246, 168, 44, 255))
    face(s, (255, 232, 206, 255)); s.blob([(128, 118), (140, 82), (190, 72), (248, 84), (260, 120), (226, 106), (206, 122), (182, 104), (156, 122)], (246, 168, 44, 255), 6)
    s.dot(172, 144, 6, 12); s.dot(228, 142, 6, 12); s.blob([(182, 166), (220, 164), (206, 194 if f == 1 else 182)], (226, 62, 62, 255), 6)

def tera(s, f):
    limbs(s, f, None, (74, 74, 86, 255))
    s.blob([(116, 92), (190, 60), (262, 88), (284, 160), (302, 192), (258, 200), (190, 206), (126, 202), (78, 196), (100, 158)], (42, 120, 212, 255))
    for p in ([(78, 196), (100, 170), (124, 200)], [(302, 192), (280, 166), (258, 200)]): s.blob(p, (250, 250, 250, 255), 6)
    face(s, (188, 132, 94, 255)); s.blob([(124, 126), (136, 80), (190, 66), (250, 82), (264, 126), (228, 106), (194, 82), (158, 108)], (42, 120, 212, 255), 6)
    for x in (170, 228): s.line([(x - 13, 138), (x + 13, 137)], 6); s.dot(x, 147, 6, 8)
    s.line([(184, 178), (200, 174 if f == 1 else 182), (216, 178)], 6)

def rin(s, f):
    s.blob([(116, 92), (190, 62), (262, 90), (276, 170), (262, 250), (210, 240), (150, 250), (84, 282), (30, 270 if f == 1 else 300), (84, 216), (102, 150)], (164, 156, 160, 255))
    limbs(s, f, None, (44, 40, 50, 255))
    for ear in ([(184, 66), (128, 48), (112, 8), (160, 26)], [(192, 66), (214, 8), (256, 6), (236, 50)]): s.blob(ear, (36, 32, 42, 255), 5)
    face(s, (255, 236, 220, 255)); s.blob([(126, 122), (138, 82), (190, 70), (250, 84), (262, 122), (232, 112), (152, 114)], (164, 156, 160, 255), 6)
    s.line([(128, 92), (188, 66), (254, 90)], 11, (36, 32, 42, 255))
    s.dot(172, 142, 9, 13); s.dot(172, 142, 6, 9, (52, 170, 84, 255)); s.dot(228, 140, 9, 13); s.dot(228, 140, 6, 9, (240, 196, 40, 255))
    s.blob([(186, 168), (218, 166), (204, 188)], (226, 62, 62, 255), 6)
    x, y = (296, 150) if f == 1 else (296, 204)                 # Dodekamin
    s.blob([(x - 12, y - 26), (x + 12, y - 26), (x + 17, y + 34), (x - 17, y + 34)], (244, 150, 36, 255), 6); s.line([(x - 11, y + 8), (x + 11, y + 7)], 11, (208, 40, 40, 255)); s.line([(x - 7, y - 33), (x + 7, y - 33)], 8)

for k, (name, draw) in enumerate({"neko": neko, "tera": tera, "rin": rin}.items()):
    for f in (1, 2):
        s = Scribble(k * 10 + f); draw(s, f)
        rim = Image.new('RGBA', s.im.size, (255, 250, 240, 255)); rim.putalpha(s.im.getchannel('A').filter(ImageFilter.MaxFilter(13)))   # paper cut-out edge
        s.im = Image.alpha_composite(rim, s.im)
        s.im.quantize(64, method=Image.Quantize.FASTOCTREE).save(out / f"run-{name}-{f}.png", optimize=True)
