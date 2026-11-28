// A predicted print-quality grade from the artwork, after ISO/IEC 15416 (linear bar codes) and
// ISO/IEC 15415 (2D symbols). A verifier grades a printed code with a calibrated aperture and
// 660 nm light; here the same parameters are computed from the close-up drawn from the original
// file at print resolution (find.ts): reflectance is the linear red channel (scanners
// light the code in red, so red ink reads as white), averaged over a circular synthetic aperture
// sized to the code's X-dimension. It predicts what the artwork allows before print gain, substrate
// and press variation take their share: never a verification of the printed code.
//
// Grades are numeric 4–0 (A–F) as the standards give them; a linear symbol's grade is the mean of
// ten scan grades across the bar height, a 2D symbol's the lowest parameter grade.
import type { Crop, Pt } from "./measure.js";

export type Letter = "A" | "B" | "C" | "D" | "F";
/** Grade letters: 3.5–4.0 A, 2.5 B, 1.5 C, 0.5 D, below that F (GenSpecs Table 5-43 gives 1.5 = C and 0.5 = D; the rest is ISO/IEC 15416 and 15415, clause not verified). */
export const letterOf = (g: number): Letter => (g >= 3.5 ? "A" : g >= 2.5 ? "B" : g >= 1.5 ? "C" : g >= 0.5 ? "D" : "F");

/** 4/3/2/1/0 from four thresholds; `lowerIsBetter` for defects and non-uniformities. */
function band(v: number, cuts: [number, number, number, number], lowerIsBetter = false): number {
  for (let i = 0; i < 4; i++) if (lowerIsBetter ? v <= cuts[i]! + 1e-9 : v >= cuts[i]! - 1e-9) return 4 - i;
  return 0;
}

// ---------- reflectance from the close-up ----------

/** sRGB 0–255 to linear reflectance 0–1 (IEC 61966-2-1). */
export const reflectance = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const LIN = Float32Array.from({ length: 256 }, (_, i) => reflectance(i));

/**
 * Reflectance under 660 nm light at any point, averaged over a circular aperture: the red channel,
 * linearised, bilinear between pixels. Returns null outside the crop. `linear: false` keeps the
 * encoded values instead: renderers anti-alias edges in encoded values, so that's where an edge's
 * pixel coverage reads true (for measuring bar widths, not reflectance).
 */
export function redSampler(crop: Pick<Crop, "data" | "width" | "height">, linear = true) {
  const { data, width: w, height: h } = crop;
  const R = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) R[i] = linear ? LIN[data[i * 4]!]! : data[i * 4]! / 255;
  const at = (x: number, y: number) => {
    const cx = Math.max(0, Math.min(w - 1.001, x)), cy = Math.max(0, Math.min(h - 1.001, y));
    const x0 = Math.floor(cx), y0 = Math.floor(cy), fx = cx - x0, fy = cy - y0, i = y0 * w + x0;
    return (R[i]! * (1 - fx) + R[i + 1]! * fx) * (1 - fy) + (R[i + w]! * (1 - fx) + R[i + w + 1]! * fx) * fy;
  };
  const offsets = new Map<number, Pt[]>();
  const disk = (diameterPx: number) => {
    const key = Math.round(diameterPx * 100);
    let o = offsets.get(key);
    if (!o) {
      const r = diameterPx / 2;
      o = [];
      if (r < 0.35) o.push({ x: 0, y: 0 });
      else {
        const g = Math.max(0.2, r / 4);
        for (let dy = -r; dy <= r + 1e-9; dy += g) for (let dx = -r; dx <= r + 1e-9; dx += g) if (dx * dx + dy * dy <= r * r + 1e-9) o.push({ x: dx, y: dy });
      }
      offsets.set(key, o);
    }
    return o;
  };
  const inside = (p: Pt) => p.x >= -0.5 && p.y >= -0.5 && p.x <= w - 0.5 && p.y <= h - 0.5;
  /** reflectance through an aperture of `diameterPx` centred on p */
  const sample = (p: Pt, diameterPx = 0) => {
    if (!inside(p)) return null;
    const o = disk(diameterPx);
    let s = 0;
    for (const d of o) s += at(p.x + d.x, p.y + d.y);
    return s / o.length;
  };
  return { sample, inside };
}

// ---------- linear symbols: ISO/IEC 15416 ----------

/** Which reference decode algorithm gives decodability: EAN/UPC (ISO/IEC 15420), Code 128 (15417), two-width (ITF 16390, Code 39 16388). */
export type Decoder = "upcean" | "code128" | "twoWidth" | null;

export function decoderFor(format: string): Decoder {
  if (/^(UPCA|UPCE|EAN13|EAN8)$/.test(format)) return "upcean";
  if (format === "Code128") return "code128";
  if (/^(ITF|ITF14|Code39|Code39Std|Code39Ext|Codabar)$/.test(format)) return "twoWidth";
  return null;
}

/** Bars and spaces between the quiet zones a decodable scan has, when the symbology fixes it. */
export function elementsValid(format: string, n: number): boolean {
  switch (format) {
    case "UPCA": case "EAN13": return n === 59;
    case "EAN8": return n === 43;
    case "UPCE": return n === 33;
    case "Code128": return n >= 19 && (n - 7) % 6 === 0;
    case "ITF14": return n === 77;
    case "ITF": return n >= 17 && (n - 7) % 10 === 0;
    case "Code39": case "Code39Std": case "Code39Ext": return n >= 29 && (n + 1) % 10 === 0;
    default: return n >= 3 && n % 2 === 1;
  }
}

