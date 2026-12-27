// What's inside each chip, drawn in the outline of its card's pin list and wired to its pins: a decoder's one
// low output, a counter's cells, a timer's two comparators. The plain gates are in gates.ts; these are the rest.
//
// All in the frame gates.ts draws in: rows of pins 22 px apart, the first at 12.5, and 93 px across for a chip.

import type { TransistorDef } from '../engine/parts';
import { GATES_WIDTH as W, type BlockLayout } from './gates';

/** The middle of a row of pins, counted from 1 at the top. */
const Y = (row: number): number => 12.5 + 22 * (row - 1);
const rect = (x0: number, y0: number, x1: number, y1: number): string => `M${x0} ${y0}H${x1}V${y1}H${x0}Z`;
const down = (x: number, y: number): string => `M${x - 3} ${y - 3.5}L${x} ${y}L${x + 3} ${y - 3.5}`;
const up = (x: number, y: number): string => `M${x - 3} ${y + 3.5}L${x} ${y}L${x + 3} ${y + 3.5}`;
const toRight = (x: number, y: number): string => `M${x - 3.5} ${y - 3}L${x} ${y}L${x - 3.5} ${y + 3}`;

/** Several drawings as one. */
function together(...all: readonly BlockLayout[]): BlockLayout {
  const text = (key: 'leads' | 'walls' | 'marks'): string => all.map((l) => l[key] ?? '').join('');
  const width = all.find((l) => l.width)?.width;
  return {
    leads: text('leads'),
    bodies: all.flatMap((l) => l.bodies),
    walls: text('walls'),
    marks: text('marks'),
    bubbles: all.flatMap((l) => l.bubbles ?? []),
    dots: all.flatMap((l) => l.dots ?? []),
    labels: all.flatMap((l) => l.labels ?? []),
    ...(width === undefined ? {} : { width }),
  };
}

/** A drawing moved `rows` rows down, and turned over to the other side of the chip if `flip`. */
function moved(l: BlockLayout, rows: number, flip = false): BlockLayout {
  const dy = 22 * rows;
  const X = (x: number): number => (flip ? W - x : x);
  const path = (d: string): string =>
    d.replace(/([MLHVAZ])([^MLHVAZ]*)/g, (_, c: string, rest: string) => {
      const n = (rest.match(/-?[\d.]+/g) ?? []).map(Number);
      if (c === 'H') return `H${X(n[0])}`;
      if (c === 'V') return `V${n[0] + dy}`;
      if (c === 'A') return `A${n[0]} ${n[1]} ${n[2]} ${n[3]} ${flip ? 1 - n[4] : n[4]} ${X(n[5])} ${n[6] + dy}`;
      return c === 'Z' ? c : `${c}${X(n[0])} ${n[1] + dy}`;
    });
  const spot = ([x, y]: readonly [number, number]): readonly [number, number] => [X(x), y + dy];
  const other = { start: 'end', middle: 'middle', end: 'start' } as const;
  return {
    leads: path(l.leads),
    bodies: l.bodies.map(path),
    walls: path(l.walls ?? ''),
    marks: path(l.marks ?? ''),
    bubbles: (l.bubbles ?? []).map(spot),
    dots: (l.dots ?? []).map(spot),
    labels: (l.labels ?? []).map(([x, y, text, at = 'start']) => [X(x), y + dy, text, flip ? other[at] : at]),
  };
}

/**
 * A box with its pins straight into it. Each side lists its rows from the top: '' isn't connected, '~' is active
 * low (a bubble), '>' is a clock (a wedge), and the rest is a label just inside. A pin above the box's top comes
 * down to it first.
 */
