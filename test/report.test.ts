import { fileURLToPath } from "node:url";
// The report formats on real files: the example label and a few of the corpus.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import { gradeFile } from "../src/node.js";
import * as node from "../src/node.js";
import {
  FORMATS, SCHEMA_VERSION, VERSION, applyMinGrade, countResults, formatAs, formatHtml, formatJson, formatJunit, formatMarkdown, formatReport, formatSarif, formatText, toSarif, verdictLine,
  type FileResult, type GradedFile,
} from "../src/report/index.js";

const require = createRequire(import.meta.url);
const Ajv = require("ajv").default as new (o?: object) => { compile(schema: object): ((data: unknown) => boolean) & { errors?: unknown } };
const Ajv4 = require("ajv-draft-04").default as typeof Ajv;

const root = fileURLToPath(new URL("../", import.meta.url));
const corpus = (f: string) => `bench/corpus/files/${f}`;
const json = (p: string) => JSON.parse(readFileSync(root + p, "utf8"));

// the example (three codes, the UPC-A fails), red bars (fails on colour and grade), a clean
// GS1-128, a GS1 DataBar Limited (to check), and a reversed QR code (to check)
const FILES = ["examples/label.pdf", corpus("colour-ean13-red.pdf"), corpus("sym-gs1128-ok-1.pdf"), corpus("databar-databarlimited-330.pdf"), corpus("colour-qr-reversed.pdf")];
let results: GradedFile[];
let label: GradedFile;
const unreadable: FileResult = { file: "notes.txt", error: "Not a PDF, PNG, JPEG or SVG file." };
const empty: FileResult = { file: "blank.pdf", kind: "pdf", pages: 2, sized: true, codes: [] };
let all: FileResult[];

beforeAll(async () => {
  results = [];
  for (const f of FILES) results.push({ file: f, ...(await gradeFile(root + f)) });
  label = { ...results[0]!, file: "label.pdf" };
  all = [...results, unreadable, empty];
}, 60_000);

describe("the files", () => {
  it("come out as the tests below expect", () => {
    expect(results.map((r) => r.codes.map((c) => c.verdict))).toEqual([["ok", "fail", "ok"], ["fail"], ["ok"], ["check"], ["check"]]);
    expect(countResults(all)).toEqual({ files: 7, unreadable: 1, empty: 1, codes: 7, ok: 3, check: 2, fail: 2 });
    expect(countResults(label)).toMatchObject({ files: 1, codes: 3, ok: 2, fail: 1 });
  });

  it("has the version package.json has", () => {
    expect(VERSION).toBe(json("package.json").version);
  });

  it("are formatted from the package's entry too", () => {
    for (const k of ["formatText", "formatJson", "formatSarif", "formatHtml", "formatMarkdown", "formatJunit", "formatAs", "applyMinGrade", "countResults"] as const) expect(typeof node[k]).toBe("function");
    expect(node.formatReport).toBe(formatReport);
    for (const f of FORMATS) expect(formatAs(f, label).length).toBeGreaterThan(100);
  });
});

describe("verdictLine", () => {
  const n = (o: Partial<ReturnType<typeof countResults>>) => verdictLine({ files: 1, unreadable: 0, empty: 0, codes: 0, ok: 0, check: 0, fail: 0, ...o });
  it("says the worst first", () => {
    expect(n({ codes: 3, ok: 1, check: 1, fail: 1 })).toBe("1 of 3 codes will likely fail, 1 to check");
    expect(n({ codes: 2, ok: 1, check: 1 })).toBe("1 of 2 codes to check");
    expect(n({ codes: 2, ok: 2 })).toBe("All 2 codes look right");
    expect(n({ codes: 1, ok: 1 })).toBe("The code looks right");
    expect(n({ empty: 1 })).toBe("No barcodes or 2D codes found");
    expect(n({ unreadable: 1 })).toBe("1 file couldn't be read");
  });
});

