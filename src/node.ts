// The grader in Node: pdf.js draws PDF pages onto @napi-rs/canvas, the same canvas decodes PNG,
// JPEG and SVG, and ZXing runs from the zxing-wasm binary shipped in node_modules (nothing is
// fetched from the network).
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import { gradeSource, imageScale, svgAtSize, svgPxPerMm, svgSizeMm, type FileReport, type GradeOptions } from "./core.js";
import { imageMeta, sniff } from "./image-meta.js";
import { pdfSource } from "./pdf.js";
import { makeReader, type ReadBarcodes } from "./zxing.js";
import type { ImageSource, Reader } from "./find.js";

export type { FileReport, GradeOptions } from "./core.js";
export type { CodeReport, Issue, Verdict, Rule } from "./rules/check.js";

const require = createRequire(import.meta.url);
let reader: Promise<Reader> | null = null;

/** ZXing, loaded once, from the local wasm file. */
export function nodeReader(): Promise<Reader> {
  reader ??= (async () => {
    const z = await import("zxing-wasm/reader");
    const wasm = await readFile(require.resolve("zxing-wasm/reader/zxing_reader.wasm"));
    await z.prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer }, fireImmediately: true });
    return makeReader(z.readBarcodes as unknown as ReadBarcodes);
  })();
  return reader;
}

const makeCanvas = (w: number, h: number) => { const canvas = createCanvas(w, h); return { canvas, context: canvas.getContext("2d") }; };

async function pdfjs() {
  // the legacy build runs in Node without browser globals
  return import("pdfjs-dist/legacy/build/pdf.mjs");
}

function pdfAssets() {
  const root = dirname(require.resolve("pdfjs-dist/package.json"));
  // Folders as plain paths, not file:// addresses: in Node pdf.js reads these with fs.readFile, which
  // takes a file:// string for a relative path and fails. Without its bundled fonts pdf.js drew text
  // in a font that isn't embedded (Helvetica, Arial…) with whatever the machine had installed:
  // Helvetica on a Mac, nothing at all on a bare Linux server.
  const dir = (p: string) => join(root, p) + "/";
  return { standardFontDataUrl: dir("standard_fonts"), cMapUrl: dir("cmaps"), cMapPacked: true, wasmUrl: dir("wasm"), iccUrl: dir("iccs") };
}

/**
 * The family SVG text is drawn in when it names Helvetica, Arial or a generic family, or a family
 * the machine doesn't have: Liberation Sans, the font pdf.js ships and draws non-embedded Helvetica
 * and Arial with in a PDF (metric-compatible with Arial). Registered under a name of its own so a
 * system Helvetica can't take its place: an SVG's text renders the same on a Mac and on a Linux
 * server without fonts, where it otherwise wasn't drawn at all. A family the machine does have
 * (other than Helvetica and Arial) is still drawn in that font, so it can differ between machines.
 */
