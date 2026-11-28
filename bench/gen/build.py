"""Builds the synthetic barcode corpus with ground truth.

python3 -I bench/gen/build.py  -> bench/corpus/files/*, bench/corpus/manifest.json
Ground truth per code: format, data, where it is, and for each rule the expected verdict:
"flag" (the check should say something is wrong), "ok" (it should not), "any" (borderline: either
is acceptable). Rules: found, checkDigit, size, barHeight, quiet, colour, symbology, placement,
hri, grade (reference ISO/IEC 15416 letter for linear codes where computed)."""
import io, json, math, os, random, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import numpy as np
from PIL import Image
from scipy import ndimage

import symbols as S
from canvas import Page, BLACK, WHITE, save_png, rgb_of, text_width_em
from grade import grade_symbol, chars_for, srgb_to_lin

ROOT = os.path.dirname(HERE)
OUT = os.environ.get("BENCH_OUT") or os.path.join(ROOT, "corpus")  # BENCH_OUT: write somewhere else (to compare with the committed corpus)
FILES = os.path.join(OUT, "files")
os.makedirs(FILES, exist_ok=True)

EAN_X = 0.33
RULES = ["found", "checkDigit", "size", "barHeight", "quiet", "colour", "symbology", "placement", "hri", "grade"]
items = []
bwip_jobs = {}


# ---------------------------------------------------------------- symbols

def bw(key, bcid, text, opts=None):
    bwip_jobs[key] = {"key": key, "bcid": bcid, "text": text, "opts": opts or {}}
    return key


def itf_hri(g):
    """an ITF-14's digits as printed under it: 1 95 01101 21457 0"""
    return "%s %s %s %s %s" % (g[0], g[1:3], g[3:8], g[8:13], g[13])


def gtin_hri(fmt, data):
    if fmt == "EAN13":
        return [data[0], data[1:7], data[7:]]
    if fmt == "UPCA":
        return [data[0], data[1:6], data[6:11], data[11]]
    if fmt == "EAN8":
        return [data[:4], data[4:]]
    if fmt == "UPCE":
        return [data[0], data[1:7], data[7]]
    return [data]


# zxing format names and the text it returns
def zx_text(fmt, data):
    return data


class Code:
    """One code: symbol geometry + how it's drawn."""

    def __init__(self, fmt, data, sym, X, bar_h=None, guard_ext=None, hri="auto", gs1=False, bar=BLACK, bearer=None, ratio=None,
                 text=None, human=None):
        self.fmt, self.data, self.sym, self.X = fmt, data, sym, X
        self.bar_h, self.guard_ext = bar_h, guard_ext
        self.hri = hri  # "auto" | None | list of strings (override) | str
        self.gs1, self.bar, self.bearer = gs1, bar, bearer
        self.text = text if text is not None else data  # what a reader returns
        self.human = human  # HRI string for non-EAN codes

    @property
    def quiet(self):
        return self.sym["quiet"]


def ean_code(fmt, data, mag=1.0, trunc=1.0, **kw):
    X = EAN_X * mag
    sym = S.eanupc(fmt, data)
    nominal = 22.85 if fmt != "EAN8" else 18.23
    return Code(fmt, data, sym, X, bar_h=nominal * mag * trunc, guard_ext=5 * X, **kw)


def draw(page, c, x, y, rot=0, bg=None, bg_pad=None):
    """Draw code c with the top-left of its bars' box at (x, y) (rot 0) or the top-left of the
    rotated bars' box (rot 90). Returns the bars box on the page (x0, y0, x1, y1) and the full box."""
    X = c.X
    prims = []  # local: ("r", x, y, w, h, col) / ("t", x, y, size, s, anchor)
    if c.sym["kind"] == "linear":
        H = c.bar_h
        for bx, bwid, ext in c.sym["bars"]:
            prims.append(("r", bx * X, 0, bwid * X, H + (c.guard_ext if ext and c.guard_ext else 0), c.bar))
        W = c.sym["width"] * X
        bars_box = (0, 0, W, H)
        if c.bearer:
            t = 4.8 if c.bearer == "frame" else 4.8  # GS1: bearer bar 4.8 mm nominal (min 2X)
            t = max(2 * X, min(t, 5 * X))
            qz = 10 * X
            if c.bearer == "frame":
                prims += [("r", -qz - t, -t, W + 2 * qz + 2 * t, t, c.bar), ("r", -qz - t, H, W + 2 * qz + 2 * t, t, c.bar),
                          ("r", -qz - t, 0, t, H, c.bar), ("r", W + qz, 0, t, H, c.bar)]
            else:
                prims += [("r", -qz, -t, W + 2 * qz, t, c.bar), ("r", -qz, H, W + 2 * qz, t, c.bar)]
        hri = c.hri
        if hri == "auto":
            hri = gtin_hri(c.fmt, c.data) if c.fmt in ("EAN13", "UPCA", "EAN8", "UPCE") else (c.human or c.data)
        if hri:
            ean = c.fmt in ("EAN13", "UPCA", "EAN8", "UPCE")
            cap = 8 * X if ean else max(2.0, 6 * X)
            size = cap / 0.718
            base = H + (0.6 * X if ean else max(1.0, 2 * X)) + cap + (c.bearer and 4.8 or 0)
            if c.fmt in ("EAN13", "UPCA", "EAN8", "UPCE") and isinstance(hri, list):
                parts = hri
                if c.fmt == "EAN13":
                    prims.append(("t", -1.5 * X, base, size, parts[0], "r"))
                    prims.append(("t", (3 + 21) * X, base, size, parts[1], "m"))
                    prims.append(("t", (50 + 21) * X, base, size, parts[2], "m"))
                elif c.fmt == "UPCA":
                    prims.append(("t", -1.5 * X, base, size * 0.7, parts[0], "r"))
                    prims.append(("t", (10 + 17.5) * X, base, size, parts[1], "m"))
                    prims.append(("t", (50 + 17.5) * X, base, size, parts[2], "m"))
                    prims.append(("t", (95 + 1.5) * X, base, size * 0.7, parts[3], "l"))
                elif c.fmt == "EAN8":
                    prims.append(("t", (3 + 14) * X, base, size, parts[0], "m"))
                    prims.append(("t", (36 + 14) * X, base, size, parts[1], "m"))
                elif c.fmt == "UPCE":
                    prims.append(("t", -1.5 * X, base, size * 0.7, parts[0], "r"))
                    prims.append(("t", (3 + 21) * X, base, size, parts[1], "m"))
                    prims.append(("t", (51 + 1.5) * X, base, size * 0.7, parts[2], "l"))
            else:
                s = hri if isinstance(hri, str) else " ".join(hri)
                prims.append(("t", W / 2, base, size, s, "m"))
    else:
        g = c.sym["grid"]
        rows, cols = g.shape
        rh = c.sym.get("row_heights") or [1] * rows
        ry = [sum(rh[:i]) for i in range(rows + 1)]
        for r in range(rows):
            cc = 0
            while cc < cols:
                if g[r, cc]:
                    e = cc
                    while e < cols and g[r, e]:
                        e += 1
                    prims.append(("r", cc * X, ry[r] * X, (e - cc) * X, rh[r] * X, c.bar))
                    cc = e
                else:
                    cc += 1
        bars_box = (0, 0, cols * X, ry[-1] * X)
        if c.human:
            size = max(2.0, 2.2) / 0.718
            prims.append(("t", cols * X / 2, ry[-1] * X + 1.0 + 2.2, size, c.human, "m"))

    # bounding box of prims (local)
    def pbox(p):
        if p[0] == "r":
            return (p[1], p[2], p[1] + p[3], p[2] + p[4])
        _, tx, ty, size, s, anchor = p
        w = text_width_em(s) * size
        x0 = tx - {"l": 0, "m": w / 2, "r": w}[anchor]
        return (x0, ty - 0.72 * size, x0 + w, ty + 0.2 * size)

    boxes = [pbox(p) for p in prims]
    fx0, fy0 = min(b[0] for b in boxes), min(b[1] for b in boxes)
    fx1, fy1 = max(b[2] for b in boxes), max(b[3] for b in boxes)

    def T(px, py):
        if rot == 0:
            return x + px, y + py
        # rot 90 clockwise around local origin: (px, py) -> (-py, px); then shift so the bars box's
        # rotated top-left lands at (x, y)
        bx0, by0, bx1, by1 = bars_box
        return x + (by1 - py), y + (px - bx0)

    def Tbox(b):
        a = T(b[0], b[1])
        d = T(b[2], b[3])
        return (min(a[0], d[0]), min(a[1], d[1]), max(a[0], d[0]), max(a[1], d[1]))

    if bg is not None:
        pad = bg_pad if bg_pad is not None else 2.0
        qx = c.quiet[0] * X + pad, c.quiet[1] * X + pad
        bb = Tbox((fx0 - qx[0], fy0 - pad, fx1 + qx[1], fy1 + pad))
        page.rect(bb[0], bb[1], bb[2] - bb[0], bb[3] - bb[1], bg)
    for p in prims:
        if p[0] == "r":
            b = Tbox((p[1], p[2], p[1] + p[3], p[2] + p[4]))
            page.rect(b[0], b[1], b[2] - b[0], b[3] - b[1], p[5])
        else:
            _, tx, ty, size, s, anchor = p
            px, py = T(tx, ty)
            page.text(px, py, size, s, c.bar, anchor, rot)
    return Tbox(bars_box), Tbox((fx0, fy0, fx1, fy1))


