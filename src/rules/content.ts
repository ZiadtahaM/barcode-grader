// What a code says, against the pack it's on: the digits printed under it (human-readable
// interpretation, HRI: GS1 General Specifications §4.14, §5.2.5), what its GS1 prefix means on a product
// (GenSpecs §1.2.3.1 Table 1-4 and Table 1-5: restricted circulation, coupons, ISBN/ISSN, demonstration numbers), GS1's own sample
// numbers left in from a template, a QR code that should be a GS1 Digital Link on a retail pack,
// and the same GTIN on another product's file. Pure; sentences go through say().
import type { PageText } from "./types.js";
import { gtinCarried, type Problem, type Say } from "./gs1.js";
import { parseDigitalLink, parseElementString, prefixInfo } from "./symbols.js";

type Box = { x: number; y: number; w: number; h: number };

// ---------- the digits under the code ----------

/** What the HRI should read, as compared: digits for EAN/UPC/ITF-14, AIs and values (no brackets) for GS1 data. */
export function expectedHri(format: string, text: string, gs1: boolean): string | null {
  const t = text.trim();
  if (/^(EAN13|UPCA|EAN8|UPCE|ITF|ITF14)$/.test(format)) return /^\d{6,14}$/.test(t) ? t : null;
  if (gs1 || format.startsWith("DataBar")) {
    const es = parseElementString(/^\d{14}$/.test(t) ? `01${t}` : t);
    if (!es.fields.length || es.problems.length) return null;
    return es.fields.map((f) => f.ai + f.value).join("");
  }
  return null;
}

const norm = (s: string) => s.replace(/[\s()<>\-*]/g, "").toUpperCase();

/** "match", "mismatch" (with what it reads), or "unknown" when the digits found don't settle it. */
export function compareHri(expected: string, found: string): { state: "match" | "mismatch" | "unknown"; read?: string } {
  const e = norm(expected), f = norm(found);
  if (f.length < 6) return { state: "unknown" };
  if (f === e || f.includes(e)) return { state: "match" };
  // a GTIN-12 printed with its leading zero, or a UPC-E printed as its 6 middle digits
  const ez = e.replace(/^0+/, ""), fz = f.replace(/^0+/, "");
  if (ez === fz || (e.length === 8 && e.slice(1, 7) === f)) return { state: "match" };
  if (f.length < e.length) return { state: "unknown" };
  return { state: "mismatch", read: found.replace(/\s+/g, " ").trim().slice(0, 60) };
}

/**
 * The digits printed in the type around a code (the page's text layer): lines that are only digits
 * (and brackets, spaces, the ‹ › quiet-zone marks) close to the code, in reading order. Null when
 * there are none: the HRI is outlined or part of a picture.
 */
export function hriFromText(page: PageText | null | undefined, box: Box, gs1: boolean): string | null {
  if (!page?.lines.length) return null;
  const aspect = page.pt ? page.pt[0] / page.pt[1] : 1; // a page-width fraction in page-height units
  const wy = box.w * aspect;
  const reach = Math.max(box.h, wy) * 0.4;
  const x0 = box.x - box.w * 0.25, x1 = box.x + box.w * 1.25, y0 = box.y - reach, y1 = box.y + box.h + reach;
  const ok = gs1 ? /^[\s\dA-Za-z()<>\-./]+$/ : /^[\s\d<>\-]+$/;
  const lines = page.lines.filter((l) => {
    const cx = l.b[0] + l.b[2] / 2, cy = l.b[1] + l.b[3] / 2;
    if (cx < x0 || cx > x1 || cy < y0 || cy > y1) return false;
    if (!ok.test(l.t) || !/\d/.test(l.t)) return false;
    return gs1 ? /\(\d{2,4}\)/.test(l.t) : true;
  });
  if (!lines.length) return null;
  lines.sort((a, b) => (Math.abs(a.b[1] - b.b[1]) < Math.min(a.b[3], b.b[3]) * 0.6 ? a.b[0] - b.b[0] : a.b[1] - b.b[1]));
  return lines.map((l) => l.t).join(" ");
}

/** The HRI problem, if the digits under the code say something else. */
export function hriProblems(expected: string | null, found: string | null, say: Say): Problem[] {
  if (!expected || !found) return [];
  const c = compareHri(expected, found);
  if (c.state !== "mismatch") return [];
  return [{ level: "fail", text: say("The digits printed under it read {read}, but the code says {data}. Correct the text, or regenerate the code from the right number.", { read: c.read!, data: expected }) }];
}

// ---------- the number itself ----------

/** GS1's own sample and template numbers (GS1 Global Office 950 6000…, GS1 UK's 501234567890…, "123456789012…"). */
const SAMPLES = [/^0?950600\d{7}$/, /^0?5012345678900$/, /^0{0,2}12345678901\d$/, /^0{0,2}1234567890\d{2,3}$/, /^0*12345678905$/];

