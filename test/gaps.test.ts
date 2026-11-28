// Regression tests for the gaps a 464-code validation corpus found in the grader: duplicate
// EAN-13/UPC-A reads, ITF-14 bearer frames and size limits, bar gain in decodability, missing
// HRI, GTINs in plain Code 128, short DataBar, and photos of packs judged as artwork.
import { describe, expect, it } from "vitest";
import { type CloseUpCode } from "../src/rules/check.js";
import { measuredCodeFindings } from "./compat.js";
import { family, plausibleCodes, type Detection } from "../src/rules/evidence.js";
import { barSumThreshold, decodability } from "../src/rules/grade.js";
import { symbologyProblems } from "../src/rules/gs1.js";
import { measureLinear } from "../src/rules/measure.js";
import { flatShare, looksPhotographic } from "../src/rules/photo.js";
import { scanQuiet } from "../src/rules/quality.js";
import { specFor } from "../src/rules/symbols.js";

const plain = (k: string, p: Record<string, string>) => k.replace(/\{(\w+)\}/g, (_, n: string) => p[n] ?? "");
const box = { x: 0.3, y: 0.3, w: 0.4, h: 0.3 };

// ---------- an EAN-13 drawn into RGBA, X pixels a module ----------
const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const R = L.map((s) => [...s].map((c) => (c === "1" ? "0" : "1")).join(""));
const G = R.map((s) => [...s].reverse().join(""));
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
function modules(code: string) {
  const d = [...code].map(Number);
  let m = "101";
  for (let i = 1; i <= 6; i++) m += (PARITY[d[0]!]![i - 1] === "L" ? L : G)[d[i]!];
  m += "01010";
  for (let i = 7; i <= 12; i++) m += R[d[i]!];
  return m + "101";
}
/** A close-up: 15X of clear space each side, bars 60X tall, and (optionally) a block of "digits" under them. */
function ean13Crop(code: string, X: number, digits: boolean) {
  const m = modules(code), w = (m.length + 30) * X, h = 100 * X, data = new Uint8ClampedArray(w * h * 4).fill(255);
  const dark = (x: number, y: number) => { const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = 0; };
  for (let y = 10 * X; y < 70 * X; y++) for (let x = 0; x < m.length * X; x++) if (m[Math.floor(x / X)] === "1") dark(15 * X + x, y);
  // digit-like strokes in the band under the bars
  if (digits) for (let y = 72 * X; y < 80 * X; y++) for (let x = 20 * X; x < (m.length + 10) * X; x++) if (Math.floor(x / X) % 3 === 0) dark(x, y);
  const corners = [{ x: 15 * X, y: 10 * X }, { x: (15 + m.length) * X, y: 10 * X }, { x: (15 + m.length) * X, y: 70 * X }, { x: 15 * X, y: 70 * X }];
  return { data, width: w, height: h, corners };
}

describe("one symbol, whatever ZXing called it", () => {
  const sq = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  it("drops a UPC-A misread with a checksum error on top of a clean EAN-13", () => {
    const codes: (Detection & { page: number })[] = [
      { page: 1, format: "EAN13", text: "4006381333931", confirmed: true, box, corners: sq(100, 100, 900, 600) },
      { page: 1, format: "UPCA", text: "006381333930", error: "ChecksumError", box, corners: sq(100, 100, 900, 600) },
    ];
    const kept = plausibleCodes(codes);
    expect(kept.map((k) => k.code.format)).toEqual(["EAN13"]);
    expect(kept[0]!.evidence.checkDigit).toBeUndefined();
  });
  it("keeps an EAN-13 starting with 0 and its UPC-A reading as one code", () => {
    const kept = plausibleCodes([
      { page: 1, format: "EAN13", text: "0036000291452", box, corners: sq(100, 100, 900, 600) },
      { page: 1, format: "UPCA", text: "036000291452", box, corners: sq(100, 100, 900, 600) },
    ]);
    expect(kept).toHaveLength(1);
    expect(family("EAN-13")).toBe(family("UPCA"));
  });
  it("still reports a lone code whose check digit is wrong", () => {
    const kept = plausibleCodes([{ page: 1, format: "UPCA", text: "036000291453", error: "ChecksumError", box }]);
    expect(kept[0]!.evidence.checkDigit).toEqual({ got: "3", expected: "2" });
  });
  it("produces no check-digit finding from a phantom UPC-A over a clean EAN-13", () => {
    const { data, width, height, corners } = ean13Crop("4006381333931", 6, true);
    const base = { page: 1, box, modules: 95, gs1: false, closeUp: { data, width, height, corners, pxPerMm: 6 / 0.33, pageEdge: { left: false, right: false, top: false, bottom: false } } };
    const f = measuredCodeFindings([{ ...base, format: "EAN13", text: "4006381333931", confirmed: true }, { ...base, format: "UPCA", text: "006381333930", error: "ChecksumError" }] as CloseUpCode[], new Map());
    expect(f).toHaveLength(1);
    expect(f[0]!.problem).not.toMatch(/check digit/);
  });
});

