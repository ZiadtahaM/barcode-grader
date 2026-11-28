import { fileURLToPath } from "node:url";
// The same file gets the same report on every machine. A PDF's text in a font that isn't embedded
// (Helvetica, Arial, Times…) is drawn from the fonts pdf.js ships, never from what is installed:
// before, a Mac drew it in its own Helvetica and a bare Linux server drew no text at all, so text
// set in a barcode's quiet zone was reported on one and missed on the other.
import { describe, expect, it } from "vitest";
import { gradeFile } from "../src/node.js";

const corpus = (f: string) => fileURLToPath(new URL(`../bench/corpus/files/${f}`, import.meta.url));

describe("the same report on every machine", () => {
  it("draws text in a font that isn't embedded from pdf.js's own fonts", async () => {
    // "Net wt" in Helvetica (not embedded) set 2.9X right of an EAN-13 that needs 7X
    const [c] = (await gradeFile(corpus("quiet-ean13-text-02.pdf"))).codes;
    expect(c!.issues.map((i) => i.rule)).toEqual(["quiet"]);
    // Liberation Sans from pdfjs-dist/standard_fonts: 2.858X. macOS's Helvetica gave 2.808X; with no font the space was clear.
    expect(c!.quiet!.right).toBeCloseTo(2.858, 2);
    expect(c!.summary).toContain("right 2.9X of 7X");
  });

  it("grades a code whose digits are in a font that isn't embedded", async () => {
    // without its digits this close-up fell under the flat-artwork share and was taken for a photo
    const [c] = (await gradeFile(corpus("trim-ean13-30.pdf"))).codes;
    expect(c!.summary).not.toMatch(/photo/);
    expect(c!.grade!.letter).toBe("A");
  });
});
