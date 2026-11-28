// The GS1 tables and verdicts: check digits, what a number is and which GS1
// member organisation issued its prefix, GS1 Application Identifiers (GS1-128, GS1 DataMatrix,
// GS1 QR, GS1 Digital Link), the size and quiet-zone rules per symbology, and the plain-words
// verdict for each code found in a file. Pure; no DOM. measure.ts measures; this decides.
//
// Figures come from the GS1 General Specifications, Release 26.0 (January 2026): §5.12.3 symbol
// specification tables, §1.2.3 GS1 Prefixes, §3 and §4.13 Application Identifiers (through the GS1
// Barcode Syntax Dictionary, ai.ts); the GS1 Digital Link Standard: URI Syntax, Release 1.7.0; the
// ISO/IEC symbology standards for quiet zones GS1 doesn't set; and GS1's public prefix list. A
// screen check never replaces a verifier: printed proofs are graded to ISO/IEC 15416 (linear) and
// ISO/IEC 15415 (2D).
import { aiAt, aiEntry, checkAiValue, dateLinter, fullYear, gs1CheckDigit, type AiEntry, type AiProblem } from "./ai.js";

// ---------- check digits ----------

const digitsOnly = (s: string) => /^\d+$/.test(s);

export { gs1CheckDigit };
export const gs1Valid = (full: string) => digitsOnly(full) && full.length >= 2 && gs1CheckDigit(full.slice(0, -1)) === Number(full.at(-1));

/** ISBN-10 check character (modulo 11, weights 10…2; 10 is "X"). ISO 2108. */
export function isbn10CheckChar(body9: string): string {
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(body9[i]) * (10 - i);
  const c = (11 - (sum % 11)) % 11;
  return c === 10 ? "X" : String(c);
}
/** ISSN check character (modulo 11, weights 8…2; 10 is "X"). ISO 3297. */
export function issnCheckChar(body7: string): string {
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(body7[i]) * (8 - i);
  const c = (11 - (sum % 11)) % 11;
  return c === 10 ? "X" : String(c);
}
export const isbn10To13 = (isbn10: string) => { const b = `978${isbn10.slice(0, 9)}`; return b + gs1CheckDigit(b); };

/**
 * UPC-E (8 digits) expanded to its GTIN-12 (GenSpecs §5.2.2.4.2, decoding). GS1 only suppresses
 * GTIN-12s that start with 0 (§5.2.2.4.1: "D1 SHALL always be zero"); a symbol with number system 1
 * still decodes, so it is expanded here and flagged in gs1.ts.
 */
export function upceToUpca(upce: string): string | null {
  if (!/^[01]\d{7}$/.test(upce)) return null;
  const ns = upce[0]!, d = upce.slice(1, 7), check = upce[7]!;
  const last = d[5]!;
  let body: string;
  if (last <= "2") body = `${d.slice(0, 2)}${last}0000${d.slice(2, 5)}`;
  else if (last === "3") body = `${d.slice(0, 3)}00000${d.slice(3, 5)}`;
  else if (last === "4") body = `${d.slice(0, 4)}00000${d[4]}`;
  else body = `${d.slice(0, 5)}0000${last}`;
  return `${ns}${body}${check}`;
}

/** Any GTIN as 14 digits (the form GS1 compares them in). */
export const gtin14 = (gtin: string) => gtin.padStart(14, "0");

// ---------- prefixes ----------

export type PrefixKind =
  | "gtin" | "restricted-geo" | "restricted-company" | "isbn" | "ismn" | "issn" | "coupon" | "refund" | "demo" | "global-office" | "reserved" | "unlisted" | "variable-measure";

export interface PrefixInfo { kind: PrefixKind; org?: string; prefix: string }

/** Where the member-organisation list below was read, and when. */
export const PREFIX_LIST_SOURCE = { url: "https://www.gs1.org/standards/id-keys/company-prefix", read: "2026-11-27" };

// GS1 Prefixes (the first three digits of a GTIN-13; a GTIN-12 reads with a leading 0) and the GS1
// member organisation each is allocated to, as GS1's public list gives them (PREFIX_LIST_SOURCE;
// names as written there). What a range is for (company prefixes, restricted circulation, coupons,
// ISBN, demonstration) is from GenSpecs §1.2.3.1, Table 1-4, and is decided in prefixInfo, not here.
// The list's own note: "Prefixes not explicitly listed above are reserved by GS1 Global Office for
// future use." A prefix says who issued the number, never where the product was made.
const FUTURE_MO = "GS1 Global Office (held for a future member organisation)";
const RANGES: [number, number, string][] = [
  [1, 19, "GS1 US"], [30, 39, "GS1 US"], [50, 59, "GS1 US (held for future use)"], [60, 139, "GS1 US"],
  [300, 379, "GS1 France"], [380, 380, "GS1 Bulgaria"], [381, 381, "GS1 Kosovo"], [383, 383, "GS1 Slovenija"], [385, 385, "GS1 Croatia"],
  [387, 387, "GS1 BIH (Bosnia-Herzegovina)"], [389, 389, "GS1 Montenegro"], [400, 440, "GS1 Germany"], [450, 459, "GS1 Japan"], [490, 499, "GS1 Japan"],
  [460, 469, "GS1 Russia"], [470, 470, "GS1 Kyrgyzstan"], [471, 471, "GS1 Chinese Taipei"], [474, 474, "GS1 Estonia"], [475, 475, "GS1 Latvia"],
  [476, 476, "GS1 Azerbaijan"], [477, 477, "GS1 Lithuania"], [478, 478, "GS1 Uzbekistan"], [479, 479, "GS1 Sri Lanka"], [480, 480, "GS1 Philippines"],
  [481, 481, "GS1 Belarus"], [482, 482, "GS1 Ukraine"], [483, 483, "GS1 Turkmenistan"], [484, 484, "GS1 Moldova"], [485, 485, "GS1 Armenia"],
  [486, 486, "GS1 Georgia"], [487, 487, "GS1 Kazakstan"], [488, 488, "GS1 Tajikistan"], [489, 489, "GS1 Hong Kong, China"], [500, 509, "GS1 UK"],
  [520, 521, "GS1 Association Greece"], [528, 528, "GS1 Lebanon"], [529, 529, "GS1 Cyprus"], [530, 530, "GS1 Albania"], [531, 531, "GS1 Macedonia"],
  [535, 535, "GS1 Malta"], [539, 539, "GS1 Ireland"], [540, 549, "GS1 Belgium & Luxembourg"], [560, 560, "GS1 Portugal"], [569, 569, "GS1 Iceland"],
  [570, 579, "GS1 Denmark"], [590, 590, "GS1 Poland"], [594, 594, "GS1 Romania"], [599, 599, "GS1 Hungary"], [600, 601, "GS1 South Africa"],
  [603, 603, "GS1 Ghana"], [604, 604, "GS1 Senegal"], [605, 605, "GS1 Uganda"], [606, 606, "GS1 Angola"], [607, 607, "GS1 Oman"], [608, 608, "GS1 Bahrain"],
  [609, 609, "GS1 Mauritius"], [610, 610, FUTURE_MO], [611, 611, "GS1 Morocco"], [613, 613, "GS1 Algeria"], [614, 614, FUTURE_MO], [615, 615, "GS1 Nigeria"],
  [616, 616, "GS1 Kenya"], [617, 617, "GS1 Cameroon"], [618, 618, "GS1 Côte d'Ivoire"], [619, 619, "GS1 Tunisia"], [620, 620, "GS1 Tanzania"],
  [621, 621, "GS1 Syria"], [622, 622, "GS1 Egypt"], [623, 623, FUTURE_MO], [624, 624, "GS1 Libya"], [625, 625, "GS1 Jordan"], [626, 626, "GS1 Iran"],
  [627, 627, "GS1 Kuwait"], [628, 628, "GS1 Saudi Arabia"], [629, 629, "GS1 Emirates"], [630, 630, "GS1 Qatar"], [631, 631, "GS1 Namibia"], [632, 632, "GS1 Rwanda"],
  [640, 649, "GS1 Finland"], [680, 681, "GS1 China"], [690, 699, "GS1 China"], [700, 709, "GS1 Norway"], [729, 729, "GS1 Israel"], [730, 739, "GS1 Sweden"],
  [740, 740, "GS1 Guatemala"], [741, 741, "GS1 El Salvador"], [742, 742, "GS1 Honduras"], [743, 743, "GS1 Nicaragua"], [744, 744, "GS1 Costa Rica"],
  [745, 745, "GS1 Panama"], [746, 746, "GS1 Republica Dominicana"], [750, 750, "GS1 Mexico"], [754, 755, "GS1 Canada"], [758, 758, FUTURE_MO], [759, 759, "GS1 Venezuela"],
  [760, 769, "GS1 Switzerland"], [770, 771, "GS1 Colombia"], [773, 773, "GS1 Uruguay"], [775, 775, "GS1 Peru"], [777, 777, "GS1 Bolivia"],
  [778, 779, "GS1 Argentina"], [780, 780, "GS1 Chile"], [784, 784, "GS1 Paraguay"], [786, 786, "GS1 Ecuador"], [789, 790, "GS1 Brasil"],
  [800, 839, "GS1 Italy"], [840, 849, "GS1 Spain"], [850, 850, "GS1 Cuba"], [858, 858, "GS1 Slovakia"], [859, 859, "GS1 Czech"],
  [860, 860, "GS1 Serbia"], [865, 865, "GS1 Mongolia"], [867, 867, "GS1 North Korea"], [868, 869, "GS1 Türkiye"], [870, 879, "GS1 Netherlands"],
  [880, 881, "GS1 South Korea"], [883, 883, "GS1 Myanmar"], [884, 884, "GS1 Cambodia"], [885, 885, "GS1 Thailand"], [887, 887, "GS1 Laos"],
  [888, 888, "GS1 Singapore"], [890, 890, "GS1 India"], [893, 893, "GS1 Vietnam"], [894, 894, FUTURE_MO], [896, 896, "GS1 Pakistan"],
  [899, 899, "GS1 Indonesia"], [900, 919, "GS1 Austria"], [930, 939, "GS1 Australia"], [940, 949, "GS1 New Zealand"], [950, 950, "GS1 Global Office"],
  [955, 955, "GS1 Malaysia"], [958, 958, "GS1 Macau, China"],
];