describe("text", () => {
  it("is the text the CLI prints (the README's terminal picture is rendered from it by scripts/readme/render.mjs)", () => {
    const text = formatReport(label, "label.pdf");
    expect(text.startsWith("label.pdf: 3 codes on 1 page")).toBe(true);
    expect(formatText(label)).toBe(text);
    expect(text).not.toMatch(/\u001b/);
  });

  it("closes several files with the totals", () => {
    const text = formatText(all);
    expect(text).toContain("examples/label.pdf: 3 codes on 1 page");
    expect(text).toContain("notes.txt: Not a PDF, PNG, JPEG or SVG file.");
    expect(text).toContain("blank.pdf: no barcodes or 2D codes found on 2 pages");
    expect(text.split("\n").at(-1)).toBe("7 files, 7 codes: 3 look right, 2 to check, 2 will likely fail; 1 file without a code, 1 file couldn't be read");
  });

  it("colours the verdicts only when asked", () => {
    const text = formatReport(label, "label.pdf", { colour: true });
    expect(text).toContain("\u001b[1;31mWill likely fail\u001b[0m");
    expect(text).toContain("\u001b[1;32mLooks right\u001b[0m");
    expect(text.replace(/\u001b\[[\d;]*m/g, "")).toBe(formatReport(label, "label.pdf"));
  });
});

describe("json", () => {
  const validate = () => new Ajv({ allErrors: true }).compile(json("schema/report.schema.json"));

  it("is one object for one file, with the schema version, the tool and the file", () => {
    const r = JSON.parse(formatJson(label));
    expect(Object.keys(r)).toEqual(["schemaVersion", "tool", "file", "kind", "pages", "sized", "codes", "counts"]);
    expect(r).toMatchObject({ schemaVersion: SCHEMA_VERSION, tool: { name: "barcode-grader", version: VERSION }, file: "label.pdf", kind: "pdf", pages: 1, sized: true, counts: { codes: 3, ok: 2, check: 0, fail: 1 } });
    expect(r.codes[1]).toMatchObject({ format: "UPCA", name: "UPC-A", text: "614141000036", verdict: "fail", size: { magnification: 70 }, grade: { letter: "B" } });
    expect(r.codes[1].issues.map((i: { rule: string }) => i.rule)).toEqual(["size", "barHeight", "quiet"]);
  });

  it("is an array for several, an unreadable file with its error", () => {
    const r = JSON.parse(formatJson(all));
    expect(r).toHaveLength(7);
    expect(r[5]).toEqual({ schemaVersion: 1, tool: { name: "barcode-grader", version: VERSION }, file: "notes.txt", error: "Not a PDF, PNG, JPEG or SVG file." });
    expect(JSON.parse(formatJson([label]))).toHaveLength(1);
  });

  it("validates against schema/report.schema.json", () => {
    const v = validate();
    for (const data of [JSON.parse(formatJson(label)), JSON.parse(formatJson(all)), JSON.parse(formatJson(unreadable)), JSON.parse(formatJson(applyMinGrade(results[2]!, "A")))]) {
      expect(v(data), JSON.stringify(v.errors)).toBe(true);
    }
  });

  it("the schema turns down what isn't a report", () => {
    const v = validate();
    const good = JSON.parse(formatJson(label));
    expect(v({ ...good, schemaVersion: 2 })).toBe(false);
    expect(v({ ...good, codes: [{ ...good.codes[0], verdict: "fine" }] })).toBe(false);
    const { kind: _kind, ...noKind } = good;
    expect(v(noKind)).toBe(false);
    expect(v({ file: "x.pdf", error: "no" })).toBe(false);
  });

  it("takes an add-on's digits, two or five of them", () => {
    const v = validate();
    const good = JSON.parse(formatJson(label));
    expect(v({ ...good, codes: [{ ...good.codes[0], addOn: "51299" }] }), JSON.stringify(v.errors)).toBe(true);
    expect(v({ ...good, codes: [{ ...good.codes[0], addOn: "512" }] })).toBe(false);
  });
});

describe("sarif", () => {
  it("validates against the SARIF 2.1.0 schema", () => {
    const v = new Ajv4({ strict: false, validateFormats: false }).compile(json("test/fixtures/sarif-2.1.0.schema.json"));
    for (const input of [label, all, unreadable, empty, [] as FileResult[]]) {
      expect(v(JSON.parse(formatSarif(input))), JSON.stringify(v.errors)).toBe(true);
    }
  });

  it("has one result per issue, on the file, with the page and box", () => {
    const log = toSarif(all) as { version: string; runs: { tool: { driver: { name: string; version: string; rules: { id: string; helpUri: string; shortDescription: { text: string } }[] } }; results: { ruleId: string; ruleIndex: number; level: string; message: { text: string }; locations: { physicalLocation: { artifactLocation: { uri: string; uriBaseId?: string }; region?: unknown } }[]; partialFingerprints: Record<string, string>; properties: { page: number; box: { x: number; y: number; w: number; h: number } } }[]; invocations: { executionSuccessful: boolean; toolExecutionNotifications: { message: { text: string } }[] }[] }[] };
    expect(log.version).toBe("2.1.0");
    const run = log.runs[0]!;
    expect(run.tool.driver).toMatchObject({ name: "barcode-grader", version: VERSION });
    const issues = results.flatMap((r) => r.codes.flatMap((c) => c.issues.map((i) => ({ file: r.file, c, i }))));
    expect(run.results).toHaveLength(issues.length);
    expect(run.results.map((r) => r.ruleId)).toEqual(["size", "barHeight", "quiet", "colour", "grade", "symbology", "colour"]);
    expect(run.results.map((r) => r.level)).toEqual(["error", "error", "error", "error", "error", "warning", "warning"]);
    for (const [k, r] of run.results.entries()) {
      const { file, c, i } = issues[k]!;
      expect(r.locations).toHaveLength(1);
      expect(r.locations[0]!.physicalLocation).toEqual({ artifactLocation: { uri: file, uriBaseId: "%SRCROOT%" } });
      expect(r.properties).toMatchObject({ page: c.page, box: c.box });
      expect(r.message.text).toContain(i.text);
      expect(run.tool.driver.rules[r.ruleIndex]!.id).toBe(r.ruleId);
    }
    expect(run.results[0]!.message.text).toBe("UPC-A 614141000036: Below GS1's 80–200% for retail tills. Make it at least 80%.");
    expect(new Set(run.results.map((r) => r.partialFingerprints["barcodeGrader/v1"])).size).toBe(run.results.length);
    expect(run.invocations[0]).toMatchObject({ executionSuccessful: false });
    expect(run.invocations[0]!.toolExecutionNotifications[0]!.message.text).toBe("notes.txt: Not a PDF, PNG, JPEG or SVG file.");
  });

  it("describes every rule, each with its page", () => {
    const rules = (toSarif([]) as { runs: { tool: { driver: { rules: { id: string; helpUri: string; shortDescription: { text: string } }[] } } }[] }).runs[0]!.tool.driver.rules;
    expect(rules.map((r) => r.id)).toEqual(["read", "checkDigit", "size", "barHeight", "quiet", "colour", "symbology", "content", "grade", "print"]);
    for (const r of rules) {
      expect(r.helpUri).toBe(`https://trulyfinal.github.io/barcode-grader/docs/rules/${r.id}`);
      expect(r.shortDescription.text.length).toBeGreaterThan(10);
    }
  });

  it("takes the caller's URIs, absolute ones without a base, and keeps fingerprints steady", () => {
    const log = toSarif(label, { uri: (f) => `file:///work/${f}` }) as { runs: { results: { locations: { physicalLocation: { artifactLocation: object } }[] }[] }[] };
    expect(log.runs[0]!.results[0]!.locations[0]!.physicalLocation.artifactLocation).toEqual({ uri: "file:///work/label.pdf" });
    expect(formatSarif({ ...label, file: "art work\\label.pdf" })).toContain('"uri": "art%20work/label.pdf"');
    expect(formatSarif(label)).toBe(formatSarif(label));
  });
});

describe("html", () => {
  it("is one file that asks for nothing else", () => {
    const html = formatHtml(label);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).not.toMatch(/<script|<link|<img|@import|url\(|src=|https?:\/\/(?!example\.com\/01)/i);
    expect(html).toContain("<style>");
    expect(html).toContain("@media print");
    expect(html).toContain("background:#fff");
    expect(html).toContain("system-ui");
    expect(html).not.toMatch(/text-transform/);
  });

  it("puts the verdict first, then each code in the text report's words", () => {
    const html = formatHtml(label);
    expect(html).toContain('<h1 class="fail">1 of 3 codes will likely fail</h1>');
    expect(html.indexOf("<h1")).toBeLessThan(html.indexOf('class="code"'));
    expect(html).toContain("label.pdf: 3 codes on 1 page");
    expect(html.match(/<section class="code">/g)).toHaveLength(3);
    expect(html).toContain('<span class="verdict fail">Will likely fail</span>');
    expect(html.match(/<span class="verdict ok">Looks right<\/span>/g)).toHaveLength(2);
    expect(html).toContain("<dt>Size</dt><dd>70%, X 0.231 mm (GS1: 80–200% for retail tills)</dd>");
    expect(html).toContain("Below GS1&#39;s".replace("&#39;", "'") + " 80–200% for retail tills. Make it at least 80%.");
    // every line of the text report's measurements is in it
    for (const line of formatReport(label).split("\n").filter((l) => /^ {2}(Check digit|Size|Bar height|Quiet zones|Contrast|Grade) /.test(l))) {
      expect(html).toContain(`<dd>${line.slice(15)}</dd>`);
    }
  });

  it("has a heading per file for several, escapes what it's given, and prints a date only when given one", () => {
    const html = formatHtml([...all, { file: "<b>&.pdf", error: "a <script> & more" }]);
    expect(html).toContain('<h1 class="fail">2 of 7 codes will likely fail, 2 to check, 2 files couldn&#39;t be read</h1>'.replace("&#39;", "'"));
    expect(html.match(/<h2>/g)).toHaveLength(8);
    expect(html).toContain("<h2>&lt;b&gt;&amp;.pdf</h2>");
    expect(html).toContain("a &lt;script&gt; &amp; more");
    expect(html).not.toContain("<script>");
    expect(formatHtml(label)).toBe(formatHtml(label));
    expect(formatHtml(label, { date: "2026-03-01" })).toContain("2026-03-01");
    expect(formatHtml(results[2]!)).toContain('<h1 class="ok">The code looks right</h1>');
  });
});

describe("markdown", () => {
  it("is the verdict, a table of the codes, and details for what needs attention", () => {
    const md = formatMarkdown(label);
    const lines = md.split("\n");
    expect(lines[0]).toBe("### Barcode check: 1 of 3 codes will likely fail");
    expect(lines[2]).toBe("`label.pdf`: 3 codes on 1 page");
    expect(lines.slice(4, 9)).toEqual([
      "| Code | Says | Size | Grade | Verdict |",
      "|---|---|---:|:---:|---|",
      "| EAN-13 | 9501101100015 | 100% | A | Looks right |",
      "| UPC-A | 614141000036 | 70% | B | **Will likely fail** |",
      "| QR code | https://example.com/01/09501101100015 | X 0.499 mm | A | Looks right |",
    ]);
    expect(md.match(/<details>/g)).toHaveLength(1);
    expect(md.match(/<\/details>/g)).toHaveLength(1);
    expect(md).toContain("<summary>UPC-A 614141000036: will likely fail</summary>");
    expect(md).toContain("- **Fix:** Below GS1's 80–200% for retail tills. Make it at least 80%.");
    expect(md).toContain("| Bar height | 8.0 mm (needs 16.0 mm at this size) |");
    expect(md.endsWith("</details>\n")).toBe(true);
  });

  it("names the file in each row for several, and lists what couldn't be read", () => {
    const md = formatMarkdown(all, { title: "Artwork" });
    expect(md.split("\n")[0]).toBe("### Artwork: 2 of 7 codes will likely fail, 2 to check, 1 file couldn't be read");
    expect(md).toContain("| File | Code | Says | Size | Grade | Verdict |");
    expect(md).toContain("| bench/corpus/files/sym-gs1128-ok-1.pdf | GS1-128 | 19501101530000 | X 0.495 mm | A | Looks right |");
    expect(md).toContain("- `notes.txt`: Not a PDF, PNG, JPEG or SVG file.");
    expect(md).toContain("- `blank.pdf`: no barcodes or 2D codes found on 2 pages");
    expect(md.match(/<details>/g)).toHaveLength(4);
    expect(md).toContain("- Check: ");
  });

  it("keeps a value from breaking the table", () => {
    const odd: GradedFile = { ...label, codes: [{ ...label.codes[0]!, text: "a|b\n<i>", value: "a|b\n<i>" }] };
    expect(formatMarkdown(odd)).toContain("| EAN-13 | a\\|b &lt;i&gt; | 100% | A | Looks right |");
  });
});

describe("junit", () => {
  it("is a test case per code, a failure for what counts", () => {
    const xml = formatJunit(all);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="barcode-grader" tests="9" failures="4" errors="2" skipped="0">')).toBe(true);
    expect(xml.match(/<testsuite /g)).toHaveLength(7);
    expect(xml.match(/<testcase /g)).toHaveLength(9);
    expect(xml).toContain('<testsuite name="examples/label.pdf" tests="3" failures="1" errors="0" skipped="0">');
    expect(xml).toContain('<testcase classname="examples/label.pdf" name="UPC-A 614141000036, page 1">');
    expect(xml).toContain('<failure message="Below GS1&apos;s 80–200% for retail tills. Make it at least 80%." type="size">'.replace("&apos;", "'"));
    expect(xml).toContain('<error message="Not a PDF, PNG, JPEG or SVG file."/>');
    expect(xml).toContain('<error message="no barcodes or 2D codes found"/>');
  });

  it("follows failOn and allowEmpty", () => {
    expect(formatJunit(all, { failOn: "fail" })).toContain('tests="9" failures="2" errors="2" skipped="0"');
    expect(formatJunit(all, { failOn: "never", allowEmpty: true })).toContain('tests="9" failures="0" errors="1" skipped="1"');
    // what is only to check is still said, in the case's output
    expect(formatJunit(results[3]!, { failOn: "fail" })).toMatch(/<system-out>[^<]*! GS1 DataBar Limited doesn't scan at retail tills/);
  });

  it("is well-formed with awkward values", () => {
    const odd: GradedFile = { ...label, file: 'a"<&>.pdf', codes: [{ ...label.codes[0]!, value: "(01)0\u001d<&>\"" }] };
    const xml = formatJunit(odd);
    expect(xml).toContain('name="a&quot;&lt;&amp;&gt;.pdf"');
    expect(xml).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    // every tag that opens closes
    const open = xml.match(/<(testsuites|testsuite|testcase|failure|system-out)[ >]/g)!.length;
    const close = xml.match(/<\/(testsuites|testsuite|testcase|failure|system-out)>/g)!.length;
    expect(open).toBe(close);
  });
});

describe("applyMinGrade", () => {
  it("fails a code predicted below the grade asked for, and leaves the report given alone", async () => {
    const b: GradedFile = { file: "b.pdf", ...(await gradeFile(root + corpus("defect-ean13-contrast15.pdf"))) };
    expect(b.codes[0]).toMatchObject({ verdict: "ok", grade: { letter: "B" } });
    expect(applyMinGrade(b, "B").codes[0]!.verdict).toBe("ok");
    expect(applyMinGrade(b, "D")).toEqual(b);
    const a = applyMinGrade(b, "A");
    expect(a.codes[0]!.verdict).toBe("fail");
    expect(a.codes[0]!.issues.at(-1)).toEqual({ rule: "grade", level: "fail", text: "Predicted grade B is below the minimum asked for (A)." });
    expect(b.codes[0]!.issues).toEqual([]);
    expect(a.file).toBe("b.pdf");
    expect(formatReport(a, "b.pdf")).toContain("  x Predicted grade B is below the minimum asked for (A).");
  });
});
