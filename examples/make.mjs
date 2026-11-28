// Writes examples/label.pdf: a small label with three codes drawn as vector artwork at known sizes.
//   node examples/make.mjs
// An EAN-13 at 100% (fine), a UPC-A at 70% with its bars cut to half height and text crowding its
// right quiet zone, and a QR code carrying a GS1 Digital Link at 0.5 mm a module.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import bwip from "bwip-js";

const MM = 72 / 25.4;
const ops = [];
const rect = (x, y, w, h) => ops.push(`${x.toFixed(3)} ${y.toFixed(3)} ${w.toFixed(3)} ${h.toFixed(3)} re f`);
const text = (x, y, size, s) => ops.push(`BT /F1 ${size.toFixed(2)} Tf ${x.toFixed(3)} ${y.toFixed(3)} Td (${s}) Tj ET`);
const W = 120 * MM, H = 80 * MM;

/** A linear code from bwip-js's bar widths: x, y = bottom-left of the bars, in points; X in mm; bar height in mm. */
function linear(bcid, data, x, y, xMm, heightMm, digits) {
  const { sbs } = bwip.raw(bcid, data, {})[0];
  const X = xMm * MM;
  let at = x;
  sbs.forEach((w, i) => { if (i % 2 === 0) rect(at, y, w * X, heightMm * MM); at += w * X; });
  if (digits) text(x, y - 3.2 * xMm / 0.33 * MM, 8.5 * xMm / 0.33, digits);
}

function qr(data, x, y, xMm) {
  const { pixs, pixx, pixy } = bwip.raw("qrcode", data, { eclevel: "M" })[0];
  const X = xMm * MM;
  for (let r = 0; r < pixy; r++) for (let c = 0; c < pixx; c++) if (pixs[r * pixx + c]) rect(x + c * X, y + (pixy - 1 - r) * X, X, X);
}

ops.push("0 0 0 rg");
text(6 * MM, H - 10 * MM, 11, "barcode-grader example label");
linear("ean13", "950110110001", 10 * MM, 34 * MM, 0.33, 22.85, "9 501101 100015");
linear("upca", "61414100003", 58 * MM, 46 * MM, 0.231, 8, "6 14141 00003 6");
text(58 * MM + 95 * 0.231 * MM + 0.6 * MM, 49 * MM, 7, "NET WT 12 OZ");
qr("https://example.com/01/09501101100015", 66 * MM, 8 * MM, 0.5);

const content = ops.join("\n");
const objs = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(3)} ${H.toFixed(3)}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
  `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
];
let pdf = "%PDF-1.4\n";
const offsets = [];
objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
const xref = pdf.length;
pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
const out = join(dirname(fileURLToPath(import.meta.url)), "label.pdf");
writeFileSync(out, pdf);
console.log(`wrote ${out}`);
