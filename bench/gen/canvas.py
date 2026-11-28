"""A tiny page model in millimetres (origin top-left) with a vector PDF writer and a raster writer.

Text is laid out here, not by the imaging library: a string's width is the sum of its glyphs' advance
widths read from the font file (no kerning, as a PDF viewer shows a plain Tj string), and the raster
writer places each glyph itself. Pillow only turns one glyph outline at a time into pixels, through
the FreeType its wheel bundles; the PNG is written by png.py."""
import io, math, os, struct
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from png import png_bytes

PT = 72 / 25.4
HERE = os.path.dirname(os.path.abspath(__file__))
# The digits drawn into PNG files: Liberation Sans Regular 2.1.5 (SIL OFL 1.1, bench/gen/fonts/), whose
# advance widths match Helvetica's, the font the PDFs name. BENCH_FONT chooses another TrueType file;
# the corpus it builds is then a different one.
FONT_PATH = os.environ.get("BENCH_FONT") or os.path.join(HERE, "fonts", "LiberationSans-Regular.ttf")
_fonts = {}


def font(px):
    px = max(1, int(round(px)))
    if px not in _fonts:
        _fonts[px] = ImageFont.truetype(FONT_PATH, px, layout_engine=ImageFont.Layout.BASIC)
    return _fonts[px]


def _font_metrics(path):
    """(unitsPerEm, {code point: advance width}) from a TrueType file's head, hhea, hmtx and cmap tables."""
    d = open(path, "rb").read()
    base = 0
    if d[:4] == b"ttcf":  # a collection: its first font
        base = struct.unpack(">I", d[12:16])[0]
    tables = {}
    for i in range(struct.unpack(">H", d[base + 4:base + 6])[0]):
        tag, _, off, ln = struct.unpack(">4sIII", d[base + 12 + 16 * i:base + 28 + 16 * i])
        tables[tag] = (off, ln)
    upem = struct.unpack(">H", d[tables[b"head"][0] + 18:tables[b"head"][0] + 20])[0]
    nh = struct.unpack(">H", d[tables[b"hhea"][0] + 34:tables[b"hhea"][0] + 36])[0]
    hm = tables[b"hmtx"][0]
    adv = [struct.unpack(">H", d[hm + 4 * i:hm + 4 * i + 2])[0] for i in range(nh)]
    cm = tables[b"cmap"][0]
    sub = None
    for i in range(struct.unpack(">H", d[cm + 2:cm + 4])[0]):
        plat, enc, off = struct.unpack(">HHI", d[cm + 4 + 8 * i:cm + 12 + 8 * i])
        if (plat, enc) in ((3, 1), (0, 3)) and struct.unpack(">H", d[cm + off:cm + off + 2])[0] == 4:
            sub = cm + off
            break
    if sub is None:
        raise ValueError("%s: no Unicode BMP character map (cmap format 4)" % path)
    n = struct.unpack(">H", d[sub + 6:sub + 8])[0] // 2
    u16 = lambda at, k: struct.unpack(">%dH" % k, d[at:at + 2 * k])
    end, start = u16(sub + 14, n), u16(sub + 16 + 2 * n, n)
    delta, ro_at = u16(sub + 16 + 4 * n, n), sub + 16 + 6 * n
    ro = u16(ro_at, n)
    widths = {}
    for s in range(n):
        for c in range(start[s], min(end[s], 0xFFFE) + 1):
            if ro[s] == 0:
                g = (c + delta[s]) & 0xFFFF
            else:
                g = u16(ro_at + 2 * s + ro[s] + 2 * (c - start[s]), 1)[0]
                g = (g + delta[s]) & 0xFFFF if g else 0
            if g:
                widths[c] = adv[min(g, nh - 1)]
    return upem, widths


_UPEM, _ADV = _font_metrics(FONT_PATH)


def advances_em(s):
    """each character's advance width, in em"""
    return [_ADV[ord(ch)] / _UPEM for ch in s]


def text_width_em(s):
    return sum(_ADV[ord(ch)] for ch in s) / _UPEM


