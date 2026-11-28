import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { measureCloseUp, toCodeMeasure, type CloseUpCode } from "../src/rules/check.js";
import { measuredCodeFindings } from "./compat.js";

// Close-ups drawn at print resolution of six UPC-A labels drawn at known
// sizes: 70%, 82%, 100%, 150%, bars cut to 45%, and artwork 0.6 mm right of the bars.
type Raw = Omit<CloseUpCode, "closeUp"> & { closeUp: { png: string; width: number; height: number; corners: { x: number; y: number }[]; pxPerMm: number | null; pageEdge: { left: boolean; right: boolean; top: boolean; bottom: boolean } } };
const fixture = JSON.parse(readFileSync(new URL("./fixtures/barcode-closeups.json", import.meta.url), "utf8")) as Record<string, Raw[]>;

/** 8-bit RGB/RGBA/grey PNG to RGBA . */
function png(b64: string) {
  const b = Buffer.from(b64, "base64");
  let i = 8, w = 0, h = 0, ct = 0;
  const idat: Buffer[] = [];
  while (i < b.length) {
    const len = b.readUInt32BE(i), type = b.toString("ascii", i + 4, i + 8), d = b.subarray(i + 8, i + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]!; }
    if (type === "IDAT") idat.push(d);
    i += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const ch = ct === 2 ? 3 : ct === 6 ? 4 : ct === 0 ? 1 : 2, stride = w * ch;
  const out = new Uint8ClampedArray(w * h * 4), prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!, a = x >= ch ? cur[x - ch]! : 0, up = prev[x]!, c = x >= ch ? prev[x - ch]! : 0;
      const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
      cur[x] = (v + (f === 1 ? a : f === 2 ? up : f === 3 ? (a + up) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? up : c) : 0)) & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (ch >= 3) { out[o] = cur[x * ch]!; out[o + 1] = cur[x * ch + 1]!; out[o + 2] = cur[x * ch + 2]!; } else out[o] = out[o + 1] = out[o + 2] = cur[x * ch]!;
      out[o + 3] = 255;
    }
    prev.set(cur);
  }
  return { data: out, width: w, height: h };
}
// the fixtures draw the bars without their digits: as if OCR had read them (gaps.test.ts covers missing digits)
const load = (name: string): CloseUpCode[] => fixture[name]!.map((c) => ({ hri: c.text, ...c, closeUp: { ...c.closeUp, ...png(c.closeUp.png) } }));
const measured = (name: string) => { const c = load(name)[0]!; return toCodeMeasure(c, measureCloseUp(c)); };
const finding = (name: string) => measuredCodeFindings(load(name), new Map())[0]!.problem;

