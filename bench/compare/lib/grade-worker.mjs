// One worker: barcode-grader (the built dist/) on the files it is sent, as bench/run.mjs runs it.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parentPort } from "node:worker_threads";

const HERE = dirname(fileURLToPath(import.meta.url));
const { gradeFile } = await import(join(HERE, "..", "..", "..", "dist", "node.js"));
parentPort.on("message", async (job) => {
  try {
    const r = await gradeFile(job.path);
    parentPort.postMessage({ id: job.id, codes: r.codes.map((c) => ({ format: c.format, text: c.text, ...(c.error ? { error: c.error } : {}), box: [c.box.x, c.box.y, c.box.x + c.box.w, c.box.y + c.box.h] })) });
  } catch (e) {
    parentPort.postMessage({ id: job.id, error: String(e?.message ?? e) });
  }
});
