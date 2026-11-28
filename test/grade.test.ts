import { describe, expect, it } from "vitest";
import bwipjs from "bwip-js/node";
import { decodePngRgba } from "./testkit.js";
import {
  apertureRef, barWidthReduction, redSampler, stackedRows, decodability, elementsValid, gradeLinear, gradeMatrix, gradeNotation, gradeProfile, gradeSpecFor, letterOf, matrixGridOf, reflectance,
} from "../src/rules/grade.js";

// ---------- synthetic symbols with known parameters ----------

const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const R = L.map((s) => [...s].map((c) => (c === "1" ? "0" : "1")).join(""));
const G = R.map((s) => [...s].reverse().join(""));
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
/** EAN-13 as 95 modules, "1" a bar. */
function ean13(code: string) {
  const d = [...code].map(Number);
  let m = "101";
  for (let i = 1; i <= 6; i++) m += (PARITY[d[0]!]![i - 1] === "L" ? L : G)[d[i]!];
  m += "01010";
  for (let i = 7; i <= 12; i++) m += R[d[i]!];
  return m + "101";
}
const EAN = ean13("4006381333931");

/** Run lengths of a module string: alternating bar/space widths in modules, starting with a bar. */
const runs = (m: string) => m.match(/1+|0+/g)!.map((r) => r.length);

/**
 * A scan reflectance profile: quiet zones of `qz` modules, `k` samples a module, bars at `rb`,
 * spaces at `rs`. `edgeShift` moves element edges (index → modules), `blur` box-filters over that
 * many samples.
 */
function profile(m: string, o: { k?: number; qz?: number; rb?: number; rs?: number; widths?: number[]; blur?: number } = {}) {
  const k = o.k ?? 10, qz = o.qz ?? 11, rb = o.rb ?? 0.05, rs = o.rs ?? 0.85;
  const widths = o.widths ?? runs(m);
  const out: number[] = [];
  for (let i = 0; i < qz * k; i++) out.push(rs);
  widths.forEach((w, i) => { for (let j = 0; j < Math.round(w * k); j++) out.push(i % 2 === 0 ? rb : rs); });
  for (let i = 0; i < qz * k; i++) out.push(rs);
  if (!o.blur) return out;
  const h = Math.floor(o.blur / 2);
  return out.map((_, i) => { let s = 0, n = 0; for (let j = i - h; j <= i + h; j++) { s += out[Math.max(0, Math.min(out.length - 1, j))]!; n++; } return s / n; });
}

/** An RGBA picture of a linear code, `x` pixels a module, bars `shrink` pixels narrower (bar width reduction), anti-aliased by area. */
function linearCrop(m: string, o: { x: number; qz: number; shrink?: number; h?: number; bar?: number }) {
  const widths = runs(m);
  const w = Math.ceil((widths.reduce((a, b) => a + b, 0) + 2 * o.qz) * o.x), h = o.h ?? 120;
  const cover = new Float64Array(w);
  let pos = o.qz * o.x;
  const shrink = o.shrink ?? 0;
  widths.forEach((n, i) => {
    if (i % 2 === 0) {
      const a = pos + shrink / 2, b = pos + n * o.x - shrink / 2;
      for (let px = Math.floor(a); px < Math.ceil(b); px++) cover[px] = (cover[px] ?? 0) + Math.max(0, Math.min(px + 1, b) - Math.max(px, a));
    }
    pos += n * o.x;
  });
  const data = new Uint8ClampedArray(w * h * 4);
  const ink = o.bar ?? 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = Math.round(255 - (255 - ink) * Math.min(1, cover[x]!));
    const i = (y * w + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  const s0 = o.qz * o.x, s1 = s0 + widths.reduce((a, b) => a + b, 0) * o.x;
  const symbol = [{ x: s0, y: 10 }, { x: s1, y: 10 }, { x: s1, y: h - 10 }, { x: s0, y: h - 10 }];
  return { crop: { data, width: w, height: h }, symbol };
}

/** A seeded pseudo-random stream. */
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); }

/** A 21×21 QR-shaped grid (finders, separators, timing, random data). */
function qrGrid(N = 21) {
  const g: boolean[][] = Array.from({ length: N }, () => Array<boolean>(N).fill(false));
  const rand = rng(7);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) g[r]![c] = rand() > 0.5;
  const finder = (c0: number, r0: number) => {
    for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) {
      const c = c0 + x, r = r0 + y;
      if (c < 0 || r < 0 || c >= N || r >= N) continue;
      const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      g[r]![c] = x >= 0 && y >= 0 && x <= 6 && y <= 6 && ring !== 2;
    }
  };
  finder(0, 0); finder(N - 7, 0); finder(0, N - 7);
  for (let i = 8; i <= N - 9; i++) { g[6]![i] = i % 2 === 0; g[i]![6] = i % 2 === 0; }
  return g;
}

