// The GS1 rules for each symbology the grader reads, beyond size, bar height and quiet zone
// (symbols.ts): the things a GS1 verifier report or a retailer's barcode audit flags. Section
// numbers are GS1 General Specifications Release 26.0 and GS1 Digital Link URI Syntax 1.7.0.
//  - UPC-E: number system 0 only and the standard zero suppression (§5.2.2.4.1)
//  - ITF-14 (§5.3): 14 digits, wide:narrow 2.25–3.0 (§5.3.6, Table 5-47 note *), bearer bars (§5.3.2.4)
//  - GS1-128 (§5.4): FNC1 in first position, at most 48 data characters and 165.10 mm with quiet
//    zones (§5.4.4.3), Application Identifier syntax (§3) and rules (§4.13)
//  - GS1 DataBar (§5.5): Limited isn't for retail tills; Expanded holds 74 digits / 41 letters
//  - GS1 DataMatrix (§5.6): FNC1 first (]d2), ECC 200 square or standard rectangular sizes
//  - QR Code (§5.7), Data Matrix (§5.9) and the GS1 Digital Link URIs they carry (Digital Link §4)
// Pure; every sentence goes through say(), so it can be translated.
import { aiEntry, aiMatches, fullYear, isTradeMeasure } from "./ai.js";
import { gs1Valid, isItf14, parseDigitalLink, parseElementString, RATIO_TOLERANCE, upceToUpca, type AiField } from "./symbols.js";

export type Say = (key: string, params: Record<string, string>) => string;
export const plainSay: Say = (k, p) => k.replace(/\{(\w+)\}/g, (_, n: string) => p[n] ?? "");

export type Problem = { level: "fail" | "check"; text: string };

// ---------- UPC-E ----------

/** A GTIN-12 zero-suppressed to UPC-E (the inverse of upceToUpca), or null when it can't be. GenSpecs §5.2.2.4.1. */
export function upcaToUpce(gtin12: string): string | null {
  if (!/^[01]\d{11}$/.test(gtin12)) return null;
  const ns = gtin12[0]!, m = gtin12.slice(1, 6), i = gtin12.slice(6, 11), c = gtin12[11]!;
  let body: string | null = null;
  if (/[0-2]/.test(m[2]!) && m.slice(3) === "00" && i.startsWith("00")) body = `${m.slice(0, 2)}${i.slice(2)}${m[2]}`;
  else if (m.slice(3) === "00" && i.startsWith("000")) body = `${m.slice(0, 3)}${i.slice(3)}3`;
  else if (m[4] === "0" && i.startsWith("0000")) body = `${m.slice(0, 4)}${i[4]}4`;
  else if (m[4] !== "0" && i.startsWith("0000") && /[5-9]/.test(i[4]!)) body = `${m}${i[4]}`;
  return body ? `${ns}${body}${c}` : null;
}

// ---------- GS1 element strings (GS1-128, GS1 DataMatrix, GS1 QR, DataBar Expanded) ----------

