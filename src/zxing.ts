// ZXing (zxing-cpp compiled to WebAssembly, via zxing-wasm) as the finder's Reader: every symbol in
// a picture, with its four corners, the raw bytes decoded as UTF-8, the symbology identifier (which
// says whether it carries GS1 data), its version and error correction level, and the symbols ZXing
// found but couldn't decode ("ChecksumError"), which the finder sorts out.
import type { Detection, Reader, RGBA } from "./find.js";
import { normFormat } from "./find.js";

type ZxingResult = {
  isValid: boolean; error: string; format: string; bytes: Uint8Array; text: string; isInverted: boolean; symbologyIdentifier: string;
  position: { topLeft: { x: number; y: number }; topRight: { x: number; y: number }; bottomRight: { x: number; y: number }; bottomLeft: { x: number; y: number } };
  version?: string; ecLevel?: string; extra?: string;
};
export type ReadBarcodes = (img: { data: Uint8ClampedArray; width: number; height: number }, o: Record<string, unknown>) => Promise<ZxingResult[]>;

// eanAddOnSymbol "Read": an EAN/UPC with a two- or five-digit add-on (GenSpecs §5.2.2.5) is
// reported twice, once without and once with the add-on; makeReader folds the pair into one.
const OPTIONS = { tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, returnErrors: true, maxNumberOfSymbols: 255, formats: [] as string[], eanAddOnSymbol: "Read" };

export function toDetection(r: ZxingResult): Detection | null {
  let format = normFormat(r.format);
  if (!format || format === "None") return null;
  let text = r.bytes?.length ? new TextDecoder("utf-8", { fatal: false }).decode(r.bytes) : "";
  if (!text) text = r.text ?? "";
  const p = r.position;
  let corners = [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft].map((c) => ({ x: c.x, y: c.y }));
  // a stacked DataBar's position follows its rows' ragged outline: take the rectangle around it
  const stacked = /Stk|Stacked/.test(r.format);
  // zxing-cpp 3 builds a linear code's position from the scan lines it decoded, which can come out
  // skewed (a sheared outline, or a sliver one scan line tall): the rectangle that fits it best
  if (!stacked && LINEAR_ZX.test(r.format) && !r.error) corners = rectify(corners);
  if (stacked) {
    const xs = corners.map((c) => c.x), ys = corners.map((c) => c.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    corners = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  }
  let extra: Record<string, unknown> = {};
  try { extra = r.extra ? JSON.parse(r.extra) : {}; } catch { /* not JSON */ }
  const size = String(extra.Version ?? r.version ?? "");
  const version = versionOf(format, size);
  const grid = gridOf(format, size);
  // an add-on read with the main symbol: ZXing appends its digits to the text
  const addOn = typeof extra.EanAddOn === "string" && /^(\d{2}|\d{5})$/.test(extra.EanAddOn) ? extra.EanAddOn : null;
  if (addOn && text.endsWith(addOn)) { text = text.slice(0, -addOn.length); corners = withoutAddOn(corners, format, addOn.length); }
  const ec = String(extra.ECLevel ?? r.ecLevel ?? "").trim();
  const identifier = r.symbologyIdentifier ?? "";
  // GS1 data (GS1-128, GS1 QR, GS1 DataMatrix, GS1 DataBar): the symbology identifier says so
  const gs1 = /^\](C1|e0|d2|Q3|J1)/.test(identifier);
  // zxing-cpp 3 reports a UPC-A as an EAN-13 starting with 0 (the same symbol), and a UPC-E
  // expanded to its EAN-13: back to the names and digits the GS1 rules use (zxing-cpp 2 did this)
  if (/^(EAN13|UPCE)$/.test(format) && typeof extra.UPCE === "string" && /^\d{8}$/.test(extra.UPCE)) { format = "UPCE"; text = extra.UPCE; }
  else if (format === "EAN13" && /^0\d{12}$/.test(text)) { format = "UPCA"; text = text.slice(1); }
  // DataBar Omnidirectional comes back as the bare GTIN-14; as an element string it's (01) + GTIN, like Limited
  if (/^DataBar/.test(format) && /^\d{14}$/.test(text)) text = `01${text}`;
  return {
    format, text, corners, ...(stacked ? { stacked } : {}), version, ...(grid ? { grid } : {}), ...(addOn ? { addOn } : {}), ecLevel: /^[LMQH]$/.test(ec) ? ec : null, gs1, identifier, inverted: !!r.isInverted,
    ...(r.error ? { error: errorName(r.error) } : !r.isValid ? { error: "Error" } : {}),
  };
}

