"""isodiagram — a small, dependency-free renderer for 3D isometric architecture diagrams (SVG).

Used by the Senic repositories to draw the pictures in their README files.
A diagram is described in grid units: x runs to the lower right, y to the lower left, z up.

    d = Diagram("Title", "Subtitle", tag="SENIC · ARCHITECTURE")
    d.zone(0, 0, 10, 6, "PLATFORM", color="#6366F1")
    api = d.block(1, 1, 2, 2, 1.4, color="#6366F1", icon="api", title="API", sub=[".NET 10"])
    db = d.cylinder(5, 1.5, 0.9, 1.2, color="#14B8A6", title="PostgreSQL")
    d.link(api.port("e"), db.port("w"), label="EF Core")
    d.save("architecture.svg")

Render a PNG of any SVG with export_png() (needs Microsoft Edge or Chrome).
"""
import html
import math
import os
import subprocess
import unicodedata

COS = math.cos(math.radians(30))
SIN = 0.5
FONT = "'Inter','Segoe UI','Noto Sans Thai','Leelawadee UI','Sarabun',Tahoma,system-ui,sans-serif"
MONO = "'JetBrains Mono','Cascadia Code',Consolas,monospace"

THEME = {
    "bg0": "#070B16", "bg1": "#0E1730", "grid": "#5B6B9A",
    "text": "#F1F5F9", "muted": "#94A3B8", "card": "#0B1222",
}


def esc(s):
    return html.escape(str(s), quote=True)


def _hex(c):
    c = c.lstrip("#")
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


def shade(color, f):
    """f > 0 mixes toward white, f < 0 toward black."""
    r, g, b = _hex(color)
    t = 255 if f > 0 else 0
    f = abs(f)
    return "#%02X%02X%02X" % tuple(round(v + (t - v) * f) for v in (r, g, b))


def text_width(s, size, bold=False):
    w = 0.0
    for ch in str(s):
        if unicodedata.category(ch) in ("Mn", "Me", "Cf"):
            continue
        if "\u0E00" <= ch <= "\u0E7F":
            w += 0.58
        elif ch in "il.,:;|!'`()[]{}/\\":
            w += 0.30
        elif ch == " ":
            w += 0.28
        elif ch.isupper() or ch in "mwMW@%&":
            w += 0.70
        elif ch.isdigit():
            w += 0.58
        else:
            w += 0.54
    return w * size * (1.07 if bold else 1.0)


# ---------------------------------------------------------------- icons
# Each icon is drawn on a unit square (s to the right, t down) and projected onto a top face.
def _circle(cx, cy, r, n=28):
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n + 1)]


def _rect(x, y, w, h):
    return [(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)]


