// The grader in a browser: pdf.js draws onto an OffscreenCanvas (or a <canvas>), the browser
// decodes PNG, JPEG and SVG, and ZXing runs as WebAssembly. Nothing leaves the page.
//
//   import { configure, gradeBytes } from "barcode-grader/browser";
//   configure({ pdfWorkerSrc, zxingWasmUrl });   // where your bundler put pdf.worker.mjs and zxing_reader.wasm
//   const report = await gradeBytes(new Uint8Array(await file.arrayBuffer()));
import * as pdfjs from "pdfjs-dist";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { gradeSource, imageScale, svgAtSize, svgPxPerMm, svgSizeMm, type FileReport, type GradeOptions } from "./core.js";
import { imageMeta, sniff } from "./image-meta.js";
import { pdfSource } from "./pdf.js";
import { makeReader, type ReadBarcodes } from "./zxing.js";
import type { ImageSource, RGBA } from "./find.js";

export type { FileReport, GradeOptions } from "./core.js";
export type { CodeReport, Issue, Verdict, Rule } from "./rules/check.js";
export { formatReport } from "./format.js";
// the report formats (report/): text, JSON, SARIF, HTML, Markdown and JUnit, from one file's report or several
export { FORMATS, SCHEMA_VERSION, VERSION, applyMinGrade, countResults, formatAs, formatHtml, formatJson, formatJunit, formatMarkdown, formatSarif, formatText, isGraded, toJsonReport, toSarif, verdictLine } from "./report/index.js";
export type { Counts, FailOn, FailedFile, FileResult, Format, FormatOptions, GradedFile, HtmlOptions, JsonReport, JunitOptions, MarkdownOptions, MinGrade, SarifOptions, TextOptions } from "./report/index.js";

let configured = false;
/** Where pdf.js's worker and ZXing's wasm file are served from. */
export function configure(o: { pdfWorkerSrc: string; zxingWasmUrl: string; standardFontDataUrl?: string }) {
  pdfjs.GlobalWorkerOptions.workerSrc = o.pdfWorkerSrc;
  prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? o.zxingWasmUrl : prefix + path) } });
  fontUrl = o.standardFontDataUrl;
  configured = true;
}
let fontUrl: string | undefined;

/**
 * In a Web Worker there is no document, and pdf.js reaches for one for its scratch canvases (soft
 * masks, patterns), its SVG filters and its fonts. There it is given OffscreenCanvas scratch
 * canvases, no filters (as in Node) and the worker's own font set. On a page nothing changes.
 */
function withoutDocument(): Record<string, unknown> {
  if (typeof document !== "undefined" || typeof OffscreenCanvas === "undefined") return {};
  class CanvasFactory {
    #hwa: boolean;
    constructor({ enableHWA = false }: { enableHWA?: boolean } = {}) { this.#hwa = enableHWA; }
    create(width: number, height: number) {
      if (width <= 0 || height <= 0) throw new Error("Invalid canvas size");
      const canvas = new OffscreenCanvas(width, height);
      return { canvas, context: canvas.getContext("2d", { willReadFrequently: !this.#hwa }) };
    }
    reset(c: { canvas: OffscreenCanvas | null }, width: number, height: number) {
      if (!c.canvas) throw new Error("Canvas is not specified");
      if (width <= 0 || height <= 0) throw new Error("Invalid canvas size");
      c.canvas.width = width; c.canvas.height = height;
    }
    destroy(c: { canvas: OffscreenCanvas | null; context: unknown }) {
      if (!c.canvas) throw new Error("Canvas is not specified");
      c.canvas.width = 0; c.canvas.height = 0;
      c.canvas = null; c.context = null;
    }
  }
  class FilterFactory {
    addFilter() { return "none"; }
    addHCMFilter() { return "none"; }
    addAlphaFilter() { return "none"; }
    addLuminosityFilter() { return "none"; }
    addHighlightHCMFilter() { return "none"; }
    destroy() {}
  }
  const fonts = (globalThis as { fonts?: unknown }).fonts;
  return { CanvasFactory, FilterFactory, ...(fonts ? { ownerDocument: { fonts } } : {}) };
}

function makeCanvas(w: number, h: number) {
  if (typeof OffscreenCanvas !== "undefined") { const canvas = new OffscreenCanvas(w, h); return { canvas, context: canvas.getContext("2d", { willReadFrequently: true })! }; }
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  return { canvas, context: canvas.getContext("2d", { willReadFrequently: true })! };
}

async function pixels(draw: CanvasImageSource, w: number, h: number): Promise<RGBA> {
  const { context } = makeCanvas(w, h);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, w, h);
  context.drawImage(draw, 0, 0, w, h);
  const d = context.getImageData(0, 0, w, h);
  return { data: d.data, width: w, height: h };
}

async function loadSvg(svg: string, w: number, h: number): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.width = w; img.height = h;
    await new Promise<void>((ok, fail) => { img.onload = () => ok(); img.onerror = () => fail(new Error("The SVG couldn't be drawn.")); img.src = url; });
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function decodeImage(bytes: Uint8Array, kind: "png" | "jpeg" | "svg", o: GradeOptions): Promise<ImageSource> {
  if (kind === "svg") {
    const text = new TextDecoder().decode(bytes);
    const mm = svgSizeMm(text);
    const k = mm ? svgPxPerMm(mm) : null;
    const w = mm && k ? Math.round(mm.w * k) : 1200, h = mm && k ? Math.round(mm.h * k) : 1200;
    const img = await loadSvg(svgAtSize(text, w, h, mm), w, h);
    return { kind: "image", image: await pixels(img, w, h), pxPerMm: o.widthMm ? w / o.widthMm : mm ? w / mm.w : null };
  }
  const meta = imageMeta(bytes);
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart]), { colorSpaceConversion: "default" } as ImageBitmapOptions);
  return { kind: "image", image: await pixels(bmp, bmp.width, bmp.height), pxPerMm: imageScale(bmp.width, meta.dpi, o), camera: meta.camera };
}

