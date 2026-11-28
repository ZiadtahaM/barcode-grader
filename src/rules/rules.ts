// The grader's GS1 rules beyond size, bar height and clear space, for one code on its pack:
// the symbology's own rules (gs1.ts), its colours in a scanner's red light
// (colour.ts), and what it says against the pack (content.ts). check.ts
// calls these; kept apart so the measuring code and these rules change independently.
import type { PageText } from "./types.js";
import type { Measured, Pt } from "./measure.js";
import { redLightProblems } from "./colour.js";
import { duplicateProblems, expectedHri, hriFromText, hriProblems, looksLikeFood, packProblems, prefixProblems, type ReadCode } from "./content.js";
import { normFormat } from "./evidence.js";
import { aisCarried, symbolForm, symbologyProblems, type Problem, type Say } from "./gs1.js";
import { gs1Valid, upceToUpca } from "./symbols.js";

/** What the check knows beyond the code itself. */
export type CodeContext = {
  /** each page's text layer (1-based page number), for the digits under a code and what the pack is */
  texts?: Map<number, PageText | null>;
  /** the file's spot inks, for metallic and white-ink hints */
  spots?: string[];
  /** GTIN-14 → names of other products' files that carry it (a caller checking a set of files) */
  elsewhere?: Map<string, string[]>;
  now?: Date;
};

type Code = {
  page: number; format: string; text: string; gs1?: boolean; inverted?: boolean; identifier?: string; version?: number | null;
  box: { x: number; y: number; w: number; h: number };
  /** the digits read under the code by OCR, when a caller has them */
  hri?: string | null;
  closeUp: { corners: Pt[]; pxPerMm: number | null } | null;
};

const MATRIX = /QR|DataMatrix|PDF417|Aztec|MaxiCode/;

/** The problems, worst first, each a sentence with its fix. `all`: every code read in the file. */
/** Which rule a problem belongs to. */
export type RuleProblem = Problem & { rule: "symbology" | "colour" | "content" };

export function codeRuleProblems(c: Code, m: Measured | null, all: ReadCode[], ctx: CodeContext, say: Say): { problems: RuleProblem[]; form: string | null } {
  const format = normFormat(c.format);
  const gs1 = !!c.gs1 || format.startsWith("DataBar");
  const k = c.closeUp?.pxPerMm ?? null;
  const mm = (px: number | null | undefined) => (k && px ? px / k : null);
  const corners = c.closeUp?.corners;
  const aspect = corners?.length === 4 ? Math.hypot(corners[3]!.x - corners[0]!.x, corners[3]!.y - corners[0]!.y) / (Math.hypot(corners[1]!.x - corners[0]!.x, corners[1]!.y - corners[0]!.y) || 1) : null;
  const facts = {
    format, text: c.text, gs1, identifier: c.identifier, version: c.version ?? null,
    xMm: mm(m?.xPx), widthMm: mm(m?.widthPx), ratio: m?.ratio ?? null, aspect,
    bearer: m?.bearer ? { top: mm(m.bearer.top), bottom: mm(m.bearer.bottom), left: m.bearer.left, right: m.bearer.right } : null,
    // the AIs the page's other codes carry: GenSpecs §4.13.2 associations hold on the item, not in one barcode
    onItem: all.filter((o) => o.page === c.page && !(o.format === format && o.text === c.text)).flatMap((o) => aisCarried(o.format, o.text, o.gs1)),
  };
  const out: RuleProblem[] = [];
  const tag = (rule: RuleProblem["rule"]) => (p: Problem): RuleProblem => ({ ...p, rule });
  out.push(...symbologyProblems(facts, say, ctx.now).map(tag("symbology")));

  // colour in red light (reversed codes are reported by the caller)
  if (m?.colour && !c.inverted) out.push(...redLightProblems(m.colour.bar, m.colour.space, { matrix: MATRIX.test(format), spots: ctx.spots }, say).problems.map(tag("colour")));

  // the digits under it: the text layer first, else what OCR read off the close-up
  const page = ctx.texts?.get(c.page) ?? null;
  const expected = expectedHri(format, c.text, gs1);
  const typed = hriFromText(page, c.box, gs1);
  // OCR can misread a digit: from OCR, only a whole, valid GTIN that differs counts (a wrong number
  // pasted under the bars), never a near-miss
  const ocr = !typed && c.hri && expected ? c.hri.replace(/\D/g, "") : null;
  const found = typed ?? (ocr && ocr.length === expected!.length && gs1Valid(format === "UPCE" ? upceToUpca(ocr) ?? "" : ocr) ? ocr : null);
  out.push(...hriProblems(expected, found, say).map(tag("content")));
  // nothing printed at all where the digits go: GS1 requires them under an EAN/UPC (GenSpecs §5.2.5: the HRI "SHALL be printed underneath the main symbol")
  if (expected && !typed && !c.hri && m?.hriInk === false) out.push({ rule: "content", level: "fail", text: say("No digits are printed under it. GS1 requires the human-readable number under an EAN or UPC barcode, for tills that can't scan it. Add {digits} under the bars.", { digits: expected }) });

  // what the number means on a product, against the pack and the other files
  out.push(...prefixProblems(format, c.text, gs1, { food: looksLikeFood(page) }, say).map(tag("content")));
  const me: ReadCode = { page: c.page, format, text: c.text, gs1 };
  out.push(...packProblems(me, all, say).map(tag("content")));
  if (ctx.elsewhere) out.push(...duplicateProblems(me, ctx.elsewhere, say).map(tag("content")));

  // one sentence once, failures first
  const seen = new Set<string>();
  const problems = out.filter((p) => !seen.has(p.text) && seen.add(p.text)).sort((a, b) => (a.level === b.level ? 0 : a.level === "fail" ? -1 : 1));
  return { problems, form: symbolForm(facts) };
}
