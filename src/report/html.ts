// The report as one HTML file: nothing fetched, nothing scripted, prints on paper as it shows on
// screen. The verdict comes first, then a block per code with what to fix above its measurements.
import type { CodeReport } from "../rules/check.js";
import { TOOL, VERDICT, countResults, fileLine, isGraded, measurementRows, shownValue, showsPage, verdictLine, type FileResult } from "./model.js";

/** Options for the HTML report. */
export type HtmlOptions = {
  /** the page's title; default "Barcode check" */
  title?: string;
  /** a date to print under the verdict (as text, e.g. "2026-03-01"); none by default, so the same report gives the same file */
  date?: string;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const CSS = `
:root{--ink:#16181d;--soft:#5b6370;--line:#e4e7ec;--ok:#17703a;--ok-bg:#e9f6ee;--check:#8a5a00;--check-bg:#fdf3d7;--fail:#b3261e;--fail-bg:#fdecea}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
main{max-width:760px;margin:0 auto;padding:48px 24px 64px}
h1{font-size:30px;line-height:1.2;font-weight:650;letter-spacing:-.01em;margin:0 0 8px}
h1.ok{color:var(--ok)}h1.check{color:var(--check)}h1.fail{color:var(--fail)}
.sub{color:var(--soft);margin:0}
h2{font-size:17px;font-weight:600;margin:40px 0 4px;overflow-wrap:anywhere}
h2+.sub{margin-bottom:8px}
.code{border-top:1px solid var(--line);padding:20px 0 4px;break-inside:avoid}
.head{display:flex;gap:12px;align-items:baseline;justify-content:space-between;flex-wrap:wrap}
.name{font-weight:600;font-size:17px}
.says{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px;color:var(--soft);margin-left:8px;overflow-wrap:anywhere}
.page{color:var(--soft);font-size:14px;margin-left:8px}
.verdict{font-size:14px;font-weight:600;padding:2px 10px;border-radius:999px;white-space:nowrap}
.verdict.ok{color:var(--ok);background:var(--ok-bg)}.verdict.check{color:var(--check);background:var(--check-bg)}.verdict.fail{color:var(--fail);background:var(--fail-bg)}
ul.issues{list-style:none;margin:12px 0 0;padding:0}
ul.issues li{padding:8px 12px;border-radius:8px;margin-top:6px}
ul.issues li.fail{background:var(--fail-bg)}ul.issues li.check{background:var(--check-bg)}
ul.issues b{font-weight:600;margin-right:6px}
ul.issues li.fail b{color:var(--fail)}ul.issues li.check b{color:var(--check)}
dl{display:grid;grid-template-columns:120px 1fr;gap:4px 16px;margin:14px 0 12px;font-size:15px}
dt{color:var(--soft)}dd{margin:0;overflow-wrap:anywhere}
.error{color:var(--fail)}
footer{border-top:1px solid var(--line);margin-top:32px;padding-top:16px;color:var(--soft);font-size:13px}
@media (max-width:520px){main{padding:28px 16px 40px}h1{font-size:24px}dl{grid-template-columns:1fr;gap:0}dt{margin-top:8px}}
@media print{main{max-width:none;padding:0}body{font-size:11pt}h1{font-size:20pt}.verdict,ul.issues li{-webkit-print-color-adjust:exact;print-color-adjust:exact}@page{margin:16mm}}
`.trim();

function codeBlock(c: CodeReport, page: boolean): string {
  const issues = c.issues.length
    ? `<ul class="issues">${c.issues.map((i) => `<li class="${i.level}"><b>${i.level === "fail" ? "Fix" : "Check"}</b>${esc(i.text)}</li>`).join("")}</ul>`
    : "";
  const rows = measurementRows(c).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  return `<section class="code">
<div class="head"><div><span class="name">${esc(c.name)}</span><span class="says">${esc(shownValue(c))}</span>${page ? `<span class="page">page ${c.page}</span>` : ""}</div><span class="verdict ${c.verdict}">${VERDICT[c.verdict]}</span></div>
${issues}
<dl>${rows}</dl>
</section>`;
}

/**
 * The report as a self-contained HTML page (inline styles, no scripts, no requests) that prints
 * cleanly: the verdict as the heading, then each file's codes with what to fix and their
 * measurements, in the same words as the text report.
 */
export function formatHtml(results: FileResult | readonly FileResult[], o: HtmlOptions = {}): string {
  const list = Array.isArray(results) ? (results as readonly FileResult[]) : [results as FileResult];
  const n = countResults(list);
  const many = list.length > 1;
  const tone = n.fail || n.unreadable || !n.codes ? "fail" : n.check ? "check" : "ok";
  const title = o.title ?? "Barcode check";
  const only = !many ? list[0] : undefined;
  const sub = [
    only ? `${esc(only.file)}${isGraded(only) ? `: ${esc(fileLine(only))}` : ""}` : `${n.files} files, ${n.codes} code${n.codes === 1 ? "" : "s"}`,
    o.date ? esc(o.date) : "",
  ].filter(Boolean).join(" · ");
  const body = list.map((r) => {
    const head = many ? `<h2>${esc(r.file)}</h2>\n<p class="sub">${isGraded(r) ? esc(fileLine(r)) : `<span class="error">${esc(r.error)}</span>`}</p>\n` : !isGraded(r) ? `<p class="error">${esc(r.error)}</p>\n` : "";
    return `${head}${isGraded(r) ? r.codes.map((c) => codeBlock(c, showsPage(r))).join("\n") : ""}`;
  }).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="${TOOL.name} ${TOOL.version}">
<title>${esc(title)}${only ? `: ${esc(only.file)}` : ""}</title>
<style>
${CSS}
</style>
</head>
<body>
<main>
<header>
<h1 class="${tone}">${esc(verdictLine(n) || "Nothing was checked")}</h1>
<p class="sub">${sub}</p>
</header>
${body}
<footer>${TOOL.name} ${TOOL.version}. A screen check of the artwork, not a verifier: ink spread, substrate and press can lower the printed grade.</footer>
</main>
</body>
</html>
`;
}
