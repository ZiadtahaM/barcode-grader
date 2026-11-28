// Measuring one code in a close-up picture of it: the symbol's width and X-dimension, bar height,
// the clear space each side and the colours of bars and background, from a close-up drawn at print
// resolution (find.ts). The rules applied to the numbers live in ./symbols.ts.
import type { SymbolSpec } from "./symbols.js";

export type Pt = { x: number; y: number };

export type Crop = {
  data: Uint8ClampedArray; width: number; height: number;
  /** pixels per millimetre, or null when the file has no print size */
  pxPerMm: number | null;
  /** crop sides that are the page's own edge */
  pageEdge: { left: boolean; right: boolean; top: boolean; bottom: boolean };
};
type Side = "left" | "right" | "top" | "bottom";
export type Measured = {
  xPx: number | null;
  widthPx: number | null;
  heightPx: number | null;
  barHeightPx: number | null;
  ratio: number | null;
  /** clear space in X; null when it couldn't be measured */
  quiet: { left: number | null; right: number | null; top?: number | null; bottom?: number | null; edge: Side[] };
  colour: { bar: [number, number, number]; space: [number, number, number] } | null;
  /** ITF: bearer bars, top and bottom thickness in pixels (null: none), and whether they close into a frame */
  bearer?: { top: number | null; bottom: number | null; left: boolean; right: boolean };
  /** EAN/UPC: whether anything is printed where its digits go (under the bars, or over them); null when the close-up doesn't hold that band */
  hriInk?: boolean | null;
  /** drawing: the symbol and each side's required quiet zone, polygons in crop pixels */
  shapes: { symbol: Pt[]; zones: { side: Side; poly: Pt[]; short: boolean }[] };
};

const add = (a: Pt, b: Pt, k = 1): Pt => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: Pt) => Math.hypot(a.x, a.y);
const unit = (a: Pt): Pt => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const median = (xs: number[]) => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]!; };

function sampler(c: Crop) {
  const { data, width: w, height: h } = c;
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = (data[i * 4]! * 0.299 + data[i * 4 + 1]! * 0.587 + data[i * 4 + 2]! * 0.114) / 255;
  const inside = (p: Pt) => p.x >= 0 && p.y >= 0 && p.x <= w - 1 && p.y <= h - 1;
  const lum = (p: Pt) => {
    const x = Math.max(0, Math.min(w - 1.001, p.x)), y = Math.max(0, Math.min(h - 1.001, p.y));
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (L[i]! * (1 - fx) + L[i + 1]! * fx) * (1 - fy) + (L[i + w]! * (1 - fx) + L[i + w + 1]! * fx) * fy;
  };
  const rgb = (p: Pt): [number, number, number] => {
    const i = (Math.round(Math.max(0, Math.min(h - 1, p.y))) * w + Math.round(Math.max(0, Math.min(w - 1, p.x)))) * 4;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  };
  /** which crop side a point left through */
  const exitSide = (p: Pt): Side => (p.x < 0 ? "left" : p.x > w - 1 ? "right" : p.y < 0 ? "top" : "bottom");
  return { lum, rgb, inside, exitSide };
}

const mean = (list: [number, number, number][]): [number, number, number] | null => {
  if (!list.length) return null;
  const s = [0, 0, 0];
  for (const c of list) { s[0]! += c[0]; s[1]! += c[1]; s[2]! += c[2]; }
  return [s[0]! / list.length, s[1]! / list.length, s[2]! / list.length];
};

/** Walk from `from` along `dir` until a dark pixel; the clear distance in pixels, and whether the page edge stopped it. */
function clearRun(S: ReturnType<typeof sampler>, crop: Crop, from: Pt, dir: Pt, max: number, thr: number): { d: number; edge: Side | null; capped: boolean } {
  for (let t = 0.5; t <= max; t += 0.5) {
    const p = add(from, dir, t);
    if (!S.inside(p)) {
      const side = S.exitSide(p);
      return crop.pageEdge[side] ? { d: t, edge: side, capped: false } : { d: max, edge: null, capped: true };
    }
    if (S.lum(p) < thr) return { d: t - 0.25, edge: null, capped: false };
  }
  return { d: max, edge: null, capped: true };
}