/**
 * What a GTIN's prefix says (GTIN-8, -12, -13 or -14; a GTIN-14 is read from its second digit).
 * The kind is from GenSpecs Table 1-4 (Table 1-5 for a GTIN-8); the member organisation from GS1's
 * public list. "unlisted": a prefix in a range Table 1-4 gives to company prefixes that the public
 * list allocates to no member organisation (140–199, 390–399…), which GS1 reserves for future use.
 */
export function prefixInfo(gtin: string): PrefixInfo {
  let g = gtin;
  if (g.length === 14) g = g.slice(1);
  if (g.length === 8) return prefix8(g);
  if (g.length === 12) g = `0${g}`;
  const p3 = g.slice(0, 3), n = Number(p3);
  const at = (kind: PrefixKind, org?: string): PrefixInfo => ({ kind, prefix: p3, ...(org ? { org } : {}) });
  // Table 1-4, in its order
  if (g.startsWith("02")) return at("variable-measure");   // 02: restricted circulation within a geographic region
  if (g.startsWith("04")) return at("restricted-company");  // 04: restricted circulation within a company
  if (g.startsWith("2")) return at("restricted-geo");       // 20–29: restricted circulation within a geographic region
  if (p3 === "951") return at("global-office", "GS1 Global Office"); // General Manager Numbers (EPC GID), no longer issued
  if (p3 === "952") return at("demo");                      // demonstrations and examples
  if (p3 === "977") return at("issn");
  if (p3 === "978" || (p3 === "979" && g[3] !== "0")) return at("isbn");
  if (p3 === "979") return at("ismn");
  if (p3 === "980") return at("refund");                    // refund receipts
  if ((n >= 981 && n <= 983) || n >= 990) return at("coupon"); // 981–983 and 99: coupon identification
  if (n >= 984 && n <= 989) return at("reserved");          // "Reserved for future use"
  // 0000000 is restricted circulation within a company; 0000001–0000099 are unused (GTIN-8 collision): content.ts reports both
  const r = RANGES.find(([a, b]) => n >= a && n <= b);
  // "Managed by GS1 Global Office for future MO": no member organisation issues from it yet
  if (r?.[2] === FUTURE_MO) return at("reserved", r[2]);
  // GS1's public list: 050–059 "GS1 US reserved for future use", no company prefix is issued from it
  if (r?.[2].endsWith("(held for future use)")) return at("reserved", r[2]);
  if (r) return at("gtin", r[2]);
  if (g.startsWith("000")) return at("gtin", "GS1 US");     // 00001–00009, 0001–0009: GS1 US
  return at("unlisted");
}

/**
 * GTIN-8 (GenSpecs Table 1-5): 000–099 and 200–299 are restricted circulation within a company,
 * 952 demonstrations, 977–999 reserved; the rest issue GTIN-8s. GS1's public list: 960, 961 and
 * 9620–9624 are GS1 UK's, 9625 and 9626 GS1 Poland's, the rest of 960–969 the Global Office's.
 */
function prefix8(g: string): PrefixInfo {
  const p3 = g.slice(0, 3), n = Number(p3), n4 = Number(g.slice(0, 4));
  if (g[0] === "0" || g[0] === "2") return { kind: "restricted-company", prefix: g[0] };
  if (p3 === "952") return { kind: "demo", prefix: p3 };
  if (n >= 977) return { kind: "reserved", prefix: p3 };
  if (n >= 960 && n <= 969) {
    const org = n4 <= 9624 ? "GS1 UK" : n4 <= 9626 ? "GS1 Poland" : "GS1 Global Office";
    return { kind: "gtin", prefix: g.slice(0, 4), org };
  }
  // GS1's public list allocates GS1 Prefixes; it doesn't list GS1-8 Prefixes beyond 960–969, so
  // an unlisted one is not taken as a fault
  const r = RANGES.find(([a, b]) => n >= a && n <= b);
  return r ? { kind: "gtin", prefix: p3, org: r[2] } : { kind: "gtin", prefix: p3 };
}

// ---------- GS1 Application Identifiers ----------

// Every AI, its format, length, character set and content checks come from GS1's table (ai.ts,
// generated from the GS1 Barcode Syntax Dictionary; GenSpecs §3.2, Table 3-1). The names below
// are only how this package words the common ones; any other AI shows the dictionary's data title.
const TITLES: Record<string, string> = {
  "00": "SSCC", "01": "GTIN", "02": "GTIN of contained items", "03": "GTIN of a made-to-order item", "10": "Batch or lot", "11": "Production date", "12": "Due date",
  "13": "Packaging date", "15": "Best before", "16": "Sell by", "17": "Expiry date", "20": "Variant", "21": "Serial number", "22": "Consumer product variant",
  "235": "Third-party serial number", "240": "Additional product ID", "241": "Customer part number", "242": "Made-to-order variation", "250": "Secondary serial number",
  "251": "Reference to source entity", "253": "GDTI", "254": "GLN extension", "255": "GCN (coupon)", "30": "Count of items", "37": "Count of trade items",
  "400": "Customer order number", "401": "GINC (consignment)", "402": "GSIN (shipment)", "403": "Routing code", "410": "Ship to GLN", "411": "Bill to GLN",
  "412": "Purchased from GLN", "413": "Ship for GLN", "414": "GLN of a location", "415": "GLN of the invoicing party", "416": "GLN of the production place",
  "417": "Party GLN", "420": "Ship to postal code", "421": "Ship to postal code with country", "422": "Country of origin", "7003": "Expiry date and time",
  "8003": "GRAI (returnable asset)", "8004": "GIAI (individual asset)", "8006": "ITIP (piece of a trade item)", "8008": "Production date and time",
  "8010": "CPID (component/part)", "8013": "GMN (model number)", "8017": "GSRN of a provider", "8018": "GSRN of a recipient", "8020": "Payment slip reference",
  "8200": "Extended packaging URL", "90": "Internal (agreed between partners)",
};
const MEASURES: Record<string, string> = {
  "310": "Net weight (kg)", "311": "Length (m)", "312": "Width (m)", "313": "Depth (m)", "314": "Area (m²)", "315": "Net volume (l)", "316": "Net volume (m³)",
  "320": "Net weight (lb)", "330": "Gross weight (kg)", "390": "Amount payable", "391": "Amount payable with currency", "392": "Price per unit", "393": "Price with currency",
};
const titleOf = (e: AiEntry) => TITLES[e.ai] ?? (e.ai.length === 4 ? MEASURES[e.ai.slice(0, 3)] : undefined) ?? (/^9[1-9]$/.test(e.ai) ? "Company internal" : e.title);
/** AIs whose fourth digit is the number of decimal places (GenSpecs §7.8.7): measures 31nn–36nn and amounts 390n–393n. */
const hasDecimals = (ai: string) => /^3[1-6]\d\d$/.test(ai) || /^39[0-3]\d$/.test(ai);

