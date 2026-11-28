// Validation bench: runs the grader on every corpus file and scores what it says against ground truth.
//
//   npm run build && node bench/run.mjs [--out bench/runs/<name>] [--only id-prefix,...] [--real <dir>] [--workers 4]
//
// bench/corpus is the synthetic corpus (bench/gen/build.py writes it; committed). --real points at a
// private set of real artwork with its own manifest.json (see bench/README.md); those files are not
// in the repo. Each code's report text is classified per rule with the patterns in bench/rules.json,
// and each ground-truth code is matched to a reported code by its box on the page.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const HERE = dirname(fileURLToPath(import.meta.url));

if (!isMainThread) {
  // one worker: grade the files it is sent
  const { gradeFile } = await import(join(HERE, "..", "dist", "node.js"));
  parentPort.on("message", async (job) => {
    const t0 = Date.now();
    try {
      const r = await gradeFile(job.file, { pages: job.pages });
      parentPort.postMessage({ id: job.id, ms: Date.now() - t0, codes: r.codes.map((c) => ({ page: c.page, format: c.format, text: c.text, error: c.error, box: c.box, summary: c.summary, verdict: c.verdict, grade: c.grade?.letter ?? null, issues: c.issues })) });
    } catch (e) {
      parentPort.postMessage({ id: job.id, error: String(e?.message ?? e) });
    }
  });
} else {
  await main();
}

