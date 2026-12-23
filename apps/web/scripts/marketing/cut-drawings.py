"""Cuts the site's isometric drawings into moving parts.

    python3 scripts/marketing/cut-drawings.py [name ...]      (from apps/web; needs Pillow + numpy)

Each drawing in public/marketing/v3/<name>.webp stays the approved picture. This writes, next to
it in alive/, the ground with the moving parts taken out and filled in (<name>.webp), each part on
its own (<name>-<part>.webp), and where each part goes (src/components/marketing/v3/alive.json).
Laid back in place the parts give the same picture, so nothing jumps when they take over.

Points are in the drawing's own pixels.
"""
import json
import os
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image, ImageDraw

SRC = "public/marketing/v3"
OUT = SRC + "/alive"
DATA = "src/components/marketing/v3/alive.json"
SS = 4  # masks and fills are drawn this many times larger, for smooth edges


def smooth(points, r=0):
    """A polygon; with r, its corners rounded by that radius."""
    if not r:
        return points
    out, n = [], len(points)
    for i, p in enumerate(points):
        a, b = np.array(points[i - 1], float), np.array(points[(i + 1) % n], float)
        p = np.array(p, float)
        da, db = a - p, b - p
        ra, rb = min(r, np.hypot(*da) / 2), min(r, np.hypot(*db) / 2)
        s, e = p + da / np.hypot(*da) * ra, p + db / np.hypot(*db) * rb
        for t in np.linspace(0, 1, 9):
            out.append(tuple((1 - t) ** 2 * s + 2 * t * (1 - t) * p + t * t * e))
    return out


def ellipse(cx, cy, rx, ry, a0=0, a1=360):
    return [(cx + rx * np.cos(t), cy + ry * np.sin(t)) for t in np.radians(np.linspace(a0, a1, 90))]


def coin(cx, cy, rx, ry, h):
    """A coin lying flat: its face and the rim under it."""
    return ellipse(cx, cy, rx, ry, 180, 360) + ellipse(cx, cy + h, rx, ry, 0, 180)


def shift(points, dx, dy):
    return [(x + dx, y + dy) for x, y in points]