export interface AiField {
  ai: string; title: string; value: string; display: string; ok: boolean;
  /** what's wrong, in English (the UI's row text) */
  problem?: string;
  /** what's wrong, structured (gs1.ts turns it into a sentence) */
  fault?: AiProblem;
}
export interface ElementString { fields: AiField[]; problems: string[] }

const GS = "\u001d";

function problemText(p: AiProblem): string {
  switch (p.kind) {
    case "unknown": return "unknown AI";
    case "digits": return "should be digits only";
    case "charset": return `has a character outside GS1 character set ${p.cset}`;
    case "length": return `should be ${p.exact} characters`;
    case "tooLong": return `longer than ${p.max} characters`;
    case "tooShort": return `shorter than ${p.min} characters`;
    case "checkDigit": return `check digit should be ${p.expected}`;
    case "checkPair": return `check characters should be ${p.expected}`;
    case "date": return "isn't a real date";
    case "time": return "isn't a real time";
    case "content": return "isn't a value GS1 allows here";
  }
}

function shapeField(e: AiEntry, value: string, now: Date): AiField {
  const fault = checkAiValue(e, value, now);
  const ok = !fault;
  let display = value;
  if (ok && dateLinter(e)) {
    const [yy, mm, dd] = [value.slice(0, 2), value.slice(2, 4), value.slice(4, 6)];
    // GenSpecs §7.12: the century is the one that puts the year closest to today
    const year = fullYear(Number(yy), now);
    display = dd === "00" ? `${year}-${mm} (end of month)` : `${year}-${mm}-${dd}`;
  }
  if (ok && hasDecimals(e.ai)) {
    const places = Number(e.ai[3]);
    const currency = e.ai.startsWith("391") || e.ai.startsWith("393");
    const digits = currency ? value.slice(3) : value;
    const n = digits.length > places ? `${digits.slice(0, -places || undefined)}${places ? `.${digits.slice(-places)}` : ""}` : `0.${digits.padStart(places, "0")}`;
    display = (currency ? `${value.slice(0, 3)} ` : "") + n.replace(/^0+(?=\d)/, "");
  }
  return { ai: e.ai, title: titleOf(e), value, display, ok, ...(fault ? { problem: problemText(fault), fault } : {}) };
}

/**
 * A GS1 element string: raw, as a GS1 barcode carries it, or human-readable with brackets:
 * "(01)09506000134352(10)AB12". In raw data an AI with a predefined length (GenSpecs §7.8.3,
 * Table 7-6) takes exactly that many characters; any other ends at the separator (FNC1, read as
 * GS, ASCII 29) or at the end of the data (§7.8.4), so a missing separator shows as a value that
 * is too long.
 */
export function parseElementString(input: string, now = new Date()): ElementString {
  const fields: AiField[] = [];
  const problems: string[] = [];
  const s = input.trim().replace(/^\]([CdQeJ])[0-9]/, "");
  if (s.startsWith("(")) {
    const re = /\((\d{2,4})\)([^(]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      const known = aiEntry(m[1]!);
      if (!known) { problems.push(`(${m[1]}) isn't a GS1 Application Identifier`); fields.push({ ai: m[1]!, title: "Unknown", value: m[2]!, display: m[2]!, ok: false, problem: "unknown AI", fault: { kind: "unknown" } }); continue; }
      fields.push(shapeField(known, m[2]!, now));
    }
    return { fields, problems };
  }
  let i = 0;
  const raw = s.replace(/^\u001d/, "");
  while (i < raw.length) {
    const e = aiAt(raw.slice(i));
    if (!e) { problems.push(`Unreadable data from "${raw.slice(i, i + 12)}"`); break; }
    i += e.ai.length;
    let value: string;
    if (e.predefined) { value = raw.slice(i, i + e.maxLength); i += value.length; if (raw[i] === GS) i++; }
    else {
      const end = raw.indexOf(GS, i);
      value = end === -1 ? raw.slice(i) : raw.slice(i, end);
      i = end === -1 ? raw.length : end + 1;
    }
    // a predefined-length field holding a separator is a short field: cut it there
    if (e.predefined && value.includes(GS)) { const cut = value.indexOf(GS); i -= value.length - cut - 1; value = value.slice(0, cut); }
    fields.push(shapeField(e, value, now));
  }
  return { fields, problems };
}

// ---------- GS1 Digital Link ----------

// GS1 Digital Link Standard: URI Syntax, Release 1.7.0. Primary identification keys (§4.3) and
// the key qualifiers each takes in its path, in order (§4.4, §4.9), are the dictionary's "dlpkey"
// entries (ai.ts). "Convenience alphas" (gtin, lot, ser…) in place of the AI digits were deprecated
// in 1.2 and removed in 1.3; a GTIN is written as 14 digits since 1.4 (§4.1). Both are still
// recognised here so that the code is identified and the fault can be named (gs1.ts); a scanner
// built to the current standard is not expected to read them (§4.1, §6.1.1: RE1 matches digits only).
const DL_ALPHAS: Record<string, string> = {
  gtin: "01", sscc: "00", gln: "414", giai: "8004", grai: "8003", gsrn: "8018", gsrnp: "8017", gdti: "253", gcn: "255", ginc: "401", gsin: "402",
  cpid: "8010", gmn: "8013", itip: "8006", cpv: "22", lot: "10", ser: "21",
};
const isPrimary = (ai: string | undefined) => !!ai && !!aiEntry(ai)?.dlQualifiers;

export interface DigitalLink {
  host: string; fields: AiField[]; gtin: string | null; problems: string[];
  /** the path as written: the primary key and what follows it, each AI as digits */
  path: { ai: string; value: string; alpha?: string }[];
  /** the query's GS1 data attributes (numeric keys), as written */
  attributes: { ai: string; value: string }[];
  /** the GTIN as the link writes it, when that is fewer than 14 digits (not allowed since Digital Link 1.4) */
  shortGtin?: string;
}

/** A GS1 Digital Link URI (GS1 Digital Link Standard: URI Syntax 1.7.0, §4): https://host/…/01/{gtin}/10/{lot}?17=… */
export function parseDigitalLink(uri: string, now = new Date()): DigitalLink | null {
  let u: URL;
  try { u = new URL(uri.trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  let segs: string[];
  try { segs = u.pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p)); } catch { return null; }
  const aiOf = (key: string) => (/^\d{2,4}$/.test(key) ? key : DL_ALPHAS[key]);
  // the primary key is the last one in the path that leaves an even number of segments after it (§4.9, §4.11)
  const start = segs.findIndex((p, k) => isPrimary(aiOf(p)) && k + 1 < segs.length);
  if (start === -1) return null;
  const fields: AiField[] = [];
  const problems: string[] = [];
  const path: DigitalLink["path"] = [];
  const attributes: DigitalLink["attributes"] = [];
  let shortGtin: string | undefined;
  const add = (key: string, value: string) => {
    const ai = aiOf(key);
    const e = ai ? aiEntry(ai) : null;
    if (!e) { problems.push(`"${key}" isn't a GS1 Application Identifier`); return null; }
    let v = value;
    // a GTIN-8, -12 or -13 written without its leading zeros: read it, and say so
    if (e.ai === "01" && /^\d{8}$|^\d{12,13}$/.test(value)) { shortGtin = value; v = gtin14(value); }
    fields.push(shapeField(e, v, now));
    return e.ai;
  };
  for (let k = start; k + 1 < segs.length; k += 2) {
    const ai = add(segs[k]!, segs[k + 1]!);
    if (ai) path.push({ ai, value: segs[k + 1]!, ...(/^\d+$/.test(segs[k]!) ? {} : { alpha: segs[k]! }) });
  }
  for (const [k, v] of u.searchParams) if (/^\d{2,4}$/.test(k)) { const ai = add(k, v); if (ai) attributes.push({ ai, value: v }); }
  const g = fields.find((f) => f.ai === "01");
  return { host: u.host, fields, gtin: g?.ok ? g.value : null, problems, path, attributes, ...(shortGtin ? { shortGtin } : {}) };
}

