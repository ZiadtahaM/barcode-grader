// The report as JSON, for scripts and other tools. Its shape is fixed by schema/report.schema.json
// and versioned by `schemaVersion`: fields are only added within a version.
import { TOOL, countResults, isGraded, type FileResult } from "./model.js";

/** The version of the JSON report's shape. It changes only when a field is removed or changes meaning. */
export const SCHEMA_VERSION = 1;

/** One file in the JSON report. */
export type JsonReport = { schemaVersion: typeof SCHEMA_VERSION; tool: { name: string; version: string }; file: string } & (
  | (Omit<Extract<FileResult, { codes: unknown }>, "file"> & { counts: { codes: number; ok: number; check: number; fail: number } })
  | { error: string }
);

/** One file's JSON report as an object: `schemaVersion`, `tool`, `file`, then the report's own fields and `counts`. */
export function toJsonReport(r: FileResult): JsonReport {
  const head = { schemaVersion: SCHEMA_VERSION, tool: { ...TOOL }, file: r.file } as const;
  if (!isGraded(r)) return { ...head, error: r.error };
  const { file: _file, ...report } = r;
  const { codes, ok, check, fail } = countResults(r);
  return { ...head, ...report, counts: { codes, ok, check, fail } };
}

/**
 * The JSON report as text: one object for one file, an array of the same objects for several
 * (pass an array of one to get an array). A file that couldn't be read has `error` in place of
 * the report's fields.
 */
export function formatJson(results: FileResult | readonly FileResult[]): string {
  const out = Array.isArray(results) ? (results as readonly FileResult[]).map(toJsonReport) : toJsonReport(results as FileResult);
  return JSON.stringify(out, null, 2);
}
