// The report as GitHub-flavoured Markdown, for a job summary or a pull request comment: the
// verdict in a line, a table of the codes, and each code's measurements folded away.
import type { CodeReport } from "../rules/check.js";
import { VERDICT, countResults, fileLine, isGraded, measurementRows, shownValue, showsPage, verdictLine, type FileResult } from "./model.js";

/** Options for the Markdown report. */
export type MarkdownOptions = {
  /** the heading above the verdict; default "Barcode check" */
  title?: string;
};

const cell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").replace(/[<>]/g, (m) => (m === "<" ? "&lt;" : "&gt;"));
const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;

function size(c: CodeReport): string {
  if (!c.size) return "";
  return c.size.magnification != null ? `${c.size.magnification}%` : `X ${c.size.xMm.toFixed(3)} mm`;
}

/**
 * The report as Markdown: a heading with the verdict, a table with one row per code (file, code,
 * what it says, size, predicted grade, verdict), then a `<details>` per code that needs attention
 * with what to fix and its measurements.
 */
export function formatMarkdown(results: FileResult | readonly FileResult[], o: MarkdownOptions = {}): string {
  const list = Array.isArray(results) ? (results as readonly FileResult[]) : [results as FileResult];
  const n = countResults(list);
  const many = list.length > 1;
  const lines: string[] = [];
  lines.push(`### ${o.title ?? "Barcode check"}: ${verdictLine(n)}`, "");
  if (!many && list[0] && isGraded(list[0])) lines.push(`${code(list[0].file)}: ${fileLine(list[0])}`, "");

  if (n.codes) {
    lines.push(`|${many ? " File |" : ""} Code | Says | Size | Grade | Verdict |`, `|${many ? "---|" : ""}---|---|---:|:---:|---|`);
    for (const r of list) {
      if (!isGraded(r)) continue;
      for (const c of r.codes) {
        lines.push(`|${many ? ` ${cell(r.file)} |` : ""} ${cell(c.name)}${showsPage(r) ? `, page ${c.page}` : ""} | ${cell(shownValue(c))} | ${size(c)} | ${c.grade?.letter ?? ""} | ${c.verdict === "ok" ? VERDICT.ok : `**${VERDICT[c.verdict]}**`} |`);
      }
    }
    lines.push("");
  }

  const quiet = list.filter((r) => isGraded(r) ? !r.codes.length : true);
  for (const r of quiet) {
    if (many || !isGraded(r)) lines.push(`- ${code(r.file)}: ${isGraded(r) ? fileLine(r) : html(r.error)}`);
  }
  if (lines[lines.length - 1] !== "") lines.push("");

  for (const r of list) {
    if (!isGraded(r)) continue;
    for (const c of r.codes) {
      if (c.verdict === "ok") continue;
      lines.push("<details>", `<summary>${many ? `${html(r.file)}: ` : ""}${html(c.name)} ${html(shownValue(c))}${showsPage(r) ? `, page ${c.page}` : ""}: ${VERDICT[c.verdict].toLowerCase()}</summary>`, "");
      for (const i of c.issues) lines.push(`- ${i.level === "fail" ? "**Fix:**" : "Check:"} ${html(i.text)}`);
      lines.push("", "| | |", "|---|---|");
      for (const [k, v] of measurementRows(c)) lines.push(`| ${k} | ${cell(v)} |`);
      lines.push("", "</details>", "");
    }
  }
  return lines.join("\n").replace(/\n+$/, "\n");
}