/** Crossings of the threshold along a line: position (subpixel) and whether it goes into a bar. */
function crossings(S: ReturnType<typeof sampler>, o: Pt, u: Pt, t0: number, t1: number, thr: number) {
  const out: { t: number; fall: boolean }[] = [];
  const step = 0.25;
  let prev = S.lum(add(o, u, t0));
  for (let t = t0 + step; t <= t1; t += step) {
    const v = S.lum(add(o, u, t));
    if ((prev >= thr) !== (v >= thr)) out.push({ t: t - step + (step * (prev - thr)) / (prev - v), fall: v < thr });
    prev = v;
  }
  return out;
}

/** Two widths (narrow and wide) from a list of element widths. */
function twoWidths(ws: number[]): { narrow: number; wide: number; nN: number; nW: number } | null {
  if (ws.length < 6) return null;
  let a = Math.min(...ws), b = Math.max(...ws);
  for (let k = 0; k < 12; k++) {
    const A = ws.filter((w) => Math.abs(w - a) <= Math.abs(w - b)), B = ws.filter((w) => Math.abs(w - a) > Math.abs(w - b));
    if (!A.length || !B.length) return null;
    a = A.reduce((s, x) => s + x, 0) / A.length; b = B.reduce((s, x) => s + x, 0) / B.length;
  }
  const nN = ws.filter((w) => Math.abs(w - a) <= Math.abs(w - b)).length;
  return { narrow: a, wide: b, nN, nW: ws.length - nN };
}

/**
 * Modules from the first bar to the last of a GS1 DataBar row (ISO/IEC 24724): its elements are 1
 * to 9 modules wide, so the narrowest elements give X and each element rounds to whole modules.
 * Omnidirectional measures 95X bar to bar, each row of Stacked 48X, Limited 73X.
 */
export function dataBarModules(elements: number[], format: string): number | null {
  const ws = elements.filter((w) => w > 0).sort((a, b) => a - b);
  if (ws.length < 10) return null;
  const p10 = ws[Math.floor(ws.length * 0.1)]!;
  let x = median(ws.filter((w) => w <= p10 * 1.45));
  const total = ws.reduce((a, b) => a + b, 0);
  let m = 0;
  for (let k = 0; k < 4; k++) { m = ws.reduce((a, w) => a + Math.max(1, Math.round(w / x)), 0); x = total / m; }
  return m;
}