export type LinearParam = "decode" | "rmin" | "sc" | "ecmin" | "mod" | "defects" | "decodability";
export type ScanResult = {
  rmin: number; rmax: number;
  /** symbol contrast Rmax − Rmin */
  sc: number;
  /** the smallest edge contrast between neighbouring elements (quiet zones included) */
  ecmin: number;
  /** modulation ECmin / SC */
  mod: number;
  /** ERNmax / SC */
  defects: number;
  /** null when the symbology has no reference decode algorithm here */
  decodability: number | null;
  decode: boolean;
  /** why decode failed */
  decodeWhy?: "elements" | "characters";
  grades: Record<LinearParam, number>;
  /** the lowest parameter grade */
  grade: number;
  /** element edges in profile samples, quiet zone to quiet zone */
  edges: number[];
  /** whether each element between consecutive edges is a bar */
  bars: boolean[];
};

type Seg = { start: number; end: number; bar: boolean; ext: number; extAt: number };

/** Runs above and below the global threshold (spaces and bars), each with its extreme. */
function segments(r: ArrayLike<number>, gt: number): Seg[] {
  const out: Seg[] = [];
  let start = 0;
  for (let i = 1; i <= r.length; i++) {
    if (i < r.length && (r[i]! < gt) === (r[start]! < gt)) continue;
    const bar = r[start]! < gt;
    let ext = r[start]!, extAt = start;
    for (let k = start; k < i; k++) if (bar ? r[k]! < ext : r[k]! > ext) { ext = r[k]!; extAt = k; }
    out.push({ start, end: i, bar, ext, extAt });
    start = i;
  }
  return out;
}

/** An edge between two elements: where the profile crosses halfway between their extremes (ISO/IEC 15416, edge determination; clause not verified). */
function edgeBetween(r: ArrayLike<number>, a: Seg, b: Seg): number {
  const t = (a.ext + b.ext) / 2;
  for (let i = a.extAt; i < b.extAt; i++) {
    const p = r[i]!, q = r[i + 1]!;
    if ((p - t) * (q - t) <= 0 && p !== q) return i + (p - t) / (p - q);
  }
  return b.start;
}

/** Element reflectance non-uniformity: the deepest valley inside a space or highest peak inside a bar (ISO/IEC 15416, defects; clause not verified). */
function ern(r: ArrayLike<number>, s: Seg): number {
  let worst = 0;
  for (let i = Math.max(1, s.start + 1); i < Math.min(r.length - 1, s.end - 1); i++) {
    const v = r[i]!;
    if (s.bar ? v > r[i - 1]! && v >= r[i + 1]! : v < r[i - 1]! && v <= r[i + 1]!) worst = Math.max(worst, s.bar ? v - s.ext : s.ext - v);
  }
  return worst;
}

/** 1 when T sits on a whole number of modules, 0 at the half-module boundary of the reference decode. */
const margin = (t: number, p: number, modules: number) => { const m = (modules * t) / p; return Math.max(0, 1 - 2 * Math.abs(m - Math.round(m))); };

/**
 * Decodability from element widths (bars and spaces between the quiet zones), after each
 * symbology's reference decode algorithm: edge-to-similar-edge distances against the half-module
 * thresholds (EAN/UPC: 7 modules a character, ISO/IEC 15420; Code 128: 11, ISO/IEC 15417), or the
 * wide/narrow threshold (ITF, Code 39). 1 is a perfect symbol; 0 sits on a decision threshold.
 */
export function decodability(widths: number[], decoder: Decoder): { v: number; ok: boolean } | null {
  if (!decoder) return null;
  if (decoder === "upcean") {
    const n = widths.length;
    const chars = n === 59 ? [...range(3, 27, 4), ...range(32, 56, 4)] : n === 43 ? [...range(3, 19, 4), ...range(24, 40, 4)] : n === 33 ? range(3, 27, 4) : null;
    if (!chars) return { v: 0, ok: false };
    let v = 1, ok = true;
    // the right half (after the centre guard) starts each character with a bar
    const rightFrom = n === 59 ? 32 : n === 43 ? 24 : Infinity;
    for (const c of chars) {
      const w = widths.slice(c, c + 4), p = w[0]! + w[1]! + w[2]! + w[3]!;
      const e = [w[0]! + w[1]!, w[1]! + w[2]!].map((t) => Math.round((7 * t) / p));
      for (const t of [w[0]! + w[1]!, w[1]! + w[2]!]) {
        const m = Math.round((7 * t) / p);
        if (m < 2 || m > 5) ok = false;
        v = Math.min(v, margin(t, p, 7));
      }
      // 1 and 7, 2 and 8 share their edge-to-similar-edge measurements: the reference decode tells
      // them apart by the bars' total width, two modules apart, so gain eats into this margin first
      const mid = barSumThreshold(e[0]!, e[1]!, c >= rightFrom);
      if (mid !== null) {
        const bars = c >= rightFrom ? w[0]! + w[2]! : w[1]! + w[3]!;
        v = Math.min(v, Math.min(1, Math.abs((7 * bars) / p - mid)));
      }
    }
    return { v, ok };
  }
  if (decoder === "code128") {
    const n = widths.length;
    if (n < 13 || (n - 7) % 6 !== 0) return { v: 0, ok: false };
    let v = 1, ok = true;
    for (let c = 0; c + 6 <= n - 1; c += 6) {
      const w = widths.slice(c, c + 6), p = w.reduce((a, b) => a + b, 0);
      for (let j = 0; j < 4; j++) {
        const t = w[j]! + w[j + 1]!, m = Math.round((11 * t) / p);
        if (m < 2 || m > 7) ok = false;
        v = Math.min(v, margin(t, p, 11));
      }
    }
    return { v, ok };
  }
  // two widths: a threshold midway between the narrow and wide means
  const tw = twoMeans(widths);
  if (!tw) return { v: 0, ok: false };
  const rt = (tw.narrow + tw.wide) / 2, half = (tw.wide - tw.narrow) / 2;
  let v = 1;
  for (const w of widths) v = Math.min(v, Math.abs(w - rt) / half);
  return { v: Math.min(1, v), ok: tw.wide / tw.narrow >= 1.8 };
}