class Drawing:
    def __init__(self, name):
        self.name = name
        self.im = Image.open(f"{SRC}/{name}.webp").convert("RGB")
        self.a = np.asarray(self.im).astype(float)
        self.size = self.im.size
        self.parts = {}

    def mask(self, *polys, grow=0.0):
        """The inside of the polygons, 0 to 1, made larger or smaller by `grow` pixels."""
        m = Image.new("L", (self.size[0] * SS, self.size[1] * SS), 0)
        d = ImageDraw.Draw(m)
        for p in polys:
            pts = [(x * SS, y * SS) for x, y in p]
            d.polygon(pts, fill=255)
            r = abs(grow) * SS
            if r:
                ink = 255 if grow > 0 else 0
                d.line(pts + pts[:1], fill=ink, width=max(1, round(r * 2)))
                for x, y in pts:
                    d.ellipse([x - r, y - r, x + r, y + r], fill=ink)
        return np.asarray(m.resize(self.size, Image.BOX)).astype(float) / 255

    def snug(self, poly, rgb=None, pale=0):
        """The part inside `poly`, following the picture's own edge wherever it stands on white.

        A hand-drawn polygon cuts corners. Where the outside is white the edge can be found:
        walk in over the white until something is drawn there, and let the edge pixels through
        by how much ink they hold. Where something else stands behind, the polygon decides.
        `pale` is the ink of a light shadow to walk over like the white.
        """
        rgb = self.a if rgb is None else rgb
        ink = 255 - rgb.min(axis=2)
        zone, core = self.mask(poly, grow=5) > 0, self.mask(poly, grow=-3) >= 1

        def near(m, r=1):
            for _ in range(r):
                p = np.pad(m, 1)
                m = p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
            return m
        white = (ink < pale + 20) & ~core
        out = white & ~zone & (self.mask(poly, grow=7) > 0)
        for _ in range(14):
            out = near(out) & white
        full = ink.copy()
        for _ in range(2):  # the most ink close by: what the edge would be without the white
            q = np.pad(full, 1)
            full = np.maximum.reduce([q[1:-1, 1:-1], q[:-2, 1:-1], q[2:, 1:-1], q[1:-1, :-2], q[1:-1, 2:]])
        edge = near(out) & ~out
        soft = np.clip((ink - pale) / np.maximum(full - pale, 1), 0, 1)
        by_eye = np.where(out, 0.0, np.where(edge, soft, 1.0)) * zone
        other = near((self.mask(poly, grow=4) > 0) & (self.mask(poly, grow=2.5) == 0) & ~out & ~edge, 8)
        alpha = np.where(near(out, 5) & ~other, by_eye, self.mask(poly, grow=0.2))
        # An edge pixel keeps its own colour with the white taken out of it.
        a = np.maximum(alpha, 0.05)[..., None]
        clean = np.where((edge & (alpha < 1))[..., None], np.clip((rgb - 255 * (1 - a)) / a, 0, 255), rgb)
        return clean, alpha

    def painted(self, base, steps):
        """`base` with flat shapes painted over it, in order: (fill, polygon) or (fill, line, width)."""
        big = Image.fromarray(base.clip(0, 255).astype("uint8")).resize(
            (self.size[0] * SS, self.size[1] * SS), Image.NEAREST)
        d = ImageDraw.Draw(big)
        for s in steps:
            pts = [(x * SS, y * SS) for x, y in s[1]]
            if len(s) == 2:
                d.polygon(pts, fill=s[0])
            else:
                d.line(pts, fill=s[0], width=round(s[2] * SS), joint="curve")
        return np.asarray(big.resize(self.size, Image.BOX)).astype(float)

    @staticmethod
    def over(base, top, mask):
        m = mask[..., None]
        return base * (1 - m) + top * m

    def heal(self, base, hole):
        """The hole filled with a blend of the dark around it."""
        ys, xs = np.where(hole > 0)
        box = np.s_[ys.min() - 2:ys.max() + 3, xs.min() - 2:xs.max() + 3]
        c, m = base[box].copy(), (hole[box] > 0) | (base[box].max(axis=2) > 45)
        c[m] = c[~m].mean(axis=0)
        for _ in range(900):
            c[1:-1, 1:-1][m[1:-1, 1:-1]] = ((c[:-2, 1:-1] + c[2:, 1:-1] + c[1:-1, :-2] + c[1:-1, 2:]) / 4)[m[1:-1, 1:-1]]
        out = base.copy()
        out[box] = self.over(base[box], c, hole[box])
        return out

    def stamp(self, base, src, poly, dx, dy, lighten=False):
        """A copy of what is inside `poly`, moved by (dx, dy)."""
        m = np.roll(self.mask(poly, grow=0 if lighten else -0.8), (round(dy), round(dx)), (0, 1))
        c = np.roll(src, (round(dy), round(dx)), (0, 1))
        return self.over(base, np.maximum(base, c) if lighten else c, m)

    def part(self, key, rgb, alpha):
        ys, xs = np.where(alpha > 0.004)
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        rgba = np.dstack([rgb, alpha * 255])[y0:y1, x0:x1].clip(0, 255).round().astype("uint8")
        Image.fromarray(rgba, "RGBA").save(f"{OUT}/{self.name}-{key}.webp", quality=88, alpha_quality=95, method=6)
        self.parts[key] = [int(v) for v in (x0, y0, x1 - x0, y1 - y0)]

    def ground(self, rgb):
        Image.fromarray(rgb.clip(0, 255).round().astype("uint8")).save(f"{OUT}/{self.name}.webp", quality=88, method=6)


WHITE, INK = (255, 255, 255), (22, 30, 48)
DRAW = {}


def drawing(f):
    DRAW[f.__name__] = f
    return f