export function measureLinear(crop: Crop, corners: [Pt, Pt, Pt, Pt], format: string, spec: SymbolSpec | null): Measured {
  const S = sampler(crop);
  const [TL, TR, , BL] = corners;
  const u = unit(sub(TR, TL)), v = unit(sub(BL, TL));
  const L = len(sub(TR, TL)), H0 = Math.max(4, len(sub(BL, TL)));
  const lineAt = (vv: number) => add(TL, v, vv);
  // threshold halfway between the darkest bar and the lightest space on the middle line
  let lo = 1, hi = 0;
  for (let t = 0; t <= L; t += 0.5) { const l = S.lum(add(lineAt(H0 / 2), u, t)); lo = Math.min(lo, l); hi = Math.max(hi, l); }
  const thr = (lo + hi) / 2;
  // the symbol's first and last bar edge, on a few lines across the middle
  const starts: number[] = [], ends: number[] = [], counts: number[] = [];
  let elements: number[] = [];
  const slack = Math.max(3, L * 0.03);
  // stacked GS1 DataBar (Stacked Omnidirectional, Expanded Stacked): read the top row only
  const stacked = format.startsWith("DataBar") && H0 / L > 0.6;
  const lines = stacked ? [0.08, 0.1, 0.12, 0.14, 0.16] : [0.3, 0.4, 0.5, 0.6, 0.7];
  for (const f of lines) {
    const o = lineAt(H0 * f);
    const xs = crossings(S, o, u, -slack, L + slack, thr);
    const first = xs.filter((c) => c.fall).sort((a, b) => Math.abs(a.t) - Math.abs(b.t))[0];
    const last = xs.filter((c) => !c.fall).sort((a, b) => Math.abs(a.t - L) - Math.abs(b.t - L))[0];
    if (!first || !last || last.t <= first.t) continue;
    const inner = xs.filter((c) => c.t >= first.t - 0.01 && c.t <= last.t + 0.01);
    starts.push(first.t); ends.push(last.t); counts.push(inner.length - 1);
    if (f === lines[2] || !elements.length) elements = inner.slice(1).map((c, i) => c.t - inner[i]!.t);
  }
  const empty: Measured = { xPx: null, widthPx: null, heightPx: null, barHeightPx: null, ratio: null, quiet: { left: null, right: null, edge: [] }, colour: null, shapes: { symbol: corners, zones: [] } };
  if (!starts.length) return empty;
  const s0 = median(starts), s1 = median(ends), N = median(counts);
  const widthPx = s1 - s0;

  // modules → X
  let modules: number | null = spec?.modules ?? null;
  let ratio: number | null = null;
  if (!modules && format === "Code128" && (N - 7) % 6 === 0 && N > 7) modules = (11 * (N - 7)) / 6 + 13;
  // Code 93: every character is three bars and three spaces in 9 modules, then a one-module termination bar
  if (!modules && format === "Code93" && (N - 1) % 6 === 0 && N > 1) modules = (9 * (N - 1)) / 6 + 1;
  if (!modules && ["ITF", "ITF14", "Code39", "Codabar"].includes(format)) {
    const tw = twoWidths(elements);
    if (tw && tw.wide / tw.narrow > 1.7) { ratio = tw.wide / tw.narrow; modules = tw.nN + tw.nW * ratio; }
  }
  if (!modules && format.startsWith("DataBar")) modules = dataBarModules(elements, format);
  // no module count known for this symbology: the narrowest elements stand in for X while the bars
  // are measured, and no X-dimension is reported
  const guessed = !modules;
  if (!modules) {
    const tw = twoWidths(elements);
    const narrow = tw ? tw.narrow : Math.min(...elements);
    modules = Math.max(1, Math.round(widthPx / narrow));
  }
  const xPx = widthPx / modules;

  // bar height: from the middle line, how far each bar stays dark up and down
  const mid = stacked ? H0 * 0.12 : H0 / 2;
  const tops: number[] = [], bottoms: number[] = [];
  const maxRun = Math.max(crop.width, crop.height);
  const bars: number[] = [];
  {
    const xs = crossings(S, lineAt(mid), u, s0 - 0.5, s1 + 0.5, thr);
    for (let i = 0; i + 1 < xs.length; i++) if (xs[i]!.fall && xs[i + 1]!.t - xs[i]!.t >= 1.2) bars.push((xs[i]!.t + xs[i + 1]!.t) / 2);
  }
  for (const t of bars) {
    const c = add(lineAt(mid), u, t);
    let up = 0, down = 0;
    while (up < maxRun && S.inside(add(c, v, -(up + 0.5))) && S.lum(add(c, v, -(up + 0.5))) < thr) up += 0.5;
    while (down < maxRun && S.inside(add(c, v, down + 0.5)) && S.lum(add(c, v, down + 0.5)) < thr) down += 0.5;
    tops.push(mid - up); bottoms.push(mid + down);
  }
  // data bars are the majority; guard bars run longer
  const heights = tops.map((t, i) => bottoms[i]! - t);
  const hMed = median(heights);
  const typical = heights.map((h, i) => ({ h, i })).filter((x) => Math.abs(x.h - hMed) <= Math.max(1, hMed * 0.03));
  let top = median(typical.map((x) => tops[x.i]!)), bottom = median(typical.map((x) => bottoms[x.i]!));
  // ITF-14 bearer bars (GS1 General Specifications §5.3.2.4): a dark band across the whole symbol
  // touching the bars' tops and bottoms, often a full frame. The bars stop where it starts.
  let bearer: Measured["bearer"];
  if (/^ITF/.test(format) && Number.isFinite(top) && Number.isFinite(bottom)) {
    const step = Math.max(0.5, xPx / 4);
    const darkAcross = (vv: number) => { let n = 0, d = 0; for (let t = s0 - 2 * xPx; t <= s1 + 2 * xPx; t += step) { n++; if (S.lum(add(lineAt(vv), u, t)) < thr) d++; } return d / n; };
    const band = (from: number, dir: 1 | -1) => { let t = 0; while (t < 25 * xPx && darkAcross(from + dir * (t + 0.5)) > 0.9) t += 0.5; return t; };
    const tTop = band(top, 1), tBot = band(bottom, -1);
    const real = (t: number) => t >= Math.max(1.5, xPx * 0.5);
    // a frame: the first dark thing left (right) of the bars runs the full bar height
    const side = (dir: 1 | -1) => {
      const midLine = lineAt((top + bottom) / 2);
      const from = dir < 0 ? s0 : s1;
      let t = 1;
      while (t < 30 * xPx && S.lum(add(midLine, u, from + dir * t)) >= thr) t += 0.5;
      if (t >= 30 * xPx) return false;
      let n = 0, d = 0;
      for (let vv = top + tTop; vv <= bottom - tBot; vv += step) { n++; if (S.lum(add(lineAt(vv), u, from + dir * (t + 0.5))) < thr) d++; }
      return n > 4 && d / n > 0.95;
    };
    bearer = { top: real(tTop) ? tTop : null, bottom: real(tBot) ? tBot : null, left: side(-1), right: side(1) };
    if (bearer.top) top += tTop;
    if (bearer.bottom) bottom -= tBot;
  }
  // a stacked symbol's row height isn't its bar height: not judged
  const barH = Number.isFinite(hMed) && !stacked ? bottom - top : null;
  const hriInk = /^(EAN13|UPCA|EAN8|UPCE)$/.test(format) && barH ? inkBesideBars(S, lineAt, u, { s0, s1, top, bottom, xPx, thr }) : undefined;

  // quiet zones across the middle 70% of the bar height (clear of the digits under the bars)
  const need = spec?.quiet ?? { left: 10, right: 10 };
  const q: Measured["quiet"] = { left: null, right: null, edge: [] };
  const bandTop = barH ? top + barH * 0.15 : stacked ? H0 * 0.04 : H0 * 0.2, bandBot = barH ? bottom - barH * 0.15 : stacked ? H0 * 0.2 : H0 * 0.8;
  for (const side of ["left", "right"] as const) {
    const max = (need[side] + 4) * xPx;
    let least = Infinity, edge: Side | null = null;
    for (let k = 0; k <= 8; k++) {
      const vv = bandTop + ((bandBot - bandTop) * k) / 8;
      const from = add(lineAt(vv), u, side === "left" ? s0 : s1);
      const r = clearRun(S, crop, from, side === "left" ? { x: -u.x, y: -u.y } : u, max, thr);
      if (r.d < least) { least = r.d; edge = r.edge; }
    }
    if (Number.isFinite(least)) q[side] = least / xPx;
    if (edge) q.edge.push(side);
  }

  // colours: bar centres and space centres on the middle lines, plus the clear space
  const barC: [number, number, number][] = [], spaceC: [number, number, number][] = [];
  for (const f of [0.35, 0.5, 0.65]) {
    const o = lineAt(barH ? top + barH * f : H0 * f);
    const xs = crossings(S, o, u, s0 - 0.5, s1 + 0.5, thr);
    for (let i = 0; i + 1 < xs.length; i++) {
      const w = xs[i + 1]!.t - xs[i]!.t;
      if (w < 2) continue;
      (xs[i]!.fall ? barC : spaceC).push(S.rgb(add(o, u, (xs[i]!.t + xs[i + 1]!.t) / 2)));
    }
    if ((q.left ?? 0) >= 3) for (let k = 1; k <= 2; k++) spaceC.push(S.rgb(add(o, u, s0 - k * xPx)));
    if ((q.right ?? 0) >= 3) for (let k = 1; k <= 2; k++) spaceC.push(S.rgb(add(o, u, s1 + k * xPx)));
  }
  const bar = mean(barC), space = mean(spaceC);

  const yTop = barH ? top : 0, yBot = barH ? bottom : H0;
  const box = (a: number, b: number): Pt[] => [add(lineAt(yTop), u, a), add(lineAt(yTop), u, b), add(lineAt(yBot), u, b), add(lineAt(yBot), u, a)];
  const zones = (["left", "right"] as const).map((side) => ({
    side,
    poly: side === "left" ? box(s0 - need.left * xPx, s0) : box(s1, s1 + need.right * xPx),
    short: q[side] != null && q[side]! < need[side] - 0.5,
  }));
  return {
    xPx: guessed ? null : xPx, widthPx, heightPx: barH, barHeightPx: barH, ratio, ...(bearer ? { bearer } : {}), ...(hriInk !== undefined ? { hriInk } : {}),
    quiet: q, colour: bar && space ? { bar, space } : null,
    shapes: { symbol: box(s0, s1), zones },
  };
}

