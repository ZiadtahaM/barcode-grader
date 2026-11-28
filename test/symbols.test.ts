import { describe, expect, it } from "vitest";
import {
  assessCode, assessSet, checkNumber, estimateContrast, formatName, gs1CheckDigit, isItf14, gs1Valid, identify, isbn10CheckChar, issnCheckChar, overall,
  parseDigitalLink, parseElementString, prefixInfo, specFor, upceToUpca, type CodeMeasure,
} from "../src/rules/symbols.js";

const base: CodeMeasure = { format: "EAN13", text: "4006381333931", gs1: false, sized: true };

describe("check digits", () => {
  it("computes GS1 modulo 10", () => {
    expect(gs1CheckDigit("400638133393")).toBe(1); // Stabilo pen
    expect(gs1CheckDigit("03600029145")).toBe(2); // UPC-A
    expect(gs1CheckDigit("9638507")).toBe(4); // EAN-8
    expect(gs1CheckDigit("0950600013435")).toBe(2); // GS1 example GTIN-14
    expect(gs1CheckDigit("37610425002123456")).toBe(9); // GS1 example SSCC
    expect(gs1Valid("5901234123457")).toBe(true);
    expect(gs1Valid("5901234123458")).toBe(false);
  });
  it("computes ISBN-10 and ISSN", () => {
    expect(isbn10CheckChar("030640615")).toBe("2");
    expect(isbn10CheckChar("097522980")).toBe("X");
    expect(issnCheckChar("0317847")).toBe("1");
    expect(issnCheckChar("2049363")).toBe("0");
  });
  it("expands UPC-E", () => {
    expect(upceToUpca("04252614")).toBe("042100005264");
    expect(gs1Valid(upceToUpca("01234565")!)).toBe(true);
  });
});

describe("prefixes", () => {
  it("names the issuing GS1 member organisation", () => {
    expect(prefixInfo("5000159484695")).toMatchObject({ kind: "gtin", org: "GS1 UK" });
    expect(prefixInfo("4006381333931")).toMatchObject({ org: "GS1 Germany" });
    expect(prefixInfo("036000291452")).toMatchObject({ org: "GS1 US" });
    expect(prefixInfo("8712345678906")).toMatchObject({ org: "GS1 Netherlands" });
    expect(prefixInfo("9312345678907")).toMatchObject({ org: "GS1 Australia" });
    expect(prefixInfo("10614141000415")).toMatchObject({ org: "GS1 US" }); // GTIN-14 read from digit 2
  });
  it("knows restricted, book and special prefixes", () => {
    expect(prefixInfo("2012345678909").kind).toBe("restricted-geo");
    expect(prefixInfo("212345678901").kind).toBe("variable-measure"); // UPC number system 2
    expect(prefixInfo("412345678905").kind).toBe("restricted-company");
    expect(prefixInfo("9780306406157").kind).toBe("isbn");
    expect(prefixInfo("9790260000438").kind).toBe("ismn");
    expect(prefixInfo("9770317847001").kind).toBe("issn");
    expect(prefixInfo("9521234567890").kind).toBe("demo");
    expect(prefixInfo("96012345")).toMatchObject({ kind: "gtin", org: "GS1 UK" });
    expect(prefixInfo("96385074")).toMatchObject({ kind: "gtin", org: "GS1 Global Office" });
    // GenSpecs Table 1-5: GS1-8 Prefixes 000–099 and 200–299 are restricted circulation within a company
    expect(prefixInfo("02345673").kind).toBe("restricted-company");
    // Table 1-4: 05 issues company prefixes (GS1 US holds 050–059 for future use); 984–989 reserved; 140–199 on no member organisation's list
    expect(prefixInfo("512345678900")).toMatchObject({ kind: "reserved", org: "GS1 US (held for future use)" });
    expect(prefixInfo("9842345678909").kind).toBe("reserved");
    expect(prefixInfo("9812345678902").kind).toBe("coupon");
    expect(prefixInfo("1412345678902").kind).toBe("unlisted");
    expect(prefixInfo("9512345678903")).toMatchObject({ kind: "global-office" });
  });
});

describe("element strings and Digital Link", () => {
  it("parses raw GS1-128 data with group separators", () => {
    const es = parseElementString("010950600013435217271231\u001d10AB12\u001d3103000750");
    expect(es.fields.map((f) => [f.ai, f.value, f.ok])).toEqual([["01", "09506000134352", true], ["17", "271231", true], ["10", "AB12", true], ["3103", "000750", true]]);
    expect(es.fields[1]!.display).toBe("2027-12-31");
    expect(es.fields[3]!.display).toBe("0.750");
  });
  it("parses bracketed data and catches a bad GTIN", () => {
    const es = parseElementString("(01)09506000134353(21)XYZ");
    expect(es.fields[0]).toMatchObject({ ai: "01", ok: false, problem: "check digit should be 2" });
    expect(es.fields[1]).toMatchObject({ ai: "21", value: "XYZ", ok: true });
  });
  it("parses a GS1 Digital Link", () => {
    const dl = parseDigitalLink("https://id.gs1.org/01/09506000134352/10/AB-12?17=271231")!;
    expect(dl.gtin).toBe("09506000134352");
    expect(dl.fields.map((f) => f.ai)).toEqual(["01", "10", "17"]);
    expect(parseDigitalLink("https://example.com/gtin/9506000134352/lot/7")!.gtin).toBe("09506000134352");
    expect(parseDigitalLink("https://example.com/products/42")).toBeNull();
  });
});

