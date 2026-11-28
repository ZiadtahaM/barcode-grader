// The report as JUnit XML, for CI systems that show test results: one test suite per file, one
// test case per code.
import { VERDICT, countResults, isGraded, measurementRows, shownValue, type FailOn, type FileResult } from "./model.js";

/** Options for the JUnit report. */
export type JunitOptions = {
  /** which verdicts are a failed test case: default "check" (anything to check or fix) */
  failOn?: FailOn;
  /** a file without a code is a skipped test case, not an error; default false */
  allowEmpty?: boolean;
};

// XML 1.0 has no place for control characters (a GS1 separator is one)
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The report as JUnit XML. A code is a failed test case when its verdict counts under `failOn`,
 * with what to fix as the failure's text; its measurements are in `system-out`. A file that
 * couldn't be read, or has no code, is a test case with an error.
 */
export function formatJunit(results: FileResult | readonly FileResult[], o: JunitOptions = {}): string {
  const list = Array.isArray(results) ? (results as readonly FileResult[]) : [results as FileResult];
  const failOn = o.failOn ?? "check";
  const fails = (v: string) => (failOn === "never" ? false : failOn === "fail" ? v === "fail" : v !== "ok");
  let tests = 0, failures = 0, errors = 0, skipped = 0;
  const suites: string[] = [];
  for (const r of list) {
    const cases: string[] = [];
    let f = 0, e = 0, s = 0;
    if (!isGraded(r)) {
      e++;
      cases.push(`    <testcase classname="${esc(r.file)}" name="read the file">\n      <error message="${esc(r.error)}"/>\n    </testcase>`);
    } else if (!r.codes.length) {
      if (o.allowEmpty) { s++; cases.push(`    <testcase classname="${esc(r.file)}" name="find a code">\n      <skipped message="no barcodes or 2D codes found"/>\n    </testcase>`); }
      else { e++; cases.push(`    <testcase classname="${esc(r.file)}" name="find a code">\n      <error message="no barcodes or 2D codes found"/>\n    </testcase>`); }
    } else {
      for (const c of r.codes) {
        const name = `${c.name} ${shownValue(c)}${r.kind === "pdf" ? `, page ${c.page}` : ""}`;
        const body: string[] = [];
        if (fails(c.verdict)) {
          f++;
          body.push(`      <failure message="${esc(c.issues[0]?.text ?? VERDICT[c.verdict])}" type="${esc(c.issues[0]?.rule ?? c.verdict)}">${esc(c.issues.map((i) => `${i.level === "fail" ? "x" : "!"} ${i.text}`).join("\n"))}</failure>`);
        }
        const out = [...measurementRows(c).map(([k, v]) => `${k.padEnd(12)} ${v}`), `${"Verdict".padEnd(12)} ${VERDICT[c.verdict]}`, ...(fails(c.verdict) ? [] : c.issues.map((i) => `${i.level === "fail" ? "x" : "!"} ${i.text}`))];
        body.push(`      <system-out>${esc(out.join("\n"))}</system-out>`);
        cases.push(`    <testcase classname="${esc(r.file)}" name="${esc(name)}">\n${body.join("\n")}\n    </testcase>`);
      }
    }
    const n = isGraded(r) && r.codes.length ? countResults(r).codes : 1;
    tests += n; failures += f; errors += e; skipped += s;
    suites.push(`  <testsuite name="${esc(r.file)}" tests="${n}" failures="${f}" errors="${e}" skipped="${s}">\n${cases.join("\n")}\n  </testsuite>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="barcode-grader" tests="${tests}" failures="${failures}" errors="${errors}" skipped="${skipped}">\n${suites.join("\n")}\n</testsuites>\n`;
}