# ---------------------------------------------------------------- truth helpers

def lin(v):
    return float(srgb_to_lin(v))


def colour_truth(bar, space):
    rb, rs = lin(rgb_of(bar)[0]), lin(rgb_of(space)[0])
    sc = rs - rb
    if rb > rs:
        return "flag", sc
    if sc < 0.40 or rb > 0.5 * rs:
        return "flag", sc
    if sc < 0.55:
        return "any", sc
    return "ok", sc


def size_truth(fmt, X, gs1=False):
    if fmt in ("EAN13", "UPCA", "EAN8", "UPCE"):
        m = X / EAN_X
        return "flag" if m < 0.795 or m > 2.005 else ("any" if m < 0.905 else "ok")
    if fmt in ("ITF14", "GS1-128"):
        return "flag" if X < 0.495 - 0.003 or X > 1.016 + 0.003 else "ok"
    if fmt in ("GS1DM", "GS1QR"):
        return "flag" if X < 0.396 - 0.003 or X > 0.99 + 0.003 else "ok"
    if fmt.startswith("DataBar"):
        return "flag" if X < 0.264 - 0.003 or X > 0.66 + 0.003 else "ok"
    return "ok"


def quiet_truth(have, need):
    if have < need - 1.0:
        return "flag"
    if have < need:
        return "any"
    return "ok"


def new_item(iid, category, desc):
    it = {"id": iid, "category": category, "desc": desc, "files": [], "codes": []}
    items.append(it)
    return it


def add_code(it, page, c, box, expect, zfmt, gs1=False, extra=None, text=None):
    W, H = page.w, page.h
    e = {r: "ok" for r in RULES if r not in ("grade",)}
    e["found"] = "flag"  # "flag" = it should be found
    e.update(expect)
    d = {
        "format": zfmt, "text": text if text is not None else c.text, "gs1": gs1,
        "bbox": [round(box[0] / W, 5), round(box[1] / H, 5), round(box[2] / W, 5), round(box[3] / H, 5)],
        "x_mm": round(c.X, 4), "expect": e,
    }
    if extra:
        d.update(extra)
    it["codes"].append(d)
    return d


def write(it, page, kinds=("pdf",), dpi_list=(), name=None, gray=False):
    """kinds: pdf, png (with dpi), pngnodpi"""
    base = name or it["id"]
    for k in kinds:
        if k == "pdf":
            p = os.path.join(FILES, base + ".pdf")
            open(p, "wb").write(page.pdf())
            it["files"].append({"file": "files/" + base + ".pdf", "mime": "application/pdf", "sized": True})
    for dpi, embed in dpi_list:
        img = page.raster(dpi)
        suffix = "%d" % dpi if embed else "%dnodpi" % dpi
        p = os.path.join(FILES, "%s-%s.png" % (base, suffix))
        save_png(img, p, dpi=dpi if embed else None, gray=gray)
        it["files"].append({"file": "files/%s-%s.png" % (base, suffix), "mime": "image/png", "sized": bool(embed), "dpi": dpi if embed else None})


def simple_page(c, margin=20.0, bg=WHITE, code_bg=None, extra_h=0.0):
    """a page with one code and enough margin (placement ok)."""
    # estimate the full box by drawing on a scratch page
    scratch = Page(1000, 1000)
    bars, full = draw(scratch, c, 100, 100)
    qz = c.quiet[0] * c.X, c.quiet[1] * c.X
    left = max(margin, (100 - full[0]) + 14, qz[0] + 14)
    w = left + (full[2] - 100) + max(margin, qz[1] + 14)
    h = margin + (full[3] - 100) + margin + extra_h
    top = margin + (100 - full[1])
    page = Page(w, h, bg=bg)
    bars, full = draw(page, c, left, top, bg=code_bg)
    return page, bars, full


# ---------------------------------------------------------------- reference grade on a raster

APERTURE = {"EAN13": 0.150, "UPCA": 0.150, "EAN8": 0.150, "UPCE": 0.150, "Code128": 0.250}


def ref_grade_from_png(path, c, bars_mm, dpi, fmt_key):
    im = Image.open(path).convert("RGB")
    a = np.asarray(im, dtype=np.float64) / 255
    R = srgb_to_lin(a[:, :, 0])
    s = dpi / 25.4
    x0, y0, x1, y1 = [v * s for v in bars_mm]
    expected = S.elements_of(c.sym)
    chars = chars_for(fmt_key, len(expected))
    return grade_symbol(R, (x0, y0, x1, y1), c.X * s, expected, chars, c.quiet, APERTURE[fmt_key] * s)


# ---------------------------------------------------------------- the corpus

# No number here is a product's: every GTIN, SSCC and ITF-14 is built on a GS1 Company Prefix that GS1
# uses for its own documentation examples. GTIN-13s, GTIN-14s and the SSCC on 9501101 (GS1 Global
# Office, the GS1 General Specifications' examples), GTIN-12s on 0614141 (the U.P.C. Company Prefix
# GS1 US writes its examples with), GTIN-8s on GS1-8 Prefix 950 (GS1 Global Office). None of them is a
# sample number or in a restricted, demonstration or unissued range, so the grader raises no finding
# about the number itself. UPC-E cannot be built on those prefixes (it needs number system 0 or 1 and
# a company prefix ending in zeros); its three are plain digit sequences. See "Provenance and rights"
# in bench/DATASET.md.
GTIN13 = [S.with_cd("950110110001"), S.with_cd("950110121457"), S.with_cd("950110167895"), S.with_cd("950110136902"), S.with_cd("950110148273")]
UPCA = [S.with_cd("61414100003"), S.with_cd("61414187654"), S.with_cd("61414123456"), S.with_cd("61414199999")]
EAN8 = [S.with_cd("9500123"), S.with_cd("9501234"), S.with_cd("9505678")]
ITF14 = S.with_cd("1950110121457")  # GTIN-14: indicator 1 before GTIN13[1]
SSCC = S.with_cd("39501101530000001")  # extension digit 3, GS1 Company Prefix 9501101, serial reference 530000001
UPCE6 = [("0", "123456"), ("0", "654321"), ("1", "234563")]


def upce_data(ns, six):
    return ns + six + S.gs1cd(S.upce_expand(ns, six))


MAGS = [0.60, 0.70, 0.75, 0.80, 0.85, 0.90, 1.00, 1.20, 1.50, 1.80, 2.00, 2.10]


def cat_sizes():
    fmts = [("EAN13", GTIN13[0]), ("UPCA", UPCA[0]), ("EAN8", EAN8[0]), ("UPCE", upce_data(*UPCE6[0]))]
    for fmt, data in fmts:
        for m in MAGS:
            c = ean_code(fmt, data, mag=m)
            it = new_item("size-%s-%03d" % (fmt.lower(), round(m * 100)), "size", "%s at %d%%" % (fmt, round(m * 100)))
            page, bars, _ = simple_page(c)
            add_code(it, page, c, bars, {"size": size_truth(fmt, c.X)}, fmt, extra={"mag": m})
            write(it, page, ("pdf",))
    # PNG with / without DPI
    for fmt, data in [("EAN13", GTIN13[1]), ("UPCA", UPCA[1])]:
        for m in [0.70, 0.80, 1.00, 1.50, 2.00, 2.10]:
            c = ean_code(fmt, data, mag=m)
            for dpi, embed in [(600, True), (300, True), (600, False)]:
                tag = "%d%s" % (dpi, "" if embed else "nodpi")
                it = new_item("png-%s-%03d-%s" % (fmt.lower(), round(m * 100), tag), "png", "%s at %d%%, PNG %s" % (fmt, round(m * 100), tag))
                page, bars, _ = simple_page(c)
                add_code(it, page, c, bars, {"size": size_truth(fmt, c.X) if embed else "ok", "grade": None}, fmt, extra={"mag": m, "sized": embed})
                write(it, page, (), [(dpi, embed)])


