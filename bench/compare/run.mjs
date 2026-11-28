// Open-source decoders and barcode-grader on the same corpus, scored the same way.
//
//   npm run bench:compare            (= npm run build && node bench/compare/run.mjs)
//   node bench/compare/run.mjs [--dpi 150,300] [--tools zxing,zbar,...] [--only id-prefix,...]
//                              [--corpus <dir>] [--out <dir>] [--no-python] [--fresh] [--workers 4]
//
// Every PDF page is drawn once with pdf.js at each dpi (whole page, on white) and saved as a PNG
// under bench/compare/.cache; corpus PNGs are used as they are. Each decoder then gets each
// picture once (lib/tools.mjs has the exact calls). barcode-grader gets the original file, as
// its users give it. lib/match.mjs is the rule for "found and read".
// Writes results.md and results.json. Nothing in them is typed by hand: counts, lists and
// versions all come from this run. No clock or timing goes into them, so a rerun is identical.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { boxOfPoints, score } from "./lib/match.mjs";
import { ALL_FORMATS, PY_TOOLS, TOOLS } from "./lib/tools.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const require = createRequire(import.meta.url);
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const flag = (k) => process.argv.includes(`--${k}`);

const dpis = arg("dpi", "150,300").split(",").map(Number);
const only = arg("only")?.split(",");
const corpusDir = arg("corpus", join(ROOT, "bench", "corpus"));
const partial = !!(only || arg("tools") || arg("corpus") || arg("dpi"));
const out = arg("out", partial ? join(HERE, ".cache", "partial") : HERE);
const wanted = arg("tools")?.split(",") ?? [...Object.keys(TOOLS), ...Object.keys(PY_TOOLS), "barcode-grader"];
const cache = join(HERE, ".cache", "render");
const log = (...a) => console.error(...a);

const NAMES = { EAN13: "EAN-13", UPCA: "UPC-A", EAN8: "EAN-8", UPCE: "UPC-E", ITF14: "ITF-14", Code128: "Code 128 / GS1-128", DataBar: "GS1 DataBar", DataBarExpanded: "GS1 DataBar Expanded", DataBarLimited: "GS1 DataBar Limited", QRCode: "QR Code", DataMatrix: "Data Matrix" };

// ------------------------------------------------------------ corpus: one row per file
const manifest = JSON.parse(readFileSync(join(corpusDir, "manifest.json"), "utf8"));
const rows = [];
for (const it of manifest.items) {
  if (only && !only.some((o) => it.id.startsWith(o))) continue;
  for (const f of it.files) {
    if (it.codes.length !== 1) throw new Error(`${it.id}: expected one code per file`);
    const c = it.codes[0];
    rows.push({ file: basename(f.file), path: join(corpusDir, f.file), kind: f.mime === "application/pdf" ? "pdf" : "png", item: it.id, category: it.category, format: c.format, text: c.text, bbox: c.bbox });
  }
}
rows.sort((a, b) => (a.file < b.file ? -1 : 1));
const unknown = [...new Set(rows.map((r) => r.format))].filter((f) => !ALL_FORMATS.includes(f));
if (unknown.length) throw new Error(`corpus symbologies this script has no support table for: ${unknown}`);
const nPdf = rows.filter((r) => r.kind === "pdf").length, nPng = rows.length - nPdf;
log(`${rows.length} files (${nPdf} PDF, ${nPng} PNG)`);

// ------------------------------------------------------------ pictures: PDFs drawn at each dpi, PNGs as they are
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const pdfRoot = dirname(require.resolve("pdfjs-dist/package.json"));
const asset = (p) => pathToFileURL(join(pdfRoot, p)).href + "/";
const pdfOptions = { isEvalSupported: false, verbosity: 0, standardFontDataUrl: asset("standard_fonts"), cMapUrl: asset("cmaps"), cMapPacked: true, wasmUrl: asset("wasm"), iccUrl: asset("iccs") };

async function drawPdf(path, dpi, to) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(path)), ...pdfOptions }).promise;
  try {
    if (doc.numPages !== 1) throw new Error(`${path}: expected one page`);
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: dpi / 72 });
    const w = Math.ceil(viewport.width), h = Math.ceil(viewport.height);
    const canvas = createCanvas(w, h), context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, w, h);
    await page.render({ canvasContext: context, canvas, viewport, background: "#ffffff", annotationMode: 1 }).promise;
    writeFileSync(to, canvas.toBuffer("image/png"));
  } finally { await doc.destroy(); }
}

