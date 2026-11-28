// The report as SARIF 2.1.0, the format GitHub code scanning and other review tools take: one
// result per issue, on the file the code is in. Artwork has no lines, so a result names the file
// alone; the page and where the code sits on it are in the result's properties.
import type { Rule } from "../rules/check.js";
import { RULES, TOOL, isGraded, ruleUrl, shownValue, showsPage, type FileResult } from "./model.js";

/** Options for the SARIF report. */
export type SarifOptions = {
  /**
   * The URI to give a file: by default its name with forward slashes, taken as relative to the
   * repository root (`%SRCROOT%`). Return an absolute `file:` URI for a file outside it.
   */
  uri?: (file: string) => string;
};

const RULE_IDS = Object.keys(RULES) as Rule[];

// FNV-1a over the string, as 8 hex digits: a stable fingerprint without a crypto import
function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

const defaultUri = (file: string) => file.replace(/\\/g, "/").replace(/^\.\//, "").split("/").map(encodeURIComponent).join("/");

/** The SARIF log as an object, for callers that add to it before writing. */
export function toSarif(results: FileResult | readonly FileResult[], o: SarifOptions = {}): Record<string, unknown> {
  const list = Array.isArray(results) ? (results as readonly FileResult[]) : [results as FileResult];
  const uri = o.uri ?? defaultUri;
  const location = (file: string) => {
    const u = uri(file);
    return { physicalLocation: { artifactLocation: /^[a-z][a-z0-9+.-]*:/i.test(u) ? { uri: u } : { uri: u, uriBaseId: "%SRCROOT%" } } };
  };
  const out: unknown[] = [];
  const notes: unknown[] = [];
  const seen = new Map<string, number>();
  for (const r of list) {
    if (!isGraded(r)) {
      notes.push({ level: "error", message: { text: `${r.file}: ${r.error}` }, locations: [location(r.file)] });
      continue;
    }
    for (const c of r.codes) {
      const what = `${c.name} ${shownValue(c)}${showsPage(r) ? ` (page ${c.page})` : ""}`;
      for (const i of c.issues) {
        // the same code with the same issue is the same finding from one run to the next, wherever it moved to
        const key = `${uri(r.file)}|${i.rule}|${c.format}|${c.text}|${c.page}|${i.level}`;
        const nth = seen.get(key) ?? 0;
        seen.set(key, nth + 1);
        out.push({
          ruleId: i.rule,
          ruleIndex: RULE_IDS.indexOf(i.rule),
          level: i.level === "fail" ? "error" : "warning",
          message: { text: `${what}: ${i.text}` },
          locations: [location(r.file)],
          partialFingerprints: { "barcodeGrader/v1": fingerprint(`${key}|${nth}`) },
          properties: {
            page: c.page,
            box: c.box,
            format: c.format,
            value: c.value,
            verdict: c.verdict,
            ...(c.grade ? { grade: c.grade.letter } : {}),
          },
        });
      }
    }
  }
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: {
        driver: {
          name: TOOL.name,
          version: TOOL.version,
          semanticVersion: TOOL.version,
          informationUri: "https://trulyfinal.github.io/barcode-grader/",
          rules: RULE_IDS.map((id) => ({
            id,
            name: RULES[id].name,
            shortDescription: { text: RULES[id].short },
            fullDescription: { text: RULES[id].full },
            helpUri: ruleUrl(id),
            help: { text: `${RULES[id].full} ${ruleUrl(id)}` },
            defaultConfiguration: { level: "error" },
          })),
        },
      },
      ...(notes.length ? { invocations: [{ executionSuccessful: false, toolExecutionNotifications: notes }] } : {}),
      originalUriBaseIds: { "%SRCROOT%": { description: { text: "The repository root, or the folder the check ran in." } } },
      results: out,
    }],
  };
}

/**
 * The report as SARIF 2.1.0 text: one result per issue (`error` for what will likely fail,
 * `warning` for what to check), the rule from the issue, the file as its location, and the page
 * and box in `properties`. A file that couldn't be read is a tool execution notification.
 */
export function formatSarif(results: FileResult | readonly FileResult[], o: SarifOptions = {}): string {
  return JSON.stringify(toSarif(results, o), null, 2);
}