// ---------- what a number is ----------

export interface Identity {
  /** "GTIN-13", "ISBN", "SSCC", "Restricted circulation number", "Web link", "Text"… */
  label: string;
  /** the number as people read it */
  value: string;
  /** "GS1 UK", or a short plain explanation */
  detail?: string;
  /** GTIN-14 key for comparing codes, when the code carries a GTIN */
  gtin?: string;
  prefix?: PrefixInfo;
  checkDigit?: { ok: boolean; expected: string };
  /** the GS1 fields, for GS1-128, GS1 DataMatrix, GS1 QR and Digital Link */
  fields?: AiField[];
  link?: string;
}

const PREFIX_WORDS: Record<PrefixKind, string> = {
  gtin: "",
  "variable-measure": "Variable-measure number (prefix 02): for items sold by weight, set by the retailer.",
  "restricted-company": "In-store number (prefix 04): only works inside the company that set it.",
  "restricted-geo": "Restricted circulation number (prefix 2): set locally for in-store or weighed items. Won't scan in other stores.",
  isbn: "Book number (Bookland prefix 978/979).",
  ismn: "Printed music number (ISMN, prefix 979 0).",
  issn: "Magazine or journal number (ISSN, prefix 977).",
  coupon: "Coupon number.",
  refund: "Refund receipt number.",
  demo: "Demonstration number (prefix 952): for samples only, never on a product.",
  "global-office": "Prefix 951: GS1 used it for EPC General Manager Numbers, not for products.",
  reserved: "GS1 reserves this prefix for future use.",
  unlisted: "This prefix isn't on GS1's list of prefixes allocated to member organisations.",
};

/** Plain words for a GTIN's prefix. */
export function prefixWords(p: PrefixInfo): string {
  if (p.kind === "gtin") return p.org ? `Issued by ${p.org}. The prefix shows who issued the number, not where it was made.` : "";
  return PREFIX_WORDS[p.kind];
}

function gtinIdentity(digits: string, label: string): Identity {
  const ok = gs1Valid(digits);
  const prefix = prefixInfo(digits);
  const id: Identity = {
    label, value: digits, gtin: gtin14(digits), prefix,
    checkDigit: { ok, expected: String(gs1CheckDigit(digits.slice(0, -1))) },
  };
  if (prefix.kind === "isbn" && digits.length === 13) {
    id.label = "ISBN";
    id.value = digits;
    if (digits.startsWith("978")) id.detail = `ISBN-10 ${digits.slice(3, 12)}${isbn10CheckChar(digits.slice(3, 12))}`;
  } else if (prefix.kind === "issn" && digits.length === 13) {
    id.label = "ISSN";
    const issn = digits.slice(3, 10);
    id.detail = `ISSN ${issn.slice(0, 4)}-${issn.slice(4)}${issnCheckChar(issn)}, issue ${digits.slice(10, 12)}`;
  } else if (prefix.kind === "restricted-geo" || prefix.kind === "restricted-company" || prefix.kind === "variable-measure") {
    id.label = "Restricted circulation number";
  }
  if (!id.detail) id.detail = prefixWords(prefix) || undefined;
  if (!id.detail) delete id.detail;
  return id;
}

/** GS1 symbology identifiers that mean "this carries GS1 element strings" (ISO/IEC 15424). */
export const isGs1Identifier = (sid: string) => /^\](C1|d2|Q3|e0|J1)$/.test(sid);

/** What a decoded code carries. `format` is the ZXing format name ("EAN13", "QRCode", …). */
export function identify(format: string, text: string, gs1 = false): Identity {
  const t = text.trim();
  if (format === "EAN13" && /^\d{13}$/.test(t)) return gtinIdentity(t, "GTIN-13");
  if (format === "UPCA" && /^\d{12,13}$/.test(t)) return gtinIdentity(t.slice(-12), "GTIN-12");
  if (format === "EAN8" && /^\d{8}$/.test(t)) return gtinIdentity(t, "GTIN-8");
  if (format === "UPCE" && /^\d{6,8}$/.test(t)) {
    const a = upceToUpca(t.length === 8 ? t : `0${t.padStart(7, "0")}`);
    if (a) { const id = gtinIdentity(a, "GTIN-12"); id.value = `${t} (UPC-A ${a})`; return id; }
  }
  if ((format === "ITF14" || format === "ITF") && /^\d{14}$/.test(t)) {
    const id = gtinIdentity(t, "GTIN-14");
    const ind = t[0]!;
    id.detail = [ind === "9" ? "Indicator 9: a variable-measure case." : ind === "0" ? "" : `Indicator ${ind}: a case or pack of the item.`, prefixWords(id.prefix!)].filter(Boolean).join(" ");
    return id;
  }
  // GS1 DataBar always carries GS1 data; Omnidirectional and Limited read as the bare GTIN-14
  if (format.startsWith("DataBar")) { gs1 = true; if (/^\d{14}$/.test(t)) return identify(format, `01${t}`, true); }
  if (gs1) {
    const es = parseElementString(t);
    const g = es.fields.find((f) => f.ai === "01");
    const sscc = es.fields.find((f) => f.ai === "00");
    const head = g ?? sscc ?? es.fields[0];
    const id: Identity = { label: g ? "GTIN with GS1 data" : sscc ? "SSCC (pallet or case label)" : "GS1 data", value: head?.value ?? t, fields: es.fields };
    if (g && /^\d{14}$/.test(g.value)) {
      id.gtin = g.value;
      id.prefix = prefixInfo(g.value);
      id.checkDigit = { ok: gs1Valid(g.value), expected: String(gs1CheckDigit(g.value.slice(0, -1))) };
      const w = prefixWords(id.prefix);
      if (w) id.detail = w;
    } else if (sscc && /^\d{18}$/.test(sscc.value)) {
      id.prefix = prefixInfo(sscc.value.slice(1, 14));
      id.checkDigit = { ok: gs1Valid(sscc.value), expected: String(gs1CheckDigit(sscc.value.slice(0, -1))) };
      const w = prefixWords(id.prefix);
      if (w) id.detail = w;
    }
    return id;
  }
  const dl = parseDigitalLink(t);
  if (dl) {
    const id: Identity = { label: "GS1 Digital Link", value: dl.gtin ? dl.gtin.replace(/^0(?=\d{13}$)/, "") : t, link: t, fields: dl.fields, detail: dl.gtin ? `GTIN on ${dl.host}` : dl.host };
    if (dl.gtin) { id.gtin = dl.gtin; id.prefix = prefixInfo(dl.gtin); }
    const g = dl.fields.find((f) => f.ai === "01");
    if (g && /^\d{14}$/.test(g.value)) id.checkDigit = { ok: g.ok, expected: String(gs1CheckDigit(g.value.slice(0, -1))) };
    return id;
  }
  if (/^https?:\/\/\S+$/i.test(t)) return { label: "Web link", value: t, link: t };
  if (/^(mailto:|tel:|sms:|wifi:|BEGIN:VCARD|geo:)/i.test(t)) return { label: t.slice(0, 5).toUpperCase().startsWith("BEGIN") ? "Contact card" : "Action", value: t };
  return { label: "Text", value: t };
}

// ---------- the "type a number" mode ----------

export interface NumberCheck {
  /** valid: complete and right; wrong: check digit wrong; completed: we added the check digit; unknown: not a number we know */
  status: "valid" | "wrong" | "completed" | "unknown";
  identity?: Identity;
  /** the number with the right check digit */
  full?: string;
  /** what else the digits could be */
  also?: string[];
  message: string;
}

