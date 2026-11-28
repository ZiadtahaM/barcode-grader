// The demo page. The grader (pdf.js, ZXing's wasm) is fetched on the first file, not on load.
import type { CodeReport, FileReport, Preview, Verdict } from "../../src/browser";
import { EXPLAIN, LIMITING, type RowKey } from "./explain";
import type { Ask, Tell } from "./grade.worker";

type Lib = typeof import("../../src/browser");
let lib: Promise<Lib> | null = null;
let urls: Promise<{ pdfWorkerSrc: string; zxingWasmUrl: string }> | null = null;
const loadUrls = () => (urls ??= Promise.all([import("pdfjs-dist/build/pdf.worker.min.mjs?url"), import("zxing-wasm/reader/zxing_reader.wasm?url")])
  .then(([w, z]) => ({ pdfWorkerSrc: new URL(w.default, location.href).href, zxingWasmUrl: new URL(z.default, location.href).href })));
function loadLib(): Promise<Lib> {
  lib ??= (async () => {
    const [m, u] = await Promise.all([import("../../src/browser"), loadUrls()]);
    m.configure(u);
    return m;
  })();
  lib.catch(() => { lib = null; });
  return lib;
}

// ---------- grading in a worker, with this thread as the fallback

/** `?thread=main` keeps grading on the page's thread (for comparing the two). */
let workerOk = typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" && new URLSearchParams(location.search).get("thread") !== "main";
let worker: Worker | null = null;
let workerReady: Promise<Worker> | null = null;
function startWorker(): Promise<Worker> {
  workerReady ??= new Promise<Worker>((ok, no) => {
    const w = new Worker(new URL("./grade.worker.ts", import.meta.url), { type: "module" });
    const timer = setTimeout(() => no(new Error("worker didn't start")), 20000);
    w.addEventListener("message", (e: MessageEvent<Tell>) => { if ("ready" in e.data) { clearTimeout(timer); worker = w; ok(w); } });
    w.addEventListener("error", (e) => { clearTimeout(timer); no(new Error(e.message || "worker failed")); });
  });
  return workerReady;
}
let grading = false;
function stopWorker() { worker?.terminate(); worker = null; workerReady = null; grading = false; }

async function gradeOffThread(bytes: Uint8Array, widthMm: number | undefined, onProgress: (m: string) => void): Promise<FileReport> {
  const [w, u] = await Promise.all([startWorker(), loadUrls()]);
  const id = ++asks;
  return new Promise<FileReport>((ok, no) => {
    const done = () => { w.removeEventListener("message", onMessage); w.removeEventListener("error", onError); };
    const onMessage = (e: MessageEvent<Tell>) => {
      const m = e.data;
      if (!("id" in m) || m.id !== id) return;
      if ("progress" in m) return onProgress(m.progress);
      done();
      if ("report" in m) ok(m.report); else no(new Error(m.error));
    };
    const onError = (e: ErrorEvent) => { done(); no(new Error(e.message || "worker failed")); };
    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    const copy = bytes.slice().buffer;
    w.postMessage({ id, bytes: copy, ...(widthMm ? { widthMm } : {}), ...u } satisfies Ask, [copy]);
  });
}
let asks = 0;
/** Where the last file was graded, for the tests. */
let thread: "worker" | "main" = "main";

async function gradeAnywhere(m: Lib, bytes: Uint8Array, widthMm: number | undefined, onProgress: (m: string) => void): Promise<FileReport> {
  // an SVG is drawn by an <img>, which a worker doesn't have
  if (workerOk && !isSvg(bytes)) {
    let started = false;
    try {
      await startWorker();
      started = true;
      grading = true;
      const r = await gradeOffThread(bytes, widthMm, onProgress);
      grading = false;
      thread = "worker";
      return r;
    } catch (e) {
      // A worker that won't start is not tried again. One that fails on a file hands that file
      // to this thread, which gives the answer, or the real error if the file is at fault.
      grading = false;
      if (!started) { stopWorker(); workerOk = false; }
      console.info("barcode-grader: grading on the page's thread:", e instanceof Error ? e.message : e);
    }
  }
  thread = "main";
  return m.gradeBytes(bytes, { ...(widthMm ? { widthMm } : {}), onProgress });
}
const isSvg = (b: Uint8Array) => b[0] !== 0x25 && b[0] !== 0x89 && b[0] !== 0xff;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const paint = () => new Promise<void>((ok) => requestAnimationFrame(() => setTimeout(ok, 0)));

