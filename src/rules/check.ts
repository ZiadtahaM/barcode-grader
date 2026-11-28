// Judging the codes found on a page: each code's close-up (drawn at print resolution, about ten
// pixels a module) is measured with measure.ts and judged by the GS1 rules in symbols.ts: check
// digit, size (magnification and X-dimension), bar height, quiet zones and colour, plus the
// symbology's own rules (gs1.ts), red-light colour (colour.ts), what the code says against the page
// (content.ts) and a predicted ISO/IEC 15416 / 15415 grade (grade.ts via quality.ts). A file
// without a print size (an image with no resolution) is checked for everything else.
import { measureLinear, measureMatrix, rowSymbolModules, type Crop, type Measured, type Pt } from "./measure.js";
import { assessCode, barHeightNeeded, estimateContrast, formatName, identify, specFor, type CodeMeasure } from "./symbols.js";
import { codeQuality, invertPixels, matrixModules, type QualityOptions } from "./quality.js";
import { normFormat, plausibleCodes } from "./evidence.js";
import { codeRuleProblems, type CodeContext } from "./rules.js";
import { looksPhotographic } from "./photo.js";
import { letterOf, type Letter } from "./grade.js";
import { codeLink, type Box } from "./types.js";
import type { Say } from "./gs1.js";

/** One code as the finder returns it, with its close-up as RGBA. */
export type CloseUpCode = {
  page: number;
  format: string;
  text: string;
  error?: string;
  inverted?: boolean;
  gs1?: boolean;
  /** ZXing's symbol version (QR, Micro QR, Aztec layers; Data Matrix: its place in the list of sizes) and QR error correction level */
  version?: number | null;
  /** rows and columns of modules, where ZXing states them (Data Matrix, rMQR) */
  grid?: { cols: number; rows: number } | null;
  /** the digits of an EAN-2 or EAN-5 add-on read beside an EAN/UPC (GenSpecs §5.2.2.5) */
  addOn?: string;
  /** a stacked GS1 DataBar (Stacked, Stacked Omnidirectional, Expanded Stacked): its rows' height isn't its symbol height */
  stacked?: boolean;
  ecLevel?: string | null;
  /** the close-up at print resolution read it again (phantoms in type and logos don't) */
  confirmed?: boolean;
  /** found only in another look at the picture: "inverted", "red" (channel), "dark" (near-black ink only) */
  look?: string;
  /** an image whose EXIF names a camera */
  camera?: boolean;
  /** ISO/IEC 15424 symbology identifier ("]C1", "]d2") */
  identifier?: string;
  /** digits read under the code by OCR, when a caller has them */
  hri?: string | null;
  /** where it sits on the page, 0–1 */
  box: Box;
  /** modules across (2D codes) or from the first bar to the last (linear) */
  modules: number;
  closeUp: { data: Uint8ClampedArray; width: number; height: number; corners: Pt[]; pxPerMm: number | null; pageEdge: Crop["pageEdge"]; /** the close-up's top-left on the page, points (PDFs) */ origin?: Pt } | null;
};

const MATRIX = /QR|DataMatrix|PDF417|Aztec|MaxiCode/;
/** EAN/UPC under this share of the target X: advice to ask the printer (GenSpecs §5.12.2.4 says to consult the printer on the smallest size; the 90% line is this package's own, so it is advice, not a finding). */
const NEAR_MIN = 0.9;
/** Magnification is an EAN/UPC term (GenSpecs §5.12.2.2); every other symbol's size is an X-dimension in mm. */
const MAGNIFIED = /^(ean13|ean8|upca|upce)$/;

/**
 * Measure a code on its close-up; null when it can't be (unread, or the corners don't fit). A
 * reversed code (light on dark) is measured with its colours swapped, and its colours reported as
 * printed.
 */