const DATE_AIS = new Set(["11", "12", "13", "15", "16", "17"]);
/** YYMMDD to a date (GenSpecs §7.12: the century nearest today), DD 00 = last day of the month (§3.4.2). */
function dateOf(v: string, now: Date): Date | null {
  if (!/^\d{6}$/.test(v)) return null;
  const yy = Number(v.slice(0, 2)), mm = Number(v.slice(2, 4)), dd = Number(v.slice(4, 6));
  const year = fullYear(yy, now);
  const last = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  if (mm < 1 || mm > 12 || dd > last) return null;
  return new Date(Date.UTC(year, mm - 1, dd || last));
}
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** One field's problem as a sentence. */
function fieldProblem(f: AiField, say: Say): string | null {
  const p = f.fault;
  if (!p) return null;
  const ai = f.ai, value = f.value, got = String(f.value.length);
  const numeric = !!aiEntry(ai)?.components.every((c) => c.cset === "N");
  switch (p.kind) {
    case "unknown": return say("({ai}) isn't a GS1 Application Identifier.", { ai });
    case "digits": return say("({ai}) must be digits only; it reads {value}.", { ai, value });
    case "length": return numeric
      ? say("({ai}) must be {n} digits; it has {got}.", { ai, n: String(p.exact), got })
      : say("({ai}) must be {n} characters; it has {got}.", { ai, n: String(p.exact), got });
    case "tooLong": return say("({ai}) can hold at most {n} characters; it has {got}.", { ai, n: String(p.max), got });
    case "tooShort": return say("({ai}) needs at least {n} characters; it has {got}.", { ai, n: String(p.min), got });
    case "checkDigit": return say("({ai}) {value}: the check digit should be {digit}.", { ai, value, digit: p.expected });
    case "checkPair": return say("({ai}) {value}: the two check characters at the end should be {pair}.", { ai, value, pair: p.expected });
    case "date": return say("({ai}) {value} isn't a real date (YYMMDD).", { ai, value });
    case "time": return say("({ai}) {value} holds a time that doesn't exist.", { ai, value });
    case "charset": return p.cset === "39"
      ? say("({ai}) may hold only digits, capital letters and # - /; it reads {value}.", { ai, value })
      : say("({ai}) has characters GS1 doesn't allow: {value}", { ai, value });
    case "content": return say("({ai}) {value} isn't a value GS1 allows for it.", { ai, value });
  }
}

/** "(01), (02) or (8026)"; a set that must all be there reads "(01) with (21)". */
const partners = (alts: string[][], say: Say) => {
  const names = alts.map((set) => set.map((a) => `(${a})`).join(say(" with ", {})));
  return names.length > 1 ? `${names.slice(0, -1).join(", ")}${say(" or ", {})}${names.at(-1)}` : names[0] ?? "";
};

/**
 * The rules across a barcode's element strings (GenSpecs §4.13). `onItem`: the AIs carried by the
 * other barcodes found on the same page.
 *  - The same AI twice with different values, and invalid pairs (§4.13.1, Table 4-4): both element
 *    strings are in this one barcode, so the rule is broken whatever else is on the item: `fail`.
 *  - Mandatory associations (§4.13.2, Table 4-5): the partner must be "on the same physical
 *    entity", which "does not necessarily mean… in the same data carrier", and a GTIN in an
 *    EAN/UPC or ITF-14 beside it counts as (01) (§4.13 note). The grader sees one file, not the
 *    item, so a partner missing from every barcode on the page is a `check`, never a `fail`.
 */
