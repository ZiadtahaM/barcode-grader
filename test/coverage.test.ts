import { fileURLToPath } from "node:url";
// What docs/symbologies.md claims, one test per claim: a symbol drawn with bwip-js, graded through
// the public API (gradeFile), and the report checked for the fields and issues the page says are
// there. A "known gap" test states what should happen and is marked `it.fails`: when one starts
// passing, the gap is closed and docs/symbologies.md (and docs/spec-map.md) need the same update.
import { describe, expect, it } from "vitest";
import bwipjs from "bwip-js/node";
import { gradeFile, type CodeReport, type GradeOptions, type Rule } from "../src/node.js";

const corpus = (f: string) => fileURLToPath(new URL(`../bench/corpus/files/${f}`, import.meta.url));

/** bwip-js draws a linear module `scale` pixels wide and a 2D module twice that. */
const SCALE = 4;
/** bwip-js's `height` (mm at 72 dpi) for bars `modules` X tall. */
const tall = (modules: number) => modules / (72 / 25.4);
/** Bars `mm` tall on a symbol printed at `xMm` a module. */
const barsMm = (mm: number, xMm: number) => tall(mm / xMm);

type Draw = { bcid: string; text: string; xMm: number; matrix?: boolean; opts?: Record<string, unknown>; grade?: GradeOptions };

/** Draw one symbol as a PNG and grade it at the resolution that prints a module `xMm` wide. */
async function grade(d: Draw): Promise<CodeReport[]> {
  const png = await bwipjs.toBuffer({ bcid: d.bcid, text: d.text, scale: SCALE, paddingwidth: 20, paddingheight: 20, backgroundcolor: "FFFFFF", ...d.opts });
  const pxPerModule = d.matrix ? SCALE * 2 : SCALE;
  const r = await gradeFile(new Uint8Array(png), { dpi: (pxPerModule * 25.4) / d.xMm, ...d.grade });
  return r.codes;
}
async function one(d: Draw): Promise<CodeReport> {
  const codes = await grade(d);
  expect(codes, `${d.bcid} ${d.text}: codes found`).toHaveLength(1);
  return codes[0]!;
}
const rules = (c: CodeReport) => c.issues.map((i) => i.rule).sort();
const has = (c: CodeReport, rule: Rule, level?: "fail" | "check") => c.issues.some((i) => i.rule === rule && (!level || i.level === level));

// ---------- EAN/UPC ----------

const RETAIL = [
  { name: "UPC-A", bcid: "upca", text: "036000291452", format: "UPCA", quiet: { left: 9, right: 9 }, barMm: 22.85 },
  { name: "UPC-E", bcid: "upce", text: "01234558", format: "UPCE", quiet: { left: 9, right: 7 }, barMm: 22.85 },
  { name: "EAN-13", bcid: "ean13", text: "5901234123457", format: "EAN13", quiet: { left: 11, right: 7 }, barMm: 22.85 },
  { name: "EAN-8", bcid: "ean8", text: "96385074", format: "EAN8", quiet: { left: 7, right: 7 }, barMm: 18.23 },
] as const;

describe.each(RETAIL)("$name", (s) => {
  const base = (xMm = 0.33, opts: Record<string, unknown> = {}): Draw => ({ bcid: s.bcid, text: s.text, xMm, opts: { height: barsMm(s.barMm, 0.33), includetext: true, ...opts } });

  it("is read, and every check is in the report", async () => {
    const c = await one(base());
    expect(c.format).toBe(s.format);
    expect(c.name).toBe(s.name);
    expect(c.text).toBe(s.text);
    expect(c.checkDigit).toEqual({ ok: true, expected: s.text.at(-1) });
    expect(c.size).toMatchObject({ magnification: 100, minPct: 80, maxPct: 200, minMm: 0.264, maxMm: 0.66 });
    expect(c.size!.xMm).toBeCloseTo(0.33, 2);
    expect(c.barHeight!.neededMm).toBeCloseTo(s.barMm, 2);
    expect(c.barHeight!.mm).toBeCloseTo(s.barMm, 0);
    expect(c.quiet!.need).toEqual(s.quiet);
    expect(c.quiet!.left).toBeGreaterThanOrEqual(s.quiet.left);
    expect(c.colour!.contrast).toBeGreaterThan(0.9);
    expect(c.grade).toMatchObject({ letter: "A", required: 1.5 });
    expect(c.grade!.notation).toMatch(/^4\.0\/06\/660$/);
    expect(c.issues).toEqual([]);
    expect(c.verdict).toBe("ok");
  });
  it("flags a size under 80%", async () => expect(has(await one(base(0.231)), "size", "fail")).toBe(true));
  // inside GS1's 0.264–0.660 mm: no finding. The 90% line is this package's own, so it's advice in the summary (GenSpecs §5.12.2.4: ask the printer)
  it("advises, without a finding, on a size inside the range but under 90%", async () => {
    const c = await one(base(0.2805));
    expect(c.issues).toEqual([]);
    expect(c.summary).toMatch(/ask your printer for the smallest size their press holds/);
  });
  it("flags bars cut to half height", async () => expect(has(await one(base(0.33, { height: barsMm(s.barMm / 2, 0.33) })), "barHeight", "fail")).toBe(true));
  it("flags red bars", async () => expect(has(await one(base(0.33, { barcolor: "E03020" })), "colour", "fail")).toBe(true));
  it("flags light bars on a dark background", async () => {
    const c = await one(base(0.33, { barcolor: "FFFFFF", textcolor: "FFFFFF", backgroundcolor: "000000" }));
    expect(c.inverted).toBe(true);
    expect(has(c, "colour", "fail")).toBe(true);
    expect(has(c, "grade", "fail")).toBe(true);
  });
  it("flags a missing human-readable number", async () => expect(has(await one(base(0.33, { includetext: false })), "content", "fail")).toBe(true));
});