def cat_truncation():
    for fmt, data in [("EAN13", GTIN13[2]), ("UPCA", UPCA[2])]:
        for mag in (1.0, 1.5):
            for t in (1.0, 0.90, 0.80, 0.60, 0.45, 0.30):
                if mag == 1.5 and t in (0.9, 0.3):
                    continue
                c = ean_code(fmt, data, mag=mag, trunc=t)
                it = new_item("trunc-%s-%03d-%02d" % (fmt.lower(), round(mag * 100), round(t * 100)), "truncation", "%s at %d%%, bars %d%% height" % (fmt, round(mag * 100), round(t * 100)))
                page, bars, _ = simple_page(c)
                bh = "flag" if t <= 0.85 else ("any" if t < 0.97 else "ok")
                add_code(it, page, c, bars, {"barHeight": bh}, fmt, extra={"bar_height_pct": t * 100})
                write(it, page, ("pdf",), [(600, True)] if mag == 1.0 and t in (0.6, 1.0) else [])
    # ITF-14 and GS1-128 heights
    itf = ITF14
    for h in (32.0, 25.0, 15.0):
        c = Code("ITF14", itf, S.itf(itf), 0.635, bar_h=h, bearer="frame")
        it = new_item("trunc-itf14-%02d" % h, "truncation", "ITF-14 X 0.635 bar height %g mm" % h)
        page, bars, _ = simple_page(c, margin=16)
        add_code(it, page, c, bars, {"barHeight": "ok" if h >= 31.75 else "flag"}, "ITF14")
        write(it, page)
    for h in (32.0, 20.0):
        k = bw("g128-h%d" % h, "gs1-128", "(01)19501101530000(17)271231(10)LOT42")
        it = new_item("trunc-gs1128-%02d" % h, "truncation", "GS1-128 X 0.495 bar height %g mm" % h)
        it["_bwip"] = (k, dict(fmt="Code128", X=0.495, bar_h=h, gs1=True, human="(01) 19501101530000 (17) 271231 (10) LOT42",
                               text="011950110153000017271231" + "10LOT42"), {"barHeight": "ok" if h >= 31.75 else "flag"})


QUIET_CASES = [11, 9, 7, 5, 3, 1]


def cat_quiet():
    # artwork (a dark box) intruding into the quiet zone, left and right
    for fmt, data, need in [("EAN13", GTIN13[3], (11, 7)), ("UPCA", UPCA[3], (9, 9))]:
        for side in ("left", "right"):
            for q in (QUIET_CASES if side == "left" else [9, 7, 5, 3, 1]):
                c = ean_code(fmt, data, mag=1.0)
                it = new_item("quiet-%s-%s-%02d" % (fmt.lower(), side, q), "quiet", "%s %s quiet zone %dX (artwork box)" % (fmt, side, q))
                page, bars, full = simple_page(c, margin=14)
                X = c.X
                if side == "left":
                    page.rect(bars[0] - q * X - 4.0, bars[1] - 2, 4.0, bars[3] - bars[1] + 4, ("rgb", 0.1, 0.1, 0.35))
                else:
                    page.rect(bars[2] + q * X, bars[1] - 2, 4.0, bars[3] - bars[1] + 4, ("rgb", 0.1, 0.1, 0.35))
                need_s = need[0] if side == "left" else need[1]
                # EAN-13's left HRI digit sits in the left quiet zone: that is by design and not an intrusion
                add_code(it, page, c, bars, {"quiet": quiet_truth(q, need_s)}, fmt, extra={"quiet_" + side: q})
                write(it, page, ("pdf",), [(600, True)] if q in (3, 11) and side == "left" else [])
    # text crowding the quiet zone
    for q in (2, 6, 12):
        c = ean_code("EAN13", GTIN13[4])
        it = new_item("quiet-ean13-text-%02d" % q, "quiet", "EAN-13 with 'Net wt 500 g' %dX right of the bars" % q)
        page, bars, full = simple_page(c, margin=14)
        page.w += 20
        page.ops[0] = ("rect", 0, 0, page.w, page.h, WHITE)
        page.text(bars[2] + q * c.X, (bars[1] + bars[3]) / 2, 3.5, "Net wt 500 g", BLACK, "l", 0)
        add_code(it, page, c, bars, {"quiet": quiet_truth(q, 7)}, "EAN13")
        write(it, page)
    # ITF-14 / GS1-128 / QR / DataMatrix quiet zones
    itf = ITF14
    for q in (10, 6, 2):
        c = Code("ITF14", itf, S.itf(itf), 0.635, bar_h=32, bearer="tb")
        it = new_item("quiet-itf14-%02d" % q, "quiet", "ITF-14 left quiet zone %dX (box)" % q)
        page, bars, full = simple_page(c, margin=18)
        page.rect(bars[0] - q * c.X - 5, bars[1], 5, bars[3] - bars[1], BLACK)
        add_code(it, page, c, bars, {"quiet": quiet_truth(q, 10)}, "ITF14")
        write(it, page)
    for q in (4, 2, 1, 0):
        it = new_item("quiet-qr-%d" % q, "quiet", "QR code with %d modules clear (box around)" % q)
        it["_bwip"] = (bw("qr-q%d" % q, "qrcode", "https://example.com/p/42"), dict(fmt="QRCode", X=0.5, quiet_box=q), {"quiet": quiet_truth(q, 4)})
    for q in (1, 0):
        it = new_item("quiet-gs1dm-%d" % q, "quiet", "GS1 DataMatrix with %d modules clear (box around)" % q)
        it["_bwip"] = (bw("dm-q%d" % q, "gs1datamatrix", "(01)09501101530003(17)271231(10)AB12"), dict(fmt="DataMatrix", X=0.5, gs1=True, quiet_box=q), {"quiet": "ok" if q >= 1 else "flag"})


COLOURS = [
    ("black", ("rgb", 0, 0, 0), WHITE),
    ("darkblue", ("rgb", 0, 0.2, 0.6), WHITE),
    ("darkgreen", ("rgb", 0, 0.4, 0.2), WHITE),
    ("brown", ("rgb", 0.35, 0.18, 0.05), WHITE),
    ("cyan", ("rgb", 0, 0.63, 0.88), WHITE),
    ("midgrey", ("rgb", 0.6, 0.6, 0.6), WHITE),
    ("lightgrey", ("rgb", 0.73, 0.73, 0.73), WHITE),
    ("red", ("rgb", 0.89, 0.02, 0.07), WHITE),
    ("orange", ("rgb", 1.0, 0.5, 0.0), WHITE),
    ("yellow", ("rgb", 1.0, 0.84, 0.0), WHITE),
    ("magenta", ("rgb", 0.89, 0.0, 0.49), WHITE),
    ("gold", ("rgb", 0.83, 0.69, 0.22), WHITE),
    ("black-on-red", ("rgb", 0, 0, 0), ("rgb", 0.89, 0.02, 0.07)),
    ("black-on-yellow", ("rgb", 0, 0, 0), ("rgb", 1.0, 0.84, 0.0)),
    ("black-on-orange", ("rgb", 0, 0, 0), ("rgb", 1.0, 0.5, 0.0)),
    ("black-on-kraft", ("rgb", 0, 0, 0), ("rgb", 0.76, 0.60, 0.42)),
    ("black-on-darkblue", ("rgb", 0, 0, 0), ("rgb", 0.0, 0.2, 0.6)),
    ("black-on-green", ("rgb", 0, 0, 0), ("rgb", 0.0, 0.6, 0.3)),
    ("blue-on-red", ("rgb", 0, 0.2, 0.6), ("rgb", 0.89, 0.02, 0.07)),
    ("reversed", ("rgb", 1, 1, 1), ("rgb", 0, 0, 0)),
    ("reversed-navy", ("rgb", 1, 1, 1), ("rgb", 0.0, 0.1, 0.3)),
    ("cmyk-k100", ("cmyk", 0, 0, 0, 1), WHITE),
    ("cmyk-c100m100", ("cmyk", 1, 1, 0, 0), WHITE),
    ("cmyk-m100y100", ("cmyk", 0, 1, 1, 0), WHITE),
    ("cmyk-m50y100", ("cmyk", 0, 0.5, 1, 0), WHITE),
    ("cmyk-y100", ("cmyk", 0, 0, 1, 0), WHITE),
    ("cmyk-k60", ("cmyk", 0, 0, 0, 0.6), WHITE),
    ("cmyk-k100-on-m100y100", ("cmyk", 0, 0, 0, 1), ("cmyk", 0, 1, 1, 0)),
]


