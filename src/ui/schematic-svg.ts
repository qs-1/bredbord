// A schematic sheet as SVG markup: what the Schematic view shows, built as a string so it can be
// made anywhere (the page, a test). Marks carry their net and part, for pointing at them.
//
// The workbench's look (docs/DESIGN.md): ivory paper with the desk's faint square grid, symbols in
// ink, words in the warm greys, Atkinson Hyperlegible (mono for reference names and chip labels).
// The one colour is the circuit's own: wires in the blue of the wire colours, LEDs' light in theirs.

import type { PathCmd, Prim } from '../engine/schematic/draw';
import { SHEET_H, SHEET_W, type Sheet } from '../engine/schematic/schematic';
import { splitBars } from '../engine/schematic/text';
import { BLUE, INK, RED, SILK } from './px';

export const SCH_COLORS = {
  paper: '#fbfaf7',
  grid: 'rgba(31,29,26,0.05)',
  ink: INK,
  wire: BLUE,
  text: '#57524a',
  muted: '#7b756b',
  tag: '#f0eee9',
  line: '#d4d0c8',
} as const;

const C = SCH_COLORS;

export const FONT = "'Atkinson Hyperlegible Next', system-ui, sans-serif";
export const MONO = "'Atkinson Hyperlegible Mono', ui-monospace, monospace";

const n = (v: number): string => String(Math.round(v * 100) / 100);

export function pathData(d: readonly PathCmd[]): string {
  return d
    .map((c) =>
      c[0] === 'Z'
        ? 'Z'
        : c[0] +
          c
            .slice(1)
            .map((v) => n(v as number))
            .join(' '),
    )
    .join('');
}

/** Safe in text and between double quotes: a part's id is whatever the file somebody shared says it is. */
const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Text with its barred characters in overlined spans. */
function textBody(s: string): string {
  const { text, barred } = splitBars(s);
  if (!barred.some(Boolean)) return esc(text);
  let out = '';
  let i = 0;
  const chars = [...text];
  while (i < chars.length) {
    const on = barred[i];
    let j = i;
    while (j < chars.length && barred[j] === on) j++;
    const run = esc(chars.slice(i, j).join(''));
    out += on ? `<tspan text-decoration="overline">${run}</tspan>` : run;
    i = j;
  }
  return out;
}

/** Stroke colour and width per ink; a filled mark's fill is its stroke colour (flags: the tag grey). */
export const STROKE: Record<string, [string, number]> = {
  sym: [C.ink, 1.25],
  fill: [C.ink, 1],
  wire: [C.wire, 1.15],
  dot: [C.wire, 1],
  power: [C.ink, 1.15],
  flag: [C.line, 0.8],
  frame: [C.line, 1],
  thin: [C.line, 0.8],
};

export const TEXT_FILL: Record<string, string> = {
  ref: C.ink,
  value: C.muted,
  pin: C.text,
  net: C.wire,
  power: C.ink,
  frame: C.muted,
  title: C.ink,
  sheets: C.muted,
};

function attrs(p: { net?: number; part?: string }): string {
  let a = '';
  if (p.net !== undefined) a += ` data-net="${p.net}"`;
  if (p.part !== undefined) a += ` data-part="${esc(p.part)}"`;
  return a;
}

/** The logo's pixels as rectangles: rails red and blue, letters in ink. */
function logoSvg(x: number, y: number, px: number): string {
  let s = `<g shape-rendering="crispEdges"><rect x="${n(x)}" y="${n(y)}" width="${n(45 * px)}" height="${n(px)}" fill="${RED}"/>`;
  s += `<rect x="${n(x)}" y="${n(y + 10 * px)}" width="${n(45 * px)}" height="${n(px)}" fill="${BLUE}"/>`;
  SILK.forEach((row, r) => {
    for (const m of row.matchAll(/#+/g)) {
      s += `<rect x="${n(x + m.index! * px)}" y="${n(y + (r + 3) * px)}" width="${n(m[0].length * px)}" height="${n(px)}" fill="${INK}"/>`;
    }
  });
  return `${s}</g>`;
}

export function primSvg(p: Prim): string {
  if (p.k === 'logo') return logoSvg(p.x, p.y, p.px);
  if (p.k === 'text') {
    const fill = TEXT_FILL[p.ink];
    const weight = p.ink === 'ref' || p.ink === 'title' ? ' font-weight="500"' : '';
    const font = p.mono ? ` font-family="${MONO}"` : '';
    const rot = p.up ? ` transform="rotate(-90 ${n(p.x)} ${n(p.y)})"` : '';
    return `<text class="t-${p.ink}" x="${n(p.x)}" y="${n(p.y)}" font-size="${n(p.size)}" text-anchor="${p.anchor}" fill="${fill}"${font}${weight}${rot}${attrs(p)}>${textBody(p.s)}</text>`;
  }
  const [stroke0, width] = STROKE[p.ink];
  const stroke = p.color ?? stroke0;
  const fill = p.fill ? (p.ink === 'flag' ? C.tag : stroke) : 'none';
  if (p.k === 'circle') {
    return `<circle class="m-${p.ink}" cx="${n(p.x)}" cy="${n(p.y)}" r="${n(p.r)}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"${attrs(p)}/>`;
  }
  const dash = p.dash ? ' stroke-dasharray="3 2.5"' : '';
  const w = p.fill && p.ink !== 'flag' ? 0.6 : width;
  const path = `<path class="m-${p.ink}" d="${pathData(p.d)}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"${dash}${attrs(p)}/>`;
  // A wire is thin to point at: a wider, unseen stroke along it catches the pointer.
  if (p.ink === 'wire' && p.net !== undefined)
    return `${path}<path class="hit" d="${pathData(p.d)}" fill="none" stroke="transparent" stroke-width="8"${attrs(p)}/>`;
  return path;
}

/** A whole sheet as an SVG document; `grid` draws the desk's faint squares behind it. */
export function sheetSvg(sheet: Sheet, grid = true): string {
  const squares = grid
    ? `<defs><pattern id="sch-grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="${C.grid}" stroke-width="0.6"/></pattern></defs>` +
      `<rect x="25" y="25" width="${SHEET_W - 50}" height="${SHEET_H - 50}" rx="10" fill="url(#sch-grid)"/>`
    : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET_W} ${SHEET_H}" ` +
    `font-family="${FONT}" stroke-linecap="round" stroke-linejoin="round">` +
    `<rect width="${SHEET_W}" height="${SHEET_H}" fill="${C.paper}"/>` +
    squares +
    sheet.prims.map(primSvg).join('') +
    '</svg>'
  );
}
