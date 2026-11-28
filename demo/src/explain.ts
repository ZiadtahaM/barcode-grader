// `rule` is the page under ./docs/rules/ that says it in full.
// The short answers behind each row's disclosure. Plain words; one or two sentences each.
export type RowKey = "value" | "read" | "checkDigit" | "size" | "barHeight" | "quiet" | "colour" | "grade";

export const EXPLAIN: Record<RowKey, { q: string; a: string; rule?: string }> = {
  value: {
    rule: "content",
    q: "What is this?",
    a: "The data a scanner gets back when it reads the code. On a retail barcode that is the product's GTIN; on a QR code it is usually a web address.",
  },
  read: {
    rule: "read",
    q: "Why wasn't it read?",
    a: "The grader found the shape of a code but couldn't decode it. A scanner will have the same trouble: the bars are damaged, too small, or the number's check digit is wrong.",
  },
  checkDigit: {
    rule: "checkDigit",
    q: "What is a check digit?",
    a: "The last digit of a GTIN is calculated from the others. A scanner works it out again and rejects the code if it doesn't match, so a code with the wrong one never scans.",
  },
  size: {
    rule: "size",
    q: "What do magnification and X mean?",
    a: "X is the width of the narrowest bar, or of one square in a 2D code. An EAN or UPC with X at 0.33 mm is 100%; GS1 allows 80% to 200% at a till. Smaller than the range and a press can't hold the bars apart.",
  },
  barHeight: {
    rule: "barHeight",
    q: "Why does bar height matter?",
    a: "Tall bars let a till scanner catch the whole code in one pass at any angle. Cut them short and the pack has to be lined up by hand, or doesn't scan.",
  },
  quiet: {
    rule: "quiet",
    q: "What is a quiet zone?",
    a: "The blank margin beside a code, counted in X (the narrowest bar's width). The scanner uses it to tell where the code starts and ends; text, a border or a trim edge inside it stops the read.",
  },
  colour: {
    rule: "colour",
    q: "Why red light?",
    a: "Most scanners light the code in red. Inks with a lot of red in them (red, orange, yellow, pale brown) look as bright as the paper under that light, so bars printed in them vanish. Contrast is how far apart bars and background are as the scanner sees them.",
  },
  grade: {
    rule: "grade",
    q: "What is a predicted grade?",
    a: "ISO/IEC 15416 (15415 for 2D codes) grades a printed code from A to F on several measurements, and the lowest one sets the grade. This is worked out from the artwork alone, so it is the best the print can do. The numbers after the letter are the grade, the aperture and the light's wavelength.",
  },
};

/** The grade parameter that set the grade, in words. */
export const LIMITING: Record<string, string> = {
  decode: "decode: a scan line didn't read",
  rmin: "reflectance minimum: the bars aren't dark enough",
  sc: "symbol contrast",
  ecmin: "edge contrast",
  mod: "modulation: narrow bars or spaces lose contrast",
  defects: "defects: spots or voids",
  decodability: "decodability: bar widths are off",
  fpd: "fixed pattern damage",
  an: "axial non-uniformity: it is stretched one way",
  gn: "grid non-uniformity",
  uec: "unused error correction",
};
