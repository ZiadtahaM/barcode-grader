"""Barcode encoders with known geometry (module units). EAN/UPC and ITF are encoded here (so wrong
check digits and odd wide:narrow ratios are possible); the rest come from bwip-js raw output."""
import json, os, subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
# bwip-js comes from the repo's node_modules (a dev dependency); BENCH_TOOLS names another directory
# that has it in its node_modules (the container in bench/gen/Dockerfile carries its own copy)
TOOLS = os.environ.get("BENCH_TOOLS") or os.path.dirname(os.path.dirname(HERE))


def gs1cd(body):
    s = 0
    for i, ch in enumerate(reversed(body)):
        s += int(ch) * (3 if i % 2 == 0 else 1)
    return str((10 - s % 10) % 10)


def with_cd(body):
    return body + gs1cd(body)


def bad_cd(body):
    good = int(gs1cd(body))
    return body + str((good + 3) % 10)


L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"]
R = ["".join("1" if c == "0" else "0" for c in x) for x in L]
G = [x[::-1] for x in R]
PAR13 = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"]
UPCE_PAR = ["EEEOOO", "EEOEOO", "EEOOEO", "EEOOOE", "EOEEOO", "EOOEEO", "EOOOEE", "EOEOEO", "EOEOOE", "EOOEOE"]


def runs(mods):
    """'0101..' -> elements list starting with a bar: [(x, w, is_bar)]"""
    out, i = [], 0
    while i < len(mods):
        j = i
        while j < len(mods) and mods[j] == mods[i]:
            j += 1
        out.append((i, j - i, mods[i] == "1"))
        i = j
    return out


def ean13(code):
    d = [int(c) for c in code]
    par = PAR13[d[0]]
    m = "101"
    for i in range(6):
        m += (L if par[i] == "L" else G)[d[1 + i]]
    m += "01010"
    for i in range(6):
        m += R[d[7 + i]]
    m += "101"
    return m


def upce_expand(ns, six):
    x = six
    last = x[5]
    if last in "012":
        body = ns + x[0] + x[1] + last + "0000" + x[2] + x[3] + x[4]
    elif last == "3":
        body = ns + x[0] + x[1] + x[2] + "00000" + x[3] + x[4]
    elif last == "4":
        body = ns + x[0] + x[1] + x[2] + x[3] + "00000" + x[4]
    else:
        body = ns + x[0] + x[1] + x[2] + x[3] + x[4] + "0000" + last
    return body


def linear_from_mods(mods, guards):
    """bars with guard-extension flags; guards = list of (m0, m1) module ranges that extend"""
    bars = []
    for x, w, bar in runs(mods):
        if bar:
            ext = any(g0 <= x < g1 for g0, g1 in guards)
            bars.append((x, w, ext))
    return bars


def eanupc(fmt, data):
    """fmt EAN13/UPCA/EAN8/UPCE, data full digits incl. check digit (may be wrong)."""
    if fmt == "EAN13":
        mods = ean13(data)
        return dict(kind="linear", bars=linear_from_mods(mods, [(0, 3), (45, 50), (92, 95)]), width=95, quiet=(11, 7))
    if fmt == "UPCA":
        mods = ean13("0" + data)
        return dict(kind="linear", bars=linear_from_mods(mods, [(0, 10), (45, 50), (85, 95)]), width=95, quiet=(9, 9))
    if fmt == "EAN8":
        d = [int(c) for c in data]
        mods = "101" + "".join(L[x] for x in d[:4]) + "01010" + "".join(R[x] for x in d[4:]) + "101"
        return dict(kind="linear", bars=linear_from_mods(mods, [(0, 3), (31, 36), (64, 67)]), width=67, quiet=(7, 7))
    if fmt == "UPCE":
        ns, six, cd = data[0], data[1:7], int(data[7])
        par = UPCE_PAR[cd]
        if ns == "1":
            par = "".join("O" if p == "E" else "E" for p in par)
        mods = "101" + "".join((G if p == "E" else L)[int(c)] for p, c in zip(par, six)) + "010101"
        return dict(kind="linear", bars=linear_from_mods(mods, [(0, 3), (45, 51)]), width=51, quiet=(9, 7))
    raise ValueError(fmt)


ITF = ["NNWWN", "WNNNW", "NWNNW", "WWNNN", "NNWNW", "WNWNN", "NWWNN", "NNNWW", "WNNWN", "NWNWN"]


def itf(data, ratio=2.5):
    """interleaved 2 of 5 element widths (bar first)."""
    w = lambda c: ratio if c == "W" else 1.0
    els = [1, 1, 1, 1]
    for i in range(0, len(data), 2):
        a, b = ITF[int(data[i])], ITF[int(data[i + 1])]
        for k in range(5):
            els += [w(a[k]), w(b[k])]
    els += [ratio, 1, 1]
    bars, x = [], 0.0
    for i, e in enumerate(els):
        if i % 2 == 0:
            bars.append((x, e, False))
        x += e
    return dict(kind="linear", bars=bars, width=x, quiet=(10, 10), elements=els)


def bwip_many(jobs):
    p = subprocess.run(["node", os.path.join(HERE, "encode.mjs"), TOOLS], input=json.dumps(jobs).encode(), capture_output=True, check=True)
    return json.loads(p.stdout)


def from_bwip(raw, quiet):
    if "error" in raw:
        raise ValueError(raw["error"])
    if "pixs" in raw:
        import numpy as np
        n = len(raw["pixs"]) // raw["pixx"]
        g = np.array(raw["pixs"], dtype=bool).reshape(n, raw["pixx"])
        rh = None
        if n != raw["pixy"]:
            # stacked DataBar: data rows and 1X separator rows
            if n == 3:
                rh = [5, 1, 7]
            else:
                data = [i for i in range(n) if i % 4 == 0]
                h = (raw["pixy"] - (n - len(data))) / len(data)
                rh = [h if i % 4 == 0 else 1 for i in range(n)]
        return dict(kind="matrix", grid=g, width=raw["pixx"], height=raw["pixy"], quiet=(quiet, quiet), row_heights=rh)
    sbs = raw["sbs"]
    bars, x = [], 0.0
    for i, e in enumerate(sbs):
        if i % 2 == 0 and e > 0:
            bars.append((x, float(e), False))
        x += e
    return dict(kind="linear", bars=bars, width=x, quiet=(quiet, quiet), elements=[float(e) for e in sbs])


def elements_of(sym):
    """element widths (bar, space, bar, ...) in modules for a linear symbol"""
    if "elements" in sym:
        return [e for e in sym["elements"]]
    els, x = [], 0.0
    for bx, bw, _ in sym["bars"]:
        if bx > x + 1e-9:
            els.append(bx - x)
        els.append(bw)
        x = bx + bw
    return els
