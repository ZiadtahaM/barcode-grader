import { fileURLToPath } from "node:url";
// The whole pipeline on real files: pdf.js renders, ZXing finds and reads, the rules judge.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gradeFile } from "../src/node.js";
import { imageMeta, sniff } from "../src/image-meta.js";
import { svgSizeMm } from "../src/core.js";

const example = fileURLToPath(new URL("../examples/label.pdf", import.meta.url));
const corpus = (f: string) => fileURLToPath(new URL(`../bench/corpus/files/${f}`, import.meta.url));

describe("gradeFile", () => {
  it("finds, reads and judges the three codes on the example label", async () => {
    const r = await gradeFile(example);
    expect(r.kind).toBe("pdf");
    expect(r.codes.map((c) => c.format).sort()).toEqual(["EAN13", "QRCode", "UPCA"]);
    const ean = r.codes.find((c) => c.format === "EAN13")!;
    expect(ean.verdict).toBe("ok");
    expect(ean.size!.magnification).toBe(100);
    expect(ean.grade!.letter).toBe("A");
    const upc = r.codes.find((c) => c.format === "UPCA")!;
    expect(upc.text).toBe("614141000036");
    expect(upc.size!.magnification).toBe(70);
    expect(upc.verdict).toBe("fail");
    expect(upc.issues.map((i) => i.rule).sort()).toEqual(["barHeight", "quiet", "size"]);
    expect(upc.quiet!.right).toBeLessThan(9);
    const qr = r.codes.find((c) => c.format === "QRCode")!;
    expect(qr.text).toBe("https://example.com/01/09501101100015");
    expect(qr.size!.xMm).toBeCloseTo(0.5, 2);
  });

  it("measures a PNG by its own resolution, or by one given", async () => {
    const sized = await gradeFile(corpus("png-ean13-100-600-600.png"));
    expect(sized.sized).toBe(true);
    expect(sized.codes[0]!.size!.magnification).toBe(100);
    const bytes = new Uint8Array(readFileSync(corpus("png-ean13-100-600-600.png")));
    const unsized = await gradeFile(bytes, { dpi: 300 });
    expect(unsized.codes[0]!.size!.magnification).toBe(200);
  });

  it("flags a wrong check digit that ZXing reports as a checksum error", async () => {
    const r = await gradeFile(corpus("cd-ean13-0.pdf"));
    expect(r.codes[0]!.checkDigit?.ok).toBe(false);
    expect(r.codes[0]!.verdict).toBe("fail");
  });
});

describe("file facts", () => {
  it("sniffs kinds and reads PNG resolution", () => {
    const png = new Uint8Array(readFileSync(corpus("png-ean13-100-600-600.png")));
    expect(sniff(png)).toBe("png");
    expect(imageMeta(png).dpi).toBe(600);
    expect(sniff(new TextEncoder().encode("%PDF-1.4"))).toBe("pdf");
  });
  it("reads an SVG's printed size", () => {
    expect(svgSizeMm('<svg width="50mm" height="30mm">')).toEqual({ w: 50, h: 30 });
    expect(svgSizeMm('<svg viewBox="0 0 96 48">')!.w).toBeCloseTo(25.4, 5);
  });
});

describe("cli", () => {
  it("prints a report and exits 1 when something needs fixing", () => {
    let out = "", code = 0;
    try { out = execFileSync("node", ["dist/cli.js", example], { encoding: "utf8" }); } catch (e) { const x = e as { stdout: string; status: number }; out = x.stdout; code = x.status; }
    expect(code).toBe(1);
    expect(out).toMatch(/UPC-A {2}614141000036/);
    expect(out).toMatch(/Below GS1's 80–200%/);
  });
});

describe("SVG text", () => {
  // @napi-rs/canvas takes a font-family as one name and draws an unknown one in its default font
  // (none on a Linux server without fonts): Helvetica, Arial, generic and missing families become
  // the Liberation Sans that pdf.js ships, so an SVG's digits render the same everywhere
  it("draws Helvetica, Arial, generic and missing families in the bundled Liberation Sans", async () => {
    const { svgWithFallbackFont } = await import("../src/node.js");
    const has = (f: string) => f === "Futura";
    const svg = `<svg width="1"><text font-family="'Helvetica', Arial, sans-serif">1</text><text font-family='OCRB'>2</text><text style="font-weight:bold;font-family: Futura, serif">3</text><text>4</text><text style="font-family:'Helvetica Neue'" x="5">5</text></svg>`;
    expect(svgWithFallbackFont(svg, has)).toBe(`<svg font-family="BarcodeGraderLiberationSans" width="1"><text font-family="BarcodeGraderLiberationSans">1</text><text font-family='BarcodeGraderLiberationSans'>2</text><text style="font-weight:bold;font-family: Futura">3</text><text>4</text><text style="font-family:BarcodeGraderLiberationSans" x="5">5</text></svg>`);
  });
});
