// Renders the README's images into docs/assets: the banner and the terminal shot, each in a light
// and a dark version (the README picks one with <picture> and prefers-color-scheme).
//   node scripts/readme/render.mjs            needs Playwright (PLAYWRIGHT=path/to/playwright/index.mjs)
// The terminal shot is the real output of `barcode-grader examples/label.pdf` from dist/.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const font = readFileSync(root + "demo/src/fonts/MonaSansVF.woff2").toString("base64");

let out;
try { out = execFileSync("node", [root + "dist/cli.js", root + "examples/label.pdf"], { encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } }); }
catch (e) { out = e.stdout; }
out = out.replace(/^[^:\n]*label\.pdf:/, "label.pdf:");

const theme = {
  light: { bg: "#ffffff", ink: "#16181f", muted: "#5d5f67", term: "#f6f5f1", line: "#e3e1da", fail: "#b93a20", check: "#7a5200", ok: "#2c7259", accent: "#16181f", on: "#ffffff" },
  dark: { bg: "#0d1117", ink: "#e6edf3", muted: "#9198a1", term: "#161b22", line: "#30363d", fail: "#ff8a70", check: "#f0c060", ok: "#6fd3a8", accent: "#e6edf3", on: "#0d1117" },
};

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
function colour(text, t) {
  return text.split("\n").map((l) => {
    let h = esc(l);
    if (/^\s+x /.test(l)) return `<span style="color:${t.fail}">${h}</span>`;
    if (/^\s+! /.test(l)) return `<span style="color:${t.check}">${h}</span>`;
    h = h.replace(/(Verdict\s+)(Looks right)/, `$1<b style="color:${t.ok}">$2</b>`)
      .replace(/(Verdict\s+)(Will likely fail)/, `$1<b style="color:${t.fail}">$2</b>`)
      .replace(/(Verdict\s+)(Check this)/, `$1<b style="color:${t.check}">$2</b>`);
    if (/^(EAN|UPC|QR|ITF|GS1|Data|Code)/.test(l)) h = `<b>${h}</b>`;
    if (/^\s{2}\S/.test(l)) h = h.replace(/^(\s{2})(\S.{0,11})/, `$1<span style="color:${t.muted}">$2</span>`);
    return h;
  }).join("\n");
}

const bars = (fill) => `<svg width="56" height="56" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${fill.bg}"/><path fill="${fill.fg}" d="M7 8h2v16H7zm4 0h1v16h-1zm3 0h3v16h-3zm5 0h1v16h-1zm3 0h3v16h-3z"/></svg>`;
const head = (t) => `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Mona; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 200 900; font-stretch: 75% 125%; }
* { margin: 0; box-sizing: border-box; }
body { background: ${t.bg}; color: ${t.ink}; font-family: Mona, system-ui, sans-serif; }
</style>`;

const pages = {
  banner: (t) => `${head(t)}<div style="width:1280px;height:250px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px">
  <div style="display:flex;align-items:center;gap:18px">${bars({ bg: t.accent, fg: t.on })}
  <span style="font-size:64px;font-weight:780;font-stretch:118%;letter-spacing:-0.035em">barcode-grader</span></div>
  <div style="font-size:26px;color:${t.muted};font-weight:450">Every barcode in your artwork, checked against GS1 before it goes to print.</div></div>`,
  terminal: (t) => `${head(t)}<div style="padding:28px;width:1060px">
  <div style="background:${t.term};border:1px solid ${t.line};border-radius:14px;overflow:hidden">
  <div style="display:flex;gap:8px;padding:14px 18px;border-bottom:1px solid ${t.line}">${["#ff5f57", "#febc2e", "#28c840"].map((c) => `<i style="width:12px;height:12px;border-radius:50%;background:${c};display:block"></i>`).join("")}</div>
  <pre style="padding:22px 26px 26px;font:15px/1.55 ui-monospace,'SF Mono',Menlo,monospace;color:${t.ink};white-space:pre-wrap"><span style="color:${t.muted}">$</span> npx barcode-grader label.pdf\n\n${colour(out.trimEnd(), t)}</pre></div></div>`,
};

const browser = await chromium.launch();
for (const [name, page] of Object.entries(pages)) for (const [mode, t] of Object.entries(theme)) {
  const p = await browser.newPage({ deviceScaleFactor: 2 });
  await p.setContent(page(t));
  await p.evaluate(() => document.fonts.ready);
  const el = await p.$("body > div");
  await el.screenshot({ path: `${root}docs/assets/${name}-${mode}.png`, omitBackground: false });
  await p.close();
}
await browser.close();
console.log("wrote banner-{light,dark}.png, terminal-{light,dark}.png");