/** Validates a typed number, or completes it when the check digit is missing. */
export function checkNumber(input: string): NumberCheck {
  const raw = input.trim();
  if (!raw) return { status: "unknown", message: "" };
  if (/^https?:\/\//i.test(raw)) {
    const dl = parseDigitalLink(raw);
    if (!dl) return { status: "unknown", message: "That link isn't a GS1 Digital Link (no /01/ and a GTIN in the path)." };
    const id = identify("QRCode", raw);
    const bad = dl.fields.filter((f) => !f.ok);
    return { status: bad.length ? "wrong" : "valid", identity: id, message: bad.length ? bad.map((f) => `${f.title} ${f.problem}`).join("; ") : "A well-formed GS1 Digital Link." };
  }
  if (raw.startsWith("(")) {
    const id = identify("Code128", raw, true);
    const bad = (id.fields ?? []).filter((f) => !f.ok);
    return { status: bad.length ? "wrong" : "valid", identity: id, message: bad.length ? bad.map((f) => `(${f.ai}) ${f.title} ${f.problem}`).join("; ") : "Well-formed GS1 data." };
  }
  if (/^\d{4}-\d{3}[\dXx]$/.test(raw)) return issn(raw.replace("-", "").toUpperCase());
  const s = raw.replace(/[\s-]/g, "").toUpperCase();
  if (/^\d{9}X$/.test(s)) return isbn10(s);
  if (!digitsOnly(s)) return { status: "unknown", message: "Type the digits only (spaces and dashes are fine)." };
  const complete = (body: string, label: string): NumberCheck => {
    const full = body + gs1CheckDigit(body);
    const id = label === "SSCC" ? ssccIdentity(full) : gtinIdentity(full, label);
    return { status: "completed", identity: id, full, message: `The check digit is ${full.at(-1)}.` };
  };
  const validate = (full: string, label: string, also: string[] = []): NumberCheck => {
    const id = label === "SSCC" ? ssccIdentity(full) : gtinIdentity(full, label);
    const ok = id.checkDigit!.ok;
    return {
      status: ok ? "valid" : "wrong", identity: id, full: ok ? full : full.slice(0, -1) + id.checkDigit!.expected,
      ...(also.length ? { also } : {}),
      message: ok ? "The check digit is right." : `The check digit should be ${id.checkDigit!.expected}, not ${full.at(-1)}.`,
    };
  };
  switch (s.length) {
    case 7: return complete(s, "GTIN-8");
    case 8: {
      const g = validate(s, "GTIN-8");
      if (g.status === "valid") return g;
      const i = issn(s);
      return i.status === "valid" ? i : g;
    }
    case 10: return isbn10(s);
    case 11: return complete(s, "GTIN-12");
    case 12: {
      const v = validate(s, "GTIN-12");
      if (v.status === "valid") return v;
      // not a valid UPC-A: most likely an EAN-13 without its check digit
      const c = complete(s, "GTIN-13");
      return { ...c, also: [`If it's a full UPC-A, its check digit is wrong: it should be ${v.identity!.checkDigit!.expected} (${v.full})`] };
    }
    case 13: {
      const v = validate(s, "GTIN-13");
      if (v.status === "valid") return v;
      const c = complete(s, "GTIN-14");
      return { ...v, also: [`As the first 13 digits of a GTIN-14, the check digit is ${c.full!.at(-1)}: ${c.full}`] };
    }
    case 14: return validate(s, "GTIN-14");
    case 17: return complete(s, "SSCC");
    case 18: return validate(s, "SSCC");
    default: return { status: "unknown", message: "GTINs have 8, 12, 13 or 14 digits, SSCCs 18, ISBNs 10 or 13. Leave off the last digit to have it worked out." };
  }
}

function ssccIdentity(full: string): Identity {
  const prefix = prefixInfo(full.slice(1, 14));
  return { label: "SSCC", value: full, prefix, checkDigit: { ok: gs1Valid(full), expected: String(gs1CheckDigit(full.slice(0, -1))) }, ...(prefixWords(prefix) ? { detail: prefixWords(prefix) } : {}) };
}
function isbn10(s: string): NumberCheck {
  const expected = isbn10CheckChar(s.slice(0, 9));
  const ok = expected === s[9];
  const fixed = s.slice(0, 9) + expected;
  const id: Identity = { label: "ISBN-10", value: s, checkDigit: { ok, expected }, detail: `As a barcode (EAN-13): ${isbn10To13(fixed)}` };
  return { status: ok ? "valid" : "wrong", identity: id, full: fixed, message: ok ? "The check digit is right." : `The check digit should be ${expected}, not ${s[9]}.` };
}
function issn(s: string): NumberCheck {
  const expected = issnCheckChar(s.slice(0, 7));
  const ok = expected === s[7];
  const ean = `977${s.slice(0, 7)}00`;
  const id: Identity = { label: "ISSN", value: `${s.slice(0, 4)}-${s.slice(4)}`, checkDigit: { ok, expected }, detail: `As a barcode (EAN-13, issue 00): ${ean}${gs1CheckDigit(ean)}` };
  return { status: ok ? "valid" : "wrong", identity: id, full: s.slice(0, 7) + expected, message: ok ? "The check digit is right." : `The check digit should be ${expected}, not ${s[7]}.` };
}

// ---------- sizes and quiet zones ----------

export interface SymbolSpec {
  id: string;
  name: string;
  matrix: boolean;
  /** modules from the first bar to the last (linear, when fixed) */
  modules?: number;
  /** minimum quiet zone in X; matrix codes: every side */
  quiet: { left: number; right: number };
  /** X-dimension in mm and the scanning environment the range is for */
  x?: { min: number; nominal?: number; max: number; context: string };
  /** bar height in mm at the nominal X (scales with X), a fixed minimum in mm, or a number of modules */
  barHeight?: { atNominal: number } | { min: number } | { modules: number };
  /** wide-to-narrow ratio range (ITF-14) */
  ratio?: [number, number];
}

// The symbol specification tables this package applies (GenSpecs §5.12.3). It can't know the
// application, so it takes the commonest one for each symbology: a retail pack (table 1 and its two
// addenda) for EAN/UPC, GS1 DataBar and the 2D codes, a carton (table 2) for ITF-14 and GS1-128.
//
// EAN/UPC: §5.2 and Table 5-44 (table 1, trade items scanned at general retail POS):
// X 0.264–0.660 mm, 0.330 mm target (the "80–200%" of §5.12.2.2). Data bars 22.85 mm at the
// target X (EAN-8 18.23 mm), scaling with X. Quiet zones (§5.2.3.4, Table 5-11): EAN-13 11X / 7X,
// EAN-8 7X / 7X, UPC-A 9X / 9X, UPC-E 9X / 7X.
const EAN_X = { min: 0.264, nominal: 0.33, max: 0.66, context: "retail tills" };
// ITF-14 and GS1-128: Table 5-47 (table 2, general distribution): X 0.495–1.016 mm, bars at least
// 31.75 mm, quiet zones 10X. ITF-14 wide:narrow 2.25 to 3 (Table 5-47 note *, §5.3.6).
const DIST_X = { min: 0.495, max: 1.016, context: "cartons and pallets" };
// 2D codes on a retail pack. Table 5-46 (table 1 addendum 2): GS1 DataMatrix, and Data Matrix or
// QR Code carrying a GS1 Digital Link URI, X 0.396–0.990 mm, 0.495 mm target. Table 5-45 (table 1
// addendum 1, a 2D code carrying AI 8200): GS1 DataMatrix and GS1 QR Code, X 0.396–0.743 mm. GS1 QR
// Code is in Table 5-45 only. Quiet zones in both: QR 4X, Data Matrix 1X, on all four sides.
const POS_2D_X = { min: 0.396, nominal: 0.495, max: 0.99, context: "retail packs" };
const POS_2D_8200_X = { min: 0.396, nominal: 0.495, max: 0.743, context: "retail packs" };
// GS1 DataBar at retail POS, Table 5-44: X 0.264–0.660 mm; minimum height at the 0.330 mm target
// 15.19 mm for Omnidirectional, 11.23 mm for Expanded.
const DATABAR_OMNI_MM = 15.19, DATABAR_EXPANDED_MM = 11.23;

