# Building the corpus

`build.py` writes all of `bench/corpus/`: 387 files and `manifest.json`. With the pinned inputs below it writes them byte for byte on macOS and on Linux, x86_64 and arm64.

## Steps

In a container (Docker or any OCI runtime; nothing needed on the host but the repository), from the repository root:

```sh
docker build -t barcode-corpus bench/gen && docker run --rm -v "$PWD":/repo:ro barcode-corpus
```

It builds the corpus inside the container and runs `node bench/compare/dataset.mjs --check` against the committed one; the exit status is 0 only if all 387 files and `manifest.json` are byte-identical. Add `--platform linux/amd64` or `--platform linux/arm64` to both commands to choose the architecture. To keep the files, add `-v "$PWD/out":/out -e BENCH_OUT=/out` to `docker run`.

In a virtual environment, after `npm install` (bwip-js, a dev dependency, encodes the GS1-128, DataBar, QR and Data Matrix symbols):

```sh
python3.12 -m venv .venv-gen
.venv-gen/bin/pip install --only-binary=:all: -r bench/gen/requirements.txt
BENCH_OUT=/tmp/corpus .venv-gen/bin/python -I bench/gen/build.py
node bench/compare/dataset.mjs --check /tmp/corpus
```

`BENCH_OUT` is where it writes; leave it out to overwrite `bench/corpus/`. `--check` compares the copy with the committed corpus file by file and, where they differ, says whether a PNG's pixels or only its bytes differ and how far the manifest's boxes moved. To build a few items, name their id prefixes: `build.py size-ean13 qr-` (the manifest it writes then lists only those).

After changing the corpus on purpose, run `node bench/compare/dataset.mjs --write` to refresh the counts in `bench/DATASET.md` and the hashes in `bench/corpus/datapackage.json`.

## What it needs

| | pinned | what depends on it |
|---|---|---|
| font | Liberation Sans Regular 2.1.5, `fonts/LiberationSans-Regular.ttf`, SHA-256 `76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8` (SIL OFL 1.1, `fonts/LICENSE`) | the shapes and advance widths of the digits; the advances also set text widths in the PDFs |
| Pillow | 12.3.0, with the FreeType 2.14.3 inside its wheel | the anti-aliased pixels of each glyph in the PNGs |
| numpy | 2.5.5 | defect noise (`default_rng`), rasterising, the PNG encoder |
| scipy | 1.18.1 | blur and the measuring aperture (`ndimage`) |
| bwip-js | 4.11.4 (`package-lock.json`; the container installs the same version) | module patterns of the non-EAN symbols |
| Python | 3.12, 3.13 or 3.15 (each tested; see below) | nothing measured |
| Node | any that runs bwip-js | nothing measured |

`requirements.txt` pins the three Python libraries. Each has a binary wheel for macOS arm64 and for Linux x86_64 and arm64 (manylinux) on those Python versions, so `pip` never compiles anything; `--only-binary=:all:` makes sure of it.

`BENCH_FONT` points at another TrueType file. The corpus it builds is then a different one (other glyphs, other text widths); its labels are still right, because the manifest is written by the same run.

## How it is made independent of the platform

Three things made the old corpus differ between machines; each is removed:

- **The font.** The digits under the bars were drawn with Apple's system Helvetica, which Linux does not have and which may not be redistributed. They are now drawn with Liberation Sans 2.1.5, bundled here. Its advance widths are Helvetica's, the font the PDFs name.
- **Text layout.** Pillow's text measurement depends on its layout engine (basic or Raqm, chosen by how the wheel was built) and rounds each advance to whole pixels at the size measured. Text is now laid out by `canvas.py`: a string's width is the sum of its glyphs' advance widths read from the font's `hmtx` table, with no kerning (a PDF viewer shows a plain `Tj` string the same way), and the raster writer places each glyph at its own pen position. Pillow is loaded with `ImageFont.Layout.BASIC` and only turns one glyph at a time into pixels.
- **Compression.** Python's `zlib` and Pillow's PNG writer use whichever zlib the interpreter or wheel was built against (zlib, Apple's zlib, zlib-ng), and they deflate the same data to different bytes. PDF content streams are now stored uncompressed. PNGs are written by `png.py`: PNG's "Up" filter on every row, one deflate block whose matches are runs one pixel back, and a Huffman code built from the symbol counts with every tie broken by symbol number; only integer arithmetic, and `zlib` is used for nothing but its CRC-32 and Adler-32 checksums. A PDF that places a raster carries that PNG's own deflate stream with the PNG predictor. Any PNG or PDF reader decodes them.

One smaller change goes with them: the defect rasters are computed in float64 throughout (one product was float32) and turned into 8-bit sRGB through exact thresholds (the reflectance at which each 8-bit value begins, found with fractions) rather than through `pow()`, whose last bit differs between maths libraries.

## How reproducible it is

Measured on 27–28 November 2026 by building into an empty directory and comparing with `node bench/compare/dataset.mjs --check`:

| machine | Python | Pillow (FreeType) | numpy | scipy | files byte-identical | `manifest.json` |
|---|---|---|---|---|---:|---|
| macOS 26.3 arm64, venv | 3.12.8 | 12.3.0 (2.14.3) | 2.5.5 | 1.18.1 | 387 of 387 | byte-identical |
| macOS 26.3 arm64, venv | 3.15.2 | 12.3.0 (2.14.3) | 2.5.5 | 1.18.1 | 387 of 387 | byte-identical |
| Docker `linux/amd64` (`bench/gen/Dockerfile`, emulated on Apple silicon) | 3.13.18 | 12.3.0 (2.14.3) | 2.5.5 | 1.18.1 | 387 of 387 | byte-identical |
| Docker `linux/arm64` (`bench/gen/Dockerfile`) | 3.13.18 | 12.3.0 (2.14.3) | 2.5.5 | 1.18.1 | 387 of 387 | byte-identical |

The amd64 container ran under emulation (Rosetta, through OrbStack), so it shows the result of x86_64 code, not of a particular Intel or AMD processor.

What can still change the bytes:

- **Pillow's version.** The FreeType in its wheel rasterises the glyphs; another FreeType version can change the anti-aliased edges of the digits in the 134 PNGs and the 21 PDFs that embed one. Keep the pin.
- **numpy and scipy versions.** Blur, the measuring aperture and the defect geometry are floating-point code in those libraries. With the pinned versions they agree to the bit on the four machines above; other versions, or a numpy built with other SIMD paths, may differ in the last bit and so, now and then, in a pixel.
- **The font.** Another file means other glyphs and widths.
- Nothing is random between runs. There are no dates, ids or producer strings in the PDFs, PNGs carry no text chunks, and the defect noise is seeded (`random.Random(15416)` hands each defect file its seed).

## Files

- `build.py`: the items of each category, their ground truth, the defect model, the manifest.
- `symbols.py`: EAN/UPC and ITF-14 encoding; calls `encode.mjs` for the rest.
- `encode.mjs`: bwip-js, raw module patterns only (no drawing).
- `canvas.py`: a page as a list of rectangles, text, lines and images, written as a PDF or rasterised; lays text out from the font's own metrics.
- `png.py`: the PNG writer whose bytes depend only on the pixels.
- `grade.py`: the reference ISO/IEC 15416 grade (see `bench/DATASET.md`).
- `fonts/`: Liberation Sans Regular 2.1.5 with its licence (`LICENSE`, SIL OFL 1.1) and `AUTHORS`, unmodified from the upstream release `liberation-fonts-ttf-2.1.5.tar.gz` (SHA-256 `7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0`).
- `Dockerfile`: the pinned Linux build (`node:24.22.3-bookworm-slim` for Node and bwip-js, `python:3.13.18-slim-bookworm`, both by digest).
- `requirements.txt`: the pinned Python libraries.