/** A Data Matrix-shaped grid: L finder left and bottom, clock track top and right. */
function dmGrid(cols = 12, rows = 12) {
  const rand = rng(11);
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) =>
    c === 0 || r === rows - 1 ? true : r === 0 ? c % 2 === 0 : c === cols - 1 ? (rows - 1 - r) % 2 === 0 : rand() > 0.5));
}

/** A grid drawn `x` pixels a module (`y` down, for a stretched symbol), with a quiet zone of `qz` modules. */
function matrixCrop(g: boolean[][], o: { x: number; y?: number; qz: number; dark?: number; light?: number }) {
  const rows = g.length, cols = g[0]!.length, yx = o.y ?? o.x;
  const w = Math.round((cols + 2 * o.qz) * o.x), h = Math.round(rows * yx + 2 * o.qz * o.x);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const c = Math.floor(px / o.x - o.qz), r = Math.floor((py - o.qz * o.x) / yx);
    const on = r >= 0 && c >= 0 && r < rows && c < cols && g[r]![c]!;
    const v = on ? o.dark ?? 0 : o.light ?? 255;
    const i = (py * w + px) * 4;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  const x0 = o.qz * o.x, y0 = o.qz * o.x, x1 = x0 + cols * o.x, y1 = y0 + rows * yx;
  return { crop: { data, width: w, height: h }, corners: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] };
}

// ---------- tests ----------

describe("grades and notation", () => {
  it("maps 0–4 to letters at the ISO boundaries", () => {
    expect([4, 3.5, 3.49, 2.5, 1.5, 1.49, 0.5, 0.49, 0].map(letterOf)).toEqual(["A", "A", "B", "B", "C", "D", "D", "F", "F"]);
  });
  it("writes the grade as a verifier does", () => {
    expect(apertureRef(0.15)).toBe("06");
    expect(apertureRef(0.25)).toBe("10");
    expect(gradeNotation(2.85, 0.15)).toBe("2.9/06/660");
    expect(gradeNotation(4, null)).toBe("4.0/660");
  });
  it("uses GS1's aperture and minimum grade per application", () => {
    expect(gradeSpecFor("EAN13", false, 0.33)).toEqual({ apertureX: 0.45, apertureMm: 0.15, required: 1.5 });
    expect(gradeSpecFor("ITF14", true, 0.495).apertureMm).toBe(0.25);
    expect(gradeSpecFor("ITF14", true, 0.8)).toMatchObject({ apertureMm: 0.5, required: 0.5 });
    // GS1 2D on a retail pack: 1.5/12/660 (GenSpecs Tables 5-45, 5-46); ref 12 = 0.305 mm, about 80% of the 0.396 mm minimum X (§5.6.3.5, §5.7.4.5)
    expect(gradeSpecFor("DataMatrix", true, 0.5)).toMatchObject({ apertureMm: 0.305, required: 1.5 });
    expect(apertureRef(gradeSpecFor("QRCode", false, 0.5, true).apertureMm!)).toBe("12");
    expect(gradeSpecFor("QRCode", false, 0.5).required).toBeNull();
    // GS1 DataBar at retail POS: 1.5/06/660 (Table 5-44; §5.5.7)
    expect(gradeSpecFor("DataBarExpanded", true, 0.33)).toEqual({ apertureX: 0.45, apertureMm: 0.15, required: 1.5 });
  });
  it("linearises sRGB into reflectance", () => {
    expect(reflectance(255)).toBeCloseTo(1, 5);
    expect(reflectance(0)).toBe(0);
    expect(reflectance(128)).toBeCloseTo(0.2159, 3);
  });
  it("knows matrix sizes from ZXing's version or stated size, and guesses none", () => {
    expect(matrixGridOf("QRCode", 2)).toEqual({ cols: 25, rows: 25 });
    expect(matrixGridOf("MicroQRCode", 3)).toEqual({ cols: 15, rows: 15 });
    expect(matrixGridOf("DataMatrix", 3, { cols: 14, rows: 14 })).toEqual({ cols: 14, rows: 14 });
    // the rectangles are rows × columns, 8 × 18 up to 16 × 48 (GenSpecs §5.6.3.2, Table 5-33)
    expect(matrixGridOf("DataMatrix", 25, { cols: 18, rows: 8 })).toEqual({ cols: 18, rows: 8 });
    expect(matrixGridOf("DataMatrix", 3)).toBeNull();
    expect(matrixGridOf("Aztec", 3)).toBeNull();
  });
});

