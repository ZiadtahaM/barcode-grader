# What it is not

| it is not | because |
|---|---|
| a verifier | A verifier grades the printed code with a calibrated aperture and light. This predicts what the drawn artwork allows. Ink spread, substrate, a curved or crushed pack and press variation change the printed grade, and none of them are in the file. Check critical codes with a verifier on the printed item. |
| a print-gain model | The bars are graded as drawn. Bar width reduction is measured and reported; see [Bar width reduction](/bar-width-reduction). |
| a photo grader | Photos are read for what the code says. Contrast, quiet zones and grade measured off a photo belong to the camera. |
| a placement check | Folds, cuts, glue flaps, curved surfaces and bleed need the dieline, which it doesn't read. |
| OCR | The digits printed under an EAN/UPC are compared only when they are text in a PDF. |
| a GS1 conformance certificate | It implements the checks listed in the [Spec map](/spec-map), and lists there what it doesn't check. |

Also: raster images inside a PDF are graded at their own resolution, and sizes need a print size (a PDF always has one; a PNG or JPEG needs a resolution in the file, `--dpi` or `--width`).

Per-symbology coverage, including what is untested, is in [Symbologies](/symbologies).
