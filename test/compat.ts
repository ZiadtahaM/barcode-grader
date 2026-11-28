// The tests below came with the rules; they call one finding per code with its text, which is
// gradeCodes' `summary`.
import { gradeCodes, type CloseUpCode } from "../src/rules/check.js";
import type { CodeContext } from "../src/rules/rules.js";
import type { QualityOptions } from "../src/rules/quality.js";
import type { Say } from "../src/rules/gs1.js";

export function measuredCodeFindings(codes: CloseUpCode[], _links?: unknown, say?: Say, _placement?: unknown, opts: QualityOptions = {}, ctx: CodeContext = {}) {
  return gradeCodes(codes, { ...opts, ...(say ? { say } : {}) }, ctx).map((r) => ({ page: r.page, problem: r.summary, box: r.box, fix: `${r.format}:${r.error ? "!" : ""}${r.text}`, report: r }));
}