const SVG_SANS = "BarcodeGraderLiberationSans";
let svgFonts = false;
function registerSvgFonts() {
  if (svgFonts) return;
  svgFonts = true;
  const dir = join(dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts");
  for (const style of ["Regular", "Bold", "Italic", "BoldItalic"]) GlobalFonts.registerFromPath(join(dir, `LiberationSans-${style}.ttf`), SVG_SANS);
}
/** Families drawn in Liberation Sans whatever the machine has: Helvetica (and Helvetica Neue), Arial and the generic names. */
const MAPPED = /^(helvetica|helvetica neue|arial|sans-serif|serif|monospace|system-ui|ui-sans-serif|cursive|fantasy)$/i;

/**
 * The SVG with each font-family as one family the renderer can draw. @napi-rs/canvas (Skia's SVG
 * module) takes a font-family value as a single name, with no fallback list and no quotes, and
 * draws a name it doesn't find in its default font (none on a bare Linux): so each value becomes
 * the first family that is installed and not MAPPED, or else SVG_SANS. Text with no family of its
 * own inherits SVG_SANS from the root.
 */
export function svgWithFallbackFont(svg: string, installed: (family: string) => boolean = (f) => GlobalFonts.has(f)): string {
  const pick = (v: string) => {
    const first = v.split(",").map((n) => n.trim().replace(/^["']|["']$/g, "")).find(Boolean) ?? "";
    return first && !MAPPED.test(first) && installed(first) ? first : SVG_SANS;
  };
  const css = (v: string) => v.replace(/(font-family\s*:\s*)([^;}]+)/gi, (_, a: string, f: string) => `${a}${pick(f)}`);
  return svg
    // attributes: font-family="…"
    .replace(/(\sfont-family\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (_, a: string, dq?: string, sq?: string) => (dq !== undefined ? `${a}"${pick(dq)}"` : `${a}'${pick(sq ?? "")}'`))
    // CSS: font-family: … in style attributes and <style> elements
    .replace(/(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/gi, (_, a: string, q: string, v: string) => `${a}${q}${css(v)}${q}`)
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, a: string, v: string, z: string) => `${a}${css(v)}${z}`)
    .replace(/<svg\b[^>]*>/i, (tag) => (/\sfont-family\s*=/i.test(tag) ? tag : tag.replace(/<svg/i, `<svg font-family="${SVG_SANS}"`)));
}

async function decodeImage(bytes: Uint8Array, kind: "png" | "jpeg" | "svg", o: GradeOptions): Promise<ImageSource> {
  if (kind === "svg") {
    registerSvgFonts();
    const text = svgWithFallbackFont(new TextDecoder().decode(bytes));
    const mm = svgSizeMm(text);
    const k = mm ? svgPxPerMm(mm) : null;
    const probe = await loadImage(Buffer.from(text));
    const w = mm && k ? Math.round(mm.w * k) : probe.width, h = mm && k ? Math.round(mm.h * k) : probe.height;
    const img = mm && k ? await loadImage(Buffer.from(svgAtSize(text, w, h, mm))) : probe;
    const c = createCanvas(w, h), ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h);
    const pxPerMm = o.widthMm ? w / o.widthMm : mm ? w / mm.w : null;
    return { kind: "image", image: { data: new Uint8ClampedArray(d.data.buffer), width: w, height: h }, pxPerMm };
  }
  const meta = imageMeta(bytes);
  const img = await loadImage(Buffer.from(bytes));
  const c = createCanvas(img.width, img.height), ctx = c.getContext("2d");
  // transparency flattened on white, as a PDF close-up is drawn
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, img.width, img.height);
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height);
  return { kind: "image", image: { data: new Uint8ClampedArray(d.data.buffer), width: img.width, height: img.height }, pxPerMm: imageScale(img.width, meta.dpi, o), camera: meta.camera };
}

/** Grade every barcode and 2D code in a PDF, PNG, JPEG or SVG (a path or its bytes). */
export async function gradeFile(input: string | Uint8Array, o: GradeOptions = {}): Promise<FileReport> {
  const bytes = typeof input === "string" ? new Uint8Array(await readFile(input)) : input;
  const kind = sniff(bytes);
  if (!kind) throw new Error("Not a PDF, PNG, JPEG or SVG file.");
  const read = await nodeReader();
  if (kind === "pdf") {
    const src = await pdfSource(await pdfjs() as never, bytes, makeCanvas, pdfAssets());
    try { return await gradeSource(src, read, o); } finally { await src.close(); }
  }
  return gradeSource(await decodeImage(bytes, kind, o), read, o);
}

export { formatReport } from "./format.js";
export { gradeCodes } from "./rules/check.js";
export { findCodes } from "./find.js";

// the report formats (report/): text, JSON, SARIF, HTML, Markdown and JUnit, from one file's report or several
export { FORMATS, SCHEMA_VERSION, VERSION, applyMinGrade, countResults, formatAs, formatHtml, formatJson, formatJunit, formatMarkdown, formatSarif, formatText, isGraded, toJsonReport, toSarif, verdictLine } from "./report/index.js";
export type { Counts, FailOn, FailedFile, FileResult, Format, FormatOptions, GradedFile, HtmlOptions, JsonReport, JunitOptions, MarkdownOptions, MinGrade, SarifOptions, TextOptions } from "./report/index.js";
