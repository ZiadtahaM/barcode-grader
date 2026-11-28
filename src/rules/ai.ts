// The GS1 Application Identifiers and how each one's data is checked: format, length, character
// set and content, from GS1's own machine-readable table (ai-table.ts, generated from the GS1
// Barcode Syntax Dictionary; GS1 General Specifications §3.2 Table 3-1 is the printed form of the
// same table). Pure; no DOM.
//
// The dictionary names a "linter" for each component's content (a check digit, a date, a
// country code). The ones implemented here follow GS1's reference implementations in the same
// repository (src/lint_*.c). The ones that need a registry this package doesn't carry are listed
// in NOT_APPLIED and are not checked: a value they would reject passes here.
import { AI_ROWS } from "./ai-table.js";

export type AiComponent = {
  /** N digits, X GS1 AI encodable character set 82, Y character set 39, Z base64url (file-safe) */
  cset: "N" | "X" | "Y" | "Z";
  min: number;
  max: number;
  optional: boolean;
  linters: string[];
};

export type AiEntry = {
  ai: string;
  /** the dictionary's title ("BATCH/LOT"), GS1's data title */
  title: string;
  /** a predefined-length AI: no FNC1 separator after it (GenSpecs §7.8.3, Table 7-6) */
  predefined: boolean;
  /** permitted as a GS1 Digital Link data attribute (in the query string) */
  dlAttribute: boolean;
  components: AiComponent[];
  minLength: number;
  maxLength: number;
  /** mandatory associations (GenSpecs §4.13.2): every entry needs one of its alternatives, each a set of AIs or patterns ("31nn") that must all be there */
  requires: string[][][];
  /** invalid pairs (GenSpecs §4.13.1): AIs or patterns this one can't appear with */
  excludes: string[];
  /** a GS1 Digital Link primary key: the alternative sequences of key qualifiers its path may carry, in order (Digital Link §4.9); null when it isn't one */
  dlQualifiers: string[][] | null;
};

/** Linters the dictionary names that this package does not apply (they need code lists or registries). */
export const NOT_APPLIED = new Set(["gcppos1", "gcppos2", "iso3166", "iso3166999", "iso3166alpha2", "iso4217", "iban", "importeridx", "mediatype", "packagetype", "couponcode", "couponposoffer"]);

function parseComponent(token: string): AiComponent {
  const optional = token.startsWith("[");
  const [shape, ...linters] = token.replace(/[[\]]/g, "").split(",");
  const m = shape!.match(/^([NXYZ])(\.\.)?(\d+)$/)!;
  const n = Number(m[3]);
  return { cset: m[1] as AiComponent["cset"], min: m[2] ? 1 : n, max: n, optional, linters };
}

const TABLE = new Map<string, AiEntry>();
for (const [ais, flags, specification, attributes, title] of AI_ROWS) {
  const components = specification.split(" ").map(parseComponent);
  const attrs = attributes ? attributes.split(" ") : [];
  const values = (key: string) => attrs.filter((a) => a.startsWith(`${key}=`)).map((a) => a.slice(key.length + 1));
  const dl = attrs.find((a) => a === "dlpkey" || a.startsWith("dlpkey="));
  const base = {
    title, predefined: flags.includes("*"), dlAttribute: flags.includes("?"), components,
    minLength: components.filter((c) => !c.optional).reduce((s, c) => s + c.min, 0),
    maxLength: components.reduce((s, c) => s + c.max, 0),
    requires: values("req").map((v) => v.split(",").map((alt) => alt.split("+"))),
    excludes: values("ex").flatMap((v) => v.split(",")),
    dlQualifiers: dl ? (dl === "dlpkey" ? [[]] : dl.slice(7).split("|").map((seq) => seq.split(","))) : null,
  };
  const [from, to] = ais.split("-") as [string, string | undefined];
  for (let n = Number(from); n <= Number(to ?? from); n++) {
    const ai = String(n).padStart(from.length, "0");
    TABLE.set(ai, { ai, ...base });
  }
}

/** The entry for an AI ("01", "3103"); null when GS1 defines no such AI. */
export const aiEntry = (ai: string): AiEntry | null => TABLE.get(ai) ?? null;
/** Every AI in the table. */
export const allAis = (): string[] => [...TABLE.keys()];

/** The AI that starts a run of data: AIs are 2 to 4 digits and no AI is the start of another. */
export function aiAt(data: string): AiEntry | null {
  for (const len of [2, 3, 4]) {
    const e = TABLE.get(data.slice(0, len));
    if (e) return e;
  }
  return null;
}