def rgb_of(c):
    k = c[0]
    if k == "rgb":
        return c[1:4]
    if k == "cmyk":
        C, M, Y, K = c[1:5]
        return ((1 - C) * (1 - K), (1 - M) * (1 - K), (1 - Y) * (1 - K))
    if k == "spot":
        C, M, Y, K = [v * c[3] for v in c[2]]
        return ((1 - C) * (1 - K), (1 - M) * (1 - K), (1 - Y) * (1 - K))
    raise ValueError(c)


BLACK = ("rgb", 0, 0, 0)
WHITE = ("rgb", 1, 1, 1)


class Page:
    def __init__(self, w, h, bg=None, trim=None, bleed=None):
        self.w, self.h = w, h
        self.ops = []
        self.trim, self.bleed = trim, bleed
        if bg:
            self.rect(0, 0, w, h, bg)

    def rect(self, x, y, w, h, color):
        if w > 0 and h > 0:
            self.ops.append(("rect", x, y, w, h, color))

    def text(self, x, y, size, s, color=BLACK, anchor="m", rot=0):
        self.ops.append(("text", x, y, size, s, color, anchor, rot))

    def line(self, x1, y1, x2, y2, width, color, dash=None):
        self.ops.append(("line", x1, y1, x2, y2, width, color, dash))

    def image(self, png_bytes, x, y, w, h):
        self.ops.append(("image", png_bytes, x, y, w, h))

    # ---------- PDF ----------
    def pdf(self):
        H = self.h * PT
        objs = []

        def add(b):
            objs.append(b)
            return len(objs)

        spots, images = {}, []
        c = []

        def fill(col, stroke=False):
            k = col[0]
            if k == "rgb":
                return "%.4f %.4f %.4f %s" % (col[1], col[2], col[3], "RG" if stroke else "rg")
            if k == "cmyk":
                return "%.4f %.4f %.4f %.4f %s" % (col[1], col[2], col[3], col[4], "K" if stroke else "k")
            name = col[1]
            if name not in spots:
                spots[name] = (len(spots), col[2])
            n = spots[name][0]
            return "/CS%d %s %.4f %s" % (n, "CS" if stroke else "cs", col[3], "SCN" if stroke else "scn")

        for op in self.ops:
            if op[0] == "rect":
                _, x, y, w, h, col = op
                c.append("%s %.4f %.4f %.4f %.4f re f" % (fill(col), x * PT, H - (y + h) * PT, w * PT, h * PT))
            elif op[0] == "text":
                _, x, y, size, s, col, anchor, rot = op
                wem = text_width_em(s) * size
                dx = {"l": 0, "m": -wem / 2, "r": -wem}[anchor]
                a = math.radians(rot)
                ca, sa = math.cos(a), math.sin(a)
                # rotation is clockwise on the page (y down) => counter-clockwise in PDF? keep page-clockwise
                px, py = x + dx * math.cos(a), y + dx * math.sin(a)
                esc = s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
                c.append("BT %s /F1 %.4f Tf %.5f %.5f %.5f %.5f %.4f %.4f Tm (%s) Tj ET" % (fill(col), size * PT, ca, -sa, sa, ca, px * PT, H - py * PT, esc))
            elif op[0] == "line":
                _, x1, y1, x2, y2, w, col, dash = op
                d = "[%s] 0 d" % " ".join("%.3f" % (v * PT) for v in dash) if dash else "[] 0 d"
                c.append("%s %.4f w %s %.4f %.4f m %.4f %.4f l S" % (fill(col, True), w * PT, d, x1 * PT, H - y1 * PT, x2 * PT, H - y2 * PT))
            elif op[0] == "image":
                _, png, x, y, w, h = op
                images.append(png)
                c.append("q %.4f 0 0 %.4f %.4f %.4f cm /Im%d Do Q" % (w * PT, h * PT, x * PT, H - (y + h) * PT, len(images) - 1))
        # Streams are not compressed here: Python's zlib is whichever library the interpreter was built
        # against (zlib, Apple's, zlib-ng) and they deflate the same bytes differently.
        content = "\n".join(c).encode("latin-1")
        # objects: 1 catalog, 2 pages, 3 page, 4 content, 5 font, then spots/images
        cat = add(b"<< /Type /Catalog /Pages 2 0 R >>")
        add(None)
        add(None)
        cont = add(b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream")
        fnt = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
        cs_refs = []
        for name, (n, cmyk) in sorted(spots.items(), key=lambda kv: kv[1][0]):
            o = add(("[/Separation /%s /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [%s] /N 1 >>]" % (name, " ".join("%.3f" % v for v in cmyk))).encode())
            cs_refs.append("/CS%d %d 0 R" % (n, o))
        im_refs = []
        for i, png in enumerate(images):
            # the PNG's own deflate stream (png.py), undone by the PNG predictor
            w, h, comps, idat = _png_stream(png)
            o = add(b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /%s /BitsPerComponent 8 /Filter /FlateDecode"
                    b" /DecodeParms << /Predictor 15 /Colors %d /BitsPerComponent 8 /Columns %d >> /Length %d >>\nstream\n"
                    % (w, h, b"DeviceGray" if comps == 1 else b"DeviceRGB", comps, w, len(idat)) + idat + b"\nendstream")
            im_refs.append("/Im%d %d 0 R" % (i, o))
        res = "<< /Font << /F1 %d 0 R >>" % fnt
        if cs_refs:
            res += " /ColorSpace << %s >>" % " ".join(cs_refs)
        if im_refs:
            res += " /XObject << %s >>" % " ".join(im_refs)
        res += " >>"
        box = lambda b: "[%.4f %.4f %.4f %.4f]" % (b[0] * PT, H - b[3] * PT, b[2] * PT, H - b[1] * PT)
        extra = ""
        if self.trim:
            extra += " /TrimBox %s" % box(self.trim)
        if self.bleed:
            extra += " /BleedBox %s" % box(self.bleed)
        objs[1] = b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>"
        objs[2] = ("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.4f %.4f]%s /Resources %s /Contents %d 0 R >>" % (self.w * PT, H, extra, res, cont)).encode()
        out = io.BytesIO()
        out.write(b"%PDF-1.6\n%\xe2\xe3\xcf\xd3\n")
        offs = []
        for i, o in enumerate(objs):
            offs.append(out.tell())
            out.write(b"%d 0 obj\n" % (i + 1) + o + b"\nendobj\n")
        x = out.tell()
        out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1))
        for o in offs:
            out.write(b"%010d 00000 n \n" % o)
        out.write(b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, x))
        return out.getvalue()

    # ---------- raster (linear-light-free: sRGB values blended directly, like a RIP would) ----------
    def raster(self, dpi):
        s = dpi / 25.4
        W, Hh = int(round(self.w * s)), int(round(self.h * s))
        img = np.ones((Hh, W, 3), dtype=np.float32)
        for op in self.ops:
            if op[0] == "rect":
                _, x, y, w, h, col = op
                _blend_rect(img, x * s, y * s, (x + w) * s, (y + h) * s, np.array(rgb_of(col), dtype=np.float32))
            elif op[0] == "text":
                _, x, y, size, st, col, anchor, rot = op
                f = font(size * s)
                px = size * s
                pens, pen = [], 0.0
                for adv in advances_em(st):
                    pens.append(pen)
                    pen += adv * px
                wpx = pen
                pad = int(math.ceil(px)) + 2  # room for a glyph that reaches left of its origin or past its advance
                base = 2 * pad
                m = Image.new("L", (int(math.ceil(wpx)) + 2 * pad, 3 * pad), 0)
                d = ImageDraw.Draw(m)
                for ch, p in zip(st, pens):
                    d.text((pad + int(round(p)), base), ch, font=f, fill=255, anchor="ls")
                ox = {"l": 0, "m": -wpx / 2, "r": -wpx}[anchor]
                arr = np.asarray(m, dtype=np.float32) / 255
                # the anchor point (on the baseline) in mask coordinates
                ax, ay = pad - ox, base
                if rot % 360 == 90:
                    arr = np.rot90(arr, -1)
                    ax, ay = m.height - ay, ax
                elif rot % 360 == 270:
                    arr = np.rot90(arr, 1)
                    ax, ay = ay, m.width - ax
                elif rot % 360 == 180:
                    arr = np.rot90(arr, 2)
                    ax, ay = m.width - ax, m.height - ay
                _blend_mask(img, arr, int(round(x * s - ax)), int(round(y * s - ay)), np.array(rgb_of(col), dtype=np.float32))
            elif op[0] == "line":
                _, x1, y1, x2, y2, w, col, dash = op
                m = Image.new("L", (W, Hh), 0)
                d = ImageDraw.Draw(m)
                segs = [((x1, y1), (x2, y2))]
                if dash:
                    L = math.hypot(x2 - x1, y2 - y1)
                    ux, uy = (x2 - x1) / L, (y2 - y1) / L
                    segs, t, on = [], 0.0, True
                    k = 0
                    while t < L:
                        dl = dash[k % len(dash)]
                        if on:
                            t2 = min(L, t + dl)
                            segs.append(((x1 + ux * t, y1 + uy * t), (x1 + ux * t2, y1 + uy * t2)))
                        t += dl
                        on = not on
                        k += 1
                for a, b in segs:
                    d.line([(a[0] * s, a[1] * s), (b[0] * s, b[1] * s)], fill=255, width=max(1, int(round(w * s))))
                _blend_mask(img, np.asarray(m, dtype=np.float32) / 255, 0, 0, np.array(rgb_of(col), dtype=np.float32))
            elif op[0] == "image":
                _, png, x, y, w, h = op
                im = Image.open(io.BytesIO(png)).convert("RGB").resize((max(1, int(round(w * s))), max(1, int(round(h * s)))), Image.LANCZOS)
                a = np.asarray(im, dtype=np.float32) / 255
                x0, y0 = int(round(x * s)), int(round(y * s))
                hh, ww = a.shape[:2]
                img[y0:y0 + hh, x0:x0 + ww] = a[: max(0, Hh - y0), : max(0, W - x0)]
        return img