function boxed(
  [x0, x1]: readonly [number, number],
  [y0, y1]: readonly [number, number],
  left: readonly string[],
  right: readonly string[],
): BlockLayout {
  let leads = '';
  let marks = '';
  const bubbles: [number, number][] = [];
  const labels: [number, number, string, ('start' | 'end')?][] = [];
  const side = (pins: readonly string[], edge: number, box: number, inward: 1 | -1): void =>
    pins.forEach((pin, i) => {
      if (!pin) return;
      const row = Y(i + 1);
      const y = Math.max(row, y0 + 6.5);
      leads += y === row ? `M${edge} ${y}H${box}` : `M${edge} ${row}H${box - 8 * inward}V${y}H${box}`;
      if (pin[0] === '~') bubbles.push([box - 2 * inward, y]);
      const clock = pin[0] === '>';
      if (clock) marks += `M${box} ${y - 3.5}L${box + 5 * inward} ${y}L${box} ${y + 3.5}`;
      const text = pin.replace(/^[~>.]/, '');
      if (text) labels.push([box + (clock ? 7 : 3) * inward, y + 2.5, text, inward > 0 ? 'start' : 'end']);
    });
  side(left, 0, x0, 1);
  side(right, W, x1, -1);
  return { leads, bodies: [rect(x0, y0, x1, y1)], marks, bubbles, labels };
}

/** Labels down the middle of a box, one to a row from `row` on. */
const middle = (x: number, row: number, texts: readonly string[]): BlockLayout => ({
  leads: '',
  bodies: [],
  labels: texts.map((text, i) => [x, Y(row + i) + 2.5, text, 'middle'] as const),
});
const walls = (x0: number, x1: number, ys: readonly number[]): string => ys.map((y) => `M${x0} ${y}H${x1}`).join('');

// ---- the pieces some chips have several of ----

/** One of a 74LS74's flip-flops: D and the clock in, preset below, clear above, and Q̄ and Q out round it. */
const D_FLIP_FLOP: BlockLayout = {
  leads: 'M0 12.5H24V26M0 34.5H14M0 56.5H14M0 78.5H24V66M34 34.5H42V122.5H0M34 56.5H38V100.5H0',
  bodies: [rect(14, 26, 34, 65)],
  marks: 'M14 53L19 56.5L14 60',
  bubbles: [
    [24, 24],
    [24, 67],
    [36, 34.5],
  ],
  labels: [
    [17, 37, 'D'],
    [31.5, 59, 'Q', 'end'],
  ],
};

/** One of a 74LS139's decoders: G and two bits in, and the one output they pick low. */
const TWO_TO_FOUR = boxed([14, 36], [4, 155], ['~', '1', '2', '~0', '~1', '~2', '~3'], []);

/** One of a 74LS157's four: A goes through while S is low, B while it's high. */
const TWO_TO_ONE: BlockLayout = {
  leads: 'M0 34.5H11M0 56.5H11M23 45.5H30V78.5H0',
  bodies: ['M11 24L23 32V59L11 67Z'],
  labels: [
    [13.5, 37, '0'],
    [13.5, 59, '1'],
  ],
};

/** One bit of a 74LS283: the two bits to add and the sum of them and the carry from the bit before. */
const adder = (y0: number): BlockLayout => ({
  leads: [8.5, 30.5, 52.5].map((y) => `M0 ${y0 + y}H14`).join(''),
  bodies: [rect(14, y0, 36, y0 + 61)],
  marks: `M21 ${y0 + 30.5}H29M25 ${y0 + 26.5}V${y0 + 34.5}`,
});

/** One of an L293D's drivers: its input on one row, its output on the next, and its enable from below. */
const DRIVER_UP: BlockLayout = {
  leads: 'M0 34.5H14M28 34.5H34V56.5H0',
  bodies: ['M14 27.5L28 34.5L14 41.5Z'],
};
const DRIVER_DOWN: BlockLayout = {
  leads: 'M0 144.5H14M28 144.5H34V122.5H0',
  bodies: ['M14 137.5L28 144.5L14 151.5Z'],
};
const L293D_SIDE: BlockLayout = together(DRIVER_UP, DRIVER_DOWN, {
  leads: 'M0 12.5H40V157H21V148M21 12.5V31',
  bodies: [],
  dots: [[21, 12.5]],
});

const ULN2003A = ((): BlockLayout => {
  let leads = 'M80 21.5V166.5H93';
  const bodies: string[] = [];
  let marks = '';
  const bubbles: [number, number][] = [];
  const dots: [number, number][] = [];
  for (let row = 1; row <= 7; row++) {
    const y = Y(row);
    leads += `M0 ${y}H20M34 ${y}H93M58 ${y}V${y + 9}H80`;
    bodies.push(`M20 ${y - 6}L32 ${y}L20 ${y + 6}Z`, `M65 ${y + 5.5}V${y + 12.5}L71 ${y + 9}Z`);
    marks += `M71.5 ${y + 5.5}V${y + 12.5}`;
    bubbles.push([34, y]);
    dots.push([58, y], ...(row > 1 ? ([[80, y + 9]] as const).map(([x, at]): [number, number] => [x, at]) : []));
  }
  return { leads, bodies, marks, bubbles, dots };
})();