/** picture key -> { path }; row.pictures[dpi] is the key of the picture that row uses at that dpi. */
const pictures = new Map();
for (const dpi of dpis) mkdirSync(join(cache, String(dpi)), { recursive: true });
let drawn = 0;
for (const r of rows) {
  r.pictures = {};
  for (const dpi of dpis) {
    if (r.kind === "png") { r.pictures[dpi] = `png:${r.file}`; pictures.set(`png:${r.file}`, { path: r.path }); continue; }
    const to = join(cache, String(dpi), r.file.replace(/\.pdf$/, ".png"));
    if (flag("fresh") || !existsSync(to) || statSync(to).mtimeMs < statSync(r.path).mtimeMs) { await drawPdf(r.path, dpi, to); drawn++; }
    r.pictures[dpi] = `pdf@${dpi}:${r.file}`;
    pictures.set(`pdf@${dpi}:${r.file}`, { path: to });
  }
}
log(`${pictures.size} pictures (${drawn} PDF pages drawn now, the rest from ${relative(ROOT, cache)})`);

// ------------------------------------------------------------ run the decoders
/** tool -> picture key -> [{ format, text, box }] */
const found = {};
const status = {}; // tool -> { ran, why, version }
const versions = {};

const jsTools = Object.keys(TOOLS).filter((t) => wanted.includes(t));
const runners = {};
for (const t of jsTools) {
  try { runners[t] = await TOOLS[t].load(); status[t] = { ran: true, version: TOOLS[t].version }; found[t] = {}; }
  catch (e) { status[t] = { ran: false, why: `does not load in Node ${process.version}: ${String(e?.message ?? e).split("\n")[0]}` }; }
}
// some decoders print their own progress on stdout; keep stdout for this script
const quiet = async (fn) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return await fn(); } finally { console.log = l; console.warn = w; } };
let n = 0;
for (const [key, pic] of [...pictures].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
  const im = await loadImage(readFileSync(pic.path));
  const canvas = createCanvas(im.width, im.height), ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, im.width, im.height);
  ctx.drawImage(im, 0, 0);
  const d = ctx.getImageData(0, 0, im.width, im.height);
  pic.width = im.width; pic.height = im.height;
  const img = { path: pic.path, data: new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.data.byteLength), width: im.width, height: im.height };
  for (const t of Object.keys(runners)) {
    let dets;
    try { dets = await quiet(() => runners[t](img)); }
    catch (e) { dets = []; (status[t].errors ??= []).push(`${key}: ${String(e?.message ?? e).split("\n")[0]}`); }
    found[t][key] = dets.map((x) => ({ format: String(x.format), text: x.text, box: boxOfPoints(x.points, im.width, im.height), ...(x.error ? { error: x.error } : {}) }));
  }
  if (++n % 100 === 0) log(`decoders: ${n}/${pictures.size} pictures`);
}

// ------------------------------------------------------------ the Python decoders (optional venv)
const python = [join(HERE, ".venv", "bin", "python"), join(HERE, ".venv", "Scripts", "python.exe")].find(existsSync);
const pyVersions = {};
for (const t of Object.keys(PY_TOOLS).filter((x) => wanted.includes(x))) {
  if (flag("no-python")) { status[t] = { ran: false, why: "skipped (--no-python)" }; continue; }
  if (!python) { status[t] = { ran: false, why: "the optional Python environment bench/compare/.venv is not set up (bench/compare/README.md has the two commands)" }; continue; }
  const tmp = join(HERE, ".cache", "py");
  mkdirSync(tmp, { recursive: true });
  const jobs = join(tmp, `${t}-jobs.json`), res = join(tmp, `${t}-out.json`);
  writeFileSync(jobs, JSON.stringify([...pictures].map(([key, p]) => ({ key, path: p.path }))));
  writeFileSync(res, "{}");
  const p = spawnSync(python, [join(HERE, "py", "decode.py"), t, jobs, res], { stdio: ["ignore", "inherit", "inherit"] });
  let o = {};
  try { o = JSON.parse(readFileSync(res, "utf8")); } catch { /* nothing written */ }
  Object.assign(pyVersions, o.versions ?? {});
  const v = Object.entries(o.versions ?? {}).filter(([k]) => k !== "python" && (t === "opencv" ? k.startsWith("opencv") : !k.startsWith("opencv"))).map(([k, x]) => `${k} ${x}`).join(", ");
  if (p.signal || p.status !== 0) status[t] = { ran: false, version: v, why: p.signal ? `the Python process was killed by ${p.signal} inside the native library while decoding` : `the helper exited with status ${p.status}` };
  else if (o.unavailable) status[t] = { ran: false, version: v, why: o.unavailable };
  else {
    status[t] = { ran: true, version: `${v}, Python ${o.versions.python}` };
    found[t] = {};
    for (const [key, pic] of pictures) found[t][key] = (o.results[key] ?? []).map((x) => ({ format: x.format, text: x.text, box: boxOfPoints(x.points, pic.width, pic.height) }));
  }
}