def cat_colour():
    for name, bar, bg in COLOURS:
        c = ean_code("EAN13", GTIN13[0], bar=bar)
        it = new_item("colour-ean13-%s" % name, "colour", "EAN-13 100%%, %s" % name)
        page, bars, full = simple_page(c, margin=14, bg=WHITE, code_bg=bg if bg != WHITE else None)
        ct, sc = colour_truth(bar, bg)
        add_code(it, page, c, bars, {"colour": ct}, "EAN13", extra={"sc_red": round(sc, 3), "bar": list(rgb_of(bar)), "space": list(rgb_of(bg))})
        write(it, page, ("pdf",), [(600, True)] if name in ("black", "red", "yellow", "black-on-red", "reversed", "lightgrey") else [])
        it["_grade"] = ("EAN13", c, bars, bar, bg)
    for name, bar, bg in [("black", BLACK, WHITE), ("red", ("rgb", 0.89, 0.02, 0.07), WHITE), ("reversed", WHITE, ("rgb", 0, 0, 0)), ("black-on-red", BLACK, ("rgb", 0.89, 0.02, 0.07)), ("yellow", ("rgb", 1.0, 0.84, 0.0), WHITE)]:
        it = new_item("colour-qr-%s" % name, "colour", "QR code, %s" % name)
        ct, sc = colour_truth(bar, bg)
        if name == "reversed":
            ct = "flag"
        it["_bwip"] = (bw("qr-c-" + name, "qrcode", "https://example.com/c/" + name), dict(fmt="QRCode", X=0.5, bar=bar, bg=bg), {"colour": ct})
    for name, bar, bg in [("red", ("rgb", 0.89, 0.02, 0.07), WHITE), ("black-on-kraft", BLACK, ("rgb", 0.76, 0.60, 0.42))]:
        it = new_item("colour-gs1128-%s" % name, "colour", "GS1-128, %s" % name)
        ct, sc = colour_truth(bar, bg)
        it["_bwip"] = (bw("g128-c-" + name, "gs1-128", "(00)%s" % SSCC), dict(fmt="Code128", X=0.6, bar_h=32, gs1=True, bar=bar, bg=bg, human="(00) %s" % SSCC, text="00" + SSCC), {"colour": ct})


def cat_checkdigit():
    cases = [
        ("EAN13", S.bad_cd(GTIN13[1][:12])), ("EAN13", S.bad_cd("950110199990")), ("UPCA", S.bad_cd(UPCA[1][:11])), ("UPCA", S.bad_cd(UPCA[2][:11])),
        ("EAN8", S.bad_cd(EAN8[1][:7])),
    ]
    for i, (fmt, data) in enumerate(cases):
        c = ean_code(fmt, data)
        it = new_item("cd-%s-%d" % (fmt.lower(), i), "checkdigit", "%s with wrong check digit %s" % (fmt, data))
        page, bars, _ = simple_page(c)
        add_code(it, page, c, bars, {"checkDigit": "flag"}, fmt)
        write(it, page, ("pdf",), [(600, True)] if i == 0 else [])
    # UPC-E with the parity of a wrong check digit
    ns, six = UPCE6[1]
    good = upce_data(ns, six)
    bad = good[:7] + str((int(good[7]) + 4) % 10)
    c = ean_code("UPCE", bad)
    it = new_item("cd-upce-0", "checkdigit", "UPC-E with wrong check digit parity %s" % bad)
    page, bars, _ = simple_page(c)
    add_code(it, page, c, bars, {"checkDigit": "flag"}, "UPCE")
    write(it, page)
    # ITF-14 wrong check digit
    bad = S.bad_cd(ITF14[:13])
    c = Code("ITF14", bad, S.itf(bad), 0.635, bar_h=32, bearer="frame")
    it = new_item("cd-itf14-0", "checkdigit", "ITF-14 with wrong check digit %s" % bad)
    page, bars, _ = simple_page(c, margin=16)
    add_code(it, page, c, bars, {"checkDigit": "flag"}, "ITF14")
    write(it, page)
    # GS1 element strings with a wrong GTIN / SSCC check digit
    badg = S.bad_cd("0950110153000")
    it = new_item("cd-gs1128-gtin", "checkdigit", "GS1-128 (01) with wrong check digit")
    it["_bwip"] = (bw("g128-cd", "gs1-128", "(01)%s(17)271231" % badg, {"dontlint": True}), dict(fmt="Code128", X=0.5, bar_h=32, gs1=True, human="(01) %s (17) 271231" % badg, text="01%s17271231" % badg), {"checkDigit": "flag"})
    bads = S.bad_cd(SSCC[:17])
    it = new_item("cd-gs1128-sscc", "checkdigit", "GS1-128 (00) SSCC with wrong check digit")
    it["_bwip"] = (bw("g128-cd2", "gs1-128", "(00)%s" % bads, {"dontlint": True}), dict(fmt="Code128", X=0.5, bar_h=32, gs1=True, human="(00) %s" % bads, text="00" + bads), {"checkDigit": "flag"})
    it = new_item("cd-gs1dm-gtin", "checkdigit", "GS1 DataMatrix (01) with wrong check digit")
    it["_bwip"] = (bw("dm-cd", "gs1datamatrix", "(01)%s(17)271231(10)AB12" % badg, {"dontlint": True}), dict(fmt="DataMatrix", X=0.5, gs1=True), {"checkDigit": "flag"})
    it = new_item("cd-gs1dl-gtin", "checkdigit", "GS1 Digital Link QR with wrong GTIN check digit")
    url = "https://id.gs1.org/01/%s/10/AB12" % badg
    it["_bwip"] = (bw("dl-cd", "qrcode", url), dict(fmt="QRCode", X=0.5, text=url), {"checkDigit": "flag"})


def cat_hri():
    def swapped(group, i):  # two neighbouring digits changed places
        assert group[i] != group[i + 1], group
        return group[:i] + group[i + 1] + group[i] + group[i + 2:]

    a, b, u = gtin_hri("EAN13", GTIN13[1]), gtin_hri("EAN13", GTIN13[2]), gtin_hri("UPCA", UPCA[2])
    cases = [
        ("EAN13", GTIN13[1], [a[0], a[1], swapped(a[2], 3)], "flag", "one digit swapped"),
        ("EAN13", GTIN13[2], [b[0], b[1], b[2][:5] + str((int(b[2][5]) + 3) % 10)], "flag", "check digit printed wrong"),
        ("EAN13", GTIN13[3], None, "flag", "no human-readable digits"),
        ("EAN13", GTIN13[4], gtin_hri("EAN13", GTIN13[4]), "ok", "matching"),
        ("UPCA", UPCA[2], [u[0], u[1], swapped(u[2], 3), u[3]], "flag", "digits transposed"),
        ("UPCA", UPCA[3], gtin_hri("UPCA", UPCA[3]), "ok", "matching"),
        ("EAN8", EAN8[2], [EAN8[2][:4], EAN8[1][4:]], "flag", "second half from another number"),
    ]
    for i, (fmt, data, hri, truth, why) in enumerate(cases):
        c = ean_code(fmt, data, hri=hri if hri is not None else None)
        it = new_item("hri-%s-%d" % (fmt.lower(), i), "hri", "%s HRI %s" % (fmt, why))
        page, bars, _ = simple_page(c)
        add_code(it, page, c, bars, {"hri": truth}, fmt, extra={"hri_printed": hri})
        write(it, page, ("pdf",), [(600, True)] if i in (0, 2) else [])
    itf = ITF14
    c = Code("ITF14", itf, S.itf(itf), 0.635, bar_h=32, bearer="frame", human=itf_hri(S.with_cd(itf[:12] + str((int(itf[12]) + 1) % 10))))
    it = new_item("hri-itf14-0", "hri", "ITF-14 HRI digits differ from bars")
    page, bars, _ = simple_page(c, margin=16)
    add_code(it, page, c, bars, {"hri": "flag"}, "ITF14")
    write(it, page)
    it = new_item("hri-gs1128-0", "hri", "GS1-128 HRI shows a different batch")
    it["_bwip"] = (bw("g128-hri", "gs1-128", "(01)19501101530000(10)LOT42"), dict(fmt="Code128", X=0.5, bar_h=32, gs1=True, human="(01) 19501101530000 (10) LOT24", text="011950110153000010LOT42"), {"hri": "flag"})