ICONS = {
    "api": [[(.36, .28), (.16, .5), (.36, .72)], [(.64, .28), (.84, .5), (.64, .72)], [(.56, .22), (.44, .78)]],
    "browser": [_rect(.1, .14, .8, .72), [(.1, .32), (.9, .32)], _circle(.2, .23, .03, 8), _circle(.29, .23, .03, 8),
                [(.24, .48), (.62, .48)], [(.24, .6), (.76, .6)], [(.24, .72), (.52, .72)]],
    "users": [_circle(.38, .36, .12), [(.16, .78), (.2, .62), (.38, .54), (.56, .62), (.6, .78)],
              _circle(.68, .4, .09), [(.62, .55), (.76, .56), (.86, .7)]],
    "user": [_circle(.5, .34, .15), [(.22, .82), (.28, .62), (.5, .53), (.72, .62), (.78, .82)]],
    "gear": [_circle(.5, .5, .16)] + [[(.5 + .22 * math.cos(a), .5 + .22 * math.sin(a)),
                                       (.5 + .34 * math.cos(a), .5 + .34 * math.sin(a))]
                                      for a in [i * math.pi / 4 for i in range(8)]] + [_circle(.5, .5, .25)],
    "card": [_rect(.1, .22, .8, .56), [(.1, .38), (.9, .38)], [(.18, .64), (.42, .64)]],
    "mail": [_rect(.12, .22, .76, .56), [(.12, .22), (.5, .55), (.88, .22)]],
    "shield": [[(.5, .12), (.82, .24), (.78, .56), (.5, .88), (.22, .56), (.18, .24), (.5, .12)],
               [(.36, .5), (.47, .62), (.66, .4)]],
    "chart": [_rect(.16, .52, .14, .3), _rect(.43, .34, .14, .48), _rect(.7, .18, .14, .64), [(.1, .84), (.92, .84)]],
    "doc": [[(.22, .1), (.64, .1), (.8, .26), (.8, .9), (.22, .9), (.22, .1)], [(.64, .1), (.64, .26), (.8, .26)],
            [(.32, .42), (.7, .42)], [(.32, .56), (.7, .56)], [(.32, .7), (.58, .7)]],
    "box": [[(.5, .12), (.86, .3), (.86, .7), (.5, .88), (.14, .7), (.14, .3), (.5, .12)],
            [(.14, .3), (.5, .48), (.86, .3)], [(.5, .48), (.5, .88)]],
    "clock": [_circle(.5, .5, .34), [(.5, .26), (.5, .5), (.68, .6)]],
    "cart": [[(.08, .2), (.22, .2), (.32, .64), (.8, .64), (.88, .32), (.26, .32)], _circle(.38, .78, .06, 12),
             _circle(.74, .78, .06, 12)],
    "store": [[(.12, .4), (.2, .16), (.8, .16), (.88, .4)], [(.12, .4), (.88, .4)],
              [(.16, .4), (.16, .86), (.84, .86), (.84, .4)], _rect(.42, .6, .16, .26)],
    "bell": [[(.26, .7), (.3, .4), (.42, .24), (.5, .22), (.58, .24), (.7, .4), (.74, .7), (.26, .7)],
             [(.2, .7), (.8, .7)], _circle(.5, .8, .06, 12)],
    "key": [_circle(.3, .5, .15), [(.45, .5), (.88, .5)], [(.74, .5), (.74, .66)], [(.84, .5), (.84, .62)]],
    "ledger": [[(.2, .14), (.76, .14), (.76, .86), (.2, .86), (.2, .14)], [(.3, .14), (.3, .86)],
               [(.4, .34), (.66, .34)], [(.4, .48), (.66, .48)], [(.4, .62), (.58, .62)]],
    "qr": [_rect(.14, .14, .26, .26), _rect(.6, .14, .26, .26), _rect(.14, .6, .26, .26),
           _rect(.6, .6, .1, .1), _rect(.76, .76, .1, .1), _rect(.6, .76, .06, .06), _rect(.22, .22, .1, .1),
           _rect(.68, .22, .1, .1), _rect(.22, .68, .1, .1)],
    "branch": [_circle(.3, .2, .08, 14), _circle(.3, .8, .08, 14), _circle(.72, .36, .08, 14),
               [(.3, .28), (.3, .72)], [(.72, .44), (.72, .52), (.3, .66)]],
    "container": [_rect(.12, .24, .76, .52), [(.27, .24), (.27, .76)], [(.42, .24), (.42, .76)],
                  [(.58, .24), (.58, .76)], [(.73, .24), (.73, .76)]],
    "rocket": [[(.5, .1), (.64, .3), (.64, .66), (.36, .66), (.36, .3), (.5, .1)], _circle(.5, .38, .06, 12),
               [(.36, .52), (.22, .7), (.36, .66)], [(.64, .52), (.78, .7), (.64, .66)], [(.44, .74), (.5, .9), (.56, .74)]],
    "cloud": [[(.24, .7), (.14, .6), (.18, .46), (.3, .42), (.36, .28), (.52, .24), (.64, .32), (.7, .4),
               (.82, .42), (.88, .56), (.8, .7), (.24, .7)]],
    "wifi-off": [[(.14, .4), (.3, .3), (.5, .26), (.7, .3), (.86, .4)], [(.26, .54), (.5, .44), (.74, .54)],
                 _circle(.5, .7, .05, 10), [(.16, .16), (.84, .84)]],
    "sync": [[(.24, .42), (.32, .28), (.5, .2), (.68, .26), (.78, .38)], [(.7, .38), (.79, .39), (.82, .3)],
             [(.76, .58), (.68, .72), (.5, .8), (.32, .74), (.22, .62)], [(.3, .62), (.21, .61), (.18, .7)]],
    "lock": [_rect(.24, .44, .52, .42), [(.34, .44), (.34, .3), (.42, .18), (.58, .18), (.66, .3), (.66, .44)],
             [(.5, .58), (.5, .7)]],
    "printer": [_rect(.3, .12, .4, .24), _rect(.14, .36, .72, .32), _rect(.3, .56, .4, .32), [(.38, .7), (.62, .7)],
                [(.38, .79), (.58, .79)]],
    "scale": [[(.5, .14), (.5, .86)], [(.3, .86), (.7, .86)], [(.16, .26), (.84, .26)],
              [(.16, .26), (.06, .54), (.26, .54), (.16, .26)], [(.84, .26), (.74, .54), (.94, .54), (.84, .26)]],
    "bank": [[(.1, .34), (.5, .12), (.9, .34), (.1, .34)], [(.2, .42), (.2, .74)], [(.4, .42), (.4, .74)],
             [(.6, .42), (.6, .74)], [(.8, .42), (.8, .74)], [(.1, .84), (.9, .84)]],
    "sparkle": [[(.5, .1), (.58, .42), (.9, .5), (.58, .58), (.5, .9), (.42, .58), (.1, .5), (.42, .42), (.5, .1)]],
    "flow": [_rect(.1, .38, .22, .24), _rect(.68, .14, .22, .24), _rect(.68, .62, .22, .24),
             [(.32, .5), (.5, .5), (.5, .26), (.68, .26)], [(.5, .5), (.5, .74), (.68, .74)]],
    "eye": [[(.08, .5), (.3, .3), (.5, .24), (.7, .3), (.92, .5), (.7, .7), (.5, .76), (.3, .7), (.08, .5)],
            _circle(.5, .5, .12)],
    "receipt": [[(.24, .1), (.76, .1), (.76, .9), (.67, .84), (.58, .9), (.5, .84), (.42, .9), (.33, .84),
                 (.24, .9), (.24, .1)], [(.34, .3), (.66, .3)], [(.34, .44), (.66, .44)], [(.34, .58), (.56, .58)]],
    "warn": [[(.5, .12), (.9, .84), (.1, .84), (.5, .12)], [(.5, .38), (.5, .6)], _circle(.5, .72, .03, 8)],
    "pause": [_rect(.28, .2, .14, .6), _rect(.58, .2, .14, .6)],
}


class Node:
    def __init__(self, d, x, y, z, w, dd, h):
        self.d, self.x, self.y, self.z, self.w, self.dd, self.h = d, x, y, z, w, dd, h

    def port(self, side, at=0.5):
        x, y, w, d = self.x, self.y, self.w, self.dd
        return {"e": (x + w, y + d * at), "w": (x, y + d * at), "s": (x + w * at, y + d), "n": (x + w * at, y),
                "c": (x + w / 2, y + d / 2)}[side]

    def top(self):
        return self.d.P(self.x + self.w / 2, self.y + self.dd / 2, self.z + self.h)


