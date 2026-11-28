// False alarms on real labels: grades the first four pages of each label file and scores what it
// says about codes against hand-read ground truth. The label files are third-party artwork and are
// not in this repo; see bench/README.md for the layout.
//
//   npm run build && node bench/labels.mjs --dir <labels>/files --truth <labels>/ground_truth.json
//
// ground_truth.json: { "files": { "<id>": { "codes": [{ "format", "value" }], "accept": ["regex", ...] } } }
// <dir>/<id>/ holds one PDF or image. A code counts as read when its value appears in what the
// grader says; anything said about a code that isn't "looks right" (and isn't matched by one of
// the file's accept patterns, for findings that are defensible either way) is a false alarm, as is
// any code reported that isn't in the ground truth.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gradeFile } from "../dist/node.js";

const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const dir = arg("dir"), truth = JSON.parse(readFileSync(arg("truth"), "utf8")).files;
const verbose = process.argv.includes("--verbose");
const tot = { hit: 0, miss: 0, fa: 0 };
const ex = { miss: [], fa: [] };
for (const [id, g] of Object.entries(truth).sort()) {
  const files = readdirSync(join(dir, id)).filter((f) => /\.(pdf|png|jpe?g|svg)$/i.test(f));
  if (!files.length) { console.error(`${id}: no file`); continue; }
  const r = await gradeFile(join(dir, id, files[0]), { pages: [1, 2, 3, 4] });
  const said = r.codes.map((c) => c.summary);
  const accept = (g.accept ?? []).map((a) => new RegExp(a));
  for (const code of g.codes ?? []) {
    if (said.some((x) => x.includes(code.value) || x.includes(code.value.replace(/^0/, "")))) tot.hit++;
    else { tot.miss++; ex.miss.push(`${id}: ${code.format} ${code.value} not reported`); }
  }
  for (const [i, x] of said.entries()) {
    const c = r.codes[i];
    const known = (g.codes ?? []).some((k) => c.text === k.value || c.text === k.value.replace(/^0/, "") || x.includes(k.value));
    const fine = c.verdict === "ok" || /look right\.?( |\(|$)|reads \d+\.$|opens https?:\/\/\S+\.?$/.test(x);
    if (known && (fine || accept.some((a) => a.test(x)))) continue;
    if (!known && accept.some((a) => a.test(x))) continue;
    tot.fa++;
    ex.fa.push(`${id}: ${known ? "problem on a real code: " : ""}${x.slice(0, 220)}`);
  }
  if (verbose) console.error(`${id}: ${r.codes.length} codes`);
}
console.log(`labels: ${Object.keys(truth).length}  codes read: ${tot.hit}  missed: ${tot.miss}  false alarms: ${tot.fa}`);
for (const k of ["miss", "fa"]) for (const e of ex[k]) console.log(`  ${k.padEnd(4)} ${e}`);