/**
 * The bar-width threshold (modules) that separates 1 from 7 and 2 from 8 in EAN/UPC (ISO/IEC 15420
 * reference decode), for a character's rounded edge measurements; null for the other digits. Left
 * half: set A's 1/7 (4,4) and 2/8 (3,3) have bars of 3 and 5 modules, set B's (3,4) and (4,3) 4 and
 * 2; right half (set C): (4,4) and (3,3), bars of 4 and 2.
 */
export function barSumThreshold(e1: number, e2: number, right: boolean): number | null {
  const pair = `${e1}${e2}`;
  if (right) return pair === "44" || pair === "33" ? 3 : null;
  return pair === "44" || pair === "33" ? 4 : pair === "34" || pair === "43" ? 3 : null;
}

const range = (a: number, b: number, s: number) => { const out: number[] = []; for (let i = a; i < b; i += s) out.push(i); return out; };

function twoMeans(ws: number[]): { narrow: number; wide: number } | null {
  if (ws.length < 3) return null;
  let a = Math.min(...ws), b = Math.max(...ws);
  if (b - a < 1e-9) return null;
  for (let k = 0; k < 20; k++) {
    const A = ws.filter((w) => Math.abs(w - a) <= Math.abs(w - b)), B = ws.filter((w) => Math.abs(w - a) > Math.abs(w - b));
    if (!A.length || !B.length) return null;
    a = A.reduce((s, x) => s + x, 0) / A.length; b = B.reduce((s, x) => s + x, 0) / B.length;
  }
  return { narrow: a, wide: b };
}

/**
 * One scan reflectance profile graded after ISO/IEC 15416 (clause not verified; GenSpecs §5.12.5.3 points to its section 6). The profile runs from the left
 * quiet zone to the right one (reflectance 0–1); `format` is ZXing's symbology name.
 */
export function gradeProfile(r: ArrayLike<number>, format: string): ScanResult {
  let rmin = 1, rmax = 0;
  for (let i = 0; i < r.length; i++) { rmin = Math.min(rmin, r[i]!); rmax = Math.max(rmax, r[i]!); }
  const sc = Math.max(0, rmax - rmin);
  const gt = rmin + sc / 2;
  const segs = sc > 1e-6 ? segments(r, gt) : [];
  // the quiet zones are the first and last spaces; a profile that starts or ends in a bar has none
  const quietOk = segs.length >= 3 && !segs[0]!.bar && !segs.at(-1)!.bar;
  const edges: number[] = [];
  for (let i = 0; i + 1 < segs.length; i++) edges.push(edgeBetween(r, segs[i]!, segs[i + 1]!));
  const bars = segs.slice(1, -1).map((s) => s.bar);
  const widths = edges.slice(1).map((e, i) => e - edges[i]!);
  let ecmin = segs.length >= 2 ? 1 : 0;
  for (let i = 0; i + 1 < segs.length; i++) ecmin = Math.min(ecmin, Math.abs(segs[i]!.ext - segs[i + 1]!.ext));
  const ernMax = segs.reduce((m, s) => Math.max(m, ern(r, s)), 0);
  const mod = sc > 0 ? ecmin / sc : 0;
  const defects = sc > 0 ? ernMax / sc : 1;
  const elementsOk = quietOk && elementsValid(format, widths.length);
  const dec = elementsOk ? decodability(widths, decoderFor(format)) : null;
  const decode = elementsOk && (dec ? dec.ok && dec.v > 0 : true);
  const grades: Record<LinearParam, number> = {
    decode: decode ? 4 : 0,
    // Rmin no more than half of Rmax
    rmin: rmin <= 0.5 * rmax + 1e-9 ? 4 : 0,
    sc: band(sc, [0.7, 0.55, 0.4, 0.2]),
    ecmin: ecmin >= 0.15 - 1e-9 ? 4 : 0,
    mod: band(mod, [0.7, 0.6, 0.5, 0.4]),
    defects: band(defects, [0.15, 0.2, 0.25, 0.3], true),
    decodability: dec ? band(dec.v, [0.62, 0.5, 0.37, 0.25]) : 4,
  };
  return {
    rmin, rmax, sc, ecmin, mod, defects, decodability: dec?.v ?? null, decode,
    ...(decode ? {} : { decodeWhy: elementsOk ? "characters" as const : "elements" as const }),
    grades, grade: Math.min(...Object.values(grades)), edges, bars,
  };
}