@drawing
def sched(d):
    a = d.a
    block = [(424, 87), (493, 46), (546, 77), (546, 223), (476, 263), (424, 234)]
    flag = smooth([(293.5, 407), (303, 403), (373.5, 441), (373.5, 565), (361, 571.5), (293.5, 535)], 4)
    pen = [(690, 505), (700, 488), (712, 477), (890, 371), (904, 364), (914, 369), (917.5, 379), (913, 388), (903, 395), (724, 498), (708, 504)]
    tile = [(538, 247), (590, 214), (606, 216), (637.5, 240), (637.5, 252), (590, 278), (570, 276), (538, 256)]
    line, side = (70, 88, 122), (3, 5, 11)
    top = tuple(a[232, 600])
    g = d.painted(a, [
        (WHITE, [(415, 30), (560, 30), (560, 128), (415, 216)]),
        (tuple(int(v) for v in a[290, 420]), [(415, 212), (560, 124), (560, 290), (415, 290)]),
        (line, [(415, 216), (560, 128)], 1.3),
    ])
    for dx, dy in ((-66, -39), (-142, 5)):
        g = d.stamp(g, a, tile, dx, dy, lighten=True)
    f = d.painted(a, [
        (tuple(int(v) for v in a[470, 420]), [(230, 395), (405, 395), (465, 584), (285, 483), (230, 452)]),
        (side, [(285, 481), (385, 538), (385, 600), (285, 600)]),
        (line, [(285, 481.5), (385, 538)], 1.3),
        ((210, 218, 236), [(285, 541), (385, 598), (385, 620), (285, 620)]),
    ])
    for dx, dy in ((-302, 171), (-238, 213), (-179, 254)):
        f = d.stamp(f, a, tile, dx, dy, lighten=True)
    g = d.over(d.over(a, g, d.mask(block, grow=4)), f, d.mask(flag, grow=4))
    g = d.heal(g, d.mask(pen, grow=6))
    d.ground(g)
    # The block's right side is broken near its foot in the picture; standing in the air it is whole.
    face = a.copy()
    fix = d.painted(a, [((0, 62, 196), [(476, 170), (546, 170), (546, 224), (476, 264)])])
    ramp = np.clip((np.arange(d.size[1]) - 176) / 14, 0, 1)[:, None, None]
    fix = a * (1 - ramp) + fix * ramp
    face = d.over(face, fix, d.mask([(476.5, 170), (550, 170), (550, 230), (476.5, 270)]))
    d.part("block", *d.snug(block, face))
    d.part("flag", a, d.mask(flag, grow=-0.25))
    d.part("pen", a, d.mask(pen, grow=-0.25))
    blue = shift(tile, 78, -45)
    d.part("mark", a, d.mask(blue) * np.clip((a.max(axis=2) - 40) / 60, 0, 1))


@drawing
def bills(d):
    a = d.a
    s1 = [(313, 163), (316, 155), (323, 150), (535, 18), (546, 13), (557, 12), (568, 13), (580, 18), (744, 93), (754, 101), (760, 111), (761, 120), (761, 141), (757, 153), (748, 161), (552, 281), (541, 287), (527, 289), (513, 287), (502, 283), (323, 195), (315, 188), (312.5, 180)]
    s2 = [(312.5, 253), (316, 246), (323, 241), (366, 216), (528, 126), (541, 121), (555, 125), (700, 190), (738, 208), (747, 215), (750, 222), (750.5, 243), (747, 254), (738, 263.5), (552, 374), (541, 380), (527, 382), (513, 380), (502, 376), (323, 288), (315, 281), (312.5, 272)]
    s3 = [(312.5, 346), (316, 339), (323, 334), (366, 308), (528, 217), (541, 212), (555, 216), (705, 280), (738, 297), (747, 305), (750, 312), (750.5, 336), (747, 347), (738, 357.5), (552, 468), (541, 474), (527, 476), (513, 474), (502, 470), (323, 380), (315, 373), (312.5, 364)]
    slip = [(830, 190), (858.5, 416), (853, 421), (843, 421), (835, 431), (823, 431), (815, 442), (804, 442), (796, 453), (786, 453), (777, 463), (767, 463), (758, 472), (754, 460), (725.5, 251), (730, 248)]
    c1, c2 = coin(322, 428, 51.8, 29.5, 18.5), coin(414, 485, 57.2, 31.5, 19.5)
    edge = (62, 70, 92)
    navy, black = tuple(int(v) for v in a[600, 480]), tuple(int(v) for v in a[500, 560])
    slabs = d.mask(s1, s2, s3, slip, grow=5)
    g = d.painted(a, [
        (WHITE, [(260, 0), (900, 0), (900, 480), (260, 480)]),
        (navy, [(200, 489), (218, 478), (538, 282), (860, 457), (872, 470), (872, 600), (200, 600)]),
        (black, [(405, 422), (538, 345), (690, 385), (745, 418), (768, 490), (625, 570), (600, 580), (500, 537), (380, 440)]),
        (black, [(745, 397), (826, 443), (850, 459), (768, 497)]),
    ])
    out = d.over(a, g, slabs)
    out = d.over(out, g, d.mask(c1, grow=2) * (1 - d.mask(shift(c1, 0, 18.5), grow=-0.5)))
    out = d.over(out, np.full_like(a, 0) + np.array([255, 157, 40]), d.mask(c2, grow=2) * d.mask([(350, 440), (373, 440), (373, 505), (350, 505)]) * (a[..., 0] > 0))
    out = d.over(out, g, d.mask(c2, grow=2) * d.mask([(374, 440), (480, 440), (480, 505), (374, 505)]))
    # Under the top coin, the face of the next one; its rim is already in the picture.
    for c, dy in ((c1, 19), (c2, 20)):
        out = d.over(out, d.stamp(out, a, c, 0, dy), d.mask(c, grow=1))
    d.ground(out)

    def slab(key, poly, hide, steps):
        full = d.over(a, d.painted(a, steps + [(edge, poly + poly[:1], 1.6)]), d.mask(*hide, grow=4))
        hidden = d.mask(*hide, grow=8)
        rgb, alpha = d.snug(poly)
        d.part(key, d.over(rgb, full, hidden), alpha * (1 - hidden) + d.mask(poly, grow=0.2) * hidden)
    d.part("top", *d.snug(s1))
    slab("mid", s2, [s1, slip], [((206, 220, 255), s2), ((116, 146, 236), [(700, 247), (750, 218), (752, 262), (738, 270), (700, 290)]), (edge, [(700, 246), (738, 226), (750, 215)], 1.4)])
    slab("low", s3, [s1, s2, slip], [((255, 255, 255), s3), ((217, 230, 254), [(700, 337), (750, 307), (752, 352), (700, 380)]), (edge, [(700, 337), (738, 315), (750, 304)], 1.4)])
    d.part("slip", a, d.mask(slip, grow=0.2))
    d.part("coin1", a, d.mask(c1, grow=0.2))
    d.part("coin2", a, d.mask(c2, grow=0.2))


