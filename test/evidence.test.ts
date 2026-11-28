import { describe, expect, it } from "vitest";
import { codeEvidence, plausibleCodes, rectangular, type Detection } from "../src/rules/evidence.js";

// What ZXing (zxing-cpp 2.3) returned for real published labels:
// an FDA guidance PDF with no barcode, a cereal box, a plant-milk carton, flour bags and a trail
// mix bag. Close-up corners in pixels. Every 2D "code" here is a pattern in type or a logo.
const sq = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const PHANTOMS: Detection[] = [
  // FDA guidance PDF, 7 of these: Reed–Solomon failed ("ChecksumError"), garbage bytes
  { format: "QRCode", text: "��", error: "ChecksumError @ QRDecoder.cpp:361", confirmed: false, corners: [{ x: 1584, y: 100 }, { x: 1477, y: 1346 }, { x: 100, y: 1333 }, { x: 244, y: 451 }] },
  { format: "QRCode", text: "05", error: "ChecksumError @ QRDecoder.cpp:361", confirmed: false, corners: [{ x: 101, y: 100 }, { x: 391, y: 100 }, { x: 435, y: 483 }, { x: 149, y: 483 }] },
  { format: "QRCode", text: "e", error: "ChecksumError @ QRDecoder.cpp:361", confirmed: false, corners: sq(100, 100, 969, 624) },
  // trail mix bag: a QR that "reads" text after a failed correction, and an impossible Data Matrix
  { format: "QRCode", text: "Q812962", error: "ChecksumError @ QRDecoder.cpp:361", confirmed: false, corners: [{ x: 114, y: 366 }, { x: 243, y: 114 }, { x: 369, y: 117 }, { x: 237, y: 369 }] },
  { format: "DataMatrix", text: "�ڪ", error: "FormatError (Invalid matrix dimension) @ DMDecoder.cpp:399", confirmed: false, corners: sq(281, 281, 632, 983) },
  // flour bag: a Data Matrix in the logo, an rMQR in a rule
  { format: "DataMatrix", text: "�ڪ", error: "ChecksumError @ DMDecoder.cpp:425", confirmed: false, corners: sq(134, 134, 467, 494) },
  { format: "RMQRCode", text: "��", error: "ChecksumError @ QRDecoder.cpp:361", confirmed: false, corners: sq(101, 100, 139, 367) },
  // flour bags: DataBar "decoded" from striped rules and type, with a valid GTIN check digit even;
  // the close-up doesn't read it again and its corners are a skewed parallelogram
  { format: "DataBar", text: "0117705169721826", confirmed: false, corners: [{ x: 3342, y: 258 }, { x: 2386, y: 258 }, { x: 258, y: 2430 }, { x: 1062, y: 2430 }] },
  { format: "DataBar", text: "0169365403213680", confirmed: false, corners: [{ x: 775, y: 2711 }, { x: 165, y: 2711 }, { x: 3270, y: 165 }, { x: 3436, y: 165 }] },
];
const REAL: Detection[] = [
  { format: "UPCA", text: "078742183923", confirmed: true, corners: sq(291, 353, 1249, 991) },
  // the same pack's second, upside-down barcode: ZXing gives its corners mirrored
  { format: "UPCA", text: "078742183923", confirmed: true, corners: [{ x: 1249, y: 361 }, { x: 291, y: 361 }, { x: 291, y: 997 }, { x: 1249, y: 997 }] },
  // turned a quarter
  { format: "UPCA", text: "194346193813", confirmed: true, corners: [{ x: 817, y: 1249 }, { x: 817, y: 295 }, { x: 293, y: 295 }, { x: 293, y: 1249 }] },
  { format: "QRCode", text: "https://www.sunbranding.com", confirmed: true, corners: [{ x: 101, y: 99 }, { x: 390, y: 99 }, { x: 390, y: 389 }, { x: 101, y: 389 }] },
  { format: "QRCode", text: "https://uqr.to/1851q", confirmed: true, corners: [{ x: 101, y: 99 }, { x: 353, y: 99 }, { x: 353, y: 352 }, { x: 101, y: 351 }] },
  // a DataBar Expanded Stacked as ZXing reads one (generated with bwip-js)
  { format: "DataBarExpanded", text: "0109506000134352310300019517261231", confirmed: true, corners: [{ x: 88, y: 80 }, { x: 283, y: 80 }, { x: 287, y: 524 }, { x: 92, y: 524 }] },
];

