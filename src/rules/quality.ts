// What the grader adds beyond size and clear space (check.ts calls in here): the
// predicted print-quality grade from the artwork (grade.ts, ISO/IEC 15416 and 15415),
// the bar width reduction drawn into the bars (print.ts), where the print
// size came from, and reversed codes measured with their colours swapped back.
import { aztecModules, type Measured, type Pt } from "./measure.js";
import {
  barWidthReduction, GRADED_MATRIX, gradeLinear, gradeMatrix, gradeNotation, gradeSpecFor, letterOf, matrixGridOf,
  type LinearGrade, type LinearParam, type MatrixGrade, type MatrixParam,
} from "./grade.js";
import { bwrNote, type PrintProcess } from "./print.js";
import { isItf14, type SymbolSpec } from "./symbols.js";

type Say = (key: string, params: Record<string, string>) => string;

/** Where a file's print size came from when it isn't the file's own resolution. */
export type ScaleSource = { from: "artboard" } | { from: "printWidth"; widthMm: number };
export type QualityOptions = { scale?: ScaleSource | null; process?: PrintProcess | null };

/** A code as barcode-check hands it over. */
type Code = {
  format: string; text?: string; gs1?: boolean; inverted?: boolean; stacked?: boolean; error?: string; modules: number; version?: number | null; grid?: { cols: number; rows: number } | null; ecLevel?: string | null;
  closeUp: { data: Uint8ClampedArray; width: number; height: number; corners: { x: number; y: number }[]; pxPerMm: number | null } | null;
};

/** The close-up with light and dark swapped, so a reversed code measures like a normal one. */
export function invertPixels(data: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) { out[i] = 255 - data[i]!; out[i + 1] = 255 - data[i + 1]!; out[i + 2] = 255 - data[i + 2]!; out[i + 3] = data[i + 3]!; }
  return out;
}

/**
 * Modules across a 2D code, when they are known: QR and Micro QR from the version, Data Matrix
 * and rMQR from the size ZXing states, Aztec from its layers and bullseye. 0 when they aren't
 * (MaxiCode, or an Aztec whose form can't be told): then no X-dimension is reported.
 */
export function matrixModules(c: Pick<Code, "format" | "version" | "grid" | "closeUp">): number {
  const g = matrixGridOf(c.format, c.version, c.grid);
  if (g) return g.cols;
  if (c.format === "Aztec" && c.version && c.closeUp?.corners.length === 4) return aztecModules(c.closeUp, c.closeUp.corners, c.version) ?? 0;
  return 0;
}

const PARAM: Record<LinearParam | MatrixParam, string> = {
  decode: "decode", rmin: "reflectance minimum", sc: "symbol contrast", ecmin: "edge contrast", mod: "modulation", defects: "defects",
  decodability: "decodability", fpd: "fixed pattern damage", an: "axial non-uniformity", gn: "grid non-uniformity", uec: "unused error correction",
};

export type Quality = {
  grade: LinearGrade | MatrixGrade | null;
  /** "2.8/06/660" */
  notation: string | null;
  /** the lowest grade GS1 accepts for this symbol in its application; null where GS1 sets none */
  required: number | null;
  /** bar width reduction drawn into the bars, mm (linear codes with a print size) */
  bwrMm: number | null;
  /** findings, each under the rule it belongs to */
  issues: { rule: "grade" | "print"; level: "fail" | "check"; text: string }[];
  facts: string[];
};

/**
 * The grade, bar width reduction and scale notes for one code. `m` was measured on the close-up
 * as barcode-check prepared it (inverted for a reversed code); `xMm` is null without a print size.
 */