function associationProblems(fields: AiField[], say: Say, onItem: string[]): Problem[] {
  const out: Problem[] = [];
  const here = fields.map((f) => f.ai);
  const seen = new Map<string, string>();
  for (const f of fields) {
    if (seen.has(f.ai) && seen.get(f.ai) !== f.value) out.push({ level: "fail", text: say("({ai}) appears twice with different values.", { ai: f.ai }) });
    seen.set(f.ai, f.value);
  }
  const ais = [...seen.keys()];
  // invalid pairs: the dictionary's ex= (an AI is not exclusive of itself)
  const pairs = new Set<string>();
  for (const a of ais) for (const pattern of aiEntry(a)?.excludes ?? []) for (const b of ais) {
    if (a === b || !aiMatches(b, pattern)) continue;
    const key = [a, b].sort().join("+");
    if (pairs.has(key)) continue;
    pairs.add(key);
    const [x, y] = key.split("+") as [string, string];
    out.push({ level: "fail", text: x === "01" && y === "02"
      ? say("(01) and (02) can't be in the same barcode: (02) is for the contents of a logistic unit with (00).", {})
      : say("({a}) and ({b}) can't be used together on one item.", { a: x, b: y }) });
  }
  // mandatory associations: the dictionary's req=
  const present = [...here, ...onItem];
  const has = (pattern: string) => present.some((a) => aiMatches(a, pattern));
  const said = new Set<string>();
  for (const a of ais) for (const alts of aiEntry(a)?.requires ?? []) {
    if (alts.some((set) => set.every(has))) continue;
    const need = partners(alts, say);
    if (said.has(`${a}>${need}`)) continue;
    said.add(`${a}>${need}`);
    out.push({ level: "check", text: say("({ai}) goes with {need} on the same item, and no barcode on this page carries it. If another barcode on the pack does, ignore this.", { ai: a, need }) });
  }
  // a GTIN with indicator 9 (Table 4-5, "01 with N1 = 9"): a variable measure item needs its count
  // (30), a trade measure (31nn, 32nn, 35nn, 36nn: §3.6.2) or roll dimensions (8001); a custom
  // (made-to-order) item its variation number (242)
  const g = fields.find((f) => f.ai === "01")?.value;
  if (g?.startsWith("9") && !present.some((a) => a === "30" || a === "8001" || a === "242" || isTradeMeasure(a))) {
    out.push({ level: "check", text: say("GTIN {gtin} starts with 9, a variable-measure or made-to-order item: GS1 asks for its count (30), a trade measure such as net weight (310n), roll dimensions (8001) or a made-to-order variation (242) on the same item, and no barcode on this page carries one.", { gtin: g }) });
  }
  return out;
}

/** Problems of a set of parsed fields: each one's syntax, the rules across them, and dates that disagree. */
function fieldSetProblems(fields: AiField[], say: Say, now: Date, onItem: string[]): Problem[] {
  const out: Problem[] = [];
  for (const f of fields) if (!f.ok) { const t = fieldProblem(f, say); if (t) out.push({ level: "fail", text: t }); }
  out.push(...associationProblems(fields.filter((f) => f.fault?.kind !== "unknown"), say, onItem));
  const val = (ai: string) => fields.find((f) => f.ai === ai && f.ok)?.value;
  // dates that disagree, or a printed expiry that has passed (plain consistency; not a GS1 clause)
  const prod = val("11") ?? val("13"), exp = val("17") ?? val("15");
  const pd = prod ? dateOf(prod, now) : null, ed = exp ? dateOf(exp, now) : null;
  if (pd && ed && ed < pd) out.push({ level: "fail", text: say("The expiry or best-before date ({exp}) is before the production or packing date ({prod}).", { exp: iso(ed), prod: iso(pd) }) });
  if (ed && ed.getTime() < now.getTime() - 86_400_000) out.push({ level: "check", text: say("The date it carries ({date}) has passed. If it's printed with the artwork, every pack carries that date.", { date: iso(ed) }) });
  return out;
}

/**
 * GS1 element string rules: syntax per AI from GS1's table (format, length, character set, check
 * digits, real dates: ai.ts), and the AI associations of §4.13. `raw` is the decoded data with GS
 * (ASCII 29) separators; `onItem` the AIs carried by the other barcodes on the page.
 */
export function elementStringProblems(raw: string, say: Say, now = new Date(), onItem: string[] = []): Problem[] {
  const es = parseElementString(raw, now);
  if (es.problems.length && !es.fields.length) return [{ level: "fail", text: say("Its data isn't GS1 element strings: scanners will reject it.", {}) }];
  const out: Problem[] = [];
  if (es.problems.length && !raw.trim().startsWith("(")) out.push({ level: "fail", text: say("Part of its data can't be read as GS1 Application Identifiers: {data}", { data: raw.slice(0, 40).replace(/\u001d/g, "<GS>") }) });
  out.push(...fieldSetProblems(es.fields, say, now, onItem));
  return out;
}

