"""Reference ISO/IEC 15416 linear symbol grading, written independently of the product.

Input: a reflectance image (linear 0..1, as a verifier's 660 nm illumination sees it: the red
channel, linearised), the symbol's geometry from the generator (bars region in pixels, X in
pixels, expected element widths in modules, character segmentation) and the measuring aperture.

Per ISO/IEC 15416:2016: 10 scan reflectance profiles evenly spaced over 10%-90% of bar height,
each through a circular synthetic aperture. Per profile: Rmin, Rmax, SC, GT, ECmin, MOD, Defects
(ERNmax/SC), Decode (reference decode against the known element pattern, quiet zones included),
Decodability (edge-to-similar-edge e-measurements against reference thresholds). Profile grade =
lowest parameter grade; symbol grade = mean of profile grades (A 4 ... F 0)."""
import numpy as np
from scipy import ndimage

LETTER = {4: "A", 3: "B", 2: "C", 1: "D", 0: "F"}


def _ean_ambiguous():
    """EAN/UPC characters whose edge-to-similar-edge measurements are shared with another
    character (1/7 and 2/8): those are told apart by their bar widths (ISO/IEC 15416, EAN/UPC
    reference decode), so their decodability also depends on bar width."""
    import symbols as S
    from collections import defaultdict
    by = defaultdict(set)
    for table in (S.L, S.G, S.R):
        for p in table:
            els = [e[1] for e in S.runs(p)]
            if len(els) != 4:
                continue
            e = tuple(els[i] + els[i + 1] for i in range(3))
            by[(p[0], e)].add(tuple(els))
    return {k for k, v in by.items() if len(v) > 1}


AMBIG = _ean_ambiguous()


def to_letter(v):
    return "A" if v >= 3.5 else "B" if v >= 2.5 else "C" if v >= 1.5 else "D" if v >= 0.5 else "F"


def srgb_to_lin(a):
    a = np.asarray(a, dtype=np.float64)
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def g_sc(sc):
    return 4 if sc >= 0.70 else 3 if sc >= 0.55 else 2 if sc >= 0.40 else 1 if sc >= 0.20 else 0


def g_mod(m):
    return 4 if m >= 0.70 else 3 if m >= 0.60 else 2 if m >= 0.50 else 1 if m >= 0.40 else 0


def g_def(d):
    return 4 if d <= 0.15 else 3 if d <= 0.20 else 2 if d <= 0.25 else 1 if d <= 0.30 else 0


def g_dec(v):
    return 4 if v >= 0.62 else 3 if v >= 0.50 else 2 if v >= 0.37 else 1 if v >= 0.25 else 0


def aperture_filter(R, diam_px):
    r = diam_px / 2.0
    n = int(np.ceil(r))
    yy, xx = np.mgrid[-n:n + 1, -n:n + 1]
    k = (xx ** 2 + yy ** 2 <= r * r + 1e-9).astype(np.float64)
    if k.sum() == 0:
        return R
    k /= k.sum()
    return ndimage.convolve(R, k, mode="nearest")


def ern(seg, is_bar):
    """element reflectance non-uniformity: deepest valley between two higher points (space) or
    highest peak between two lower points (bar)."""
    if len(seg) < 3:
        return 0.0
    s = np.asarray(seg)
    if is_bar:
        s = -s
    lm = np.maximum.accumulate(s)
    rm = np.maximum.accumulate(s[::-1])[::-1]
    return float(np.max(np.minimum(lm, rm) - s))


