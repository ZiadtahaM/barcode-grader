// The GS1 rules per symbology, colour in red light and content checks, on real symbols drawn with
// bwip-js and decoded the way the finder's close-ups are. Corners are where ZXing
// (zxing-cpp 2.3, the render image) puts them for these exact drawings at scale 8, padding 30.
import bwipjs from "bwip-js/node";
import { describe, expect, it } from "vitest";
import type { PageText } from "../src/rules/types.js";
import { type CloseUpCode } from "../src/rules/check.js";
import { measuredCodeFindings } from "./compat.js";
import { barColourName, redLightProblems, spaceColourName } from "../src/rules/colour.js";
import { compareHri, duplicateProblems, expectedHri, hriFromText, packProblems, prefixProblems } from "../src/rules/content.js";
import { digitalLinkProblems, elementStringProblems, gtinCarried, looksLikeGs1Data, symbologyProblems, upcaToUpce } from "../src/rules/gs1.js";
import { measureLinear } from "../src/rules/measure.js";
import { box, cropOf, decodePngRgba, recolour } from "./testkit.js";
import { specFor, upceToUpca } from "../src/rules/symbols.js";

const NOW = new Date("2026-11-27T00:00:00Z");
const texts = (ps: ReturnType<typeof symbologyProblems>) => ps.map((p) => p.text).join(" | ");
const GS = "\u001d";

/** A bwip-js drawing as a close-up, `pxPerMm` pixels a millimetre. */
async function draw(bcid: string, text: string, extra: Record<string, unknown> = {}) {
  const png = await bwipjs.toBuffer({ bcid, text, scale: 8, paddingwidth: 30, paddingheight: 30, backgroundcolor: "FFFFFF", ...extra });
  return decodePngRgba(png);
}
function closeUp(img: { data: Uint8ClampedArray; width: number; height: number }, format: string, text: string, corners: [number, number, number, number], pxPerMm: number, more: Partial<CloseUpCode> = {}): CloseUpCode {
  return {
    page: 1, format, text, gs1: false, confirmed: true, box: { x: 0.4, y: 0.4, w: 0.2, h: 0.1 }, modules: 95,
    closeUp: { ...img, corners: box(...corners), pxPerMm, pageEdge: { left: false, right: false, top: false, bottom: false } },
    ...more,
  };
}

