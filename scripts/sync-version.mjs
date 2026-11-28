// Writes src/report/version.ts from package.json. Runs after `changeset version`, so the version
// the reports carry is the one being released (a test fails if the two differ).
import { readFileSync, writeFileSync } from "node:fs";
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const path = new URL("../src/report/version.ts", import.meta.url);
const src = readFileSync(path, "utf8").replace(/(VERSION\s*=\s*")[^"]*(")/, `$1${version}$2`);
writeFileSync(path, src);
console.log(`src/report/version.ts → ${version}`);
