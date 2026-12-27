// The small pictures on the parts panel's tiles, 64 × 48, drawn flat in the bench's colours. Chips
// share one drawing, sized to their pin count and labelled with their number.

import { MODULE_PICTURES, type ModulePictureName } from './module-pictures';

const MONO = 'Atkinson Hyperlegible Mono,monospace';

const sq = (x: number, y: number, s = 1.1, c = '#5a5650'): string =>
  `<rect x="${(x - s / 2).toFixed(2)}" y="${(y - s / 2).toFixed(2)}" width="${s}" height="${s}" fill="${c}"/>`;

function board(x0: number, x1: number, rails: boolean): string {
  const top = rails ? 7 : 12;
  const bot = rails ? 41 : 36;
  let s = `<rect x="${x0}" y="${top}" width="${x1 - x0}" height="${bot - top}" rx="2" fill="#f8f6f0" stroke="#d4cfc3" stroke-width=".8"/>`;
  const cols: number[] = [];
  for (let x = x0 + 3; x <= x1 - 2.9; x += 2.2) cols.push(x);
  const rows = rails ? [18, 20, 22, 26, 28, 30] : [16, 18.2, 20.4, 27.6, 29.8, 32];
  s += `<rect x="${x0 + 1.5}" y="${rails ? 23.4 : 23}" width="${x1 - x0 - 3}" height="1.4" fill="#ebe7dc"/>`;
  rows.forEach((y) => cols.forEach((x) => (s += sq(x, y))));
  if (rails) {
    const ln = (y: number, c: string): string =>
      `<line x1="${x0 + 2.5}" x2="${x1 - 2.5}" y1="${y}" y2="${y}" stroke="${c}" stroke-width=".8"/>`;
    s += ln(9.4, '#e2362a') + ln(15, '#2a62d8') + ln(33, '#2a62d8') + ln(38.6, '#e2362a');
    [11.4, 13.2, 34.8, 36.6].forEach((y) =>
      cols.forEach((x, i) => {
        if (i % 6 !== 5) s += sq(x, y);
      }),
    );
  }
  return s;
}

type Symbol = 'nand' | 'nor' | 'and' | 'or' | 'xor' | 'not' | 'buffer' | 'amp';
/** Chips that are several of one thing, which their picture shows: easier to find than one number among forty. */
export const CHIP_SYMBOLS: Readonly<Record<string, Symbol>> = {
  '74LS00': 'nand',
  '74LS02': 'nor',
  '74LS04': 'not',
  '74LS14': 'not',
  CD40106: 'not',
  '74LS08': 'and',
  '74LS10': 'nand',
  '74LS11': 'and',
  '74LS27': 'nor',
  '74LS32': 'or',
  '74LS86': 'xor',
  '74LS125': 'buffer',
  LM358: 'amp',
  MCP6002: 'amp',
  TL072: 'amp',
  LM741: 'amp',
  LM393: 'amp',
  LM386: 'amp',
};

/** A gate's symbol, white on the chip, with its middle at x, 24 and its wires. */
function symbolPicture(kind: Symbol, x: number, inputs: number): string {
  const l = x - 7;
  const or = (at: number): string => `M${at} 18.5q6.5 0 11 5.5q-4.5 5.5 -11 5.5q3 -5.5 0 -11z`;
  const [body, tip] = {
    and: [`M${l} 18.5h5.5a5.5 5.5 0 0 1 0 11h-5.5z`, l + 11],
    nand: [`M${l} 18.5h5.5a5.5 5.5 0 0 1 0 11h-5.5z`, l + 11],
    or: [or(l), l + 11],
    nor: [or(l), l + 11],
    xor: [`${or(l + 1)}M${l - 1.4} 18.5q3 5.5 0 11`, l + 12],
    not: [`M${l} 18.5l10 5.5l-10 5.5z`, l + 10],
    buffer: [`M${l} 18.5l10 5.5l-10 5.5z`, l + 10],
    amp: [`M${l} 17l12 7l-12 7z`, l + 12],
  }[kind] as [string, number];
  const back = kind === 'or' || kind === 'nor' ? l + 1.2 : l;
  const rows = inputs === 3 ? [20.6, 24, 27.4] : inputs === 2 ? [21.3, 26.7] : [24];
  const bubble = kind === 'nand' || kind === 'nor' || kind === 'not';
  const from = bubble ? tip + 2.8 : tip;
  const wires = rows.map((y) => `M${l - 3.6} ${y}H${back}`).join('') + `M${from} 24h${(x + 11 - from).toFixed(1)}`;
  return (
    `<path d="${wires}${body}" fill="none" stroke="#e9e6df" stroke-width="1.2" stroke-linejoin="round"/>` +
    (bubble ? `<circle cx="${tip + 1.4}" cy="24" r="1.4" fill="none" stroke="#e9e6df" stroke-width="1.1"/>` : '')
  );
}