/** Does an AI match a dictionary pattern ("3103", "31nn", "392n": n is any digit)? */
export const aiMatches = (ai: string, pattern: string) => ai.length === pattern.length && [...pattern].every((p, i) => p === "n" || p === ai[i]);

// ---------- character sets (GenSpecs §7.11) ----------

/** GS1 AI encodable character set 82 (GenSpecs §7.11, Table 7-20). */
export const CSET82 = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]*$/;
/** GS1 AI encodable character set 39 (GenSpecs §7.11, Table 7-21): digits, capitals, "#", "-", "/". */
export const CSET39 = /^[#\-/0-9A-Z]*$/;
/** File-safe base64 (the dictionary's type Z, for AI 8030), with up to two "=" of padding. */
const CSET64 = /^[\-0-9A-Z_a-z]*={0,2}$/;
const DIGITS = /^\d*$/;
const CSET: Record<AiComponent["cset"], RegExp> = { N: DIGITS, X: CSET82, Y: CSET39, Z: CSET64 };

// ---------- check digits ----------

/** GS1 modulo-10 check digit for the digits before it (GenSpecs §7.9.1). */
export function gs1CheckDigit(body: string): number {
  if (!/^\d+$/.test(body)) throw new Error("digits only");
  let sum = 0;
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(body[i]) * w;
  return (10 - (sum % 10)) % 10;
}

const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97, 101, 103, 107, 109, 113, 127, 131, 137, 139, 149, 151, 157, 163, 167, 173, 179, 181, 191, 193, 197, 199, 211, 223, 227, 229, 233, 239, 241, 251, 257, 263, 269, 271, 277, 281, 283, 293, 307, 311, 313, 317, 331, 337, 347, 349, 353, 359, 367, 373, 379, 383, 389, 397, 401, 409, 419, 421, 431, 433, 439, 443, 449, 457, 461, 463, 467, 479, 487, 491, 499, 503, 509];
const C82 = "!\"%&'()*+,-./0123456789:;<=>?ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz";
const C32 = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** The check character pair that ends an alphanumeric GS1 key (GMN, AI 8013): GenSpecs §7.9.5. Null when the body has a character outside set 82. */
export function gs1CheckPair(body: string): string | null {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const v = C82.indexOf(body[i]!);
    if (v < 0 || body.length - 1 - i >= PRIMES.length) return null;
    sum += v * PRIMES[body.length - 1 - i]!;
  }
  sum %= 1021;
  return C32[sum >> 5]! + C32[sum & 31]!;
}

// ---------- dates ----------

/** The four-digit year a YY stands for: the one closest to today, 49 years back to 50 ahead (GenSpecs §7.12). */
export function fullYear(yy: number, now: Date): number {
  const y = now.getUTCFullYear();
  let year = Math.floor(y / 100) * 100 + yy;
  if (year - y > 50) year -= 100; else if (y - year >= 50) year += 100;
  return year;
}
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
function realDate(year: number, mm: number, dd: number, zeroDay: boolean): boolean {
  if (mm < 1 || mm > 12) return false;
  if (dd === 0) return zeroDay;
  return dd <= daysIn(year, mm);
}

// ---------- what can be wrong with one element string ----------

export type AiProblem =
  | { kind: "unknown" }
  | { kind: "digits" }
  | { kind: "charset"; cset: "82" | "39" | "64" }
  | { kind: "length"; exact: number }
  | { kind: "tooLong"; max: number }
  | { kind: "tooShort"; min: number }
  | { kind: "checkDigit"; expected: string }
  | { kind: "checkPair"; expected: string }
  | { kind: "date" }
  | { kind: "time" }
  | { kind: "content"; linter: string };