export const SPECS: Record<string, SymbolSpec> = {
  ean13: { id: "ean13", name: "EAN-13", matrix: false, modules: 95, quiet: { left: 11, right: 7 }, x: EAN_X, barHeight: { atNominal: 22.85 } },
  ean8: { id: "ean8", name: "EAN-8", matrix: false, modules: 67, quiet: { left: 7, right: 7 }, x: EAN_X, barHeight: { atNominal: 18.23 } },
  upca: { id: "upca", name: "UPC-A", matrix: false, modules: 95, quiet: { left: 9, right: 9 }, x: EAN_X, barHeight: { atNominal: 22.85 } },
  upce: { id: "upce", name: "UPC-E", matrix: false, modules: 51, quiet: { left: 9, right: 7 }, x: EAN_X, barHeight: { atNominal: 22.85 } },
  itf14: { id: "itf14", name: "ITF-14", matrix: false, quiet: { left: 10, right: 10 }, x: DIST_X, barHeight: { min: 31.75 }, ratio: [2.25, 3] },
  gs1_128: { id: "gs1_128", name: "GS1-128", matrix: false, quiet: { left: 10, right: 10 }, x: DIST_X, barHeight: { min: 31.75 } },
  // Not GS1: quiet zones from the symbology standards (ISO/IEC 15417 Code 128, ISO/IEC 16388
  // Code 39, ISO/IEC 16390 ITF: 10X; clause numbers not verified, the standards are not public).
  code128: { id: "code128", name: "Code 128", matrix: false, quiet: { left: 10, right: 10 } },
  code39: { id: "code39", name: "Code 39", matrix: false, quiet: { left: 10, right: 10 } },
  itf: { id: "itf", name: "ITF", matrix: false, quiet: { left: 10, right: 10 } },
  qr: { id: "qr", name: "QR code", matrix: true, quiet: { left: 4, right: 4 } },
  // GS1 QR Code (FNC1 mode): Table 5-45
  qr_gs1: { id: "qr_gs1", name: "GS1 QR code", matrix: true, quiet: { left: 4, right: 4 }, x: POS_2D_8200_X },
  // QR Code carrying a GS1 Digital Link URI: Table 5-46
  qr_dl: { id: "qr_dl", name: "QR code", matrix: true, quiet: { left: 4, right: 4 }, x: POS_2D_X },
  datamatrix: { id: "datamatrix", name: "Data Matrix", matrix: true, quiet: { left: 1, right: 1 } },
  // GS1 DataMatrix: Table 5-46; when it carries AI (8200), Table 5-45. A Data Matrix with a Digital Link URI: Table 5-46.
  datamatrix_gs1: { id: "datamatrix_gs1", name: "GS1 DataMatrix", matrix: true, quiet: { left: 1, right: 1 }, x: POS_2D_X },
  datamatrix_gs1_8200: { id: "datamatrix_gs1_8200", name: "GS1 DataMatrix", matrix: true, quiet: { left: 1, right: 1 }, x: POS_2D_8200_X },
  datamatrix_dl: { id: "datamatrix_dl", name: "Data Matrix", matrix: true, quiet: { left: 1, right: 1 }, x: POS_2D_X },
  // PDF417: quiet zone 2X on every side (ISO/IEC 15438; clause not verified). Drawn in rows of bars: its width in modules is read from each row's start pattern (measure.ts rowSymbolModules).
  pdf417: { id: "pdf417", name: "PDF417", matrix: true, quiet: { left: 2, right: 2 } },
  // GS1 DataBar (GenSpecs §5.5; ISO/IEC 24724), Table 5-44. Omnidirectional is 33X high as a
  // symbology (§5.5.2.1.1) and 46X at retail POS (Table 5-44 note ****: "an over square aspect ratio
  // SHALL be used… (46X or 95X)"; 15.19 mm at the 0.330 mm target). Expanded is 34X (§5.5.2.3.1;
  // 11.23 mm at target). "Quiet Zone: None" in the table: the guard patterns end in a 1X space.
  // The row heights of the stacked forms (69X/95X, 71X) aren't measured.
  databar: { id: "databar", name: "GS1 DataBar", matrix: false, quiet: { left: 1, right: 1 }, x: EAN_X, barHeight: { atNominal: DATABAR_OMNI_MM } },
  databar_expanded: { id: "databar_expanded", name: "GS1 DataBar Expanded", matrix: false, quiet: { left: 1, right: 1 }, x: EAN_X, barHeight: { atNominal: DATABAR_EXPANDED_MM } },
  // GS1 DataBar Limited (§5.5.2.2): not for omnidirectional POS scanners and absent from table 1,
  // so no X range is applied. Its height is 10X as a symbology (§5.5.2.2: "79X wide… by 10X high").
  databar_limited: { id: "databar_limited", name: "GS1 DataBar Limited", matrix: false, quiet: { left: 1, right: 1 }, barHeight: { modules: 10 } },
};

/** The rules that apply to a code, from its ZXing format and content. */
export function specFor(format: string, gs1: boolean, identity?: Identity): SymbolSpec | null {
  const link = identity?.label === "GS1 Digital Link";
  switch (format) {
    case "EAN13": return SPECS.ean13!;
    case "EAN8": return SPECS.ean8!;
    case "UPCA": return SPECS.upca!;
    case "UPCE": return SPECS.upce!;
    case "ITF14": return SPECS.itf14!;
    case "ITF": return identity?.label === "GTIN-14" ? SPECS.itf14! : SPECS.itf!;
    case "Code128": return gs1 ? SPECS.gs1_128! : SPECS.code128!;
    case "Code39": case "Code39Std": case "Code39Ext": return SPECS.code39!;
    case "QRCode": case "QRCodeModel2": return gs1 ? SPECS.qr_gs1! : link ? SPECS.qr_dl! : SPECS.qr!;
    case "DataMatrix": return gs1 ? (identity?.fields?.some((f) => f.ai === "8200") ? SPECS.datamatrix_gs1_8200! : SPECS.datamatrix_gs1!) : link ? SPECS.datamatrix_dl! : SPECS.datamatrix!;
    case "PDF417": case "CompactPDF417": return SPECS.pdf417!;
    case "DataBar": return SPECS.databar!;
    case "DataBarExpanded": return SPECS.databar_expanded!;
    case "DataBarLimited": return SPECS.databar_limited!;
    default: return null;
  }
}

/**
 * A 14-digit ITF: an ITF-14 (GenSpecs §5.3), whatever the decoder calls it. A wrong check digit is
 * reported by the check digit rule; the symbol is still measured and graded as the ITF-14 it is meant
 * to be (its own aperture and quiet zones), not as a plain ITF.
 */
export const isItf14 = (format: string, text: string) => (format === "ITF" || format === "ITF14") && /^\d{14}$/.test(text.trim());

/** A code's name as people say it. */
export function formatName(format: string, gs1 = false, text = ""): string {
  if (isItf14(format, text)) return "ITF-14";
  const names: Record<string, string> = {
    EAN13: "EAN-13", EAN8: "EAN-8", UPCA: "UPC-A", UPCE: "UPC-E", ITF14: "ITF-14", ITF: "ITF", Code128: gs1 ? "GS1-128" : "Code 128",
    Code39: "Code 39", Code39Std: "Code 39", Code39Ext: "Code 39", Code93: "Code 93", Codabar: "Codabar", QRCode: gs1 ? "GS1 QR code" : "QR code",
    MicroQRCode: "Micro QR", RMQRCode: "rMQR", DataMatrix: gs1 ? "GS1 DataMatrix" : "Data Matrix", PDF417: "PDF417", CompactPDF417: "PDF417",
    MicroPDF417: "MicroPDF417", Aztec: "Aztec", AztecCode: "Aztec", MaxiCode: "MaxiCode",
  };
  if (format.startsWith("DataBar")) return "GS1 DataBar";
  return names[format] ?? format;
}

// ---------- colour ----------

const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]: number[]) => 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);

export interface ContrastEstimate {
  /** symbol contrast under red light, 0–1 (bars against spaces; scanners light the code with ~660 nm red) */
  sc: number;
  /** bars reflect red light (red, orange, yellow, magenta-ish bars) */
  redBars: boolean;
  /** spaces are dark: a dark background */
  darkSpaces: boolean;
  /** bars lighter than spaces */
  reversed: boolean;
}