def grade_profile(p, x_px, start_px, expected, chars, quiet, dx):
    """p: profile samples (spacing dx px) from left of left quiet zone to right of right quiet
    zone; start_px: where the first bar should start (sample units of px); expected: element
    widths in modules; chars: list of (first element index, n elements, modules)."""
    rmax, rmin = float(p.max()), float(p.min())
    sc = rmax - rmin
    out = {"Rmin": rmin, "Rmax": rmax, "SC": sc}
    if sc <= 0.05:
        out.update(grade=0, decode=False, why="no contrast", V=0.0, MOD=0.0, Defects=1.0,
                   grades={k: 0 for k in ("SC", "Rmin", "ECmin", "MOD", "Defects", "Decode", "Decodability")})
        out["grades"]["Rmin"] = 4 if rmin <= 0.5 * rmax else 0
        return out
    gt = rmin + sc / 2
    dark = p < gt
    # crossings
    idx = np.nonzero(dark[1:] != dark[:-1])[0]
    edges = []
    for i in idx:
        a, b = p[i], p[i + 1]
        t = i + (a - gt) / (a - b) if a != b else i + 0.5
        edges.append(t * dx)
    edges = np.array(edges)
    n_exp = len(expected)
    qz_l = quiet[0] * x_px
    qz_r = quiet[1] * x_px
    first_bar = start_px
    # symbol edges: first falling crossing near the expected start
    decode = True
    why = ""
    if len(edges) < n_exp + 1:
        decode, why = False, "too few edges"
    # choose the window of n_exp+1 edges whose first edge is nearest to the expected start
    elems = None
    if decode:
        cands = [k for k in range(len(edges) - n_exp) if dark[int(min(len(dark) - 1, max(0, np.floor(edges[k] / dx) + 1)))]]
        if not cands:
            decode, why = False, "no start"
        else:
            k = min(cands, key=lambda k: abs(edges[k] - first_bar))
            e = edges[k:k + n_exp + 1]
            elems = np.diff(e)
            s0, s1 = e[0], e[-1]
            # quiet zones: nothing dark within the required clear space
            lq = (s0 - qz_l, s0)
            rq = (s1, s1 + qz_r)
            for a, b in (lq, rq):
                ia, ib = int(max(0, np.floor(a / dx))), int(min(len(p), np.ceil(b / dx)))
                seg = p[ia:ib - 1] if b == s0 else p[ia + 1:ib]
                if (seg < gt).any():
                    decode, why = False, "quiet zone"
            if abs(s0 - first_bar) > 3 * x_px:
                decode, why = False, "start off"
    # edge contrast and defects, over elements incl. the quiet zones as spaces
    if elems is not None:
        e = edges[k:k + n_exp + 1]
        bounds = [max(0.0, e[0] - qz_l)] + list(e) + [min((len(p) - 1) * dx, e[-1] + qz_r)]
        refl, erns = [], []
        for j in range(len(bounds) - 1):
            ia, ib = int(np.ceil(bounds[j] / dx)), int(np.floor(bounds[j + 1] / dx)) + 1
            seg = p[ia:ib] if ib > ia else p[max(0, ia - 1):ia + 1]
            is_bar = (j % 2 == 1)
            refl.append(float(seg.min()) if is_bar else float(seg.max()))
            erns.append(ern(seg, is_bar))
        ec = min(abs(refl[j] - refl[j + 1]) for j in range(len(refl) - 1))
        ernmax = max(erns)
    else:
        ec = 0.0
        ernmax = sc
    out.update(GT=gt, ECmin=ec, MOD=ec / sc, Defects=ernmax / sc)
    # decode against the expected pattern, and decodability
    V = 1.0
    if decode and elems is not None:
        total_mod = sum(expected)
        for (i0, n, mods) in chars:
            w = elems[i0:i0 + n]
            S = w.sum()
            em = np.array(expected[i0:i0 + n])
            # edge-to-similar-edge
            e_meas = w[:-1] + w[1:]
            e_exp = em[:-1] + em[1:]
            unit = S / mods
            got = np.round(e_meas / unit)
            if not np.array_equal(got, e_exp):
                decode, why = False, "e-measure mismatch"
                break
            dev = np.abs(e_meas / unit - np.round(e_meas / unit))
            v = float(np.min(1 - 2 * dev))
            # bar-width check (EAN/UPC 1/7, 2/8 ambiguity and two-width codes)
            bars = w[0::2] if True else w
            bexp = em[0::2]
            if abs(bars.sum() / unit - bexp.sum()) > 0.5 * len(bexp):
                decode, why = False, "bar widths"
                break
            if mods == 7 and n == 4:
                first_is_bar = (i0 % 2 == 0)
                key = ("1" if first_is_bar else "0", tuple(int(x) for x in e_exp))
                if key in AMBIG:
                    bi = [j for j in range(4) if (i0 + j) % 2 == 0]
                    db = abs(sum(w[j] for j in bi) / unit - sum(em[j] for j in bi))
                    if db >= 1.0:
                        decode, why = False, "1/7 2/8 bar widths"
                        break
                    v = min(v, 1 - db)
            V = min(V, v)
    out["decode"] = decode
    out["why"] = why
    out["V"] = V if decode else 0.0
    grades = {
        "SC": g_sc(sc),
        "Rmin": 4 if rmin <= 0.5 * rmax else 0,
        "ECmin": 4 if ec >= 0.15 else 0,
        "MOD": g_mod(ec / sc),
        "Defects": g_def(ernmax / sc),
        "Decode": 4 if decode else 0,
        "Decodability": g_dec(V) if decode else 0,
    }
    out["grades"] = grades
    out["grade"] = min(grades.values())
    return out