def cat_symbology():
    itf = ITF14
    # GS1: a full frame for plate printing (flexo on corrugated), top/bottom bearers otherwise: "any"
    for bearer, truth in [("frame", "ok"), ("tb", "any"), (None, "flag")]:
        for X in (0.495, 0.635, 1.016):
            c = Code("ITF14", itf, S.itf(itf), X, bar_h=32, bearer=bearer)
            it = new_item("itf14-%s-%03d" % (bearer or "nobearer", round(X * 1000)), "symbology", "ITF-14 X %.3f, bearer %s" % (X, bearer))
            page, bars, _ = simple_page(c, margin=16)
            add_code(it, page, c, bars, {"symbology": truth, "size": size_truth("ITF14", X)}, "ITF14")
            write(it, page, ("pdf",), [(300, True)] if X == 0.635 else [])
    for X in (0.40, 1.10):
        c = Code("ITF14", itf, S.itf(itf), X, bar_h=32, bearer="frame")
        it = new_item("itf14-size-%03d" % round(X * 1000), "size", "ITF-14 X %.3f" % X)
        page, bars, _ = simple_page(c, margin=16)
        add_code(it, page, c, bars, {"size": size_truth("ITF14", X)}, "ITF14")
        write(it, page)
    for ratio, truth in [(2.0, "flag"), (2.25, "ok"), (3.0, "ok"), (3.4, "flag")]:
        c = Code("ITF14", itf, S.itf(itf, ratio), 0.635, bar_h=32, bearer="frame")
        it = new_item("itf14-ratio-%03d" % round(ratio * 100), "symbology", "ITF-14 wide:narrow %.2f" % ratio)
        page, bars, _ = simple_page(c, margin=16)
        add_code(it, page, c, bars, {"symbology": truth}, "ITF14", extra={"ratio": ratio})
        write(it, page)
    # GS1 data in a plain Code 128 / Data Matrix (no FNC1): not GS1
    it = new_item("sym-code128-nofnc1", "symbology", "AI data '(01)…(17)…' in plain Code 128 without FNC1")
    it["_bwip"] = (bw("c128-nofnc1", "code128", "(01)09501101530003(17)271231"), dict(fmt="Code128", X=0.5, bar_h=32, gs1=False, human="(01)09501101530003(17)271231", text="(01)09501101530003(17)271231"), {"symbology": "flag"})
    it = new_item("sym-code128-digits-nofnc1", "symbology", "GTIN element string digits in plain Code 128 (no FNC1)")
    it["_bwip"] = (bw("c128-nofnc1b", "code128", "010950110153000317271231"), dict(fmt="Code128", X=0.5, bar_h=32, gs1=False, human="(01) 09501101530003 (17) 271231", text="010950110153000317271231"), {"symbology": "flag"})
    it = new_item("sym-dm-nofnc1", "symbology", "GS1 element string in a plain Data Matrix (no FNC1)")
    it["_bwip"] = (bw("dm-nofnc1", "datamatrix", "010950110153000317271231"), dict(fmt="DataMatrix", X=0.5, gs1=False), {"symbology": "flag"})
    it = new_item("sym-ean13-as-code128", "symbology", "A retail GTIN-13 encoded as Code 128 on a consumer pack")
    it["_bwip"] = (bw("c128-gtin", "code128", GTIN13[0]), dict(fmt="Code128", X=0.33, bar_h=22.85, gs1=False, human=GTIN13[0], text=GTIN13[0]), {"symbology": "flag"})
    it = new_item("sym-gs1128-baddate", "symbology", "GS1-128 with an impossible date (17)271332")
    it["_bwip"] = (bw("g128-baddate", "gs1-128", "(01)19501101530000(17)271332", {"dontlint": True}), dict(fmt="Code128", X=0.5, bar_h=32, gs1=True, human="(01) 19501101530000 (17) 271332", text="011950110153000017271332"), {"symbology": "flag"})
    it = new_item("sym-gs1dm-baddate", "symbology", "GS1 DataMatrix with an impossible date (17)271332")
    it["_bwip"] = (bw("dm-baddate", "gs1datamatrix", "(01)09501101530003(17)271332(10)AB12", {"dontlint": True}), dict(fmt="DataMatrix", X=0.5, gs1=True), {"symbology": "flag"})
    it = new_item("sym-dl-short-gtin", "symbology", "Digital Link URI with a 13-digit (not 14) GTIN path")
    it["_bwip"] = (bw("dl-short", "qrcode", "https://id.gs1.org/01/9501101530003"), dict(fmt="QRCode", X=0.5, text="https://id.gs1.org/01/9501101530003"), {"symbology": "any"})
    # well-formed GS1 symbols (should pass symbology)
    good = [
        ("gs1128-ok-1", "gs1-128", "(01)19501101530000(17)271231(10)LOT42", "Code128", 0.495, 32, "(01) 19501101530000 (17) 271231 (10) LOT42", "011950110153000017271231" + "10LOT42"),
        ("gs1128-ok-2", "gs1-128", "(00)%s" % SSCC, "Code128", 0.6, 32, "(00) " + SSCC, "00" + SSCC),
        ("gs1128-ok-3", "gs1-128", "(01)19501101530000(3103)000150(15)270101", "Code128", 0.8, 34, "(01) 19501101530000 (3103) 000150 (15) 270101", "01195011015300003103000150" + "15270101"),
    ]
    for key, bcid, t, fmt, X, h, human, zt in good:
        it = new_item("sym-" + key, "symbology", "well-formed " + t)
        it["_bwip"] = (bw(key, bcid, t), dict(fmt=fmt, X=X, bar_h=h, gs1=True, human=human, text=zt), {"symbology": "ok", "size": size_truth("GS1-128", X)})
    for X in (0.40, 1.10):
        it = new_item("size-gs1128-%03d" % round(X * 1000), "size", "GS1-128 X %.3f" % X)
        it["_bwip"] = (bw("g128-x%d" % round(X * 1000), "gs1-128", "(01)19501101530000(10)LOT42"), dict(fmt="Code128", X=X, bar_h=32, gs1=True, human="(01) 19501101530000 (10) LOT42", text="011950110153000010LOT42"), {"size": size_truth("GS1-128", X)})
    # DataBar family
    gt = "09501101530003"
    lim = S.with_cd("1950110153000")  # DataBar Limited: indicator 0 or 1
    for bcid, zf, text, X, rows_h in [
        ("databaromni", "DataBar", "(01)%s" % gt, 0.33, 46), ("databartruncated", "DataBar", "(01)%s" % gt, 0.33, 13),
        ("databarstacked", "DataBar", "(01)%s" % gt, 0.33, None), ("databarstackedomni", "DataBar", "(01)%s" % gt, 0.33, None),
        ("databarlimited", "DataBarLimited", "(01)%s" % lim, 0.33, 10), ("databarexpanded", "DataBarExpanded", "(01)%s(3103)000150" % gt, 0.33, 34),
        ("databarexpandedstacked", "DataBarExpanded", "(01)%s(3103)000150(10)ABC123" % gt, 0.33, None),
        ("databaromni", "DataBar", "(01)%s" % gt, 0.20, 46), ("databarexpanded", "DataBarExpanded", "(01)%s(3103)000150" % gt, 0.70, 34),
    ]:
        key = "%s-%d" % (bcid, round(X * 1000))
        it = new_item("databar-" + key, "databar", "%s %s X %.3f" % (bcid, text, X))
        it["_bwip"] = (bw(key, bcid, text), dict(fmt=zf, X=X, gs1=True, human=text, rows_h=rows_h, text=text.replace("(", "").replace(")", "")),
                       {"size": size_truth("DataBar", X), **({"symbology": "any"} if bcid in ("databarlimited", "databartruncated", "databarstacked") else {})})
    # GS1 DataMatrix and QR / Digital Link sizes
    for X in (0.30, 0.396, 0.495, 0.99, 1.10):
        it = new_item("gs1dm-%03d" % round(X * 1000), "2d-size", "GS1 DataMatrix X %.3f" % X)
        it["_bwip"] = (bw("dm-%d" % round(X * 1000), "gs1datamatrix", "(01)09501101530003(17)271231(10)AB12"), dict(fmt="DataMatrix", X=X, gs1=True), {"size": size_truth("GS1DM", X)})
        it = new_item("gs1dl-%03d" % round(X * 1000), "2d-size", "GS1 Digital Link QR X %.3f" % X)
        url = "https://id.gs1.org/01/09501101530003/10/AB12?17=271231"
        it["_bwip"] = (bw("dl-%d" % round(X * 1000), "qrcode", url), dict(fmt="QRCode", X=X, text=url), {"size": size_truth("GS1QR", X)})
    for X in (0.25, 0.5, 1.0):
        it = new_item("qr-plain-%03d" % round(X * 1000), "2d-size", "plain QR (marketing URL) X %.3f" % X)
        it["_bwip"] = (bw("qr-%d" % round(X * 1000), "qrcode", "https://example.com/promo"), dict(fmt="QRCode", X=X, text="https://example.com/promo"), {"size": "ok"})
    it = new_item("gs1qr-element-string", "2d-size", "GS1 QR (FNC1 element string)")
    it["_bwip"] = (bw("gs1qr", "gs1qrcode", "(01)09501101530003(17)271231"), dict(fmt="QRCode", X=0.5, gs1=True), {})