/** A DIP chip: its body, notch and legs, with what it is on top: a gate's symbol, or its number. */
export function chipPicture(label: string, pins: number): string {
  const n = pins / 2;
  const p = Math.min(5.2, 56 / n);
  const w = Math.max(n * p + 2, 28);
  const x = 32 - w / 2;
  const first = 32 - (p * (n - 1)) / 2;
  const legs = Math.min(1.9, p * 0.55);
  let s = '';
  for (let i = 0; i < n; i++) {
    const px = (first + p * i - legs / 2).toFixed(2);
    s += `<rect x="${px}" y="11.5" width="${legs}" height="4" fill="#b5b3ae"/><rect x="${px}" y="32.5" width="${legs}" height="4" fill="#b5b3ae"/>`;
  }
  s += `<rect x="${x}" y="14.5" width="${w}" height="19" rx="1.4" fill="#262422"/><path d="M${x} 21a3 3 0 0 1 0 6z" fill="#47443f"/>`;
  const symbol = CHIP_SYMBOLS[label];
  const middle = 32 + 1.5;
  if (symbol) {
    const three = label === '74LS10' || label === '74LS11' || label === '74LS27';
    return s + symbolPicture(symbol, middle, symbol === 'not' || symbol === 'buffer' ? 1 : three ? 3 : 2);
  }
  // As big as its number fits, a letter of this font being 0.6 of its size across.
  const size = Math.min(7.5, (w - 7) / (label.length * 0.6));
  return (
    s +
    `<text x="${middle}" y="${(24 + size * 0.34).toFixed(2)}" text-anchor="middle" font-family="${MONO}" font-size="${size.toFixed(2)}" fill="#e9e6df">${label}</text>`
  );
}

const leg = (x: number, y1: number, y2: number): string =>
  `<line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="#a5a29c" stroke-width="1.3" stroke-linecap="round"/>`;

const many = (n: number, f: (i: number) => string): string => Array.from({ length: n }, (_, i) => f(i)).join('');