/**
 * Modules across a PDF417 or MicroPDF417 symbol, from the pattern every row starts with. A PDF417
 * row opens with the start pattern, 17 modules in 8 elements (81111113); a MicroPDF417 row with a
 * row address pattern, 10 modules in 6 elements (ISO/IEC 15438, ISO/IEC 24728; clause numbers not
 * verified). The pattern's measured width gives X, and the symbol's width over X the count. Null
 * when no row reads cleanly.
 */
export function rowSymbolModules(crop: Crop, corners: [Pt, Pt, Pt, Pt], format: string): number | null {
  const S = sampler(crop);
  const [TL, TR, , BL] = corners;
  const u = unit(sub(TR, TL)), v = unit(sub(BL, TL));
  const L = len(sub(TR, TL)), H = len(sub(BL, TL));
  if (L < 20 || H < 4) return null;
  const [elements, modules] = /^MicroPDF417$/.test(format) ? [6, 10] : [8, 17];
  let lo = 1, hi = 0;
  for (let t = 0; t <= L; t += 0.5) { const l = S.lum(add(add(TL, v, H / 2), u, t)); lo = Math.min(lo, l); hi = Math.max(hi, l); }
  const thr = (lo + hi) / 2;
  const xs: number[] = [], widths: number[] = [];
  const slack = Math.max(3, L * 0.03);
  for (let f = 0.06; f < 0.95; f += 0.04) {
    const o = add(TL, v, H * f);
    const cr = crossings(S, o, u, -slack, L + slack, thr);
    const first = cr.findIndex((c) => c.fall && Math.abs(c.t) <= slack);
    const last = [...cr].reverse().find((c) => !c.fall && Math.abs(c.t - L) <= slack);
    if (first < 0 || !last || !cr[first + elements]) continue;
    xs.push((cr[first + elements]!.t - cr[first]!.t) / modules);
    widths.push(last.t - cr[first]!.t);
  }
  if (xs.length < 3) return null;
  const x = median(xs), w = median(widths);
  const n = Math.round(w / x);
  return n >= modules * 2 ? n : null;
}