const LINEAR_ZX = /^(EAN|UPC|ISBN|Code|ITF|Codabar|DataBar|Telepen|PZN)/;

/** The rectangle closest to four corners (top-left, top-right, bottom-right, bottom-left): the bars' direction from both long sides, the height between them. */
function rectify(c: { x: number; y: number }[]): { x: number; y: number }[] {
  const [tl, tr, br, bl] = c as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
  let ux = tr.x - tl.x + (br.x - bl.x), uy = tr.y - tl.y + (br.y - bl.y);
  const ul = Math.hypot(ux, uy);
  if (!ul) return c;
  ux /= ul; uy /= ul;
  let vx = -uy, vy = ux;
  const m1 = { x: (tl.x + tr.x) / 2, y: (tl.y + tr.y) / 2 }, m2 = { x: (bl.x + br.x) / 2, y: (bl.y + br.y) / 2 };
  let h = (m2.x - m1.x) * vx + (m2.y - m1.y) * vy;
  if (h < 0) { vx = -vx; vy = -vy; h = -h; }
  const L = (Math.hypot(tr.x - tl.x, tr.y - tl.y) + Math.hypot(br.x - bl.x, br.y - bl.y)) / 2;
  const cx = (m1.x + m2.x) / 2, cy = (m1.y + m2.y) / 2;
  const at = (a: number, b: number) => ({ x: cx + ux * a * L / 2 + vx * b * h / 2, y: cy + uy * a * L / 2 + vy * b * h / 2 });
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
}

// Data Matrix ECC 200 sizes as rows × columns: 24 squares, then the six rectangles (GenSpecs
// §5.6.3.2; ISO/IEC 16022). zxing-cpp reports a symbol's size as "rows x columns" ("8x32").
const DM_SIZES = ["10x10", "12x12", "14x14", "16x16", "18x18", "20x20", "22x22", "24x24", "26x26", "32x32", "36x36", "40x40", "44x44", "48x48", "52x52", "64x64", "72x72", "80x80", "88x88", "96x96", "104x104", "120x120", "132x132", "144x144", "8x18", "8x32", "12x26", "12x36", "16x36", "16x48"];

/** Rows and columns of modules where ZXing states the symbol's size: Data Matrix ("8x32") and rMQR ("R11x43"), rows first. */
export function gridOf(format: string, v: string): { cols: number; rows: number } | null {
  const m = (format === "DataMatrix" && v.match(/^(\d+)x(\d+)$/i)) || (format === "RMQRCode" && v.match(/^R(\d+)x(\d+)$/i));
  return m ? { rows: Number(m[1]), cols: Number(m[2]) } : null;
}

/**
 * The symbol version as a number: QR's version (1–40), Micro QR's (M1–M4 as 1–4), Aztec's layers,
 * and for Data Matrix its place in DM_SIZES (1–24 square, 25–30 the standard rectangles); a Data
 * Matrix size outside that list is a DMRE size (ISO/IEC 21471), numbered 31.
 */
export function versionOf(format: string, v: string): number | null {
  if (format === "DataMatrix" && /^\d+x\d+$/i.test(v)) { const i = DM_SIZES.indexOf(v.toLowerCase()); return i >= 0 ? i + 1 : 31; }
  if (format === "MicroQRCode") return Number(v.replace(/^M/i, "")) || null;
  return Number(v) || null;
}