/** A 74LS245's eight wires, each an A to its B and good either way. */
const BOTH_WAYS = Array.from({ length: 8 }, (_, i) => {
  const [y0, y1] = [Y(i + 2), Y(i + 3)];
  const [x0, x1] = [29, 64];
  const long = Math.hypot(x1 - x0, y1 - y0);
  const [ux, uy] = [(x1 - x0) / long, (y1 - y0) / long];
  // An arrowhead at each end, square to the line.
  const head = (x: number, y: number, s: 1 | -1): string => {
    const at = (k: number): string =>
      `${(x + s * 4 * ux - k * 2.6 * uy).toFixed(1)} ${(y + s * 4 * uy + k * 2.6 * ux).toFixed(1)}`;
    return `M${at(1)}L${x} ${y}L${at(-1)}`;
  };
  return `M${x0} ${y0}L${x1} ${y1}${head(x0, y0, 1)}${head(x1, y1, -1)}`;
}).join('');

/** A transistor: its base on the middle leg, and the arrow on the emitter, which is the first leg or the last. */
export function transistorLayout({ pnp, legs }: TransistorDef): BlockLayout {
  // Drawn with the emitter at the top; the other way up for the others.
  const y = (at: number): number => (legs === 'EBC' ? at : Number((69 - at).toFixed(1)));
  const arrow = pnp
    ? `M18.2 ${y(22.6)}L20.6 ${y(27.9)}L15.1 ${y(26.9)}`
    : `M18.9 ${y(29.9)}L16.2 ${y(24.5)}L21.9 ${y(25.3)}`;
  return {
    leads: 'M37 34.5H24M24 30.5L13 22V12.5H37M24 38.5L13 47V56.5H37',
    bodies: [],
    marks: `M24 25V44${arrow}`,
    width: 37,
  };
}

/** Eight resistors with an end of each on pin 1. */
export const NETWORK_LAYOUT: BlockLayout = {
  leads: `M37 12.5H8V${Y(9)}${Array.from({ length: 8 }, (_, i) => `M8 ${Y(i + 2)}H37`).join('')}`,
  bodies: Array.from({ length: 8 }, (_, i) => rect(14, Y(i + 2) - 3.5, 29, Y(i + 2) + 3.5)),
  dots: Array.from({ length: 7 }, (_, i) => [8, Y(i + 2)] as const),
  width: 37,
};

const regulator = (label: string): BlockLayout => ({
  leads: 'M37 12.5H32M37 34.5H32M37 56.5H32',
  bodies: [rect(4, 5, 32, 64)],
  labels: [[18, 37, label, 'middle']],
  width: 37,
});

/** A row of pins along the edge of a board, for a module: `rows` of them. */
export const rowOfPads = (rows: number): BlockLayout => ({
  leads: '',
  bodies: [],
  pads: Array.from({ length: rows }, (_, i) => [30, Y(i + 1)] as const),
  width: 37,
});

/** A board with pins down both sides and a USB socket at one end, which is how to tell which way round it is. */
export function boardLayout(rows: number, usb: 'top' | 'bottom'): BlockLayout {
  const end = usb === 'top' ? [-5, 9] : [rows * 22 - 6, rows * 22 + 8];
  return {
    notch: false,
    leads: '',
    bodies: [rect(17, end[0], 36, end[1])],
    pads: Array.from({ length: rows }, (_, i) => [[6.5, Y(i + 1)] as const, [46.5, Y(i + 1)] as const]).flat(),
    width: 53,
  };
}

/** An Arduino Uno, its USB socket at the top: its two sides are level at the other end, and its pins have no numbers. */
export const UNO_LAYOUT: BlockLayout = {
  ...boardLayout(18, 'top'),
  pads: boardLayout(18, 'top').pads!.filter(([x], i) => x > 20 || i >= 2 * 4),
  left: 14,
  named: true,
};

