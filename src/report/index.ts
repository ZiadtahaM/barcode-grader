// The report formats: pure functions from a checked file (or several) to text, with no file or
// network access, so they run in Node and in a browser alike.
import { formatHtml, type HtmlOptions } from "./html.js";
import { formatJson } from "./json.js";
import { formatJunit, type JunitOptions } from "./junit.js";
import { formatMarkdown, type MarkdownOptions } from "./markdown.js";
import type { FileResult, Format } from "./model.js";
import { formatSarif, type SarifOptions } from "./sarif.js";
import { formatText, type TextOptions } from "./text.js";

export { VERSION } from "./version.js";
export { FORMATS, applyMinGrade, countResults, isGraded, verdictLine } from "./model.js";
export type { Counts, FailOn, FailedFile, FileResult, Format, GradedFile, MinGrade } from "./model.js";
export { formatReport, formatText, type TextOptions } from "./text.js";
export { SCHEMA_VERSION, formatJson, toJsonReport, type JsonReport } from "./json.js";
export { formatSarif, toSarif, type SarifOptions } from "./sarif.js";
export { formatHtml, type HtmlOptions } from "./html.js";
export { formatMarkdown, type MarkdownOptions } from "./markdown.js";
export { formatJunit, type JunitOptions } from "./junit.js";

/** Every format's options in one object; each format reads its own. */
export type FormatOptions = TextOptions & SarifOptions & HtmlOptions & MarkdownOptions & JunitOptions;

/** The report in the format named: "text", "json", "sarif", "html", "markdown" or "junit". */
export function formatAs(format: Format, results: FileResult | readonly FileResult[], o: FormatOptions = {}): string {
  switch (format) {
    case "text": return formatText(results, o);
    case "json": return formatJson(results);
    case "sarif": return formatSarif(results, o);
    case "html": return formatHtml(results, o);
    case "markdown": return formatMarkdown(results, o);
    case "junit": return formatJunit(results, o);
  }
}
