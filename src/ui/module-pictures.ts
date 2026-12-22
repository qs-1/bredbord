// The small pictures of modules on their tiles, 64 × 48, by the part's id: a board seen from above with its
// header along the top, drawn as pictures.ts draws the rest.

const many = (n: number, f: (i: number) => string): string => Array.from({ length: n }, (_, i) => f(i)).join('');

const rect = (x: number, y: number, w: number, h: number, fill: string, rx = 0): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${rx ? ` rx="${rx}"` : ''}/>`;

/** A board with a row of `pins` header pins along its top edge. */
const board = (x: number, y: number, w: number, h: number, fill: string, pins: number, pitch = 4): string =>
  rect(x, y, w, h, fill, 1.5) +
  many(
    pins,
    (i) =>
      `<circle cx="${(x + w / 2 + (i - (pins - 1) / 2) * pitch).toFixed(2)}" cy="${y + 3.2}" r="1.25" fill="#d9dbdf"/>`,
  );

const hole = (x: number, y: number): string =>
  `<circle cx="${x}" cy="${y}" r="1.5" fill="#f8f6f0" stroke="#c9ccd1" stroke-width=".7"/>`;

const DRAWN = {
  'oled-ssd1306':
    board(11, 3, 42, 42, '#1f4c86', 4) +
    [hole(14, 6), hole(50, 6), hole(14, 42), hole(50, 42)].join('') +
    rect(12, 9.5, 40, 29, '#0a0b10', 0.8) +
    rect(24, 38.5, 16, 5.5, '#b06a1e') +
    `<path d="M17 28v-4h3v4zM22 28v-8h3v8zM27 28v-11h3v11zM32 28v-6h3v6zM37 28v-9h3v9zM42 28v-3h3v3z" fill="#d6ecff"/>` +
    rect(17, 14, 11, 1.6, '#d6ecff'),
} as const;

export const MODULE_PICTURES: Readonly<Record<string, string>> = DRAWN;

export type ModulePictureName = keyof typeof DRAWN;
