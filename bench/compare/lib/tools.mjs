// The decoders, each behind the same call: a picture in, [{ format, text, points }] out (pixels).
// Every decoder gets the same pixels, once, with its default or "try harder" settings; nothing
// is retried, inverted, cropped or rescaled here. `call` is the exact call, printed in the report.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const version = (pkg) => JSON.parse(readFileSync(require.resolve(`${pkg}/package.json`), "utf8")).version;
const versionNoExports = (pkg) => {
  // packages whose "exports" hide package.json
  const main = require.resolve(pkg);
  const at = main.lastIndexOf(`node_modules/${pkg}/`);
  return JSON.parse(readFileSync(main.slice(0, at) + `node_modules/${pkg}/package.json`, "utf8")).version;
};
const safeVersion = (pkg) => { try { return version(pkg); } catch { return versionNoExports(pkg); } };

const LINEAR_RETAIL = ["EAN13", "UPCA", "EAN8", "UPCE"];
export const ALL_FORMATS = ["EAN13", "UPCA", "EAN8", "UPCE", "ITF14", "Code128", "DataBar", "DataBarExpanded", "DataBarLimited", "QRCode", "DataMatrix"];

const quad = (p) => [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft].map((q) => [q.x, q.y]);

async function zxing() {
  const z = await import("zxing-wasm/reader");
  const wasm = readFileSync(require.resolve("zxing-wasm/reader/zxing_reader.wasm"));
  await z.prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) }, fireImmediately: true });
  return z;
}