def cat_rotation():
    for rot in (90,):
        for fmt, data in [("EAN13", GTIN13[0]), ("UPCA", UPCA[0])]:
            c = ean_code(fmt, data)
            it = new_item("rot%d-%s" % (rot, fmt.lower()), "rotation", "%s rotated %d" % (fmt, rot))
            scratch = Page(400, 400)
            bars, full = draw(scratch, c, 100, 100, rot=rot)
            page = Page(full[2] - full[0] + 30, full[3] - full[1] + 30, bg=WHITE)
            bars, full = draw(page, c, 15 + (bars[0] - full[0]), 15 + (bars[1] - full[1]), rot=rot)
            add_code(it, page, c, bars, {}, fmt)
            write(it, page, ("pdf",), [(600, True)])


def cat_edges():
    # code close to the page edge (no trim box: the page is the pack)
    for d in (2.0, 5.0, 12.0):
        c = ean_code("EAN13", GTIN13[1])
        it = new_item("edge-ean13-%02d" % d, "placement", "EAN-13 bars %g mm from the page's left edge" % d)
        scratch = Page(400, 400)
        bars, full = draw(scratch, c, 100, 100)
        w = d + (full[2] - 100) + 16
        page = Page(w, full[3] - full[1] + 24, bg=WHITE)
        bars, full = draw(page, c, d, 12 + (100 - full[1]) if False else 12 + (bars[1] - full[1]))
        q = d / c.X
        add_code(it, page, c, bars, {"placement": "flag" if d < 8 else ("any" if d - 11 * c.X < 8 else "ok"), "quiet": quiet_truth(q, 11)}, "EAN13")
        write(it, page)
    # label with TrimBox + bleed
    for d, intoBleed in ((3.0, False), (10.0, False), (1.5, True)):
        c = ean_code("EAN13", GTIN13[2])
        it = new_item("trim-ean13-%02d" % round(d * 10), "placement", "EAN-13 on a label with TrimBox, bars %g mm from trim" % d)
        bleed = 3.0
        scratch = Page(400, 400)
        bars, full = draw(scratch, c, 100, 100)
        lw, lh = 80.0, 50.0
        page = Page(lw + 2 * bleed, lh + 2 * bleed, bg=("rgb", 0.95, 0.93, 0.85), trim=(bleed, bleed, bleed + lw, bleed + lh), bleed=(0, 0, lw + 2 * bleed, lh + 2 * bleed))
        x = bleed + lw - d - (bars[2] - bars[0])
        bars, full = draw(page, c, x, bleed + 12, bg=WHITE, bg_pad=1.0)
        qd = d - 7 * c.X
        add_code(it, page, c, bars, {"placement": "flag" if d < 8 else ("any" if qd < 8 else "ok"), "quiet": quiet_truth(d / c.X, 7)}, "EAN13")
        write(it, page)


def carton(page_extra=None):
    """a tuck-end carton dieline: glue flap | side | front | side | back; spot colour 'Dieline'."""
    m = 14.0
    gf, sd, fr = 12.0, 45.0, 60.0
    body_h, flap = 120.0, 40.0
    xs = [m, m + gf, m + gf + sd, m + gf + sd + fr, m + gf + 2 * sd + fr, m + gf + 2 * sd + 2 * fr]
    top, bot = m + flap, m + flap + body_h
    W, H = xs[-1] + m, bot + flap + m
    page = Page(W, H, bg=WHITE)
    # artwork background on the panels (a light tint)
    page.rect(xs[1], top, xs[-1] - xs[1], body_h, ("cmyk", 0.05, 0.0, 0.1, 0.0))
    die = ("spot", "Dieline", (0, 1, 0, 0), 1.0)
    cut = lambda a, b, c, d: page.line(a, b, c, d, 0.25, die)
    fold = lambda a, b, c, d: page.line(a, b, c, d, 0.25, die, dash=(3.0, 2.0))
    # glue flap (trapezoid as cut lines)
    cut(xs[1], top, xs[0], top + 6); cut(xs[0], top + 6, xs[0], bot - 6); cut(xs[0], bot - 6, xs[1], bot)
    for x in xs[1:5]:
        fold(x, top, x, bot)
    cut(xs[5], top, xs[5], bot)
    # top and bottom: tuck flaps on front, dust flaps on sides, closures on back
    for i in range(1, 5):
        x0, x1 = xs[i], xs[i + 1]
        fold(x0, top, x1, top)
        fold(x0, bot, x1, bot)
        cut(x0, top, x0, m); cut(x0, m, x1, m); cut(x1, m, x1, top)
        cut(x0, bot, x0, H - m); cut(x0, H - m, x1, H - m); cut(x1, H - m, x1, bot)
    return page, dict(xs=xs, top=top, bot=bot, m=m)