export type LinearGrade = {
  kind: "linear";
  /** mean of the scan grades, 0–4 */
  value: number;
  letter: Letter;
  scans: ScanResult[];
  /** the parameter that most often set a scan's grade */
  limiting: LinearParam | null;
  /** aperture used, in pixels of the close-up */
  aperturePx: number;
};

/**
 * Ten scans across the bars (10%–90% of the bar height, ISO/IEC 15416 inspection band, clause not verified), each from the
 * required left quiet zone to the right one, through a circular aperture of `aperturePx`.
 * `symbol` is the bars' box (top-left, top-right, bottom-right, bottom-left), as barcode-measure
 * draws it; `quiet` the clear space each side in X that the symbology requires.
 */
/** One row of a stacked symbol: [top, bottom] down the symbol and [left, right] along it, in pixels from its top-left corner. */
export type StackedRow = { top: number; bottom: number; left: number; right: number };

/**
 * The rows of a stacked symbol (GS1 DataBar Stacked, Stacked Omnidirectional, Expanded Stacked).
 * The finder's box may hold one row only, so the search runs up and down the whole close-up: a row
 * is a run of identical scan lines at least three modules tall that holds bars; rows follow one
 * another across a separator pattern (inked lines, at most four modules), and a blank line ends
 * the symbol. Each row's own first and last bar are found on its middle line, since the rows of
 * Expanded Stacked are offset and the last may be shorter. Separators and row edges are in no
 * row, so a scan inside a row reads that row's bars whatever the pixel phase.
 */
export function stackedRows(S: ReturnType<typeof redSampler>, crop: { width: number; height: number }, TL: Pt, u: Pt, v: Pt, L: number, H: number, xPx: number): StackedRow[] {
  const at = (y: number, t: number) => ({ x: TL.x + v.x * y + u.x * t, y: TL.y + v.y * y + u.y * t });
  const margin = 8 * xPx;
  const dt = Math.max(0.5, xPx / 4), dy = Math.max(0.25, xPx / 8);
  const line = (y: number) => { const out: number[] = []; for (let t = -margin; t <= L + margin; t += dt) out.push(S.sample(at(y, t), 0) ?? 1); return out; };
  // how far the close-up reaches up and down the symbol
  const inside = (y: number) => [0, L / 2, L].every((t) => { const p = at(y, t); return p.x >= 0 && p.y >= 0 && p.x <= crop.width - 1 && p.y <= crop.height - 1; });
  let y0 = 0, y1 = H;
  while (inside(y0 - dy)) y0 -= dy;
  while (inside(y1 + dy)) y1 += dy;
  type Run = { a: number; b: number; inked: boolean };
  const runs: Run[] = [];
  let prev = line(y0), run: Run = { a: y0, b: y0, inked: Math.min(...prev) < 0.5 };
  for (let y = y0 + dy; y <= y1; y += dy) {
    const cur = line(y);
    let d = 0;
    for (let i = 0; i < cur.length; i++) d += Math.abs(cur[i]! - prev[i]!);
    const inked = Math.min(...cur) < 0.5;
    if (d / cur.length > 0.02 || inked !== run.inked) { runs.push(run); run = { a: y, b: y, inked }; } else run.b = y;
    prev = cur;
  }
  runs.push(run);
  const isRow = (r: Run) => r.inked && r.b - r.a >= 3 * xPx;
  // between rows: inked separator lines, and the blended line where one meets the next; a blank of a module or more ends the symbol
  const between = (r: Run) => !isRow(r) && (r.inked || r.b - r.a + dy < xPx);
  // the row the finder's box sits on, then its neighbours across inked separators
  const mid = H / 2;
  let k = runs.findIndex((r) => isRow(r) && r.a <= mid && r.b >= mid);
  if (k < 0) k = runs.findIndex((r) => isRow(r) && r.b >= 0 && r.a <= H);
  if (k < 0) return [];
  const take = new Set([k]);
  for (const dir of [-1, 1]) {
    let i = k + dir;
    while (i >= 0 && i < runs.length) {
      const r = runs[i]!;
      if (isRow(r)) { take.add(i); i += dir; continue; }
      // a separator: inked, and short; anything else ends the symbol
      if (!between(r)) break;
      let j = i, gap = 0;
      while (j >= 0 && j < runs.length && between(runs[j]!)) { gap += runs[j]!.b - runs[j]!.a + dy; j += dir; }
      if (gap > 4 * xPx || j < 0 || j >= runs.length || !isRow(runs[j]!)) break;
      i = j;
    }
  }
  return [...take].sort((a, b) => a - b).map((i) => {
    const r = runs[i]!, y = (r.a + r.b) / 2;
    let left = 0, right = L;
    const ts: number[] = [];
    for (let t = -margin; t <= L + margin; t += dt / 2) if ((S.sample(at(y, t), 0) ?? 1) < 0.5) ts.push(t);
    if (ts.length) { left = ts[0]!; right = ts.at(-1)! + dt / 2; }
    return { top: r.a, bottom: r.b, left, right };
  });
}