export function codeQuality(c: Code, m: Measured | null, spec: SymbolSpec | null, xMm: number | null, say: Say, o: QualityOptions = {}): Quality {
  const out: Quality = { grade: null, notation: null, required: null, bwrMm: null, issues: [], facts: [] };
  if (!c.closeUp || c.closeUp.corners.length !== 4) return out;
  const k = c.closeUp.pxPerMm;
  const matrix = !!spec?.matrix || /QR|DataMatrix|Aztec|MaxiCode|PDF417/.test(c.format);
  // a 2D symbology whose fixed patterns and error correction aren't modelled here (Aztec, MaxiCode,
  // Micro QR, rMQR, PDF417): a grade worked out on the wrong structure would be a false verdict
  if (matrix && !GRADED_MATRIX.test(c.format)) {
    out.facts.push(say("A print-quality grade isn't predicted for this symbology.", {}));
    return out;
  }
  if (!m?.xPx) return out;
  // 2D symbologies allow light-on-dark (ISO/IEC 15415 grades them with reflectance reversed); a
  // reversed linear code is graded as a scanner sees it, dark quiet zones and all: it doesn't decode
  const data = c.inverted && matrix ? invertPixels(c.closeUp.data) : c.closeUp.data;
  const crop = { data, width: c.closeUp.width, height: c.closeUp.height };
  // ZXing calls ITF-14 "ITF": fourteen digits with a GS1 check digit are an ITF-14, with its own grade and aperture
  const format = isItf14(c.format, c.text ?? "") ? "ITF14" : c.format;
  // a 2D code GS1 specifies: GS1 data, or a GS1 Digital Link URI (the specs that carry an X range)
  const gs = gradeSpecFor(format, !!c.gs1, xMm, !!spec?.matrix && !!spec.x);
  out.required = gs.required;
  // the aperture GS1 names, in this close-up's pixels; without a print size, its share of X
  const aperturePx = gs.apertureMm && k ? gs.apertureMm * k : gs.apertureX * m.xPx;
  const apertureMm = gs.apertureMm && k ? gs.apertureMm : k ? (gs.apertureX * m.xPx) / k : null;
  try {
    if (matrix) {
      const grid = matrixGridOf(c.format, c.version, c.grid);
      if (grid) out.grade = gradeMatrix(crop, c.closeUp.corners, { format: c.format, cols: grid.cols, rows: grid.rows, aperturePx, ecLevel: c.ecLevel, decoded: !c.error });
    } else if (spec) {
      // a stacked GS1 DataBar (the finder says so, or it's taller than wide as measure.ts reads it) is graded row by row
      const [TL, TR, , BL] = m.shapes.symbol as [Pt, Pt, Pt, Pt];
      const stacked = c.format.startsWith("DataBar") && (!!c.stacked || Math.hypot(BL.x - TL.x, BL.y - TL.y) > 0.6 * Math.hypot(TR.x - TL.x, TR.y - TL.y));
      out.grade = gradeLinear(crop, m.shapes.symbol, { format, xPx: m.xPx, aperturePx, quiet: scanQuiet(spec.quiet, m, aperturePx), stacked });
      // bar width reduction needs millimetres, and a normal (not reversed) code: reversed bars are the substrate
      if (k && !c.inverted) { const px = barWidthReduction(crop, m.shapes.symbol, { format: c.format, xPx: m.xPx, quiet: spec.quiet }); out.bwrMm = px === null ? null : px / k; }
    }
  } catch {
    out.grade = null;
  }

  if (out.grade) {
    const g = out.grade;
    out.notation = gradeNotation(g.value, apertureMm);
    const params = { grade: letterOf(g.value), value: out.notation };
    // where GS1 sets no minimum, 1.5 (C) is this package's own line for a warning
    const need = gs.required ?? 1.5;
    if (g.value < need - 1e-9) {
      // a scan that can't decode because something sits in the quiet zone or breaks a bar says so
      const crowded = g.kind === "linear" && g.limiting === "decode" && g.scans.some((s) => s.decodeWhy === "elements");
      const reversed = g.kind === "linear" && !!c.inverted;
      const lowest = reversed ? say("decode (light bars on a dark background)", {}) : crowded ? say("decode (something in the clear space, or a broken bar)", {}) : g.limiting ? say(PARAM[g.limiting], {}) : "";
      out.issues.push({ rule: "grade", level: "fail", text: gs.required !== null
        ? say("Predicted print-quality grade from the artwork: {grade} ({value}), below the {need} GS1 asks for. Lowest: {param}.", { ...params, need: `${letterOf(need)} (${need.toFixed(1)})`, param: lowest })
        : say("Predicted print-quality grade from the artwork: {grade} ({value}), below C, the grade most scanning needs. Lowest: {param}.", { ...params, param: lowest }) });
    } else {
      out.facts.push(c.inverted
        ? say("Predicted print-quality grade from the artwork, with its colours swapped: {grade} ({value}).", params)
        : say("Predicted print-quality grade from the artwork: {grade} ({value}).", params));
    }
  }

  // the bar width adjustment drawn into the bars, stated as measured (print.ts): never judged
  const note = bwrNote(out.bwrMm);
  if (note) {
    const mm = Math.abs(note.mm).toFixed(3);
    out.facts.push(note.kind === "narrower"
      ? say("Bars are drawn {mm} mm narrower than nominal (bar width reduction).", { mm })
      : say("Bars are drawn {mm} mm wider than nominal.", { mm }));
  } else if (out.bwrMm !== null && o.process) {
    out.facts.push(say("Bars are drawn at nominal width: no bar width adjustment.", {}));
  }
  if (out.bwrMm !== null && o.process) out.facts.push(say("Print process given: {process}. The adjustment a press needs comes from the printer's press test.", { process: o.process }));

  // where the size came from, when the file didn't say
  if (k && o.scale?.from === "printWidth") out.facts.push(say("Size from the {width} mm printed width you entered.", { width: String(Math.round(o.scale.widthMm * 10) / 10) }));
  else if (k && o.scale?.from === "artboard") out.facts.push(say("Size from the file's artboard.", {}));
  return out;
}

/**
 * How far each scan runs into the clear space, in X: the symbology's quiet zone, except inside an
 * ITF-14 bearer frame (GS1 General Specifications §5.3.2.4), whose vertical bars sit right at the
 * quiet zone's outer edge. A verifier scans inside the frame, so the scan stops short of it by the
 * aperture's radius instead of reading the frame as a bar.
 */
export function scanQuiet(quiet: { left: number; right: number }, m: Pick<Measured, "bearer" | "quiet" | "xPx">, aperturePx: number): { left: number; right: number } {
  const x = m.xPx;
  if (!m.bearer || !x) return quiet;
  const inside = (side: "left" | "right") => {
    const clear = m.quiet[side];
    if (!m.bearer![side] || clear == null) return quiet[side];
    return Math.max(1, Math.min(quiet[side], clear - aperturePx / 2 / x - 0.25));
  };
  return { left: inside("left"), right: inside("right") };
}