// ------------------------------------------------------------ barcode-grader on the original files
const GRADER = "barcode-grader";
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const graded = new Map();
if (wanted.includes(GRADER)) {
  if (!existsSync(join(ROOT, "dist", "node.js"))) throw new Error("dist/ is missing: run `npm run build` (npm run bench:compare does)");
  const nWorkers = Number(arg("workers", String(Math.max(1, Math.min(8, availableParallelism() - 1)))));
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(nWorkers, rows.length) }, () => new Promise((resolve, reject) => {
    const w = new Worker(join(HERE, "lib", "grade-worker.mjs"));
    const send = () => { if (next >= rows.length) { w.terminate().then(resolve); return; } const id = next++; w.postMessage({ id, path: rows[id].path }); };
    w.on("message", (m) => { graded.set(m.id, m); if (++done % 100 === 0) log(`barcode-grader: ${done}/${rows.length} files`); send(); });
    w.on("error", reject);
    send();
  })));
  const failed = rows.filter((_, i) => graded.get(i)?.error);
  status[GRADER] = { ran: true, version: `barcode-grader ${pkg.version} (dist/ built from this checkout)`, ...(failed.length ? { errors: failed.map((r, i) => `${r.file}: ${graded.get(rows.indexOf(r)).error}`) } : {}) };
}

// ------------------------------------------------------------ score
const info = { ...TOOLS, ...PY_TOOLS, [GRADER]: { name: "barcode-grader", supports: ALL_FORMATS, call: "gradeFile(file)  // the original PDF or PNG; it draws the page itself (four renderings, then other looks at the picture, then a close-up of each code)" } };
const order = [GRADER, ...Object.keys(TOOLS), ...Object.keys(PY_TOOLS)].filter((t) => status[t]?.ran);
const notRun = [...Object.keys(TOOLS), ...Object.keys(PY_TOOLS)].filter((t) => wanted.includes(t) && !status[t]?.ran);
const CFG = [...dpis.map(String), "either"];
/** res[tool][cfg][rowIndex] = { read, located, wrong } */
const res = {};
for (const t of order) {
  res[t] = {};
  for (const dpi of dpis) res[t][dpi] = rows.map((r, i) => score(r, t === GRADER ? (graded.get(i)?.codes ?? []) : found[t][r.pictures[dpi]]));
  res[t].either = rows.map((_, i) => ({ read: dpis.some((d) => res[t][d][i].read), located: dpis.some((d) => res[t][d][i].located), wrong: Math.max(...dpis.map((d) => res[t][d][i].wrong)) }));
}
const supported = (t, r) => info[t].supports.includes(r.format);
const count = (t, cfg, keep = () => true, what = "read") => rows.reduce((s, r, i) => s + (keep(r) && res[t][cfg][i][what] ? 1 : 0), 0);
const total = (keep = () => true) => rows.filter(keep).length;
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "–");