/** Cells in a row, + at the top. */
const CELLS: BlockLayout = {
  leads: 'M37 12.5H16V16M37 34.5H16V31',
  bodies: [],
  marks: 'M6 16H26M11 21H21M6 26H26M11 31H21M16 21V26M2 9.5H8M5 6.5V12.5',
  width: 37,
};

/** A digit's seven segments. */
const DIGIT: BlockLayout = { leads: '', bodies: [], marks: 'M39 78H54V97H39ZM39 97V116H54V97' };

/** What's inside each chip and module that isn't just gates, by its id. */
export const BLOCK_LAYOUTS: Readonly<Record<string, BlockLayout>> = {
  '74HC153': {
    leads: [
      'M0 12.5H21V46.3',
      'M0 34.5H16V46.8M16 34.5H40V26H67V75.8',
      'M93 34.5H72V68.3',
      'M93 56.5H77V68.8M86 56.5V42H27V54.5',
      'M0 56.5H12M0 78.5H12M0 100.5H12M0 122.5H12',
      'M93 78.5H81M93 100.5H81M93 122.5H81M93 144.5H81',
      'M32 89.5H36V144.5H0',
      'M61 111.5H57V166.5H93',
    ].join(''),
    bodies: ['M12 44L32 58V121L12 135Z', 'M81 66L61 80V143L81 157Z'],
    bubbles: [
      [21, 48.3],
      [72, 70.3],
    ],
    dots: [
      [16, 34.5],
      [86, 56.5],
    ],
  },
  // An 8-bit shift register drawn as its eight cells, A–D down the right beside their pins and E–H down the left.
  // SER comes in under A, bits move up through D, across to E and down to H, and H leaves as QH and Q̄H. CLK and
  // INH meet in an OR whose output clocks it; SH/LD (low to load) comes in on top.
  '74HC165': {
    leads: [
      'M0 12.5H32V41.5',
      'M0 34.5H14V16H43V22.7',
      'M93 34.5H79V16H50V22.7',
      'M46.5 39V45.5',
      'M0 56.5H27M0 78.5H27M0 100.5H27M0 122.5H27',
      'M93 56.5H66M93 78.5H66M93 100.5H66M93 122.5H66',
      'M93 144.5H53V133.5',
      'M40 133.5V166.5H93M40 155H26M22 155H8V144.5H0',
    ].join(''),
    bodies: ['M27 45.5H66V133.5H27Z', 'M38.5 21Q38.5 32 46.5 39Q54.5 32 54.5 21Q46.5 25 38.5 21Z'],
    walls: 'M27 67.5H66M27 89.5H66M27 111.5H66',
    marks: ['M43 45.5L46.5 50L50 45.5', 'M53 133.5V51H40V129M37.5 126L40 130L42.5 126'].join(''),
    bubbles: [
      [32, 43.5],
      [24, 155],
    ],
    dots: [[40, 155]],
    labels: [
      [29.5, 59, 'E'],
      [29.5, 81, 'F'],
      [29.5, 103, 'G'],
      [29.5, 125, 'H'],
      [59.5, 59, 'D'],
      [59.5, 81, 'C'],
      [59.5, 103, 'B'],
      [59.5, 125, 'A'],
    ],
  },
  '74LS74': together(D_FLIP_FLOP, moved(D_FLIP_FLOP, 1, true)),
  // Two JK flip-flops one above the other, with pins from both sides. They clock as CLK falls: a bubble and a wedge.
  '74LS76': {
    leads: [
      'M0 12.5H38V23M0 34.5H26M0 56.5H26M0 78.5H26M93 12.5H52V23M93 34.5H67M93 56.5H67',
      'M0 122.5H26M0 144.5H26M0 166.5H26M93 100.5H46.5V111M93 122.5H67M93 144.5H67M93 166.5H67',
    ].join(''),
    bodies: [rect(26, 23, 67, 89), rect(26, 111, 67, 176)],
    marks: 'M34.5 23L38 28L41.5 23M26 119L31 122.5L26 126',
    bubbles: [
      [38, 21],
      [24, 122.5],
      [24, 34.5],
      [24, 56.5],
      [69, 56.5],
      [24, 144.5],
      [24, 166.5],
      [69, 144.5],
    ],
    labels: [
      [29, 81, 'J'],
      [52, 31.5, 'K', 'middle'],
      [64.5, 37, 'Q', 'end'],
      [46.5, 119.5, 'K', 'middle'],
      [64.5, 169, 'J', 'end'],
      [64.5, 125, 'Q', 'end'],
    ],
  },
  '74LS107': {
    leads: [
      'M0 12.5H46.5V22M0 34.5H26M0 56.5H26M0 78.5H46.5V69M93 34.5H67M93 56.5H67',
      'M0 100.5H26M0 122.5H26M93 78.5H52V88M93 100.5H67M93 122.5H67M93 144.5H46.5V135',
    ].join(''),
    bodies: [rect(26, 22, 67, 69), rect(26, 88, 67, 135)],
    marks: 'M67 53L62 56.5L67 60M67 119L62 122.5L67 126',
    bubbles: [
      [69, 56.5],
      [69, 122.5],
      [24, 34.5],
      [69, 34.5],
      [24, 122.5],
      [69, 100.5],
    ],
    labels: [
      [46.5, 30.5, 'J', 'middle'],
      [46.5, 66, 'K', 'middle'],
      [29, 59, 'Q'],
      [52, 96.5, 'K', 'middle'],
      [46.5, 132, 'J', 'middle'],
      [29, 103, 'Q'],
    ],
  },
  // A number on A, B and C takes that one output low, while the gate beside them lets it.
  '74LS138': together(
    boxed([38, 73], [19, 175], ['1', '2', '4', '', '', '', '~7'], ['', '~0', '~1', '~2', '~3', '~4', '~5', '~6']),
    {
      leads: 'M0 78.5H5V94.5H13M0 100.5H13M0 122.5H5V106.5H13M29 100.5H38',
      bodies: ['M13 92.5H21A8 8 0 0 1 21 108.5H13Z'],
      bubbles: [
        [11, 94.5],
        [11, 100.5],
      ],
    },
  ),
  '74LS139': together(TWO_TO_FOUR, moved(TWO_TO_FOUR, 1, true)),
  '74LS47': together(
    boxed([20, 73], [19, 175], ['2', '4', '~', '~', '~', '8', '1'], ['', '~', '~', '~', '~', '~', '~', '~']),
    DIGIT,
  ),
  CD4511: together(
    boxed([20, 73], [19, 175], ['2', '4', '~', '~', '.', '8', '1'], ['', '.', '.', '.', '.', '.', '.', '.']),
    DIGIT,
  ),
  CD4026: together(
    boxed([20, 73], [19, 175], ['>+1', '~', '.', '.', '.', '.', '.'], ['', '.', '.', '.', '.', '.', '.', '.']),
    DIGIT,
  ),
  CD4017: boxed([20, 73], [19, 175], ['5', '1', '0', '2', '6', '7', '3'], ['', '.', '>+1', '~', '.', '9', '4', '8']),
  '74LS157': together(TWO_TO_ONE, moved(TWO_TO_ONE, 3), moved(TWO_TO_ONE, 1, true), moved(TWO_TO_ONE, 4, true), {
    // S down the middle to the top of each, and G beside it to the bottom of each.
    leads: [
      'M0 12.5H44V108H76V115M44 20H17V28M44 42H76V50M44 86H17V94',
      'M93 34.5H49V159H76V154M49 71H17V65M49 93H76V88M49 137H17V132',
    ].join(''),
    bodies: [],
    bubbles: [
      [17, 65],
      [17, 131],
      [76, 87],
      [76, 153],
    ],
    dots: [
      [44, 20],
      [44, 42],
      [44, 86],
      [49, 71],
      [49, 93],
      [49, 137],
    ],
  }),
  // Counters: a cell for each bit, what it's worth in the middle, loaded from one side and read from the other.
  '74LS161': together(
    boxed([22, 71], [19, 175], ['~', '>+1', '.', '.', '.', '.', '.'], ['', '.', '.', '.', '.', '.', '.', '~']),
    { leads: '', bodies: [], walls: walls(22, 71, [45.5, 67.5, 89.5, 111.5, 133.5]) },
    middle(46.5, 3, ['1', '2', '4', '8']),
  ),
  '74LS193': boxed(
    [20, 73],
    [19, 175],
    ['2', '2', '1', '>−1', '>+1', '4', '8'],
    ['', '1', '.', '~', '~', '~', '4', '8'],
  ),
  // Four cells, each read through a buffer that lets go of its pin unless M and N are both low.
  '74LS173': {
    leads: [
      ...[3, 4, 5, 6].map((r) => `M93 ${Y(r)}H66M46 ${Y(r)}H36M26 ${Y(r)}H0`),
      'M0 12.5H5V19.5H12M0 34.5H5V27.5H12M26 23.5H31V120M93 34.5H56V45.5',
      'M0 144.5H52V133.5M93 144.5H88V151.5H81M93 166.5H88V159.5H81M67 155.5H61V133.5',
    ].join(''),
    bodies: [
      ...[3, 4, 5, 6].map((r) => `M36 ${Y(r) - 6}V${Y(r) + 6}L25 ${Y(r)}Z`),
      'M12 15.5H18A8 8 0 0 1 18 31.5H12Z',
      'M81 147.5H75A8 8 0 0 0 75 163.5H81Z',
      rect(46, 45.5, 66, 133.5),
    ],
    walls: walls(46, 66, [67.5, 89.5, 111.5]),
    marks: 'M48.5 133.5L52 128.5L55.5 133.5',
    bubbles: [
      [10, 19.5],
      [10, 27.5],
      [83, 151.5],
      [83, 159.5],
    ],
  },
  '74LS245': together(
    boxed([22, 71], [19, 219], ['.', ...Array<string>(8).fill('.')], ['', '~', ...Array<string>(8).fill('.')]),
    { leads: '', bodies: [], marks: BOTH_WAYS },
  ),
  // Eight flip-flops in two columns, cleared from the top and clocked from the bottom.
  '74LS273': {
    leads: [
      ...Array.from({ length: 8 }, (_, i) => `M0 ${Y(i + 2)}H14M93 ${Y(i + 2)}H79`),
      'M0 12.5H69V23.5M24 12.5V23.5M93 210.5H24V199.5M69 210.5V199.5',
    ].join(''),
    bodies: [rect(14, 23.5, 34, 199.5), rect(59, 23.5, 79, 199.5)],
    walls: walls(14, 34, [67.5, 111.5, 155.5]) + walls(59, 79, [67.5, 111.5, 155.5]),
    marks: 'M20.5 199.5L24 194.5L27.5 199.5M65.5 199.5L69 194.5L72.5 199.5',
    bubbles: [
      [24, 21.5],
      [69, 21.5],
    ],
    dots: [
      [24, 12.5],
      [69, 210.5],
    ],
    labels: ['Q', 'D', 'D', 'Q', 'Q', 'D', 'D', 'Q'].flatMap((text, i) => [
      [17, Y(i + 2) + 2.5, text, 'start'] as const,
      [76, Y(i + 2) + 2.5, text, 'end'] as const,
    ]),
  },
  // Four adders, each passing its carry to the next: C0 in at the bottom left, round the top, and out as C4.
  '74LS283': together(adder(4), adder(70), moved(adder(4), 1, true), moved(adder(70), 1, true), {
    leads: 'M0 144.5H25V131M25 70V65M36 34.5H46.5V56.5H57M68 87V92M68 153V166.5H93',
    bodies: [],
    marks: up(25, 131.8) + toRight(56.8, 56.5),
  }),
  // Bits go into the shift register one by one, and from it to the latch all at once.
  '74HC595': {
    leads: [
      ...[1, 2, 3, 4, 5, 6, 7].map((r) => `M0 ${Y(r)}H12`),
      'M93 34.5H37M93 56.5H64V112M93 78.5H37M93 100.5H37M93 122.5H79M93 144.5H79M93 166.5H79',
    ].join(''),
    bodies: [rect(12, 4, 37, 156), rect(49, 112, 79, 175), 'M49 137.5H43.5V134L37.5 140L43.5 146V142.5H49Z'],
    marks: `M37 97L32 100.5L37 104M79 119L74 122.5L79 126${down(64, 111.8)}`,
    bubbles: [
      [39, 78.5],
      [81, 144.5],
    ],
    labels: [
      [24.5, 59, 'latch', 'middle'],
      [64, 137, 'shift', 'middle'],
    ],
  },
  // Two comparators, at a third and two thirds of the supply, set and reset the flip-flop that drives the output
  // and, when it's reset, pulls pin 7 to ground.
  NE555: {
    leads:
      'M0 34.5H6M27 34.5H36M0 56.5H36M0 78.5H46V70M93 56.5H88M66 56.5H57M93 78.5H77V64M57 27.5H70M79 21V12.5H0M79 34.5H93',
    bodies: [rect(6, 27, 27, 42), rect(66, 49, 88, 64), rect(36, 18, 57, 70)],
    marks: 'M70 21V34M70 25L79 20.5M70 30L79 34.5M76.4 18.6L78.6 20.7L76.6 23.2',
    bubbles: [
      [46, 72],
      [59, 27.5],
    ],
    labels: [
      [16.5, 37, '<1/3', 'middle'],
      [77, 59, '>2/3', 'middle'],
      [39, 37, 'S'],
      [54.5, 59, 'R', 'end'],
      [39, 59, 'Q'],
    ],
  },
  L293D: together(
    L293D_SIDE,
    {
      // The other side has its enable at the bottom.
      ...moved(together(DRIVER_UP, DRIVER_DOWN), 0, true),
    },
    {
      leads: 'M93 166.5H53V22H72V31M72 166.5V148',
      bodies: [],
      dots: [[72, 166.5]],
    },
  ),
  ULN2003A,
  '74LS189': together(
    boxed([20, 73], [19, 175], ['1', '~', '~', '.', '~', '.', '~'], ['', '2', '4', '8', '.', '~', '.', '~']),
    { leads: '', bodies: [], labels: [[46.5, 103, '16 × 4', 'middle']] },
  ),
  // A MOSFET that conducts from D to S while its gate is high, and the diode every one has across it.
  IRLZ44N: {
    leads: 'M37 12.5H7V46H9.5M13 38H19V34.5H37M13 54H19V56.5H37M13 46H19V54M29 34.5V56.5',
    bodies: ['M26 49H32L29 43Z'],
    marks: 'M9.5 36V56M13 35V41M13 43V49M13 51V57M26 43H32M17 43.8L14.2 46L17 48.2',
    dots: [
      [29, 34.5],
      [29, 56.5],
      [19, 54],
    ],
    width: 37,
  },
  L7805: regulator('5 V'),
  LD1117V33: regulator('3.3 V'),
  // Two switches thrown together by a coil: COM to NC until there's current in it, then to NO.
  'relay-5v': {
    notch: false,
    leads: 'M0 12.5H32M61 12.5H93M0 34.5H27M0 56.5H18M0 78.5H36V58.5M93 34.5H66M93 56.5H75M93 78.5H57V58.5',
    bodies: [rect(32, 6, 61, 19)],
    walls:
      'M46.5 19V22M46.5 25V28M46.5 31V34M46.5 37V40M46.5 43V45.5M23 45.5H26M29 45.5H32M35 45.5H38M41 45.5H44M46.5 45.5H49M52 45.5H55M58 45.5H61M64 45.5H67M69 45.5H70',
    marks: 'M26.2 36.3L18.8 54.7M66.8 36.3L74.2 54.7M36 19L42 6M43.5 19L49.5 6M51 19L57 6',
    bubbles: [
      [27, 34.5],
      [18, 56.5],
      [36, 56.5],
      [66, 34.5],
      [75, 56.5],
      [57, 56.5],
    ],
  },
  'speaker-8ohm': {
    leads: 'M37 12.5H26V19.5H19M37 34.5H26V27.5H19',
    bodies: [rect(12, 15.5, 19, 31.5), 'M12 15.5L3 6.5V40.5L12 31.5Z'],
    width: 37,
  },
  'battery-9v': CELLS,
  'battery-2aa': CELLS,
  'battery-4aa': CELLS,
  'battery-coin': {
    leads: 'M37 12.5H16V21M37 34.5H16V26',
    bodies: [],
    marks: 'M6 21H26M11 26H21M4 13.5H9M6.5 11V16',
    width: 37,
  },
  'motor-dc': {
    leads: 'M37 12.5H16V15M37 34.5H16V32',
    bodies: ['M16 15A8.5 8.5 0 0 1 16 32A8.5 8.5 0 0 1 16 15Z'],
    labels: [[16, 26, 'M', 'middle']],
    width: 37,
  },
};
