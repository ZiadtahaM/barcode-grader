# barcode-grader

## 0.1.0

First public release.

- Finds every barcode and 2D code in a PDF, PNG, JPEG or SVG and checks it against the GS1 General Specifications (release 26.0): check digit, size, bar height, quiet zones, contrast in red light, Application Identifier syntax from GS1's Syntax Dictionary, GS1 Digital Link, and a predicted ISO/IEC 15416 or 15415 grade.
- Command line with text, JSON, SARIF, HTML, Markdown and JUnit reports, patterns and folders, `--fail-on` and `--min-grade`.
- GitHub Action that fails a pull request when a code in the artwork will likely fail to scan.
- Node library with types, and a browser build used by the demo.
- A 387-file synthetic benchmark corpus (CC0) that rebuilds byte for byte on macOS and Linux, and a comparison with open-source decoders.