// ------------------------------------------------------------ report
const md = [];
const P = (...l) => md.push(...l, "");
const table = (head, align, body) => { md.push(`| ${head.join(" | ")} |`, `|${align.map((a) => (a === "r" ? "---:" : "---")).join("|")}|`, ...body.map((r) => `| ${r.join(" | ")} |`), ""); };
const cfgName = (c) => (c === "either" ? `either (${dpis.join(" or ")} dpi)` : `PDFs at ${c} dpi`);
const formats = ALL_FORMATS.filter((f) => rows.some((r) => r.format === f));
const categories = [...new Set(rows.map((r) => r.category))].sort();
const hasGrader = order.includes(GRADER);

P("# barcode-grader and open-source decoders on the same corpus");
P("The other tools here are decoders, not graders: they say what a code contains, and none of them measures its size, quiet zones, contrast or print quality; barcode-grader itself reads with one of them (zxing-cpp). So this page shows two things only: what drawing a page several ways and looking again adds over handing one picture to a decoder once, and, in the capability table, that the checking and grading is the part the decoders do not do.");
P(`Generated by \`npm run bench:compare\` (\`node bench/compare/run.mjs\`); every number, list and version below is written by that script. ${rows.length} files, one code each: ${nPdf} PDFs and ${nPng} PNGs from \`${relative(ROOT, corpusDir) || "."}\`.`);

P("## How it was run");
P(...[
  `- Pictures: each PDF page drawn once with pdf.js (pdfjs-dist ${JSON.parse(readFileSync(join(pdfRoot, "package.json"), "utf8")).version}, @napi-rs/canvas ${JSON.parse(readFileSync(require.resolve("@napi-rs/canvas/package.json"), "utf8")).version}), whole page on white, at ${dpis.join(" and at ")} dpi; the ${nPng} PNGs as they are. Every decoder gets the same pixels.`,
  "- One pass per picture, each decoder's default or \"try harder\" settings (the exact call is under each tool). Nothing is inverted, cropped, rescaled or retried for them.",
  `- barcode-grader gets the original file, as it is used: it draws the page itself, several times. Its numbers are the same in every dpi column.`,
  `- "Read" means a result at the code's place (boxes overlapping by more than 15% of the smaller one, the test \`bench/run.mjs\` uses) carrying the code's data. Values are compared after removing GS1 separators and the brackets round Application Identifiers; a UPC-A reported as an EAN-13 with a leading zero is read, so is a UPC-E reported in its long form, and a DataBar with or without its "01". The symbology name is not compared. \`bench/compare/lib/match.mjs\` is the rule.`,
  `- "Its symbologies" are the corpus symbologies a tool's documentation says it reads; codes in the others are still shown to it, and counted as not read in the "of all ${rows.length}" figures.`,
  `- Node ${process.version}, ${process.platform} ${process.arch}${pyVersions.python ? `, Python ${pyVersions.python} for the Python tools` : ""}.`,
]);

P("## Codes found and read");
table(["tool", "version", "codes in its symbologies", ...CFG.map(cfgName)], ["l", "l", "r", ...CFG.map(() => "r")], order.map((t) => {
  const ns = total((r) => supported(t, r));
  const cell = (c) => { const k = count(t, c); return `${k} (${pct(k, ns)} of its ${ns}, ${pct(k, rows.length)} of all ${rows.length})`; };
  return [t === GRADER ? "**barcode-grader**" : info[t].name, status[t].version, `${ns} of ${rows.length}`, ...(t === GRADER ? [cell(CFG[0]), ...CFG.slice(1).map(() => "same (own renderings)")] : CFG.map(cell))];
}));
if (hasGrader) P(`barcode-grader: ${count(GRADER, CFG[0], undefined, "located")} of ${rows.length} codes found at their place (the "code found and read" line of \`npm run bench\`, which tests the place only), ${count(GRADER, CFG[0])} of them with the right data by the rule above.`);

P("### By symbology");
for (const c of CFG) {
  P(`${cfgName(c)}${c === "either" ? ": read in at least one of the two pictures" : `, PNGs as they are`}. A dash is a symbology the tool does not read.`);
  table(["symbology", "codes", ...order.map((t) => (t === GRADER ? "barcode-grader" : info[t].name))], ["l", "r", ...order.map(() => "r")],
    [...formats.map((f) => [NAMES[f], String(total((r) => r.format === f)), ...order.map((t) => (info[t].supports.includes(f) ? String(count(t, c, (r) => r.format === f)) : "–"))]),
      ["**all**", String(rows.length), ...order.map((t) => String(count(t, c)))]]);
}
P("### By corpus category");
for (const c of CFG) {
  P(`${cfgName(c)}. Each cell is codes read / codes in the tool's symbologies in that category.`);
  table(["category", "codes", ...order.map((t) => (t === GRADER ? "barcode-grader" : info[t].name))], ["l", "r", ...order.map(() => "r")],
    categories.map((k) => [k, String(total((r) => r.category === k)), ...order.map((t) => { const ns = total((r) => r.category === k && supported(t, r)); return ns ? `${count(t, c, (r) => r.category === k)} / ${ns}` : "–"; })]));
}