/**
 * Estimated contrast from the drawn colours (sRGB 0–255). Laser scanners and most imagers see the
 * red channel only, so the red component's reflectance stands in for the 660 nm reflectance
 * ISO/IEC 15416 measures. ISO/IEC 15416 symbol contrast grades: A ≥ 70%, B ≥ 55%, C ≥ 40%, D ≥ 20%.
 */
export function estimateContrast(bar: [number, number, number], space: [number, number, number]): ContrastEstimate {
  const rb = lin(bar[0]), rs = lin(space[0]);
  return {
    sc: Math.max(0, rs - rb),
    redBars: rb > 0.3 && luminance(bar) < 0.5,
    darkSpaces: luminance(space) < 0.3 || rs < 0.3,
    reversed: luminance(bar) > luminance(space),
  };
}

// ---------- the verdict per code ----------

export type Verdict = "ok" | "check" | "fail";
export const VERDICT_WORDS: Record<Verdict, string> = { ok: "Looks right", check: "Check this", fail: "Will likely fail" };

/** What the page measured about one code (any field may be unknown). */
export interface CodeMeasure {
  format: string;
  text: string;
  gs1: boolean;
  /** ZXing found the code but couldn't read it (e.g. "ChecksumError") */
  error?: string;
  inverted?: boolean;
  addOn?: string;
  /** physical size is known (vector PDF, or an image with a resolution) */
  sized: boolean;
  /** X-dimension in mm */
  xMm?: number | null;
  /** whole symbol, bar to bar (linear) or edge to edge (2D), in mm */
  widthMm?: number | null;
  heightMm?: number | null;
  /** typical bar height in mm (linear) */
  barHeightMm?: number | null;
  /** ITF wide:narrow ratio */
  ratio?: number | null;
  /** clear space measured in X; `null` unknown; `edge` the measurement stopped at the page edge */
  quiet?: { left: number | null; right: number | null; top?: number | null; bottom?: number | null; edge?: ("left" | "right" | "top" | "bottom")[] };
  colour?: { bar: [number, number, number]; space: [number, number, number] } | null;
}

/** The bar height a symbol needs at this X, in mm; null when GS1 sets none. */
export function barHeightNeeded(spec: SymbolSpec | null, xMm: number): number | null {
  const b = spec?.barHeight;
  if (!b) return null;
  if ("atNominal" in b) return b.atNominal * (xMm / (spec.x?.nominal ?? 0.33));
  return "modules" in b ? b.modules * xMm : b.min;
}

/** Measuring the wide-to-narrow ratio off a render is good to about 0.02; inside that, a ratio at the limit passes. */
export const RATIO_TOLERANCE = 0.02;

export interface Row { label: string; value: string; state: Verdict | "info"; note?: string }

export interface CodeAssessment {
  verdict: Verdict;
  name: string;
  identity: Identity;
  spec: SymbolSpec | null;
  rows: Row[];
  /** the single most important line, for the summary */
  headline: string;
}

const mm = (v: number, d = 2) => `${v.toFixed(d)} mm`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function assessCode(m: CodeMeasure): CodeAssessment {
  const identity = identify(m.format, m.text, m.gs1);
  const spec = specFor(m.format, m.gs1, identity);
  const name = formatName(m.format, m.gs1, m.text);
  const rows: Row[] = [];
  const issues: { state: Verdict; line: string }[] = [];
  const flag = (state: Verdict, line: string) => { if (state !== "ok") issues.push({ state, line }); };

  // read and check digit
  if (m.error) {
    const checksum = /checksum/i.test(m.error);
    rows.push({ label: "Reads", value: checksum ? "Check digit is wrong" : "Couldn't be read", state: "fail", note: checksum ? "A scanner rejects it. Regenerate the barcode from the right number." : "The code was found but not decoded. Check size, contrast and print quality." });
    flag("fail", checksum ? "Check digit is wrong" : "Can't be read");
  } else if (identity.checkDigit) {
    const ok = identity.checkDigit.ok;
    rows.push({ label: "Check digit", value: ok ? "Right" : `Should be ${identity.checkDigit.expected}`, state: ok ? "ok" : "fail" });
    flag(ok ? "ok" : "fail", "Check digit is wrong");
  }

  // what it is
  rows.push({ label: identity.label, value: identity.value.length > 120 ? `${identity.value.slice(0, 117)}…` : identity.value, state: "info", ...(identity.detail ? { note: identity.detail } : {}) });
  if (identity.prefix && identity.prefix.kind === "demo") flag("check", "Demonstration number");
  if (identity.prefix && (identity.prefix.kind === "reserved" || identity.prefix.kind === "unlisted")) flag("check", "Prefix isn't allocated by GS1");
  if (identity.prefix?.kind === "restricted-geo" || identity.prefix?.kind === "restricted-company" || identity.prefix?.kind === "variable-measure") {
    rows.push({ label: "Where it scans", value: "Only in the store or company that set it", state: "info" });
  }
  for (const f of identity.fields ?? []) {
    if ((f.ai === "01" || f.ai === "00") && f.ok && identity.value.endsWith(f.value.replace(/^0(?=\d{13}$)/, ""))) continue;
    rows.push({ label: f.title, value: f.ok ? f.display : `${f.value} (${f.problem})`, state: f.ok ? "info" : "fail" });
    if (!f.ok) flag("fail", `${f.title} ${f.problem}`);
  }
  if (m.addOn) rows.push({ label: "Add-on", value: m.addOn, state: "info", note: m.addOn.length === 5 ? "A 5-digit add-on, usually the price on books." : "A 2-digit add-on, usually the issue number." });
  if (identity.link) {
    rows.push({ label: "Opens", value: identity.link, state: "info", note: "Open it on your phone to confirm it lands on the right page. The link isn't fetched from here." });
  }

  // size
  if (!m.sized) {
    rows.push({ label: "Size", value: "Unknown", state: "info", note: "The file has no print size. Check a PDF of the artwork to measure it." });
  } else if (m.xMm) {
    const x = m.xMm;
    const range = spec?.x;
    const size = m.widthMm && m.heightMm ? ` · ${m.widthMm.toFixed(1)} × ${m.heightMm.toFixed(1)} mm` : "";
    if (range) {
      const tol = 0.005; // measuring from a render: half a hundredth of a millimetre
      const state: Verdict = x < range.min - tol || x > range.max + tol ? (x < range.min * 0.9 || x > range.max * 1.1 ? "fail" : "check") : "ok";
      const mag = range.nominal ? ` (${Math.round((x / range.nominal) * 100)}%)` : "";
      const rangeText = range.nominal && !spec!.matrix
        ? `${Math.round((range.min / range.nominal) * 100)}–${Math.round((range.max / range.nominal) * 100)}% (X ${range.min}–${range.max} mm) for ${range.context}`
        : `X ${range.min}–${range.max} mm for ${range.context}`;
      rows.push({ label: "Size", value: `X ${x.toFixed(3)} mm${mag}${size}`, state, note: `GS1 allows ${rangeText}.` });
      flag(state, x < range.min ? `Too small (${range.nominal ? `${Math.round((x / range.nominal) * 100)}%` : mm(x, 3)})` : `Too big (${range.nominal ? `${Math.round((x / range.nominal) * 100)}%` : mm(x, 3)})`);
    } else {
      rows.push({ label: "Size", value: `X ${x.toFixed(3)} mm${size}`, state: "info" });
    }
    // bar height
    if (spec?.barHeight && m.barHeightMm) {
      const need = barHeightNeeded(spec, x)!;
      const h = m.barHeightMm;
      const state: Verdict = h >= need * 0.95 ? "ok" : h >= need * 0.5 ? "check" : "fail";
      rows.push({ label: "Bar height", value: mm(h, 1), state, note: state === "ok" ? `At least ${mm(need, 1)} at this size.` : `Should be ${mm(need, 1)} at this size. Shortened (truncated) bars can't be read at an angle.` });
      flag(state, `Bars cut short (${Math.round((h / need) * 100)}% height)`);
    }
    if (spec?.ratio && m.ratio) {
      const [a, b] = spec.ratio;
      const state: Verdict = m.ratio >= a - RATIO_TOLERANCE && m.ratio <= b + RATIO_TOLERANCE ? "ok" : "fail";
      rows.push({ label: "Wide to narrow", value: `${m.ratio.toFixed(2)} : 1`, state, note: `ITF-14 needs ${a}–${b} : 1.` });
      flag(state, "Wide-to-narrow ratio out of range");
    }
  }

  // quiet zones
  if (spec && m.quiet) {
    const sides: ["left" | "right" | "top" | "bottom", number][] = spec.matrix
      ? [["left", spec.quiet.left], ["right", spec.quiet.left], ["top", spec.quiet.left], ["bottom", spec.quiet.left]]
      : [["left", spec.quiet.left], ["right", spec.quiet.right]];
    let worst: Verdict = "ok";
    const parts: string[] = [];
    const short: string[] = [];
    for (const [side, need] of sides) {
      const got = m.quiet[side];
      if (got == null) continue;
      // half a module of measuring tolerance
      const state: Verdict = got >= need - 0.5 ? "ok" : got >= need / 2 ? "check" : "fail";
      if (state === "fail" || (state === "check" && worst === "ok")) worst = state;
      const shown = got >= need + 3.5 ? `${need}X+` : `${Math.max(0, got).toFixed(1)}X`;
      parts.push(spec.matrix ? `${side} ${shown}` : `${side} ${shown}`);
      if (state !== "ok") short.push(`${side} ${Math.max(0, got).toFixed(1)}X of ${need}X${m.quiet.edge?.includes(side) ? " (runs off the page)" : ""}`);
    }
    if (parts.length) {
      const need = spec.matrix ? `${spec.quiet.left}X all round` : `${spec.quiet.left}X left, ${spec.quiet.right}X right`;
      rows.push({ label: "Quiet zone", value: parts.join(" · "), state: worst, note: worst === "ok" ? `Needs ${need} of clear space.` : `Needs ${need} of clear space. Short: ${short.join("; ")}. Move nearby artwork, text or the edge away.` });
      flag(worst, `Quiet zone too small (${short[0]?.replace(/ \(.*\)$/, "") ?? ""})`);
    }
  }

  // colour
  const linearCode = !spec?.matrix && !/QR|DataMatrix|PDF417|Aztec/.test(m.format);
  if (m.inverted && !m.colour) {
    const state: Verdict = linearCode ? "fail" : "check";
    rows.push({ label: "Colour", value: "Reversed (light on dark)", state, note: linearCode ? "Light bars on a dark background. Retail scanners don't read reversed barcodes." : "Light modules on a dark background. Some phone cameras and most retail scanners won't read it." });
    flag(state, "Reversed colours");
  }
  if (m.colour) {
    const c = estimateContrast(m.colour.bar, m.colour.space);
    const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
    const linear = linearCode;
    let state: Verdict = "ok";
    let note = `Bars ${hex(m.colour.bar)} on ${hex(m.colour.space)}. Scanners see in red light; black bars on white are safest.`;
    if (m.inverted || c.reversed) {
      state = linear ? "fail" : "check";
      note = linear ? "Light bars on a dark background. Retail scanners don't read reversed barcodes." : "Light modules on a dark background. Some phone cameras won't read it.";
    } else if (c.redBars) { state = "fail"; note = "The bars are a warm colour (red, orange, yellow or similar). Scanners use red light, so these bars disappear. Use black, dark blue or dark green."; }
    else if (c.darkSpaces) { state = "fail"; note = "The background is too dark. Put the code on white or a light colour that doesn't contain black."; }
    else if (c.sc < 0.4) { state = "fail"; note = `Too little contrast in red light (about ${pct(c.sc)}). Darken the bars or lighten the background.`; }
    else if (c.sc < 0.55) { state = "check"; note = `Low contrast in red light (about ${pct(c.sc)}). Darken the bars or lighten the background.`; }
    rows.push({ label: "Colour", value: state === "ok" ? `Good contrast (about ${pct(c.sc)})` : state === "fail" ? "Too little contrast" : "Low contrast", state, note: `${note} Estimated from the screen colours.` });
    flag(state, m.inverted || c.reversed ? "Reversed colours" : c.redBars ? "Bars are a colour scanners can't see" : c.darkSpaces ? "Background too dark" : "Low contrast");
  }

  const verdict: Verdict = issues.some((i) => i.state === "fail") ? "fail" : issues.length ? "check" : "ok";
  const headline = issues.sort((a, b) => (a.state === b.state ? 0 : a.state === "fail" ? -1 : 1))[0]?.line ?? VERDICT_WORDS.ok;
  return { verdict, name, identity, spec, rows, headline };
}