describe("EAN/UPC, the rest", () => {
  it("flags artwork in the right quiet zone of an EAN-13", async () => {
    const c = await one({ bcid: "ean13", text: "5901234123457", xMm: 0.33, opts: { height: barsMm(22.85, 0.33), includetext: true, paddingwidth: 0 } });
    expect(c.quiet!.right).toBeLessThan(7);
    expect(has(c, "quiet", "fail")).toBe(true);
    // the scans run into whatever sits in the quiet zone, so the grade's decode fails too
    expect(has(c, "grade", "fail")).toBe(true);
  });
  it.each([["cd-ean13-0.pdf", "EAN13"], ["cd-upca-2.pdf", "UPCA"], ["cd-ean8-4.pdf", "EAN8"], ["cd-upce-0.pdf", "UPCE"], ["cd-itf14-0.pdf", "ITF"]])("flags the wrong check digit in %s", async (file) => {
    const r = await gradeFile(corpus(file));
    expect(r.codes).toHaveLength(1);
    expect(r.codes[0]!.checkDigit!.ok).toBe(false);
    expect(has(r.codes[0]!, "checkDigit", "fail")).toBe(true);
  });
  it.each(["hri-ean13-1.pdf", "hri-upca-4.pdf", "hri-ean8-6.pdf", "hri-itf14-0.pdf"])("flags digits under the bars that differ from the bars (PDF text layer): %s", async (file) => {
    const r = await gradeFile(corpus(file));
    expect(has(r.codes[0]!, "content", "fail")).toBe(true);
    expect(r.codes[0]!.issues.find((i) => i.rule === "content")!.text).toMatch(/digits printed under it/);
  });
  it.each(["hri-ean13-3.pdf", "hri-upca-5.pdf"])("says nothing when the digits match: %s", async (file) => {
    expect(has((await gradeFile(corpus(file))).codes[0]!, "content")).toBe(false);
  });
  it("says what a prefix means on a product: 952 is GS1's demonstration range", async () => {
    const c = await one({ bcid: "ean13", text: "952012345678", xMm: 0.33, opts: { height: barsMm(22.85, 0.33), includetext: true } });
    expect(has(c, "content", "fail")).toBe(true);
    expect(c.issues.find((i) => i.rule === "content")!.text).toMatch(/952/);
  });
  it("fails a UPC-E in number system 1 (GenSpecs §5.2.2.4.1: D1 SHALL always be zero)", async () => {
    const c = await one({ bcid: "upce", text: "1234558", xMm: 0.33, opts: { height: barsMm(22.85, 0.33), includetext: true } });
    expect(has(c, "symbology", "fail")).toBe(true);
  });
  it("states bar width as drawn and never judges it against a print process (GenSpecs §5.12.4.2.1 gives no figures)", async () => {
    const d: Draw = { bcid: "ean13", text: "5901234123457", xMm: 0.33, opts: { scale: 8, height: barsMm(22.85, 0.33), includetext: true } };
    const png = await bwipjs.toBuffer({ bcid: d.bcid, text: d.text, paddingwidth: 20, paddingheight: 20, backgroundcolor: "FFFFFF", ...d.opts });
    const dpi = (8 * 25.4) / 0.33;
    for (const process of [undefined, "flexo", "digital"] as const) {
      const c = (await gradeFile(new Uint8Array(png), { dpi, ...(process ? { process } : {}) })).codes[0]!;
      expect(has(c, "print")).toBe(false);
      expect(c.verdict).toBe("ok");
      if (process) expect(c.summary).toContain(`Print process given: ${process}.`);
    }
  });
});