/** The AIs a code carries, for the association rules: a GTIN in an EAN/UPC or ITF-14 counts as (01) (GenSpecs §4.13 note). */
export function aisCarried(format: string, text: string, gs1: boolean): string[] {
  const t = text.trim();
  if (/^(EAN13|UPCA|EAN8|UPCE)$/.test(format)) return ["01"];
  if (isItf14(format, t)) return ["01"];
  if (format.startsWith("DataBar")) return parseElementString(/^\d{14}$/.test(t) ? `01${t}` : t).fields.map((f) => f.ai);
  if (gs1) return parseElementString(t).fields.map((f) => f.ai);
  return parseDigitalLink(t)?.fields.map((f) => f.ai) ?? [];
}

/** Data that's plainly GS1 element strings ("01" + a valid GTIN-14, or bracketed AIs) in a symbol without FNC1 first. */
export function looksLikeGs1Data(text: string): boolean {
  const t = text.trim();
  if (/^\(\d{2,4}\)/.test(t)) return true;
  return /^01\d{14}/.test(t) && gs1Valid(t.slice(2, 16));
}

// ---------- GS1 Digital Link ----------

/**
 * What's wrong with a GS1 Digital Link URI (GS1 Digital Link Standard: URI Syntax 1.7.0); null
 * when the text isn't one. `fail` is kept for what stops a scanner treating the link as GS1 data
 * (a key or a value the syntax doesn't allow; §6.1.1's test RE1 matches AI digits only), `check`
 * for what the standard forbids but its own recognition test still lets through.
 */
export function digitalLinkProblems(uri: string, say: Say, now = new Date(), onItem: string[] = []): Problem[] | null {
  const dl = parseDigitalLink(uri, now);
  if (!dl) return null;
  const out: Problem[] = [];
  for (const p of dl.problems) out.push({ level: "fail", text: say("Its link has a part GS1 Digital Link doesn't define: {part}", { part: p.replace(/^"|".*$/g, "") }) });
  // §4.1: "convenience alphas" were removed in 1.3; RE1 (§6.1.1) no longer matches them
  for (const seg of dl.path) if (seg.alpha) out.push({ level: "fail", text: say("Its link writes “{alpha}” where GS1 Digital Link now needs the Application Identifier, {ai}: the short names were removed from the standard and scanners don't recognise them. Write /{ai}/….", { alpha: seg.alpha, ai: seg.ai }) });
  // §4.1, §4.5 (gtin-value = 14DIGIT): since 1.4 a GTIN "SHALL be prefixed with leading zeroes… to
  // reach a total of 14 digits", and "New implementations are not expected to support legacy
  // expressions". GS1's own parser (the GS1 Barcode Syntax Engine) rejects a shorter GTIN unless an
  // option for legacy links is turned on, so this is a `fail` like the convenience alphas
  if (dl.shortGtin) out.push({ level: "fail", text: say("Its link carries the GTIN as {n} digits. GS1 Digital Link needs all 14, padded with zeros: /01/{gtin}. Scanners built to the current standard reject the short form.", { n: String(dl.shortGtin.length), gtin: dl.shortGtin.padStart(14, "0") }) });
  const u = new URL(uri.trim());
  if (u.protocol === "http:") out.push({ level: "check", text: say("Its link starts with http://. Use https:// so phones open it without a warning.", {}) });
  // §4.9 path element order: the primary key, then its key qualifiers in their order; everything else is a data attribute in the query (§4.10)
  const key = dl.path[0];
  const sequences = key ? aiEntry(key.ai)?.dlQualifiers ?? null : null;
  if (key && sequences) {
    const quals = dl.path.slice(1).map((p) => p.ai);
    const inOrder = (seq: string[]) => { let at = -1; return quals.every((q) => { const i = seq.indexOf(q); const ok = i > at; at = i; return ok; }); };
    const stray = quals.find((q) => !sequences.some((seq) => seq.includes(q)));
    if (stray) out.push({ level: "fail", text: say("({ai}) can't be in the link's path; data like dates and weights go after a ?, as ?{ai}=…", { ai: stray }) });
    else if (!sequences.some(inOrder)) {
      const home = sequences.find((seq) => quals.every((q) => seq.includes(q)));
      out.push({ level: "fail", text: home
        ? say("The link's path has its parts out of order: GS1 Digital Link wants {order}.", { order: `/${[key.ai, ...home].join("/…/")}/…` })
        : say("The link's path combines parts that can't go together after ({key}): {parts}.", { key: key.ai, parts: quals.map((q) => `(${q})`).join(", ") }) });
    }
    // payTo-path = payTo-comp refNo-comp: the payment reference is not optional
    if (key.ai === "415" && !quals.includes("8020")) out.push({ level: "fail", text: say("A link on (415) must carry the payment reference after it: /415/…/8020/….", {}) });
  }
  // every value's syntax, and the element string rules across path and query (§4.10; GenSpecs §4.13)
  const es = fieldSetProblems(dl.fields, say, now, onItem);
  out.push(...es.filter((p) => !out.some((o) => o.text === p.text)));
  return out;
}

