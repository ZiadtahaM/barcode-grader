// A PDF as a PageSource, drawn by pdf.js onto whatever canvas the environment has (node.ts passes
// @napi-rs/canvas, browser.ts an OffscreenCanvas). Page units are points, origin top-left, with
// the page's rotation applied, as a viewer shows it.
import type { PageSource, Region, RGBA } from "./find.js";
import type { PageText, TextLine } from "./rules/types.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
type PdfJs = { getDocument: (src: any) => { promise: Promise<any> }; Util: { transform: (a: number[], b: number[]) => number[] } };
export type MakeCanvas = (w: number, h: number) => { canvas: any; context: any };

/** Largest picture drawn in one go: beyond this a pass is skipped (pdf.js and canvases have limits). */
const MAX_PIXELS = 120e6;

export async function pdfSource(pdfjs: PdfJs, bytes: Uint8Array, makeCanvas: MakeCanvas, docOptions: Record<string, unknown> = {}): Promise<PageSource & { close(): Promise<void> }> {
  const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false, verbosity: 0, ...docOptions }).promise;
  const pages = new Map<number, any>();
  const page = async (n: number) => { if (!pages.has(n)) pages.set(n, await doc.getPage(n)); return pages.get(n); };
  return {
    kind: "pdf",
    pageCount: doc.numPages,
    async size(n) {
      const v = (await page(n)).getViewport({ scale: 1 });
      return { w: v.width, h: v.height };
    },
    async render(n: number, scale: number, r: Region, shift = 0): Promise<RGBA> {
      const p = await page(n);
      const px0 = Math.floor(r.x0 * scale), py0 = Math.floor(r.y0 * scale);
      const w = Math.max(1, Math.ceil(r.x1 * scale) - px0), h = Math.max(1, Math.ceil(r.y1 * scale) - py0);
      if (w * h > MAX_PIXELS) throw new Error(`region too large to draw (${w}×${h})`);
      const viewport = p.getViewport({ scale, offsetX: -px0 + shift, offsetY: -py0 + shift });
      const { canvas, context } = makeCanvas(w, h);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, w, h);
      await p.render({ canvasContext: context, canvas, viewport, background: "#ffffff", annotationMode: 1 }).promise;
      const d = context.getImageData(0, 0, w, h);
      return { data: new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.data.byteLength), width: w, height: h };
    },
    async text(n: number): Promise<PageText | null> {
      const p = await page(n);
      const v = p.getViewport({ scale: 1 });
      const tc = await p.getTextContent();
      const lines: TextLine[] = [];
      for (const it of tc.items as any[]) {
        if (!it.str?.trim()) continue;
        const t = pdfjs.Util.transform(v.transform, it.transform);
        const fh = Math.hypot(t[2]!, t[3]!) || it.height || 1;
        const x = t[4]!, y = t[5]! - fh;
        lines.push({ b: [x / v.width, y / v.height, (it.width || 0) / v.width, fh / v.height], t: it.str });
      }
      return { lines, pt: [v.width, v.height] };
    },
    async close() { await doc.destroy(); },
  };
}
