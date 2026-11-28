// Bar and space colours the way a scanner sees them. Retail scanners light the code with red
// light (about 660 nm, laser or LED) and see only how much of it each colour reflects: red, orange,
// yellow, pink and light brown bars reflect almost as much as white paper and vanish; blue, green,
// brown and black backgrounds absorb it and look as dark as the bars. Phone cameras and many 2D
// imagers see in white light instead, where a saturated red background turns mid-grey.
//
// The reflectance at 660 nm is estimated from the close-up's drawn colours: the linear red channel
// of sRGB stands in for it (a spectrophotometer reading of the printed inks is what a verifier
// uses). Judged the ISO/IEC 15416 way: symbol contrast SC = Rmax − Rmin (grade A ≥ 70%, B ≥ 55%,
// C ≥ 40%, D ≥ 20%; GS1 asks for C or better at retail, General Specifications §5.12.3.1), and
// Rmin ≤ 0.5 × Rmax, without which edges can't be found at all.
import type { Problem, Say } from "./gs1.js";

type RGB = [number, number, number];
const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
/** reflectance at about 660 nm, 0–1 */
export const red660 = (c: RGB) => lin(c[0]);
const luminance = (c: RGB) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);

/** Hue (0–360), saturation and value (0–1). */
export function hsv([r, g, b]: RGB) {
  const R = r / 255, G = g / 255, B = b / 255, max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  let h = 0;
  if (d) h = max === R ? 60 * (((G - B) / d) % 6) : max === G ? 60 * ((B - R) / d + 2) : 60 * ((R - G) / d + 4);
  return { h: (h + 360) % 360, s: max ? d / max : 0, v: max };
}

export type BarColour = "red" | "orange" | "yellow" | "light-brown" | "pink" | "pale";
export type SpaceColour = "black" | "blue" | "green" | "brown" | "purple" | "grey" | "dark";

/** What a light, warm bar colour is called. */
export function barColourName(c: RGB): BarColour {
  const { h, s, v } = hsv(c);
  if (s < 0.2) return "pale";
  if (h >= 285 && h < 345) return "pink";
  if (h >= 15 && h < 45 && s < 0.65 && v < 0.85) return "light-brown";
  if (h >= 345 || h < 15) return "red";
  if (h < 45) return "orange";
  if (h < 75) return "yellow";
  return "pale";
}

/** What a dark background is called. */
export function spaceColourName(c: RGB): SpaceColour {
  const { h, s, v } = hsv(c);
  if (v < 0.2) return "black";
  if (s < 0.15) return "grey";
  if (h >= 180 && h < 255) return "blue";
  if (h >= 75 && h < 180) return "green";
  if (h >= 255 && h < 330) return "purple";
  if (h < 50 || h >= 330) return v < 0.75 ? "brown" : "dark";
  return "dark";
}

const BAR_SENTENCE: Record<BarColour, string> = {
  red: "The bars are red, and scanners use red light: red bars reflect it like the background and disappear.",
  orange: "The bars are orange, which reflects a scanner's red light almost like the background, so the bars disappear.",
  yellow: "The bars are yellow, which reflects a scanner's red light like the background, so the bars disappear.",
  "light-brown": "The bars are a light brown that reflects too much of a scanner's red light to read as bars.",
  pink: "The bars are pink or magenta, which reflects a scanner's red light almost like the background, so the bars disappear.",
  pale: "The bars are too light: a scanner's red light hardly tells them from the background.",
};
const SPACE_SENTENCE: Record<SpaceColour, string> = {
  black: "The background is black or near-black: in a scanner's red light it's as dark as the bars.",
  blue: "The background is blue, which absorbs a scanner's red light, so it looks as dark as the bars.",
  green: "The background is green, which absorbs a scanner's red light, so it looks as dark as the bars.",
  brown: "The background is brown, which a scanner's red light sees as nearly as dark as the bars.",
  purple: "The background is purple, which absorbs most of a scanner's red light, so it looks dark.",
  grey: "The background is grey: in a scanner's red light it isn't light enough against the bars.",
  dark: "The background is too dark in a scanner's red light to tell from the bars.",
};