@drawing
def pay(d):
    a = d.a
    env = [(714, 184), (717, 181), (735, 171.5), (739, 173), (850, 234), (853.5, 239), (853.5, 387), (836, 398.5), (718, 331.5), (713.5, 326)]
    e2, e1 = shift(env, -101, -66), shift(env, -202, -132)
    clock = coin(837, 437, 94.5, 71.5, 20)
    card = [(334, 203), (442, 159.5), (449, 160.5), (505, 214), (507.5, 220), (507, 227), (386, 274), (380, 260)]
    front = [(168, 138), (175, 140), (376, 221), (386.5, 230), (386.5, 370), (376, 377.5), (175, 294), (168, 283)]
    c = coin(338, 418, 50.5, 30.5, 13.5)
    line = (24, 40, 92)
    navy = tuple(int(v) for v in a[420, 470])
    g = d.painted(a, [
        (WHITE, [(505, 0), (900, 0), (900, 300), (505, 300)]),
        (navy, [(495, 64), (510, 59), (525, 56.5), (545, 59), (565, 69), (853, 242), (900, 270), (900, 420), (495, 420)]),
        ((86, 130, 152), [(495, 63.5), (510, 59), (525, 56.5), (545, 59), (565, 69), (853, 242), (900, 270)], 1.2),
    ])
    out = d.over(a, g, d.mask(env, e1, e2, grow=4) * (1 - d.mask(clock, grow=-1.5)))
    rim = d.mask(clock, grow=2) * (1 - d.mask(clock, grow=-7)) * d.mask(env, grow=4) * (a.min(axis=2) > 60)
    out = d.over(out, np.zeros_like(a) + np.array(navy), rim)
    g = d.painted(a, [
        (navy, [(330, 150), (520, 150), (520, 290), (330, 290)]),
        ((9, 54, 184), [(330, 190), (427, 150), (427, 236), (330, 276)]),
        ((2, 3, 6), [(386, 253), (470, 222), (482, 238), (482, 290), (386, 290)]),
    ])
    out = d.over(out, g, d.mask(card, grow=4) * (1 - d.mask([(320, 198), (376, 221), (385.5, 230), (385.5, 300), (320, 300)])))
    out = d.over(out, np.zeros_like(a) + np.array(navy), d.mask(c, grow=2) * (1 - d.mask(shift(c, 0, 13.5), grow=-0.5)))
    out = d.over(out, d.stamp(out, a, c, 0, 14), d.mask(c, grow=1))
    out = d.over(out, np.zeros_like(a) + 255, d.mask(ellipse(837, 434, 70, 49), ellipse(800, 474, 6, 6)))
    d.ground(out)
    full = d.over(a, d.painted(a, [
        ((250, 252, 255), [(780, 330), (835, 330), (835, 398), (780, 366)]),
        ((180, 201, 255), [(835, 330), (854, 320), (854, 387), (835, 398)]),
        (line, [(835, 330), (835, 398)], 1.4),
        (line, [(714, 329), (835, 397.5), (853, 386.5), (853, 330)], 1.6),
        (line, [(812, 356), (835, 397)], 1.2),
    ]), d.mask(clock, grow=2.5))
    # The three letters are one drawing, so the back two are the front one, set back.
    rgb, alpha = d.snug(env, full)
    d.part("letter", rgb, alpha)
    d.part("clock", out, d.mask(clock, grow=0.4))
    d.part("card", a, d.mask(card, grow=0.2) * (1 - d.mask(front)))
    d.part("wallet", a, d.mask(front, grow=-0.2))
    d.part("coin", a, d.mask(c, grow=0.2))


