// The boards and parts of the "8-bit computer" example, and what each pin is wired to: Ben Eater's
// breadboard computer, after the SAP-1 ("simple as possible") of Malvino's Digital Computer Electronics.
// eight-bit-computer.ts runs the wires; the test compares the finished board with the nets named here.
//
// Two columns of boards with the bus between them, a job to a board, as Ben lays his out:
//
//   clock                      program counter
//   memory address      b      A register
//   RAM                 u      ALU
//   RAM output          s      flags (and the XORs that turn B round to subtract)
//   instruction                B register
//   control lines       lamps  output register and its decoder
//   microcode           reset  decimal display
//
// It differs from his in a few small ways. The step counter goes back to 0 by loading it on its fifth step,
// so there is no gate to do it. One 74LS10 makes the RAM's write pulse, where he has a 74LS00 and a fourth
// 74LS157. A capacitor holds reset down for a moment as the power comes on, so the program starts by itself.
// And every LED has its resistor.

import {
  PITCH,
  RAIL_GRID_ROW,
  specOf,
  type BoardSpec,
  type BoardType,
  type RailName,
  type TerminalRow,
} from '../../../engine/breadboard';
import type { CircuitDoc, HoleRef, Id, PartDoc } from '../../../engine/circuit';
import { Connectivity } from '../../../engine/netlist';
import { dipFootprint, dipPinHoles, PARTS, type LedColor } from '../../../engine/parts';
import { benDisplayRom, benMicrocodeRom, encodeBytes } from '../../../engine/roms';
import clockExample from '../8-bit-computer-clock.breadboard.json';

// ---- the program ----

// The top four bits of an instruction say what to do, and the bottom four which address (or number) with.
const LDA = 0x10; // A = what's at the address
const ADD = 0x20; // A = A + what's at the address
const STA = 0x40; // put A at the address
const LDI = 0x50; // A = the number itself
const JMP = 0x60; // go on from the address
const JC = 0x70; // go there only if the last sum went over 255
const OUT = 0xe0; // show A

/** Fibonacci numbers: each the sum of the two before it, 1 to 233, then from the start again. It fills all 16 bytes. */
export const FIBONACCI: readonly number[] = [
  LDI | 0, //  0 start: last = 0
  STA | 14, // 1
  LDI | 1, //  2        this = 1
  STA | 15, // 3
  OUT, //      4 loop:  show this
  ADD | 14, // 5        next = this + last
  JC | 0, //   6        over 255: start again
  STA | 13, // 7
  LDA | 15, // 8        last = this
  STA | 14, // 9
  LDA | 13, // 10       this = next
  STA | 15, // 11
  JMP | 4, //  12
  0, //        13 next
  0, //        14 last
  0, //        15 this
];

// ---- the desk ----

/** Everything sits on one grid of holes. In pitches: from one row of boards to the next, and where the right-hand boards start. */
export const ROW = 22;
export const RIGHT = 85;
/** The grid's hole that lies at the middle of the desk. */
const MIDDLE = { col: 73.5, row: 71.5 };
export const deskX = (col: number): number => round((col - MIDDLE.col) * PITCH);
export const deskZ = (row: number): number => round((row - MIDDLE.row) * PITCH);
/** To a thousandth of a mm. */
export const round = (v: number): number => Math.round(v * 1000) / 1000;

const ROWS = [0, 1, 2, 3, 4, 5, 6];
/** The boards down the left and down the right, top to bottom. */
export const L: readonly Id[] = ROWS.map((k) => `L${k + 1}`);
export const R: readonly Id[] = ROWS.map((k) => `R${k + 1}`);
/** The two small boards below the bus: its lamps, and reset. */
export const LAMPS: Id = 'bus';
export const RESET: Id = 'reset';

/** What each pin of a part is wired to, by name; null for one left open. */
export type Nets = readonly (string | null)[];

/** The two EEPROMs' control lines, bit 7 first: Ben's names for them. */
export const CONTROL: readonly (readonly string[])[] = [
  ['HLT', 'MI', 'RI', 'RO', 'IO', 'II', 'AI', 'AO'],
  ['EO', 'SU', 'BI', 'OI', 'CE', 'CO', 'J', 'FI'],
];

