import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitepress";

const rulesDir = fileURLToPath(new URL("../rules", import.meta.url));
const rules = (() => {
  try { return readdirSync(rulesDir).filter((f) => f.endsWith(".md") && f !== "index.md").map((f) => f.slice(0, -3)).sort(); } catch { return []; }
})();

// Served at https://trulyfinal.github.io/barcode-grader/docs/ ; the demo is the site's front page.
export default defineConfig({
  title: "barcode-grader",
  description: "Find every barcode in a PDF or image and check it against GS1's rules.",
  base: "/barcode-grader/docs/",
  outDir: "../site/docs",
  cleanUrls: true,
  lastUpdated: true,
  srcExclude: ["assets/**"],
  themeConfig: {
    nav: [
      { text: "Demo", link: "https://trulyfinal.github.io/barcode-grader/", target: "_self" },
      { text: "Guide", link: "/guide/start" },
      { text: "Rules", link: "/rules/" },
      { text: "Benchmark", link: "/benchmark" },
    ],
    sidebar: [
      { text: "Guide", items: [
        { text: "Start", link: "/guide/start" },
        { text: "Command line", link: "/guide/cli" },
        { text: "Reports", link: "/guide/reports" },
        { text: "GitHub Action", link: "/guide/action" },
        { text: "Library", link: "/guide/library" },
        { text: "Browser", link: "/guide/browser" },
      ] },
      { text: "What it checks", items: [
        { text: "How it works", link: "/how-it-works" },
        { text: "Symbologies", link: "/symbologies" },
        { text: "Spec map", link: "/spec-map" },
        { text: "Bar width reduction", link: "/bar-width-reduction" },
        { text: "What it is not", link: "/limits" },
      ] },
      { text: "Measured", items: [
        { text: "Benchmark", link: "/benchmark" },
        { text: "Compared with decoders", link: "/comparison" },
      ] },
      { text: "Rules", collapsed: true, items: [{ text: "All rules", link: "/rules/" }, ...rules.map((r) => ({ text: r, link: `/rules/${r}` }))] },
    ],
    socialLinks: [{ icon: "github", link: "https://github.com/trulyfinal/barcode-grader" }, { icon: "npm", link: "https://www.npmjs.com/package/barcode-grader" }],
    search: { provider: "local" },
    editLink: { pattern: "https://github.com/trulyfinal/barcode-grader/edit/main/docs/:path" },
    footer: { message: "MIT licensed. It predicts from the artwork; it is not a verifier.", copyright: "Agentic Flow LLC. Used in <a href=\"https://trulyfinal.com\">TrulyFinal</a>." },
  },
});