describe("ISO/IEC 15416 scan reflectance profile", () => {
  it("grades a clean EAN-13 an A on every parameter", () => {
    const s = gradeProfile(profile(EAN), "EAN13");
    expect(s.rmin).toBeCloseTo(0.05);
    expect(s.rmax).toBeCloseTo(0.85);
    expect(s.sc).toBeCloseTo(0.8);
    expect(s.ecmin).toBeCloseTo(0.8);
    expect(s.mod).toBeCloseTo(1);
    expect(s.defects).toBe(0);
    expect(s.decodability).toBeCloseTo(1, 5);
    expect(s.decode).toBe(true);
    expect(s.bars.length).toBe(59);
    expect(s.grade).toBe(4);
  });
  it("grades symbol contrast by its bands (A 70%, B 55%, C 40%, D 20%)", () => {
    expect(gradeProfile(profile(EAN, { rb: 0.25, rs: 0.85 }), "EAN13").grades.sc).toBe(3); // 60%
    const c = gradeProfile(profile(EAN, { rb: 0.4, rs: 0.85 }), "EAN13"); // 45%
    expect(c.grades.sc).toBe(2);
    expect(c.grade).toBe(2);
    expect(gradeProfile(profile(EAN, { rb: 0.3, rs: 0.55 }), "EAN13").grades.sc).toBe(1); // 25%
  });
  it("fails Rmin above half of Rmax, and edge contrast under 15%", () => {
    const s = gradeProfile(profile(EAN, { rb: 0.5, rs: 0.85 }), "EAN13");
    expect(s.grades.rmin).toBe(0);
    expect(s.grade).toBe(0);
    const e = gradeProfile(profile(EAN, { rb: 0.4, rs: 0.52 }), "EAN13");
    expect(e.ecmin).toBeCloseTo(0.12);
    expect(e.grades.ecmin).toBe(0);
  });
  it("grades defects: a void in a bar against the symbol contrast", () => {
    const p = profile(EAN);
    // the first wide bar of the left guard area: a 0.2-high spike in a 4-module bar
    const at = p.findIndex((v, i) => i > 200 && v < 0.1 && p.slice(i, i + 30).every((x) => x < 0.1));
    for (let i = at + 12; i < at + 18; i++) p[i] = 0.2 + (i === at + 15 ? 0.05 : 0);
    const s = gradeProfile(p, "EAN13");
    // ERN 0.25 − 0.05 = 0.20 against SC 0.80: defects 0.25, grade C
    expect(s.defects).toBeCloseTo(0.25, 3);
    expect(s.grades.defects).toBe(2);
    expect(s.decode).toBe(true);
  });
  it("loses modulation when an aperture blurs narrow elements", () => {
    const s = gradeProfile(profile(EAN, { k: 6, blur: 9 }), "EAN13");
    expect(s.mod).toBeLessThan(0.7);
    expect(s.grades.mod).toBeLessThan(4);
    expect(s.decode).toBe(true);
  });
  it("grades decodability from edge-to-similar-edge distances", () => {
    const w = runs(EAN);
    // move one edge inside the third character by 0.3 module: T off by 0.3 → margin 0.4
    const moved = [...w];
    moved[12]! += 0.3; moved[13]! -= 0.3;
    const s = gradeProfile(profile(EAN, { k: 20, widths: moved }), "EAN13");
    expect(s.decodability!).toBeCloseTo(0.4, 1);
    expect(s.grades.decodability).toBe(2);
    // uniform bar gain leaves bar+space sums alone, but 0.3X more ink on every bar takes 0.6 module
    // off the bar-width margin that tells 1 from 7 and 2 from 8 (ISO/IEC 15420): decodability 0.4, C
    const gain = w.map((x, i) => (i % 2 === 0 ? x + 0.3 : x - 0.3));
    const g = gradeProfile(profile(EAN, { k: 20, widths: gain }), "EAN13");
    expect(g.decodability!).toBeCloseTo(0.4, 1);
    expect(g.grades.decodability).toBe(2);
    expect(g.decode).toBe(true);
  });
  it("fails decode when something prints in the quiet zone", () => {
    const p = profile(EAN);
    for (let i = 40; i < 55; i++) p[i] = 0.05;
    const s = gradeProfile(p, "EAN13");
    expect(s.decode).toBe(false);
    expect(s.decodeWhy).toBe("elements");
    expect(s.grade).toBe(0);
  });
  it("decodes Code 128 and two-width symbologies", () => {
    // Code 128: start B (211214), one character (212222), checksum (222122), stop (2331112)
    const c128 = [2, 1, 1, 2, 1, 4, 2, 1, 2, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 3, 3, 1, 1, 1, 2];
    expect(decodability(c128, "code128")).toEqual({ v: 1, ok: true });
    expect(elementsValid("Code128", c128.length)).toBe(true);
    const off = [...c128]; off[4]! += 0.25; off[5]! -= 0.25;
    expect(decodability(off, "code128")!.v).toBeCloseTo(0.5, 5);
    // ITF: narrow 1, wide 2.5; one wide element printed at 2.0 → |2.0 − 1.75| / 0.75 = 0.33
    const itf = [1, 1, 1, 1, 2.5, 1, 1, 2.5, 1, 2.5, 1, 1, 2.5, 1, 1, 2, 1];
    const v = decodability(itf, "twoWidth")!;
    expect(v.ok).toBe(true);
    expect(v.v).toBeGreaterThan(0.2);
    expect(v.v).toBeLessThan(0.5);
  });
});