const WORDS: Record<Verdict, string> = { ok: "Looks right", check: "Check this", fail: "Will likely fail" };
const ICON: Record<Verdict, string> = {
  ok: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.500 8.500l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3.500v5.500M8 12v.500" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  fail: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};

const body = document.body;
const hero = $("hero"), work = $("work"), drop = $("drop"), input = $<HTMLInputElement>("file");
const sheet = $("sheet"), cards = $("cards"), statusText = $("statustext");
const pager = $("pager"), pageLabel = $("pagelabel");
const ask = $<HTMLFormElement>("ask"), width = $<HTMLInputElement>("width");
const download = $<HTMLButtonElement>("download"), downloadHtml = $<HTMLButtonElement>("download-html");

type Session = { name: string; bytes: Uint8Array; preview: Preview | null; report: FileReport | null; page: number; selected: number; widthMm?: number };
let s: Session | null = null;
let run = 0;

function setState(state: "idle" | "working" | "done" | "error", message = "") {
  body.dataset.state = state;
  hero.hidden = state !== "idle";
  work.hidden = state === "idle";
  statusText.textContent = message;
}

// ---------- grading

async function start(file: File) {
  const id = ++run;
  if (grading) stopWorker(); // a file still being read is dropped
  await s?.preview?.close().catch(() => {});
  s = { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), preview: null, report: null, page: 1, selected: -1 };
  $("filename").textContent = file.name;
  $("tally").textContent = "";
  sheet.replaceChildren();
  cards.replaceChildren();
  pager.hidden = true; ask.hidden = true; download.hidden = true; downloadHtml.hidden = true; width.value = "";
  setState("working", "Loading the reader…");
  scrollTo({ top: 0 });
  try {
    const m = await loadLib();
    if (id !== run) return;
    statusText.textContent = "Drawing the artwork…";
    s.preview = await m.openPreview(s.bytes);
    await showPage(1);
    if (id !== run) return;
    await grade(id);
  } catch (e) {
    if (id === run) fail(e);
  }
}

async function grade(id: number) {
  if (!s) return;
  const m = await loadLib();
  const pages = s.preview?.pages ?? 1;
  setState("working", "Looking for codes…");
  cards.replaceChildren();
  sheet.querySelectorAll(".box").forEach((b) => b.remove());
  await paint();
  try {
    const report = await gradeAnywhere(m, s.bytes, s.widthMm, (msg) => {
      const n = msg.match(/^page (\d+)/)?.[1];
      if (n) statusText.textContent = pages > 1 ? `Looking for codes on page ${n} of ${pages}…` : "Looking for codes…";
    });
    body.dataset.thread = thread;
    if (id !== run || !s) return;
    s.report = report;
    s.selected = -1;
    render();
  } catch (e) {
    if (id === run) fail(e);
  }
}

function fail(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  setState("error");
  $("tally").textContent = "";
  sheet.replaceChildren();
  cards.innerHTML = `<div class="note bad"><h3>This file couldn't be checked</h3><p>${esc(/password/i.test(msg) ? "The PDF is password-protected. Save a copy without the password and try again." : msg)}</p><p class="muted">It takes PDF, PNG, JPEG and SVG files.</p></div>`;
}

// ---------- the artwork

async function showPage(n: number) {
  if (!s?.preview) return;
  s.page = n;
  const canvas = await s.preview.draw(n, { maxPx: 1800 });
  if (s.page !== n) return;
  canvas.className = "page";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", s.preview.pages > 1 ? `Page ${n} of ${s.name}` : `The artwork in ${s.name}`);
  const wrap = document.createElement("div");
  wrap.className = "page-wrap";
  // tall pages are capped by height, so the frame takes the page's own shape
  wrap.style.setProperty("--ratio", String(canvas.width / canvas.height));
  wrap.append(canvas);
  sheet.replaceChildren(wrap);
  pager.hidden = s.preview.pages < 2;
  pageLabel.textContent = `Page ${n} of ${s.preview.pages}`;
  $<HTMLButtonElement>("prev").disabled = n <= 1;
  $<HTMLButtonElement>("next").disabled = n >= s.preview.pages;
  drawBoxes();
}