export function gradeLinear(crop: Pick<Crop, "data" | "width" | "height">, symbol: Pt[], o: { format: string; xPx: number; aperturePx: number; quiet: { left: number; right: number }; stacked?: boolean }): LinearGrade | null {
  const [TL, TR, , BL] = symbol as [Pt, Pt, Pt, Pt];
  const L = Math.hypot(TR.x - TL.x, TR.y - TL.y), H = Math.hypot(BL.x - TL.x, BL.y - TL.y);
  if (!(L > 0) || !(H > 0) || !(o.xPx > 0)) return null;
  const u = { x: (TR.x - TL.x) / L, y: (TR.y - TL.y) / L }, v = { x: (BL.x - TL.x) / H, y: (BL.y - TL.y) / H };
  const S = redSampler(crop);
  const step = Math.min(0.5, o.xPx / 12);
  const scans: ScanResult[] = [];
  // where the scans run: ten across the bar height (10%–90%); in a stacked symbol, ten shared out
  // over its rows (at least two a row), each inside its row's 10%–90%, so no scan crosses a
  // separator or a row's edge. The grade is their mean, as for one row (how ISO/IEC 24724 combines
  // the rows of a stacked symbol isn't verified)
  const rows = o.stacked ? stackedRows(S, crop, TL, u, v, L, H, o.xPx) : [];
  const total = rows.reduce((t, r) => t + r.bottom - r.top, 0);
  const lines: { y: number; left: number; right: number }[] = rows.length
    ? rows.flatMap((r) => { const n = Math.max(2, Math.round((10 * (r.bottom - r.top)) / total)); return Array.from({ length: n }, (_, k) => ({ y: r.top + (r.bottom - r.top) * (0.1 + (0.8 * (k + 0.5)) / n), left: r.left, right: r.right })); })
    : Array.from({ length: 10 }, (_, k) => ({ y: H * (0.1 + (0.8 * (k + 0.5)) / 10), left: 0, right: L }));
  for (const { y, left, right } of lines) {
    const t0 = left - o.quiet.left * o.xPx, t1 = right + o.quiet.right * o.xPx;
    const prof: number[] = [];
    for (let t = t0; t <= t1; t += step) {
      const val = S.sample({ x: TL.x + v.x * y + u.x * t, y: TL.y + v.y * y + u.y * t }, o.aperturePx);
      // past the close-up: the page's edge (nothing printed there) or a crop too tight to hold the quiet zone
      if (val === null) { if (t < 0) { prof.length = 0; continue; } break; }
      prof.push(val);
    }
    if (prof.length > 8) scans.push(gradeProfile(prof, o.format));
  }
  if (!scans.length) return null;
  const value = scans.reduce((s, x) => s + x.grade, 0) / scans.length;
  const tally = new Map<LinearParam, number>();
  for (const s of scans) {
    if (s.grade >= 4) continue;
    for (const [p, g] of Object.entries(s.grades) as [LinearParam, number][]) if (g === s.grade) { tally.set(p, (tally.get(p) ?? 0) + 1); break; }
  }
  const limiting = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { kind: "linear", value, letter: letterOf(value), scans, limiting, aperturePx: o.aperturePx };
}

/**
 * Bar width reduction drawn into the artwork, in pixels: how much narrower the bars are than whole
 * modules (negative: wider). From point-sampled profiles across the middle of the bars, whose
 * edges sit halfway between neighbouring extremes, so the render's anti-aliasing doesn't bias it.
 * Only for symbologies whose elements are whole modules (EAN/UPC, Code 128).
 */
export function barWidthReduction(crop: Pick<Crop, "data" | "width" | "height">, symbol: Pt[], o: { format: string; xPx: number; quiet: { left: number; right: number } }): number | null {
  const dec = decoderFor(o.format);
  if (dec !== "upcean" && dec !== "code128") return null;
  const [TL, TR, , BL] = symbol as [Pt, Pt, Pt, Pt];
  const L = Math.hypot(TR.x - TL.x, TR.y - TL.y), H = Math.hypot(BL.x - TL.x, BL.y - TL.y);
  if (!(L > 0) || !(H > 0) || !(o.xPx > 0)) return null;
  const u = { x: (TR.x - TL.x) / L, y: (TR.y - TL.y) / L }, v = { x: (BL.x - TL.x) / H, y: (BL.y - TL.y) / H };
  const S = redSampler(crop, false);
  const step = Math.min(0.25, o.xPx / 20);
  const all: number[] = [];
  for (const f of [0.3, 0.4, 0.5, 0.6, 0.7]) {
    const prof: number[] = [];
    // two modules of quiet zone each side are enough to find the outer edges
    for (let t = -2 * o.xPx; t <= L + 2 * o.xPx; t += step) {
      const val = S.sample({ x: TL.x + v.x * H * f + u.x * t, y: TL.y + v.y * H * f + u.y * t }, 0);
      if (val !== null) prof.push(val);
    }
    const s = gradeProfile(prof, "");
    if (!s.edges.length || !elementsValid(o.format, s.bars.length)) continue;
    // each bar's width as the ink it holds: darkness integrated from the middle of the space before
    // to the middle of the space after (exact for anti-aliased edges, where interpolating isn't)
    const mid = (i: number) => (i <= 0 ? s.edges[0]! - o.xPx / 2 / step : i >= s.edges.length - 1 ? s.edges.at(-1)! + o.xPx / 2 / step : (s.edges[i]! + s.edges[i + 1]!) / 2);
    for (let i = 0; i < s.bars.length; i++) {
      if (!s.bars[i]) continue;
      // the bar between edges i and i+1; the spaces either side are elements i−1 and i+1
      const a = Math.max(0, Math.floor(i === 0 ? mid(-1) : (s.edges[i - 1]! + s.edges[i]!) / 2)), b = Math.min(prof.length - 1, Math.ceil(i + 2 >= s.edges.length ? mid(s.edges.length) : (s.edges[i + 1]! + s.edges[i + 2]!) / 2));
      let ink = 0;
      for (let k = a; k <= b; k++) ink += (s.rmax - prof[k]!) / (s.sc || 1);
      const w = ink * step;
      const n = Math.max(1, Math.round(w / o.xPx));
      all.push(n * o.xPx - w);
    }
  }
  if (all.length < 10) return null;
  all.sort((a, b) => a - b);
  return all[Math.floor(all.length / 2)]!;
}