describe("ten scans over the close-up", () => {
  it("grades a clean UPC-shaped code A through a 0.45X aperture, red channel", () => {
    const { crop, symbol } = linearCrop(EAN, { x: 10, qz: 12 });
    const g = gradeLinear(crop, symbol, { format: "EAN13", xPx: 10, aperturePx: 4.5, quiet: { left: 11, right: 7 } })!;
    expect(g.scans).toHaveLength(10);
    expect(g.letter).toBe("A");
    expect(g.value).toBe(4);
  });
  it("sees red ink as white: red bars have no contrast at 660 nm", () => {
    const { crop, symbol } = linearCrop(EAN, { x: 10, qz: 12 });
    for (let i = 0; i < crop.data.length; i += 4) if (crop.data[i]! < 128) { crop.data[i] = 230; crop.data[i + 1] = 20; crop.data[i + 2] = 30; }
    const g = gradeLinear(crop, symbol, { format: "EAN13", xPx: 10, aperturePx: 4.5, quiet: { left: 11, right: 7 } })!;
    expect(g.letter).toBe("F");
  });
  it("drops with grey bars: symbol contrast against white", () => {
    const { crop, symbol } = linearCrop(EAN, { x: 10, qz: 12, bar: 150 }); // reflectance 0.305 → SC 69.5%, B
    const g = gradeLinear(crop, symbol, { format: "EAN13", xPx: 10, aperturePx: 4.5, quiet: { left: 11, right: 7 } })!;
    expect(g.scans[0]!.sc).toBeCloseTo(1 - reflectance(150), 2);
    expect(g.letter).toBe("B");
    const grey = linearCrop(EAN, { x: 10, qz: 12, bar: 185 }); // SC ≈ 50% → C
    expect(gradeLinear(grey.crop, grey.symbol, { format: "EAN13", xPx: 10, aperturePx: 4.5, quiet: { left: 11, right: 7 } })!.letter).toBe("C");
  });
  it("finds the bar width reduction drawn into the bars", () => {
    const plain = linearCrop(EAN, { x: 10, qz: 12 });
    expect(barWidthReduction(plain.crop, plain.symbol, { format: "EAN13", xPx: 10, quiet: { left: 11, right: 7 } })).toBeCloseTo(0, 1);
    const reduced = linearCrop(EAN, { x: 10, qz: 12, shrink: 1.5 });
    const s0 = 12 * 10 + 0.75, s1 = s0 + 95 * 10 - 1.5;
    const symbol = [{ x: s0, y: 10 }, { x: s1, y: 10 }, { x: s1, y: 110 }, { x: s0, y: 110 }];
    expect(barWidthReduction(reduced.crop, symbol, { format: "EAN13", xPx: (s1 - s0) / 95, quiet: { left: 11, right: 7 } })).toBeCloseTo(1.5, 1);
    expect(barWidthReduction(reduced.crop, symbol, { format: "QRCode", xPx: 10, quiet: { left: 4, right: 4 } })).toBeNull();
  });
});