/** Grade every barcode and 2D code in a PDF, PNG, JPEG or SVG. */
export async function gradeBytes(bytes: Uint8Array, o: GradeOptions = {}): Promise<FileReport> {
  if (!configured) throw new Error("Call configure() first with the pdf.js worker and ZXing wasm URLs.");
  const kind = sniff(bytes);
  if (!kind) throw new Error("Not a PDF, PNG, JPEG or SVG file.");
  const read = makeReader(readBarcodes as unknown as ReadBarcodes);
  if (kind === "pdf") {
    // pdf.js takes ownership of the buffer it is given
    const src = await pdfSource(pdfjs as never, bytes.slice(), makeCanvas, { ...(fontUrl ? { standardFontDataUrl: fontUrl } : {}), ...withoutDocument() });
    try { return await gradeSource(src, read, o); } finally { await src.close(); }
  }
  return gradeSource(await decodeImage(bytes, kind, o), read, o);
}

/** A part of a page, as fractions of it (0–1), the same shape as a code's `box`. */
export type PreviewRegion = { x: number; y: number; w: number; h: number };
/** A file opened for showing on screen: draw a page, or a part of one, as a viewer shows it. */
export type Preview = {
  kind: "pdf" | "image";
  pages: number;
  /** a page's size: points for a PDF, pixels for a picture */
  size(page?: number): Promise<{ w: number; h: number }>;
  /**
   * Draw a page (or `region` of it) onto a new <canvas>, its longer side `maxPx` pixels (default
   * 1600; a picture is never drawn larger than it is). A code's `box` maps straight onto the
   * whole-page canvas: left = box.x × width, top = box.y × height.
   */
  draw(page?: number, o?: { maxPx?: number; region?: PreviewRegion }): Promise<HTMLCanvasElement>;
  close(): Promise<void>;
};

function domCanvas(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w)); canvas.height = Math.max(1, Math.round(h));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

const clampRegion = (r?: PreviewRegion): PreviewRegion => {
  if (!r) return { x: 0, y: 0, w: 1, h: 1 };
  const x = Math.min(Math.max(r.x, 0), 1), y = Math.min(Math.max(r.y, 0), 1);
  return { x, y, w: Math.max(1e-6, Math.min(r.x + r.w, 1) - x), h: Math.max(1e-6, Math.min(r.y + r.h, 1) - y) };
};

/**
 * Open a PDF, PNG, JPEG or SVG for display, with the same pdf.js that grades it, so the boxes in a
 * report line up with what is drawn. Call `close()` when done.
 */
export async function openPreview(bytes: Uint8Array): Promise<Preview> {
  if (!configured) throw new Error("Call configure() first with the pdf.js worker and ZXing wasm URLs.");
  const kind = sniff(bytes);
  if (!kind) throw new Error("Not a PDF, PNG, JPEG or SVG file.");
  if (kind === "pdf") {
    const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0, ...(fontUrl ? { standardFontDataUrl: fontUrl } : {}) }).promise;
    const page = (n: number) => doc.getPage(Math.min(Math.max(1, n), doc.numPages));
    return {
      kind: "pdf",
      pages: doc.numPages,
      async size(n = 1) { const v = (await page(n)).getViewport({ scale: 1 }); return { w: v.width, h: v.height }; },
      async draw(n = 1, o = {}) {
        const p = await page(n);
        const v = p.getViewport({ scale: 1 });
        const r = clampRegion(o.region);
        const scale = (o.maxPx ?? 1600) / Math.max(r.w * v.width, r.h * v.height);
        const px0 = Math.floor(r.x * v.width * scale), py0 = Math.floor(r.y * v.height * scale);
        const { canvas, context } = domCanvas(r.w * v.width * scale, r.h * v.height * scale);
        await p.render({ canvasContext: context, canvas, viewport: p.getViewport({ scale, offsetX: -px0, offsetY: -py0 }), background: "#ffffff", annotationMode: 1 } as never).promise;
        return canvas;
      },
      async close() { await doc.destroy(); },
    };
  }
  let src: CanvasImageSource, w: number, h: number;
  if (kind === "svg") {
    const text = new TextDecoder().decode(bytes);
    const mm = svgSizeMm(text);
    // a screenful is enough to look at; the aspect is the one the grader measures on
    const k = mm ? Math.min(svgPxPerMm(mm), 2400 / Math.max(mm.w, mm.h)) : null;
    w = mm && k ? Math.round(mm.w * k) : 1200; h = mm && k ? Math.round(mm.h * k) : 1200;
    src = await loadSvg(svgAtSize(text, w, h, mm), w, h);
  } else {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart]), { colorSpaceConversion: "default" } as ImageBitmapOptions);
    src = bmp; w = bmp.width; h = bmp.height;
  }
  return {
    kind: "image",
    pages: 1,
    async size() { return { w, h }; },
    async draw(_n = 1, o = {}) {
      const r = clampRegion(o.region);
      const sw = r.w * w, sh = r.h * h;
      const scale = kind === "svg" ? (o.maxPx ?? 1600) / Math.max(sw, sh) : Math.min(1, (o.maxPx ?? 1600) / Math.max(sw, sh));
      const { canvas, context } = domCanvas(sw * scale, sh * scale);
      context.imageSmoothingQuality = "high";
      context.drawImage(src, r.x * w, r.y * h, sw, sh, 0, 0, canvas.width, canvas.height);
      return canvas;
    },
    async close() { if ("close" in src) (src as ImageBitmap).close(); },
  };
}
