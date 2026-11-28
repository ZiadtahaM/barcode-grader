# print

Reserved. Declared in the `Rule` type and the JSON schema; no issue carries it today.

| | |
|---|---|
| Level | none |
| Earlier | up to this release a `print` `check` compared the bar width reduction in the artwork with a "typical" range per print process. Those ranges had no citable public source, so the judgement was removed |

## What the grader says instead

When a linear code (EAN/UPC, Code 128, GS1-128) has a print size and isn't reversed, the summary states the bar width adjustment drawn into its bars, as measured:

- "Bars are drawn 0.040 mm narrower than nominal (bar width reduction)."
- "Bars are drawn 0.020 mm wider than nominal."
- nothing, when they are within 0.008 mm of whole modules; with a print process named, "Bars are drawn at nominal width: no bar width adjustment."

A print process named with `--process` (or `process` in the options) is repeated as a label: "Print process given: flexo. The adjustment a press needs comes from the printer's press test." It changes no verdict.

## Why it isn't judged

GS1 General Specifications, Release 26.0, §5.12.4.2.1: the bar width adjustment is decided from a printability test on the press and substrate, and "is associated with the X-dimension used". GS1 gives no figure per process. More: [bar width reduction](../bar-width-reduction.md).