@drawing
def parent(d):
    a = d.a
    bell = [(376.5, 35), (380, 26), (390, 20), (400, 13.5), (410, 13), (420, 16), (545, 82), (557, 94), (565.5, 115), (565.5, 181), (560, 191), (545, 200), (533, 204), (522, 201), (398, 135.5), (385, 123), (377, 105)]
    ok = [(434.5, 190), (438, 179), (447, 173), (457, 167), (466, 164.5), (476, 168), (598, 234.5), (610, 249), (615.5, 268), (615.5, 326), (610, 337.5), (595, 348), (583, 352), (572, 348), (455, 282.5), (443, 270), (435, 250)]
    cal = [(392.5, 312), (396, 302), (403, 297), (415, 289.5), (422, 287.5), (432, 291), (556, 355.5), (569, 369), (575.5, 388), (575.5, 458), (570, 467.5), (553, 477.5), (543, 479.5), (530, 476), (413, 412), (400, 398), (393, 380)]
    ring = [(454, 71), (459, 66.5), (464, 67), (468, 78), (482, 96), (486, 135), (494, 149), (492.5, 155), (473, 147), (466, 153), (456, 150), (449, 136), (428, 122), (429, 116), (436, 110), (436, 86), (447, 73.5)]
    blue, ink, pale = tuple(int(v) for v in a[420, 640]), (10, 16, 40), (218, 229, 254)
    phone = [(205, 535), (212, 523), (590, 314), (603, 311), (622, 320), (812, 420), (800, 470), (420, 680)]
    glass = [(215, 535), (226, 523), (590, 323), (602, 322), (795, 427), (420, 645)]
    g = d.painted(a, [
        (WHITE, [(370, 0), (640, 0), (640, 500), (370, 500)]),
        (pale, phone), (ink, [(212, 523.5), (590, 313.5), (597, 311), (603, 310.8), (612, 314.5), (622, 320), (812, 422)], 2.2),
        ((248, 251, 255), glass),
        (blue, [(464, 391), (590, 323), (602, 322), (626, 334), (795, 425), (672, 498)]),
        (ink, [(226, 523), (590, 323), (596, 321), (602, 321), (611, 325), (621, 330)], 2),
        ((186, 207, 255), smooth([(385, 452), (433, 425), (588, 510), (540, 543)], 22)),
    ])
    out = d.over(a, g, d.mask(ok, cal, grow=5))
    out = d.over(out, np.zeros_like(a) + 255, d.mask(bell, grow=5) * (1 - d.mask(ok, grow=2)))
    d.ground(out)
    amber = tuple(int(v) for v in a[110, 415])
    d.part("bell", d.over(a, np.zeros_like(a) + np.array(amber), d.mask(ring, grow=2.5)), d.snug(bell)[1])
    d.part("ring", a, d.mask(ring, grow=0.6))
    full = d.over(a, d.painted(a, [
        (tuple(int(v) for v in a[250, 470]), [(440, 160), (600, 160), (600, 240), (440, 240)]),
        (ink, [(438, 179), (447, 175), (457, 176), (590, 247)], 1.8),
        (ink, [(447, 173), (457, 167), (466, 165.5), (476, 169), (598, 235.5)], 2.2),
    ]), d.mask(bell, grow=2.5))
    hidden = d.mask(bell, grow=7)
    rgb, alpha = d.snug(ok)
    d.part("ok", d.over(rgb, full, hidden), alpha * (1 - hidden) + d.mask(ok, grow=0.2) * hidden)
    d.part("cal", *d.snug(cal))