// ---------- across the file ----------

export interface Placed { page: number; assessment: CodeAssessment }
export interface SetFinding { state: Verdict | "info"; title: string; detail: string; pages: number[] }

/** Duplicates and mismatches across the codes found in one file. */
export function assessSet(codes: Placed[]): SetFinding[] {
  const out: SetFinding[] = [];
  const byPage = new Map<number, Placed[]>();
  // a code that can't be read, or reads a wrong check digit, is reported on its own
  codes = codes.filter((c) => c.assessment.identity.checkDigit?.ok !== false && !c.assessment.rows.some((r) => r.label === "Reads"));
  for (const c of codes) byPage.set(c.page, [...(byPage.get(c.page) ?? []), c]);
  const plain = (g: string) => g.replace(/^0+(?=\d{8})/, "");
  // consumer barcodes on one page: one pack, one GTIN (a case code's GTIN-14 is allowed beside it)
  for (const [page, list] of byPage) {
    const retail = new Set(list.filter((c) => ["EAN13", "UPCA", "EAN8", "UPCE"].some((f) => c.assessment.spec?.id === f.toLowerCase()) && c.assessment.identity.gtin).map((c) => c.assessment.identity.gtin!));
    if (retail.size > 1) out.push({ state: "check", title: `${retail.size} different GTINs on one page`, detail: `${[...retail].map(plain).join(", ")}. A pack should carry one retail GTIN; a second one makes tills ring up the wrong product.`, pages: [page] });
    const dl = list.filter((c) => c.assessment.identity.label === "GS1 Digital Link" && c.assessment.identity.gtin);
    for (const d of dl) {
      if (retail.size && !retail.has(d.assessment.identity.gtin!)) out.push({ state: "check", title: "QR code and barcode carry different GTINs", detail: `The QR code's GTIN is ${plain(d.assessment.identity.gtin!)}; the barcode's is ${[...retail].map(plain).join(", ")}. They should match during the move to 2D.`, pages: [page] });
    }
  }
  const pagesOf = new Map<string, Set<number>>();
  for (const c of codes) if (c.assessment.identity.gtin) {
    const g = c.assessment.identity.gtin;
    pagesOf.set(g, (pagesOf.get(g) ?? new Set()).add(c.page));
  }
  if (pagesOf.size > 1 && byPage.size > 1) {
    out.push({ state: "info", title: `${pagesOf.size} different GTINs in the file`, detail: [...pagesOf].map(([g, p]) => `${plain(g)} on p. ${[...p].join(", ")}`).join("; ") + ". Fine for a range of products; check each sits on the right pack.", pages: [...new Set(codes.map((c) => c.page))] });
  }
  return out;
}

export interface Overall { verdict: Verdict | "none"; headline: string; counts: Record<Verdict, number> }

export function overall(codes: CodeAssessment[], set: SetFinding[]): Overall {
  const counts: Record<Verdict, number> = { ok: 0, check: 0, fail: 0 };
  for (const c of codes) counts[c.verdict]++;
  if (!codes.length) return { verdict: "none", headline: "No barcodes found", counts };
  const setCheck = set.some((s) => s.state === "check" || s.state === "fail");
  const n = codes.length;
  if (counts.fail) return { verdict: "fail", headline: counts.fail === 1 ? (n === 1 ? "This one will likely fail" : "One will likely fail") : `${counts.fail} will likely fail`, counts };
  if (counts.check || setCheck) return { verdict: "check", headline: counts.check ? (counts.check === 1 ? (n === 1 ? "Check this one" : "One to check") : `${counts.check} to check`) : "Check the GTINs", counts };
  return { verdict: "ok", headline: n === 1 ? "Looks right" : `All ${n} look right`, counts };
}
