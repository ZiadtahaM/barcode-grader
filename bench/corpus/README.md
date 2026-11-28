# Corpus

387 synthetic artwork files (253 PDF, 134 PNG), one barcode or 2D code each, with ground truth.

- `files/`: the artwork.
- `manifest.json`: for every code its symbology, data, place on the page, and the expected verdict per rule (found, check digit, size, bar height, quiet zones, colour, symbology rules, placement, digits under the code), plus a reference ISO/IEC 15416 grade for 125 files.
- `datapackage.json`: a Frictionless Data Package descriptor with the size and SHA-256 of every file.
- `LICENSE`: CC0 1.0. The data is in the public domain; the generator in `../gen/` is MIT.

The dataset card, with the manifest's fields, how the ground truth and the reference grade are computed, the limits, and how to score a tool against it: [`../DATASET.md`](../DATASET.md).

Rebuilding it from scratch gives these files byte for byte, on macOS or Linux: [`../gen/README.md`](../gen/README.md) (one `docker run`, or a Python virtual environment). Do not edit files here by hand; they are written by `../gen/build.py`.