// ---------- 2D symbols: ISO/IEC 15415 ----------

export type MatrixParam = "decode" | "sc" | "mod" | "fpd" | "an" | "gn" | "uec";
export type MatrixGrade = {
  kind: "matrix";
  value: number;
  letter: Letter;
  sc: number;
  /** the modulation grade's figure: the lowest module modulation once correctable modules are allowed for */
  mod: number;
  /** axial non-uniformity */
  an: number;
  /** grid non-uniformity, in X */
  gn: number;
  /** unused error correction, estimated: modules that would read wrong against the correction the symbol carries */
  uec: number;
  /** fixed-pattern modules (finders, timing, clock track) that read wrong; null when the symbology isn't covered */
  fpdErrors: number | null;
  grades: Record<MatrixParam, number>;
  limiting: MatrixParam | null;
};

/**
 * Columns and rows of modules of a 2D symbol whose grid is known exactly: QR Code and Micro QR
 * from the version, Data Matrix and rMQR from the size ZXing states (`grid`). Null for anything
 * else: a grade or an X-dimension computed on a guessed grid would be wrong.
 */
export function matrixGridOf(format: string, version: number | null | undefined, grid?: { cols: number; rows: number } | null): { cols: number; rows: number } | null {
  if ((format === "QRCode" || format === "QRCodeModel2") && version && version >= 1 && version <= 40) return { cols: 17 + 4 * version, rows: 17 + 4 * version };
  if (format === "MicroQRCode" && version && version >= 1 && version <= 4) return { cols: 9 + 2 * version, rows: 9 + 2 * version };
  if ((format === "DataMatrix" || format === "RMQRCode") && grid && grid.cols > 0 && grid.rows > 0) return { cols: grid.cols, rows: grid.rows };
  return null;
}

/** The 2D symbologies whose grade is predicted: the ones whose fixed patterns and error correction grade.ts models. */
export const GRADED_MATRIX = /^(QRCode|QRCodeModel2|DataMatrix)$/;

/** QR error correction by level (share of codewords that are error correction, ISO/IEC 18004, typical; table not verified). */
const QR_EC: Record<string, number> = { L: 0.2, M: 0.37, Q: 0.52, H: 0.64 };

/** The fixed pattern a module should show (true dark), or undefined where it's data. */
function fixedPattern(format: string, cols: number, rows: number): ((c: number, r: number) => { seg: string; dark: boolean } | undefined) | null {
  if (format === "QRCode" || format === "QRCodeModel2") {
    const N = cols;
    const finder = (c: number, r: number, c0: number, r0: number, seg: string) => {
      const x = c - c0, y = r - r0;
      // the 7×7 finder and its one-module light separator
      if (x < -1 || y < -1 || x > 7 || y > 7) return undefined;
      if (x === -1 || y === -1 || x === 7 || y === 7) return { seg, dark: false };
      const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      return { seg, dark: ring !== 2 };
    };
    return (c, r) =>
      finder(c, r, 0, 0, "finder-tl") ?? finder(c, r, N - 7, 0, "finder-tr") ?? finder(c, r, 0, N - 7, "finder-bl")
      ?? (r === 6 && c >= 8 && c <= N - 9 ? { seg: "timing-h", dark: c % 2 === 0 } : undefined)
      ?? (c === 6 && r >= 8 && r <= N - 9 ? { seg: "timing-v", dark: r % 2 === 0 } : undefined);
  }
  if (format === "DataMatrix") {
    return (c, r) =>
      c === 0 ? { seg: "l-left", dark: true }
      : r === rows - 1 ? { seg: "l-bottom", dark: true }
      : r === 0 ? { seg: "clock-top", dark: c % 2 === 0 }
      : c === cols - 1 ? { seg: "clock-right", dark: (rows - 1 - r) % 2 === 0 }
      : undefined;
  }
  return null;
}

/**
 * A 2D symbol graded after ISO/IEC 15415 from module-centre reflectances. `corners` are the
 * symbol's outer corners (top-left, top-right, bottom-right, bottom-left) in the close-up.
 * Codeword-level parameters are estimated from modules, as no decoder hands its codewords back:
 * a module whose reflectance sits within a fifth of the symbol contrast of the threshold (module
 * modulation grade F) counts as one codeword in error against half the error correction the
 * symbol carries (QR by its level; Data Matrix about 40%).
 */
