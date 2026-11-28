// The Pages site: the demo is the front page (site/), the docs are built into site/docs by VitePress.
import { cpSync, rmSync, writeFileSync } from "node:fs";
rmSync(new URL("../site", import.meta.url), { recursive: true, force: true });
cpSync(new URL("../demo/dist", import.meta.url), new URL("../site", import.meta.url), { recursive: true });
writeFileSync(new URL("../site/.nojekyll", import.meta.url), "");
