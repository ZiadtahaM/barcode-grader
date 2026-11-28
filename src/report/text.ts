// The report as plain text for a terminal.
import type { FileReport } from "../core.js";
import { VERDICT, countResults, fileLine, isGraded, measurementRows, shownValue, showsPage, type Counts, type FileResult } from "./model.js";

/** Options for the text report. */
export type TextOptions = {
  /** ANSI colour for a terminal: verdicts in green, yellow and red. Default false (plain text). */
  colour?: boolean;
};

const PAINT = { ok: 32, check: 33, fail: 31 } as const;

/**
 * One file's report as plain text: a line for the file, then each code with its measurements,
 * verdict and what to fix. `name` is what to call the file.
 */
export function formatReport(r: FileReport, name = "file", o: TextOptions = {}): string {
  const sgr = (code: number | string, s: string) => (o.colour ? `\u001b[${code}m${s}\u001b[0m` : s);
  const lines: string[] = [];
  lines.push(`${sgr(1, `${name}:`)} ${fileLine(r)}`);
  for (const c of r.codes) {
    lines.push("");
    lines.push(`${sgr(1, c.name)}  ${shownValue(c)}${showsPage(r) ? `  page ${c.page}` : ""}`);
    for (const [k, v] of measurementRows(c)) lines.push(`  ${sgr(2, k.padEnd(12))} ${v}`);
    lines.push(`  ${sgr(2, "Verdict".padEnd(12))} ${sgr(`1;${PAINT[c.verdict]}`, VERDICT[c.verdict])}`);
    for (const i of c.issues) lines.push(`  ${sgr(PAINT[i.level], i.level === "fail" ? "x" : "!")} ${i.text}`);
  }
  return lines.join("\n");
}

/** The closing line for several files: "4 files, 7 codes: 5 look right, 1 to check, 1 will likely fail". */
export function totalsLine(n: Counts): string {
  const files = `${n.files} file${n.files === 1 ? "" : "s"}`;
  const codes = `${n.codes} code${n.codes === 1 ? "" : "s"}`;
  const parts = [n.ok ? `${n.ok} look${n.ok === 1 ? "s" : ""} right` : "", n.check ? `${n.check} to check` : "", n.fail ? `${n.fail} will likely fail` : ""].filter(Boolean);
  const tail = [n.empty ? `${n.empty} file${n.empty === 1 ? "" : "s"} without a code` : "", n.unreadable ? `${n.unreadable} file${n.unreadable === 1 ? "" : "s"} couldn't be read` : ""].filter(Boolean);
  return `${files}, ${codes}${parts.length ? `: ${parts.join(", ")}` : ""}${tail.length ? `; ${tail.join(", ")}` : ""}`;
}

/**
 * The text report for one file or several. One file reads exactly as `formatReport`; several are
 * separated by a blank line and closed with a line of totals. A file that couldn't be read is one
 * line with the reason.
 */
export function formatText(results: FileResult | readonly FileResult[], o: TextOptions = {}): string {
  const list = Array.isArray(results) ? (results as readonly FileResult[]) : [results as FileResult];
  const blocks = list.map((r) => (isGraded(r) ? formatReport(r, r.file, o) : `${o.colour ? `\u001b[1m${r.file}:\u001b[0m` : `${r.file}:`} ${r.error}`));
  if (list.length > 1) blocks.push(totalsLine(countResults(list)));
  return blocks.join("\n\n");
}
