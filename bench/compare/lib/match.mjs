// The matching rule: when does a detection count as "the corpus code, found and read"?
//
// Place: the same test as bench/run.mjs. Boxes are [x0, y0, x1, y1] as fractions of the page or
// picture; a detection is at the code's place when the intersection covers more than 15% of the
// smaller of the two boxes. Decoders that report a scan line or a few points rather than a box
// get the bounding box of those points, and a box thinner than 2% of the picture's shorter side
// is widened to that, so a scan line has an area and one that runs along the very edge of the
// bars (rxing's multi-reader reports those) still lies on the symbol.
//
// Value: bench/run.mjs stops at the place (it then scores what the grader says about the code).
// A decoder has to have read the right data as well, so the text is compared after removing what
// differs between tools without changing what was read:
//   - the GS1 separator (0x1D, or the "<GS>" ZXing prints for it) and the brackets some tools put
//     round Application Identifiers: "(01)09501101530003(17)271231" = "010950110153000317271231";
//   - EAN-13 / UPC-A: leading zeros, so a UPC-A reported as an EAN-13 with a leading 0 is read;
//   - UPC-E: the 8 digits or their UPC-A / EAN-13 expansion;
//   - GS1 DataBar: with or without the leading "01" of the GTIN's Application Identifier.
// Everything else must be equal character for character. The symbology name a tool gives is not
// compared: the right data at the right place is a read whatever the tool called the symbol.

export const OVERLAP = 0.15;

const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
export const overlap = (a, b) => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]) / Math.max(1e-9, Math.min(area(a), area(b)));

/** Pixel points -> a box in fractions of the picture, at least 2% of its shorter side wide and tall. */
export function boxOfPoints(points, width, height) {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const min = Math.max(1, 0.02 * Math.min(width, height));
  if (x1 - x0 < min) { const m = (x0 + x1) / 2; x0 = m - min / 2; x1 = m + min / 2; }
  if (y1 - y0 < min) { const m = (y0 + y1) / 2; y0 = m - min / 2; y1 = m + min / 2; }
  return [x0 / width, y0 / height, x1 / width, y1 / height];
}

const plain = (s) => String(s ?? "").replace(/\x1d|<GS>/g, "").replace(/[()]/g, "").trim();
const noZeros = (s) => s.replace(/^0+/, "");

/** UPC-E (number system, six digits, check digit) as the UPC-A it stands for. */
export function upceToUpca(e) {
  if (!/^[01]\d{7}$/.test(e)) return null;
  const ns = e[0], d = e.slice(1, 7), cd = e[7];
  let body;
  if ("012".includes(d[5])) body = d.slice(0, 2) + d[5] + "0000" + d.slice(2, 5);
  else if (d[5] === "3") body = d.slice(0, 3) + "00000" + d.slice(3, 5);
  else if (d[5] === "4") body = d.slice(0, 4) + "00000" + d[4];
  else body = d.slice(0, 5) + "0000" + d[5];
  return ns + body + cd;
}

/** Whether `read` is the data of the corpus code `truth` ({ format, text }). */
export function sameValue(truth, read) {
  const t = plain(truth.text), r = plain(read);
  if (!r) return false;
  switch (truth.format) {
    case "EAN13":
    case "UPCA":
      return /^\d+$/.test(r) && noZeros(r) === noZeros(t);
    case "UPCE": {
      if (!/^\d+$/.test(r)) return false;
      const full = (s) => noZeros(s.length === 8 ? (upceToUpca(s) ?? s) : s);
      return full(r) === full(t);
    }
    case "DataBar":
    case "DataBarLimited":
      return r === t || "01" + r === t || r === "01" + t;
    default:
      return r === t;
  }
}

/**
 * One corpus code against what a tool reported for its file.
 * detections: [{ text, box }]. Returns { read, located, wrong } where `read` is a detection at
 * the code's place with its data, `located` any detection at its place, and `wrong` how many
 * detections are something else (another value at its place, or anything elsewhere).
 */
export function score(truth, detections) {
  let read = false, located = false, wrong = 0;
  for (const d of detections) {
    const here = overlap(truth.bbox, d.box) > OVERLAP;
    const same = sameValue(truth, d.text);
    if (here) located = true;
    if (here && same) read = true; else wrong++;
  }
  return { read, located, wrong };
}
