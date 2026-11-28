// The corpus as a dataset: its counts, its machine-readable descriptor, and a check that a
// regenerated copy is the same corpus.
//
//   node bench/compare/dataset.mjs            counts, as the tables in bench/DATASET.md
//   node bench/compare/dataset.mjs --write    rewrite the counts block in bench/DATASET.md and
//                                             bench/corpus/datapackage.json (sizes and SHA-256 of every file)
//   node bench/compare/dataset.mjs --check <dir>   compare a corpus built elsewhere (BENCH_OUT=<dir>
//                                             python bench/gen/build.py) with the committed one
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const BENCH = join(HERE, "..");
const CORPUS = join(BENCH, "corpus");
const VERSION = "1.0.0"; // the dataset's own version; bench/DATASET.md says when it changes
const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

const manifestBytes = readFileSync(join(CORPUS, "manifest.json"));
const manifest = JSON.parse(manifestBytes);
// one row per file, as bench/run.mjs scores it
const rows = manifest.items.flatMap((it) => it.files.map((f) => ({ it, f, c: it.codes[0] })));
const tally = (key) => { const m = new Map(); for (const r of rows) { const k = key(r); if (k !== undefined && k !== null) m.set(k, (m.get(k) ?? 0) + 1); } return m; };
const table = (head, body) => [`| ${head.join(" | ")} |`, `|${head.map((_, i) => (i ? "---:" : "---")).join("|")}|`, ...body.map((r) => `| ${r.join(" | ")} |`)].join("\n");

function counts() {
  const out = [];
  const pdf = rows.filter((r) => r.f.mime === "application/pdf").length;
  out.push(`${rows.length} files (${pdf} PDF, ${rows.length - pdf} PNG) from ${manifest.items.length} items; every item has one code. \`manifest.json\` SHA-256 \`${sha256(manifestBytes)}\`.`, "");
  const cats = [...new Set(manifest.items.map((i) => i.category))].sort();
  out.push("By category:", "", table(["category", "items", "files", "PDF", "PNG"], cats.map((k) => { const rs = rows.filter((r) => r.it.category === k); const p = rs.filter((r) => r.f.mime === "application/pdf").length; return [k, manifest.items.filter((i) => i.category === k).length, rs.length, p, rs.length - p]; })), "");
  const fmts = [...tally((r) => r.c.format)].sort((a, b) => b[1] - a[1]);
  out.push("By symbology (the `format` field):", "", table(["format", "files", "of them GS1 data"], fmts.map(([f, n]) => [f, n, rows.filter((r) => r.c.format === f && r.c.gs1).length])), "");
  const rules = ["found", "checkDigit", "size", "barHeight", "quiet", "colour", "symbology", "placement", "hri"];
  out.push("Expected verdict per rule, in files:", "", table(["rule", "flag", "ok", "any"], rules.map((k) => [k, ...["flag", "ok", "any"].map((v) => rows.filter((r) => r.c.expect[k] === v).length)])), "");
  const g = tally((r) => r.c.expect.grade);
  const graded = rows.filter((r) => r.c.expect.grade).length;
  out.push(`Reference ISO/IEC 15416 grade (\`expect.grade\`): ${graded} files.`, "", table(["grade", "files"], ["A", "B", "C", "D", "F"].map((l) => [l, g.get(l) ?? 0])), "");
  const res = tally((r) => (r.f.mime === "image/png" ? (r.f.dpi ? `${r.f.dpi} dpi` : "no resolution in the file") : undefined));
  out.push("PNG resolution:", "", table(["resolution", "files"], [...res].sort((a, b) => (parseInt(a[0]) || 1e9) - (parseInt(b[0]) || 1e9))));
  return out.join("\n");
}

function datapackage() {
  const res = (path, mediatype, extra = {}) => { const b = readFileSync(join(CORPUS, path)); return { name: basename(path).toLowerCase().replace(/[^a-z0-9._-]/g, "-"), path, format: path.split(".").pop(), mediatype, bytes: b.length, hash: `sha256:${sha256(b)}`, ...extra }; };
  return {
    profile: "data-package",
    name: "barcode-grader-corpus",
    title: "barcode-grader synthetic barcode artwork corpus",
    description: `${rows.length} synthetic artwork files (PDF and PNG), one barcode or 2D code each, with ground truth per GS1 rule and a reference ISO/IEC 15416 grade for the linear codes that have one. See bench/DATASET.md.`,
    version: VERSION,
    keywords: ["barcode", "gs1", "ean-13", "upc-a", "qr-code", "data-matrix", "iso-15416", "benchmark", "synthetic"],
    licenses: [{ name: "CC0-1.0", title: "Creative Commons Zero v1.0 Universal", path: "https://creativecommons.org/publicdomain/zero/1.0/" }],
    contributors: [{ title: "Agentic Flow LLC", role: "author" }],
    resources: [
      res("manifest.json", "application/json", { description: "Ground truth: one item per code, the files that show it, and the expected verdict per rule." }),
      ...rows.map((r) => r.f.file).sort().map((p) => res(p, p.endsWith(".pdf") ? "application/pdf" : "image/png")),
    ],
  };
}

/**
 * PNG -> { width, height, data (RGBA) }, decoded here with node:zlib so the check runs anywhere Node
 * does (a container that mounts a node_modules installed on another platform included). 8-bit grey,
 * grey+alpha, RGB and RGBA, non-interlaced: what the generator, and Pillow before it, write.
 */