describe("UPC-E", () => {
  it("expands to its GTIN-12 and back (zero suppression, GS1 §5.2.2.4.2)", () => {
    for (const [e, a] of [["01234565", "012345000065"], ["04252614", "042100005264"], ["01234133", "012300000413"], ["01234144", "012340000014"], ["01234558", "012345000058"]] as const) {
      expect(upceToUpca(e)).toBe(a);
      expect(upcaToUpce(a)).toBe(e);
    }
    expect(upcaToUpce("036000291452")).toBeNull();
  });
  it("flags number system 1 and hand-made suppressions", () => {
    expect(texts(symbologyProblems({ format: "UPCE", text: "01234565", gs1: false }, (k) => k))).toBe("");
    // GenSpecs §5.2.2.4.1: "D1 SHALL always be zero": number system 1 is a fail
    expect(symbologyProblems({ format: "UPCE", text: "11234562", gs1: false }, (k) => k)).toContainEqual({ level: "fail", text: expect.stringMatching(/number system \{d\}/) });
    // 0 12 3 00 → expands to 012300000xx… whose standard UPC-E ends in 3, not 0
    const odd = "01203438"; // expands to 012000000348, whose standard UPC-E is 01203408
    expect(upcaToUpce(upceToUpca(odd)!)).not.toBe(odd);
    expect(texts(symbologyProblems({ format: "UPCE", text: odd, gs1: false }, (k) => k))).toMatch(/isn't the standard zero suppression/);
  });
  it("is read, sized and judged from a drawing", async () => {
    const img = await draw("upce", "01234565", { includetext: true });
    const out = measuredCodeFindings([closeUp(img, "UPCE", "01234565", [306, 241, 713, 815], 8 / 0.33)], new Map())[0]!.problem;
    expect(out).toMatch(/^UPC-E at 100% \(X 0\.330 mm\)/);
    expect(out).toMatch(/UPC-A 012345000065/);
  });
});

describe("EAN-13, EAN-8, UPC-A", () => {
  it("measure at 100% and read clean", async () => {
    for (const [bcid, fmt, text, c] of [["ean13", "EAN13", "4006381333931", [326, 241, 1085, 815]], ["ean8", "EAN8", "96385074", [240, 241, 775, 815]], ["upca", "UPCA", "036000291452", [306, 241, 1065, 815]]] as const) {
      const img = await draw(bcid, text, { includetext: true });
      const p = measuredCodeFindings([closeUp(img, fmt, text, c as unknown as [number, number, number, number], 8 / 0.33)], new Map())[0]!.problem;
      expect(p, fmt).toMatch(/at 100% \(X 0\.330 mm\)/);
      expect(p, fmt).not.toMatch(/check digit|isn't|sample/);
    }
  });
});

describe("ITF-14", () => {
  // GenSpecs Table 5-47 note *: 2.25:1 to 3:1; §5.3.6: a verifier passes 2.25 < N < 3.00. 0.02 is the
  // measuring tolerance off a render (symbols.ts RATIO_TOLERANCE)
  it("fails a wide-to-narrow ratio outside 2.25–3.0", () => {
    const at = (ratio: number) => symbologyProblems({ format: "ITF", text: "15012345678907", gs1: false, ratio }, (k) => k);
    expect(at(2.5)).toEqual([]);
    expect(at(2.24)).toEqual([]);
    expect(at(3.02)).toEqual([]);
    expect(at(2.2)).toContainEqual({ level: "fail", text: expect.stringMatching(/ITF-14 needs 2.25 to 3.0/) });
    expect(at(3.1)).toContainEqual({ level: "fail", text: expect.stringMatching(/ITF-14 needs 2.25 to 3.0/) });
  });
  it("measures X, the 3:1 ratio and a bearer frame (bwip-js draws one)", async () => {
    const img = await draw("itf14", "15012345678907", { includetext: true });
    const m = measureLinear(cropOf(img, 8), box(352, 272, 1431, 552), "ITF", specFor("ITF", false, { label: "GTIN-14", value: "" }));
    expect(m.xPx).toBeCloseTo(8, 1);
    expect(m.ratio).toBeCloseTo(3, 1);
    expect(m.bearer).toMatchObject({ left: true, right: true });
    expect(m.bearer!.top).toBeGreaterThan(20);
    // the bars stop where the bearer starts: 280 px, ZXing's own height
    expect(m.barHeightPx).toBeCloseTo(280, -1);
    expect(m.quiet.left).toBeGreaterThanOrEqual(9.5);
  });
  it("judges ratio, bearer bars, length", () => {
    const s = (o: object) => texts(symbologyProblems({ format: "ITF", text: "15012345678907", gs1: false, xMm: 0.5, ...o }, (k, p) => k.replace(/\{(\w+)\}/g, (_, n: string) => p[n] ?? "")));
    expect(s({ ratio: 2.5, bearer: { top: 4.8, bottom: 4.8, left: true, right: true } })).toBe("");
    expect(s({ ratio: 2.0 })).toMatch(/2\.00 times the narrow ones; ITF-14 needs 2\.25 to 3\.0/);
    expect(s({ ratio: 2.5, bearer: { top: null, bottom: null, left: false, right: false } })).toMatch(/no bearer bars/);
    expect(s({ ratio: 2.5, bearer: { top: 2, bottom: 2, left: false, right: false } })).toMatch(/top and bottom only/);
    expect(s({ ratio: 2.5, bearer: { top: 0.6, bottom: 0.6, left: true, right: true } })).toMatch(/0\.60 mm thick, under twice the narrow bar \(1\.00 mm\)/);
    expect(texts(symbologyProblems({ format: "ITF", text: "123456", gs1: false }, (k) => k))).toMatch(/GS1 uses ITF only as ITF-14/);
  });
  it("reports a drawing without bearer bars", async () => {
    const img = await draw("itf14", "15012345678907", { includetext: true, showborder: false });
    const c = closeUp(img, "ITF", "15012345678907", [352, 240, 1431, 520], 8 / 0.5, { modules: 142 });
    expect(measuredCodeFindings([c], new Map())[0]!.problem).toMatch(/no bearer bars/);
  });
});

describe("GS1-128 and element strings", () => {
  it("measures a GS1-128 and reads its AIs", async () => {
    const img = await draw("gs1-128", "(01)95012345678903(17)261231(10)AB12");
    const p = measuredCodeFindings([closeUp(img, "Code128", `0195012345678903172612311${0}AB12`, [240, 240, 2191, 528], 8 / 0.5, { gs1: true, modules: 244 })], new Map(), undefined, undefined, {}, { now: NOW })[0]!.problem;
    expect(p).toMatch(/^GS1-128/);
    // indicator 9 without a measure (GenSpecs Table 4-5, "01 with N1 = 9"): the partner may be in another barcode on the item, so it's worded as one to check
    expect(p).toMatch(/starts with 9, a variable-measure or made-to-order item: .*no barcode on this page carries one/);
  });
  it("checks GTIN check digits, real dates, CSET 82 and AI pairs (§4.13)", () => {
    const say = (k: string, p: Record<string, string>) => k.replace(/\{(\w+)\}/g, (_, n: string) => p[n] ?? "");
    const t = (s: string) => texts(elementStringProblems(s, say, NOW));
    expect(t(`010950600013435217261231`)).toBe("");
    expect(t(`0109506000134353`)).toMatch(/check digit should be 2/);
    expect(t(`0109506000134352${"17"}261331`)).toMatch(/isn't a real date/);
    expect(t(`0109506000134352172302${"29"}`)).toMatch(/isn't a real date/); // 2023-02-29
    expect(t(`010950600013435210AB#12`)).toMatch(/characters GS1 doesn't allow/);
    expect(t(`0109506000134352${"02"}09506000134352`)).toMatch(/\(01\) and \(02\) can't be in the same barcode/);
    // Table 4-5: (02) goes with (00) AND (37), on the same physical entity, not necessarily in the
    // same barcode (§4.13.2 note): a missing partner is a `check`, and a partner elsewhere on the page counts
    const lv = (s: string, onItem: string[] = []) => elementStringProblems(s, say, NOW, onItem).map((x) => `${x.level}: ${x.text}`).join(" ");
    expect(lv(`02095060001343523712`)).toMatch(/^check: \(37\) goes with \(00\) on the same item/);
    expect(lv(`02095060001343523712`, ["00"])).toBe("");
    expect(lv(`0209506000134352`, ["00"])).toMatch(/^check: \(02\) goes with \(37\)/);
    expect(lv(`17261231${"10"}AB`)).toMatch(/check: \(17\) goes with \(01\), \(02\), \(03\), \(255\), \(8006\) or \(8026\)/);
    // an EAN-13 beside it carries the GTIN (§4.13 note)
    expect(lv(`17261231${"10"}AB`, ["01"])).toBe("");
    // GTIN with indicator 9: a measure, count, roll dimensions or (242) satisfies it; a logistic measure (330n) doesn't (§3.6.2)
    expect(lv(`0195012345678903`)).toMatch(/^check: GTIN 95012345678903 starts with 9/);
    expect(lv(`0195012345678903242123`)).toBe("");
    expect(lv(`01950123456789033103000250`)).toBe("");
    expect(lv(`01950123456789033303000250`)).toMatch(/starts with 9/);
    expect(t(`0109506000134352112612311726${"0101"}`)).toMatch(/before the production/);
    expect(t(`0109506000134352172401${"31"}`)).toMatch(/has passed/);
    expect(t(`0109506000134352${"10"}A${GS}10B`)).toMatch(/appears twice/);
  });
  it("catches GS1 data in a plain Code 128 and brackets encoded in the bars", () => {
    expect(looksLikeGs1Data("0109506000134352")).toBe(true);
    expect(looksLikeGs1Data("0109506000134353")).toBe(false);
    expect(texts(symbologyProblems({ format: "Code128", text: "010950600013435210AB", gs1: false }, (k) => k))).toMatch(/plain Code 128, without FNC1/);
    expect(texts(symbologyProblems({ format: "Code128", text: "(01)09506000134352", gs1: true }, (k) => k))).toMatch(/brackets/);
  });
  it("holds GS1-128 to 48 characters and 165 mm", () => {
    const long = `0109506000134352${"10"}${"A".repeat(20)}${GS}21${"B".repeat(20)}`;
    expect(texts(symbologyProblems({ format: "Code128", text: long, gs1: true }, (k) => k))).toMatch(/GS1-128 holds at most 48/);
    expect(texts(symbologyProblems({ format: "Code128", text: "0109506000134352", gs1: true, widthMm: 150, xMm: 1 }, (k) => k))).toMatch(/at most 165 mm/);
  });
});

describe("GS1 DataBar", () => {
  const cases = [
    ["databaromni", "(01)09506000134352", "DataBar", [240, 240, 1007, 504], 95],
    ["databarstackedomni", "(01)09506000134352", "DataBar", [248, 242, 647, 528], 48],
    ["databarexpanded", "(01)09506000134352(3103)000195(17)261231", "DataBarExpanded", [248, 240, 2463, 512], 276],
    ["databarexpandedstacked", "(01)09506000134352(3103)000195(17)261231(10)LOT42", "DataBarExpanded", [256, 244, 655, 1129], 51],
    ["databarlimited", "(01)15012345678907", "DataBarLimited", [240, 240, 823, 320], 73],
  ] as const;
  it("finds X from the narrowest elements, on every variant (stacked: the top row)", async () => {
    for (const [bcid, text, fmt, c, modules] of cases) {
      const img = await draw(bcid, text);
      const m = measureLinear(cropOf(img, 8), box(...(c as unknown as [number, number, number, number])), fmt, specFor(fmt, true));
      expect(m.xPx, bcid).toBeCloseTo(8, 1);
      expect(Math.round(m.widthPx! / m.xPx!), bcid).toBe(modules);
      if (bcid.includes("stacked")) expect(m.barHeightPx, bcid).toBeNull();
    }
  });
  it("Omnidirectional reads as its GTIN; Limited isn't for tills; Expanded has a length limit", () => {
    expect(gtinCarried("DataBar", "09506000134352", true)).toBe("09506000134352");
    expect(texts(symbologyProblems({ format: "DataBar", text: "0109506000134352", gs1: true }, (k) => k))).toBe("");
    expect(texts(symbologyProblems({ format: "DataBarLimited", text: "0115012345678907", gs1: true }, (k) => k))).toMatch(/doesn't scan at retail tills/);
    expect(texts(symbologyProblems({ format: "DataBarExpanded", text: `0109506000134352${"10"}${"A".repeat(30)}`, gs1: true }, (k) => k))).toMatch(/at most 74 digits or 41/);
  });
  it("a drawn Omnidirectional at 100% passes", async () => {
    // 46X tall: GenSpecs Table 5-44 note **** (an over-square aspect ratio SHALL be used at retail POS)
    const img = await draw("databaromni", "(01)09506000134352", { height: 46 / 72 * 25.4 });
    const p = measuredCodeFindings([closeUp(img, "DataBar", "0109506000134352", [240, 240, 1007, 608], 8 / 0.33, { gs1: true })], new Map())[0]!.problem;
    expect(p).toMatch(/^GS1 DataBar, X 0\.330 mm/);
    // GS1's own example GTIN, the only thing wrong with it
    expect(p).toMatch(/: 09506000134352 is a sample number from GS1 or a barcode template, not this product's\. Use the GTIN issued for it\. \(reads/);
  });
});

describe("GS1 DataMatrix", () => {
  it("needs FNC1 first; DMRE sizes are a check; rectangles are said", async () => {
    expect(texts(symbologyProblems({ format: "DataMatrix", text: "0109506000134352", gs1: false }, (k) => k))).toMatch(/no FNC1 in first position/);
    expect(texts(symbologyProblems({ format: "DataMatrix", text: "0109506000134352", gs1: true, version: 32 }, (k) => k))).toMatch(/DMRE/);
    expect(texts(symbologyProblems({ format: "DataMatrix", text: `0109506000134352${"17"}261231`, gs1: true, version: 27 }, (k) => k, NOW))).toBe("");
    const img = await draw("gs1datamatrixrectangular", "(01)09506000134352(10)AB12");
    const c = closeUp(img, "DataMatrix", "010950600013435210AB12", [240, 240, 655, 431], 8 / 0.5, { gs1: true, version: 27, modules: 26 });
    expect(measuredCodeFindings([c], new Map())[0]!.problem).toMatch(/\(rectangular\)/);
  });
});

describe("QR codes and GS1 Digital Link", () => {
  const say = (k: string, p: Record<string, string>) => k.replace(/\{(\w+)\}/g, (_, n: string) => p[n] ?? "");
  it("validates a Digital Link's GTIN, path order and data", () => {
    expect(digitalLinkProblems("https://id.gs1.org/01/09506000134352/10/AB12?17=261231", say, NOW)).toEqual([]);
    expect(texts(digitalLinkProblems("https://id.gs1.org/01/09506000134353", say, NOW)!)).toMatch(/check digit should be 2/);
    expect(texts(digitalLinkProblems("http://id.gs1.org/01/09506000134352", say, NOW)!)).toMatch(/https:\/\//);
    expect(texts(digitalLinkProblems("https://id.gs1.org/01/09506000134352/21/7/10/AB", say, NOW)!)).toMatch(/out of order/);
    expect(texts(digitalLinkProblems("https://id.gs1.org/01/09506000134352/17/261231", say, NOW)!)).toMatch(/\(17\) can't be in the link's path/);
    expect(texts(digitalLinkProblems("https://id.gs1.org/01/09506000134352?17=261332", say, NOW)!)).toMatch(/isn't a real date/);
    expect(digitalLinkProblems("https://example.com/menu", say, NOW)).toBeNull();
  });
  // GS1 Digital Link URI Syntax 1.7.0
  it("follows Digital Link 1.7.0: 14-digit GTINs, no convenience alphas, the path rules of §4.9", () => {
    const lv = (u: string) => digitalLinkProblems(u, say, NOW)!.map((x) => `${x.level}: ${x.text}`).join(" ");
    // §4.1, §4.5: 14 digits since 1.4; alphas removed in 1.3 (GS1's Syntax Engine rejects both by default)
    expect(lv("https://id.gs1.org/01/9506000134352")).toMatch(/^fail: .*as 13 digits.*\/01\/09506000134352/);
    expect(lv("https://id.gs1.org/gtin/09506000134352")).toMatch(/^fail: Its link writes “gtin”/);
    // §4.9: upui-path = gtin-comp tpx-comp; payTo-path = payTo-comp refNo-comp
    expect(lv("https://id.gs1.org/01/09506000134352/235/XYZ12")).toBe("");
    expect(lv("https://id.gs1.org/01/09506000134352/235/XYZ12/21/1")).toMatch(/^fail: The link's path combines parts that can't go together/);
    expect(lv("https://id.gs1.org/415/9506000134369/8020/INV42")).toBe("");
    expect(lv("https://id.gs1.org/415/9506000134369")).toMatch(/must carry the payment reference/);
    // the query's data attributes follow the element string rules, associations included (check)
    expect(lv("https://id.gs1.org/01/09506000134352?3103=000750")).toBe("");
    expect(lv("https://id.gs1.org/00/095060001343520000?37=12")).toMatch(/^check: \(37\) goes with \(02\) or \(8026\)/);
  });
  it("wants a Digital Link on a retail pack, with the pack's GTIN", () => {
    const pack = [{ page: 1, format: "EAN13", text: "4006381333931", gs1: false }];
    expect(texts(packProblems({ page: 1, format: "QRCode", text: "https://brand.example/recipes", gs1: false }, pack, say))).toMatch(/GS1 Digital Link \(https:\/\/your-domain\/01\/04006381333931\)/);
    expect(texts(packProblems({ page: 1, format: "QRCode", text: "https://id.gs1.org/01/09506000134352", gs1: false }, pack, say))).toMatch(/carries GTIN 9506000134352, but the pack's barcode is 4006381333931/);
    expect(packProblems({ page: 1, format: "QRCode", text: "https://id.gs1.org/01/04006381333931", gs1: false }, pack, say)).toEqual([]);
    expect(packProblems({ page: 1, format: "QRCode", text: "https://brand.example", gs1: false }, [], say)).toEqual([]);
  });
});

describe("Application Identifiers from GS1's Barcode Syntax Dictionary", () => {
  const say = (k: string, p: Record<string, string>) => k.replace(/\{(\w+)\}/g, (_, n: string) => p[n] ?? "");
  const t = (s: string) => texts(elementStringProblems(s, say, NOW));
  it("knows every AI in GenSpecs Table 3-1, not a short list", () => {
    expect(t(`(01)09506000134352(7007)250101`)).toBe("");
    expect(t(`(00)095060001343520000(4330)012345`)).toBe("");
    expect(t(`(01)09506000134352(9999)X`)).toMatch(/isn't a GS1 Application Identifier/);
  });
  it("checks each AI's format, length and content as the dictionary gives them", () => {
    // (7003) N6+N4, exactly ten digits, a real date and time
    expect(t(`(01)09506000134352(7003)2501011230`)).toBe("");
    expect(t(`(01)09506000134352(7003)25010112`)).toMatch(/\(7003\) must be 10 digits/);
    expect(t(`(01)09506000134352(7003)2501012460`)).toMatch(/a time that doesn't exist/);
    // (8008) N8+[N..4]: YYMMDDHH, then minutes and seconds optional
    expect(t(`(01)09506000134352(8008)25010112`)).toBe("");
    expect(t(`(01)09506000134352(8008)2501011230`)).toBe("");
    expect(t(`(01)09506000134352(8008)2501011`)).toMatch(/\(8008\) needs at least 8/);
    // (8013) X..25 with a check character pair (GenSpecs §7.9.5)
    expect(t(`(8013)1987654Ad4X4bL5ttr2310c2K`)).toBe("");
    expect(t(`(8013)1987654Ad4X4bL5ttr2310c2X`)).toMatch(/two check characters at the end should be 2K/);
    expect(t(`(8013)${"A".repeat(26)}`)).toMatch(/at most 25/);
    // (8010) uses character set 39 (GenSpecs §7.11, Table 7-21): "#" allowed, lower case not
    expect(t(`(8010)95060001#AB-1/2`)).toBe("");
    expect(t(`(8010)95060001ab`)).toMatch(/only digits, capital letters and # - \//);
  });
});
describe("colour in a scanner's red light (660 nm)", () => {
  const say = (k: string, p: Record<string, string>) => k.replace(/\{(\w+)\}/g, (_, n: string) => p[n] ?? "");
  const verdict = (bar: [number, number, number], space: [number, number, number], ctx = {}) => texts(redLightProblems(bar, space, { matrix: false, ...ctx }, say).problems);
  it("passes black, dark blue and dark green on white, and black on yellow", () => {
    expect(verdict([0, 0, 0], [255, 255, 255])).toBe("");
    expect(verdict([0, 40, 110], [255, 255, 255])).toBe("");
    expect(verdict([0, 80, 40], [255, 255, 255])).toBe("");
    expect(verdict([20, 20, 20], [255, 220, 0])).toBe("");
  });
  it("names the bar colours that vanish, with the fix", () => {
    expect(verdict([220, 30, 40], [255, 255, 255])).toMatch(/^The bars are red.*Print the bars in black/);
    expect(verdict([245, 140, 20], [255, 255, 255])).toMatch(/^The bars are orange/);
    expect(verdict([250, 220, 30], [255, 255, 255])).toMatch(/^The bars are yellow/);
    expect(verdict([196, 154, 108], [255, 255, 255])).toMatch(/^The bars are a light brown/);
    expect(verdict([236, 0, 140], [255, 255, 255])).toMatch(/^The bars are pink or magenta/);
    expect(barColourName([160, 160, 160])).toBe("pale");
  });
  it("names dark backgrounds, and red ones for cameras", () => {
    expect(verdict([0, 0, 0], [0, 70, 170])).toMatch(/^The background is blue.*white or light panel/);
    expect(verdict([0, 0, 0], [0, 110, 60])).toMatch(/^The background is green/);
    expect(verdict([0, 0, 0], [110, 70, 40])).toMatch(/^The background is brown/);
    expect(spaceColourName([20, 20, 20])).toBe("black");
    expect(verdict([0, 0, 0], [210, 20, 30])).toMatch(/red or orange: fine for tills' red light/);
    expect(texts(redLightProblems([0, 0, 0], [210, 20, 30], { matrix: true }, say).problems)).toMatch(/Phone cameras see it as mid-grey/);
  });
  it("hints at metallic and white inks from the file's separations", () => {
    expect(verdict([0, 0, 0], [190, 190, 192], { spots: ["PANTONE 877 C"] })).toMatch(/uses PANTONE 877 C.*metallic ink reflects like a mirror/);
    expect(verdict([0, 0, 0], [255, 255, 255], { spots: ["Opaque White"] })).toMatch(/white ink \(Opaque White\).*clear or metallised film/);
    expect(verdict([0, 0, 0], [255, 255, 255], { spots: ["PANTONE 186 C"] })).toBe("");
  });
  it("judges the close-up's own colours: a red barcode drawn and measured", async () => {
    const img = await draw("ean13", "4006381333931", { includetext: true });
    const red = { ...img, data: recolour(img, [225, 35, 45], [255, 255, 255]) };
    const p = measuredCodeFindings([closeUp(red, "EAN13", "4006381333931", [326, 241, 1085, 815], 8 / 0.33)], new Map())[0]!.problem;
    expect(p).toMatch(/The bars are red/);
  });
});

describe("content: digits under the code, prefixes, duplicates", () => {
  const say = (k: string, p: Record<string, string>) => k.replace(/\{(\w+)\}/g, (_, n: string) => p[n] ?? "");
  const page = (lines: [string, number, number][]): PageText => ({ pt: [600, 600], lines: lines.map(([t, x, y]) => ({ t, b: [x, y, 0.1, 0.02], x: [] })) });
  const code = { x: 0.4, y: 0.4, w: 0.2, h: 0.14 };
  it("reads the HRI from the text layer near the code", () => {
    expect(hriFromText(page([["5", 0.36, 0.55], ["012345", 0.42, 0.55], ["678900", 0.52, 0.55], ["Net Wt 12 oz", 0.4, 0.58]]), code, false)).toBe("5 012345 678900");
    expect(hriFromText(page([["Ingredients: 12 eggs", 0.4, 0.56]]), code, false)).toBeNull();
    expect(hriFromText(page([["5012345678900", 0.1, 0.1]]), code, false)).toBeNull();
  });
  it("compares it with what the bars carry", () => {
    expect(compareHri("5012345678900", "5 012345 678900").state).toBe("match");
    expect(compareHri("036000291452", "0 36000 29145 2").state).toBe("match");
    expect(compareHri("5012345678900", "5 012345 678917")).toMatchObject({ state: "mismatch" });
    expect(compareHri("5012345678900", "5 0123").state).toBe("unknown");
    expect(expectedHri("Code128", `0109506000134352${"10"}AB12`, true)).toBe("010950600013435210AB12");
    expect(compareHri("010950600013435210AB12", "(01) 09506000134352 (10) AB12").state).toBe("match");
  });
  it("reports a mismatch on the finding", async () => {
    const img = await draw("ean13", "4006381333931", { includetext: true });
    const c = closeUp(img, "EAN13", "4006381333931", [326, 241, 1085, 815], 8 / 0.33, { box: code });
    const texts1 = new Map([[1, page([["4", 0.36, 0.55], ["006381", 0.42, 0.55], ["333948", 0.52, 0.55]])]]);
    expect(measuredCodeFindings([c], new Map(), undefined, undefined, {}, { texts: texts1 })[0]!.problem).toMatch(/digits printed under it read 4 006381 333948, but the code says 4006381333931/);
    // OCR only counts as a whole valid GTIN
    expect(measuredCodeFindings([{ ...c, hri: "4 006381 33393" }], new Map())[0]!.problem).not.toMatch(/digits printed/);
    expect(measuredCodeFindings([{ ...c, hri: "5 012345 678900" }], new Map())[0]!.problem).toMatch(/read 5012345678900/);
  });
  it("knows what a prefix means on a product", () => {
    const p = (fmt: string, t: string, food = false) => texts(prefixProblems(fmt, t, false, { food }, say));
    expect(p("EAN13", "4006381333931")).toBe("");
    expect(p("EAN13", "2012345678903")).toMatch(/restricted circulation/);
    expect(p("EAN13", "0412345678903")).toMatch(/restricted circulation/); // UPC number system 4, in 13 digits
    expect(p("UPCA", "412345678903")).toMatch(/restricted circulation/);
    expect(p("UPCA", "212345678909")).toMatch(/restricted circulation/);
    // 05 is not a coupon prefix (Table 1-4), but GS1's public prefix list has 050–059 as "GS1 US reserved for future use": a check, not a fail
    expect(p("UPCA", "512345678900")).toMatch(/reserved by GS1 for future use/);
    expect(p("UPCA", "512345678900")).not.toMatch(/coupon/);
    expect(p("EAN13", "9912345678909")).toMatch(/coupons/);
    expect(p("EAN13", "9812345678902")).toMatch(/coupons/);
    expect(p("EAN13", "9842345678909")).toMatch(/^Prefix 984 is reserved by GS1 for future use/);
    // 140–199: in Table 1-4's company prefix range, allocated to no member organisation on GS1's public list
    expect(p("EAN13", "1412345678902")).toMatch(/isn't on GS1's list of prefixes allocated/);
    expect(p("EAN13", "1012345678904")).toBe("");
    // GTIN-8 (Table 1-5): 952 demonstration, 977–999 reserved
    expect(p("EAN8", "95200002")).toMatch(/demonstration/);
    expect(p("EAN8", "98012343")).toMatch(/reserved/);
    expect(p("EAN13", "9781234567897")).toBe("");
    expect(p("EAN13", "9781234567897", true)).toMatch(/books, magazines and sheet music/);
    expect(p("EAN13", "9520000000004")).toMatch(/demonstration/);
    expect(p("EAN13", "0000000000000")).toMatch(/all zeros/);
    expect(p("EAN13", "0000012345670")).toMatch(/GTIN-8/);
    expect(p("EAN13", "5012345678900")).toMatch(/sample number/);
    expect(p("UPCA", "012345678905")).toMatch(/sample number/);
  });
  it("flags the same GTIN on another product's file", () => {
    const elsewhere = new Map([["04006381333931", ["Lemon 250 ml.pdf"]]]);
    expect(texts(duplicateProblems({ page: 1, format: "EAN13", text: "4006381333931", gs1: false }, elsewhere, say))).toMatch(/same GTIN is also on “Lemon 250 ml.pdf”/);
    expect(duplicateProblems({ page: 1, format: "EAN13", text: "5000000000017", gs1: false }, elsewhere, say)).toEqual([]);
    // restricted numbers are set per store: not compared
    expect(duplicateProblems({ page: 1, format: "EAN13", text: "2012345678903", gs1: false }, new Map([["02012345678903", ["x.pdf"]]]), say)).toEqual([]);
  });
});