export function gradeMatrix(crop: Pick<Crop, "data" | "width" | "height">, corners: Pt[], o: { format: string; cols: number; rows: number; aperturePx: number; ecLevel?: string | null; decoded: boolean }): MatrixGrade | null {
  const [TL, TR, BR, BL] = corners as [Pt, Pt, Pt, Pt];
  const { cols, rows } = o;
  if (cols < 5 || rows < 5) return null;
  const at = (a: number, b: number): Pt => {
    const top = { x: TL.x + (TR.x - TL.x) * (a / cols), y: TL.y + (TR.y - TL.y) * (a / cols) };
    const bot = { x: BL.x + (BR.x - BL.x) * (a / cols), y: BL.y + (BR.y - BL.y) * (a / cols) };
    return { x: top.x + (bot.x - top.x) * (b / rows), y: top.y + (bot.y - top.y) * (b / rows) };
  };
  const S = redSampler(crop);
  const R: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: number[] = [];
    for (let c = 0; c < cols; c++) row.push(S.sample(at(c + 0.5, r + 0.5), o.aperturePx) ?? NaN);
    R.push(row);
  }
  // the quiet zone's first ring, for Rmax
  const ring: number[] = [];
  for (let c = -1; c <= cols; c++) for (const r of [-1, rows]) { const v = S.sample(at(c + 0.5, r + 0.5), o.aperturePx); if (v !== null) ring.push(v); }
  for (let r = 0; r < rows; r++) for (const c of [-1, cols]) { const v = S.sample(at(c + 0.5, r + 0.5), o.aperturePx); if (v !== null) ring.push(v); }
  const flat = R.flat().filter((v) => Number.isFinite(v));
  if (flat.length < cols * rows * 0.9) return null;
  const all = [...flat, ...ring];
  const rmax = Math.max(...all), rmin = Math.min(...all);
  const sc = rmax - rmin;
  const gt = rmin + sc / 2;
  const dark = R.map((row) => row.map((v) => v < gt));
  // module modulation 2|R − GT| / SC and its grade (ISO/IEC 15415 modulation: 0.5 / 0.4 / 0.3 / 0.2; clause not verified)
  const modOf = (v: number) => (sc > 0 ? (2 * Math.abs(v - gt)) / sc : 0);
  const mods = flat.map(modOf).sort((a, b) => a - b);

  // error correction the symbol carries, in codewords it can correct
  const fp = fixedPattern(o.format, cols, rows);
  let fixedCount = 0;
  if (fp) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (fp(c, r)) fixedCount++;
  const codewords = Math.max(1, Math.floor((cols * rows - fixedCount) / 8));
  const ecShare = o.format.startsWith("QR") ? QR_EC[(o.ecLevel ?? "M").toUpperCase()] ?? 0.37 : o.format === "DataMatrix" ? 0.4 : 0.25;
  const correctable = Math.max(1, Math.floor((codewords * ecShare) / 2));
  const misread = mods.filter((m) => m < 0.2).length;
  const uec = Math.max(0, 1 - misread / correctable);
  // the modulation grade allows the modules error correction can absorb
  const mod = mods[Math.min(mods.length - 1, Math.min(misread, correctable))] ?? 0;

  // fixed pattern damage: modules of the finder, timing or clock that read wrong, in the orientation that fits best
  let fpdErrors: number | null = null, fpdGrade = 4;
  if (fp) {
    const turns = cols === rows ? [0, 1, 2, 3] : [0, 2];
    let best: Map<string, number> | null = null, bestSum = Infinity;
    for (const t of turns) {
      const segs = new Map<string, number>();
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        // module (c, r) of the symbol as it would sit after t quarter turns
        const [cc, rr] = t === 0 ? [c, r] : t === 1 ? [rows - 1 - r, c] : t === 2 ? [cols - 1 - c, rows - 1 - r] : [r, cols - 1 - c];
        const want = fp(c, r);
        if (!want) continue;
        const got = dark[rr]?.[cc];
        if (got === undefined) continue;
        segs.set(want.seg, (segs.get(want.seg) ?? 0) + (got === want.dark ? 0 : 1));
      }
      const sum = [...segs.values()].reduce((a, b) => a + b, 0);
      if (sum < bestSum) { bestSum = sum; best = segs; }
    }
    fpdErrors = bestSum;
    // each segment: 0 modules wrong A, 1 B, 2 C, 3 D, more F (after the fixed pattern damage grading of ISO/IEC 18004 and 16022; clauses not verified)
    for (const n of best?.values() ?? []) fpdGrade = Math.min(fpdGrade, Math.max(0, 4 - n));
  }

  // axial non-uniformity: module pitch across against down
  const xAvg = (Math.hypot(TR.x - TL.x, TR.y - TL.y) + Math.hypot(BR.x - BL.x, BR.y - BL.y)) / 2 / cols;
  const yAvg = (Math.hypot(BL.x - TL.x, BL.y - TL.y) + Math.hypot(BR.x - TR.x, BR.y - TR.y)) / 2 / rows;
  const an = Math.abs(xAvg - yAvg) / ((xAvg + yAvg) / 2);

  // grid non-uniformity: how far each edge between unlike modules sits from the ideal grid line, in X
  let gn = 0;
  const edgeOffset = (p: (s: number) => Pt, i: number) => {
    // walk across the predicted boundary at i, find where reflectance crosses the threshold
    let prev = S.sample(p(i - 0.5), 0);
    for (let s = i - 0.45; s <= i + 0.5 + 1e-9; s += 0.05) {
      const val = S.sample(p(s), 0);
      if (prev !== null && val !== null && (prev - gt) * (val - gt) <= 0 && prev !== val) return Math.abs(s - 0.05 + (0.05 * (prev - gt)) / (prev - val) - i);
      prev = val;
    }
    return 0.5;
  };
  for (let r = 0; r < rows; r++) for (let c = 1; c < cols; c++) if (dark[r]![c] !== dark[r]![c - 1]) gn = Math.max(gn, edgeOffset((s) => at(s, r + 0.5), c));
  for (let c = 0; c < cols; c++) for (let r = 1; r < rows; r++) if (dark[r]![c] !== dark[r - 1]![c]) gn = Math.max(gn, edgeOffset((s) => at(c + 0.5, s), r));

  const grades: Record<MatrixParam, number> = {
    decode: o.decoded ? 4 : 0,
    sc: band(sc, [0.7, 0.55, 0.4, 0.2]),
    mod: band(mod, [0.5, 0.4, 0.3, 0.2]),
    fpd: fpdGrade,
    an: band(an, [0.06, 0.08, 0.1, 0.12], true),
    gn: band(gn, [0.38, 0.5, 0.63, 0.75], true),
    uec: band(uec, [0.62, 0.5, 0.37, 0.25]),
  };
  const value = Math.min(...Object.values(grades));
  const limiting = value >= 4 ? null : (Object.entries(grades) as [MatrixParam, number][]).find(([, g]) => g === value)![0];
  return { kind: "matrix", value, letter: letterOf(value), sc, mod, an, gn, uec, fpdErrors, grades, limiting };
}

