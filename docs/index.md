# barcode-grader

Finds every barcode and 2D code in a PDF, PNG, JPEG or SVG and checks it against GS1's rules: check digit, size, bar height, quiet zones, colour contrast in a scanner's red light, and a predicted ISO/IEC 15416 or 15415 grade.

[Try it in the browser](https://trulyfinal.github.io/barcode-grader/){target="_self"}. The file stays on your machine.

```sh
npx barcode-grader label.pdf
```

| I want to | go to |
|---|---|
| check a file now | [Start](/guide/start) |
| fail a pull request on a bad barcode | [GitHub Action](/guide/action) |
| call it from code | [Library](/guide/library), [Browser](/guide/browser) |
| know what a finding means | [Rules](/rules/) |
| know which clause a check implements | [Spec map](/spec-map) |
| judge whether to trust it | [Benchmark](/benchmark), [Compared with decoders](/comparison), [What it is not](/limits) |