def _blend_rect(img, x0, y0, x1, y1, col):
    H, W = img.shape[:2]
    x0, x1 = max(0.0, x0), min(float(W), x1)
    y0, y1 = max(0.0, y0), min(float(H), y1)
    if x1 <= x0 or y1 <= y0:
        return
    c0, c1 = int(math.floor(x0)), int(math.ceil(x1))
    r0, r1 = int(math.floor(y0)), int(math.ceil(y1))
    cx = np.ones(c1 - c0, dtype=np.float32)
    cx[0] = min(1.0, c0 + 1 - x0) if c1 - c0 > 1 else x1 - x0
    if c1 - c0 > 1:
        cx[-1] = x1 - (c1 - 1)
    cy = np.ones(r1 - r0, dtype=np.float32)
    cy[0] = min(1.0, r0 + 1 - y0) if r1 - r0 > 1 else y1 - y0
    if r1 - r0 > 1:
        cy[-1] = y1 - (r1 - 1)
    a = np.outer(cy, cx)[:, :, None]
    img[r0:r1, c0:c1] = img[r0:r1, c0:c1] * (1 - a) + col * a


def _blend_mask(img, m, ox, oy, col):
    H, W = img.shape[:2]
    h, w = m.shape
    x0, y0 = max(0, ox), max(0, oy)
    x1, y1 = min(W, ox + w), min(H, oy + h)
    if x1 <= x0 or y1 <= y0:
        return
    a = m[y0 - oy:y1 - oy, x0 - ox:x1 - ox][:, :, None]
    img[y0:y1, x0:x1] = img[y0:y1, x0:x1] * (1 - a) + col * a


def save_png(img, path, dpi=None, gray=False):
    """img: floats 0..1 (rounded to 8 bits here) or uint8, (h, w, 3) or (h, w). Written by png.py, not by
    Pillow: see there."""
    a = img if img.dtype == np.uint8 else np.clip(img * 255 + 0.5, 0, 255).astype(np.uint8)
    if gray and a.ndim == 3:
        a = a[:, :, 0]
    open(path, "wb").write(png_bytes(a, dpi))


def _png_stream(png):
    """(width, height, components, the concatenated IDAT data) of an 8-bit grey or RGB PNG"""
    if png[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    at, idat, head = 8, [], None
    while at < len(png):
        n, kind = struct.unpack(">I4s", png[at:at + 8])
        if kind == b"IHDR":
            head = struct.unpack(">IIBBBBB", png[at + 8:at + 21])
        elif kind == b"IDAT":
            idat.append(png[at + 8:at + 8 + n])
        at += 12 + n
    w, h, depth, colour, _, _, interlace = head
    if depth != 8 or colour not in (0, 2) or interlace:
        raise ValueError("only 8-bit grey or RGB, non-interlaced PNGs can be placed")
    return w, h, 1 if colour == 0 else 3, b"".join(idat)