export const PICTURES = {
  bb: board(2, 62, true),
  core: board(2, 62, false),
  half: board(13, 51, true),
  halfCore: board(13, 51, false),
  mini: board(17, 47, false),
  rail:
    `<rect x="3" y="17" width="58" height="14" rx="2" fill="#f8f6f0" stroke="#d4cfc3" stroke-width=".8"/><line x1="5.5" x2="58.5" y1="19.5" y2="19.5" stroke="#e2362a" stroke-width=".8"/><line x1="5.5" x2="58.5" y1="28.5" y2="28.5" stroke="#2a62d8" stroke-width=".8"/>` +
    many(24, (i) => (i % 6 !== 5 ? sq(6 + i * 2.2, 22.6) + sq(6 + i * 2.2, 25.4) : '')),
  pmod:
    `<rect x="9" y="9" width="46" height="30" rx="2" fill="#c8302a"/><rect x="11" y="13" width="12" height="11" rx="1" fill="#1d1c1a"/><circle cx="17" cy="18.5" r="2.4" fill="#47443f"/><rect x="11" y="28" width="8" height="5" rx=".8" fill="#c6c3bd"/><rect x="26" y="13" width="7" height="4" rx=".5" fill="#2a2826"/><rect x="27.5" y="13.8" width="2.5" height="2.4" fill="#ece9e3"/><circle cx="31" cy="30" r="3.2" fill="#2a2826"/><rect x="43" y="12" width="4" height="7" rx=".5" fill="#f0c419"/><rect x="43" y="29" width="4" height="7" rx=".5" fill="#f0c419"/>` +
    many(4, (i) => sq(50.5, 13 + i * 2, 1.2, '#e5c86b') + sq(50.5, 30 + i * 2, 1.2, '#e5c86b')),
  bench: `<rect x="7" y="7" width="50" height="8" rx="2.5" fill="#4a4e55"/><rect x="4" y="10" width="56" height="31" rx="3.5" fill="#dcdbd8" stroke="#b9b6b0" stroke-width=".8"/><rect x="8" y="14" width="48" height="10.5" rx="1.2" fill="#0b0c0d"/><text x="20.5" y="22" text-anchor="middle" font-family="${MONO}" font-size="7.5" fill="#8dff4a">5.00</text><text x="43.5" y="22" text-anchor="middle" font-family="${MONO}" font-size="7.5" fill="#ff4a3d">0.12</text><circle cx="13" cy="33" r="3.2" fill="#d22a35"/><circle cx="13" cy="33" r="1.5" fill="#f1f0ed"/><circle cx="22" cy="33" r="3.2" fill="#1b1c1f"/><circle cx="22" cy="33" r="1.5" fill="#f1f0ed"/><circle cx="38" cy="33" r="4.2" fill="#f1f0ed" stroke="#a9a69f" stroke-width=".7"/><line x1="38" y1="33" x2="38" y2="29.4" stroke="#4a4f59" stroke-width=".9"/><circle cx="50" cy="33" r="4.2" fill="#f1f0ed" stroke="#a9a69f" stroke-width=".7"/><line x1="50" y1="33" x2="50" y2="29.4" stroke="#4a4f59" stroke-width=".9"/>`,
  probe: `<path d="M14 33c-6 2-9 7-6 11" stroke="#262422" stroke-width="1.6" fill="none" stroke-linecap="round"/><g transform="rotate(-32 32 24)"><rect x="12" y="20" width="30" height="8" rx="3" fill="#2a2826"/><rect x="34" y="20" width="4" height="8" fill="#e2362a"/><rect x="42" y="21.5" width="6" height="5" rx="1" fill="#47443f"/><line x1="48" y1="24" x2="58" y2="24" stroke="#bab7b1" stroke-width="1.6" stroke-linecap="round"/><rect x="16" y="22.5" width="12" height="3" rx="1.5" fill="#47443f"/></g>`,
  meter: `<rect x="18" y="3" width="28" height="42" rx="4" fill="#f0c419" stroke="#c99a12" stroke-width=".8"/><rect x="21.5" y="7" width="21" height="10" rx="1" fill="#cbd3c0" stroke="#3b3935" stroke-width=".7"/><text x="32" y="14.6" text-anchor="middle" font-family="${MONO}" font-size="6.5" fill="#1d1c1a">4.98</text><circle cx="32" cy="28.5" r="7.5" fill="#2a2826"/><line x1="32" y1="28.5" x2="36" y2="23.5" stroke="#ece9e3" stroke-width="1.4" stroke-linecap="round"/><circle cx="25" cy="40.5" r="1.8" fill="#d8352b"/><circle cx="32" cy="40.5" r="1.8" fill="#1d1c1a"/><circle cx="39" cy="40.5" r="1.8" fill="#d8352b"/>`,
  scope: `<rect x="6" y="4" width="52" height="8" rx="2.5" fill="#4a4e55"/><rect x="3" y="7" width="58" height="36" rx="3.5" fill="#dcdbd8" stroke="#b9b6b0" stroke-width=".8"/><rect x="6" y="10" width="35" height="24" rx="1.4" fill="#0b0c0d"/><path d="M8.5 20h4.5v-6h6v6h6v-6h6v6h6v-6h1.5" stroke="#f4ef3a" stroke-width="1.1" fill="none"/><path d="M8.5 29l5-3 7 3 7-3 7 3 4-1.7" stroke="#f468e4" stroke-width="1.1" fill="none"/><rect x="8.0" y="37" width="4.6" height="2.2" rx="1" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".5"/><rect x="14.4" y="37" width="4.6" height="2.2" rx="1" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".5"/><rect x="20.8" y="37" width="4.6" height="2.2" rx="1" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".5"/><rect x="27.2" y="37" width="4.6" height="2.2" rx="1" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".5"/><rect x="33.6" y="37" width="4.6" height="2.2" rx="1" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".5"/><rect x="43.5" y="10" width="6.5" height="3.4" rx="1.4" fill="#7dea5a"/><rect x="52" y="10" width="6.5" height="3.4" rx="1.4" fill="#1f6fce"/><path d="M47 20v9" stroke="#e7dd21" stroke-width="1.6"/><path d="M55.5 20v9" stroke="#f397c5" stroke-width="1.6"/><circle cx="47" cy="20" r="3" fill="#f1f0ed" stroke="#a9a69f" stroke-width=".7"/><line x1="47" y1="20" x2="47" y2="17.6" stroke="#4a4f59" stroke-width=".9"/><circle cx="55.5" cy="20" r="3" fill="#f1f0ed" stroke="#a9a69f" stroke-width=".7"/><line x1="55.5" y1="20" x2="55.5" y2="17.6" stroke="#4a4f59" stroke-width=".9"/><circle cx="47" cy="29" r="2.3" fill="#f1f0ed" stroke="#a9a69f" stroke-width=".7"/><line x1="47" y1="29" x2="47" y2="27.3" stroke="#4a4f59" stroke-width=".9"/><circle cx="55.5" cy="29" r="2.3" fill="#f1f0ed" stroke="#a9a69f" stroke-width=".7"/><line x1="55.5" y1="29" x2="55.5" y2="27.3" stroke="#4a4f59" stroke-width=".9"/><circle cx="47" cy="37.5" r="2" fill="#9b9ea3"/><circle cx="47" cy="37.5" r=".8" fill="#2b2e35"/><circle cx="55.5" cy="37.5" r="2" fill="#9b9ea3"/><circle cx="55.5" cy="37.5" r=".8" fill="#2b2e35"/>`,
  scope4: `<rect x="6" y="4" width="52" height="8" rx="2.5" fill="#4a4e55"/><rect x="3" y="7" width="58" height="36" rx="3.5" fill="#dcdbd8" stroke="#b9b6b0" stroke-width=".8"/><rect x="6" y="10" width="35" height="24" rx="1.4" fill="#0b0c0d"/><path d="M8.5 16h4v-3.6h5v3.6h5v-3.6h5v3.6h5v-3.6h5v3.6h1" stroke="#f4ef3a" stroke-width="1" fill="none"/><path d="M8.5 20.5l4-2.4 5 2.4 5-2.4 5 2.4 5-2.4 5 2.4 1-.5" stroke="#f468e4" stroke-width="1" fill="none"/><path d="M8.5 25c2.4-4 4.8-4 7.2 0s4.8 4 7.2 0 4.8-4 7.2 0 4.8 4 8.4-.6" stroke="#6a9dff" stroke-width="1" fill="none"/><path d="M8.5 31.5h7v-3h10v3h7v-3h6" stroke="#43dd8c" stroke-width="1" fill="none"/><rect x="8.0" y="37" width="4.6" height="2.2" rx="1" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".5"/><rect x="14.4" y="37" width="4.6" height="2.2" rx="1" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".5"/><rect x="20.8" y="37" width="4.6" height="2.2" rx="1" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".5"/><rect x="27.2" y="37" width="4.6" height="2.2" rx="1" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".5"/><rect x="33.6" y="37" width="4.6" height="2.2" rx="1" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".5"/><rect x="43.5" y="10" width="6.5" height="3.4" rx="1.4" fill="#7dea5a"/><rect x="52" y="10" width="6.5" height="3.4" rx="1.4" fill="#1f6fce"/><rect x="43.4" y="16.4" width="3.8" height="2.6" rx="1.3" fill="#e7dd21"/><rect x="43.4" y="20.6" width="3.8" height="2.6" rx="1.3" fill="#f397c5"/><rect x="43.4" y="24.8" width="3.8" height="2.6" rx="1.3" fill="#6dbfea"/><rect x="43.4" y="29" width="3.8" height="2.6" rx="1.3" fill="#86d69b"/><circle cx="51.2" cy="19.4" r="2.6" fill="#f1f0ed" stroke="#a9a69f" stroke-width=".7"/><line x1="51.2" y1="19.4" x2="51.2" y2="17.3" stroke="#4a4f59" stroke-width=".9"/><circle cx="57" cy="19.4" r="2.6" fill="#f1f0ed" stroke="#a9a69f" stroke-width=".7"/><line x1="57" y1="19.4" x2="57" y2="17.3" stroke="#4a4f59" stroke-width=".9"/><circle cx="51.2" cy="28.4" r="2" fill="#f1f0ed" stroke="#a9a69f" stroke-width=".7"/><line x1="51.2" y1="28.4" x2="51.2" y2="26.8" stroke="#4a4f59" stroke-width=".9"/><circle cx="57" cy="28.4" r="2" fill="#f1f0ed" stroke="#a9a69f" stroke-width=".7"/><line x1="57" y1="28.4" x2="57" y2="26.8" stroke="#4a4f59" stroke-width=".9"/><rect x="41.8" y="33.4" width="3.6" height=".9" fill="#e7dd21"/><circle cx="43.6" cy="37.5" r="1.9" fill="#9b9ea3"/><circle cx="43.6" cy="37.5" r=".8" fill="#2b2e35"/><rect x="46.5" y="33.4" width="3.6" height=".9" fill="#f397c5"/><circle cx="48.3" cy="37.5" r="1.9" fill="#9b9ea3"/><circle cx="48.3" cy="37.5" r=".8" fill="#2b2e35"/><rect x="51.2" y="33.4" width="3.6" height=".9" fill="#6dbfea"/><circle cx="53" cy="37.5" r="1.9" fill="#9b9ea3"/><circle cx="53" cy="37.5" r=".8" fill="#2b2e35"/><rect x="55.9" y="33.4" width="3.6" height=".9" fill="#86d69b"/><circle cx="57.7" cy="37.5" r="1.9" fill="#9b9ea3"/><circle cx="57.7" cy="37.5" r=".8" fill="#2b2e35"/>`,
  generator: `<rect x="7" y="7" width="50" height="8" rx="2.5" fill="#4a4e55"/><rect x="4" y="10" width="56" height="31" rx="3.5" fill="#dcdbd8" stroke="#b9b6b0" stroke-width=".8"/><rect x="8" y="14" width="36" height="10.5" rx="1.2" fill="#0b0c0d"/><path d="M10.5 19.2c1.6-5 3.2-5 4.8 0s3.2 5 4.8 0" stroke="#ffc53d" stroke-width="1.2" fill="none" stroke-linecap="round"/><text x="33" y="22" text-anchor="middle" font-family="${MONO}" font-size="7" fill="#8dff4a">1.00</text><rect x="47" y="16" width="4" height="3" rx="1" fill="#f1f0ed"/><rect x="53" y="16" width="4" height="3" rx="1" fill="#7dea5a"/><circle cx="13" cy="33" r="3.6" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".6"/><circle cx="23" cy="33" r="3.6" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".6"/><circle cx="33" cy="33" r="3.6" fill="#f1f0ed" stroke="#b9b6b0" stroke-width=".6"/><circle cx="45" cy="33" r="3" fill="#1b1c1f"/><circle cx="54" cy="33" r="3" fill="#d22a35"/>`,
  res: `<line x1="4" y1="24" x2="60" y2="24" stroke="#a5a29c" stroke-width="1.4" stroke-linecap="round"/><rect x="19" y="18.5" width="26" height="11" rx="5.5" fill="#dcc39a"/><rect x="24" y="18.5" width="2.6" height="11" fill="#e07b2a"/><rect x="29" y="18.5" width="2.6" height="11" fill="#e07b2a"/><rect x="34" y="18.5" width="2.6" height="11" fill="#7a4a1e"/><rect x="39.5" y="18.5" width="2.6" height="11" fill="#c9a227"/>`,
  led:
    leg(28.5, 30, 45) +
    leg(35.5, 30, 42) +
    `<rect x="22.5" y="28" width="19" height="3" rx="1" fill="#c42b21"/><path d="M24 29V18a8 8 0 0 1 16 0v11z" fill="#e2362a"/><path d="M27 18a5 5 0 0 1 4-4.6" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".55"/>`,
  cer:
    leg(29, 24, 45) +
    leg(35, 24, 45) +
    `<ellipse cx="32" cy="19" rx="9.5" ry="9" fill="#e59a3c"/><ellipse cx="29" cy="16" rx="3" ry="2" fill="#fff" opacity=".35"/>`,
  elec:
    leg(29, 32, 45) +
    leg(35, 32, 42) +
    `<rect x="23" y="5" width="18" height="28" rx="3" fill="#25305c"/><rect x="34" y="5" width="4.5" height="28" fill="#a9b4d6"/>`,
  coil:
    leg(29, 32, 45) +
    leg(35, 32, 42) +
    `<rect x="23.5" y="9" width="17" height="21" fill="#b8622b"/>${[11.5, 14.5, 17.5, 20.5, 23.5, 26.5]
      .map((y) => `<line x1="23.5" y1="${y}" x2="40.5" y2="${y}" stroke="#8a431a" stroke-width=".9"/>`)
      .join(
        '',
      )}<rect x="20" y="5" width="24" height="5" rx="1.5" fill="#3a3937"/><rect x="20" y="29" width="24" height="5" rx="1.5" fill="#2a2928"/>`,
  diode: `<line x1="4" y1="24" x2="60" y2="24" stroke="#a5a29c" stroke-width="1.4" stroke-linecap="round"/><rect x="21" y="19.5" width="22" height="9" rx="1.5" fill="#1d1c1a"/><rect x="36.5" y="19.5" width="3" height="9" fill="#c9c5bd"/>`,
  npn:
    leg(26, 30, 45) +
    leg(32, 30, 45) +
    leg(38, 30, 45) +
    `<path d="M22 13h20v11a10 7 0 0 1-20 0z" fill="#262422"/><text x="32" y="22" text-anchor="middle" font-family="${MONO}" font-size="4" fill="#c2bfb9">NPN</text>`,
  pnp:
    leg(26, 30, 45) +
    leg(32, 30, 45) +
    leg(38, 30, 45) +
    `<path d="M22 13h20v11a10 7 0 0 1-20 0z" fill="#262422"/><text x="32" y="22" text-anchor="middle" font-family="${MONO}" font-size="4" fill="#c2bfb9">PNP</text>`,
  pot:
    leg(25, 34, 45) +
    leg(32, 34, 45) +
    leg(39, 34, 45) +
    `<rect x="18" y="9" width="28" height="26" rx="2" fill="#2f5fb3"/><circle cx="32" cy="22" r="8" fill="#f2f1ee" stroke="#d2cec6"/><line x1="32" y1="22" x2="32" y2="15.5" stroke="#5a5650" stroke-width="1.8" stroke-linecap="round"/>`,
  // A SIP resistor network: a dipped body with the pin 1 dot, and its nine legs in a row.
  network:
    many(9, (i) => leg(16 + i * 4, 29, 42)) +
    `<rect x="12.5" y="15" width="39" height="16" rx="4" fill="#2a2826"/><circle cx="17.5" cy="23" r="1.3" fill="#e8e5df"/><text x="34.5" y="24.8" text-anchor="middle" font-family="${MONO}" font-size="4.4" fill="#d6d3cd">A102J</text>`,
  push:
    `<rect x="20" y="12" width="24" height="24" rx="2" fill="#2a2826"/><circle cx="32" cy="24" r="6.5" fill="#151413" stroke="#47443f"/>` +
    leg(21, 36, 44) +
    leg(43, 36, 44),
  slide:
    leg(25, 29, 42) +
    leg(32, 29, 42) +
    leg(39, 29, 42) +
    `<rect x="14" y="16" width="36" height="14" rx="2" fill="#2a2826"/><rect x="19" y="19" width="11" height="8" rx="1" fill="#efede8"/>`,
  // A latching push switch from above: white body on a black base, its square blue plunger in the middle.
  latch: `<rect x="18" y="10" width="28" height="28" rx="1.5" fill="#2a2826"/><rect x="20" y="12" width="24" height="24" rx="1" fill="#efede8"/><rect x="27" y="19" width="10" height="10" rx="1" fill="#2f6fd6"/>`,
  dip:
    `<rect x="10" y="12" width="44" height="24" rx="1.5" fill="#d33b30"/>` +
    many(
      4,
      (i) =>
        `<rect x="${14.5 + i * 10}" y="16" width="5" height="16" rx=".8" fill="#fff"/><rect x="${14.5 + i * 10}" y="${i % 2 ? 16 : 25}" width="5" height="7" rx=".8" fill="#2a2826"/>`,
    ),
  seg7: (() => {
    const c = '#e2362a';
    const o = '#3a2422';
    const segs: [number, number, number, number, string][] = [
      [26, 10, 12, 2.6, c],
      [37, 12, 2.6, 10, c],
      [37, 25, 2.6, 10, o],
      [26, 35, 12, 2.6, c],
      [24.4, 25, 2.6, 10, c],
      [24.4, 12, 2.6, 10, o],
      [26, 22.7, 12, 2.6, c],
    ];
    return (
      `<rect x="18" y="5" width="28" height="38" rx="1.5" fill="#201f1d"/>` +
      segs
        .map(([x, y, w, h, f]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" fill="${f}"/>`)
        .join('') +
      `<circle cx="42" cy="37" r="1.4" fill="${o}"/>`
    );
  })(),
  // A 10-segment bar graph: a long, low block with ten bars side by side, six lit.
  bar:
    `<rect x="8" y="14" width="48" height="20" rx="1.2" fill="#262422"/>` +
    many(
      10,
      (i) =>
        `<rect x="${11.4 + i * 4.3}" y="17" width="2.6" height="14" rx=".4" fill="${i < 6 ? '#e2362a' : '#4a2c28'}"/>`,
    ),
  // A 16 × 2 character LCD: the green board with its mounting holes and 16-pin header, the black
  // frame, and the screen's character cells with two words in them.
  lcd: (() => {
    const cell = (col: number, row: number): [number, number] => [10.2 + col * 2.75, 17.6 + row * 7.6];
    let s =
      `<rect x="3" y="7" width="58" height="34" rx="1.5" fill="#2f7a3c"/>` +
      [5.4, 58.6]
        .map((x) => [9.4, 38.6].map((y) => `<circle cx="${x}" cy="${y}" r="1.2" fill="#e9e7e1"/>`).join(''))
        .join('') +
      many(16, (i) => sq(9 + i * 2.2, 9.6, 1.2, '#e5c86b')) +
      `<rect x="7" y="13" width="50" height="24" rx="1" fill="#1d1f1c"/><rect x="9" y="15.5" width="46" height="19" fill="#9fc36a"/>`;
    for (let row = 0; row < 2; row++)
      for (let col = 0; col < 16; col++) {
        const [x, y] = cell(col, row);
        s += `<rect x="${x.toFixed(2)}" y="${y}" width="2.3" height="6" fill="#93b85d"/>`;
      }
    const text = (row: number, t: string): string =>
      [...t]
        .map((ch, col) => {
          const [x, y] = cell(col, row);
          return `<text x="${(x + 1.15).toFixed(2)}" y="${y + 4.4}" text-anchor="middle" font-family="${MONO}" font-size="4" font-weight="500" fill="#24331a">${ch}</text>`;
        })
        .join('');
    return s + text(0, 'Hello,') + text(1, 'world');
  })(),
  // An Arduino Uno: its USB socket and jack at the left, its headers along both sides and the chip in its socket.
  uno:
    `<path d="M8.2 2.7H59l1 1v9.2l2 2v26.4l-2 2v2.1H8.2a1 1 0 0 1-1-1V3.7a1 1 0 0 1 1-1z" fill="#137586"/>` +
    `<rect x="2" y="10.2" width="12.8" height="9.6" rx=".8" fill="#c6c3bd" stroke="#9c988f" stroke-width=".5"/><rect x="5.8" y="35" width="11.5" height="7.4" rx=".8" fill="#1d1c1a"/>` +
    `<rect x="10.2" y="4.8" width="4.4" height="4.4" rx=".5" fill="#c6c3bd"/><circle cx="12.4" cy="7" r="1.3" fill="#c0392b"/><rect x="17.8" y="22.6" width="9" height="3.8" rx="1.9" fill="#c6c3bd"/>` +
    `<path d="M21.2 3.7h20.4v2.2H21.2zM42.7 3.7h16.4v2.2H42.7zM28.4 42.2h16.4v2.2H28.4zM46.7 42.2h12.4v2.2H46.7z" fill="#1d1c1a"/>` +
    many(10, (i) => sq(21.8 + i * 2.03, 4.35, 0.9, '#8d8f94')) +
    many(8, (i) => sq(43.3 + i * 2.03, 4.35, 0.9, '#8d8f94') + sq(29 + i * 2.03, 42.85, 0.9, '#8d8f94')) +
    many(6, (i) => sq(47.3 + i * 2.03, 42.85, 0.9, '#8d8f94')) +
    `<rect x="30.2" y="28.3" width="28.4" height="7.8" rx=".6" fill="#262422"/><circle cx="56.2" cy="32.2" r=".9" fill="#5c5a55"/>`,
  nano:
    `<rect x="4" y="13" width="54" height="22" rx="1" fill="#0a675c"/><rect x="51" y="19.2" width="10.5" height="9.6" rx=".9" fill="#c9ccd0" stroke="#8d9197" stroke-width=".5"/><rect x="36" y="20.5" width="7" height="7" rx=".5" fill="#1d1e21" transform="rotate(45 39.5 24)"/><rect x="24.5" y="20.8" width="4" height="6.4" rx=".4" fill="#c9ccd0"/><circle cx="26.5" cy="24" r="1.2" fill="#efede4"/><rect x="4.4" y="19.2" width="6.4" height="9.6" rx=".5" fill="#1d1e21"/>` +
    many(3, (i) => sq(5.5, 20.3 + i * 3.1, 1.2, '#c9ccd0') + sq(8.5, 20.3 + i * 3.1, 1.2, '#c9ccd0')) +
    many(
      4,
      (i) =>
        `<rect x="17.5" y="${17.7 + i * 3.6}" width="3" height="1.7" fill="${['#e8c23c', '#59c46a', '#d8574a', '#59c46a'][i]}"/>`,
    ) +
    many(15, (i) => sq(7.7 + i * 3.2, 14.3, 1.5, '#cfd2d7') + sq(7.7 + i * 3.2, 32.2, 1.5, '#cfd2d7')),
  // A Raspberry Pi Pico: the green board, its USB socket at the left and two rows of 20 gold pads out to its edges.
  pico:
    `<rect x="4" y="13" width="56" height="23" rx=".8" fill="#137a45"/><rect x="2.4" y="20.4" width="6.2" height="8.2" rx=".7" fill="#c9ccd0" stroke="#8d9197" stroke-width=".5"/><rect x="28.5" y="20.6" width="7.8" height="7.8" rx=".5" fill="#1d1e21"/><rect x="14.6" y="25" width="4.8" height="3.6" rx=".4" fill="#c9ccd0"/><rect x="15.5" y="25.8" width="3" height="2" rx="1" fill="#efede4"/><rect x="22.6" y="25.8" width="3" height="2.4" fill="#1d1e21"/><rect x="14.8" y="20.6" width="2.8" height="2.8" fill="#1d1e21"/><rect x="40" y="25.4" width="2.6" height="3.4" fill="#d5c48a"/>` +
    many(3, (i) => `<rect x="57.4" y="${20.8 + i * 2.8}" width="2.6" height="1.7" fill="#d9b04c"/>`) +
    many(
      20,
      (i) => `<path d="M${5.1 + i * 2.75} 13h1.6v2.6h-1.6zM${5.1 + i * 2.75} 33.4h1.6V36h-1.6z" fill="#d9b04c"/>`,
    ),
  // An ESP32 board: black, its radio module with the aerial at the left, its USB socket at the right.
  esp32:
    `<rect x="4" y="11" width="56" height="26" rx="1.5" fill="#26282b"/><rect x="4.5" y="14.5" width="29" height="19" rx=".6" fill="#121315"/>` +
    `<path d="M9.8 17H6.2v3h2.6v3H6.2v3h2.6v3H6.2v2.4h3.6" fill="none" stroke="#d8b45a" stroke-width=".9"/>` +
    `<rect x="11.5" y="16" width="20.5" height="16" rx=".9" fill="#c9ccd0" stroke="#8d9197" stroke-width=".5"/>` +
    `<rect x="54.5" y="20" width="7.5" height="8" rx="1" fill="#c6c3bd" stroke="#9c988f" stroke-width=".5"/><rect x="44.5" y="21" width="6" height="6" rx=".5" fill="#121315"/>` +
    sq(39.5, 16.5, 1.9, '#d8362c') +
    sq(43.5, 16.5, 1.9, '#3f8cff') +
    many(19, (i) => sq(5.6 + i * 2.83, 12.3, 1.2, '#e5c86b') + sq(5.6 + i * 2.83, 34.5, 1.2, '#e5c86b')),
  // A 1.8" TFT module as it lies on its side: a blue board, its 8 pins down the right edge, the screen in a white frame
  // and its film coming out at the left.
  tft:
    `<path d="M4 8h56l1 1v30l-1 1H4l-1-1V9z" fill="#155a9a"/><rect x="8" y="8.8" width="47" height="30.4" rx=".6" fill="#e6e4de"/><rect x="8.8" y="9.8" width="45" height="28.4" fill="#141517"/><rect x="8" y="14.5" width="4" height="19" fill="#b9731f"/><rect x="15.5" y="11" width="36.5" height="26" fill="#1c2f66"/><path d="M19 33.5v-6h5v6zM27 33.5v-11h5v11zM35 33.5v-15h5v15zM43 33.5v-19h5v19z" fill="#5fc6a4"/>` +
    many(8, (i) => sq(57.2, 13.2 + i * 2.9, 1.5, '#cfd2d7')) +
    [5.6, 58]
      .map((x) => [10.4, 37.6].map((y) => `<circle cx="${x}" cy="${y}" r="1.1" fill="#fff"/>`).join(''))
      .join(''),
  // An I2S amplifier: a small blue board on 7 pins, with a screw terminal its speaker is wired to.
  amp:
    `<circle cx="45.5" cy="24" r="16" fill="#aeb2b7"/><circle cx="45.5" cy="24" r="14.6" fill="#232426"/><circle cx="45.5" cy="24" r="11.4" fill="#3a3b3f"/><circle cx="45.5" cy="24" r="5" fill="#232426"/>` +
    `<path d="M24 21.8H31M24 26.2H31" stroke-width="1.5" stroke="#2a2c30" fill="none"/><path d="M24 21.8H31" stroke-width="1.5" stroke="#d3343f"/>` +
    `<rect x="2.5" y="13" width="23" height="22" rx="2.6" fill="#155a9a"/><rect x="18.5" y="19.4" width="7.6" height="9.2" rx=".5" fill="#2f7ccb"/><circle cx="22" cy="21.8" r="1.5" fill="#cfd2d7"/><circle cx="22" cy="26.2" r="1.5" fill="#cfd2d7"/><rect x="9.6" y="22" width="4" height="4" rx=".3" fill="#1d1e21"/><circle cx="22.4" cy="16.2" r="1.7" fill="#e5d6a6"/><circle cx="22.4" cy="31.8" r="1.7" fill="#e5d6a6"/><circle cx="22.4" cy="16.2" r="1" fill="#fff"/><circle cx="22.4" cy="31.8" r="1" fill="#fff"/>` +
    many(7, (i) => sq(4.4, 14.6 + i * 2.8, 1.5, '#e5d6a6')) +
    many(2, (i) => sq(15.4, 18.6 + i * 8.8, 1.9, '#cfc9ba')),
} as const;

export type PictureName = keyof typeof PICTURES;

/** What a tile shows: one of the drawings, a chip by its label and pin count, or a module by its id. */
export type TilePicture = PictureName | { chip: string; pins: number } | { module: ModulePictureName };

/** A tile's picture as SVG markup. */
export function pictureSVG(pic: TilePicture): string {
  const body =
    typeof pic === 'string'
      ? PICTURES[pic]
      : 'module' in pic
        ? MODULE_PICTURES[pic.module]
        : chipPicture(pic.chip, pic.pins);
  return `<svg viewBox="0 0 64 48" aria-hidden="true">${body}</svg>`;
}
