// How wide text is on a schematic: Helvetica's widths (the PDF's own font), so boxes and labels are
// sized the same on screen and on paper.

/** Advance widths of ASCII 32–126 in thousandths of the font size (Helvetica's AFM). */
const WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];

/** Combining overline marks: "Q̄" is Q with a bar over it (an active-low pin). */
const BAR = /[̄̅]/;

/** A width for one character, in thousandths of the font size. */
function charWidth(c: string): number {
  const code = c.charCodeAt(0);
  if (code >= 32 && code <= 126) return WIDTHS[code - 32];
  if (c === 'µ') return 556;
  if (c === '−' || c === '–') return 556;
  return 600;
}

/** Text without its overline marks, and which characters carry one. */
export function splitBars(s: string): { text: string; barred: boolean[] } {
  let text = '';
  const barred: boolean[] = [];
  for (const c of s) {
    if (BAR.test(c)) {
      if (barred.length) barred[barred.length - 1] = true;
      continue;
    }
    text += c;
    barred.push(false);
  }
  return { text, barred };
}

/**
 * Room to keep for `s` at `size` when laying out: the screen draws in Atkinson Hyperlegible, a little
 * wider than the PDF's Helvetica, so a tenth more.
 */
export function roomFor(s: string, size: number): number {
  return textWidth(s, size) * 1.1;
}

/** Width of `s` at `size`, in the schematic's units. */
export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const c of splitBars(s).text) w += charWidth(c);
  return (w * size) / 1000;
}

/** Width of the first `n` characters (overline marks left out) at `size`. */
export function prefixWidth(text: string, n: number, size: number): number {
  let w = 0;
  let i = 0;
  for (const c of text) {
    if (i++ >= n) break;
    w += charWidth(c);
  }
  return (w * size) / 1000;
}
