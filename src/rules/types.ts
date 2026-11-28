// Shared shapes for the rules.

/** One line of a page's text layer, positions as fractions of the page (0–1): box [x, y, w, h]. */
export type TextLine = { b: [number, number, number, number]; x?: number[]; t: string };
/** A page's text layer, and the page's size in points. */
export type PageText = { lines: TextLine[]; pt?: [number, number] };

export type Box = { x: number; y: number; w: number; h: number };

/** A web link a code opens, or null. */
export function codeLink(text: string): string | null {
  const t = text.trim();
  if (!/^https?:\/\//i.test(t) || /\s/.test(t)) return null;
  try {
    const u = new URL(t);
    return u.hostname ? u.toString() : null;
  } catch {
    return null;
  }
}