/** One linter on one component's data: the problem, or null when it passes (or isn't applied). */
function lint(linter: string, v: string, now: Date): AiProblem | null {
  const num = /^\d+$/.test(v);
  switch (linter) {
    case "csum": return num && v.length >= 2 && gs1CheckDigit(v.slice(0, -1)) !== Number(v.at(-1)) ? { kind: "checkDigit", expected: String(gs1CheckDigit(v.slice(0, -1))) } : null;
    case "csumalpha": {
      if (v.length < 2) return { kind: "tooShort", min: 2 };
      const want = gs1CheckPair(v.slice(0, -2));
      return want && want !== v.slice(-2) ? { kind: "checkPair", expected: want } : null;
    }
    case "yymmdd": case "yymmd0":
      return num && v.length === 6 && realDate(fullYear(Number(v.slice(0, 2)), now), Number(v.slice(2, 4)), Number(v.slice(4, 6)), linter === "yymmd0") ? null : { kind: "date" };
    case "yyyymmdd": case "yyyymmd0":
      return num && v.length === 8 && realDate(Number(v.slice(0, 4)), Number(v.slice(4, 6)), Number(v.slice(6, 8)), linter === "yyyymmd0") ? null : { kind: "date" };
    case "hh": return num && Number(v) <= 23 ? null : { kind: "time" };
    case "mi": case "ss": return num && Number(v) <= 59 ? null : { kind: "time" };
    case "hhmi": return num && v.length === 4 && Number(v.slice(0, 2)) <= 23 && Number(v.slice(2)) <= 59 ? null : { kind: "time" };
    case "zero": return /^0+$/.test(v) ? null : { kind: "content", linter };
    case "nonzero": return num && !/^0+$/.test(v) ? null : { kind: "content", linter };
    case "nozeroprefix": return num && !v.startsWith("0") ? null : { kind: "content", linter };
    case "hasnondigit": return /\D/.test(v) ? null : { kind: "content", linter };
    case "yesno": return v === "0" || v === "1" ? null : { kind: "content", linter };
    case "winding": return v === "0" || v === "1" || v === "9" ? null : { kind: "content", linter };
    case "iso5218": return /^[0129]$/.test(v) ? null : { kind: "content", linter };
    case "hyphen": return /^-+$/.test(v) ? null : { kind: "content", linter };
    case "pcenc": return /%(?![0-9A-Fa-f]{2})/.test(v) ? { kind: "content", linter } : null;
    case "latitude": return num && v.length === 10 && Number(v) <= 1_800_000_000 ? null : { kind: "content", linter };
    case "longitude": return num && v.length === 10 && Number(v) <= 3_600_000_000 ? null : { kind: "content", linter };
    case "pieceoftotal": {
      if (!num || v.length % 2) return { kind: "content", linter };
      const piece = Number(v.slice(0, v.length / 2)), total = Number(v.slice(v.length / 2));
      return piece >= 1 && total >= 1 && piece <= total ? null : { kind: "content", linter };
    }
    case "posinseqslash": {
      const m = v.match(/^([1-9]\d*)\/([1-9]\d*)$/);
      return m && Number(m[1]) <= Number(m[2]) ? null : { kind: "content", linter };
    }
    default: return null; // NOT_APPLIED, or a linter added to the dictionary after this was written
  }
}

/**
 * Check one AI's data against its dictionary entry: each component takes its share of the data in
 * turn (an optional one only when data is left), and is checked for length, character set and
 * content. The first problem is returned; null when the data is well formed.
 */
export function checkAiValue(e: AiEntry, value: string, now = new Date()): AiProblem | null {
  const fixed = e.minLength === e.maxLength;
  const allNumeric = e.components.every((c) => c.cset === "N");
  if (allNumeric && !DIGITS.test(value)) return { kind: "digits" };
  if (fixed && value.length !== e.maxLength) return { kind: "length", exact: e.maxLength };
  if (value.length > e.maxLength) return { kind: "tooLong", max: e.maxLength };
  if (value.length < e.minLength) return { kind: "tooShort", min: e.minLength };
  let i = 0;
  for (const c of e.components) {
    if (i >= value.length) {
      if (c.optional) break;
      return { kind: "tooShort", min: e.minLength };
    }
    const part = value.slice(i, i + c.max);
    i += part.length;
    if (part.length < c.min) return { kind: "tooShort", min: e.minLength };
    if (!CSET[c.cset].test(part)) return c.cset === "N" ? { kind: "digits" } : { kind: "charset", cset: c.cset === "X" ? "82" : c.cset === "Y" ? "39" : "64" };
    for (const l of c.linters) { const p = lint(l, part, now); if (p) return p; }
  }
  return null;
}

/** Is this component a date (YYMMDD), and may its day be 00? */
export const dateLinter = (e: AiEntry): "yymmdd" | "yymmd0" | null => {
  const c = e.components[0];
  if (e.components.length !== 1 || !c || c.cset !== "N" || c.max !== 6) return null;
  return c.linters.includes("yymmd0") ? "yymmd0" : c.linters.includes("yymmdd") ? "yymmdd" : null;
};

/** Trade measures (GenSpecs §3.6.2: AIs 31nn, 32nn, 35nn, 36nn that go with a trade item, not a logistic unit). */
export function isTradeMeasure(ai: string): boolean {
  if (!/^3[1256]\d\d$/.test(ai)) return false;
  const req = aiEntry(ai)?.requires[0];
  // the dictionary marks a trade measure by its partners: (01) or (02); a logistic measure asks (00) or (01)
  return !!req && req.some((alt) => alt.length === 1 && alt[0] === "02");
}