export type ColourContext = {
  /** a 2D code or a linear one (2D codes are mostly read by cameras in white light) */
  matrix: boolean;
  /** the file's spot inks (PDF separations), for metallic and white-ink hints */
  spots?: string[];
};

const METALLIC = /metal|silver|gold|bronze|copper|foil|chrome|\b8[0-9]{2}\s*c\b|\b87[1-7]\b|\b10[0-9]{3}\b/i;
const WHITE_INK = /\b(opaque\s*)?white\b|\bunderlay\b|\bweiss\b|\bblanc\b|\bwit\b/i;

export type ColourVerdict = { sc: number; problems: Problem[] };

/**
 * The red-light verdict for a code's measured bar and space colours, each problem with its fix.
 * Reversed codes (light on dark) are reported elsewhere; this judges dark-on-light ones.
 */
export function redLightProblems(bar: RGB, space: RGB, ctx: ColourContext, say: Say): ColourVerdict {
  const rb = red660(bar), rs = red660(space);
  const sc = Math.max(0, rs - rb);
  const pct = (v: number) => String(Math.round(v * 100));
  const out: Problem[] = [];
  const fixBars = say("Print the bars in black, or a dark blue, green or brown, on white.", {});
  const fixSpace = say("Put the code on a white or light panel, with its clear space.", {});
  const barsVanish = rb > 0.5 * rs && rb > 0.25;
  const spaceDark = rs < 0.35;
  if (barsVanish && !spaceDark) {
    out.push({ level: "fail", text: `${say(BAR_SENTENCE[barColourName(bar)], {})} ${say("They reflect {bar}% of it against the background's {space}%.", { bar: pct(rb), space: pct(rs) })} ${fixBars}` });
  } else if (spaceDark) {
    out.push({ level: "fail", text: `${say(SPACE_SENTENCE[spaceColourName(space)], {})} ${say("It reflects {space}% of the red light; scanners need a light background.", { space: pct(rs) })} ${fixSpace}` });
  } else if (rb > 0.5 * rs) {
    out.push({ level: "fail", text: `${say("Bars and background reflect red light too alike ({bar}% and {space}%): a scanner can't find the bar edges.", { bar: pct(rb), space: pct(rs) })} ${fixBars}` });
  } else if (sc < 0.4) {
    out.push({ level: "fail", text: `${say("Contrast in a scanner's red light is about {sc}%, below the 40% GS1 asks for (ISO/IEC 15416 grade C).", { sc: pct(sc) })} ${fixBars}` });
  } else if (sc < 0.55) {
    out.push({ level: "check", text: `${say("Contrast in a scanner's red light is about {sc}%: it passes, with little margin once printed.", { sc: pct(sc) })} ${fixBars}` });
  }
  // fine in red light, but a red or orange background is mid-grey to a phone camera
  const sh = hsv(space);
  if (!out.length && sh.s > 0.45 && (sh.h >= 330 || sh.h < 40) && luminance(space) < 0.35) {
    out.push({ level: ctx.matrix ? "fail" : "check", text: say(ctx.matrix
      ? "The background is red or orange. Phone cameras see it as mid-grey, so the code may not read. Put it on white."
      : "The background is red or orange: fine for tills' red light, but camera scanners and phones see it as mid-grey. White is safer.", {}) });
  }
  // inks the picture can't show: metallic and white (clear film)
  const spots = ctx.spots ?? [];
  const metal = spots.find((s) => METALLIC.test(s));
  const near = (c: RGB) => { const x = hsv(c); return (x.s < 0.25 && x.v > 0.45 && x.v < 0.9) || (x.h >= 35 && x.h < 60 && x.s > 0.25 && x.v > 0.45); };
  if (metal && (near(space) || near(bar))) {
    out.push({ level: "check", text: say("This file uses {ink}. If the bars or the background print in it, scanners can't read them: metallic ink reflects like a mirror. Print the bars in black on an opaque white base.", { ink: metal }) });
  }
  const white = spots.find((s) => WHITE_INK.test(s));
  if (white && hsv(space).v > 0.95 && hsv(space).s < 0.05) {
    out.push({ level: "check", text: say("This file has a white ink ({ink}), so it may print on clear or metallised film. Put solid white under the code and its clear space; a clear background reads as whatever is behind it.", { ink: white }) });
  }
  return { sc, problems: out };
}