// what the extra renderings add: barcode-grader against the like-for-like single pass
const base = order.includes("zxing-errors") ? "zxing-errors" : order.includes("zxing") ? "zxing" : null;
if (hasGrader && base) {
  P("## What the extra renderings add");
  P(`barcode-grader against ${info[base].name} (${base === "zxing-errors" ? "the same decoder with the same error setting, " : ""}one pass over one picture), on all ${rows.length} codes.`);
  table(["", ...CFG.map(cfgName)], ["l", ...CFG.map(() => "r")], [
    ["read by both", ...CFG.map((c) => String(rows.filter((_, i) => res[GRADER][c][i].read && res[base][c][i].read).length))],
    ["only by barcode-grader", ...CFG.map((c) => String(rows.filter((_, i) => res[GRADER][c][i].read && !res[base][c][i].read).length))],
    ["only by the single pass", ...CFG.map((c) => String(rows.filter((_, i) => !res[GRADER][c][i].read && res[base][c][i].read).length))],
    ["by neither", ...CFG.map((c) => String(rows.filter((_, i) => !res[GRADER][c][i].read && !res[base][c][i].read).length))],
  ]);
  P(`Codes only barcode-grader reads, by category (${CFG.map(cfgName).join(" · ")}):`);
  P(...categories.map((k) => ({ k, v: CFG.map((c) => rows.filter((r, i) => r.category === k && res[GRADER][c][i].read && !res[base][c][i].read).length) })).filter((x) => x.v.some(Boolean)).map((x) => `- ${x.k}: ${x.v.join(" · ")}`));
}

// leads: what a decoder reads that barcode-grader does not
if (hasGrader) {
  const others = order.filter((t) => t !== GRADER);
  P("## Where a decoder reads what barcode-grader does not");
  const wins = [];
  for (const t of others) for (const c of CFG) for (const k of categories) {
    const keep = (r) => r.category === k && supported(t, r);
    const a = count(t, c, keep), b = count(GRADER, c, keep);
    if (a > b) wins.push([info[t].name, cfgName(c), k, String(a), String(b), String(total(keep))]);
  }
  if (wins.length) { P("Categories where a decoder reads more codes than barcode-grader, on the codes in that decoder's symbologies:"); table(["tool", "pictures", "category", "tool", "barcode-grader", "codes"], ["l", "l", "l", "r", "r", "r"], wins); }
  else P("No category: on the codes in its own symbologies, no decoder reads more than barcode-grader in any category at any setting.");
  const leads = rows.map((r, i) => ({ r, i, by: others.flatMap((t) => { const at = dpis.filter((d) => res[t][d][i].read); return at.length ? [`${info[t].name} (${r.kind === "png" ? "PNG" : at.map((d) => `${d} dpi`).join(", ")})`] : []; }) })).filter((x) => !res[GRADER][CFG[0]][x.i].read);
  const withLead = leads.filter((x) => x.by.length), without = leads.filter((x) => !x.by.length);
  if (withLead.length) {
    P(`Files barcode-grader does not read and at least one decoder does (${withLead.length}). Each is a lead for the finder:`);
    table(["file", "category", "symbology", "barcode-grader", "read by"], ["l", "l", "l", "l", "l"], withLead.map((x) => [`\`${x.r.file}\``, x.r.category, NAMES[x.r.format], res[GRADER][CFG[0]][x.i].located ? "found, other data" : "not found", x.by.join("; ")]));
  } else P("There is no file that barcode-grader fails to read and one of the decoders reads.");
  if (without.length) { P(`Files barcode-grader does not read and no decoder reads either (${without.length}):`); P(...without.map((x) => `- \`${x.r.file}\` (${x.r.category}, ${NAMES[x.r.format]})${res[GRADER][CFG[0]][x.i].located ? ": found at its place, with other data" : ""}`)); }
}