describe("add-on symbols (EAN-2, EAN-5)", () => {
  it.each([["two-digit", "9771234567003 12"], ["five-digit", "9781234567897 51299"]])("reads the main symbol beside a %s add-on and passes it", async (_n, text) => {
    const c = await one({ bcid: "ean13", text, xMm: 0.33, opts: { height: barsMm(22.85, 0.33), includetext: true } });
    expect(c.format).toBe("EAN13");
    expect(c.verdict).toBe("ok");
  });
  // GenSpecs §5.2.2.5. ZXing reads an add-on up to about 10X from the main symbol; GS1 allows 7X to
  // 12X (Table 5-11), so one drawn at the 12X bwip-js uses by default isn't read
  it.each([["two-digit", "9771234567003 12", "12"], ["five-digit", "9781234567897 51299", "51299"]])("reports a %s add-on's digits, unchecked", async (_n, text, addOn) => {
    const c = await one({ bcid: "ean13", text, xMm: 0.33, opts: { height: barsMm(22.85, 0.33), includetext: true, addongap: 9 } });
    expect(c.text).toBe(text.split(" ")[0]);
    expect(c.addOn).toBe(addOn);
    expect(c.summary).toContain(`with add-on ${addOn}`);
    expect(c.verdict).toBe("ok");
  });
});

// ---------- ITF-14 ----------

describe("ITF-14", () => {
  const itf = (xMm: number, opts: Record<string, unknown> = {}, bcid = "itf14"): Draw => ({ bcid, text: "15400141288763", xMm, opts: { height: barsMm(32, xMm), includetext: true, ...opts } });
  it("is read, and every check is in the report", async () => {
    const c = await one(itf(0.6));
    expect(c.format).toBe("ITF");
    expect(c.text).toBe("15400141288763");
    expect(c.checkDigit).toEqual({ ok: true, expected: "3" });
    expect(c.size).toMatchObject({ minMm: 0.495, maxMm: 1.016, magnification: null });
    expect(c.size!.xMm).toBeCloseTo(0.6, 2);
    expect(c.barHeight!.neededMm).toBe(31.75);
    expect(c.quiet!.need).toEqual({ left: 10, right: 10 });
    expect(c.colour!.contrast).toBeGreaterThan(0.9);
    expect(c.grade).toMatchObject({ letter: "A", required: 1.5 });
    expect(c.grade!.notation).toMatch(/\/10\/660$/);
    expect(c.issues).toEqual([]);
  });
  it("asks for 0.5/20/660 from X 0.635 mm", async () => {
    const c = await one(itf(0.8));
    expect(c.grade!.required).toBe(0.5);
    expect(c.grade!.notation).toMatch(/\/20\/660$/);
  });
  it("flags an X-dimension under 0.495 mm and bars under 31.75 mm", async () => {
    const c = await one(itf(0.4, { height: barsMm(21, 0.4) }));
    expect(has(c, "size", "fail")).toBe(true);
    expect(has(c, "barHeight", "fail")).toBe(true);
  });
  it("flags missing bearer bars", async () => {
    const c = await one(itf(0.6, { includetext: false }, "interleaved2of5"));
    expect(has(c, "symbology", "fail")).toBe(true);
    expect(c.issues.find((i) => i.rule === "symbology")!.text).toMatch(/bearer/);
  });
  it("says an ITF that isn't 14 digits isn't a GS1 symbol", async () => {
    const c = await one({ bcid: "interleaved2of5", text: "1234567890", xMm: 0.5, opts: { height: tall(30) } });
    expect(has(c, "symbology", "check")).toBe(true);
    expect(c.size!.minMm).toBeNull();
  });
  it("names a 14-digit ITF with a GS1 check digit \"ITF-14\" (GenSpecs §5.3)", async () => expect((await one(itf(0.6))).name).toBe("ITF-14"));
});

// ---------- GS1-128 and Code 128 ----------