def cat_carton():
    cases = []
    c0 = ean_code("EAN13", GTIN13[0])
    bw_ = 95 * c0.X
    def add(name, desc, x, y, truth_place, truth_quiet="ok", rot=0, code=None, extra_ops=None):
        cases.append((name, desc, x, y, truth_place, truth_quiet, rot, code))
    page0, g = carton()
    xs, top, bot = g["xs"], g["top"], g["bot"]
    back0, back1 = xs[4], xs[5]
    front0, front1 = xs[2], xs[3]
    add("centre-back", "EAN-13 centred on the back panel", (back0 + back1) / 2 - bw_ / 2, top + 70, "ok")
    add("across-fold", "EAN-13 bars across the side/back fold", back0 - bw_ / 2, top + 70, "flag", "any")
    add("fold-3mm", "EAN-13 bars 3 mm right of the side/back fold", back0 + 3, top + 70, "flag", "any")
    add("fold-6mm", "EAN-13 bars 6 mm from the side/back fold (clear space ok, under 8 mm)", back0 + 6, top + 70, "flag")
    add("fold-12mm", "EAN-13 bars 12 mm from the fold", back0 + 12, top + 60, "ok")
    add("bottom-fold-2mm", "EAN-13 bar bottoms 2 mm above the bottom fold", (back0 + back1) / 2 - bw_ / 2, bot - 2 - c0.bar_h - 5 * c0.X - 0.1, "flag")
    add("cut-edge-4mm", "EAN-13 4 mm from the closure flap's cut edge", (back0 + back1) / 2 - bw_ / 2, g["m"] + 4 - 0.0, "flag")
    add("front-centre", "EAN-13 centred on the front panel", (front0 + front1) / 2 - bw_ / 2, top + 50, "ok")
    for name, desc, x, y, tp, tq, rot, code in cases:
        page, _ = carton()
        c = code or ean_code("EAN13", GTIN13[0])
        it = new_item("carton-" + name, "carton", desc)
        bars, full = draw(page, c, x, y, rot=rot, bg=WHITE, bg_pad=1.0)
        add_code(it, page, c, bars, {"placement": tp, "quiet": tq}, "EAN13")
        write(it, page)
    # ladder EAN-13 on the side panel (45 mm wide)
    page, _ = carton()
    c = ean_code("EAN13", GTIN13[1])
    it = new_item("carton-ladder-side", "carton", "EAN-13 rotated 90 (ladder) centred on a 45 mm side panel")
    h_rot = c.bar_h + 5 * c.X + 9 * c.X  # bars + guard + digits approx
    bars, full = draw(page, c, (xs[3] + xs[4]) / 2 - c.bar_h / 2, top + 30, rot=90, bg=WHITE, bg_pad=1.0)
    near = min(bars[0] - xs[3], xs[4] - bars[2])
    add_code(it, page, c, bars, {"placement": "ok" if near >= 8 else "flag"}, "EAN13", extra={"clear_to_fold_mm": round(near, 2)})
    write(it, page)
    # glue flap
    page, _ = carton()
    c = ean_code("EAN8", EAN8[0], mag=0.8)
    it = new_item("carton-glue-flap", "carton", "EAN-8 rotated on the glue flap")
    bars, full = draw(page, c, xs[0] + 1, top + 40, rot=90, bg=WHITE, bg_pad=0.5)
    add_code(it, page, c, bars, {"placement": "flag", "quiet": "any", "size": "any"}, "EAN8")
    write(it, page)
    # QR across a fold / centred
    for name, xq, tp in (("qr-across-fold", front1 - 8, "flag"), ("qr-centre", (front0 + front1) / 2 - 8, "ok")):
        it = new_item("carton-" + name, "carton", "GS1 Digital Link QR " + name)
        it["_bwip"] = (bw("carton-" + name, "qrcode", "https://id.gs1.org/01/0" + GTIN13[0]), dict(fmt="QRCode", X=0.5, carton=(xq, top + 20), text="https://id.gs1.org/01/0" + GTIN13[0]),
                       {"placement": tp, "quiet": "any" if tp == "flag" else "ok"})


def cat_defects():
    """print defects on a raster at 1200 dpi, graded by the reference implementation."""
    rnd = random.Random(15416)
    specs = [("clean", {})]
    specs += [("gain%02d" % round(g * 100), {"gain": g}) for g in (0.10, 0.20, 0.30, 0.40, 0.50)]
    specs += [("loss%02d" % round(g * 100), {"gain": -g}) for g in (0.15, 0.30)]
    specs += [("blur%02d" % round(b * 100), {"blur": b}) for b in (0.15, 0.30, 0.45, 0.60)]
    specs += [("spots%d" % k, {"spots": k}) for k in (1, 2, 3)]
    specs += [("voids%d" % k, {"voids": k}) for k in (1, 2, 3)]
    specs += [("contrast%02d" % round(r * 100), {"rb": r, "rs": 0.85}) for r in (0.15, 0.25, 0.35, 0.45)]
    specs += [("rs%02d" % round(r * 100), {"rb": 0.03, "rs": r}) for r in (0.45, 0.30)]
    specs += [("combo1", {"gain": 0.2, "blur": 0.2, "spots": 1}), ("combo2", {"gain": 0.3, "voids": 2, "rb": 0.1, "rs": 0.75}),
              ("combo3", {"blur": 0.4, "rb": 0.2, "rs": 0.7}), ("combo4", {"gain": -0.15, "spots": 2, "voids": 1})]
    codes = [("EAN13", lambda: ean_code("EAN13", GTIN13[3])), ("UPCA", lambda: ean_code("UPCA", UPCA[1]))]
    for fmt, mk in codes:
        for name, sp in specs:
            c = mk()
            it = new_item("defect-%s-%s" % (fmt.lower(), name), "defects", "%s 100%% %s" % (fmt, json.dumps(sp)))
            it["_defect"] = (fmt, c, sp, rnd.randrange(1 << 30))
    # GS1-128 defects (bars from bwip)
    for name, sp in specs[::2]:
        it = new_item("defect-gs1128-%s" % name, "defects", "GS1-128 X 0.5 %s" % json.dumps(sp))
        it["_bwip"] = (bw("g128-def", "gs1-128", "(01)19501101530000(10)LOT42"), dict(fmt="Code128", X=0.5, bar_h=32, gs1=True, human="(01) 19501101530000 (10) LOT42", text="011950110153000010LOT42", defect=sp, seed=rnd.randrange(1 << 30)), {})


def apply_defects(page, c, bars, sp, seed, dpi):
    """render page (black on white), then reflectance-domain defects. Returns the 8-bit grey sRGB image."""
    rng = np.random.default_rng(seed)
    gain = sp.get("gain", 0.0)
    if gain:
        # widen/narrow every bar by gain*X (half each side)
        new_ops = []
        for op in page.ops:
            if op[0] == "rect" and op[5] == c.bar and op[3] < 10 * c.X and op[4] > 5:
                _, x, y, w, h, col = op
                d = gain * c.X / 2
                new_ops.append(("rect", x - d, y, max(0.01, w + 2 * d), h, col))
            else:
                new_ops.append(op)
        page.ops = new_ops
    img = page.raster(dpi)
    M = 1.0 - img[:, :, 0]  # 1 = ink
    s = dpi / 25.4
    X = c.X * s
    x0, y0, x1, y1 = [v * s for v in bars]
    H, W = M.shape
    yy, xx = np.mgrid[0:H, 0:W]
    def disc(cx, cy, r):
        return (xx - cx) ** 2 + (yy - cy) ** 2 <= r * r
    if sp.get("spots"):
        k = sp["spots"]
        n = {1: 6, 2: 14, 3: 24}[k]
        r = {1: 0.25, 2: 0.35, 3: 0.5}[k] * X
        for _ in range(n):
            cx, cy = rng.uniform(x0 - 3 * X, x1 + 3 * X), rng.uniform(y0 + 0.05 * (y1 - y0), y1 - 0.05 * (y1 - y0))
            sl = (slice(max(0, int(cy - r - 1)), int(cy + r + 2)), slice(max(0, int(cx - r - 1)), int(cx + r + 2)))
            M[sl] = np.maximum(M[sl], disc(cx, cy, r)[sl])
    if sp.get("voids"):
        k = sp["voids"]
        n = {1: 8, 2: 18, 3: 30}[k]
        r = {1: 0.25, 2: 0.35, 3: 0.5}[k] * X
        bar_pix = np.argwhere(M[int(y0 + 2):int(y1 - 2), int(x0):int(x1)] > 0.9)
        for _ in range(n):
            py, px = bar_pix[rng.integers(len(bar_pix))]
            cy, cx = py + int(y0 + 2), px + int(x0)
            sl = (slice(max(0, int(cy - r - 1)), int(cy + r + 2)), slice(max(0, int(cx - r - 1)), int(cx + r + 2)))
            M[sl] = np.minimum(M[sl], 1 - disc(cx, cy, r)[sl])
    rb, rs = sp.get("rb", 0.03), sp.get("rs", 0.85 if "rb" in sp else 0.88)
    R = rs - (rs - rb) * M.astype(np.float64)
    if sp.get("blur"):
        R = ndimage.gaussian_filter(R, sp["blur"] * X)
    return srgb8(R)


def _srgb8_steps():
    """The reflectances at which the 8-bit sRGB value steps up to 1, 2 ... 255: the smallest double R
    with round(255 * sRGB(R)) >= k. Found with exact fractions, so no pow() is involved, whose last
    bit differs between maths libraries (and with it, now and then, a pixel)."""
    from fractions import Fraction as F
    steps = []
    for k in range(1, 256):
        c = F(2 * k - 1, 510)  # the sRGB value halfway between k - 1 and k
        if c <= F(4045, 100000):
            reach = lambda t, c=c: F(t) * F(1292, 100) >= c
            t = float(c / F(1292, 100))
        else:
            a12 = ((c + F(55, 1000)) / F(1055, 1000)) ** 12  # R = a ** 2.4  <=>  R ** 5 = a ** 12
            reach = lambda t, a12=a12: F(t) ** 5 >= a12
            t = float((c + F(55, 1000)) / F(1055, 1000)) ** 2.4
        while reach(t):
            t = math.nextafter(t, -math.inf)
        while not reach(t):
            t = math.nextafter(t, math.inf)
        steps.append(t)
    return np.array(steps, dtype=np.float64)


