# Comparison with open-source tools

`results.md` and `results.json` in this folder are written by one script. It gives the corpus to barcode-grader and to open-source decoders and counts, the same way for all, which codes each finds and reads.

```sh
npm install
npm run bench:compare
```

Optional, for the OpenCV and pyzbar rows (without it they are reported as not run):

```sh
python3.12 -m venv bench/compare/.venv
bench/compare/.venv/bin/pip install -r bench/compare/requirements.txt
```

pyzbar also needs the system's ZBar library (`brew install zbar`, `apt install libzbar0`).

Options: `--dpi 150,300`, `--tools zxing,zbar,quagga2,jsqr,rxing,opencv,pyzbar,barcode-grader`, `--only <id prefixes>`, `--corpus <dir>`, `--no-python`, `--fresh` (draw the PDF pages again), `--out <dir>`. A run with a subset writes to `.cache/partial/`, not over the committed results.

## What is compared

- `run.mjs`: draws every PDF page once at each dpi with pdf.js, runs each decoder once on each picture, runs barcode-grader on the original files, scores, writes the report.
- `lib/tools.mjs`: the exact call for each decoder.
- `lib/match.mjs`: when a result counts as the corpus code, found and read.
- `py/decode.py`: OpenCV and pyzbar.
- `dataset.mjs`: unrelated to the comparison; the corpus's counts, descriptor and rebuild check (`bench/DATASET.md`).

The results are deterministic: the same checkout, dependencies and corpus give the same two files, byte for byte. They hold no dates or timings.

## Prior art

Looked for in November 2026 (web search, GitHub repository search for "barcode verifier", "ISO 15416", "ISO 15415", "barcode grading", "barcode quiet zone check", "barcode preflight"). Only projects whose page or source was opened are listed. Stars and dates are as GitHub showed them then.

Decoders (say what a code contains; no size, quiet zone, contrast or grade). These are the ones run here:

| project | licence | notes |
|---|---|---|
| [zxing-cpp](https://github.com/zxing-cpp/zxing-cpp), here through [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) | Apache-2.0 / MIT | what barcode-grader reads with |
| ZBar, here through [@undecaf/zbar-wasm](https://github.com/undecaf/zbar-wasm) and [pyzbar](https://github.com/NaturalHistoryMuseum/pyzbar) | LGPL-2.1+ / MIT | reports a relative "quality" number per result, not a print grade |
| [Quagga2](https://github.com/ericblade/quagga2) | MIT | 1D only |
| [jsQR](https://github.com/cozmo/jsQR) | Apache-2.0 | QR only |
| [rxing](https://github.com/rxing-core/rxing-wasm) | Apache-2.0 | Rust port of ZXing |
| [OpenCV](https://github.com/opencv/opencv) `barcode.BarcodeDetector`, `QRCodeDetector` | Apache-2.0 | EAN/UPC and QR |

Open-source projects that grade print quality. All work on a photograph or scan of a printed code, none reads artwork files or checks GS1 sizes, and none was run here:

| project | licence | what it does |
|---|---|---|
| [EnricoPittini/Barcodes-verification](https://github.com/EnricoPittini/Barcodes-verification) | MIT | Python notebooks (a university project, 13 stars, last push 2022). Finds a linear barcode in an image, straightens it, and computes ISO/IEC 15416 parameters per scan line (Rmin, symbol contrast, edge contrast, modulation, defects) with letter grades and an overall grade. Also reports the bar height and the narrowest bar's width in pixels |
| [CiumbaSpe/Linear_Barcode_Verifier](https://github.com/CiumbaSpe/Linear_Barcode_Verifier) | none stated | Python; "reimplements part of the ISO/IEC 15416 verification workflow": localise, scan profiles, Rmin, edge contrast, contrast, modulation, defects, a grade |
| [sjtuytc/Barcodes](https://github.com/sjtuytc/Barcodes) | none stated | C++; ISO/IEC 15416 parameters for images of linear barcodes, including decodability |
| [itsnitinthakur/barcode-quality-grader](https://github.com/itsnitinthakur/barcode-quality-grader) | MIT | Python + OpenCV; decodes with pyzbar or OpenCV and gives A to F on five parameters "adapted from" 15415/15416. Its README says it is not a certified verifier and that the parameters are simplified (contrast as (Rmax − Rmin) / Rmax, defects as the standard deviation of the margin) |
| [lopatin2012/VerificatorDataMatrix](https://github.com/lopatin2012/VerificatorDataMatrix) | MIT | Python desktop and web app (README in Russian); GS1 DataMatrix from a photo or camera, decoded with zxing-cpp, graded on ISO/IEC 15415 parameters, GS1 data validated. Its README says its thresholds are not certification thresholds |

Projects that check artwork or data against GS1 rules:

| project | licence | what it does |
|---|---|---|
| [BaseMax/isbn-barcode-validator](https://github.com/BaseMax/isbn-barcode-validator) | MIT | A web page that takes a book-cover PDF and reports size, quiet zones and scaling for the ISBN barcode. In its source the "barcode" is the 50-pixel block with the highest contrast on the page, grown by fixed margins; nothing is decoded and no bars are measured |
| [gs1/gs1-syntax-engine](https://github.com/gs1/gs1-syntax-engine) | Apache-2.0 | GS1's reference library for the data inside a code: Application Identifier syntax, check digits, Digital Link. It takes a string, not a picture |

Also seen and not comparable: [sreevidhuyarra/scanbench](https://github.com/sreevidhuyarra/scanbench), a Python lab that degrades generated codes and finds where each open-source decoder stops reading (the closest thing found to this comparison, for decode robustness rather than artwork); GS1's own free tools at [ref.gs1.org/tools](https://ref.gs1.org/tools), which are data and sizing aids, not checkers of an image or PDF; and commercial products (Axicon and other hardware verifiers, eVision EasyBarCode, Dynamsoft, Esko, GoVisually's free barcode generator), which are out of scope.

Not found: an open-source tool that reads a PDF or image of artwork, decodes its codes and checks them against GS1's size, quiet-zone and colour rules, or one that predicts an ISO/IEC 15416 grade from artwork rather than from a photograph of a print. That is a statement about this search, not proof that none exists.
