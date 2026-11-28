// Which of ZXing's detections are codes at all. ZXing, asked to report "codes with errors", also
// reports QR, Data Matrix, rMQR and DataBar patterns it thinks it sees in type, rules and logos:
// on real labels that meant a "check digit is wrong" finding for every block of small print. A
// detection is reported only when it is evidence of a printed code:
//  - it decoded cleanly (2D: Reed–Solomon succeeded; linear: guards, parity and check digit), and
//    the close-up drawn at print resolution reads it again, and its corners make a rectangle; or
//  - it's an EAN/UPC/ITF-14 whose bars decoded in full and only the GTIN check digit (GS1 General
//    Specifications §7.9.1) disagrees, which we recompute here rather than trust the error text.
// A 2D symbol that didn't decode says nothing: its "ChecksumError" is a failed error correction,
// not a check digit, and a real damaged code can't be told from a phantom.
import { gs1CheckDigit, upceToUpca } from "./symbols.js";

type Pt = { x: number; y: number };
export type Detection = {
  format: string;
  text: string;
  error?: string;
  /** the close-up at print resolution read it again (find.ts); undefined when not tried */
  confirmed?: boolean;
  box?: { x: number; y: number; w: number; h: number } | null;
  corners?: Pt[] | null;
};

export type Evidence =
  | { keep: true; checkDigit?: { got: string; expected: string } }
  | { keep: false; reason: "undecoded-2d" | "undecoded" | "unconfirmed" | "geometry" | "content" | "duplicate" };

export const normFormat = (f: string) => f.replace(/[\s-]/g, "").replace(/^rMQRCode$/, "RMQRCode");
const TWO_D = new Set(["QRCode", "MicroQRCode", "RMQRCode", "DataMatrix", "Aztec", "PDF417", "CompactPDF417", "MicroPDF417", "MaxiCode"]);
/** formats whose own structure (guards, parity, a GTIN check digit) makes a false read very unlikely */
const RETAIL = new Set(["EAN13", "UPCA", "EAN8", "UPCE"]);
const GTIN_DIGITS: Record<string, number> = { EAN13: 13, UPCA: 12, EAN8: 8, UPCE: 8, ITF14: 14, ITF: 14 };

/** The digits a linear code carries as a GTIN (UPC-E expanded to its GTIN-12), or null. */
function gtinOf(format: string, text: string): string | null {
  const n = GTIN_DIGITS[format];
  if (!n || !new RegExp(`^\\d{${n}}$`).test(text)) return null;
  return format === "UPCE" ? upceToUpca(text) : text;
}

/** Corners that make a rectangle (any rotation): adjacent sides square, opposite sides alike. */
export function rectangular(c: Pt[] | null | undefined): boolean {
  if (!c || c.length !== 4) return true; // nothing to judge
  const e = [0, 1, 2, 3].map((i) => ({ x: c[(i + 1) % 4]!.x - c[i]!.x, y: c[(i + 1) % 4]!.y - c[i]!.y }));
  const len = e.map((v) => Math.hypot(v.x, v.y));
  // a linear code read on a single scan line can have a near-zero height: judge only the long sides
  if (Math.max(len[0]!, len[2]!) < 4 || Math.min(len[0]!, len[2]!) / Math.max(len[0]!, len[2]!) < 0.7) return false;
  if (Math.min(len[1]!, len[3]!) >= 4 && Math.min(len[1]!, len[3]!) / Math.max(len[1]!, len[3]!) < 0.7) return false;
  for (let i = 0; i < 4; i++) {
    const a = e[i]!, b = e[(i + 1) % 4]!, la = len[i]!, lb = len[(i + 1) % 4]!;
    if (la < 4 || lb < 4) continue;
    if (Math.abs((a.x * b.x + a.y * b.y) / (la * lb)) > 0.25) return false; // more than ~15° off square
  }
  return true;
}

/** Decoded bytes that are mostly noise: replacement characters or control codes other than GS, tab and line ends. */
function garbled(text: string): boolean {
  if (!text) return true;
  const bad = [...text].filter((ch) => ch === "�" || /[\u0000-\u0008\u000B\u000C\u000E-\u001C\u001E\u001F\u007F]/.test(ch)).length;
  return bad / [...text].length > 0.1;
}

/** Is this detection a code? */
export function codeEvidence(d: Detection): Evidence {
  const f = normFormat(d.format);
  if (d.error) {
    if (TWO_D.has(f)) return { keep: false, reason: "undecoded-2d" };
    // a linear code whose bars decoded and whose check digit alone is wrong: verify it ourselves
    if (/checksum/i.test(d.error)) {
      const g = gtinOf(f, d.text.trim());
      if (g) {
        const expected = String(gs1CheckDigit(g.slice(0, -1)));
        if (expected !== g.at(-1)) return { keep: true, checkDigit: { got: g.at(-1)!, expected } };
      }
    }
    return { keep: false, reason: "undecoded" };
  }
  if (garbled(d.text)) return { keep: false, reason: "content" };
  if (!rectangular(d.corners)) return { keep: false, reason: "geometry" };
  if (d.confirmed === false && !RETAIL.has(f)) return { keep: false, reason: "unconfirmed" };
  // DataBar Omnidirectional/Limited carry one GTIN-14 (GS1 General Specifications §5.5.2): it must check
  if (f === "DataBar" || f === "DataBarLimited") {
    const g = d.text.replace(/^01(?=\d{14}$)/, "");
    if (!/^\d{14}$/.test(g) || String(gs1CheckDigit(g.slice(0, 13))) !== g[13]) return { keep: false, reason: "content" };
  }
  return { keep: true };
}

const overlap = (a: NonNullable<Detection["box"]>, b: NonNullable<Detection["box"]>) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min(a.w * a.h || 1e-9, b.w * b.h || 1e-9);
};

/**
 * The detections worth reporting, each with its evidence; the same code found twice in one place
 * (two scan heights of one symbol) is kept once.
 */
export function plausibleCodes<T extends Detection & { page?: number }>(codes: T[]): { code: T; evidence: Extract<Evidence, { keep: true }> }[] {
  const out: { code: T; evidence: Extract<Evidence, { keep: true }> }[] = [];
  const here = (a: Detection & { page?: number }, b: Detection & { page?: number }) => a.page === b.page && !!a.box && !!b.box && overlap(a.box, b.box) > 0.5;
  for (const c of codes) {
    const ev = codeEvidence(c);
    if (!ev.keep) continue;
    const twin = out.find((o) => here(o.code, c) && family(o.code.format) === family(c.format) && (o.code.text === c.text || sameGtin(o.code.text, c.text)));
    if (twin) continue;
    // a misread of a code read cleanly in the same place (an EAN-13 taken for a UPC-A with one
    // digit wrong) isn't a second code, and its "wrong check digit" isn't the artwork's
    if (c.error && codes.some((o) => o !== c && !o.error && codeEvidence(o).keep && here(o, c) && family(o.format) === family(c.format))) continue;
    out.push({ code: c, evidence: ev });
  }
  return out;
}

/** EAN-13, UPC-A, EAN-8 and UPC-E are one family: a scanner reads an EAN-13 starting with 0 as a UPC-A. */
export const family = (format: string) => { const f = normFormat(format); return RETAIL.has(f) ? "UPCEAN" : f; };
/** The same GTIN written as an EAN-13 and a UPC-A (a leading zero). */
const sameGtin = (a: string, b: string) => /^\d{12,13}$/.test(a) && /^\d{12,13}$/.test(b) && a.padStart(13, "0") === b.padStart(13, "0");