function drawBoxes() {
  const wrap = sheet.querySelector(".page-wrap");
  if (!wrap || !s?.report) return;
  wrap.querySelectorAll(".box").forEach((b) => b.remove());
  s.report.codes.forEach((c, i) => {
    if (c.page !== s!.page) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = `box ${c.verdict}`;
    b.dataset.i = String(i);
    b.style.left = `${c.box.x * 100}%`; b.style.top = `${c.box.y * 100}%`;
    b.style.width = `${c.box.w * 100}%`; b.style.height = `${c.box.h * 100}%`;
    b.setAttribute("aria-label", `${c.name} ${shown(c)}: ${WORDS[c.verdict]}. Show its details`);
    b.setAttribute("aria-pressed", String(i === s!.selected));
    b.innerHTML = `<span class="tag">${ICON[c.verdict]}</span>`;
    b.addEventListener("click", () => select(i, "box"));
    wrap.append(b);
  });
}

async function select(i: number, from: "box" | "card") {
  if (!s?.report) return;
  s.selected = i;
  const c = s.report.codes[i]!;
  if (c.page !== s.page) await showPage(c.page);
  sheet.querySelectorAll<HTMLElement>(".box").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.i === String(i))));
  cards.querySelectorAll<HTMLElement>(".card").forEach((el) => el.classList.toggle("on", el.dataset.i === String(i)));
  const card = cards.querySelector<HTMLElement>(`.card[data-i="${i}"]`);
  if (from === "box" && card) {
    card.focus({ preventScroll: true });
    // a card that isn't wholly in view comes to the top, verdict first
    const r = card.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) card.scrollIntoView({ block: "start", behavior: reduced() ? "auto" : "smooth" });
  }
}

// ---------- the cards