def grade_symbol(R, box, x_px, expected, chars, quiet, aperture_px, n_scans=10):
    """R: reflectance image; box: (x0, y0, x1, y1) pixels of the bars (first bar edge to last,
    data-bar top to bottom)."""
    Rf = aperture_filter(R, aperture_px)
    x0, y0, x1, y1 = box
    H, W = R.shape
    left = max(0, int(np.floor(x0 - (quiet[0] + 2) * x_px)))
    right = min(W - 1, int(np.ceil(x1 + (quiet[1] + 2) * x_px)))
    dx = 0.25
    xs = np.arange(left, right, dx)
    scans = []
    for i in range(n_scans):
        y = y0 + (y1 - y0) * (0.1 + 0.8 * (i + 0.5) / n_scans)
        p = ndimage.map_coordinates(Rf, [np.full_like(xs, y), xs], order=1)
        r = grade_profile(p, x_px, x0 - left, expected, chars, quiet, dx)
        scans.append(r)
    mean = float(np.mean([s["grade"] for s in scans]))
    worst = {}
    for k in ("SC", "Rmin", "ECmin", "MOD", "Defects", "Decode", "Decodability"):
        worst[k] = min(s["grades"][k] if "grades" in s else 0 for s in scans)
    return {
        "grade": to_letter(mean), "value": round(mean, 2),
        "SC": round(float(np.mean([s["SC"] for s in scans])), 3),
        "Rmin": round(float(np.mean([s["Rmin"] for s in scans])), 3),
        "Rmax": round(float(np.mean([s["Rmax"] for s in scans])), 3),
        "MOD": round(float(np.mean([s.get("MOD", 0) for s in scans])), 3),
        "Defects": round(float(np.mean([s.get("Defects", 1) for s in scans])), 3),
        "decodability": round(float(np.mean([s["V"] for s in scans])), 3),
        "decoded_scans": int(sum(1 for s in scans if s["decode"])),
        "worst": {k: LETTER[v] for k, v in worst.items()},
        "fails": sorted({s["why"] for s in scans if s["why"]}),
    }


def chars_for(fmt, n_elements):
    """character segmentation (first element index, n elements, modules) for decodability."""
    if fmt in ("EAN13", "UPCA"):
        ch = [(3 + 4 * i, 4, 7) for i in range(6)] + [(32 + 4 * i, 4, 7) for i in range(6)]
        return ch
    if fmt == "EAN8":
        return [(3 + 4 * i, 4, 7) for i in range(4)] + [(24 + 4 * i, 4, 7) for i in range(4)]
    if fmt == "UPCE":
        return [(3 + 4 * i, 4, 7) for i in range(6)]
    if fmt == "Code128":
        n = (n_elements - 7) // 6
        return [(6 * i, 6, 11) for i in range(n)] + [(6 * n, 7, 13)]
    raise ValueError(fmt)