/**
 * Modules across an Aztec symbol with `layers` data layers: 11 + 4 × layers in the compact form
 * (up to four layers), 15 + 4 × layers plus its reference grid lines in the full form (ISO/IEC
 * 24778; clause numbers not verified). The decoder doesn't say which form it read, so the bullseye
 * tells: nine modules across in a compact symbol, thirteen in a full one. Null when neither fits.
 */
export function aztecModules(crop: Pick<Crop, "data" | "width" | "height">, corners: Pt[], layers: number): number | null {
  const S = sampler({ ...crop, pxPerMm: null, pageEdge: { left: false, right: false, top: false, bottom: false } });
  const [TL, TR, BR, BL] = corners as [Pt, Pt, Pt, Pt];
  const centre = { x: (TL.x + TR.x + BR.x + BL.x) / 4, y: (TL.y + TR.y + BR.y + BL.y) / 4 };
  const side = (len(sub(TR, TL)) + len(sub(BR, BL)) + len(sub(BL, TL)) + len(sub(BR, TR))) / 4;
  const u = unit(sub(TR, TL)), v = unit(sub(BL, TL));
  const base = 14 + 4 * layers;
  const full = base + 1 + 2 * Math.floor((base / 2 - 1) / 15), compact = layers <= 4 ? 11 + 4 * layers : null;
  let lo = 1, hi = 0;
  for (let t = -side / 2; t <= side / 2; t += 0.5) { const l = S.lum(add(centre, u, t)); lo = Math.min(lo, l); hi = Math.max(hi, l); }
  const thr = (lo + hi) / 2;
  // the bullseye: rings one module wide, dark at the centre and at every even distance from it
  const fits = (size: number, rings: number) => {
    const x = side / size;
    for (let r = 0; r <= rings; r++) for (const d of [u, v, { x: -u.x, y: -u.y }, { x: -v.x, y: -v.y }]) {
      if ((S.lum(add(centre, d, r * x)) < thr) !== (r % 2 === 0)) return false;
    }
    return true;
  };
  const isFull = fits(full, 6), isCompact = compact !== null && fits(compact, 4);
  if (isFull === isCompact) return null;
  return isFull ? full : compact;
}