P("## Each tool");
for (const t of order) {
  const i = info[t], ns = total((r) => supported(t, r));
  P(`### ${t === GRADER ? "barcode-grader" : i.name}`);
  P(...[`- Version: ${status[t].version}${i.license ? ` · licence ${i.license}` : ""}${t === GRADER ? "" : ` · ${i.url}`}`, `- Call: \`${i.call}\``, `- Its symbologies cover ${ns} of the ${rows.length} corpus codes: ${formats.filter((f) => i.supports.includes(f)).map((f) => NAMES[f]).join(", ")}.`, ...(i.note ? [`- ${i.note}`] : []),
    `- Other results (a different value at the code's place, or anything elsewhere on the picture): ${dpis.map((d) => `${count(t, d, undefined, "wrong")} at ${d} dpi`).join(", ")}.`]);
  const cols = t === GRADER ? [CFG[0]] : CFG;
  const head = (first) => [first, "codes", ...cols.map((c) => (t === GRADER ? "read" : cfgName(c))), ...(t !== GRADER && hasGrader ? ["barcode-grader, same codes"] : [])];
  const line = (label, keep) => { const k = (r) => keep(r) && supported(t, r); return [label, String(total(k)), ...cols.map((c) => String(count(t, c, k))), ...(t !== GRADER && hasGrader ? [String(count(GRADER, CFG[0], k))] : [])]; };
  table(head("symbology"), ["l", "r", ...cols.map(() => "r"), "r"].slice(0, head("").length), [...formats.filter((f) => i.supports.includes(f)).map((f) => line(NAMES[f], (r) => r.format === f)), line("**its symbologies**", () => true), ["all, including symbologies it does not read", String(rows.length), ...cols.map((c) => String(count(t, c))), ...(t !== GRADER && hasGrader ? [String(count(GRADER, CFG[0]))] : [])]]);
  table(head("category"), ["l", "r", ...cols.map(() => "r"), "r"].slice(0, head("").length), categories.filter((k) => total((r) => r.category === k && supported(t, r))).map((k) => line(k, (r) => r.category === k)));
  const wrongs = [];
  for (const d of dpis) rows.forEach((r, ix) => {
    if (r.kind === "png" && d !== dpis[0]) return;
    const dets = t === GRADER ? (graded.get(ix)?.codes ?? []) : found[t][r.pictures[d]];
    if (t === GRADER && d !== dpis[0]) return;
    for (const x of dets) if (!score(r, [x]).read) wrongs.push(`\`${r.file}\`${t === GRADER || r.kind === "png" ? "" : ` at ${d} dpi`}: ${x.format} \`${JSON.stringify(x.text).slice(1, -1).slice(0, 60)}\`${x.error ? ` (${x.error})` : ""}, code is ${NAMES[r.format]} \`${r.text}\``);
  });
  if (wrongs.length) { P(`Other results in full (${wrongs.length}):`); P(...wrongs.slice(0, 40).map((w) => `- ${w}`), ...(wrongs.length > 40 ? [`- … ${wrongs.length - 40} more in results.json`] : [])); }
}

if (notRun.length) {
  P("## Tools that could not run here");
  P(...notRun.map((t) => `- ${info[t].name} (${info[t].pkg}${status[t].version ? `; ${status[t].version}` : ""}): ${status[t].why}.`));
}