@drawing
def course(d):
    a = d.a
    s = [(377.5, 104), (380, 97), (387, 91.5), (525, 15.5), (533, 12), (540, 11), (548, 12), (556, 15.5), (694, 90.5), (701, 97), (703, 104), (703, 124), (700, 131.5), (694, 136.5), (556, 212.5), (548, 216), (540, 217), (532, 216), (524, 212.5), (386, 136.5), (380, 130.5), (377.5, 123)]
    face = s[:12] + [(694, 116), (556, 188), (540, 191.5), (524, 188), (386, 113)]
    # The lower slabs are the same size but their far edges are drawn a little flatter.
    s2 = [(387, 236.5), (525, 167), (533, 163.5), (540, 162.5), (547, 163.5), (555, 167), (694, 236.5)] + shift(s, 0, 144)[9:] + [(377.5, 248), (380, 241)]
    s3 = [(387, 374.5), (525, 304), (533, 300.5), (540, 299.5), (547, 300.5), (555, 304), (694, 374.5)] + shift(s, 0, 281.5)[9:] + [(377.5, 385.5), (380, 378.5)]
    s4 = shift(s, 0, 420)
    tag = [(362, 124), (377, 132.5), (384.5, 163), (366, 218), (361, 220), (321, 195.5), (341, 137)]
    edge = (78, 88, 104)
    g = d.painted(a, [(WHITE, [(300, 0), (720, 0), (720, 520), (300, 520)])])
    for dy, (x, y) in ((92, (384, 193)), (233, (384, 334)), (370, (384, 470)), (477, (384, 578))):
        g = d.painted(g, [(tuple(int(v) for v in a[y, x]), shift(face, 0, dy))])
    out = d.over(a, g, d.mask(s, s2, s3, tag, [(362, 92), (400, 92), (400, 142), (362, 142)], grow=5) * (1 - d.mask(s4, grow=-1)))
    # The lowest slab stays on the ground; only its back, under the one above, is filled in.
    full = d.painted(out, [(tuple(int(v) for v in a[520, 480]), s4)])
    d.ground(d.over(out, full, d.mask(s4) * d.mask(s3, grow=5)))
    dark = 1 - a.min(axis=2) / 255
    string = d.mask([(363, 92), (379, 92), (379, 138), (363, 138)]) * (1 - d.mask(tag, grow=0.5)) * np.clip(dark * 1.3, 0, 1)
    m = np.maximum(d.mask(s, grow=0.2) * (1 - d.mask(tag) * (1 - d.mask(s))), string)
    rgb, alpha = d.snug(s)
    corner = d.mask([(355, 85), (405, 85), (405, 145), (355, 145)])
    d.part("video", d.over(rgb, a, corner), alpha * (1 - corner) + m * corner)
    d.part("tag", a, d.mask(tag, grow=0.2))
    for key, poly, above, dy in (("file", s2, s, 144), ("audio", s3, s2, 281.5)):
        x, y = 480, int(dy + 100)
        full = d.over(a, d.painted(a, [(tuple(int(v) for v in a[y, x]), poly), (edge, poly + poly[:1], 1.8)]), d.mask(above, grow=5))
        hidden = d.mask(above, grow=8)
        rgb, alpha = d.snug(poly)
        d.part(key, d.over(rgb, full, hidden), alpha * (1 - hidden) + d.mask(poly, grow=0.2) * hidden)


