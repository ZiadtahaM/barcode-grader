// Writes demo/public/example-carton.pdf, the demo's second example: two pages of vector artwork
// with codes at known sizes, some wrong on purpose. (examples/make.mjs writes the label.)
//   node demo/make-examples.mjs
// Page 1: an EAN-13 in red ink (a scanner's red light can't see it) and one at 85% (allowed, but
// close to the minimum). Page 2: an EAN-13 at 100% and a QR code with a GS1 Digital Link, both fine.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import bwip from "bwip-js";

const MM = 72 / 25.4;
const W = 120 * MM, H = 80 * MM;

function page(draw) {
  const ops = [];
  const g = {
    ink: (r, gr, b) => ops.push(`${r} ${gr} ${b} rg`),
    rect: (x, y, w, h) => ops.push(`${x.toFixed(3)} ${y.toFixed(3)} ${w.toFixed(3)} ${h.toFixed(3)} re f`),
    text: (x, y, size, s) => ops.push(`BT /F1 ${size.toFixed(2)} Tf ${x.toFixed(3)} ${y.toFixed(3)} Td (${s}) Tj ET`),
    /** x, y = bottom-left of the bars in mm; X in mm; bar height in mm */
    linear(bcid, data, x, y, xMm, heightMm, digits) {
      const { sbs } = bwip.raw(bcid, data, {})[0];
      const X = xMm * MM;
      let at = x * MM;
      sbs.forEach((w, i) => { if (i % 2 === 0) g.rect(at, y * MM, w * X, heightMm * MM); at += w * X; });
      if (digits) g.text(x * MM, y * MM - (3.2 * xMm / 0.33) * MM, (8.5 * xMm) / 0.33, digits);
    },
    qr(data, x, y, xMm) {
      const { pixs, pixx, pixy } = bwip.raw("qrcode", data, { eclevel: "M" })[0];
      const X = xMm * MM;
      for (let r = 0; r < pixy; r++) for (let c = 0; c < pixx; c++) if (pixs[r * pixx + c]) g.rect(x * MM + c * X, y * MM + (pixy - 1 - r) * X, X, X);
    },
  };
  draw(g);
  return ops.join("\n");
}

const pages = [
  page((g) => {
    g.ink(0, 0, 0);
    g.text(6 * MM, H - 10 * MM, 11, "Example carton, front");
    g.ink(0.84, 0.12, 0.1);
    g.linear("ean13", "950110121457", 12, 30, 0.33, 22.85, "9 501101 214576");
    g.ink(0, 0, 0);
    g.linear("ean13", "950110110001", 68, 34, 0.2805, 19.42, "9 501101 100015");
  }),
  page((g) => {
    g.ink(0, 0, 0);
    g.text(6 * MM, H - 10 * MM, 11, "Example carton, back");
    g.linear("ean13", "950110110001", 12, 30, 0.33, 22.85, "9 501101 100015");
    g.qr("https://example.com/01/09501101100015", 72, 24, 0.5);
  }),
];

const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
const kids = [];
for (const content of pages) {
  const n = objs.length + 1;
  kids.push(`${n} 0 R`);
  objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(3)} ${H.toFixed(3)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${n + 1} 0 R >>`);
  objs.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
}
objs[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`;
let pdf = "%PDF-1.4\n";
const offsets = [];
objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
const xref = pdf.length;
pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
const out = join(dirname(fileURLToPath(import.meta.url)), "public", "example-carton.pdf");
writeFileSync(out, pdf);
console.log(`wrote ${out}`);