describe("phantom codes in type and logos", () => {
  it("drops every detection on labels without those codes", () => {
    for (const d of PHANTOMS) expect(codeEvidence(d).keep, `${d.format} ${d.text}`).toBe(false);
  });
  it("keeps the codes that are printed there", () => {
    for (const d of REAL) expect(codeEvidence(d), `${d.format} ${d.text}`).toEqual({ keep: true });
  });
  it("never calls a failed 2D decode a wrong check digit", () => {
    expect(codeEvidence({ format: "QRCode", text: "", error: "ChecksumError" })).toEqual({ keep: false, reason: "undecoded-2d" });
    expect(codeEvidence({ format: "DataMatrix", text: "x", error: "ChecksumError" })).toEqual({ keep: false, reason: "undecoded-2d" });
  });
  it("says check digit wrong only when the bars decoded and the GTIN check digit itself is off", () => {
    expect(codeEvidence({ format: "EAN13", text: "4006381333932", error: "ChecksumError" })).toEqual({ keep: true, checkDigit: { got: "2", expected: "1" } });
    expect(codeEvidence({ format: "UPC-A", text: "036000291453", error: "ChecksumError" })).toEqual({ keep: true, checkDigit: { got: "3", expected: "2" } });
    expect(codeEvidence({ format: "ITF", text: "15012345678908", error: "ChecksumError" })).toEqual({ keep: true, checkDigit: { got: "8", expected: "7" } });
    // the error text claims a checksum but the digits check: not ours to report
    expect(codeEvidence({ format: "EAN13", text: "4006381333931", error: "ChecksumError" }).keep).toBe(false);
    // partial or malformed reads
    expect(codeEvidence({ format: "EAN13", text: "40063", error: "ChecksumError" }).keep).toBe(false);
    expect(codeEvidence({ format: "Code128", text: "ABC", error: "FormatError" }).keep).toBe(false);
  });
  it("needs a rectangle: skewed or collapsed corners aren't a printed symbol", () => {
    expect(rectangular(sq(0, 0, 100, 40))).toBe(true);
    expect(rectangular([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 160, y: 80 }, { x: 60, y: 80 }])).toBe(false);
    // a linear code read on one scan line: zero height is fine
    expect(rectangular([{ x: 0, y: 50 }, { x: 300, y: 50 }, { x: 300, y: 50 }, { x: 0, y: 50 }])).toBe(true);
    // a geometry-only phantom (an older finder, nothing to confirm with)
    expect(codeEvidence({ ...PHANTOMS[7]!, confirmed: undefined }).keep).toBe(false);
  });
  it("drops garbled bytes and DataBar without a valid GTIN", () => {
    expect(codeEvidence({ format: "QRCode", text: "��\u0001x", confirmed: true }).keep).toBe(false);
    expect(codeEvidence({ format: "DataBar", text: "0109506000134353", confirmed: true }).keep).toBe(false);
    expect(codeEvidence({ format: "DataBar", text: "09506000134352", confirmed: true }).keep).toBe(true);
  });
  it("keeps one of the same code found twice in one place, both of two separate ones", () => {
    const box = { x: 0.47, y: 0.52, w: 0.04, h: 0.03 };
    const out = plausibleCodes([
      { page: 1, format: "UPCA", text: "078742183923", box },
      { page: 1, format: "UPCA", text: "078742183923", box: { ...box, y: 0.525 } },
      { page: 1, format: "UPCA", text: "078742183923", box: { ...box, y: 0.58 } },
    ]);
    expect(out).toHaveLength(2);
  });
});