export function measureCloseUp(c: CloseUpCode): Measured | null {
  if (!c.closeUp || c.error || c.closeUp.corners.length !== 4) return null;
  const spec = specFor(c.format, !!c.gs1, identify(c.format, c.text, !!c.gs1));
  const crop: Crop = { data: c.inverted ? invertPixels(c.closeUp.data) : c.closeUp.data, width: c.closeUp.width, height: c.closeUp.height, pxPerMm: c.closeUp.pxPerMm, pageEdge: c.closeUp.pageEdge };
  const corners = c.closeUp.corners as [Pt, Pt, Pt, Pt];
  try {
    // PDF417 and MicroPDF417 are rows of bars: their width in modules comes from the pattern each row starts with
    const modules = /PDF417/.test(c.format) ? rowSymbolModules(crop, corners, c.format) ?? 0 : matrixModules(c);
    const m = MATRIX.test(c.format) ? measureMatrix(crop, corners, modules, spec) : measureLinear(crop, corners, c.format, spec);
    const back = (rgb: [number, number, number]): [number, number, number] => [255 - rgb[0], 255 - rgb[1], 255 - rgb[2]];
    return c.inverted && m.colour ? { ...m, colour: { bar: back(m.colour.bar), space: back(m.colour.space) } } : m;
  } catch {
    return null;
  }
}

/** The numbers measure.ts found, in millimetres, as symbols.ts's rules take them. */
export function toCodeMeasure(c: CloseUpCode, m: Measured | null): CodeMeasure {
  const k = c.closeUp?.pxPerMm ?? null;
  const mm = (px: number | null | undefined) => (k && px ? px / k : null);
  return {
    format: c.format, text: c.text, gs1: !!c.gs1, ...(c.error ? { error: c.error } : {}), inverted: !!c.inverted,
    sized: !!k,
    xMm: mm(m?.xPx), widthMm: mm(m?.widthPx), heightMm: mm(m?.heightPx), barHeightMm: mm(m?.barHeightPx), ratio: m?.ratio ?? null,
    quiet: m ? { left: m.quiet.left, right: m.quiet.right, top: m.quiet.top ?? null, bottom: m.quiet.bottom ?? null, edge: m.quiet.edge } : undefined,
    colour: m?.colour ?? null,
  };
}

const plain: Say = (k, p) => k.replace(/\{(\w+)\}/g, (_, n: string) => p[n] ?? "");

export type Rule = "read" | "checkDigit" | "size" | "barHeight" | "quiet" | "colour" | "symbology" | "content" | "grade" | "print";
export type Issue = { rule: Rule; level: "fail" | "check"; text: string };
export type Verdict = "ok" | "check" | "fail";

/** What the grader says about one code. Measurements are null when they couldn't be taken. */
export type CodeReport = {
  page: number;
  /** ZXing's format name ("EAN13", "QRCode") and the name people use ("EAN-13", "QR code") */
  format: string;
  name: string;
  /** what it encodes, as decoded */
  text: string;
  /** what it means: the GTIN, the link, the element string in brackets */
  value: string;
  gs1: boolean;
  inverted: boolean;
  /** where on the page, 0–1 */
  box: Box;
  /** the code was found but not decoded (e.g. "ChecksumError") */
  error?: string;
  /** the digits of an EAN-2 or EAN-5 add-on read beside an EAN/UPC (GenSpecs §5.2.2.5); not checked */
  addOn?: string;
  /** the close-up looks like a photo of a printed pack: tones, quiet zones and grade aren't judged */
  photo: boolean;
  checkDigit: { ok: boolean; expected: string } | null;
  /** null without a print size */
  size: { xMm: number; magnification: number | null; minPct: number | null; maxPct: number | null; minMm: number | null; maxMm: number | null; context: string | null; widthMm: number | null; heightMm: number | null } | null;
  barHeight: { mm: number; neededMm: number | null } | null;
  /** clear space each side, in modules (X), and what the symbology needs */
  quiet: { left: number | null; right: number | null; top: number | null; bottom: number | null; need: { left: number; right: number } } | null;
  /** measured bar and space colours (sRGB) and the symbol contrast they give in red light, 0–1 */
  colour: { bar: [number, number, number]; space: [number, number, number]; contrast: number } | null;
  /** predicted ISO/IEC 15416 (linear) or 15415 (2D) grade from the artwork */
  grade: { letter: Letter; value: number; notation: string; limiting: string | null; required: number | null } | null;
  issues: Issue[];
  verdict: Verdict;
  /** one paragraph in plain words: what's wrong first, then what it reads and what was checked */
  summary: string;
};