P("## What each tool does");
P("From each tool's documented interface, not measured here. \"Position\" is where the symbol is in the picture, in pixels.");
const CAP = [
  ["decodes the data", (t) => "yes"],
  ["reports position", (t) => "yes"],
  ["reads a PDF directly", (t) => (t === GRADER ? "yes" : "no (needs a picture)")],
  ["reports size in mm (X-dimension)", (t) => (t === GRADER ? "yes" : "no")],
  ["checks size against GS1's magnification range", (t) => (t === GRADER ? "yes" : "no")],
  ["checks quiet zones", (t) => (t === GRADER ? "yes" : "no")],
  ["checks bar height", (t) => (t === GRADER ? "yes" : "no")],
  ["checks contrast in red light", (t) => (t === GRADER ? "yes" : "no")],
  ["checks GS1 data (Application Identifiers, Digital Link)", (t) => (t === GRADER ? "yes" : "no")],
  ["predicts an ISO/IEC 15416 / 15415 grade", (t) => (t === GRADER ? "yes" : "no")],
];
const capTools = [GRADER, ...Object.keys(TOOLS).filter((t) => t !== "zxing-errors"), ...Object.keys(PY_TOOLS)];
table(["", ...capTools.map((t) => (t === GRADER ? "barcode-grader" : info[t].name))], ["l", ...capTools.map(() => "l")], CAP.map(([label, f]) => [label, ...capTools.map(f)]));
P("Notes: zxing-cpp and rxing flag whether a symbol carries GS1 data (and zxing-cpp can print it with its Application Identifiers) but do not validate it. ZBar gives each result a \"quality\" number (a relative figure for how confidently it decoded), which is not a print-quality grade. A caller who knows a picture's resolution can turn a decoder's pixel position into a width; none of the decoders does that or compares it with a specification.");
P("Other open-source projects that do grade (student and hobby implementations of ISO/IEC 15416 or 15415 on photos of printed codes) are listed in `bench/compare/README.md`; they were not run here.");

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "results.md"), md.join("\n").replace(/\n+$/, "\n"));

// ------------------------------------------------------------ results.json
const outcome = (o) => (o.read ? "read" : o.located ? "other-data" : "none");
const json = {
  generatedBy: "bench/compare/run.mjs",
  corpus: { files: rows.length, pdf: nPdf, png: nPng, dir: relative(ROOT, corpusDir) || "." },
  dpis,
  environment: { node: process.version, platform: process.platform, arch: process.arch, python: pyVersions.python ?? null },
  rule: { overlap: 0.15, see: "bench/compare/lib/match.mjs" },
  tools: Object.fromEntries([...order, ...notRun].map((t) => [t, { name: info[t].name, ran: !!status[t].ran, version: status[t].version ?? null, ...(status[t].why ? { why: status[t].why } : {}), ...(status[t].errors ? { errors: status[t].errors } : {}), license: info[t].license ?? pkg.license, call: info[t].call, supports: info[t].supports,
    ...(status[t].ran ? { codesInItsSymbologies: total((r) => supported(t, r)), read: Object.fromEntries(CFG.map((c) => [c, count(t, c)])), located: Object.fromEntries(CFG.map((c) => [c, count(t, c, undefined, "located")])), otherResults: Object.fromEntries(dpis.map((d) => [d, count(t, d, undefined, "wrong")])),
      bySymbology: Object.fromEntries(formats.map((f) => [f, { codes: total((r) => r.format === f), supported: info[t].supports.includes(f), read: Object.fromEntries(CFG.map((c) => [c, count(t, c, (r) => r.format === f)])) }])),
      byCategory: Object.fromEntries(categories.map((k) => [k, { codes: total((r) => r.category === k), codesInItsSymbologies: total((r) => r.category === k && supported(t, r)), read: Object.fromEntries(CFG.map((c) => [c, count(t, c, (r) => r.category === k)])) }])) } : {}) }])),
  files: rows.map((r, i) => ({ file: r.file, category: r.category, format: r.format, text: r.text, results: Object.fromEntries(order.map((t) => [t, t === GRADER ? outcome(res[t][CFG[0]][i]) : Object.fromEntries(dpis.map((d) => [d, outcome(res[t][d][i])]))])) })),
};
writeFileSync(join(out, "results.json"), JSON.stringify(json, null, 1) + "\n");

const w = Math.max(...order.map((t) => info[t].name.length));
for (const t of order) console.log(`${info[t].name.padEnd(w)}  ${CFG.map((c) => `${cfgName(c)}: ${String(count(t, c)).padStart(3)}`).join("   ")}   of ${total((r) => supported(t, r))} in its symbologies, ${rows.length} in all`);
for (const t of notRun) console.log(`${info[t].name.padEnd(w)}  could not run: ${status[t].why}`);
console.log(`report: ${relative(process.cwd(), join(out, "results.md"))}`);
process.exit(0); // the wasm decoders keep handles open
