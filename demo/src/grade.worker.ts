// Grading off the page's thread, so the page stays live while ZXing reads. pdf.js draws onto an
// OffscreenCanvas here. The page falls back to its own thread if this worker can't start or fails.
import { configure, gradeBytes, type FileReport } from "../../src/browser";

export type Ask = { id: number; bytes: ArrayBuffer; widthMm?: number; pdfWorkerSrc: string; zxingWasmUrl: string };
export type Tell = { ready: true } | { id: number; progress: string } | { id: number; report: FileReport } | { id: number; error: string };

const post = (m: Tell) => (self as unknown as { postMessage(m: Tell): void }).postMessage(m);
let set = false;
self.addEventListener("message", async (e: MessageEvent<Ask>) => {
  const { id, bytes, widthMm, pdfWorkerSrc, zxingWasmUrl } = e.data;
  try {
    if (!set) { configure({ pdfWorkerSrc, zxingWasmUrl }); set = true; }
    const report = await gradeBytes(new Uint8Array(bytes), { ...(widthMm ? { widthMm } : {}), onProgress: (progress) => post({ id, progress }) });
    post({ id, report });
  } catch (err) {
    post({ id, error: err instanceof Error ? err.message : String(err) });
  }
});
post({ ready: true });