/** name -> a tool; `supports` are the corpus symbologies its documentation says it reads. */
export const TOOLS = {
  zxing: {
    name: "zxing-cpp", pkg: "zxing-wasm", license: "Apache-2.0 (zxing-wasm: MIT)", url: "https://github.com/zxing-cpp/zxing-cpp",
    supports: ALL_FORMATS,
    call: "readBarcodes(imageData, {})  // zxing-wasm defaults: every format, tryHarder, tryRotate, tryInvert, tryDownscale, LocalAverage binarizer",
    async load() {
      const z = await zxing();
      this.version = `zxing-wasm ${z.ZXING_WASM_VERSION}, zxing-cpp commit ${z.ZXING_CPP_COMMIT.slice(0, 10)}`;
      return async (img) => (await z.readBarcodes({ data: img.data, width: img.width, height: img.height }, {})).filter((r) => r.isValid).map((r) => ({ format: r.format, text: r.text, points: quad(r.position) }));
    },
  },
  "zxing-errors": {
    name: "zxing-cpp, keeping check-digit errors", pkg: "zxing-wasm", license: "Apache-2.0 (zxing-wasm: MIT)", url: "https://github.com/zxing-cpp/zxing-cpp",
    supports: ALL_FORMATS,
    call: "readBarcodes(imageData, { returnErrors: true })  // as above, and a symbol whose only fault is its check digit (ChecksumError) counts as read",
    note: "The same single pass with `returnErrors`, which is how barcode-grader calls it: an EAN/UPC/ITF whose bars read but whose check digit is wrong is kept, because that is a finding. This row is the like-for-like baseline for what the extra renderings add.",
    async load() {
      const z = await zxing();
      this.version = `zxing-wasm ${z.ZXING_WASM_VERSION}, zxing-cpp commit ${z.ZXING_CPP_COMMIT.slice(0, 10)}`;
      return async (img) => (await z.readBarcodes({ data: img.data, width: img.width, height: img.height }, { returnErrors: true }))
        .filter((r) => r.isValid || /checksum/i.test(r.error)).map((r) => ({ format: r.format, text: r.text, points: quad(r.position), ...(r.isValid ? {} : { error: r.error }) }));
    },
  },
  zbar: {
    name: "ZBar", pkg: "@undecaf/zbar-wasm", license: "LGPL-2.1-or-later", url: "https://github.com/undecaf/zbar-wasm",
    supports: [...LINEAR_RETAIL, "ITF14", "Code128", "DataBar", "DataBarExpanded", "QRCode"],
    call: "scanImageData(imageData)  // the default scanner, every symbology ZBar enables by default",
    async load() {
      const zbar = await import("@undecaf/zbar-wasm");
      this.version = `@undecaf/zbar-wasm ${safeVersion("@undecaf/zbar-wasm")}`;
      return async (img) => (await zbar.scanImageData({ data: img.data, width: img.width, height: img.height })).map((s) => ({ format: s.typeName.replace(/^ZBAR_/, ""), text: s.decode(), points: s.points.map((p) => [p.x, p.y]) }));
    },
  },
  quagga2: {
    name: "Quagga2", pkg: "@ericblade/quagga2", license: "MIT", url: "https://github.com/ericblade/quagga2",
    supports: [...LINEAR_RETAIL, "ITF14", "Code128"],
    call: 'Quagga.decodeSingle({ src: file, locate: true, numOfWorkers: 0, inputStream: { size: <longer side of the picture> }, decoder: { readers: ["ean_reader", "ean_8_reader", "upc_reader", "upc_e_reader", "code_128_reader", "i2of5_reader"] } })',
    note: "1D only, and one result per picture. Quagga2 has no default set of readers that covers the corpus (its default is Code 128 alone), so the six that match corpus symbologies are switched on; `inputStream.size` is set to the picture's longer side so it is not scaled down to the default 800 px. Everything else is the default (medium patches, half-sampling).",
    needsFile: true,
    async load() {
      const Quagga = (await import("@ericblade/quagga2")).default;
      this.version = `@ericblade/quagga2 ${safeVersion("@ericblade/quagga2")}`;
      return async (img) => {
        const r = await Quagga.decodeSingle({ src: img.path, locate: true, numOfWorkers: 0, inputStream: { size: Math.max(img.width, img.height) }, decoder: { readers: ["ean_reader", "ean_8_reader", "upc_reader", "upc_e_reader", "code_128_reader", "i2of5_reader"] } });
        if (!r?.codeResult?.code) return [];
        const points = r.box?.length ? r.box.map((p) => [p[0], p[1]]) : r.line?.length ? r.line.map((p) => [p.x, p.y]) : null;
        return points ? [{ format: r.codeResult.format, text: r.codeResult.code, points }] : [];
      };
    },
  },
  jsqr: {
    name: "jsQR", pkg: "jsqr", license: "Apache-2.0", url: "https://github.com/cozmo/jsQR",
    supports: ["QRCode"],
    call: "jsQR(imageData.data, width, height)  // defaults: inversionAttempts \"attemptBoth\"",
    note: "QR only, and one result per picture.",
    async load() {
      const jsQR = (await import("jsqr")).default;
      this.version = `jsqr ${safeVersion("jsqr")}`;
      return async (img) => {
        const r = jsQR(img.data, img.width, img.height);
        if (!r) return [];
        const l = r.location;
        return [{ format: "QR", text: r.data, points: [l.topLeftCorner, l.topRightCorner, l.bottomRightCorner, l.bottomLeftCorner].map((p) => [p.x, p.y]) }];
      };
    },
  },
  rxing: {
    name: "rxing", pkg: "rxing-wasm", license: "Apache-2.0", url: "https://github.com/rxing-core/rxing-wasm",
    supports: ALL_FORMATS.filter((f) => f !== "DataBarLimited"),
    call: "decode_multi(luma8, width, height, hints)  // hints: TryHarder = true; luma = (306 R + 601 G + 117 B) >> 10",
    note: "A Rust port of ZXing (the Java library). Its format list has RSS-14 and RSS Expanded but no DataBar Limited.",
    async load() {
      const rx = await import("rxing-wasm");
      this.version = `rxing-wasm ${safeVersion("rxing-wasm")}`;
      return async (img) => {
        const n = img.width * img.height, luma = new Uint8Array(n), d = img.data;
        for (let i = 0; i < n; i++) luma[i] = (d[4 * i] * 306 + d[4 * i + 1] * 601 + d[4 * i + 2] * 117) >> 10;
        const hints = new rx.DecodeHintDictionary();
        hints.set_hint(rx.DecodeHintTypes.TryHarder, "true");
        let res;
        try { res = rx.decode_multi(luma, img.width, img.height, hints); } catch { return []; } // NotFoundException
        return res.map((r) => {
          const flat = Array.from(r.result_points()), points = [];
          for (let i = 0; i + 1 < flat.length; i += 2) points.push([flat[i], flat[i + 1]]);
          return { format: rx.BarcodeFormat[r.format()], text: r.text(), points };
        }).filter((r) => r.points.length);
      };
    },
  },
};

/** The two Python tools (bench/compare/py/decode.py), run from the optional venv. */
export const PY_TOOLS = {
  opencv: {
    name: "OpenCV", pkg: "opencv-python-headless", license: "Apache-2.0", url: "https://github.com/opencv/opencv",
    supports: [...LINEAR_RETAIL, "QRCode"],
    call: "cv2.barcode.BarcodeDetector().detectAndDecodeWithType(bgr) and cv2.QRCodeDetector().detectAndDecodeMulti(bgr)",
    note: "The barcode detector reads EAN-13, EAN-8, UPC-A and UPC-E only; QR comes from the separate QR detector. Both are run on every picture.",
  },
  pyzbar: {
    name: "pyzbar (native ZBar)", pkg: "pyzbar", license: "MIT (libzbar: LGPL-2.1-or-later)", url: "https://github.com/NaturalHistoryMuseum/pyzbar",
    supports: [...LINEAR_RETAIL, "ITF14", "Code128", "DataBar", "DataBarExpanded", "QRCode"],
    call: "pyzbar.decode(grey)  // cv2.imread(file, cv2.IMREAD_GRAYSCALE); every symbology ZBar enables by default",
    note: "The same engine as the ZBar row, through the system's libzbar instead of WebAssembly.",
  },
};