describe("decodability with bar gain (ISO/IEC 15420 reference decode)", () => {
  it("separates 1/7 and 2/8 by the bars' width", () => {
    expect(barSumThreshold(4, 4, false)).toBe(4);
    expect(barSumThreshold(3, 4, false)).toBe(3);
    expect(barSumThreshold(3, 3, true)).toBe(3);
    expect(barSumThreshold(5, 3, false)).toBeNull();
  });
  it("leaves digits without the ambiguity alone, and takes gain off those with it", () => {
    // element widths of an EAN-13 from its modules
    const widths = (code: string, gain: number) => {
      const m = modules(code), out: number[] = [];
      for (let i = 0; i < m.length; ) { let j = i; while (m[j] === m[i]) j++; out.push(j - i + (m[i] === "1" ? gain : -gain)); i = j; }
      return out;
    };
    // 4006305333936: no 1, 2, 7 or 8 after the first digit
    expect(decodability(widths("4006305333936", 0.3), "upcean")!.v).toBeGreaterThan(0.9);
    expect(decodability(widths("4006381333931", 0.3), "upcean")!.v).toBeCloseTo(0.4, 1);
  });
});

describe("ITF-14", () => {
  it("scans inside a bearer frame instead of reading it as a bar", () => {
    const q = scanQuiet({ left: 10, right: 10 }, { xPx: 10, quiet: { left: 10, right: 10, edge: [] }, bearer: { top: 50, bottom: 50, left: true, right: true } }, 8);
    expect(q.left).toBeLessThan(10);
    expect(q.left).toBeGreaterThan(9);
    expect(scanQuiet({ left: 10, right: 10 }, { xPx: 10, quiet: { left: 10, right: 10, edge: [] } }, 8)).toEqual({ left: 10, right: 10 });
  });
});

describe("the digits under an EAN/UPC", () => {
  const spec = specFor("EAN13", false);
  it("sees whether anything is printed where they go", () => {
    for (const digits of [true, false]) {
      const c = ean13Crop("4006381333931", 6, digits);
      const m = measureLinear({ ...c, pxPerMm: 6 / 0.33, pageEdge: { left: false, right: false, top: false, bottom: false } }, c.corners as never, "EAN13", spec);
      expect(m.hriInk).toBe(digits);
    }
  });
  it("asks for them when none are printed", () => {
    const c = ean13Crop("4006381333931", 6, false);
    const f = measuredCodeFindings([{ page: 1, format: "EAN13", text: "4006381333931", confirmed: true, box, modules: 95, closeUp: { ...c, pxPerMm: 6 / 0.33, pageEdge: { left: false, right: false, top: false, bottom: false } } }], new Map());
    expect(f[0]!.problem).toMatch(/No digits are printed under it/);
  });
});

describe("symbologies", () => {
  it("says a GTIN in plain Code 128 isn't a GS1 barcode", () => {
    const p = symbologyProblems({ format: "Code128", text: "5901234123457", gs1: false }, plain);
    expect(p.map((x) => x.text).join(" ")).toMatch(/isn't a GS1 barcode/);
    expect(symbologyProblems({ format: "Code128", text: "ORDER-12345", gs1: false }, plain)).toEqual([]);
  });
});

describe("photos of packs", () => {
  it("tells a photo from flat artwork", () => {
    const n = 200 * 200, art = new Uint8ClampedArray(n * 4), photo = new Uint8ClampedArray(n * 4);
    let s = 7;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < n; i++) {
      const bar = (i % 200) % 10 < 4;
      const a = bar ? 0 : 255, p = Math.round((bar ? 60 : 190) + (rnd() - 0.5) * 60 + (i % 200) / 4);
      art.set([a, a, a, 255], i * 4);
      photo.set([p, p, p, 255], i * 4);
    }
    expect(flatShare(art, 200, 200)).toBeGreaterThan(0.9);
    expect(looksPhotographic({ closeUp: { data: photo, width: 200, height: 200 } })).toBe(true);
    expect(looksPhotographic({ closeUp: { data: art, width: 200, height: 200 } })).toBe(false);
    expect(looksPhotographic({ camera: true, closeUp: null })).toBe(true);
  });
});