/** Grade every code found on a file. `ctx.texts` (each page's text layer) lets it compare the digits printed under a code. */
export function gradeCodes(codes: CloseUpCode[], opts: QualityOptions & { say?: Say; unsizedHint?: string } = {}, ctx: CodeContext = {}): CodeReport[] {
  const say = opts.say ?? plain;
  const out: CodeReport[] = [];
  // only codes that are codes: ZXing also "finds" 2D symbols and DataBar in type and logos (evidence.ts)
  const kept = plausibleCodes(codes.map((x) => ({ ...x, corners: x.closeUp?.corners ?? null })));
  const read = kept.filter((k) => !k.code.error).map(({ code: c }) => ({ page: c.page, format: normFormat(c.format), text: c.text, gs1: !!c.gs1 }));
  for (const { code: c, evidence } of kept) {
    const name = formatName(c.format, !!c.gs1, c.text);
    const m = measureCloseUp(c);
    // a photo of a printed pack: what it encodes holds, its tones, clear space and grade are the camera's (photo.ts)
    const photo = !c.error && looksPhotographic(c);
    const cm = toCodeMeasure(c, m);
    const a = assessCode(cm);
    const spec = a.spec;
    const issues: Issue[] = [];
    const facts: string[] = [];
    const add = (rule: Rule, level: Issue["level"], text: string) => issues.push({ rule, level, text });
    const report: CodeReport = {
      page: c.page, format: c.format, name, text: c.text, value: (a.identity.value || c.text).replace(/\u001d/g, " "), gs1: !!c.gs1, inverted: !!c.inverted, box: c.box,
      ...(c.error ? { error: c.error } : {}), ...(c.addOn && !c.error ? { addOn: c.addOn } : {}), photo,
      checkDigit: null, size: null, barHeight: null, quiet: null, colour: null, grade: null, issues, verdict: "ok", summary: "",
    };

    // reading and check digit
    // an undecoded code only gets here when its bars decoded and the GTIN check digit itself is wrong
    if (evidence.checkDigit) {
      report.checkDigit = { ok: false, expected: evidence.checkDigit.expected };
      add("checkDigit", "fail", say("The check digit should be {digit}. Regenerate the barcode from the right number.", { digit: evidence.checkDigit.expected }));
    } else if (a.identity.checkDigit) {
      report.checkDigit = { ok: a.identity.checkDigit.ok, expected: a.identity.checkDigit.expected };
      if (!a.identity.checkDigit.ok) add("checkDigit", "fail", say("The check digit should be {digit}. Regenerate the barcode from the right number.", { digit: a.identity.checkDigit.expected }));
    }

    // size
    const x = cm.xMm ?? null;
    const range = spec?.x;
    const magnified = !!spec && MAGNIFIED.test(spec.id) && !!range?.nominal;
    const advice: string[] = [];
    if (cm.sized && x) {
      const pctOf = magnified ? Math.round((x / range!.nominal!) * 100) : null;
      const lo = magnified ? Math.round((range!.min / range!.nominal!) * 100) : null, hi = magnified ? Math.round((range!.max / range!.nominal!) * 100) : null;
      report.size = { xMm: x, magnification: pctOf, minPct: lo, maxPct: hi, minMm: range?.min ?? null, maxMm: range?.max ?? null, context: range?.context ?? null, widthMm: cm.widthMm ?? null, heightMm: cm.heightMm ?? null };
    }
    if (cm.sized && x && range) {
      const pctOf = report.size!.magnification, lo = report.size!.minPct, hi = report.size!.maxPct;
      // the limits allow 0.005 mm of measuring tolerance
      if (pctOf !== null && lo !== null && hi !== null) {
        facts.push(say("{code} at {pct}% (X {x} mm)", { code: name, pct: String(pctOf), x: x.toFixed(3) }));
        if (x < range.min - 0.005) add("size", "fail", say("Below GS1's {lo}–{hi}% for {where}. Make it at least {lo}%.", { pct: String(pctOf), lo: String(lo), hi: String(hi), where: range.context }));
        else if (x > range.max + 0.005) add("size", "fail", say("Above GS1's {lo}–{hi}% for {where}.", { pct: String(pctOf), lo: String(lo), hi: String(hi), where: range.context }));
        else if (x < range.nominal! * NEAR_MIN) advice.push(say("At under 90% of the target size, ask your printer for the smallest size their press holds.", {}));
      } else {
        facts.push(say("{code}, X {x} mm", { code: name, x: x.toFixed(3) }));
        if (x < range.min - 0.005) add("size", "fail", say("Its modules are {x} mm, below GS1's {min}–{max} mm for {where}.", { x: x.toFixed(3), min: String(range.min), max: String(range.max), where: range.context }));
        else if (x > range.max + 0.005) add("size", "fail", say("Its modules are {x} mm, above GS1's {min}–{max} mm for {where}. Make it smaller.", { x: x.toFixed(3), min: String(range.min), max: String(range.max), where: range.context }));
      }
    }
    const unsized = !cm.sized && !c.error && !photo;

    // bar height (linear)
    if (!photo && cm.sized && x && cm.barHeightMm && !spec?.matrix) report.barHeight = { mm: cm.barHeightMm, neededMm: null };
    const need = !photo && cm.sized && x && cm.barHeightMm ? barHeightNeeded(spec, x) : null;
    const isDataBar = normFormat(c.format) === "DataBar";
    // a stacked DataBar is measured on one row, not the whole symbol (GenSpecs Table 5-44 asks 95X of
    // Stacked Omnidirectional in all): only a row under 33X, DataBar Stacked's 5X and 7X rows, is said
    const rowOnly = !!c.stacked && !(isDataBar && x && cm.barHeightMm && cm.barHeightMm < 33 * x * 0.95);
    if (need !== null && x && cm.barHeightMm && !rowOnly) {
      const h = cm.barHeightMm;
      report.barHeight = { mm: h, neededMm: need };
      // GS1 DataBar under its 33X symbology height (GenSpecs §5.5.2.1.1) is DataBar Truncated (13X,
      // §5.5.2.1.2) or one row of DataBar Stacked (§5.5.2.1.3): symbols of their own, not for tills.
      // From 33X to 46X it is an Omnidirectional too short for retail POS (Table 5-44 note ****).
      if (isDataBar && h < 33 * x * 0.95) {
        if (!c.stacked && h < 13 * x * 0.95 && h > 7 * x * 1.05) add("barHeight", "fail", say("The bars are {h} mm tall; a single-row GS1 DataBar needs at least {need} mm (13X).", { h: h.toFixed(1), need: (13 * x).toFixed(1) }));
        else add("barHeight", "check", say("This is a short GS1 DataBar ({h} mm tall: the Stacked or the 13X single-row form). Retail tills' omnidirectional scanners don't read those; GS1 allows them on small items read by imagers. For a till, use DataBar Omnidirectional ({need} mm tall at this size) or an EAN-13.", { h: h.toFixed(1), need: need.toFixed(1) }));
      } else if (isDataBar && h < need * 0.95) add("barHeight", "fail", say("The bars are {h} mm tall. At retail tills GS1 DataBar Omnidirectional must be 46X tall, {need} mm at this size, not the square 33X.", { h: h.toFixed(1), need: need.toFixed(1) }));
      else if (h < need * 0.95) add("barHeight", "fail", say("The bars are {h} mm tall; at this size they should be {need} mm. Shortened bars make it hard to scan.", { h: h.toFixed(1), need: need.toFixed(1) }));
    }

    // quiet zones
    if (!photo && spec && cm.quiet) {
      report.quiet = { left: cm.quiet.left, right: cm.quiet.right, top: cm.quiet.top ?? null, bottom: cm.quiet.bottom ?? null, need: { left: spec.quiet.left, right: spec.matrix ? spec.quiet.left : spec.quiet.right } };
      const sides: ["left" | "right" | "top" | "bottom", number][] = spec.matrix
        ? [["left", spec.quiet.left], ["right", spec.quiet.left], ["top", spec.quiet.left], ["bottom", spec.quiet.left]]
        : [["left", spec.quiet.left], ["right", spec.quiet.right]];
      const short = sides.filter(([side, need]) => cm.quiet![side] != null && cm.quiet![side]! < need - 0.5);
      if (short.length) {
        const list = short.map(([side, need]) => say("{side} {got}X of {need}X", { side: say(side, {}), got: Math.max(0, cm.quiet![side]!).toFixed(1), need: String(need) })).join(", ");
        add("quiet", "fail", say("Not enough clear space around it ({list}). Move nearby artwork or text away.", { list }));
      }
    }

    // colour: reversed here; everything else in red light by colour.ts (via the rules below)
    if (!photo && m?.colour) report.colour = { bar: m.colour.bar.map(Math.round) as [number, number, number], space: m.colour.space.map(Math.round) as [number, number, number], contrast: estimateContrast(m.colour.bar, m.colour.space).sc };
    const colourRow = a.rows.find((r) => r.label === "Colour");
    if (c.inverted && !c.error && spec?.matrix) add("colour", "check", say("Light modules on a dark background: many phone cameras and retail scanners can't read reversed codes.", {}));
    else if (colourRow && colourRow.state !== "ok" && (/Reversed/.test(colourRow.value) || /Light bars/.test(colourRow.note ?? ""))) add("colour", "fail", say("Light bars on a dark background: retail scanners don't read reversed barcodes.", {}));

    // GS1's rules for the symbology, red-light colour, the digits under it, its prefix and the other codes (rules.ts)
    const rules = c.error ? null : codeRuleProblems(c, photo && m ? { ...m, colour: null, hriInk: null } : m, read, ctx, say);
    if (rules) for (const p of rules.problems) add(p.rule, p.level, p.text);

    // what it reads
    const link = c.error ? null : codeLink(c.text);
    const shown = report.value.slice(0, 200);
    const reads = c.error ? "" : link ? say("opens {link}", { link }) : rules?.form === "rectangular" ? say("reads {value} (rectangular)", { value: shown }) : c.addOn ? say("reads {value} with add-on {addOn}", { value: shown, addOn: c.addOn }) : say("reads {value}", { value: shown });

    // predicted print-quality grade, bar width reduction (quality.ts)
    const q = c.error ? null : photo ? null : codeQuality(c, m, spec, x, say, opts);
    if (q?.grade && q.notation) report.grade = { letter: letterOf(q.grade.value), value: Math.round(q.grade.value * 10) / 10, notation: q.notation, limiting: q.grade.limiting, required: q.required };
    for (const p of q?.issues ?? []) add(p.rule, p.level, p.text);
    const notes = [...advice, ...(photo && !c.error ? [say("It's a photo of a printed pack: the grader reads what the code encodes, and predicts print quality only from artwork.", {})] : []), ...(q?.facts ?? [])];
    const extra = notes.length ? ` ${notes.join(" ")}` : "";

    const lead = facts[0] ?? name;
    const hint = unsized ? ` ${opts.unsizedHint ?? say("The file has no print size: give its printed width to measure the code's size.", {})}` : "";
    const problems = issues.map((i) => i.text);
    report.summary = problems.length
      ? `${lead}: ${problems.join(" ")}${reads ? ` (${reads})` : ""}${hint}${extra}`
      : `${lead}${reads ? ` ${reads}` : ""}.${cm.sized && x && !photo ? ` ${say("Size, bar height, clear space and contrast look right.", {})}` : hint}${extra}`;
    report.verdict = issues.some((i) => i.level === "fail") ? "fail" : issues.length ? "check" : "ok";
    out.push(report);
  }
  return out;
}