async function main() {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
  const out = arg("out", join(HERE, "runs", "latest"));
  const only = arg("only")?.split(",");
  const realDir = arg("real");
  const nWorkers = Number(arg("workers", String(Math.max(1, Math.min(8, availableParallelism() - 1)))));
  mkdirSync(out, { recursive: true });
  const rules = JSON.parse(readFileSync(join(HERE, "rules.json"), "utf8"));
  // placement (folds, cuts, curves) needs a dieline reader this package doesn't have: not scored
  const RULES = ["found", "checkDigit", "size", "barHeight", "quiet", "colour", "symbology", "hri", "grade"];

  // ------------------------------------------------------------ corpus
  const items = [];
  const synth = JSON.parse(readFileSync(join(HERE, "corpus", "manifest.json"), "utf8"));
  for (const it of synth.items) { it.source = "synthetic"; for (const f of it.files) f.file = join(HERE, "corpus", f.file); items.push(it); }
  if (realDir) {
    const m = JSON.parse(readFileSync(join(realDir, "manifest.json"), "utf8"));
    for (const r of Array.isArray(m) ? m : m.items) { const it = fromReal(r); it.source = "real"; for (const f of it.files) f.file = join(realDir, f.file); items.push(it); }
  }
  const todo = items.filter((it) => !only || only.some((o) => it.id.startsWith(o)));
  const jobs = todo.flatMap((it) => it.files.map((f) => ({ it, f })));

  // ------------------------------------------------------------ run
  const results = new Map();
  const started = Date.now();
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(nWorkers, jobs.length) }, () => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url));
    const send = () => {
      if (next >= jobs.length) { w.terminate().then(resolve); return; }
      const id = next++, { f } = jobs[id];
      w.postMessage({ id, file: f.file, pages: f.pages });
    };
    w.on("message", (m) => {
      results.set(m.id, m);
      if (++done % 25 === 0) console.error(`${done}/${jobs.length} files, ${Math.round((Date.now() - started) / 1000)}s`);
      send();
    });
    w.on("error", reject);
    send();
  })));

  // ------------------------------------------------------------ score
  const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const overlap = (a, b) => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]) / Math.max(1e-9, Math.min(area(a), area(b)));
  const boxArr = (b) => [b.x, b.y, b.x + b.w, b.y + b.h];
  const classify = (text) => {
    let t = text;
    for (const p of rules.okPhrases) t = t.replace(new RegExp(p, "gi"), " ");
    const flags = {};
    for (const [r, pats] of Object.entries(rules.rules)) flags[r] = pats.some((p) => new RegExp(p, "i").test(t));
    return flags;
  };
  const G = "FDCBA";
  const rows = [], extras = [], errors = [];
  let ms = 0;
  jobs.forEach(({ it, f }, id) => {
    const r = results.get(id), name = basename(f.file);
    if (!r || r.error) errors.push({ item: it.id, file: name, error: r?.error ?? "no result" });
    ms += r?.ms ?? 0;
    const codes = r?.codes ?? [];
    const used = new Set();
    it.codes.forEach((t, ti) => {
      const page = t.page ?? 1;
      let best = -1, bs = 0.15;
      codes.forEach((c, i) => { if (used.has(i) || (c.page ?? 1) !== page) return; const s = overlap(t.bbox, boxArr(c.box)); if (s > bs) { bs = s; best = i; } });
      const found = best >= 0;
      if (found) used.add(best);
      const problem = found ? codes[best].summary : "";
      const flags = found ? classify(problem) : {};
      const grade = found ? codes[best].grade : null;
      const verdict = {};
      for (const rule of RULES) {
        const e = rule === "found" ? (t.expect.found === "ok" ? null : "flag") : t.expect[rule];
        if (e === undefined || e === null) { verdict[rule] = "-"; continue; }
        if (rule === "found") { verdict[rule] = found ? "hit" : "miss"; continue; }
        if (rule === "grade") {
          if (!found || !grade) verdict[rule] = "none";
          else { const d = Math.abs(G.indexOf(grade) - G.indexOf(e)); verdict[rule] = d === 0 ? "exact" : d <= 1 ? "within1" : "off"; }
          continue;
        }
        const fl = !!flags[rule];
        verdict[rule] = e === "flag" ? (fl ? "hit" : "miss") : e === "ok" ? (fl ? "fa" : "tn") : fl ? "any+" : "any-";
      }
      rows.push({ item: it.id, category: it.category, source: it.source, file: name, code: ti, format: t.format, found, problem, grade, expect: t.expect, verdict });
    });
    codes.forEach((c, i) => { if (!used.has(i)) extras.push({ item: it.id, file: name, problem: `${c.format}:${c.text}${c.error ? ` (${c.error})` : ""} :: ${c.summary}` }); });
  });

  // ------------------------------------------------------------ report
  const tally = (rs, rule) => { const c = {}; for (const r of rs) c[r.verdict[rule]] = (c[r.verdict[rule]] ?? 0) + 1; return c; };
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "–");
  const pkg = JSON.parse(readFileSync(join(HERE, "..", "package.json"), "utf8"));
  const lines = [];
  for (const src of ["all", "synthetic", "real"]) {
    const rs = src === "all" ? rows : rows.filter((r) => r.source === src);
    if (!rs.length || (src !== "all" && !realDir)) continue;
    lines.push(`## ${src === "all" ? (realDir ? "synthetic + real" : "synthetic") : src}: ${rs.length} codes`, "");
    lines.push("| rule | should flag | hit | miss | recall | should pass | false alarm | FA rate |", "|---|---:|---:|---:|---:|---:|---:|---:|");
    for (const rule of RULES.filter((x) => x !== "grade")) {
      const c = tally(rs, rule), hit = c.hit ?? 0, miss = c.miss ?? 0, fa = c.fa ?? 0, tn = c.tn ?? 0;
      lines.push(`| ${rule} | ${hit + miss} | ${hit} | ${miss} | ${pct(hit, hit + miss)} | ${fa + tn} | ${fa} | ${pct(fa, fa + tn)} |`);
    }
    const c = tally(rs, "grade"), n = (c.exact ?? 0) + (c.within1 ?? 0) + (c.off ?? 0) + (c.none ?? 0);
    lines.push("", `Grade against the reference ISO/IEC 15416 grade: ${n} codes · exact ${c.exact ?? 0} · within one grade ${(c.exact ?? 0) + (c.within1 ?? 0)} · off by 2+ ${c.off ?? 0} · no grade ${c.none ?? 0}`, "");
  }
  const head = [`# barcode-grader ${pkg.version} bench`, "", `${new Date().toISOString()} · Node ${process.version} · ${jobs.length} files · ${rows.length} codes · ${errors.length} errors · ${extras.length} extra detections · ${Math.round(ms / 1000)} s of grading`, ""];
  const cat = ["## By category (hits/should-flag, FA = false alarms; grade: within one/graded)", "", `| category | rows | ${RULES.join(" | ")} |`, `|---|---:|${RULES.map(() => "---").join("|")}|`];
  for (const k of [...new Set(rows.map((r) => r.category))].sort()) {
    const cr = rows.filter((r) => r.category === k);
    const cell = (rule) => {
      const c = tally(cr, rule);
      if (rule === "grade") { const n = (c.exact ?? 0) + (c.within1 ?? 0) + (c.off ?? 0) + (c.none ?? 0); return n ? `${(c.exact ?? 0) + (c.within1 ?? 0)}/${n}` : ""; }
      return [c.hit || c.miss ? `${c.hit ?? 0}/${(c.hit ?? 0) + (c.miss ?? 0)}` : "", c.fa ? `FA${c.fa}` : ""].filter(Boolean).join(" ");
    };
    cat.push(`| ${k} | ${cr.length} | ${RULES.map(cell).join(" | ")} |`);
  }
  const ex = ["", "## Misses and false alarms", ""];
  for (const rule of RULES.filter((x) => x !== "grade")) for (const v of ["miss", "fa"]) {
    const list = rows.filter((r) => r.verdict[rule] === v);
    if (!list.length) continue;
    ex.push(`### ${rule} ${v === "miss" ? "missed" : "false alarm"} (${list.length})`, "");
    for (const r of list.slice(0, 15)) ex.push(`- ${r.file}${r.found ? "" : " (code not found)"}: ${(r.problem || "—").slice(0, 300)}`);
    ex.push("");
  }
  const off = rows.filter((r) => r.verdict.grade === "off" || r.verdict.grade === "none");
  if (off.length) { ex.push(`### grade off by 2+ or not given (${off.length})`, ""); for (const r of off.slice(0, 15)) ex.push(`- ${r.file}: reference ${r.expect.grade}, got ${r.grade ?? "none"}`); ex.push(""); }
  if (errors.length) { ex.push("## Errors", ""); for (const e of errors.slice(0, 30)) ex.push(`- ${e.file}: ${e.error}`); ex.push(""); }
  if (extras.length) { ex.push("## Extra detections (no ground-truth code there)", ""); for (const e of extras.slice(0, 30)) ex.push(`- ${e.file}: ${e.problem.slice(0, 200)}`); }
  const md = [...head, ...lines, ...cat, ...ex].join("\n");
  writeFileSync(join(out, "summary.md"), md);
  writeFileSync(join(out, "rows.json"), JSON.stringify({ version: pkg.version, rows, extras, errors }, null, 1));
  console.log([...head, ...lines].join("\n"));
  console.log(`full report: ${join(out, "summary.md")}`);
}