describe("ISO/IEC 15415 2D symbols", () => {
  it("grades a clean QR-shaped symbol A", () => {
    const { crop, corners } = matrixCrop(qrGrid(), { x: 8, qz: 4 });
    const g = gradeMatrix(crop, corners, { format: "QRCode", cols: 21, rows: 21, aperturePx: 6.4, ecLevel: "M", decoded: true })!;
    expect(g.sc).toBeCloseTo(1, 2);
    expect(g.fpdErrors).toBe(0);
    expect(g.an).toBeCloseTo(0, 5);
    expect(g.gn).toBeLessThan(0.1);
    expect(g.uec).toBe(1);
    expect(g.letter).toBe("A");
  });
  it("counts fixed pattern damage per finder", () => {
    const grid = qrGrid();
    grid[3]![3] = false; // the centre of the top-left finder
    grid[2]![3] = false;
    const { crop, corners } = matrixCrop(grid, { x: 8, qz: 4 });
    const g = gradeMatrix(crop, corners, { format: "QRCode", cols: 21, rows: 21, aperturePx: 6.4, ecLevel: "M", decoded: true })!;
    expect(g.fpdErrors).toBe(2);
    expect(g.grades.fpd).toBe(2);
    expect(g.limiting).toBe("fpd");
  });
  it("grades axial non-uniformity of a stretched symbol", () => {
    const { crop, corners } = matrixCrop(qrGrid(), { x: 8, y: 8.8, qz: 4 }); // 10% taller modules
    const g = gradeMatrix(crop, corners, { format: "QRCode", cols: 21, rows: 21, aperturePx: 6.4, ecLevel: "M", decoded: true })!;
    expect(g.an).toBeCloseTo(0.0952, 3);
    expect(g.grades.an).toBe(2);
  });
  it("grades contrast and unused error correction", () => {
    const low = matrixCrop(qrGrid(), { x: 8, qz: 4, dark: 185 }); // SC ≈ 51.5%: C
    const g = gradeMatrix(low.crop, low.corners, { format: "QRCode", cols: 21, rows: 21, aperturePx: 6.4, ecLevel: "L", decoded: true })!;
    expect(g.sc).toBeCloseTo(1 - reflectance(185), 2);
    expect(g.grades.sc).toBe(2);
    // a grey patch over data modules: modules near the threshold eat error correction
    const grid = qrGrid();
    const { crop, corners } = matrixCrop(grid, { x: 8, qz: 4 });
    for (let py = 13 * 8 + 32; py < 18 * 8 + 32; py++) for (let px = 12 * 8 + 32; px < 18 * 8 + 32; px++) { const i = (py * crop.width + px) * 4; crop.data[i] = crop.data[i + 1] = crop.data[i + 2] = 188; }
    const d = gradeMatrix(crop, corners, { format: "QRCode", cols: 21, rows: 21, aperturePx: 6.4, ecLevel: "L", decoded: true })!;
    expect(d.uec).toBeLessThan(1);
    expect(d.grades.uec).toBeLessThan(4);
  });
  it("finds a Data Matrix's L and clock track in any quarter turn", () => {
    const grid = dmGrid(12, 12);
    const turned = grid[0]!.map((_, c) => grid.map((row) => row[c]!).reverse()); // a quarter turn
    for (const g of [grid, turned]) {
      const { crop, corners } = matrixCrop(g, { x: 8, qz: 2 });
      const m = gradeMatrix(crop, corners, { format: "DataMatrix", cols: 12, rows: 12, aperturePx: 6.4, decoded: true })!;
      expect(m.fpdErrors).toBe(0);
      expect(m.letter).toBe("A");
    }
  });
  it("is F when the symbol didn't decode", () => {
    const { crop, corners } = matrixCrop(qrGrid(), { x: 8, qz: 4 });
    expect(gradeMatrix(crop, corners, { format: "QRCode", cols: 21, rows: 21, aperturePx: 6.4, decoded: false })!.letter).toBe("F");
  });
});

describe("stacked GS1 DataBar", () => {
  it("finds every row from a box around the top row only, each with its own extent", async () => {
    // 4 px a module (bwip-js scale 4) and 80 px of padding (20, scaled); rows 34X tall, separators 3X
    const png = await bwipjs.toBuffer({ bcid: "databarexpandedstacked", text: "(01)09501101530003(3103)000150(10)ABC123", segments: 4, scale: 4, paddingwidth: 20, paddingheight: 20, backgroundcolor: "FFFFFF" });
    const img = decodePngRgba(png);
    const S = redSampler(img);
    // the top row as a finder might report it: inset from the left guard by a few modules
    const x = 4, top = 80, rowH = 34 * x;
    const rows = stackedRows(S, img, { x: 80 + 3 * x, y: top }, { x: 1, y: 0 }, { x: 0, y: 1 }, img.width - 160 - 6 * x, rowH, x);
    expect(rows.length).toBe(3);
    for (const r of rows) expect(r.bottom - r.top).toBeGreaterThan(30 * x);
    // the separators between rows are left out
    expect(rows[1]!.top - rows[0]!.bottom).toBeGreaterThan(2 * x);
  });
});