/**
 * ZXing's box for an EAN/UPC read with its add-on runs to the add-on's last bar: cut it back to
 * the main symbol. Used only when the same symbol wasn't also read without the add-on (makeReader),
 * from the modules each part has: main symbol 95 (EAN-13, UPC-A), 67 (EAN-8) or 51 (UPC-E), add-on
 * 20 or 47, and a gap GS1 puts between 7X and 12X (GenSpecs Table 5-44).
 */
function withoutAddOn(c: { x: number; y: number }[], format: string, digits: number): { x: number; y: number }[] {
  const main = format === "EAN8" ? 67 : format === "UPCE" ? 51 : 95, addOn = digits === 2 ? 20 : 47, gap = 9.5;
  const k = main / (main + gap + addOn);
  const [tl, tr, br, bl] = c as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
  const at = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  return [tl, at(tl, tr), at(bl, br), bl];
}

/** zxing-cpp's error text ("ChecksumError: …", "Checksum error") as one word the finder tests for. */
function errorName(e: string): string {
  if (/checksum/i.test(e)) return "ChecksumError";
  if (/format/i.test(e)) return "FormatError";
  return e.split(/[\s:]/)[0] || "Error";
}

/**
 * One detection per symbol. ZXing reports an EAN/UPC with an add-on twice, once without the add-on
 * and once with it, and the two often cover different scan lines of the same bars (the lines where
 * the add-on was found, and the others). The pair is one symbol: same format and digits, side by
 * side across the same bars. It keeps the plain read's symbology identifier, the add-on's digits,
 * and the box around both reads (the add-on read already cut back to the main symbol).
 */
export function foldAddOns(found: Detection[]): Detection[] {
  const out: Detection[] = [];
  const box = (d: Detection) => ({ x0: Math.min(...d.corners.map((p) => p.x)), x1: Math.max(...d.corners.map((p) => p.x)), y0: Math.min(...d.corners.map((p) => p.y)), y1: Math.max(...d.corners.map((p) => p.y)) });
  // the same bars: the boxes share most of their width and touch or overlap top to bottom
  const sameBars = (a: Detection, b: Detection) => {
    const A = box(a), B = box(b);
    const shared = Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0), w = Math.min(A.x1 - A.x0, B.x1 - B.x0);
    const gap = Math.max(A.y0, B.y0) - Math.min(A.y1, B.y1);
    return w > 0 && shared > 0.8 * w && gap <= Math.max(2, 0.05 * w);
  };
  for (const d of found.filter((f) => !f.addOn)) out.push(d);
  for (const d of found.filter((f) => f.addOn)) {
    const at = out.findIndex((o) => !o.error && !o.addOn && o.format === d.format && o.text === d.text && sameBars(o, d));
    if (at < 0) { out.push(d); continue; }
    const t = out[at]!, A = box(t), B = box(d);
    const x0 = Math.min(A.x0, B.x0), x1 = Math.max(A.x1, B.x1), y0 = Math.min(A.y0, B.y0), y1 = Math.max(A.y1, B.y1);
    // an upright or quarter-turned symbol takes the box around both; a symbol at another angle keeps the plain read's
    const [p0, p1] = t.corners as [{ x: number; y: number }, { x: number; y: number }];
    const square = Math.abs(p0.x - p1.x) <= 2 || Math.abs(p0.y - p1.y) <= 2;
    const corners = square ? [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] : t.corners;
    out[at] = { ...t, addOn: d.addOn!, corners };
  }
  return out;
}

export function makeReader(readBarcodes: ReadBarcodes): Reader {
  return async (img: RGBA, o?: { binarizer?: string }) => {
    const res = await readBarcodes({ data: img.data, width: img.width, height: img.height }, o?.binarizer ? { ...OPTIONS, binarizer: o.binarizer } : OPTIONS);
    return foldAddOns(res.map(toDetection).filter((d): d is Detection => !!d));
  };
}