describe("barcode size, measured from the original at print resolution", () => {
  it("finds the X-dimension within a thousandth of a millimetre", () => {
    expect(measured("upca-70").xMm).toBeCloseTo(0.231, 3);
    expect(measured("upca-82").xMm).toBeCloseTo(0.2706, 3);
    expect(measured("upca-100").xMm).toBeCloseTo(0.33, 3);
    expect(measured("upca-150").xMm).toBeCloseTo(0.495, 3);
  });
  it("says what's wrong, in GS1's terms", () => {
    expect(finding("upca-70")).toMatch(/^UPC-A at 70% \(X 0\.231 mm\): Below GS1's 80–200% for retail tills\. Make it at least 80%\./);
    // inside 80–200%: the 90% line is this package's own, so it's advice in the summary, not a finding (GenSpecs §5.12.2.4: consult the printer)
    expect(finding("upca-82")).toMatch(/^UPC-A at 82% \(X 0\.271 mm\) reads .*look right\. At under 90% of the target size, ask your printer/);
    expect(measuredCodeFindings(load("upca-82"), new Map())[0]!.report.verdict).toBe("ok");
    expect(finding("upca-100")).toMatch(/^UPC-A at 100% \(X 0\.330 mm\) reads 036000291452\. Size, bar height, clear space and contrast look right\. Predicted print-quality grade from the artwork: A \(4\.0\/06\/660\)\.$/);
    expect(finding("upca-150")).toMatch(/look right/);
  });
  it("measures bar height and clear space", () => {
    expect(measured("upca-100").barHeightMm).toBeCloseTo(22.85, 0);
    expect(measured("upca-100-short").barHeightMm).toBeCloseTo(10.28, 0);
    expect(finding("upca-100-short")).toMatch(/bars are 10\.3 mm tall; at this size they should be 22\.9 mm/);
    expect(measured("upca-100-tightquiet").quiet?.right).toBeLessThan(3);
    expect(finding("upca-100-tightquiet")).toMatch(/Not enough clear space around it \(right 1\.\dX of 9X\)/);
    // artwork beside the code doesn't make the bars look short
    expect(finding("upca-100-tightquiet")).not.toMatch(/bars are/);
  });
  it("asks for the printed width of a file without a print size, and still grades it", () => {
    const c = { ...load("upca-100")[0]!, closeUp: { ...load("upca-100")[0]!.closeUp!, pxPerMm: null } };
    expect(measuredCodeFindings([c], new Map())[0]!.problem).toBe("UPC-A reads 036000291452. The file has no print size: give its printed width to measure the code's size. Predicted print-quality grade from the artwork: A (4.0/660).");
  });
  it("says where the size came from when the caller gave it", () => {
    const f = measuredCodeFindings(load("upca-100"), new Map(), undefined, undefined, { scale: { from: "printWidth", widthMm: 50 } })[0]!.problem;
    expect(f).toMatch(/look right\. Predicted print-quality grade from the artwork: A \(4\.0\/06\/660\)\. Size from the 50 mm printed width you entered\.$/);
  });
});

describe("reversed codes", () => {
  const reversed = (name: string): CloseUpCode => {
    const c = load(name)[0]!;
    return { ...c, inverted: true, closeUp: { ...c.closeUp!, data: c.closeUp!.data.map((v, i) => (i % 4 === 3 ? v : 255 - v)) } };
  };
  it("measures a light-on-dark code fully, with its colours as printed", () => {
    const m = toCodeMeasure(reversed("upca-100"), measureCloseUp(reversed("upca-100")));
    expect(m.xMm).toBeCloseTo(0.33, 3);
    expect(m.barHeightMm).toBeCloseTo(22.85, 0);
    expect(m.quiet?.left).toBeGreaterThan(8.5);
    expect(m.colour!.bar[0]).toBeGreaterThan(200);
    expect(m.colour!.space[0]).toBeLessThan(50);
  });
  it("keeps the warning that retail scanners can't read it", () => {
    const f = measuredCodeFindings([reversed("upca-100")], new Map())[0]!.problem;
    expect(f).toMatch(/^UPC-A at 100% \(X 0\.330 mm\): Light bars on a dark background: retail scanners don't read reversed barcodes\./);
    // graded as a scanner sees it: a reversed linear code doesn't decode
    expect(f).toMatch(/Predicted print-quality grade from the artwork: F \(0\.0\/06\/660\), below the C \(1\.5\) GS1 asks for\. Lowest: decode \(light bars on a dark background\)\./);
    expect(measuredCodeFindings([reversed("upca-70")], new Map())[0]!.problem).toMatch(/Below GS1's 80–200%/);
  });
});

describe("print quality and print process", () => {
  it("grades a code crowded in its quiet zone F, and says why", () => {
    expect(finding("upca-100-tightquiet")).toMatch(/Predicted print-quality grade from the artwork: F \(0\.0\/06\/660\), below the C \(1\.5\) GS1 asks for\. Lowest: decode \(something in the clear space, or a broken bar\)\./);
  });
  it("states the bar width as drawn and carries the print process as a label, judging neither", () => {
    const flexo = measuredCodeFindings(load("upca-100"), new Map(), undefined, undefined, { process: "flexo" })[0]!.problem;
    expect(flexo).toMatch(/^UPC-A at 100% \(X 0\.330 mm\) reads 036000291452\. Size, bar height, clear space and contrast look right\./);
    expect(flexo).toMatch(/Bars are drawn at nominal width: no bar width adjustment\. Print process given: flexo\./);
    expect(measuredCodeFindings(load("upca-100"), new Map(), undefined, undefined, { process: "digital" })[0]!.problem).toMatch(/look right/);
  });
  it("grades a QR code after ISO/IEC 15415", () => {
    // a 21×21 QR-shaped grid, 8 px a module, X 0.5 mm
    const N = 21, x = 8, qz = 4, w = (N + 2 * qz) * x;
    let seed = 3;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const g = Array.from({ length: N }, () => Array.from({ length: N }, () => rand() > 0.5));
    for (const [c0, r0] of [[0, 0], [N - 7, 0], [0, N - 7]] as const) for (let yy = -1; yy <= 7; yy++) for (let xx = -1; xx <= 7; xx++) {
      const c = c0 + xx, r = r0 + yy;
      if (c >= 0 && r >= 0 && c < N && r < N) g[r]![c] = xx >= 0 && yy >= 0 && xx <= 6 && yy <= 6 && Math.max(Math.abs(xx - 3), Math.abs(yy - 3)) !== 2;
    }
    for (let i = 8; i <= N - 9; i++) { g[6]![i] = i % 2 === 0; g[i]![6] = i % 2 === 0; }
    const data = new Uint8ClampedArray(w * w * 4);
    for (let py = 0; py < w; py++) for (let px = 0; px < w; px++) {
      const c = Math.floor(px / x) - qz, r = Math.floor(py / x) - qz, on = c >= 0 && r >= 0 && c < N && r < N && g[r]![c]!;
      data.fill(on ? 0 : 255, (py * w + px) * 4, (py * w + px) * 4 + 3); data[(py * w + px) * 4 + 3] = 255;
    }
    const a = qz * x, b = a + N * x;
    const qr: CloseUpCode = {
      page: 1, format: "QRCode", text: "Batch 42", version: 1, ecLevel: "M", modules: 21, box: { x: 0, y: 0, w: 0.1, h: 0.1 },
      closeUp: { data, width: w, height: w, corners: [{ x: a, y: a }, { x: b, y: a }, { x: b, y: b }, { x: a, y: b }], pxPerMm: x / 0.5, pageEdge: { left: false, right: false, top: false, bottom: false } },
    };
    expect(measuredCodeFindings([qr], new Map())[0]!.problem).toMatch(/^QR code reads Batch 42\. .*Predicted print-quality grade from the artwork: A \(4\.0\/16\/660\)\.$/);
  });
});

describe("only codes that are codes", () => {
  it("posts nothing for 2D patterns ZXing finds in type, and never a wrong check digit for them", () => {
    const real = load("upca-100")[0]!;
    const phantom = (format: string, error: string): CloseUpCode => ({ ...real, format, text: "��", error, confirmed: false });
    const out = measuredCodeFindings([phantom("QRCode", "ChecksumError @ QRDecoder.cpp:361"), phantom("DataMatrix", "ChecksumError @ DMDecoder.cpp:425"), phantom("RMQRCode", "ChecksumError"), real], new Map());
    expect(out).toHaveLength(1);
    expect(out[0]!.problem).toMatch(/^UPC-A at 100%/);
    expect(out.some((f) => /check digit/.test(f.problem))).toBe(false);
  });
  it("reports a wrong check digit with the right one, when the bars decoded", () => {
    const real = load("upca-100")[0]!;
    const out = measuredCodeFindings([{ ...real, text: "036000291453", error: "ChecksumError" }], new Map());
    expect(out[0]!.problem).toMatch(/The check digit should be 2\./);
  });
});