describe("GS1-128", () => {
  const g = (text: string, opts: Record<string, unknown> = {}, xMm = 0.5): Draw => ({ bcid: "gs1-128", text, xMm, opts: { height: barsMm(32, xMm), ...opts } });
  it("is read as GS1 data, and every check is in the report", async () => {
    const c = await one(g("(01)19501101530000(10)LOT42"));
    expect(c).toMatchObject({ format: "Code128", name: "GS1-128", gs1: true });
    expect(c.text).toBe("011950110153000010LOT42");
    expect(c.checkDigit).toEqual({ ok: true, expected: "0" });
    expect(c.size).toMatchObject({ minMm: 0.495, maxMm: 1.016 });
    expect(c.barHeight!.neededMm).toBe(31.75);
    expect(c.quiet!.need).toEqual({ left: 10, right: 10 });
    expect(c.colour!.contrast).toBeGreaterThan(0.9);
    expect(c.grade).toMatchObject({ letter: "A", required: 1.5 });
    expect(c.grade!.notation).toMatch(/\/10\/660$/);
    expect(c.issues).toEqual([]);
  });
  it("checks an SSCC's check digit", async () => {
    expect((await one(g("(00)354123450000000014"))).checkDigit).toEqual({ ok: true, expected: "4" });
    const bad = (await gradeFile(corpus("cd-gs1128-sscc.pdf"))).codes[0]!;
    expect(has(bad, "checkDigit", "fail")).toBe(true);
  });
  it("flags a date that isn't one", async () => {
    const c = await one(g("(01)19501101530000(17)271332", { dontlint: true }));
    expect(has(c, "symbology", "fail")).toBe(true);
  });
  it("flags short bars", async () => expect(has(await one(g("(01)19501101530000(10)LOT42", { height: barsMm(17, 0.5) })), "barHeight", "fail")).toBe(true));
  it("flags red bars, and a symbol longer than 165 mm with its quiet zones", async () => {
    expect(has(await one(g("(01)19501101530000(10)LOT42", { barcolor: "E03020" })), "colour", "fail")).toBe(true);
    const long = await one(g("(01)19501101530000(10)ABCDEFGHIJKLMNOPQRST", {}, 0.9));
    expect(long.issues.some((i) => i.rule === "symbology" && /165 mm/.test(i.text))).toBe(true);
  });
  // GenSpecs §4.13.2: the GTIN must be on the same physical entity, "not necessarily… in the same data carrier": a check, not a fail
  it("asks to check a lot number with no GTIN on the page", async () => {
    const c = await one(g("(10)LOT42"));
    expect(c.issues).toEqual([{ rule: "symbology", level: "check", text: expect.stringMatching(/^\(10\) goes with \(01\).*no barcode on this page carries it/) }]);
  });
  // GenSpecs §5.4.4.3: 48 data characters, counting each FNC1 used as a separator
  it("counts the separators in the 48 data characters", async () => {
    const c = await one(g("(01)09501101530003(10)ABCDEFGHIJKLMNOPQRS(21)123456789", {}, 0.33));
    expect(c.text.length).toBe(49);
    expect(c.issues.some((i) => i.rule === "symbology" && i.level === "fail" && /at most 48/.test(i.text))).toBe(true);
  });
  it("compares the bracketed text under the bars with the data (PDF text layer)", async () => {
    expect(has((await gradeFile(corpus("hri-gs1128-0.pdf"))).codes[0]!, "content", "fail")).toBe(true);
  });
  it("accepts every Application Identifier in GS1's table, such as (7007)", async () => {
    expect(has(await one(g("(01)09501101530003(7007)250101")), "symbology")).toBe(false);
  });
});

describe("Code 128 (not GS1)", () => {
  it("is read; size and grade have no GS1 requirement", async () => {
    const c = await one({ bcid: "code128", text: "HELLO-1234", xMm: 0.5, opts: { height: tall(40) } });
    expect(c).toMatchObject({ format: "Code128", name: "Code 128", gs1: false, checkDigit: null });
    expect(c.size).toMatchObject({ minMm: null, maxMm: null });
    expect(c.barHeight).toMatchObject({ neededMm: null });
    expect(c.quiet!.need).toEqual({ left: 10, right: 10 });
    expect(c.grade).toMatchObject({ letter: "A", required: null });
    expect(c.issues).toEqual([]);
  });
  it("flags GS1 data and bare GTINs encoded without FNC1", async () => {
    expect(has(await one({ bcid: "code128", text: "010950110153000317271231", xMm: 0.5, opts: { height: tall(40) } }), "symbology", "fail")).toBe(true);
    expect(has(await one({ bcid: "code128", text: "5901234123457", xMm: 0.5, opts: { height: tall(40) } }), "symbology", "fail")).toBe(true);
  });
});

// ---------- GS1 DataBar ----------

