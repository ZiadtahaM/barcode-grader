// stdin: [{key,bcid,text,opts}] -> stdout {key: raw | {error}}
import { createRequire } from "node:module";
const require = createRequire(process.argv[2] + "/");
const bwip = require("bwip-js");
let s = ""; for await (const c of process.stdin) s += c;
const out = {};
for (const j of JSON.parse(s)) {
  try { const r = bwip.raw(j.bcid, j.text, j.opts || {}); const x = r[0]; out[j.key] = x.pixs ? { pixs: x.pixs, pixx: x.pixx, pixy: x.pixy } : { sbs: x.sbs, bhs: x.bhs }; }
  catch (e) { out[j.key] = { error: String(e.message || e) }; }
}
process.stdout.write(JSON.stringify(out));