// ---------- per symbology ----------

export type SymbolFacts = {
  /** ZXing format, normalised ("EAN13", "UPCE", "ITF", "Code128", "DataBar", "DataBarExpanded", "DataMatrix", "QRCode"…) */
  format: string;
  text: string;
  gs1: boolean;
  /** ISO/IEC 15424 symbology identifier when the reader passes it ("]C1", "]d2", "]Q3") */
  identifier?: string;
  version?: number | null;
  /** measured, in mm (null: unknown) */
  xMm?: number | null;
  widthMm?: number | null;
  ratio?: number | null;
  /** ITF bearer bars: top/bottom thickness in mm (null none), frame sides */
  bearer?: { top: number | null; bottom: number | null; left: boolean; right: boolean } | null;
  /** the symbol's height / width (from its corners), for 2D shape */
  aspect?: number | null;
  /** the AIs carried by the other barcodes on the same page (GenSpecs §4.13.2: associations hold across an item's barcodes) */
  onItem?: string[];
};

/** GS1-128: the longest a symbol may be with its quiet zones, mm (GenSpecs §5.4.4.3). */
export const GS1_128_MAX_MM = 165.1;
/** GS1-128: the most data characters, counting each AI and each FNC1 used as a separator (§5.4.4.3). */
export const GS1_128_MAX_CHARS = 48;