/** What a GTIN's prefix means on a product, as problems. `food`: the page reads like a food pack. */
export function prefixProblems(format: string, text: string, gs1: boolean, ctx: { food: boolean }, say: Say): Problem[] {
  const g14 = gtinCarried(format, text, gs1);
  if (!g14) return [];
  // as printed: the code's own digits; GS1 data and links show their GTIN-14
  const shown = /^(EAN13|UPCA|EAN8|UPCE)$/.test(format) ? text.trim() : g14;
  const out: Problem[] = [];
  const body13 = g14.slice(1);
  if (/^0{12}\d$/.test(body13) || /^0+$/.test(g14.slice(0, 13))) return [{ level: "fail", text: say("{gtin} is all zeros: a placeholder, not a product number. Use the GTIN your GS1 member organisation issued.", { gtin: shown }) }];
  if (SAMPLES.some((r) => r.test(g14) || r.test(body13) || r.test(text))) out.push({ level: "fail", text: say("{gtin} is a sample number from GS1 or a barcode template, not this product's. Use the GTIN issued for it.", { gtin: shown }) });
  // a GTIN-8 written as 13 digits: Table 1-4, 0000001–0000099 are unused to avoid collision with GTIN-8
  if ((format === "EAN13" || format === "UPCA") && /^0{5}\d{8}$/.test(body13)) out.push({ level: "fail", text: say("{gtin} starts with zeros that make it a GTIN-8 (00000 in 13 digits): a GTIN-8 must be printed as an EAN-8. Check the number with GS1.", { gtin: shown }) });
  const p = prefixInfo(format === "EAN8" ? text : g14);
  const pre = p.prefix;
  switch (p.kind) {
    case "variable-measure": case "restricted-geo": case "restricted-company":
      out.push({ level: "check", text: say("Prefix {prefix} is a restricted circulation number, set by a retailer or for a single market; it won't scan in other stores. A product sold widely needs a GTIN from GS1.", { prefix: pre }) });
      break;
    case "coupon": case "refund":
      out.push({ level: "fail", text: say("Prefix {prefix} is for coupons and refund receipts, never a product. Use the product's GTIN.", { prefix: pre }) });
      break;
    case "demo":
      out.push({ level: "fail", text: say("Prefix 952 is GS1's demonstration range, for samples only. Use the product's GTIN.", {}) });
      break;
    case "isbn": case "issn": case "ismn":
      if (ctx.food) out.push({ level: "fail", text: say("Prefix {prefix} is for books, magazines and sheet music (ISBN, ISSN, ISMN), not a food or drink pack. Use the product's GTIN.", { prefix: pre }) });
      break;
    // Table 1-4 reserves 984–989 (and Table 1-5 GS1-8 977–999) for future use
    case "reserved":
      out.push({ level: "check", text: say("Prefix {prefix} is reserved by GS1 for future use: no GTIN is issued from it. Check the number with whoever allocated it.", { prefix: pre }) });
      break;
    // GS1's public prefix list: "Prefixes not explicitly listed above are reserved by GS1 Global Office for future use"
    case "unlisted":
      out.push({ level: "check", text: say("Prefix {prefix} isn't on GS1's list of prefixes allocated to member organisations. Check the number with whoever allocated it.", { prefix: pre }) });
      break;
  }
  return out;
}

const FOOD = /\b(ingredients?|nutrition|allergens?|serving size|calories|kcal|net\s*wt|best before|use by|contains:|zutaten|ingrédients|ingredientes|成分|配料)\b/i;
/** Does the page read like a food or drink pack? */
export const looksLikeFood = (page: PageText | null | undefined) => !!page && FOOD.test(page.lines.map((l) => l.t).join(" "));

// ---------- across codes ----------

const RETAIL_FORMATS = new Set(["EAN13", "UPCA", "EAN8", "UPCE", "DataBar", "DataBarExpanded"]);

export type ReadCode = { page: number; format: string; text: string; gs1: boolean };

/**
 * Problems a code has with the other codes on its page: a QR code on a retail pack that isn't a
 * GS1 Digital Link, or one whose GTIN isn't the pack's (GS1 Digital Link standard, GS1 Sunrise 2027).
 */
export function packProblems(code: ReadCode, all: ReadCode[], say: Say): Problem[] {
  if (code.format !== "QRCode" || code.gs1) return [];
  const retail = [...new Set(all.filter((c) => c.page === code.page && RETAIL_FORMATS.has(c.format)).map((c) => gtinCarried(c.format, c.text, c.gs1)).filter((g): g is string => !!g))];
  if (!retail.length) return [];
  const plain = (g: string) => g.replace(/^0(?=\d{13}$)/, "");
  const dl = parseDigitalLink(code.text);
  if (dl?.gtin) {
    if (!retail.includes(dl.gtin)) return [{ level: "fail", text: say("Its Digital Link carries GTIN {qr}, but the pack's barcode is {bar}. They must be the same product.", { qr: plain(dl.gtin), bar: retail.map(plain).join(", ") }) }];
    return [];
  }
  if (!/^https?:\/\//i.test(code.text.trim())) return [];
  return [{ level: "check", text: say("It opens a plain web address. On a retail pack, make it a GS1 Digital Link (https://your-domain/01/{gtin}) so the same QR code scans at tills as retailers move to 2D barcodes.", { gtin: retail[0]! }) }];
}

/** The same GTIN on other products' files (each product, flavour and size needs its own). */
export function duplicateProblems(code: ReadCode, elsewhere: Map<string, string[]>, say: Say): Problem[] {
  const g = gtinCarried(code.format, code.text, code.gs1);
  if (!g) return [];
  const p = prefixInfo(g);
  if (p.kind !== "gtin") return [];
  const files = elsewhere.get(g);
  if (!files?.length) return [];
  const list = files.slice(0, 3).map((f) => `“${f}”`).join(", ") + (files.length > 3 ? ` +${files.length - 3}` : "");
  return [{ level: "check", text: say("The same GTIN is also on {files}. Each product, flavour and pack size needs its own GTIN; if it's the same product, ignore this.", { files: list }) }];
}