/** A real-artwork manifest entry (manual ground truth) as per-rule expectations. */
function fromReal(r) {
  const photo = r.mime.startsWith("image/");
  const codes = r.codes.map((c) => {
    const p = new Set(c.problems ?? []);
    const has = (...k) => k.some((x) => p.has(x));
    const e = {};
    e.checkDigit = c.check_digit_ok === false ? "flag" : c.check_digit_ok ? "ok" : "any";
    e.hri = c.hri_matches === "no" ? "flag" : c.hri_matches === "yes" ? "ok" : "any";
    const sized = r.has_print_size && c.vector && !has("not_drawn_to_stated_size", "diagram_not_to_scale", "raster_image_lowres");
    if (!r.has_print_size) e.size = "ok";
    else if (!sized) e.size = "any";
    else if (has("undersized", "tiny")) e.size = "flag";
    else if (c.drawn_x_mm && /EAN|UPC/.test(c.format)) { const m = c.drawn_x_mm / 0.33; e.size = m < 0.795 || m > 2.005 ? "flag" : m < 0.905 ? "any" : "ok"; }
    else e.size = "any";
    e.barHeight = has("truncated_bottom") ? "flag" : sized && !has("truncated_by_image_edge") ? "ok" : "any";
    e.quiet = has("dimension_lines_in_quiet_zone", "arrow_drawn_over_symbol") ? "flag" : has("dashed_border_close_to_quiet_zone", "near_image_edge", "truncated_by_image_edge") || photo ? "any" : "ok";
    e.colour = has("blur", "scanned_look", "crinkled_film", "wrinkled_foil", "raster_image_lowres") ? "any" : "ok";
    e.symbology = photo && !/QR/.test(c.format) ? "ok" : "any";
    return { format: c.format, text: c.text, gs1: c.gs1, bbox: c.bbox, page: c.page, expect: e };
  });
  const pages = r.ground_truth_pages ?? (r.mime === "application/pdf" ? [...new Set(r.codes.map((c) => c.page))].sort((a, b) => a - b) : undefined);
  return { id: `real-${r.id}`, category: photo ? "real-photo" : "real-pdf", desc: r.notes ?? "", files: [{ file: r.file, mime: r.mime, sized: r.has_print_size, ...(pages ? { pages } : {}) }], codes };
}

