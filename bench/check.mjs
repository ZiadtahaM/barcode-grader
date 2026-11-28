// Guards the published numbers: tallies bench/runs/latest/rows.json per rule and compares with
// bench/expected.json. CI runs this after `npm run bench`, so a change that moves any number in the
// README fails until expected.json (and the README) are updated in the same pull request.
//   node bench/check.mjs            compare
//   node bench/check.mjs --update   write expected.json from the latest run
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const { rows, extras, errors } = JSON.parse(readFileSync(join(HERE, "runs", "latest", "rows.json"), "utf8"));
const rs = rows.filter((r) => r.source === "synthetic");
const rules = [...new Set(rs.flatMap((r) => Object.keys(r.verdict)))].sort();
const got = { codes: rs.length, errors: errors.length, extraDetections: extras.length, rules: {} };
for (const rule of rules) {
  const c = {};
  for (const r of rs) if (r.verdict[rule] != null) c[r.verdict[rule]] = (c[r.verdict[rule]] ?? 0) + 1;
  got.rules[rule] = Object.fromEntries(Object.entries(c).sort());
}
const path = join(HERE, "expected.json");
if (process.argv.includes("--update")) {
  writeFileSync(path, JSON.stringify(got, null, 2) + "\n");
  console.log(`wrote ${path}`);
} else {
  const want = JSON.parse(readFileSync(path, "utf8"));
  const a = JSON.stringify(want), b = JSON.stringify(got);
  if (a !== b) {
    console.error("Benchmark numbers changed.\n");
    for (const rule of new Set([...Object.keys(want.rules), ...Object.keys(got.rules)])) {
      const w = JSON.stringify(want.rules[rule] ?? {}), g = JSON.stringify(got.rules[rule] ?? {});
      if (w !== g) console.error(`  ${rule}: expected ${w}, got ${g}`);
    }
    for (const k of ["codes", "errors", "extraDetections"]) if (want[k] !== got[k]) console.error(`  ${k}: expected ${want[k]}, got ${got[k]}`);
    console.error("\nIf this is intended, run `node bench/check.mjs --update` and update the tables in README.md.");
    process.exit(1);
  }
  console.log("Benchmark numbers match bench/expected.json.");
}