describe("GS1 DataBar", () => {
  const GTIN = "(01)09501101530003";
  // GenSpecs Table 5-44 and its note ****: 46X at retail POS (15.19 mm at 0.330 mm), and 1.5/06/660
  it("Omnidirectional: read as (01) + GTIN, with size, 46X bar height, guard space and a grade", async () => {
    const c = await one({ bcid: "databaromni", text: GTIN, xMm: 0.33, opts: { height: tall(46) } });
    expect(c).toMatchObject({ format: "DataBar", name: "GS1 DataBar", gs1: true, text: "0109501101530003" });
    expect(c.checkDigit).toEqual({ ok: true, expected: "3" });
    // magnification is an EAN/UPC term (GenSpecs §5.12.2.2): DataBar's size is its X in mm
    expect(c.size).toMatchObject({ magnification: null, minMm: 0.264, maxMm: 0.66 });
    expect(c.barHeight!.neededMm).toBeCloseTo(15.19, 2);
    expect(c.quiet!.need).toEqual({ left: 1, right: 1 });
    expect(c.colour!.contrast).toBeGreaterThan(0.9);
    expect(has(await one({ bcid: "databaromni", text: GTIN, xMm: 0.33, opts: { height: tall(46), barcolor: "E03020" } }), "colour", "fail")).toBe(true);
    expect(c.grade!.letter).toBe("A");
    expect(c.grade!.required).toBe(1.5);
    expect(c.grade!.notation).toMatch(/\/06\/660$/);
    expect(c.issues).toEqual([]);
  });
  it.each([["Truncated", "databartruncated"], ["Stacked", "databarstacked"]])("%s: read, and reported as a short DataBar that tills don't scan", async (_n, bcid) => {
    const c = await one({ bcid, text: GTIN, xMm: 0.33 });
    expect(c.format).toBe("DataBar");
    expect(rules(c)).toEqual(["barHeight"]);
    expect(c.issues[0]!.level).toBe("check");
  });
  it("Stacked Omnidirectional: read, no issue", async () => {
    const c = await one({ bcid: "databarstackedomni", text: GTIN, xMm: 0.33 });
    expect(c.format).toBe("DataBar");
    expect(c.checkDigit!.ok).toBe(true);
    expect(c.issues).toEqual([]);
  });
  it("Limited: read, flagged as not for tills, size not judged", async () => {
    const c = await one({ bcid: "databarlimited", text: "(01)00312345678906", xMm: 0.33 });
    expect(c.format).toBe("DataBarLimited");
    expect(c.checkDigit!.ok).toBe(true);
    expect(has(c, "symbology", "check")).toBe(true);
    expect(c.size).toMatchObject({ minMm: null, maxMm: null });
    expect(c.barHeight!.neededMm).toBeCloseTo(10 * 0.33, 2);
  });
  it("Expanded: read with its Application Identifiers, 34X bar height", async () => {
    const c = await one({ bcid: "databarexpanded", text: "(01)09501101530003(3103)000150", xMm: 0.33 });
    expect(c).toMatchObject({ format: "DataBarExpanded", text: "01095011015300033103000150" });
    expect(c.checkDigit!.ok).toBe(true);
    expect(c.barHeight!.neededMm).toBeCloseTo(11.23, 2);
    expect(c.issues).toEqual([]);
    expect(has(await one({ bcid: "databarexpanded", text: "(01)09501101530003(3103)000150", xMm: 0.2 }), "size", "fail")).toBe(true);
  });
  it("Expanded Stacked: read with its Application Identifiers", async () => {
    const c = await one({ bcid: "databarexpandedstacked", text: "(01)09501101530003(3103)000150(10)ABC123", xMm: 0.33, opts: { segments: 4 } });
    expect(c).toMatchObject({ format: "DataBarExpanded", text: "0109501101530003310300015010ABC123" });
    expect(c.issues).toEqual([]);
  });
  // the grade of a stacked symbol is read row by row (grade.ts stackedRows): a shift of a fraction of
  // a pixel mustn't move it (an Expanded Stacked once went from A to F on a 0.021 pt shift)
  it.each([["Expanded Stacked", "databarexpandedstacked", "(01)09501101530003(3103)000150(10)ABC123", { segments: 4 }], ["Stacked Omnidirectional", "databarstackedomni", GTIN, {}], ["Stacked", "databarstacked", GTIN, {}]])("%s: the same grade wherever the pixel grid falls", async (_n, bcid, text, opts) => {
    const svg0 = bwipjs.toSVG({ bcid, text, ...opts, paddingwidth: 6, paddingheight: 6 });
    const [, W, H] = svg0.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!.map(Number) as [number, number, number];
    const grades = new Set<string>();
    for (const d of [0, 0.021, 0.13, 0.27, 0.41, 0.5, 0.77]) {
      // bwip-js's SVG unit is a point at scale 2 (a module is 2 units): 0.165 mm a unit prints X at 0.33 mm
      const svg = svg0.replace(/<svg[^>]*>/, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * 0.165}mm" height="${H * 0.165}mm"><rect width="${W}" height="${H}" fill="#fff"/><g transform="translate(${d} ${d * 0.7})">`).replace("</svg>", "</g></svg>");
      const codes = (await gradeFile(new TextEncoder().encode(svg))).codes;
      expect(codes).toHaveLength(1);
      grades.add(codes[0]!.grade!.notation);
    }
    expect([...grades]).toEqual(["4.0/06/660"]);
  });
  it("fails an Omnidirectional at the square 33X, under the 46X of GS1's retail table (Table 5-44 note ****)", async () => {
    expect(has(await one({ bcid: "databaromni", text: GTIN, xMm: 0.33, opts: { height: tall(33) } }), "barHeight", "fail")).toBe(true);
    expect(has(await one({ bcid: "databaromni", text: GTIN, xMm: 0.33, opts: { height: tall(40) } }), "barHeight", "fail")).toBe(true);
  });
  it("fails a Limited under its 10X minimum height (GenSpecs §5.5.2.2)", async () => {
    expect(has(await one({ bcid: "databarlimited", text: "(01)00312345678906", xMm: 0.33, opts: { height: tall(6) } }), "barHeight", "fail")).toBe(true);
  });
});