export function measureMatrix(crop: Crop, corners: [Pt, Pt, Pt, Pt], modules: number, spec: SymbolSpec | null): Measured {
  const S = sampler(crop);
  const [TL, TR, BR, BL] = corners;
  const sides = [len(sub(TR, TL)), len(sub(BR, TR)), len(sub(BR, BL)), len(sub(BL, TL))];
  const widthPx = (sides[0]! + sides[2]!) / 2, heightPx = (sides[1]! + sides[3]!) / 2;
  const xPx = modules > 0 ? widthPx / modules : null;
  const centre = { x: (TL.x + TR.x + BR.x + BL.x) / 4, y: (TL.y + TR.y + BR.y + BL.y) / 4 };
  // threshold and colours from the symbol itself
  const vals: { l: number; c: [number, number, number] }[] = [];
  for (let i = 0.05; i < 1; i += 0.03) for (let j = 0.05; j < 1; j += 0.03) {
    const top = add(TL, sub(TR, TL), i), bot = add(BL, sub(BR, BL), i);
    const p = add(top, sub(bot, top), j);
    vals.push({ l: S.lum(p), c: S.rgb(p) });
  }
  const lo = Math.min(...vals.map((x) => x.l)), hi = Math.max(...vals.map((x) => x.l));
  const thr = (lo + hi) / 2;
  const need = spec?.quiet.left ?? 1;
  const q: Measured["quiet"] = { left: null, right: null, top: null, bottom: null, edge: [] };
  const zones: Measured["shapes"]["zones"] = [];
  if (xPx) {
    const edges: [Side, Pt, Pt][] = [["top", TL, TR], ["right", TR, BR], ["bottom", BR, BL], ["left", BL, TL]];
    for (const [side, a, b] of edges) {
      const along = sub(b, a);
      const midPt = add(a, along, 0.5);
      const out = unit(sub(midPt, centre));
      // outward normal: perpendicular to the side, pointing away from the centre
      let n = unit({ x: -along.y, y: along.x });
      if (n.x * out.x + n.y * out.y < 0) n = { x: -n.x, y: -n.y };
      let least = Infinity, edge: Side | null = null;
      for (let k = 1; k < 16; k++) {
        const p = add(add(a, along, k / 16), n, 0.3 * xPx);
        const r = clearRun(S, crop, p, n, (need + 4) * xPx, thr);
        if (r.d + 0.3 * xPx < least) { least = r.d + 0.3 * xPx; edge = r.edge; }
      }
      q[side] = least / xPx;
      if (edge) q.edge.push(side);
      const d = need * xPx;
      zones.push({ side, poly: [a, b, add(b, n, d), add(a, n, d)], short: q[side]! < need - 0.5 });
    }
  }
  const darks = vals.filter((x) => x.l < thr - 0.05).map((x) => x.c), lights = vals.filter((x) => x.l > thr + 0.05).map((x) => x.c);
  const bar = mean(darks), space = mean(lights);
  return {
    xPx, widthPx, heightPx, barHeightPx: null, ratio: null, quiet: q,
    colour: bar && space ? { bar, space } : null,
    shapes: { symbol: corners, zones },
  };
}

/**
 * Is anything printed where an EAN/UPC's digits go? The band from just under the data bars to
 * about the height of the digits (2.75 mm at 100%: some 9X), and the same band over the bars (some
 * packs print the number on top), between the long guard bars and the outer characters a UPC-A
 * draws long. True when either band holds ink; null when the close-up stops short of both.
 */
function inkBesideBars(S: ReturnType<typeof sampler>, lineAt: (v: number) => Pt, u: Pt, o: { s0: number; s1: number; top: number; bottom: number; xPx: number; thr: number }): boolean | null {
  const { s0, s1, xPx: X } = o;
  const mid = (s0 + s1) / 2;
  const band = (from: number, to: number): boolean | null => {
    let n = 0, dark = 0, outside = 0;
    for (let v = from; v <= to; v += Math.max(0.5, X / 3)) {
      for (let t = s0 + 11 * X; t <= s1 - 11 * X; t += Math.max(0.5, X / 3)) {
        if (Math.abs(t - mid) < 3.5 * X) continue;
        const p = add(lineAt(v), u, t);
        n++;
        if (!S.inside(p)) { outside++; continue; }
        // any ink, however faint or blurred: darker than halfway from the threshold to white
        if (S.lum(p) < o.thr + (1 - o.thr) / 2) dark++;
      }
    }
    if (!n || outside > n * 0.3) return null;
    return dark / (n - outside) > 0.01;
  };
  const below = band(o.bottom + X, o.bottom + 14 * X), above = band(o.top - 14 * X, o.top - X);
  if (below === true || above === true) return true;
  return below === null && above === null ? null : false;
}
