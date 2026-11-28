# quiet

Something is printed in the clear space the symbol needs around it.

| | |
|---|---|
| Level | fail |
| Applies to | every symbology with a known quiet zone: EAN/UPC, ITF-14, GS1-128, Code 128, Code 39, GS1 DataBar, QR Code, Data Matrix, PDF417 |
| Needs a print size | no: it is measured in modules |

## What it means

A barcode needs an empty margin, the quiet zone, on its left and right. A 2D code needs one on all four sides. Text, a box, a picture or the edge of a coloured panel is inside that margin. The report names the side and how many modules (X) are clear out of how many are needed.

## Why scanners care

A scanner finds where a code starts and ends by the clear space before the first bar and after the last. With something in it, the scanner reads that as more bars and gives up.

## How to fix it

- Move the text, line or image away, or move the symbol.
- If the symbol sits on a white panel, make the panel wider.
- Don't crop the symbol to its bars. Barcode software leaves the margin for a reason; the `<` and `>` marks beside some EAN digits show where it ends.

## Thresholds

A side is short when it measures less than the requirement minus half a module (`src/rules/check.ts`).

| Symbology | Left / right | In the code |
|---|---|---|
| EAN-13 | 11X / 7X | `src/rules/symbols.ts` |
| EAN-8 | 7X / 7X | `src/rules/symbols.ts` |
| UPC-A | 9X / 9X | `src/rules/symbols.ts` |
| UPC-E | 9X / 7X | `src/rules/symbols.ts` |
| ITF-14, GS1-128, Code 128, Code 39 | 10X / 10X | `src/rules/symbols.ts` |
| GS1 DataBar | 1X / 1X | `src/rules/symbols.ts` |
| QR Code | 4X on four sides | `src/rules/symbols.ts` |
| Data Matrix | 1X on four sides | `src/rules/symbols.ts` |
| PDF417 | 2X on four sides | `src/rules/symbols.ts` |

## Limits

- Linear codes are measured left and right only, across the middle 70% of the bar height. Artwork above or below the bars isn't a quiet zone matter.
- A symbol with no quiet zone at all is often not found by the decoder, and then nothing is reported for it.
- On a photo of a pack the measurement is skipped.
- The page edge counts as the end of the clear space.

## Spec

GS1 General Specifications, Release 26.0, §5.2.3.4 (Table 5-11), §5.3.2.2, §5.4.4.2, §5.6.2, Tables 5-45 and 5-46. Full table: [spec map, quiet](../spec-map.md#quiet).