class Diagram:
    def __init__(self, title, subtitle="", tag="", unit=30, ground=0.25, width=None, footer=None):
        self.title, self.subtitle, self.tag, self.u, self.g = title, subtitle, tag, unit, ground
        self.min_width = width
        self.footer = footer
        self.zones, self.ground_items, self.solids, self.overlay = [], [], [], []
        self.markers = {}
        self.grads = {}
        self.bbox = [1e9, 1e9, -1e9, -1e9]
        self.legend = []
        self.cards, self.fixed_rects, self.solid_rects = [], [], []
        self.link_labels = []
        self.badges = []

    # -------------------------------------------------------------- geometry
    def P(self, x, y, z=0.0):
        return ((x - y) * COS * self.u, (x + y) * SIN * self.u - z * self.u)

    def _grow(self, pts):
        for (px, py) in pts:
            b = self.bbox
            b[0], b[1], b[2], b[3] = min(b[0], px), min(b[1], py), max(b[2], px), max(b[3], py)

    @staticmethod
    def _pts(pts):
        return " ".join("%.1f,%.1f" % p for p in pts)

    def _poly(self, pts, fill, stroke="none", sw=0, extra=""):
        self._grow(pts)
        st = ' stroke="%s" stroke-width="%s" stroke-linejoin="round"' % (stroke, sw) if stroke != "none" else ""
        return '<polygon points="%s" fill="%s"%s %s/>' % (self._pts(pts), fill, st, extra)

    def _grad(self, color, a, b, vertical=True):
        key = (color, a, b, vertical)
        if key not in self.grads:
            gid = "g%d" % len(self.grads)
            x2, y2 = ("0", "1") if vertical else ("1", "0")
            self.grads[key] = (gid, '<linearGradient id="%s" x1="0" y1="0" x2="%s" y2="%s">'
                                    '<stop offset="0" stop-color="%s"/><stop offset="1" stop-color="%s"/>'
                                    '</linearGradient>' % (gid, x2, y2, shade(color, a), shade(color, b)))
        return "url(#%s)" % self.grads[key][0]

    # -------------------------------------------------------------- zones
    def zone(self, x, y, w, d, label="", color="#6366F1", label_side="s", h=None, sub=""):
        h = self.g if h is None else h
        z = 0
        top = [self.P(x, y, z + h), self.P(x + w, y, z + h), self.P(x + w, y + d, z + h), self.P(x, y + d, z + h)]
        left = [self.P(x, y + d, z), self.P(x + w, y + d, z), self.P(x + w, y + d, z + h), self.P(x, y + d, z + h)]
        right = [self.P(x + w, y, z), self.P(x + w, y + d, z), self.P(x + w, y + d, z + h), self.P(x + w, y, z + h)]
        s = [self._poly(left, shade(color, -0.55), extra='opacity="0.95"'),
             self._poly(right, shade(color, -0.68), extra='opacity="0.95"'),
             self._poly(top, self._grad(color, -0.72, -0.80, vertical=False), shade(color, 0.1), 1.4,
                        'stroke-opacity="0.55"')]
        # inner dashed outline
        inset = 0.25
        inner = [self.P(x + inset, y + inset, z + h), self.P(x + w - inset, y + inset, z + h),
                 self.P(x + w - inset, y + d - inset, z + h), self.P(x + inset, y + d - inset, z + h)]
        s.append('<polygon points="%s" fill="none" stroke="%s" stroke-width="1" stroke-dasharray="4 6" '
                 'stroke-opacity="0.45"/>' % (self._pts(inner), shade(color, 0.3)))
        if label:
            s.append(self._floor_text(x, y, w, d, z + h, label, color, label_side, sub))
        self.zones.append("\n".join(s))

    def _floor_text(self, x, y, w, d, z, label, color, side, sub):
        """Text lying on the floor along the zone's front edge."""
        u = self.u
        size = 15
        if side == "s":  # along the +y edge (runs along x, lower left)
            ox, oy = self.P(x + 0.55, y + d - 0.45, z)
            m = (COS, SIN, -COS, SIN)
        else:  # along the +x edge (runs along y, lower right)
            ox, oy = self.P(x + w - 0.45, y + d - 0.55, z)
            m = (COS, -SIN, COS, SIN)
        L = text_width(label, size, True) + len(label) * 2.5
        self._grow([(ox, oy), (ox + m[0] * L, oy + m[1] * L), (ox + m[2] * -20, oy + m[3] * -20)])
        out = ('<g transform="matrix(%.4f %.4f %.4f %.4f %.1f %.1f)">'
               '<text x="0" y="0" font-family="%s" font-size="%d" font-weight="800" letter-spacing="2.5" '
               'fill="%s" fill-opacity="0.9">%s</text>' % (m[0], m[1], m[2], m[3], ox, oy, FONT, size,
                                                           shade(color, 0.45), esc(label)))
        if sub:
            out += ('<text x="0" y="-18" font-family="%s" font-size="11" font-weight="600" letter-spacing="1" '
                    'fill="%s" fill-opacity="0.75">%s</text>' % (FONT, shade(color, 0.25), esc(sub)))
        return out + "</g>"

    # -------------------------------------------------------------- solids
    def _box_faces(self, x, y, z, w, d, h, color, top_fill=None, side_alpha=1.0):
        top = [self.P(x, y, z + h), self.P(x + w, y, z + h), self.P(x + w, y + d, z + h), self.P(x, y + d, z + h)]
        left = [self.P(x, y + d, z), self.P(x + w, y + d, z), self.P(x + w, y + d, z + h), self.P(x, y + d, z + h)]
        right = [self.P(x + w, y, z), self.P(x + w, y + d, z), self.P(x + w, y + d, z + h), self.P(x + w, y, z + h)]
        ex = 'opacity="%s"' % side_alpha if side_alpha < 1 else ""
        return [
            self._poly(left, self._grad(color, -0.05, -0.38), extra=ex),
            self._poly(right, self._grad(color, -0.34, -0.6), extra=ex),
            self._poly(top, top_fill or self._grad(color, 0.30, 0.10, vertical=False), shade(color, 0.55), 1.1,
                       'stroke-opacity="0.8"'),
            # crisp front edges
            '<polyline points="%s" fill="none" stroke="%s" stroke-width="1" stroke-opacity="0.55"/>' % (
                self._pts([self.P(x, y + d, z + h), self.P(x + w, y + d, z + h), self.P(x + w, y, z + h)]),
                shade(color, 0.75)),
            '<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" stroke-width="1" stroke-opacity="0.35"/>' % (
                *self.P(x + w, y + d, z + h), *self.P(x + w, y + d, z), shade(color, 0.6)),
        ]

    def _shadow(self, x, y, z, w, d):
        o = 0.35
        pts = [self.P(x + o, y + o, z), self.P(x + w + o * 1.6, y + o, z), self.P(x + w + o * 1.6, y + d + o * 1.6, z),
               self.P(x + o, y + d + o * 1.6, z)]
        return '<polygon points="%s" fill="#000" opacity="0.45" filter="url(#soft)"/>' % self._pts(pts)

    def _icon(self, name, x, y, z, w, d, color="#FFFFFF", scale=0.62, sw=2.0):
        if not name:
            return ""
        m = min(w, d) * scale
        ox, oy = x + (w - m) / 2, y + (d - m) / 2
        out = []
        for path in ICONS[name]:
            pts = [self.P(ox + s * m, oy + t * m, z) for (s, t) in path]
            out.append('<polyline points="%s" fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round" '
                       'stroke-linejoin="round"/>' % (self._pts(pts), color, sw))
        return '<g opacity="0.95">%s</g>' % "".join(out)

    def _solid_rect(self, n):
        xs, ys = [], []
        for (gx, gy) in ((n.x, n.y), (n.x + n.w, n.y), (n.x + n.w, n.y + n.dd), (n.x, n.y + n.dd)):
            for gz in (n.z, n.z + n.h):
                px, py = self.P(gx, gy, gz)
                xs.append(px)
                ys.append(py)
        self.solid_rects.append((n, (min(xs), min(ys), max(xs), max(ys))))

    def block(self, x, y, w, d, h, color="#6366F1", icon=None, title="", sub=None, style="box", label="top",
              z=None, step=None, badge=None, dx=0, dy=0, icon_color="#FFFFFF"):
        z = self.g if z is None else z
        n = Node(self, x, y, z, w, d, h)
        parts = [self._shadow(x, y, z, w, d)]
        if style == "server":
            # stacked units
            units = max(2, int(round(h / 0.55)))
            uh = h / units
            for i in range(units):
                parts += self._box_faces(x, y, z + i * uh, w, d, uh * 0.92, color)
                # LEDs on the +y face
                lx, ly = self.P(x + w * 0.16, y + d, z + i * uh + uh * 0.46)
                parts.append('<circle cx="%.1f" cy="%.1f" r="2.2" fill="#A7F3D0"/>' % (lx, ly))
                lx, ly = self.P(x + w * 0.26, y + d, z + i * uh + uh * 0.46)
                parts.append('<circle cx="%.1f" cy="%.1f" r="2.2" fill="%s"/>' % (lx, ly, shade(color, 0.6)))
                a, b = self.P(x + w * 0.42, y + d, z + i * uh + uh * 0.46), self.P(x + w * 0.88, y + d,
                                                                                    z + i * uh + uh * 0.46)
                parts.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" stroke-width="2" '
                             'stroke-linecap="round" opacity="0.6"/>' % (*a, *b, shade(color, -0.6)))
        elif style == "panel":
            # a standing card (documents, screens): thin in y, its front face carries lines
            parts += self._box_faces(x, y, z, w, d, h, color)
            fx = lambda s, t: self.P(x + s, y + d, z + t)
            # a lighter sheet on the face
            m = 0.14
            sheet = [fx(m, m), fx(w - m, m), fx(w - m, h - m), fx(m, h - m)]
            parts.append(self._poly(sheet, shade(color, 0.82), extra='opacity="0.96"'))
            for i, frac in enumerate((0.78, 0.64, 0.52, 0.40, 0.28)):
                ln = 0.62 if i in (0, 4) else 0.78
                a, b = fx(m + 0.18, h * frac), fx(m + 0.18 + (w - 2 * m - 0.36) * ln, h * frac)
                parts.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" stroke-width="%s" '
                             'stroke-linecap="round" opacity="0.75"/>' % (*a, *b, shade(color, -0.35),
                                                                           2.6 if i == 0 else 1.8))
        else:
            parts += self._box_faces(x, y, z, w, d, h, color)
        if icon and style != "panel":
            parts.append(self._icon(icon, x, y, z + h, w, d, icon_color))
        self.solids.append(((x, y, z, x + w, y + d, z + h), "\n".join(parts)))
        self._solid_rect(n)
        if title:
            self.label(n, title, sub or [], color, where=label, dx=dx, dy=dy)
        if step is not None:
            self.badge(n, step, color)
        return n

    def cylinder(self, cx, cy, r, h, color="#14B8A6", title="", sub=None, label="top", discs=3, z=None, dx=0, dy=0,
                 icon=None):
        z = self.g if z is None else z
        n = Node(self, cx - r, cy - r, z, 2 * r, 2 * r, h)
        u = self.u
        rx, ry = 1.2247 * r * u, 0.7071 * r * u
        parts = []
        sx, sy = self.P(cx + 0.3, cy + 0.3, z)
        parts.append('<ellipse cx="%.1f" cy="%.1f" rx="%.1f" ry="%.1f" fill="#000" opacity="0.45" '
                     'filter="url(#soft)"/>' % (sx, sy, rx * 1.05, ry * 1.05))
        dh = h / discs
        for i in range(discs):
            zb, zt = z + i * dh, z + (i + 1) * dh - dh * 0.1
            bx, by = self.P(cx, cy, zb)
            tx, ty = self.P(cx, cy, zt)
            body = ('M%.1f,%.1f L%.1f,%.1f A%.1f,%.1f 0 0 0 %.1f,%.1f L%.1f,%.1f A%.1f,%.1f 0 0 1 %.1f,%.1f Z' % (
                bx - rx, ty, bx - rx, by, rx, ry, bx + rx, by, bx + rx, ty, rx, ry, bx - rx, ty))
            parts.append('<path d="%s" fill="%s"/>' % (body, self._grad(color, -0.05, -0.55, vertical=False)))
            parts.append('<ellipse cx="%.1f" cy="%.1f" rx="%.1f" ry="%.1f" fill="%s" stroke="%s" '
                         'stroke-width="1.1"/>' % (tx, ty, rx, ry, self._grad(color, 0.35, 0.1, vertical=False),
                                                  shade(color, 0.6)))
            self._grow([(bx - rx, by + ry), (bx + rx, ty - ry)])
        if icon:
            parts.append(self._icon(icon, cx - r, cy - r, z + h - dh * 0.1, 2 * r, 2 * r, scale=0.55))
        self.solids.append(((cx - r, cy - r, z, cx + r, cy + r, z + h), "\n".join(parts)))
        self._solid_rect(n)
        if title:
            self.label(n, title, sub or [], color, where=label, dx=dx, dy=dy)
        return n

    # -------------------------------------------------------------- connectors
    def _marker(self, color):
        if color not in self.markers:
            mid = "m%d" % len(self.markers)
            self.markers[color] = (mid, '<marker id="%s" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" '
                                        'markerHeight="7" orient="auto-start-reverse" markerUnits="userSpaceOnUse">'
                                        '<path d="M0,0 L10,5 L0,10 L2.5,5 Z" fill="%s"/></marker>' % (mid, color))
        return self.markers[color][0]

    def link(self, a, b, via=None, color="#94A3B8", label="", both=False, dashed=False, flow=True, z=None,
             route="xy", label_at=None, width=2.4, label_dx=0, label_dy=0):
        """A route on the floor from point a to point b (grid points, e.g. node.port('e'))."""
        z = self.g if z is None else z
        pts = [a]
        if via:
            pts += list(via)
        elif a[0] != b[0] and a[1] != b[1]:
            pts.append((b[0], a[1]) if route == "xy" else (a[0], b[1]))
        pts.append(b)
        scr = [self.P(px, py, z) for (px, py) in pts]
        self._grow(scr)
        d = "M" + " L".join("%.1f,%.1f" % p for p in scr)
        mk = self._marker(color)
        s = ['<path d="%s" fill="none" stroke="%s" stroke-width="%s" stroke-opacity="0.18" stroke-linecap="round" '
             'stroke-linejoin="round"/>' % (d, color, width * 3.2)]
        cls = ' class="flow"' if flow and not dashed else ""
        dash = ' stroke-dasharray="5 6"' if dashed else ""
        s.append('<path d="%s" fill="none" stroke="%s" stroke-width="%s"%s%s stroke-linecap="round" '
                 'stroke-linejoin="round" marker-end="url(#%s)"%s/>' % (
                     d, color, width, cls, dash, mk, ' marker-start="url(#%s)"' % mk if both else ""))
        self.ground_items.append("\n".join(s))
        if label:
            self.link_labels.append(dict(pts=scr, text=label, color=color, at=label_at, dx=label_dx, dy=label_dy))

    @staticmethod
    def _pill_size(text, size=12):
        return text_width(text, size, True) + 18, size + 11

    def pill(self, cx, cy, text, color, size=12):
        w, h = self._pill_size(text, size)
        self._grow([(cx - w / 2, cy - h / 2), (cx + w / 2, cy + h / 2)])
        self.fixed_rects.append((cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2))
        self.overlay.append(
            '<g><rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" rx="%.1f" fill="%s" fill-opacity="0.92" '
            'stroke="%s" stroke-width="1.2"/>'
            '<text x="%.1f" y="%.1f" text-anchor="middle" font-family="%s" font-size="%d" font-weight="700" '
            'fill="%s">%s</text></g>' % (cx - w / 2, cy - h / 2, w, h, h / 2, THEME["card"], color, cx,
                                         cy + size * 0.36, FONT, size, shade(color, 0.55), esc(text)))

    # -------------------------------------------------------------- labels
    def label(self, n, title, sub, color, where="top", dx=0, dy=0):
        tsize, ssize = 16, 12.5
        lines = [(title, tsize, True)] + [(s, ssize, False) for s in sub]
        w = max(text_width(t, s, b) for t, s, b in lines) + 28
        h = 14 + tsize + sum(ssize + 6 for _ in sub) + 8
        ax, ay = n.top()
        if where == "top":
            cx, cy = ax + dx, ay - 46 - h + dy
        elif where == "below":
            fx, fy = self.P(n.x + n.w, n.y + n.dd, n.z)
            ax, ay = self.P(n.x + n.w / 2, n.y + n.dd, n.z)
            cx, cy = ax + dx, ay + 22 + dy
        elif where == "left":
            ax, ay = self.P(n.x, n.y + n.dd, n.z + n.h * 0.6)
            cx, cy = ax - w / 2 - 26 + dx, ay - h / 2 + dy
        else:  # right
            ax, ay = self.P(n.x + n.w, n.y, n.z + n.h * 0.6)
            cx, cy = ax + w / 2 + 26 + dx, ay - h / 2 + dy
        x0, y0 = cx - w / 2, cy
        push = {"top": (0, -1), "below": (0, 1), "left": (0, -1), "right": (0, -1)}[where]
        self.cards.append(dict(x0=x0, y0=y0, w=w, h=h, ax=ax, ay=ay, where=where, push=push, title=title, sub=sub,
                               color=color, tsize=tsize, ssize=ssize, node=n))

    def _layout_cards(self):
        placed = list(self.fixed_rects)
        m = 10

        def hit(r, node):
            obs = placed + [sr for (sn, sr) in self.solid_rects if sn is not node]
            return any(r[0] < p[2] + m and r[2] + m > p[0] and r[1] < p[3] + m and r[3] + m > p[1] for p in obs)

        solids = [sr for (_, sr) in self.solid_rects]
        for ll in self.link_labels:
            pts = ll["pts"]
            segs = list(zip(pts, pts[1:]))
            lens = [math.dist(a, b) for a, b in segs]
            total = sum(lens) or 1
            w, h = self._pill_size(ll["text"])
            if ll["at"] is not None:
                (x1, y1), (x2, y2) = segs[ll["at"]]
                start = (sum(lens[:ll["at"]]) + lens[ll["at"]] / 2) / total
            else:
                k = max(range(len(segs)), key=lambda i: lens[i])
                start = (sum(lens[:k]) + lens[k] / 2) / total
            fracs = [start] + [f for j in range(1, 20) for f in (start - 0.04 * j, start + 0.04 * j) if 0.08 <= f <= 0.92]
            chosen = None
            for f in fracs:
                dist = f * total
                for (a, b), L in zip(segs, lens):
                    if dist <= L or (a, b) == segs[-1]:
                        t = dist / L if L else 0
                        px, py = a[0] + (b[0] - a[0]) * t + ll["dx"], a[1] + (b[1] - a[1]) * t + ll["dy"]
                        break
                    dist -= L
                r = (px - w / 2, py - h / 2, px + w / 2, py + h / 2)
                if chosen is None:
                    chosen = (px, py)
                if not any(r[0] < p[2] + 4 and r[2] + 4 > p[0] and r[1] < p[3] + 4 and r[3] + 4 > p[1]
                           for p in placed + solids):
                    chosen = (px, py)
                    break
            self.pill(chosen[0], chosen[1], ll["text"], ll["color"])
            placed.append(self.fixed_rects[-1])
        cands = []
        for r in range(0, 420, 7):
            for k in range(16):
                a = 2 * math.pi * k / 16
                cands.append((r, math.cos(a), math.sin(a)))
        for c in self.cards:
            px, py = c["push"]
            best = None
            for (r, ux, uy) in cands:
                along = ux * px + uy * py  # 1 = preferred direction
                cost = r * (1.0 + 0.9 * (1 - along))
                if best is not None and cost >= best[0]:
                    continue
                x0, y0 = c["x0"] + ux * r, c["y0"] + uy * r
                if not hit((x0, y0, x0 + c["w"], y0 + c["h"]), c["node"]):
                    best = (cost, x0, y0)
            if best:
                c["x0"], c["y0"] = best[1], best[2]
            placed.append((c["x0"], c["y0"], c["x0"] + c["w"], c["y0"] + c["h"]))
            self._grow([(c["x0"], c["y0"]), (c["x0"] + c["w"], c["y0"] + c["h"])])
            self.overlay.append(self._card_svg(c))

    def _card_svg(self, c):
        x0, y0, w, h, ax, ay, where, color = c["x0"], c["y0"], c["w"], c["h"], c["ax"], c["ay"], c["where"], c["color"]
        tsize, ssize = c["tsize"], c["ssize"]
        lx = min(max(ax, x0 + 10), x0 + w - 10)
        ly = y0 + h if ay > y0 + h else (y0 if ay < y0 else y0 + h / 2)
        if where in ("left", "right"):
            lx = x0 + w if where == "left" else x0
            ly = min(max(ay, y0 + 8), y0 + h - 8)
        out = ['<g>',
               '<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" stroke-width="1.3" stroke-opacity="0.7" '
               'stroke-dasharray="2 3"/>' % (lx, ly, ax, ay, shade(color, 0.4)),
               '<circle cx="%.1f" cy="%.1f" r="3" fill="%s"/>' % (ax, ay, shade(color, 0.5)),
               '<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" rx="10" fill="%s" fill-opacity="0.94" '
               'stroke="%s" stroke-opacity="0.85" stroke-width="1.3" filter="url(#lift)"/>' % (
                   x0, y0, w, h, THEME["card"], color),
               '<rect x="%.1f" y="%.1f" width="4" height="%.1f" rx="2" fill="%s"/>' % (x0 + 7, y0 + 9, h - 18,
                                                                                    shade(color, 0.2))]
        ty = y0 + 10 + tsize
        out.append('<text x="%.1f" y="%.1f" font-family="%s" font-size="%d" font-weight="700" fill="%s">%s</text>' % (
            x0 + 18, ty, FONT, tsize, THEME["text"], esc(c["title"])))
        for s in c["sub"]:
            ty += ssize + 6
            out.append('<text x="%.1f" y="%.1f" font-family="%s" font-size="%s" fill="%s">%s</text>' % (
                x0 + 18, ty, FONT, ssize, shade(color, 0.62), esc(s)))
        out.append("</g>")
        return "".join(out)

    def badge(self, n, num, color):
        x, y = self.P(n.x + n.w * 0.12, n.y + n.dd, n.z + n.h)
        x -= 6
        self.badges.append(
            '<g><circle cx="%.1f" cy="%.1f" r="15" fill="%s" stroke="#fff" stroke-width="2" filter="url(#lift)"/>'
            '<text x="%.1f" y="%.1f" text-anchor="middle" font-family="%s" font-size="15" font-weight="800" '
            'fill="#fff">%s</text></g>' % (x, y, shade(color, -0.15), x, y + 5.5, FONT, esc(num)))
        self._grow([(x - 16, y - 16), (x + 16, y + 16)])
        self.fixed_rects.append((x - 16, y - 16, x + 16, y + 16))

    def note(self, x, y, z, text, color="#94A3B8", size=13, anchor="middle", weight=600):
        """Free text at a grid point (screen-aligned)."""
        px, py = self.P(x, y, z)
        w = text_width(text, size)
        x0 = px - (w / 2 if anchor == "middle" else (w if anchor == "end" else 0))
        self._grow([(x0, py - size), (x0 + w, py + 4)])
        self.overlay.append('<text x="%.1f" y="%.1f" text-anchor="%s" font-family="%s" font-size="%s" '
                            'font-weight="%s" fill="%s">%s</text>' % (px, py, anchor, FONT, size, weight, color,
                                                                     esc(text)))

    def add_legend(self, color, text):
        self.legend.append((color, text))

    # -------------------------------------------------------------- output
    def _sorted_solids(self):
        items = list(self.solids)

        def behind(a, b):  # a must be drawn before b
            ax0, ay0, az0, ax1, ay1, az1 = a[0]
            bx0, by0, bz0, bx1, by1, bz1 = b[0]
            if ax1 <= bx0 + 1e-6 and not (bx1 <= ax0 + 1e-6):
                return True
            if ay1 <= by0 + 1e-6 and not (by1 <= ay0 + 1e-6):
                return True
            if az1 <= bz0 + 1e-6:
                return True
            return False

        out, rest = [], items[:]
        while rest:
            for cand in rest:
                if not any(behind(o, cand) for o in rest if o is not cand):
                    out.append(cand)
                    rest.remove(cand)
                    break
            else:  # cycle: fall back to depth
                rest.sort(key=lambda o: o[0][0] + o[0][1] + o[0][3] + o[0][4])
                out.append(rest.pop(0))
        return [s for _, s in out]

    def svg(self):
        if not getattr(self, '_laid', False):
            self._layout_cards()
            self._laid = True
        pad = 40
        x0, y0, x1, y1 = self.bbox
        head = 0
        if self.title:
            head = 96 if self.subtitle else 66
            if self.tag:
                head += 22
        legend_h = 44 if self.legend else 0
        foot_h = 26 if self.footer else 0
        W = x1 - x0 + 2 * pad
        title_w = max(text_width(self.title, 30, True), text_width(self.subtitle, 15)) + 2 * pad
        W = max(W, title_w, self.min_width or 0)
        H = y1 - y0 + 2 * pad + head + legend_h + foot_h
        ox = -x0 + pad + (W - (x1 - x0 + 2 * pad)) / 2
        oy = -y0 + pad + head
        g = self.u * 2
        defs = [
            '<radialGradient id="bg" cx="0.5" cy="0.35" r="0.85"><stop offset="0" stop-color="%s"/>'
            '<stop offset="1" stop-color="%s"/></radialGradient>' % (THEME["bg1"], THEME["bg0"]),
            '<pattern id="grid" width="%.2f" height="%.2f" patternUnits="userSpaceOnUse" x="%.2f" y="%.2f">'
            '<path d="M0,%.2f L%.2f,0 L%.2f,%.2f L%.2f,%.2f Z" fill="none" stroke="%s" stroke-width="0.6"/></pattern>' % (
                2 * COS * g, g, ox % (2 * COS * g), oy % g, g / 2, COS * g, 2 * COS * g, g / 2, COS * g, g,
                THEME["grid"]),
            '<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="5"/></filter>',
            '<filter id="lift" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="4" '
            'stdDeviation="5" flood-color="#000" flood-opacity="0.55"/></filter>',
            '<radialGradient id="vig" cx="0.5" cy="0.5" r="0.75"><stop offset="0.6" stop-color="#000" stop-opacity="0"/>'
            '<stop offset="1" stop-color="#000" stop-opacity="0.55"/></radialGradient>',
        ] + [v[1] for v in self.grads.values()] + [v[1] for v in self.markers.values()]
        style = ('<style>.flow{stroke-dasharray:9 7;animation:flow 1.4s linear infinite}'
                 '@keyframes flow{to{stroke-dashoffset:-32}}'
                 '@media (prefers-reduced-motion:reduce){.flow{animation:none}}</style>')
        out = ['<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d" role="img" '
               'aria-label="%s">' % (W, H, W, H, esc(self.title + (" — " + self.subtitle if self.subtitle else ""))),
               "<title>%s</title>" % esc(self.title), style, "<defs>%s</defs>" % "".join(defs),
               '<rect width="100%" height="100%" rx="18" fill="url(#bg)"/>',
               '<rect width="100%%" height="100%%" rx="18" fill="url(#grid)" opacity="0.09"/>']
        # title block
        if self.title:
            ty = pad + 4
            if self.tag:
                tw = text_width(self.tag, 11.5, True) + 22
                out.append('<rect x="%d" y="%d" width="%.1f" height="22" rx="11" fill="#6366F1" fill-opacity="0.18" '
                           'stroke="#818CF8" stroke-opacity="0.6"/>' % (pad, ty - 4, tw))
                out.append('<text x="%.1f" y="%d" font-family="%s" font-size="11.5" font-weight="700" '
                           'letter-spacing="1.6" fill="#C7D2FE">%s</text>' % (pad + 11, ty + 11, FONT, esc(self.tag)))
                ty += 30
            out.append('<text x="%d" y="%d" font-family="%s" font-size="30" font-weight="800" fill="%s">%s</text>' % (
                pad, ty + 26, FONT, THEME["text"], esc(self.title)))
            if self.subtitle:
                out.append('<text x="%d" y="%d" font-family="%s" font-size="15" fill="%s">%s</text>' % (
                    pad, ty + 54, FONT, THEME["muted"], esc(self.subtitle)))
        out.append('<g transform="translate(%.1f %.1f)">' % (ox, oy))
        out += self.zones + self.ground_items + self._sorted_solids() + self.overlay + self.badges
        out.append("</g>")
        if self.legend:
            lx, ly = pad, H - pad - foot_h + 6
            for color, text in self.legend:
                out.append('<rect x="%.1f" y="%.1f" width="14" height="14" rx="4" fill="%s"/>' % (lx, ly - 11, color))
                out.append('<text x="%.1f" y="%.1f" font-family="%s" font-size="13" fill="%s">%s</text>' % (
                    lx + 21, ly, FONT, "#CBD5E1", esc(text)))
                lx += 21 + text_width(text, 13) + 26
        if self.footer:
            out.append('<text x="%d" y="%d" text-anchor="end" font-family="%s" font-size="11.5" fill="#64748B">%s'
                       '</text>' % (W - pad, H - 18, FONT, esc(self.footer)))
        out.append('<rect width="100%" height="100%" rx="18" fill="url(#vig)" opacity="0.5" pointer-events="none"/>')
        out.append("</svg>")
        return "\n".join(out)

    def save(self, path):
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(self.svg())
        return path