// ---------- QR Code ----------

describe("QR Code", () => {
  const qr = (text: string, xMm = 0.5, opts: Record<string, unknown> = {}, bcid = "qrcode"): Draw => ({ bcid, text, xMm, matrix: true, opts: { eclevel: "M", ...opts } });
  it("plain: read, 4X quiet zone on four sides, a grade, no GS1 size range", async () => {
    const c = await one(qr("https://example.com/page"));
    expect(c).toMatchObject({ format: "QRCode", name: "QR code", gs1: false, checkDigit: null, barHeight: null });
    expect(c.size!.xMm).toBeCloseTo(0.5, 2);
    expect(c.size).toMatchObject({ minMm: null, maxMm: null });
    expect(c.quiet!.need).toEqual({ left: 4, right: 4 });
    expect([c.quiet!.left, c.quiet!.right, c.quiet!.top, c.quiet!.bottom].every((v) => v !== null && v >= 4)).toBe(true);
    expect(c.grade).toMatchObject({ letter: "A", required: null });
    expect(c.colour!.contrast).toBeGreaterThan(0.9);
    expect(c.issues).toEqual([]);
    expect(has(await one(qr("https://example.com/page", 0.5, { barcolor: "E03020" })), "colour", "fail")).toBe(true);
  });
  it("flags a quiet zone under 4X and a reversed code", async () => {
    expect(has(await one(qr("https://example.com/page", 0.5, { paddingwidth: 2, paddingheight: 2 })), "quiet", "fail")).toBe(true);
    const rev = await one(qr("https://example.com/page", 0.5, { barcolor: "FFFFFF", backgroundcolor: "000000" }));
    expect(rev.inverted).toBe(true);
    expect(rules(rev)).toEqual(["colour"]);
    expect(rev.issues[0]!.level).toBe("check");
  });
  // GS1 QR Code is in Table 5-45 only: X 0.396–0.743 mm, 1.5/12/660
  it("GS1 QR Code: element strings, check digit, 0.396–0.743 mm, grade C asked", async () => {
    const c = await one(qr("(01)09501101530003(17)301231(10)AB12", 0.5, {}, "gs1qrcode"));
    expect(c).toMatchObject({ format: "QRCode", name: "GS1 QR code", gs1: true });
    expect(c.checkDigit).toEqual({ ok: true, expected: "3" });
    expect(c.size).toMatchObject({ minMm: 0.396, maxMm: 0.743, magnification: null });
    expect(c.grade).toMatchObject({ letter: "A", required: 1.5 });
    expect(c.grade!.notation).toMatch(/\/12\/660$/);
    expect(has(await one(qr("(01)09501101530003", 0.85, {}, "gs1qrcode")), "size", "fail")).toBe(true);
    expect(c.issues).toEqual([]);
    expect(has(await one(qr("(01)09501101530003(17)271332", 0.5, { dontlint: true }, "gs1qrcode")), "symbology", "fail")).toBe(true);
  });
  it("GS1 Digital Link: GTIN check digit, size range, path order, https", async () => {
    const c = await one(qr("https://example.com/01/09501101530003"));
    expect(c.gs1).toBe(false);
    expect(c.checkDigit).toEqual({ ok: true, expected: "3" });
    expect(c.size).toMatchObject({ minMm: 0.396, maxMm: 0.99 });
    expect(c.issues).toEqual([]);
    expect(has(await one(qr("https://example.com/01/09501101530003", 0.3)), "size", "fail")).toBe(true);
    expect(has(await one(qr("https://example.com/01/09501101530003/21/123/10/AB")), "symbology", "fail")).toBe(true);
    expect(has(await one(qr("http://example.com/01/09501101530003")), "symbology", "check")).toBe(true);
    expect(has((await gradeFile(corpus("cd-gs1dl-gtin.pdf"))).codes[0]!, "checkDigit", "fail")).toBe(true);
  });
  // Digital Link 1.7.0 §4.1, §4.5: 14 digits since 1.4, and the convenience alphas are gone since 1.3. GS1's
  // Barcode Syntax Engine rejects both by default, so a current scanner breaks: fail
  it("fails a Digital Link GTIN of fewer than 14 digits, and a convenience alpha", async () => {
    expect(has(await one(qr("https://example.com/01/9501101530003")), "symbology", "fail")).toBe(true);
    expect(has(await one(qr("https://example.com/gtin/09501101530003")), "symbology", "fail")).toBe(true);
  });
  // Digital Link §4.9: upui-path = gtin-comp tpx-comp; payTo-path = payTo-comp refNo-comp
  it("accepts /01/…/235/… and /415/…/8020/… paths", async () => {
    expect((await one(qr("https://example.com/01/09501101530003/235/ABC123"))).issues).toEqual([]);
    expect(has(await one(qr("https://example.com/415/9501101530010/8020/INV42")), "symbology")).toBe(false);
  });
});