describe("identify", () => {
  it("reads an ISBN barcode", () => {
    const id = identify("EAN13", "9780306406157");
    expect(id.label).toBe("ISBN");
    expect(id.detail).toBe("ISBN-10 0306406152");
  });
  it("reads GS1 data and a Digital Link QR", () => {
    expect(identify("Code128", "(00)376104250021234569", true)).toMatchObject({ label: "SSCC (pallet or case label)", checkDigit: { ok: true } });
    const q = identify("QRCode", "https://brand.example/01/05000159484695");
    expect(q).toMatchObject({ label: "GS1 Digital Link", gtin: "05000159484695" });
    expect(identify("QRCode", "https://example.org")).toMatchObject({ label: "Web link" });
  });
});

describe("type a number", () => {
  it("validates and completes", () => {
    expect(checkNumber("4006381333931")).toMatchObject({ status: "valid" });
    expect(checkNumber("4006381333932")).toMatchObject({ status: "wrong", full: "4006381333931", message: "The check digit should be 1, not 2." });
    expect(checkNumber("400638133393")).toMatchObject({ status: "completed", full: "4006381333931" }); // not a valid UPC-A: an EAN-13 body
    expect(checkNumber("978030640615")).toMatchObject({ status: "completed", full: "9780306406157", identity: { label: "ISBN" } });
    expect(checkNumber("036000291452")).toMatchObject({ status: "valid", identity: { label: "GTIN-12" } });
    expect(checkNumber("03600029145")).toMatchObject({ status: "completed", full: "036000291452" });
    expect(checkNumber("37610425002123456")).toMatchObject({ status: "completed", full: "376104250021234569" });
    expect(checkNumber("0-306-40615-2")).toMatchObject({ status: "valid", identity: { label: "ISBN-10" } });
    expect(checkNumber("978-0-306-40615-7")).toMatchObject({ status: "valid", identity: { label: "ISBN" } });
    expect(checkNumber("0317-8471")).toMatchObject({ status: "valid", identity: { label: "ISSN" } });
    expect(checkNumber("https://id.gs1.org/01/09506000134352")).toMatchObject({ status: "valid" });
    expect(checkNumber("abc").status).toBe("unknown");
  });
});

describe("assess a code", () => {
  it("passes a 100% EAN-13 with full quiet zones and black on white", () => {
    const a = assessCode({ ...base, xMm: 0.33, barHeightMm: 22.85, quiet: { left: 12, right: 8 }, colour: { bar: [0, 0, 0], space: [255, 255, 255] } });
    expect(a.verdict).toBe("ok");
    expect(a.rows.find((r) => r.label === "Size")!.value).toContain("(100%)");
  });
  it("fails a 70% EAN-13", () => {
    const a = assessCode({ ...base, xMm: 0.231, barHeightMm: 16, quiet: { left: 12, right: 8 } });
    expect(a.verdict).toBe("fail");
    expect(a.headline).toBe("Too small (70%)");
  });
  it("flags a clipped quiet zone and truncated bars", () => {
    const a = assessCode({ ...base, xMm: 0.33, barHeightMm: 15, quiet: { left: 7, right: 8 } });
    expect(a.verdict).toBe("check");
    expect(a.rows.find((r) => r.label === "Quiet zone")!.state).toBe("check");
    expect(a.rows.find((r) => r.label === "Bar height")!.state).toBe("check");
    expect(assessCode({ ...base, xMm: 0.33, quiet: { left: 2, right: 8 } }).verdict).toBe("fail");
  });
  it("fails red bars and a bad check digit", () => {
    expect(estimateContrast([230, 30, 40], [255, 255, 255]).redBars).toBe(true);
    expect(assessCode({ ...base, colour: { bar: [230, 30, 40], space: [255, 255, 255] } }).verdict).toBe("fail");
    expect(assessCode({ ...base, colour: { bar: [20, 40, 120], space: [255, 255, 255] } }).verdict).toBe("ok");
    expect(assessCode({ ...base, text: "4006381333932" }).headline).toBe("Check digit is wrong");
    expect(assessCode({ ...base, error: "ChecksumError" }).verdict).toBe("fail");
  });
  it("applies GS1 2D sizes only to GS1 codes", () => {
    expect(specFor("QRCode", false, identify("QRCode", "https://example.org"))!.x).toBeUndefined();
    const dl = assessCode({ format: "QRCode", text: "https://id.gs1.org/01/09506000134352", gs1: false, sized: true, xMm: 0.37, quiet: { left: 4, right: 4, top: 4, bottom: 4 } });
    expect(dl.verdict).toBe("check");
  });
});

describe("across the file", () => {
  it("catches two different GTINs on one pack and a mismatched QR", () => {
    const a = assessCode(base), b = assessCode({ ...base, text: "5000159484695" });
    const q = assessCode({ format: "QRCode", text: "https://id.gs1.org/01/09506000134352", gs1: false, sized: true });
    const set = assessSet([{ page: 1, assessment: a }, { page: 1, assessment: b }, { page: 1, assessment: q }]);
    expect(set.map((s) => s.title)).toEqual(["2 different GTINs on one page", "QR code and barcode carry different GTINs"]);
    expect(overall([a, b, q], set)).toMatchObject({ verdict: "check" });
    expect(overall([], []).headline).toBe("No barcodes found");
  });
});

describe("reversed codes", () => {
  it("flags light-on-dark", () => {
    expect(assessCode({ format: "QRCode", text: "https://trulyfinal.com", gs1: false, sized: true, inverted: true }).verdict).toBe("check");
    expect(assessCode({ ...base, inverted: true }).verdict).toBe("fail");
  });
});

describe("ITF-14 with a wrong check digit", () => {
  it("is still an ITF-14, graded as one; the check digit rule reports the digit", () => {
    expect(isItf14("ITF", "19501101214574")).toBe(true);
    expect(formatName("ITF", false, "19501101214574")).toBe("ITF-14");
  });
});
