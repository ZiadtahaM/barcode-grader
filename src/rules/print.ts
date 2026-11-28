// How big a file prints and how it's printed: an image without a resolution gets its print size
// from its own artboard (XMP) or from a printed width the caller gives; the print process a caller
// names is a label on the report.

// ---------- print size ----------

/** "50", "50 mm", "5 cm", "2.5 in", "2.5\"" → millimetres; a bare number is in `unit`. Null when it isn't a length. */
export function parsePrintWidth(input: string, unit: "mm" | "in" = "mm"): number | null {
  const m = input.trim().replace(",", ".").match(/^(\d+(?:\.\d+)?)\s*(mm|cm|in|inch|inches|"|”)?$/i);
  if (!m) return null;
  const v = Number(m[1]);
  const u = (m[2] ?? unit).toLowerCase();
  const mm = u === "mm" ? v : u === "cm" ? v * 10 : v * 25.4;
  return mm >= 5 && mm <= 10_000 ? Math.round(mm * 100) / 100 : null;
}

const UNIT_MM: Record<string, number> = { inch: 25.4, inches: 25.4, in: 25.4, millimeters: 1, millimetres: 1, mm: 1, centimeters: 10, centimetres: 10, cm: 10, points: 25.4 / 72, pt: 25.4 / 72, picas: 25.4 / 6, pixels: 0 };

/**
 * The printed size an image carries in its XMP, when it has no resolution: Illustrator's and
 * InDesign's page size (xmpTPg:MaxPageSize, stDim:w/h/unit), or tiff:XResolution with its unit.
 * Reads the XMP packet as text (JPEG APP1, TIFF tag 700 and PNG's uncompressed iTXt carry it as is).
 */
export function xmpPrintSize(bytes: Uint8Array, widthPx: number): { wMm: number; source: "artboard" | "xmp-resolution" } | null {
  const text = latin1(bytes, 4 * 1024 * 1024);
  const start = text.indexOf("<x:xmpmeta");
  if (start < 0) return null;
  const end = text.indexOf("</x:xmpmeta>", start);
  const xmp = text.slice(start, end > 0 ? end : start + 256 * 1024);
  const field = (name: string) => xmp.match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`))?.[1] ?? xmp.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] ?? null;
  const page = xmp.match(/MaxPageSize[\s\S]{0,600}/)?.[0] ?? "";
  const w = Number(page.match(/stDim:w\s*=\s*"([\d.]+)"/)?.[1] ?? page.match(/<stDim:w>([\d.]+)</)?.[1]);
  const unit = (page.match(/stDim:unit\s*=\s*"([^"]+)"/)?.[1] ?? page.match(/<stDim:unit>([^<]+)</)?.[1] ?? "").toLowerCase();
  if (w > 0 && UNIT_MM[unit]) return { wMm: w * UNIT_MM[unit]!, source: "artboard" };
  // tiff:XResolution "300/1" with tiff:ResolutionUnit 2 (inch) or 3 (cm)
  const res = field("tiff:XResolution");
  if (res && widthPx > 0) {
    const [a, b] = res.split("/").map(Number);
    const ppu = b ? a! / b : a!;
    const ru = Number(field("tiff:ResolutionUnit") ?? 2);
    const ppi = ru === 3 ? ppu * 2.54 : ppu;
    // 72 ppi is the "no real resolution" default most tools write
    if (ppi > 0 && Math.abs(ppi - 72) > 0.5) return { wMm: (widthPx / ppi) * 25.4, source: "xmp-resolution" };
  }
  return null;
}

function latin1(b: Uint8Array, max: number) {
  let s = "";
  const n = Math.min(b.length, max);
  for (let i = 0; i < n; i += 8192) s += String.fromCharCode(...b.subarray(i, Math.min(n, i + 8192)));
  return s;
}

// ---------- print process and bar width reduction ----------

export type PrintProcess = "flexo" | "offset" | "gravure" | "digital";
export const PRINT_PROCESSES: PrintProcess[] = ["flexo", "offset", "gravure", "digital"];
export const PRINT_PROCESS_NAMES: Record<PrintProcess, string> = { flexo: "Flexo", offset: "Offset", gravure: "Gravure", digital: "Digital" };

/** A print process from a settings object (`{ printProcess: "flexo" }`), or null. */
export function printProcessOf(settings: unknown): PrintProcess | null {
  const p = (settings as { printProcess?: unknown } | null)?.printProcess;
  return typeof p === "string" && (PRINT_PROCESSES as string[]).includes(p) ? (p as PrintProcess) : null;
}

/**
 * The bar width adjustment drawn into the artwork, stated as measured. GS1 General Specifications
 * §5.12.4.2.1: a press prints bars wider (bar gain) or narrower than the master image, and the
 * master is adjusted to compensate, by bar width reduction or the less common bar width increase;
 * how much is decided from a printability test on the press and substrate, and "is associated with
 * the X-dimension used". GS1 gives no figure per print process, and no public source with such
 * figures could be cited, so this package doesn't judge the amount: it reports what is in the
 * file, and the print process a caller names is carried as a label only.
 */
export type BwrNote = { kind: "narrower" | "wider"; mm: number };

/** Bars count as drawn at nominal width within 0.008 mm of whole modules (the render measures to about 0.005 mm; this package's own tolerance). */
export const BWR_NONE_MM = 0.008;

/** The measured adjustment as a statement; null when the bars are at nominal width or weren't measured. */
export function bwrNote(bwrMm: number | null): BwrNote | null {
  if (bwrMm === null || !Number.isFinite(bwrMm)) return null;
  const r = Math.round(bwrMm * 1000) / 1000;
  if (Math.abs(r) <= BWR_NONE_MM) return null;
  return { kind: r > 0 ? "narrower" : "wider", mm: r };
}