SRGB8_STEPS = _srgb8_steps()


def srgb8(R):
    """linear reflectance (float64) -> 8-bit sRGB, exactly"""
    return np.searchsorted(SRGB8_STEPS, R, side="right").astype(np.uint8)


# ---------------------------------------------------------------- bwip-backed items

def bwip_symbol(key, kw):
    raw = RAW[key]
    fmt = kw["fmt"]
    quiet = {"QRCode": 4, "DataMatrix": 1, "Code128": 10}.get(fmt, 1)
    sym = S.from_bwip(raw, quiet)
    return sym


def finish_bwip(it):
    key, kw, expect = it.pop("_bwip")
    fmt = kw["fmt"]
    sym = bwip_symbol(key, kw)
    X = kw["X"]
    gs1 = kw.get("gs1", False)
    bar = kw.get("bar", BLACK)
    bg = kw.get("bg", WHITE)
    if sym["kind"] == "linear":
        h = kw.get("bar_h") or (kw.get("rows_h") or 33) * X
        c = Code(fmt, kw.get("text", ""), sym, X, bar_h=h, guard_ext=None, hri=kw.get("human") or None, gs1=gs1, bar=bar, human=kw.get("human"))
    else:
        if kw.get("rows_h") is None and fmt.startswith("DataBar"):
            pass
        c = Code(fmt, kw.get("text", ""), sym, X, gs1=gs1, bar=bar, human=kw.get("human"))
    zfmt = fmt
    if "carton" in kw:
        page, _ = carton()
        bars, full = draw(page, c, kw["carton"][0], kw["carton"][1], bg=WHITE, bg_pad=1.0)
    else:
        page, bars, full = simple_page(c, margin=16, code_bg=bg if bg != WHITE else None)
    if "quiet_box" in kw:
        q = kw["quiet_box"] * X
        t = 3.0
        col = ("rgb", 0.15, 0.15, 0.15)
        bx0, by0, bx1, by1 = bars[0] - q, bars[1] - q, bars[2] + q, bars[3] + q
        page.rect(bx0 - t, by0 - t, bx1 - bx0 + 2 * t, t, col)
        page.rect(bx0 - t, by1, bx1 - bx0 + 2 * t, t, col)
        page.rect(bx0 - t, by0, t, by1 - by0, col)
        page.rect(bx1, by0, t, by1 - by0, col)
    extra = {}
    if fmt == "Code128":
        size_key = "GS1-128" if gs1 else "Code128"
        expect.setdefault("size", size_truth(size_key, X))
        if gs1:
            expect.setdefault("barHeight", "ok" if c.bar_h >= 31.75 else "flag")
            # GS1-128: at most 165 mm long including quiet zones
            if (sym["width"] + 20) * X > 165:
                expect["symbology"] = "flag"
    if fmt == "DataMatrix" and gs1:
        expect.setdefault("size", size_truth("GS1DM", X))
    if fmt in ("QRCode", "DataMatrix") and "hri" not in expect:
        expect["hri"] = "ok"
    if "bg" in kw or "bar" in kw:
        ct, sc = colour_truth(bar, bg)
        expect.setdefault("colour", ct)
        extra["sc_red"] = round(sc, 3)
    d = add_code(it, page, c, bars, expect, zfmt, gs1=gs1, text=kw.get("text") or bwip_jobs[key]["text"], extra=extra)
    if "defect" in kw:
        dpi = 1200
        img = apply_defects(page, c, bars, kw["defect"], kw["seed"], dpi)
        p = os.path.join(FILES, it["id"] + "-1200.png")
        save_png(img, p, dpi=dpi, gray=True)
        it["files"].append({"file": "files/%s-1200.png" % it["id"], "mime": "image/png", "sized": True, "dpi": dpi})
        g = ref_grade_from_png(p, c, bars, dpi, "Code128")
        d["expect"]["grade"] = g["grade"]
        d["ref_grade"] = g
        d["expect"]["colour"] = "flag" if g["SC"] < 0.40 else ("any" if g["SC"] < 0.55 else "ok")
        if kw["defect"].get("spots"):
            d["expect"]["quiet"] = "any"
    else:
        write(it, page, ("pdf",), [(600, True)] if it["category"] in ("2d-size", "databar") and X >= 0.396 and X <= 0.66 else [])


def finish_defect(it):
    fmt, c, sp, seed = it.pop("_defect")
    page, bars, _ = simple_page(c)
    dpi = 1200
    img = apply_defects(page, c, bars, sp, seed, dpi)
    p = os.path.join(FILES, it["id"] + "-1200.png")
    save_png(img, p, dpi=dpi, gray=True)
    it["files"].append({"file": "files/%s-1200.png" % it["id"], "mime": "image/png", "sized": True, "dpi": dpi})
    g = ref_grade_from_png(p, c, bars, dpi, fmt)
    exp = {"grade": g["grade"], "colour": "flag" if g["SC"] < 0.40 else ("any" if g["SC"] < 0.55 else "ok")}
    if sp.get("spots"):
        exp["quiet"] = "any"  # spots land in the quiet zones too
    # bar gain changes neither X nor quiet zones; heavy gain can make the code unreadable
    d = add_code(it, page, c, bars, exp, fmt, extra={"ref_grade": g, "defect": sp})
    # every third defect item also as a PDF with the raster placed at its print size
    if sum(it["id"].encode()) % 3 == 0 or sp == {}:
        pdfp = Page(page.w, page.h)
        pdfp.image(open(p, "rb").read(), 0, 0, page.w, page.h)
        open(os.path.join(FILES, it["id"] + ".pdf"), "wb").write(pdfp.pdf())
        it["files"].append({"file": "files/%s.pdf" % it["id"], "mime": "application/pdf", "sized": True})


def finish_grade(it):
    fmt, c, bars, bar, bg = it.pop("_grade")
    page, bars, _ = simple_page(c, margin=14)
    dpi = 1200
    img = page.raster(dpi)
    # reflectance as a 660 nm verifier sees it: the red channel of bar and space colours
    M = 1.0 - img[:, :, 0]
    rb, rs = lin(rgb_of(bar)[0]), lin(rgb_of(bg)[0])
    R = rs - (rs - rb) * M
    s = dpi / 25.4
    expected = S.elements_of(c.sym)
    g = grade_symbol(R, tuple(v * s for v in bars), c.X * s, expected, chars_for(fmt, len(expected)), c.quiet, APERTURE[fmt] * s)
    it["codes"][0]["expect"]["grade"] = g["grade"]
    it["codes"][0]["ref_grade"] = g


if __name__ == "__main__":
    cat_sizes(); cat_truncation(); cat_quiet(); cat_colour(); cat_checkdigit(); cat_hri(); cat_symbology(); cat_rotation(); cat_edges(); cat_carton(); cat_defects()
    RAW = S.bwip_many(list(bwip_jobs.values()))
    bad = {k: v["error"] for k, v in RAW.items() if "error" in v}
    if bad:
        print("bwip errors:", bad, file=sys.stderr)
    only = set(sys.argv[1:])
    keep = []
    for it in items:
        if only and not any(it["id"].startswith(o) for o in only):
            continue
        try:
            if "_bwip" in it:
                finish_bwip(it)
            elif "_defect" in it:
                finish_defect(it)
            elif "_grade" in it:
                finish_grade(it)
            keep.append(it)
        except Exception as e:
            print("skip", it["id"], repr(e), file=sys.stderr)
    for it in keep:
        for k in list(it):
            if k.startswith("_"):
                it.pop(k)
    json.dump({"generated": True, "items": keep}, open(os.path.join(OUT, "manifest.json"), "w"), indent=1, default=lambda o: o.tolist() if hasattr(o, "tolist") else str(o))
    print("items", len(keep), "files", sum(len(i["files"]) for i in keep))
