// Values as people write them: 4k7, 4.7k, 22n, 0.1 µF, 100. For the boxes a part's value is typed in,
// on the site's card and in the app.

export type Unit = 'ohm' | 'farad' | 'henry';

/** What each letter after a number stands for, small letters: nobody means milliohms or megafarads. */
const PREFIXES: Readonly<Record<Unit, Readonly<Record<string, number>>>> = {
  ohm: { r: 1, k: 1e3, m: 1e6 },
  farad: { p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3 },
  henry: { n: 1e-9, u: 1e-6, m: 1e-3 },
};

/** What's sold, and what the solver is sure of. */
export const VALUE_RANGE: Readonly<Record<Unit, readonly [number, number]>> = {
  ohm: [0.1, 1e8],
  farad: [1e-12, 1],
  henry: [1e-7, 100],
};

/** The units a box offers beside the number, smallest first. */
export const UNITS: Readonly<Record<Unit, readonly (readonly [scale: number, name: string])[]>> = {
  ohm: [
    [1, 'Ω'],
    [1e3, 'kΩ'],
    [1e6, 'MΩ'],
  ],
  farad: [
    [1e-12, 'pF'],
    [1e-9, 'nF'],
    [1e-6, 'µF'],
  ],
  henry: [
    [1e-6, 'µH'],
    [1e-3, 'mH'],
    [1, 'H'],
  ],
};

/** An example of each, for saying how to write one. */
export const VALUE_EXAMPLE: Readonly<Record<Unit, string>> = { ohm: '4k7', farad: '22n', henry: '10m' };

/** Without the dust that multiplying by a power of ten leaves: 4.7 × 1000 is 4700. */
const clean = (v: number): number => Number(v.toPrecision(6));

/**
 * What someone typed, in ohms, farads or henries; null if it isn't a value, or is one no part has.
 * A bare number is in `scale` (the unit picked beside the box). The letter may stand where the point
 * goes, as it's printed: 4k7, 2n2, 4R7.
 */
export function readValue(text: string, unit: Unit, scale = 1): number | null {
  let s = text.trim().toLowerCase().replace(/\s+/g, '').replace(/[µμ]/g, 'u');
  s = unit === 'ohm' ? s.replace(/(ω|ohms?)$/, '') : s.replace(unit === 'farad' ? /f$/ : /h$/, '');
  // 10,000 is ten thousand; any other comma is a point.
  s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  const m = /^(\d+\.?\d*|\.\d+)([a-z]?)(\d*)$/.exec(s);
  if (!m) return null;
  const [, whole, letter, rest] = m;
  if (rest && (whole.includes('.') || !letter)) return null;
  // With a unit but no letter ("5 F") it's in that unit itself.
  const bare = /[fhωm]$/i.test(text.trim()) && !letter ? 1 : scale;
  const times = letter ? PREFIXES[unit][letter] : bare;
  if (times === undefined) return null;
  const v = clean(Number(rest ? `${whole}.${rest}` : whole) * times);
  const [min, max] = VALUE_RANGE[unit];
  return Number.isFinite(v) && v >= min && v <= max ? v : null;
}

/** A value as a number and the unit that suits it: 22 and 1e-9 for 22 nF. */
export function splitValue(v: number, unit: Unit): { n: number; scale: number } {
  const [first, ...bigger] = UNITS[unit].map(([scale]) => scale);
  const scale = bigger.reduce((best, s) => (v >= s * 0.9995 ? s : best), first);
  return { n: Number((v / scale).toPrecision(4)), scale };
}

/** The numbers parts are sold in (the E12 series), for stepping from one to the next. */
const SERIES = [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];

/** The next value up (`by` 1) or down (-1) that's sold. */
export function nextValue(v: number, by: 1 | -1, unit: Unit): number {
  const [min, max] = VALUE_RANGE[unit];
  const from = Math.floor(Math.log10(v)) - 1;
  const all = [0, 1, 2].flatMap((d) => SERIES.map((n) => clean(n * 10 ** (from + d))));
  const next = by > 0 ? all.find((n) => n > v * 1.001) : all.reverse().find((n) => n < v * 0.999);
  return Math.min(max, Math.max(min, next ?? v));
}