/** What GS1 says is wrong with this symbol, besides size, bar height, quiet zone and colour. */
export function symbologyProblems(s: SymbolFacts, say: Say, now = new Date()): Problem[] {
  const out: Problem[] = [];
  const t = s.text;
  const onItem = s.onItem ?? [];
  switch (s.format) {
    case "UPCE": {
      if (!/^\d{8}$/.test(t)) break;
      // §5.2.2.4.1: "D1 SHALL always be zero"
      if (t[0] !== "0") out.push({ level: "fail", text: say("This UPC-E uses number system {d}. GS1 only zero-suppresses GTIN-12s that start with 0, and scanners expand a UPC-E on that basis; print the full UPC-A instead.", { d: t[0]! }) });
      const a = upceToUpca(t);
      // a code that expands to a GTIN-12 whose canonical UPC-E is different was suppressed by hand
      if (a && upcaToUpce(a) !== t) out.push({ level: "fail", text: say("This UPC-E isn't the standard zero suppression of {upca}: tills will ring up a different product. Generate it from the GTIN-12.", { upca: a }) });
      break;
    }
    case "ITF": case "ITF14": {
      if (!/^\d{14}$/.test(t)) {
        out.push({ level: "check", text: say("This ITF carries {n} digits. GS1 uses ITF only as ITF-14, for a case's 14-digit GTIN.", { n: String(t.length) }) });
        break;
      }
      if (s.ratio) {
        const r = s.ratio;
        // Table 5-47 note *: "the acceptable range is 2.25:1 to 3:1"; §5.3.6: a verifier passes 2.25 < N < 3.00
        if (r < 2.25 - RATIO_TOLERANCE || r > 3 + RATIO_TOLERANCE) out.push({ level: "fail", text: say("Its wide bars are {r} times the narrow ones; ITF-14 needs 2.25 to 3.0 (2.5 is best). Regenerate it at that ratio.", { r: r.toFixed(2) }) });
      }
      if (s.bearer) {
        const { top, bottom, left, right } = s.bearer;
        if (!top && !bottom) out.push({ level: "fail", text: say("It has no bearer bars. GS1 requires them on ITF-14: a frame round the code (4.8 mm thick for flexo on corrugated board), so a scanner can't misread a partial scan.", {}) });
        else {
          if (!top || !bottom) out.push({ level: "fail", text: say("Its bearer bar is missing on one side: ITF-14 needs bars along the top and the bottom of the code.", {}) });
          if (!left || !right) out.push({ level: "check", text: say("Its bearer bars run along the top and bottom only. For flexo on corrugated board GS1 asks for a full frame, 4.8 mm thick, which also protects the code from plate pressure.", {}) });
          const thin = Math.min(top ?? Infinity, bottom ?? Infinity);
          // at least twice the narrow bar (§5.3.2.4); 4.83 mm nominal when printed by plate
          if (s.xMm && Number.isFinite(thin) && thin < 2 * s.xMm - 0.05) out.push({ level: "check", text: say("Its bearer bars are {t} mm thick, under twice the narrow bar ({min} mm). Make them at least that; 4.8 mm for flexo.", { t: thin.toFixed(2), min: (2 * s.xMm).toFixed(2) }) });
        }
      }
      break;
    }
    case "Code128": {
      if (!s.gs1) {
        if (looksLikeGs1Data(t)) out.push({ level: "fail", text: say("It holds GS1 data but was made as plain Code 128, without FNC1 first: scanners won't read it as GS1-128. Regenerate it as GS1-128.", {}) });
        // a bare GTIN (8, 12, 13 or 14 digits with a valid check digit) in Code 128
        else if (/^(\d{8}|\d{12,14})$/.test(t) && gs1Valid(t)) out.push({ level: "fail", text: say("It carries the GTIN {gtin} as plain Code 128, which isn't a GS1 barcode: retail tills need it as an EAN-13 or UPC-A (on a case, ITF-14 or GS1-128 with (01)). Regenerate it in one of those.", { gtin: t }) });
        break;
      }
      if (/[()]/.test(t) && /^\(\d{2,4}\)/.test(t)) out.push({ level: "fail", text: say("The brackets around the Application Identifiers are encoded in the bars. They belong only in the text under the code; regenerate it without them.", {}) });
      // §5.4.4.3: "Data characters include GS1 Application Identifier(s) and the Function 1 Symbol
      // Character (FNC1) when used as a separator character… The total number of transmitted data
      // characters following the symbology identifier SHALL NOT exceed 48." A separator is
      // transmitted as GS, so the decoded text's own length is the count.
      const chars = t.length;
      if (chars > GS1_128_MAX_CHARS) out.push({ level: "fail", text: say("It carries {n} characters, counting separators; GS1-128 holds at most 48. Split the data across two barcodes.", { n: String(chars) }) });
      if (s.widthMm && s.xMm) {
        const total = s.widthMm + 20 * s.xMm;
        if (total > GS1_128_MAX_MM) out.push({ level: "fail", text: say("It's {mm} mm long with its quiet zones; GS1-128 may be at most 165 mm. Shorten the data or split it across two barcodes.", { mm: total.toFixed(0) }) });
      }
      out.push(...elementStringProblems(t, say, now, onItem));
      break;
    }
    case "DataBar": case "DataBarExpanded": case "DataBarLimited": {
      if (s.format === "DataBarLimited") out.push({ level: "check", text: say("GS1 DataBar Limited doesn't scan at retail tills; GS1 allows it for healthcare and small items read by imagers. Use EAN-13, UPC-A or DataBar Omnidirectional on a consumer pack.", {}) });
      if (s.format === "DataBarExpanded") {
        const d = t.replace(/\u001d/g, "");
        if (/^\d*$/.test(d) ? d.length > 74 : d.length > 41) out.push({ level: "fail", text: say("It carries {n} characters; GS1 DataBar Expanded holds at most 74 digits or 41 letters and digits.", { n: String(d.length) }) });
      }
      out.push(...elementStringProblems(t.replace(/^(?=\d{14}$)/, "01"), say, now, onItem));
      break;
    }
    case "DataMatrix": {
      if (!s.gs1) {
        // a Data Matrix carries GS1 Digital Link URIs too (GenSpecs §5.9; Table 5-46)
        const dl = digitalLinkProblems(t, say, now, onItem);
        if (dl) { out.push(...dl); break; }
        if (looksLikeGs1Data(t)) out.push({ level: "fail", text: say("It holds GS1 data but has no FNC1 in first position, so it's a plain Data Matrix, not GS1 DataMatrix. Scanners won't read the Application Identifiers.", {}) });
        break;
      }
      // sizes 1–24 are the ECC 200 squares, 25–30 its six rectangles (GenSpecs §5.6.3.2); anything else is a DMRE size
      if (s.version && s.version > 30) out.push({ level: "check", text: say("It uses a DMRE rectangular size (ISO/IEC 21471), which many scanners can't read. GS1 DataMatrix allows the square sizes and the six standard rectangles.", {}) });
      out.push(...elementStringProblems(t, say, now, onItem));
      break;
    }
    case "QRCode": {
      if (s.gs1) { out.push(...elementStringProblems(t, say, now, onItem)); break; }
      const dl = digitalLinkProblems(t, say, now, onItem);
      if (dl) { out.push(...dl); break; }
      if (looksLikeGs1Data(t)) out.push({ level: "check", text: say("It holds GS1 data without FNC1 first, so scanners read it as text. Make it a GS1 QR code, or better, a GS1 Digital Link.", {}) });
      break;
    }
  }
  return out;
}