def export_png(svg_path, png_path=None, scale=2):
    """Render an SVG to PNG with a headless Chromium browser (Edge or Chrome)."""
    import re
    png_path = png_path or os.path.splitext(svg_path)[0] + ".png"
    with open(svg_path, encoding="utf-8") as f:
        m = re.search(r'width="(\d+)" height="(\d+)"', f.read())
    w, h = int(m.group(1)), int(m.group(2))
    import tempfile
    profile = tempfile.mkdtemp(prefix="isodiagram-")
    for exe in (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                r"C:\Program Files\Google\Chrome\Application\chrome.exe"):
        if os.path.exists(exe):
            subprocess.run([exe, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
                            "--user-data-dir=%s" % profile,
                            "--force-device-scale-factor=%s" % scale, "--window-size=%d,%d" % (w, h),
                            "--default-background-color=00000000",
                            "--screenshot=%s" % os.path.abspath(png_path),
                            "file:///" + os.path.abspath(svg_path).replace("\\", "/")],
                           check=True, capture_output=True, timeout=120)
            if not os.path.exists(png_path):
                raise RuntimeError("the browser wrote no PNG for %s" % svg_path)
            return png_path
    raise RuntimeError("no Edge or Chrome found")


# ---------------------------------------------------------------- Senic release pipeline
def release_pipeline(product, color, images, jenkins_steps, deploy=True, health="/health", alt=None, note=None,
                     tag=None):
    """GitHub → Jenkins → Harbor → (approve → Portainer → health). Blocks are staggered so the row reads left to right."""
    GH, JK, HB, AP, PT, OK = "#94A3B8", "#EF4444", "#22C55E", "#F59E0B", "#0EA5E9", "#10B981"
    sub = ("main → Jenkins → Harbor → อนุมัติ → Portainer → ตรวจ %s" % health) if deploy else \
        "main → Jenkins → Harbor · pipeline นี้ publish อย่างเดียว ไม่ deploy"
    d = Diagram("%s — เส้นทาง Release" % product, sub, tag=tag or "RELEASE PIPELINE")
    step = 0
    pos = []

    def nxt(i):
        return 5.6 * i, -2.8 * i

    x, y = nxt(0)
    d.zone(x - 0.8, y - 0.8, 4.4, 5.0, "SOURCE", color=GH)
    gh = d.block(x, y, 2.8, 2.8, 1.0, color=GH, icon="branch", title="GitHub", sub=["push / merge เข้า main" if deploy else "commit บน main"], step=1)
    x, y = nxt(1)
    d.zone(x - 0.8, y - 0.8, 4.4, 5.0, "CI", color=JK)
    jk = d.block(x, y, 2.8, 2.8, 1.8, color=JK, style="server", icon="gear", title="Jenkins",
                 sub=jenkins_steps, step=2)
    x, y = nxt(2)
    d.zone(x - 0.8, y - 0.8, 4.4, 5.0, "REGISTRY", color=HB)
    hb = d.block(x, y, 2.8, 2.8, 1.2, color=HB, icon="container", title="Harbor",
                 sub=images + ["tag sha-<12> · ไม่ทับ tag เดิม"], step=3, label="below")
    d.link(gh.port("e"), jk.port("w"), color=GH, route="yx", dashed=not deploy)
    d.link(jk.port("e"), hb.port("w"), color=JK, route="yx")
    if deploy:
        x, y = nxt(3)
        d.zone(x - 0.8, y - 0.8, 4.4, 5.0, "APPROVE", color=AP)
        ap = d.block(x, y, 2.8, 2.8, 0.9, color=AP, icon="user", title="อนุมัติ (manual)",
                     sub=["SENIC_DEPLOY_APPROVERS", "รอได้ไม่เกิน 4 ชม."], step=4)
        x, y = nxt(4)
        d.zone(x - 0.8, y - 0.8, 9.6, 5.0, "PRODUCTION · PORTAINER", color=PT)
        pt = d.block(x, y, 2.8, 2.8, 1.5, color=PT, style="server", icon="rocket", title="Portainer stack",
                     sub=["ตั้ง IMAGE_TAG · redeploy", "pg_dump ก่อน deploy"], step=5, label="below")
        ok = d.block(x + 5.0, y + 0.4, 2.0, 2.0, 0.8, color=OK, icon="shield", title="health check",
                     sub=["%s ตอบเวอร์ชันใหม่" % health], step=6)
        d.link(hb.port("e"), ap.port("w"), color=HB, route="yx")
        d.link(ap.port("e"), pt.port("w"), color=AP, route="yx")
        d.link(pt.port("e"), ok.port("w"), color=PT)
    else:
        x, y = nxt(3)
        d.zone(x - 0.8, y - 0.8, 4.4, 5.0, "OPERATOR", color=PT)
        op = d.block(x, y, 2.8, 2.8, 1.0, color=PT, icon="user", title="ผู้ดูแลระบบ",
                     sub=["ตั้ง IMAGE_TAG ใน Portainer เอง"], step=4)
        d.link(hb.port("e"), op.port("w"), color=PT, route="yx", dashed=True)
    if alt:
        d.add_legend("#475569", alt)
    if note:
        d.add_legend("#475569", note)
    return d