// ---------- which aperture, and what grade GS1 asks for ----------

export type GradeSpec = {
  /** synthetic aperture diameter, in X (used when the code has no print size) and in mm (when it has) */
  apertureX: number;
  apertureMm: number | null;
  /** the lowest grade GS1 accepts for this use, 0–4; null where GS1 sets none */
  required: number | null;
};

/**
 * The measuring aperture and minimum grade GS1 names for each symbol, from the symbol
 * specification tables this package applies (symbols.ts): the "minimum quality specification"
 * column, written grade/aperture/wavelength (GenSpecs §5.12.3).
 *  - EAN/UPC at retail POS: 1.5/06/660 (Table 5-44): aperture ref 06, 0.150 mm.
 *  - GS1 DataBar: 1.5/06/660 (Table 5-44; §5.5.7).
 *  - ITF-14: 1.5/10/660 below X 0.635 mm, 0.5/20/660 from 0.635 mm (Table 5-47 note ***).
 *  - GS1-128: 1.5/10/660 (Table 5-47).
 *  - GS1 DataMatrix, GS1 QR Code, and a Data Matrix or QR Code with a GS1 Digital Link URI on a
 *    retail pack: 1.5/12/660 (Tables 5-45 and 5-46). Ref 12 is 0.305 mm: "80% of the minimum
 *    X-dimension allowed for the application" (§5.6.3.5, §5.7.4.5), here 0.396 mm.
 * `gs1Matrix`: the 2D code carries GS1 data (FNC1) or a GS1 Digital Link URI.
 * Symbologies GS1 doesn't specify get no required grade, and an aperture that is this package's
 * own choice: half the X-dimension for linear codes, 80% of it for 2D.
 */
export function gradeSpecFor(format: string, gs1: boolean, xMm: number | null, gs1Matrix = gs1): GradeSpec {
  if (/^(UPCA|UPCE|EAN13|EAN8)$/.test(format)) return { apertureX: 0.45, apertureMm: 0.15, required: 1.5 };
  if (format.startsWith("DataBar")) return { apertureX: 0.45, apertureMm: 0.15, required: 1.5 };
  if (format === "ITF14" || (format === "ITF" && gs1)) return xMm && xMm >= 0.635 ? { apertureX: 0.5, apertureMm: 0.5, required: 0.5 } : { apertureX: 0.5, apertureMm: 0.25, required: 1.5 };
  if (format === "Code128" && gs1) return { apertureX: 0.5, apertureMm: 0.25, required: 1.5 };
  if (/^(QRCode|QRCodeModel2|DataMatrix)$/.test(format) && gs1Matrix) return { apertureX: APERTURE_12_MM / 0.396, apertureMm: APERTURE_12_MM, required: 1.5 };
  if (/QR|DataMatrix|Aztec|MaxiCode|PDF417/.test(format)) return { apertureX: 0.8, apertureMm: null, required: null };
  return { apertureX: 0.5, apertureMm: null, required: null };
}

/** Aperture reference number 12: twelve thousandths of an inch, written in millimetres as GS1 writes ref 06 (0.150) and ref 10 (0.250). */
const APERTURE_12_MM = 0.305;

/** The aperture's reference number: its diameter in thousandths of an inch ("06" for 0.150 mm). */
export const apertureRef = (mm: number) => String(Math.round(mm / 0.0254)).padStart(2, "0");

/** "2.8/06/660": the grade, the aperture and the wavelength, as a verifier writes it. */
export function gradeNotation(value: number, apertureMm: number | null): string {
  return `${value.toFixed(1)}${apertureMm ? `/${apertureRef(apertureMm)}` : ""}/660`;
}