/** "(rectangular)" and the like: what a reader should know about the symbol's form. */
export function symbolForm(s: SymbolFacts): "rectangular" | null {
  if (s.format !== "DataMatrix") return null;
  if ((s.version && s.version > 24) || (s.aspect && (s.aspect < 0.75 || s.aspect > 1.33))) return "rectangular";
  return null;
}

/** The GTIN-14 a code carries (EAN/UPC/ITF-14/DataBar/GS1 AI 01/Digital Link), for comparing codes. */
export function gtinCarried(format: string, text: string, gs1: boolean): string | null {
  const t = text.trim();
  const pad = (g: string) => (gs1Valid(g) ? g.padStart(14, "0") : null);
  if (format === "EAN13" && /^\d{13}$/.test(t)) return pad(t);
  if (format === "UPCA" && /^\d{12}$/.test(t)) return pad(t);
  if (format === "EAN8" && /^\d{8}$/.test(t)) return pad(t);
  if (format === "UPCE" && /^\d{8}$/.test(t)) { const a = upceToUpca(t); return a ? pad(a) : null; }
  if ((format === "ITF" || format === "ITF14") && /^\d{14}$/.test(t)) return pad(t);
  if (format.startsWith("DataBar") && /^\d{14}$/.test(t)) return pad(t);
  if (gs1 || format.startsWith("DataBar")) {
    const f = parseElementString(t).fields.find((x) => x.ai === "01");
    return f && /^\d{14}$/.test(f.value) && gs1Valid(f.value) ? f.value : null;
  }
  const dl = parseDigitalLink(t);
  return dl?.gtin && gs1Valid(dl.gtin) ? dl.gtin : null;
}