async function pixels(path) {
  const png = readFileSync(path);
  let at = 8, head, idat = [];
  while (at < png.length) {
    const n = png.readUInt32BE(at), kind = png.toString("latin1", at + 4, at + 8);
    if (kind === "IHDR") head = { w: png.readUInt32BE(at + 8), h: png.readUInt32BE(at + 12), depth: png[at + 16], colour: png[at + 17], interlace: png[at + 20] };
    else if (kind === "IDAT") idat.push(png.subarray(at + 8, at + 8 + n));
    at += 12 + n;
  }
  const comps = { 0: 1, 2: 3, 4: 2, 6: 4 }[head.colour];
  if (head.depth !== 8 || !comps || head.interlace) throw new Error(`${path}: only 8-bit, non-interlaced grey or RGB(A) PNGs are compared`);
  const raw = inflateSync(Buffer.concat(idat)), stride = head.w * comps, px = Buffer.alloc(stride * head.h);
  for (let y = 0; y < head.h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, row = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= comps ? px[row + i - comps] : 0, b = y ? px[row - stride + i] : 0, c = i >= comps && y ? px[row - stride + i - comps] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      px[row + i] = (raw[src + i] + pred) & 255;
    }
  }
  const data = new Uint8Array(head.w * head.h * 4);
  for (let k = 0; k < head.w * head.h; k++) {
    const s = k * comps, grey = comps < 3;
    data[4 * k] = px[s]; data[4 * k + 1] = px[grey ? s : s + 1]; data[4 * k + 2] = px[grey ? s : s + 2];
    data[4 * k + 3] = comps === 2 ? px[s + 1] : comps === 4 ? px[s + 3] : 255;
  }
  return { width: head.w, height: head.h, data };
}

async function check(dir) {
  const names = readdirSync(join(CORPUS, "files")).sort(), theirs = existsSync(join(dir, "files")) ? readdirSync(join(dir, "files")).sort() : [];
  const missing = names.filter((n) => !theirs.includes(n)), extra = theirs.filter((n) => !names.includes(n));
  let same = 0, pdfDiff = 0, pngSamePixels = 0, pngDiff = 0, worst = { share: 0 };
  for (const n of names.filter((x) => theirs.includes(x))) {
    const a = readFileSync(join(CORPUS, "files", n)), b = readFileSync(join(dir, "files", n));
    if (a.equals(b)) { same++; continue; }
    if (n.endsWith(".pdf")) { pdfDiff++; continue; }
    const pa = await pixels(join(CORPUS, "files", n)), pb = await pixels(join(dir, "files", n));
    if (pa.width !== pb.width || pa.height !== pb.height) { pngDiff++; worst = { share: 1, file: n }; continue; }
    let d = 0;
    for (let i = 0; i < pa.data.length; i += 4) if (pa.data[i] !== pb.data[i] || pa.data[i + 1] !== pb.data[i + 1] || pa.data[i + 2] !== pb.data[i + 2]) d++;
    if (!d) pngSamePixels++; else { pngDiff++; const share = d / (pa.width * pa.height); if (share > worst.share) worst = { share, file: n }; }
  }
  console.log(`files: ${names.length} committed, ${theirs.length} in ${dir}${missing.length ? `, missing ${missing.length} (${missing.slice(0, 3).join(", ")}…)` : ""}${extra.length ? `, extra ${extra.length}` : ""}`);
  console.log(`byte-identical: ${same} of ${names.length}`);
  console.log(`different: ${pdfDiff} PDF; ${pngDiff} PNG with different pixels${pngDiff ? ` (at most ${(100 * worst.share).toFixed(2)}% of a picture's pixels, ${worst.file})` : ""}; ${pngSamePixels} PNG with the same pixels in different bytes`);
  const other = JSON.parse(readFileSync(join(dir, "manifest.json")));
  if (readFileSync(join(dir, "manifest.json")).equals(manifestBytes)) { console.log("manifest.json: byte-identical"); return same === names.length && !missing.length && !extra.length ? 0 : 1; }
  const byId = new Map(other.items.map((i) => [i.id, i]));
  let labels = 0, geometry = 0, maxDelta = 0, ids = 0;
  const walk = (a, b, path) => {
    if (typeof a === "number" && typeof b === "number") { if (a !== b) { if (/bbox/.test(path)) { geometry++; maxDelta = Math.max(maxDelta, Math.abs(a - b)); } else labels++; } return; }
    if (a && b && typeof a === "object" && typeof b === "object") { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[k], b[k], `${path}.${k}`); return; }
    if (a !== b) labels++;
  };
  for (const it of manifest.items) { const o = byId.get(it.id); if (!o) { ids++; continue; } walk(it, o, it.id); }
  console.log(`manifest.json: differs. Items missing: ${ids}; box coordinates that differ: ${geometry} (largest difference ${maxDelta.toFixed(5)} of the page); every other value that differs (data, expected verdicts, reference grades, sizes): ${labels}`);
  return 1;
}

if (arg("check")) process.exit(await check(arg("check")));
const block = counts();
if (process.argv.includes("--write")) {
  const card = join(BENCH, "DATASET.md");
  const text = readFileSync(card, "utf8");
  const a = "<!-- counts: written by `node bench/compare/dataset.mjs --write`, do not edit by hand -->", b = "<!-- /counts -->";
  if (!text.includes(a) || !text.includes(b)) throw new Error("bench/DATASET.md has no counts block");
  writeFileSync(card, text.slice(0, text.indexOf(a) + a.length) + "\n\n" + block + "\n\n" + text.slice(text.indexOf(b)));
  writeFileSync(join(CORPUS, "datapackage.json"), JSON.stringify(datapackage(), null, 1) + "\n");
  console.log(`wrote the counts in bench/DATASET.md and bench/corpus/datapackage.json (${statSync(join(CORPUS, "datapackage.json")).size} bytes)`);
} else console.log(block);
