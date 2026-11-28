// Test helpers for the barcode checks: real symbols drawn with bwip-js (a dev dependency), decoded
// to RGBA, as the finder's close-ups are. Used by the *.test.ts files only.
import { inflateSync } from "node:zlib";
import type { Crop, Pt } from "../src/rules/measure.js";

/** 8-bit RGB/RGBA/grey PNG to RGBA . */
export function decodePngRgba(b: Buffer) {
  let i = 8, w = 0, h = 0, ct = 0;
  const idat: Buffer[] = [];
  while (i < b.length) {
    const len = b.readUInt32BE(i), type = b.toString("ascii", i + 4, i + 8), d = b.subarray(i + 8, i + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]!; }
    if (type === "IDAT") idat.push(d);
    i += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const ch = ct === 2 ? 3 : ct === 6 ? 4 : ct === 0 ? 1 : 2, stride = w * ch;
  const out = new Uint8ClampedArray(w * h * 4), prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!, a = x >= ch ? cur[x - ch]! : 0, up = prev[x]!, c = x >= ch ? prev[x - ch]! : 0;
      const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
      cur[x] = (v + (f === 1 ? a : f === 2 ? up : f === 3 ? (a + up) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? up : c) : 0)) & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (ch >= 3) { out[o] = cur[x * ch]!; out[o + 1] = cur[x * ch + 1]!; out[o + 2] = cur[x * ch + 2]!; } else out[o] = out[o + 1] = out[o + 2] = cur[x * ch]!;
      out[o + 3] = 255;
    }
    prev.set(cur);
  }
  return { data: out, width: w, height: h };
}

/** Recolour a picture: dark pixels become `bar`, light ones `space` (a two-ink print). */
export function recolour(img: { data: Uint8ClampedArray }, bar: [number, number, number], space: [number, number, number]) {
  const d = new Uint8ClampedArray(img.data);
  for (let i = 0; i < d.length; i += 4) {
    const t = (d[i]! + d[i + 1]! + d[i + 2]!) / 765; // 0 dark … 1 light
    for (let k = 0; k < 3; k++) d[i + k] = Math.round(bar[k]! * (1 - t) + space[k]! * t);
  }
  return d;
}

export const box = (x0: number, y0: number, x1: number, y1: number): [Pt, Pt, Pt, Pt] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

export function cropOf(img: { data: Uint8ClampedArray; width: number; height: number }, pxPerMm: number | null): Crop {
  return { data: img.data, width: img.width, height: img.height, pxPerMm, pageEdge: { left: false, right: false, top: false, bottom: false } };
}