@drawing
def cert(d):
    a = d.a
    lens = [(752, 405), (755, 385), (765, 366), (783, 349), (805, 335), (835, 328.5), (861, 333), (886, 346), (906, 365), (919, 390), (926.5, 420), (925, 441), (918, 460), (905, 474), (924, 492), (935, 490.5), (943, 494.5), (999, 551), (1004.5, 565), (1003, 579), (995, 589), (983, 592.5), (970, 589), (909, 528), (904.5, 518), (906, 512), (883, 491), (870, 501), (845, 507.5), (820, 504), (795, 491), (774, 470), (759, 440)]
    glass = [(803, 368), (815, 365), (832, 367), (850, 378), (866, 395), (878, 417), (882, 440), (878, 458), (868, 471), (850, 473.5), (830, 467), (812, 452), (798, 430), (792, 405), (795, 382)]
    pale = tuple(int(v) for v in a[506, 800])
    g = d.painted(a, [
        (WHITE, [(740, 320), (1010, 320), (1010, 600), (740, 600)]),
        (pale, [(768, 474), (775, 470), (790, 470), (905, 520), (925, 528), (1003, 583), (1004, 594), (985, 594), (915, 560), (925, 553), (882, 542), (785, 492)]),
    ])
    # The shadow goes along with the glass, so it is a part too and the ground is white under it.
    g = d.over(a, g, d.mask(lens, grow=6))
    floor = d.mask([(752, 474), (775, 462), (800, 466), (905, 505), (1012, 570), (1012, 604), (975, 604), (752, 500)])
    shade = np.clip((255 - g[..., 0]) / (255 - pale[0]), 0, 1) * floor
    d.part("shade", np.zeros_like(a) + np.array(pale), np.where(shade > 0.12, shade, 0))
    d.ground(d.over(g, np.zeros_like(a) + 255, floor))
    clear = d.mask(glass, grow=-0.5)
    rgb, alpha = d.snug(lens, pale=56)
    # What shows through the glass is white in the picture, so take the white out of it.
    see = 0.42
    tint = np.clip((a - 255 * (1 - see)) / see, 0, 255)
    d.part("lens", d.over(rgb, tint, clear), alpha * (1 - clear * (1 - see)))


@drawing
def devices(d):
    a = d.a
    laptop = [(804, 318), (808, 309), (820, 301), (1200, 138), (1210, 136), (1218, 142), (1221, 150), (1231, 480), (1245, 484), (1436, 621), (1442, 632), (1440, 648), (1430, 656), (1060, 822), (1040, 827), (1018, 821), (832, 687), (825, 670), (814, 660)]
    tablet = [(1479.5, 325), (1484, 310), (1496, 300), (1735, 197), (1752, 195), (1767, 203), (1773, 220), (1773, 640), (1767, 655), (1755, 664), (1516, 774), (1502, 776), (1486, 768), (1480.5, 755)]
    phone = [(1937, 405), (1942, 390), (1955, 378), (2075, 320), (2090, 318), (2102, 326), (2106, 340), (2106, 655), (2101, 670), (2090, 680), (1972, 733), (1960, 735.5), (1943, 727), (1937, 712)]
    mouse = [(609, 615), (614, 603), (628, 595), (650, 591), (680, 592), (710, 601), (735, 618), (748, 635), (750, 650), (743, 663), (725, 671), (703, 674), (680, 668), (650, 651), (625, 636), (611, 625)]
    bars = [(153, 474, 173, 522), (183, 441, 203, 510), (213, 409, 235, 498), (244, 382, 264, 486), (274, 331, 294, 473), (303, 368, 324, 462), (334, 273, 355, 451)]
    shade = tuple(int(v) for v in a[860, 1060])
    g = d.painted(a, [(WHITE, [(790, 120), (2130, 120), (2130, 830), (790, 830)]), (shade, ellipse(1116, 854, 200, 73)), (WHITE, [(600, 580), (760, 580), (760, 684), (600, 684)])])
    out = d.over(a, g, d.mask(laptop, tablet, phone, grow=6))
    out = d.over(out, g, d.mask(mouse, grow=7))
    boxes = [[(x0, y0 + 4), (x1, y0 - 4), (x1, y1 - 7), (x0, y1 + 1)] for x0, y0, x1, y1 in bars]
    out = d.over(out, np.zeros_like(a) + np.array([252, 253, 255]), d.mask(*boxes, grow=5))
    d.ground(out)
    for k, p in (("laptop", laptop), ("tablet", tablet), ("phone", phone), ("mouse", mouse)):
        d.part(k, *d.snug(p))
    for i, b in enumerate(boxes):
        # Bars sit on near-white: what is not white is the bar.
        ink = np.clip((252 - a.min(axis=2)) / 40, 0, 1)
        d.part(f"bar{i}", a, d.mask(b, grow=2) * ink)


def cut(name):
    d = Drawing(name)
    DRAW[name](d)
    return name, {"size": list(d.size), "parts": d.parts}


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    data = json.load(open(DATA)) if os.path.exists(DATA) else {}
    with Pool(4) as pool:
        data.update(pool.map(cut, sys.argv[1:] or list(DRAW), chunksize=1))
    with open(DATA, "w") as f:
        json.dump(data, f, indent=2)
        f.write("\n")