// ---------- Data Matrix ----------

describe("Data Matrix", () => {
  const dm = (text: string, bcid = "datamatrix", xMm = 0.5, opts: Record<string, unknown> = {}): Draw => ({ bcid, text, xMm, matrix: true, opts });
  it("plain: read, 1X quiet zone on four sides, a grade, no GS1 size range", async () => {
    const c = await one(dm("Hello world"));
    expect(c).toMatchObject({ format: "DataMatrix", name: "Data Matrix", gs1: false, checkDigit: null });
    expect(c.size!.xMm).toBeCloseTo(0.5, 1);
    expect(c.size).toMatchObject({ minMm: null, maxMm: null });
    expect(c.quiet!.need).toEqual({ left: 1, right: 1 });
    expect(c.grade).toMatchObject({ letter: "A", required: null });
    expect(c.issues).toEqual([]);
  });
  it("GS1 DataMatrix: element strings, check digit, 0.396–0.990 mm, grade C asked, quiet zone", async () => {
    const c = await one(dm("(01)09501101530003(17)301231(10)AB12", "gs1datamatrix"));
    expect(c).toMatchObject({ format: "DataMatrix", name: "GS1 DataMatrix", gs1: true });
    expect(c.checkDigit).toEqual({ ok: true, expected: "3" });
    expect(c.size).toMatchObject({ minMm: 0.396, maxMm: 0.99 });
    expect(c.grade).toMatchObject({ letter: "A", required: 1.5 });
    expect(c.colour!.contrast).toBeGreaterThan(0.9);
    expect(c.issues).toEqual([]);
    expect(has(await one(dm("(01)09501101530003(17)301231(10)AB12", "gs1datamatrix", 0.5, { barcolor: "E03020" })), "colour", "fail")).toBe(true);
    expect(has(await one(dm("(01)09501101530003(17)271332", "gs1datamatrix", 0.5, { dontlint: true })), "symbology", "fail")).toBe(true);
    expect(has(await one(dm("(01)09501101530003(17)301231(10)AB12", "gs1datamatrix", 0.5, { paddingwidth: 0, paddingheight: 0 })), "quiet", "fail")).toBe(true);
    expect(has(await one(dm("(01)09501101530003(17)301231(10)AB12", "gs1datamatrix", 0.3)), "size", "fail")).toBe(true);
  });
  it("flags GS1 data without FNC1", async () => expect(has(await one(dm("010950110153000317271231")), "symbology", "fail")).toBe(true));
  it("GS1 Digital Link in a Data Matrix: GTIN check digit and size range", async () => {
    const c = await one(dm("https://example.com/01/09501101530003"));
    expect(c.checkDigit).toEqual({ ok: true, expected: "3" });
    expect(c.size).toMatchObject({ minMm: 0.396, maxMm: 0.99 });
    expect(c.issues).toEqual([]);
  });
  // GenSpecs §5.9 and Table 5-46: Data Matrix carries GS1 Digital Link URIs too
  it("runs the Digital Link syntax rules on a Data Matrix as on a QR code", async () => {
    expect(has(await one(dm("https://example.com/01/09501101530003/21/123/10/AB")), "symbology", "fail")).toBe(true);
  });
  // GenSpecs §5.6.3.2: six rectangular sizes, 8 × 18 to 16 × 48 modules
  it("measures and grades a clean rectangular GS1 DataMatrix on its own grid, and passes it", async () => {
    const c = await one(dm("(01)09501101530003", "gs1datamatrix", 0.5, { format: "rectangle" }));
    expect(c.size!.xMm).toBeCloseTo(0.5, 2);
    expect(c.grade!.letter).toBe("A");
    expect(c.verdict).toBe("ok");
  });
});

