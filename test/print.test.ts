import { describe, expect, it } from "vitest";
import { bwrNote, parsePrintWidth, printProcessOf, xmpPrintSize } from "../src/rules/print.js";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("printed width as people type it", () => {
  it("reads millimetres, centimetres and inches", () => {
    expect(parsePrintWidth("50")).toBe(50);
    expect(parsePrintWidth("50 mm")).toBe(50);
    expect(parsePrintWidth("5cm")).toBe(50);
    expect(parsePrintWidth("2", "in")).toBe(50.8);
    expect(parsePrintWidth("2.5 in")).toBe(63.5);
    expect(parsePrintWidth("2,5\"")).toBe(63.5);
  });
  it("refuses what can't be a print width", () => {
    expect(parsePrintWidth("wide")).toBeNull();
    expect(parsePrintWidth("0")).toBeNull();
    expect(parsePrintWidth("2 m")).toBeNull();
    expect(parsePrintWidth("20000")).toBeNull();
  });
});

describe("the print size an image carries in its XMP", () => {
  it("reads Illustrator's artboard (xmpTPg:MaxPageSize)", () => {
    const xmp = `junk<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description><xmpTPg:MaxPageSize stDim:w="100.000000" stDim:h="60.000000" stDim:unit="Millimeters"/></rdf:Description></rdf:RDF></x:xmpmeta>`;
    expect(xmpPrintSize(bytes(xmp), 2000)).toEqual({ wMm: 100, source: "artboard" });
    const inches = `<x:xmpmeta><xmpTPg:MaxPageSize><rdf:Description><stDim:w>4</stDim:w><stDim:h>3</stDim:h><stDim:unit>Inches</stDim:unit></rdf:Description></xmpTPg:MaxPageSize></x:xmpmeta>`;
    expect(xmpPrintSize(bytes(inches), 1200)).toEqual({ wMm: 101.6, source: "artboard" });
  });
  it("reads a resolution, but not the 72 ppi placeholder", () => {
    expect(xmpPrintSize(bytes(`<x:xmpmeta><rdf:Description tiff:XResolution="300/1" tiff:ResolutionUnit="2"/></x:xmpmeta>`), 1200)!.wMm).toBeCloseTo(101.6, 5);
    expect(xmpPrintSize(bytes(`<x:xmpmeta><rdf:Description tiff:XResolution="72/1" tiff:ResolutionUnit="2"/></x:xmpmeta>`), 1200)).toBeNull();
    expect(xmpPrintSize(bytes("no xmp here"), 1200)).toBeNull();
  });
});

describe("bar width reduction against the print process", () => {
  it("reads a print process from settings", () => {
    expect(printProcessOf({ printProcess: "flexo" })).toBe("flexo");
    expect(printProcessOf({ printProcess: "letterpress" })).toBeNull();
    expect(printProcessOf(null)).toBeNull();
  });
  // GenSpecs §5.12.4.2.1: the adjustment comes from a printability test on the press; GS1 gives no
  // figure per process, so the measured adjustment is stated, never judged
  it("states the adjustment drawn into the bars, whatever the process", () => {
    expect(bwrNote(0.002)).toBeNull();
    expect(bwrNote(0)).toBeNull();
    expect(bwrNote(0.03)).toEqual({ kind: "narrower", mm: 0.03 });
    expect(bwrNote(-0.02)).toEqual({ kind: "wider", mm: -0.02 });
    expect(bwrNote(null)).toBeNull();
  });
});