export interface Layout {
  doc: CircuitDoc;
  specs: ReadonlyMap<Id, BoardSpec>;
  nets: ReadonlyMap<Id, Nets>;
  /** The bus strips' nets: each runs the length of one row of a rail on its own. */
  tracks: ReadonlyMap<string, { board: Id; rail: RailName }>;
}

/** A hole by its row and its column, counted from 0. */
export const at = (board: Id, row: TerminalRow, col: number): HoleRef => ({ board, hole: `${row}${col + 1}` });

/** `name` with each of the numbers `from` to `to` after it, counting up or down. */
function run(name: string, from: number, to: number): string[] {
  const step = from < to ? 1 : -1;
  return Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => `${name}${from + i * step}`);
}

/** The computer with `program` in its RAM, all but its wires. */
export function layOut(program: readonly number[] = FIBONACCI): Layout {
  const doc: CircuitDoc = { version: 1, name: 'Example: 8-bit computer', boards: [], wires: [], parts: [], nextId: 1 };
  const specs = new Map<Id, BoardSpec>();
  const nets = new Map<Id, Nets>();
  const tracks = new Map<string, { board: Id; rail: RailName }>();

  // ---- boards ----
  const board = (id: Id, type: BoardType, col: number, row: number): Id => {
    doc.boards.push({ id, type, x: deskX(col), z: deskZ(row) });
    specs.set(id, specOf({ type }));
    return id;
  };
  ROWS.forEach((k) => {
    board(L[k], 'bb830', 31, ROW * k + 5.5);
    board(R[k], 'bb830', RIGHT + 31, ROW * k + 5.5);
  });
  // The bus: rails stood on end, the clock and reset first and then D7 to D0.
  ['CLK RST', 'BUS7 BUS6', 'BUS5 BUS4', 'BUS3 BUS2', 'BUS1 BUS0'].forEach((pair, k) => {
    const id = board(`S${k + 1}`, 'rail-v-100', 65.5 + 4 * k, 58);
    const [a, b] = pair.split(' ');
    tracks.set(a, { board: id, rail: 'T+' }).set(b, { board: id, rail: 'T-' });
  });
  board(LAMPS, 'mini', 74, 127.5);
  board(RESET, 'mini', 74, 141.5);

  // ---- parts ----
  const rail = (b: Id, name: RailName, col: number): HoleRef => {
    const h = specs.get(b)!.holeAt(col, RAIL_GRID_ROW[name]);
    if (!h) throw new Error(`No ${name} hole in column ${col} of ${b}`);
    return { board: b, hole: h.name };
  };
  const part = (id: Id, def: string, pins: HoleRef[], wired: Nets, extra: Partial<PartDoc> = {}): void => {
    if (wired.length !== pins.length) throw new Error(`${id} has ${pins.length} pins, not ${wired.length}`);
    doc.parts.push({ id, def, pins, ...extra });
    nets.set(id, wired);
  };
  /** A chip (or a switch or digit that sits like one) with its left end in column `col`. */
  const dip = (id: Id, def: string, b: Id, col: number, wired: Nets, extra: Partial<PartDoc> = {}): void =>
    part(
      id,
      def,
      dipPinHoles(dipFootprint(PARTS[def])!, col, false).map((p) => at(b, p.row, p.col)),
      wired,
      extra,
    );
  const resistor = (id: Id, a: HoleRef, b: HoleRef, wired: [string, string], value: number): void =>
    part(id, 'resistor', [a, b], wired, { value });
  /**
   * An LED across the channel, lit while its line is high, with its resistor to the ground rail on the far
   * side. The line comes in at the front half of the board, or at the back (`behind`).
   */
  const lamp = (net: string, b: Id, col: number, color: LedColor, behind = false): void => {
    const legs = [at(b, 'f', col), at(b, 'e', col)];
    part(`led-${net}`, `led-${color}`, behind ? legs.reverse() : legs, [net, `${net} lamp`], { value: 5 });
    const [a, g] = behind ? [at(b, 'j', col), rail(b, 'B-', col)] : [at(b, 'a', col), rail(b, 'T-', col)];
    resistor(`r-${net}`, a, g, [`${net} lamp`, 'GND'], 470);
  };
  const lamps = (names: readonly string[], b: Id, col: number, color: LedColor, behind = false): void =>
    names.forEach((n, i) => lamp(n, b, col + 2 * i, color, behind));

  const [CLOCK, ADDRESS, RAM, RAM_OUT, INSTRUCTION, WORD, MICROCODE] = L;
  const [COUNTER, A, ALU, FLAGS, B, OUTPUT, DIGITS] = R;
  const BUS = run('BUS', 7, 0);
  const GND4 = ['GND', 'GND', 'GND', 'GND'];

  /** A 74LS173, always showing what it holds: its data and outputs in the order of its pins 1D to 4D. */
  const register = (id: Id, b: Id, col: number, d: Nets, q: Nets, load: string): void =>
    dip(id, '74LS173', b, col, ['GND', 'GND', ...q, 'CLK', 'GND', load, load, ...[...d].reverse(), 'RST', 'VCC']);
  /** The two that make a register off the bus, the low four bits on the left. */
  const byte = (name: string, b: Id, col: number, load: string): void => {
    register(`${name}-lo`, b, col, run('BUS', 0, 3), run(name, 0, 3), load);
    register(`${name}-hi`, b, col + 12, run('BUS', 4, 7), run(name, 4, 7), load);
  };
  /** A 74LS245 that puts eight lines, bit 7 first, on the bus while `enable` is low. */
  const driver = (id: Id, b: Id, col: number, lines: Nets, enable: string): void =>
    dip(id, '74LS245', b, col, ['VCC', ...lines, 'GND', ...[...BUS].reverse(), enable, 'VCC']);
  /** Six inverters, in and out: three along the front (pins 1 to 6), then three along the back (13 to 8). */
  const inverters = (id: Id, b: Id, col: number, pairs: readonly ([string, string] | null)[]): void => {
    const [p, q, r, s, t, u] = pairs.map((x) => x ?? [null, null]);
    dip(id, '74LS04', b, col, [...p, ...q, ...r, 'GND', u[1], u[0], t[1], t[0], s[1], s[0], 'VCC']);
  };

  // The clock is the "8-bit computer clock" example as it is: a 555 that runs, one that steps, and the
  // switch between them. Only its knob is a smaller one, set to run the computer at about 60 Hz.
  clockBoard(CLOCK);

  // Program counter
  part(
    'power',
    'power',
    ['T+50', 'T-50', 'B+50', 'B-50'].map((hole) => ({ board: COUNTER, hole })),
    ['VCC', 'GND', 'VCC', 'GND'],
    { state: 1 },
  );
  driver('PC-out', COUNTER, 3, [...GND4, ...run('PC', 3, 0)], '/CO');
  dip('PC', '74LS161', COUNTER, 17, [
    '/RST',
    'CLK',
    ...run('BUS', 0, 3),
    'CE',
    'GND',
    '/J',
    'CE',
    ...run('PC', 3, 0),
    null,
    'VCC',
  ]);
  lamps(run('PC', 3, 0), COUNTER, 50, 'green', true);

  // A register
  driver('A-out', A, 3, run('A', 7, 0), '/AO');
  byte('A', A, 17, '/AI');
  lamps(run('A', 7, 0), A, 42, 'red');

  // ALU: A plus B, or plus B turned round and one more, which takes it away
  driver('ALU-out', ALU, 3, run('S', 7, 0), '/EO');
  const adder = (id: Id, col: number, k: number, carryIn: string, carryOut: string): void => {
    const [a, x, s] = ['A', 'X', 'S'].map((n) => run(n, k, k + 3));
    dip(id, '74LS283', ALU, col, [
      s[1],
      x[1],
      a[1],
      s[0],
      a[0],
      x[0],
      carryIn,
      'GND',
      carryOut,
      s[3],
      x[3],
      a[3],
      s[2],
      a[2],
      x[2],
      'VCC',
    ]);
  };
  adder('ALU-lo', 17, 0, 'SU', 'C4');
  adder('ALU-hi', 29, 4, 'C4', 'C8');
  lamps(run('S', 7, 0), ALU, 42, 'yellow');

  // Flags: carry, and zero (no bit of the sum set). Two gates to spare, one of which clocks the output.
  register('flags', FLAGS, 3, ['C8', 'ZERO', 'GND', 'GND'], ['CF', 'ZF', null, null], '/FI');
  lamps(['CF', 'ZF'], FLAGS, 12, 'green');
  const xors = (id: Id, col: number, k: number): void => {
    const [b, x] = ['B', 'X'].map((n) => run(n, k, k + 3));
    dip(id, '74LS86', FLAGS, col, [
      b[0],
      'SU',
      x[0],
      b[1],
      'SU',
      x[1],
      'GND',
      x[2],
      b[2],
      'SU',
      x[3],
      b[3],
      'SU',
      'VCC',
    ]);
  };
  xors('XOR-lo', 17, 0);
  xors('XOR-hi', 29, 4);
  dip('zero-nor', '74LS02', FLAGS, 39, [
    'Z0',
    'S0',
    'S1',
    'Z1',
    'S2',
    'S3',
    'GND',
    'S4',
    'S5',
    'Z2',
    'S6',
    'S7',
    'Z3',
    'VCC',
  ]);
  dip('zero-and', '74LS08', FLAGS, 47, [
    'Z0',
    'Z1',
    'ZA',
    'Z2',
    'Z3',
    'ZB',
    'GND',
    'ZERO',
    'ZA',
    'ZB',
    'OCLK',
    'CLK',
    'OI',
    'VCC',
  ]);

  // B register
  byte('B', B, 17, '/BI');
  lamps(run('B', 7, 0), B, 42, 'red');

  // Output: a register, and an EEPROM that turns the number into each digit's segments in turn
  dip('OUT', '74LS273', OUTPUT, 3, [
    '/RST',
    'O7',
    'BUS7',
    'BUS6',
    'O6',
    'O5',
    'BUS5',
    'BUS4',
    'O4',
    'GND',
    'OCLK',
    'O3',
    'BUS3',
    'BUS2',
    'O2',
    'O1',
    'BUS1',
    'BUS0',
    'O0',
    'VCC',
  ]);
  dip(
    'OUT-rom',
    '28C16',
    OUTPUT,
    26,
    [
      ...run('O', 7, 0),
      'seg g',
      'seg f',
      'seg e',
      'GND',
      'seg d',
      'seg c',
      'seg b',
      'seg a',
      null,
      'GND',
      'GND',
      'GND',
      'VCC',
      'DS1',
      'DS0',
      'VCC',
    ],
    { data: encodeBytes(benDisplayRom()) },
  );
  dip('digit-555', 'NE555', DIGITS, 5, ['GND', 'tick', 'digit CLK', 'VCC', null, 'tick', 'untick', 'VCC']);
  resistor('digit-r1', at(DIGITS, 'b', 6), rail(DIGITS, 'T+', 6), ['untick', 'VCC'], 1000);
  resistor('digit-r2', at(DIGITS, 'c', 6), at(DIGITS, 'c', 10), ['untick', 'tick'], 100_000);
  // About 120 times round the digits a second: a whole number of times in each frame of a 60 or 120 Hz screen,
  // so they look steady, and slow enough to leave the simulator time for the rest.
  part('digit-c', 'cap-ceramic', [at(DIGITS, 'b', 10), rail(DIGITS, 'T-', 10)], ['tick', 'GND'], { value: 15e-9 });
  dip('digit-count', '74LS107', DIGITS, 14, [
    'VCC',
    null,
    'DS0',
    'VCC',
    'DS1',
    null,
    'GND',
    'VCC',
    'DS0',
    'VCC',
    'VCC',
    'digit CLK',
    'VCC',
    'VCC',
  ]);
  dip('digit-pick', '74LS139', DIGITS, 24, [
    'GND',
    'DS0',
    'DS1',
    '/D0',
    '/D1',
    '/D2',
    '/D3',
    'GND',
    null,
    null,
    null,
    null,
    'GND',
    'GND',
    'VCC',
    'VCC',
  ]);
  [3, 2, 1, 0].forEach((d, i) =>
    dip(`digit-${d}`, '7seg-cc', DIGITS, 38 + 5 * i, [
      'seg e',
      'seg d',
      `/D${d}`,
      'seg c',
      null,
      'seg b',
      'seg a',
      null,
      'seg f',
      'seg g',
    ]),
  );

  // Memory address: from its register or from the switches, whichever way the slide switch is
  part(
    'run-switch',
    'slide-switch',
    [9, 10, 11].map((c) => at(ADDRESS, 'c', c)),
    ['VCC', 'RUN', 'GND'],
    { state: 0 },
  );
  // The write button only pulls its line down while the slide switch is at program: it goes to RUN, not ground.
  part(
    'write',
    'button',
    [at(ADDRESS, 'e', 5), at(ADDRESS, 'f', 5), at(ADDRESS, 'e', 7), at(ADDRESS, 'f', 7)],
    ['/WB', '/WB', 'RUN', 'RUN'],
  );
  lamps(run('MA', 3, 0), ADDRESS, 14, 'yellow');
  dip('write-pulse', '74LS10', ADDRESS, 24, [
    'RI',
    'pulse',
    '/WX',
    '/WB',
    '/WB',
    'WY',
    'GND',
    '/WE',
    'WY',
    'WY',
    'WY',
    '/WX',
    'RUN',
    'VCC',
  ]);
  // As the clock goes up, a capacitor passes only its edge, so the RAM writes while everything's steady.
  part('write-c', 'cap-ceramic', [at(ADDRESS, 'i', 22), at(ADDRESS, 'i', 25)], ['CLK', 'pulse'], { value: 10e-9 });
  resistor('write-r', at(ADDRESS, 'h', 25), at(ADDRESS, 'h', 30), ['pulse', 'GND'], 1000);
  // An open 74LS input reads high. For a gate's delay after the power comes on nothing drives WY yet, and without
  // this to hold it low the last gate would write over address 15.
  resistor('write-off', at(ADDRESS, 'a', 28), rail(ADDRESS, 'T-', 28), ['WY', 'GND'], 1000);
  /**
   * A row of switches, bit 7 (or 3) first, each to ground on one side and open (which 74LS reads as high) on
   * the other: the side its multiplexer takes it in on.
   */
  const switches = (id: Id, b: Id, col: number, names: readonly string[]): void => {
    const back = names.map((n) => (Number(n.slice(-1)) & 2) !== 0);
    const front = names.map((n, i) => (back[i] ? 'GND' : n));
    const behind = names.map((n, i) => (back[i] ? n : 'GND'));
    dip(id, `dip-switch-${names.length}`, b, col, [...front, ...behind.reverse()], { state: 0 });
  };
  /** A 74LS157 passing four lines of `a` while RUN is low and of `b` while it's high, from bit `k` up. */
  const choose = (id: Id, board: Id, col: number, k: number, a: string, b: string, y: string): void => {
    const [p, q, o] = [a, b, y].map((n) => run(n, k, k + 3));
    dip(id, '74LS157', board, col, [
      'RUN',
      p[0],
      q[0],
      o[0],
      p[1],
      q[1],
      o[1],
      'GND',
      o[2],
      q[2],
      p[2],
      o[3],
      q[3],
      p[3],
      'GND',
      'VCC',
    ]);
  };
  switches('address-switches', ADDRESS, 33, run('SA', 3, 0));
  choose('MAR-choose', ADDRESS, 40, 0, 'SA', 'MA', 'RA');
  register('MAR', ADDRESS, 51, run('BUS', 0, 3), run('MA', 0, 3), '/MI');

  // RAM: two 16 × 4 chips side by side, taking their data from the bus or the switches
  const ram = (id: Id, col: number, k: number): void => {
    const [d, q] = ['RD', '/RQ'].map((n) => run(n, k, k + 3));
    const held = Uint8Array.from({ length: 16 }, (_, i) => ((program[i] ?? 0) >> k) & 15);
    dip(
      id,
      '74LS189',
      RAM,
      col,
      ['RA0', 'GND', '/WE', d[0], q[0], d[1], q[1], 'GND', q[2], d[2], q[3], d[3], 'RA3', 'RA2', 'RA1', 'VCC'],
      { initialMemory: encodeBytes(held) },
    );
  };
  ram('RAM-hi', 5, 4);
  ram('RAM-lo', 16, 0);
  choose('RAM-choose-hi', RAM, 28, 4, 'SD', 'BUS', 'RD');
  switches('data-switches', RAM, 39, run('SD', 7, 0));
  choose('RAM-choose-lo', RAM, 50, 0, 'SD', 'BUS', 'RD');
  // Its outputs are upside down, so inverters set them right before the lamps and the bus.
  lamps(run('RO', 7, 0), RAM_OUT, 6, 'red');
  const upright = (i: number): [string, string] => [`/RQ${i}`, `RO${i}`];
  inverters('RAM-not-hi', RAM_OUT, 26, [upright(7), upright(6), null, upright(5), upright(4), null]);
  inverters('RAM-not-lo', RAM_OUT, 38, [upright(3), upright(2), null, upright(1), upright(0), null]);
  driver('RAM-out', RAM_OUT, 50, run('RO', 7, 0), '/RO');

  // Instruction register: the top half goes to the microcode, the bottom half back to the bus
  lamps(run('IR', 7, 4), INSTRUCTION, 6, 'green');
  lamps(run('IR', 3, 0), INSTRUCTION, 14, 'yellow');
  byte('IR', INSTRUCTION, 26, '/II');
  driver('IR-out', INSTRUCTION, 50, [...GND4, ...run('IR', 3, 0)], '/IO');

  // Control lines, and the inverters for the ones that work low
  lamps(CONTROL.flat(), WORD, 6, 'blue');
  const not = (n: string): [string, string] => [n, `/${n}`];
  inverters('control-not-1', WORD, 41, ['MI', 'RO', 'IO', 'II', 'AI', 'AO'].map(not));
  inverters('control-not-2', WORD, 51, ['EO', 'BI', 'CO', 'CLK', 'FI', 'J'].map(not));

  // Microcode: which lines each instruction needs at each step, and the counter that takes it through them.
  // It counts as the clock goes down, so the lines are settled by the time it goes up.
  const rom = { data: encodeBytes(benMicrocodeRom()) };
  const microcode = (id: Id, col: number, word: readonly string[], half: string): void => {
    const io = [...word].reverse();
    dip(
      id,
      '28C16',
      MICROCODE,
      col,
      [
        half,
        ...run('IR', 7, 4),
        'T2',
        'T1',
        'T0',
        ...io.slice(0, 3),
        'GND',
        ...io.slice(3),
        'GND',
        'GND',
        'GND',
        'VCC',
        'ZF',
        'CF',
        'VCC',
      ],
      rom,
    );
  };
  microcode('microcode-1', 2, CONTROL[0], 'GND');
  microcode('microcode-2', 16, CONTROL[1], 'VCC');
  dip('step', '74LS161', MICROCODE, 32, [
    '/RST',
    '/CLK',
    ...GND4,
    'VCC',
    'GND',
    '/step4',
    'VCC',
    null,
    'T2',
    'T1',
    'T0',
    null,
    'VCC',
  ]);
  dip('step-lamps', '74LS138', MICROCODE, 42, [
    'T0',
    'T1',
    'T2',
    'GND',
    'GND',
    'VCC',
    null,
    'GND',
    null,
    null,
    ...run('/step', 4, 0),
    'VCC',
  ]);
  for (let t = 0; t < 5; t++) {
    // The decoder's outputs are low when picked, so these are lit from the + rail.
    const col = 52 + 2 * t;
    part(
      `led-step${t}`,
      'led-green',
      [at(MICROCODE, 'f', col), at(MICROCODE, 'e', col)],
      [`step${t} lamp`, `/step${t}`],
      { value: 5 },
    );
    resistor(`r-step${t}`, at(MICROCODE, 'j', col), rail(MICROCODE, 'B+', col), [`step${t} lamp`, 'VCC'], 470);
  }

  // The bus's lamps, at the foot of its strips
  BUS.forEach((net, i) => {
    const track = tracks.get(net)!;
    const foot = specs
      .get(track.board)!
      .holes.filter((h) => h.rail === track.rail)
      .at(-1)!;
    const col = 1 + 2 * i;
    resistor(`r-${net}`, { board: track.board, hole: foot.name }, at(LAMPS, 'a', col), [net, `${net} lamp`], 470);
    part(`led-${net}`, 'led-red', [at(LAMPS, 'e', col), at(LAMPS, 'f', col)], [`${net} lamp`, 'GND'], { value: 5 });
  });

  // Reset: held down by the button, or by its capacitor for about 10 ms as the power comes on
  part(
    'reset-button',
    'button',
    [at(RESET, 'e', 2), at(RESET, 'f', 2), at(RESET, 'e', 4), at(RESET, 'f', 4)],
    ['GND', 'GND', 'reset', 'reset'],
  );
  dip('reset-not', '74LS14', RESET, 7, [
    'reset',
    'RST',
    'RST',
    '/RST',
    null,
    null,
    'GND',
    null,
    null,
    null,
    null,
    null,
    null,
    'VCC',
  ]);
  resistor('reset-r', at(RESET, 'b', 4), at(RESET, 'b', 7), ['reset', 'VCC'], 10_000);
  part('reset-c', 'cap-electrolytic', [at(RESET, 'i', 4), at(RESET, 'i', 2)], ['reset', 'GND'], { value: 1e-6 });

  // ---- notes ----
  // On the desk beside each board, or in front of it, so nothing's written over. The offsets are mm: near enough
  // to stay in view in 3D, and far enough to clear the boards when the whole desk is in view.
  doc.notes = [];
  const note = (text: string, pin: HoleRef, off: [number, number]): void => {
    doc.notes!.push({ id: `note-${doc.notes!.length + 1}`, at: pin, text, off });
  };
  const left = ['Clock', 'Memory address', 'RAM', 'RAM output', 'Instruction register', 'Control lines'];
  left.forEach((text, k) => note(text, at(L[k], 'e', 0), [text.length > 13 ? -40 : -31, 0]));
  note('Microcode', at(MICROCODE, 'j', 7), [0, 24]);
  const right = [
    'Program counter',
    'A register',
    'ALU: A + B or A − B',
    'Flags: carry and zero',
    'B register',
    'Output register',
    'Output in decimal',
  ];
  // The power module sits on the end of the first.
  right.forEach((text, k) => note(text, at(R[k], 'e', 62), [k ? 42 : 58, 0]));
  note('Speed', at(CLOCK, 'a', 2), [-4, -26]);
  note('Bus', { board: 'S3', hole: 'T+1' }, [1.3, -29]);
  note('Reset', at(RESET, 'j', 3), [0, 19]);
  note('Fibonacci numbers up to 233', at(DIGITS, 'j', 48), [0, 24]);

  return { doc, specs, nets, tracks };

  /** The clock example's parts on board `b`, with its own nets' names: only its supply, CLK and HLT go elsewhere. */
  function clockBoard(b: Id): void {
    const clock = clockDoc();
    const conn = new Connectivity(clock);
    const net = (hole: string): number => conn.netOf({ board: clock.boards[0].id, hole });
    const names = new Map([
      [net('T+1'), 'VCC'],
      [net('T-1'), 'GND'],
      [net('e51'), 'CLK'],
      [net('e41'), 'HLT'],
    ]);
    for (const p of clock.parts) {
      const { id, def, pins, ...set } = p;
      const wired = pins.map((r) => names.get(conn.netOf(r)) ?? `clock ${conn.netOf(r)}`);
      const knob = def === 'pot' ? { value: 100_000, state: 40 } : {};
      part(
        `clock-${id}`,
        def,
        pins.map((r) => ({ board: b, hole: r.hole })),
        wired,
        { ...set, ...knob },
      );
    }
  }
}

/** The clock example without its power module, and without the wire that ties HLT low. */
export function clockDoc(): CircuitDoc {
  const doc = structuredClone(clockExample) as CircuitDoc;
  doc.parts = doc.parts.filter((p) => p.def !== 'power');
  doc.wires = doc.wires.filter((w) => w.a.hole !== 'd41' && w.b.hole !== 'd41');
  return doc;
}