// ---------- what else the decoder reads ----------

describe("other symbologies ZXing reads", () => {
  it("Code 39: read, X, 10X quiet zones and a grade; no GS1 size", async () => {
    const c = await one({ bcid: "code39", text: "CODE39", xMm: 0.5, opts: { height: tall(30) } });
    expect(c).toMatchObject({ format: "Code39", name: "Code 39", checkDigit: null });
    expect(c.size!.xMm).toBeCloseTo(0.5, 2);
    expect(c.size!.minMm).toBeNull();
    expect(c.quiet!.need).toEqual({ left: 10, right: 10 });
    expect(c.colour!.contrast).toBeGreaterThan(0.9);
    expect(c.grade).toMatchObject({ letter: "A", required: null });
  });
  it.each([["Code 93", "code93", "TEST93", "Code93", { includecheck: true }], ["Codabar", "rationalizedCodabar", "A12345B", "Codabar", {}]])("%s: read; no quiet zone, size range or grade", async (_n, bcid, text, format, opts) => {
    const c = await one({ bcid, text, xMm: 0.5, opts: { height: tall(30), ...opts } });
    expect(c.format).toBe(format);
    expect(c.text).toBe(text);
    expect(c.quiet).toBeNull();
    expect(c.grade).toBeNull();
    expect(c.size!.minMm).toBeNull();
    expect(c.colour!.contrast).toBeGreaterThan(0.9);
    expect(c.verdict).toBe("ok");
  });
  it.each([["Code 93", "code93", "TEST93", { height: tall(30), includecheck: true }], ["PDF417", "pdf417", "PDF417 test data", {}], ["MicroPDF417", "micropdf417", "MicroPDF", {}]])("reports the X-dimension drawn for %s", async (_n, bcid, text, opts) => {
    expect((await one({ bcid, text, xMm: 0.5, opts })).size!.xMm).toBeCloseTo(0.5, 1);
  });
  it("PDF417: read, 2X quiet zone; no grade", async () => {
    const c = await one({ bcid: "pdf417", text: "PDF417 test data", xMm: 0.5 });
    expect(c.format).toBe("PDF417");
    expect(c.quiet!.need).toEqual({ left: 2, right: 2 });
    expect(c.colour!.contrast).toBeGreaterThan(0.9);
    expect(c.grade).toBeNull();
    expect(c.verdict).toBe("ok");
  });
  it("MicroPDF417: read; nothing else judged", async () => {
    const c = await one({ bcid: "micropdf417", text: "MicroPDF", xMm: 0.5 });
    expect(c.format).toBe("MicroPDF417");
    expect(c.quiet).toBeNull();
    expect(c.grade).toBeNull();
  });
  const others = [
    ["Aztec", "azteccode", "Aztec test data 12345", "Aztec", {}],
    ["MaxiCode", "maxicode", "MaxiCode test data", "MaxiCode", {}],
    ["Micro QR", "microqrcode", "12345", "MicroQRCode", {}],
    ["rMQR", "rectangularmicroqrcode", "rMQR test", "RMQRCode", { version: "R11x43" }],
  ] as const;
  it.each(others)("%s: read", async (_n, bcid, text, format, opts) => {
    const c = await one({ bcid, text, xMm: 0.5, matrix: true, opts: { ...opts } });
    expect(c.format).toBe(format);
    expect(c.text).toBe(text);
    expect(c.colour!.contrast).toBeGreaterThan(0.9);
    expect(c.quiet).toBeNull();
  });
  it.each(others)("a clean %s passes, and its grade isn't predicted", async (_n, bcid, text, _f, opts) => {
    const c = await one({ bcid, text, xMm: 0.5, matrix: true, opts: { ...opts } });
    expect(c.verdict).toBe("ok");
    expect(c.grade).toBeNull();
    expect(c.summary).toContain("A print-quality grade isn't predicted for this symbology.");
    // X from the grid where it is known (Aztec layers and bullseye, Micro QR version, rMQR size); MaxiCode has none
    if (bcid === "maxicode") expect(c.size).toBeNull();
    else expect(c.size!.xMm).toBeCloseTo(0.5, 2);
  });
});
