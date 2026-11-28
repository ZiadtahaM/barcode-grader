// What a picture file says about itself without decoding it: its kind, its resolution (PNG pHYs,
// JPEG JFIF density or EXIF XResolution) and whether its EXIF names a camera (a photo of a
// printed pack, not artwork). 72 dpi is treated as "no resolution": it is the default most tools
// write when nobody set one.

export type ImageKind = "png" | "jpeg" | "svg" | "pdf" | null;

export function sniff(b: Uint8Array): ImageKind {
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "pdf";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpeg";
  const head = new TextDecoder().decode(b.subarray(0, 1024));
  if (/<svg[\s>]/i.test(head)) return "svg";
  // a PDF may start after some junk bytes (allowed in the first 1024)
  if (head.includes("%PDF-")) return "pdf";
  return null;
}

const dpiOrNull = (dpi: number) => (dpi > 0 && Math.abs(dpi - 72) > 0.3 ? dpi : null);

/** Resolution in dots per inch (null when none is recorded, or 72), and whether EXIF names a camera. */
export function imageMeta(b: Uint8Array): { dpi: number | null; camera: boolean } {
  const kind = sniff(b);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (kind === "png") {
    let i = 8;
    while (i + 8 <= b.length) {
      const len = dv.getUint32(i), type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
      if (type === "pHYs" && len >= 9) {
        const ppu = dv.getUint32(i + 8), unit = b[i + 16];
        return { dpi: unit === 1 ? dpiOrNull(Math.round(ppu * 0.0254 * 100) / 100) : null, camera: false };
      }
      if (type === "IDAT" || type === "IEND") break;
      i += 12 + len;
    }
    return { dpi: null, camera: false };
  }
  if (kind === "jpeg") {
    let dpi: number | null = null, camera = false, i = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
      const marker = b[i + 1]!, len = dv.getUint16(i + 2);
      if (marker === 0xda || marker === 0xd9) break;
      const seg = i + 4;
      if (marker === 0xe0 && String.fromCharCode(...b.subarray(seg, seg + 4)) === "JFIF") {
        const units = b[seg + 7], x = dv.getUint16(seg + 8);
        if (units === 1) dpi = dpiOrNull(x);
        else if (units === 2) dpi = dpiOrNull(Math.round(x * 2.54 * 100) / 100);
      }
      if (marker === 0xe1 && String.fromCharCode(...b.subarray(seg, seg + 4)) === "Exif") {
        const e = exif(b, seg + 6);
        if (e.camera) camera = true;
        if (dpi === null && e.dpi) dpi = dpiOrNull(e.dpi);
      }
      i += 2 + len;
    }
    return { dpi, camera };
  }
  return { dpi: null, camera: false };
}

function exif(b: Uint8Array, t: number): { dpi: number | null; camera: boolean } {
  try {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const le = b[t] === 0x49;
    const u16 = (o: number) => dv.getUint16(t + o, le), u32 = (o: number) => dv.getUint32(t + o, le);
    const ifd = u32(4), n = u16(ifd);
    let camera = false, xres: number | null = null, unit = 2;
    for (let k = 0; k < n; k++) {
      const e = ifd + 2 + k * 12, tag = u16(e), count = u32(e + 4);
      if ((tag === 0x010f || tag === 0x0110) && count > 1) {
        const at = count <= 4 ? e + 8 : u32(e + 8);
        const s = String.fromCharCode(...b.subarray(t + at, t + at + count)).replace(/\0/g, "").trim();
        if (s) camera = true;
      }
      if (tag === 0x011a) { const o = u32(e + 8); const d = u32(o + 4); xres = d ? u32(o) / d : null; }
      if (tag === 0x0128) unit = u16(e + 8);
    }
    const dpi = xres ? (unit === 3 ? xres * 2.54 : unit === 2 ? xres : null) : null;
    return { dpi, camera };
  } catch {
    return { dpi: null, camera: false };
  }
}