const shown = (c: CodeReport) => (c.error ? "(not read)" : /^https?:\/\//i.test(c.text) ? c.text : c.value);
const worst = (c: CodeReport, rule: string): Verdict => (c.issues.some((i) => i.rule === rule && i.level === "fail") ? "fail" : c.issues.some((i) => i.rule === rule) ? "check" : "ok");

/** Where a value falls against GS1's range, as a small track with the allowed part marked. */
function rangeBar(v: number, min: number, max: number, unit: string, state: Verdict): string {
  const lo = Math.min(min - (max - min) * 0.22, v - (max - min) * 0.06), hi = Math.max(max + (max - min) * 0.12, v + (max - min) * 0.06);
  const at = (x: number) => `${(((x - lo) / (hi - lo)) * 100).toFixed(1)}%`;
  const f = (x: number) => (unit === "%" ? `${x}%` : `${x} mm`);
  return `<span class="range" role="img" aria-label="${f(v)} against GS1's ${f(min)} to ${f(max)}">
    <span class="range-ok" style="left:${at(min)};right:calc(100% - ${at(max)})"></span>
    <span class="range-dot ${state}" style="left:${at(v)}"></span>
    <span class="range-end" style="left:${at(min)}">${f(min)}</span><span class="range-end" style="left:${at(max)}">${f(max)}</span>
  </span>`;
}

type Row = { key: RowKey; label: string; state: Verdict | null; html: string };

function rowsOf(c: CodeReport): Row[] {
  const rows: Row[] = [];
  const text = shown(c);
  if (c.error) rows.push({ key: "read", label: "Reads", state: "fail", html: `<span>Found, but not decoded</span>` });
  else rows.push({ key: "value", label: /^https?:/i.test(text) ? "Opens" : "Value", state: null, html: `<span class="mono">${esc(text.slice(0, 300))}</span>` });

  if (c.checkDigit) rows.push({ key: "checkDigit", label: "Check digit", state: c.checkDigit.ok ? "ok" : "fail", html: c.checkDigit.ok ? `<span>${esc(c.checkDigit.expected)}, right</span>` : `<span>Wrong: it should be <b>${esc(c.checkDigit.expected)}</b></span>` });

  if (c.size) {
    const z = c.size, st = worst(c, "size");
    const dims = z.widthMm && z.heightMm ? ` · ${z.widthMm.toFixed(1)} × ${z.heightMm.toFixed(1)} mm` : "";
    let html: string;
    if (z.magnification != null && z.minPct != null && z.maxPct != null) html = `<span><b>${z.magnification}%</b> <span class="muted">X ${z.xMm.toFixed(3)} mm${dims}</span></span>${rangeBar(z.magnification, z.minPct, z.maxPct, "%", st)}<span class="muted small">GS1 allows ${z.minPct}–${z.maxPct}% for ${esc(z.context ?? "this use")}</span>`;
    else if (z.minMm != null && z.maxMm != null) html = `<span><b>X ${z.xMm.toFixed(3)} mm</b><span class="muted">${dims}</span></span>${rangeBar(Number(z.xMm.toFixed(3)), z.minMm, z.maxMm, "mm", st)}<span class="muted small">GS1 allows ${z.minMm}–${z.maxMm} mm for ${esc(z.context ?? "this use")}</span>`;
    else html = `<span><b>X ${z.xMm.toFixed(3)} mm</b><span class="muted">${dims}</span></span><span class="muted small">GS1 sets no size range for this kind of code</span>`;
    rows.push({ key: "size", label: "Size", state: z.minMm != null || z.minPct != null ? st : null, html });
  } else if (!c.error && !c.photo) rows.push({ key: "size", label: "Size", state: null, html: `<span class="muted">Not measured: the file has no print size</span>` });

  if (c.barHeight) {
    const h = c.barHeight;
    rows.push({ key: "barHeight", label: "Bar height", state: h.neededMm ? worst(c, "barHeight") : null, html: `<span><b>${h.mm.toFixed(1)} mm</b>${h.neededMm ? ` <span class="muted">needs ${h.neededMm.toFixed(1)} mm at this size</span>` : ""}</span>` });
  }

  if (c.quiet) {
    const q = c.quiet;
    const sides = (["left", "right", "top", "bottom"] as const).filter((k) => q[k] != null);
    const need = (k: string) => (k === "right" ? q.need.right : q.need.left);
    const html = sides.length
      ? `<span class="sides">${sides.map((k) => {
          const got = Math.max(0, q[k]!), short = got < need(k) - 0.5;
          return `<span class="side ${short ? "fail" : "ok"}"><span class="side-name">${k}</span><b>${got.toFixed(1)}X</b><span class="muted">of ${need(k)}X</span>${short ? '<span class="sr">, too little</span>' : ""}</span>`;
        }).join("")}</span>`
      : `<span class="muted">Not measured</span>`;
    rows.push({ key: "quiet", label: "Quiet zones", state: sides.length ? worst(c, "quiet") : null, html });
  }

  if (c.colour) {
    const k = c.colour;
    rows.push({ key: "colour", label: "Contrast", state: worst(c, "colour"), html: `<span class="swatches"><span class="swatch" style="background:${hex(k.bar)}"></span><span class="muted small">bars ${hex(k.bar)}</span><span class="swatch" style="background:${hex(k.space)}"></span><span class="muted small">background ${hex(k.space)}</span></span><span><b>${Math.round(k.contrast * 100)}%</b> <span class="muted">in red light</span></span>` });
  }

  if (c.grade) {
    const g = c.grade, st = worst(c, "grade");
    rows.push({ key: "grade", label: "Predicted grade", state: st, html: `<span class="grade"><span class="letter ${st}">${g.letter}</span><span><span class="mono">${esc(g.notation)}</span>${g.limiting ? `<br><span class="muted small">Held back by ${esc(LIMITING[g.limiting] ?? g.limiting)}</span>` : ""}${g.required != null ? `<br><span class="muted small">GS1 asks for ${g.required.toFixed(1)} or better</span>` : ""}</span></span>` });
  } else if (c.photo) rows.push({ key: "grade", label: "Predicted grade", state: null, html: `<span class="muted">Not predicted: this looks like a photo, not artwork</span>` });
  return rows;
}

function rowHtml(r: Row): string {
  const e = EXPLAIN[r.key];
  const dot = r.state ? `<span class="dot ${r.state}"><span class="sr">${WORDS[r.state]}: </span></span>` : `<span class="dot none"></span>`;
  return `<details class="row"><summary>${dot}<span class="row-label">${r.label}</span><span class="row-value">${r.html}</span><span class="what" aria-hidden="true">?</span><span class="sr">${e.q}</span></summary><p class="explain"><b>${e.q}</b> ${e.a}${e.rule ? ` <a href="./docs/rules/${e.rule}">The rule in full</a>` : ""}</p></details>`;
}

function cardHtml(c: CodeReport, i: number, pages: number): string {
  const issues = c.issues.length
    ? `<ul class="issues">${c.issues.map((x) => `<li class="${x.level}"><span class="mark">${ICON[x.level]}</span><span>${esc(x.text)}</span></li>`).join("")}</ul>`
    : "";
  return `<article class="card ${c.verdict}" data-i="${i}" tabindex="-1" aria-labelledby="card-${i}">
    <header class="card-head">
      <div class="crop" data-crop="${i}"></div>
      <div class="card-title">
        <span class="verdict ${c.verdict}">${ICON[c.verdict]}${WORDS[c.verdict]}</span>
        <h3 id="card-${i}">${esc(c.name)}${pages > 1 ? ` <span class="muted">· page ${c.page}</span>` : ""}</h3>
        <button type="button" class="find" data-find="${i}">Show on the artwork</button>
      </div>
    </header>
    ${issues}
    <div class="rows">${rowsOf(c).map(rowHtml).join("")}</div>
  </article>`;
}

function render() {
  if (!s?.report) return;
  const r = s.report, n = r.codes.length;
  const count = (v: Verdict) => r.codes.filter((c) => c.verdict === v).length;
  const parts = [[count("fail"), "will likely fail", "fail"], [count("check"), "to check", "check"], [count("ok"), count("ok") === 1 ? "looks right" : "look right", "ok"]] as const;
  $("tally").innerHTML = n
    ? `${n} code${n === 1 ? "" : "s"}${r.pages > 1 ? ` on ${r.pages} pages` : ""} <span class="tally-parts">${parts.filter(([k]) => k).map(([k, w, v]) => `<span class="pill ${v}">${k} ${w}</span>`).join("")}</span>`
    : "";
  setState("done");
  download.hidden = false; downloadHtml.hidden = false;
  ask.hidden = !(r.kind === "image" && (!r.sized || s.widthMm) && n > 0 && r.codes.some((c) => !c.photo && !c.error));
  ask.classList.toggle("answered", !!s.widthMm);
  ask.querySelector("label")!.innerHTML = s.widthMm ? `Measured at a printed width of` : `<strong>This picture has no print size.</strong> How wide will it be printed?`;
  ask.querySelector("button")!.textContent = s.widthMm ? "Measure again" : "Measure sizes";

  if (!n) {
    cards.innerHTML = `<div class="note"><h3>No barcodes or 2D codes found</h3><p>If there is one, it may be too small or blurred to decode, an outline with no fill, or missing its quiet zone entirely.</p><p class="muted">A photo of a pack needs the code sharp and facing the camera.</p></div>`;
    return;
  }
  cards.innerHTML = r.codes.map((c, i) => cardHtml(c, i, r.pages)).join("");
  drawBoxes();
  void drawCrops();
  // start on the first problem, so the page opens on what needs doing
  const first = r.codes.findIndex((c) => c.verdict === "fail");
  const pick = first >= 0 ? first : 0;
  if (r.codes[pick]!.page === s.page) void select(pick, "card");
}

/** A close-up of each code, drawn from the file again at its own region, so it is sharp. */
async function drawCrops() {
  const session = s;
  if (!session?.preview || !session.report) return;
  for (const [i, c] of session.report.codes.entries()) {
    const pad = Math.max(c.box.w, c.box.h) * 0.12;
    try {
      const canvas = await session.preview.draw(c.page, { maxPx: 520, region: { x: c.box.x - pad, y: c.box.y - pad, w: c.box.w + pad * 2, h: c.box.h + pad * 2 } });
      if (s !== session) return;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Close-up of the ${c.name}`);
      cards.querySelector(`[data-crop="${i}"]`)?.replaceChildren(canvas);
    } catch { /* the card stands without its picture */ }
  }
}

// ---------- events

cards.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  const find = t.closest<HTMLElement>("[data-find]");
  const card = t.closest<HTMLElement>(".card");
  if (!card) return;
  void select(Number(card.dataset.i), "card").then(() => {
    if (!find) return;
    const box = sheet.querySelector<HTMLElement>(`.box[data-i="${card.dataset.i}"]`);
    box?.scrollIntoView({ block: "center", behavior: reduced() ? "auto" : "smooth" });
    box?.focus({ preventScroll: true });
  });
});
// an opened answer is brought into view when it would sit below the fold
cards.addEventListener("toggle", (e) => {
  const d = e.target as HTMLDetailsElement;
  if (d.open) d.querySelector(".explain")?.scrollIntoView({ block: "nearest", behavior: reduced() ? "auto" : "smooth" });
}, true);
cards.addEventListener("focusin", (e) => {
  const card = (e.target as HTMLElement).closest<HTMLElement>(".card");
  if (card && s && Number(card.dataset.i) !== s.selected) void select(Number(card.dataset.i), "card");
});

$("prev").addEventListener("click", () => s && s.page > 1 && void showPage(s.page - 1));
$("next").addEventListener("click", () => s?.preview && s.page < s.preview.pages && void showPage(s.page + 1));

ask.addEventListener("submit", (e) => {
  e.preventDefault();
  const mm = Number(width.value);
  if (!s || !(mm > 0)) return;
  s.widthMm = mm;
  void grade(++run);
});

function save(text: string, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const stem = () => (s?.name ?? "report").replace(/\.[^.]+$/, "");
download.addEventListener("click", async () => {
  if (!s?.report) return;
  const m = await loadLib();
  save(m.formatJson({ file: s.name, ...s.report }), "application/json", `${stem()}.barcodes.json`);
});
downloadHtml.addEventListener("click", async () => {
  if (!s?.report) return;
  const m = await loadLib();
  save(m.formatHtml({ file: s.name, ...s.report }, { title: `Barcode check: ${s.name}`, date: new Date().toISOString().slice(0, 10) }), "text/html", `${stem()}.barcodes.html`);
});

$("another").addEventListener("click", () => {
  run++;
  if (grading) stopWorker();
  void s?.preview?.close().catch(() => {});
  s = null;
  input.value = "";
  setState("idle");
  input.focus();
});

input.addEventListener("change", () => { if (input.files?.[0]) void start(input.files[0]); });

let depth = 0;
window.addEventListener("dragenter", (e) => { if (e.dataTransfer?.types.includes("Files")) { depth++; body.classList.add("dragging"); } });
window.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; body.classList.remove("dragging"); } });
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  depth = 0; body.classList.remove("dragging");
  const f = e.dataTransfer?.files[0];
  if (f) void start(f);
});

document.querySelectorAll<HTMLButtonElement>("[data-example]").forEach((b) => b.addEventListener("click", async () => {
  const name = b.dataset.example!;
  try {
    const res = await fetch(`./${name}`);
    if (!res.ok) throw new Error(`The example couldn't be loaded (${res.status}).`);
    void start(new File([await res.blob()], name, { type: "application/pdf" }));
  } catch (e) {
    $("filename").textContent = name;
    fail(e);
  }
}));
// warm the reader when someone is about to use it
for (const el of [drop, ...document.querySelectorAll("[data-example]")]) el.addEventListener("pointerenter", () => void loadLib().catch(() => {}), { once: true });

$("copy").addEventListener("click", async (e) => {
  const b = e.currentTarget as HTMLButtonElement;
  try { await navigator.clipboard.writeText($("cmd").textContent ?? ""); b.textContent = "Copied"; } catch { b.textContent = "Select and copy"; }
  setTimeout(() => { b.textContent = "Copy"; }, 1600);
});
