// Is a close-up a photo of a printed pack rather than artwork? Artwork, drawn by a renderer or
// exported from a design tool (even as a JPEG), is flat: nearly every pixel sits on one of a few
// ink and paper tones, with anti-aliased edges between them. A photo has sensor noise, uneven
// light, blur and perspective, so its pixels spread across the whole range. A photo says what a
// code encodes, but not how its artwork will print: reflectance, contrast, clear space and a
// predicted grade measured off a photo are the camera's, so the grader doesn't judge them.

/** How many tones are counted, how many grey levels either side of each, and how far apart two tones must be. */
const TONES = 4, WINDOW = 2, APART = 2 * WINDOW + 1;

/**
 * The share of pixels that sit on the picture's four main tones (each tone: a grey level and the
 * two levels either side), 0–1. Four, because flat artwork around a code is often more than ink
 * and paper: a tinted panel behind a white box, a second ink, a keyline. Narrow, because a flat
 * tone is one value while a photographed one is a spread; and tones may be close together (a white
 * box on a pale tint).
 */
export function flatShare(data: Uint8ClampedArray, width: number, height: number): number {
  const hist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 250_000)));
  let n = 0;
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const i = (y * width + x) * 4;
    hist[Math.round(data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114)]!++;
    n++;
  }
  if (!n) return 1;
  const peaks: number[] = [];
  let share = 0;
  for (let t = 0; t < TONES; t++) {
    // the most common tone at least APART levels from the ones already taken, so no pixel counts twice
    let best = -1, bestCount = -1;
    for (let q = 0; q < 256; q++) {
      if (peaks.some((p) => Math.abs(q - p) < APART)) continue;
      let c = 0;
      for (let k = Math.max(0, q - WINDOW); k <= Math.min(255, q + WINDOW); k++) c += hist[k]!;
      if (c > bestCount) { bestCount = c; best = q; }
    }
    if (best < 0) break;
    peaks.push(best);
    share += bestCount;
  }
  return share / n;
}

/**
 * Under this share of pixels on the four main tones, a close-up is a photo. Set from close-ups
 * measured on 27 November 2026 (docs/rules/index.md has the table): 22 photographed pack codes
 * measured 0.19–0.49; 391 codes in vector and flat raster artwork (the benchmark corpus and real
 * label files, blurred and low-contrast ones included) measured 0.73 or more. One low-resolution
 * raster image placed in a PDF measured 0.57, and is treated as a photo.
 */
export const PHOTO_BELOW = 0.6;

/** A photo, not artwork: the camera said so (EXIF make or model, passed by the image reader), or too few of the close-up's pixels sit on its main tones. */
export function looksPhotographic(c: { camera?: boolean; closeUp: { data: Uint8ClampedArray; width: number; height: number } | null }): boolean {
  if (c.camera) return true;
  if (!c.closeUp) return false;
  return flatShare(c.closeUp.data, c.closeUp.width, c.closeUp.height) < PHOTO_BELOW;
}
