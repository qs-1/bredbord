// Makes the "6502 with BASIC" example (../6502-basic.breadboard.json): a W65C02S at 1 MHz with 32K of ROM and 16K of
// RAM, a W65C51 on a serial line to a terminal, and a W65C22 with a bar of eight LEDs on its port B. Not used by the
// app at run time: tests/basic-computer.test.ts writes the file when run with MAKE_EXAMPLES=1, and checks it.
//
// Three boards. In front, what it talks to the world with: the serial chip and its adapter, the W65C22 and its lights.
// In the middle the processor and its memory. Behind, the clock, the reset button, the 74LS00 that shares out the
// addresses, and the power module.
//
// The parts are placed by hand, and what's joined to what is in one list. Each net goes from pin to pin by the
// shortest way there is, as there are only two holes free beside a wide chip, and the lane router lays the wires.

import { LaneRouter } from '../../../engine/autoroute';
import { BOARD_LENGTH, BOARD_WIDTH, boardSpec, PITCH, COLUMNS } from '../../../engine/breadboard';
import { holeKey, type CircuitDoc, type HoleRef, type PartDoc, type WireColor } from '../../../engine/circuit';
import { dipFootprint, dipPinHoles, PARTS } from '../../../engine/parts';
import { encodeBytes } from '../../../engine/roms';
import { romFromSource } from '../../../engine/roms6502';
import { coveredHoles } from '../../../view/covered';
import { BIOS_SOURCE } from './basic-bios';

const spec = boardSpec('bb830');
const [FRONT, MIDDLE, BACK] = ['b1', 'b2', 'b3'];
/** One right behind another, a little gap between. */
const STEP = BOARD_WIDTH + 1.5;
/** What a mm of wire off the boards' edge costs, in mm: more than going round any other way. */
const OUTSIDE = 300;

/** Where the chips go: the column (from 0) their left ends are in, and whether they're turned round. */
export const PLACES = {
  acia: { board: FRONT, col: 6, flip: false },
  via: { board: FRONT, col: 30, flip: false },
  bar: { board: FRONT, col: 52, flip: false },
  cpu: { board: MIDDLE, col: 4, flip: false },
  rom: { board: MIDDLE, col: 44, flip: false },
  ram: { board: MIDDLE, col: 26, flip: false },
  clock: { board: BACK, col: 9, flip: false },
  glue: { board: BACK, col: 21, flip: true },
};
export type Places = typeof PLACES;

const bits = (id: string, name: string, count: number, from = 0): string[] =>
  Array.from({ length: count }, (_, i) => `${id}.${name}${i + from}`);

/** What's joined to what, by the parts' pins. `+` and `-` are the rails. */
function joined(): { pins: string[]; color: WireColor }[] {
  const nets: { pins: string[]; color: WireColor }[] = [];
  const net = (color: WireColor, ...pins: string[]): void => void nets.push({ pins, color });
  for (let i = 0; i < 16; i++) {
    const a = [`cpu.A${i}`];
    if (i < 15) a.push(`rom.A${i}`, `ram.A${i}`);
    if (i < 4) a.push(`via.RS${i}`);
    if (i < 2) a.push(`acia.RS${i}`);
    // Which chip an address is for: the serial chip has A12, the W65C22 A13, and both A14.
    if (i === 12) a.push('acia.CS0');
    if (i === 13) a.push('via.CS1');
    if (i === 14) a.push('ram.OE', 'glue.3B');
    if (i === 15) a.push('glue.1A', 'glue.1B');
    net('yellow', ...a);
  }
  for (let i = 0; i < 8; i++) net('blue', `cpu.D${i}`, `rom.IO${i}`, `ram.IO${i}`, `via.D${i}`, `acia.D${i}`);
  net('white', 'clock.OUT', 'cpu.PHI2', 'via.PHI2', 'acia.PHI2', 'glue.2B');
  net('green', 'cpu.RWB', 'ram.WE', 'via.RWB', 'acia.RWB');
  // ROM: A15 high. RAM: A15 low, A14 low to read it, and only while the clock is high. The rest: A15 low, A14 high.
  net('green', 'glue.1Y', 'glue.2A', 'glue.3A', 'rom.CE');
  net('green', 'glue.2Y', 'ram.CE');
  net('green', 'glue.3Y', 'via.CS2B', 'acia.CS1B');
  net('orange', 'cpu.RESB', 'via.RESB', 'acia.RESB', 'button.1');
  net('purple', 'cpu.IRQB', 'acia.IRQB');
  net('white', 'acia.XTLI', 'crystal.1');
  net('white', 'acia.XTLO', 'crystal.2');
  // TXD to RXD each way, and port A's first pin to ask the terminal to hold on.
  net('orange', 'acia.TXD', 'usb.RXD');
  net('yellow', 'acia.RXD', 'usb.TXD');
  net('white', 'via.PA0', 'usb.CTS');
  bits('via', 'PB', 8).forEach((pin, i) => net('green', pin, `bar.${i + 1}`));

  const power = [
    ...['cpu.VDD', 'cpu.RDY', 'cpu.BE', 'cpu.SOB', 'cpu.NMIB', 'rom.VCC', 'rom.WE', 'ram.VCC', 'via.VDD', 'acia.VDD'],
    ...['glue.VCC', 'clock.VCC'],
  ];
  const ground = [
    ...['cpu.VSS', 'rom.GND', 'rom.OE', 'ram.GND', 'via.VSS', 'acia.VSS', 'acia.CTSB', 'acia.DCDB', 'acia.DSRB'],
    ...['glue.GND', 'clock.GND', 'usb.GND', 'button.4', 'network.1'],
  ];
  for (const pin of power) net('red', '+', pin);
  for (const pin of ground) net('black', '-', pin);
  return nets;
}

export function basicComputer(places: Places = PLACES, cross = 8): { doc: CircuitDoc; cost: number; squeezes: number } {
  const doc: CircuitDoc = {
    version: 1,
    name: 'Example: 6502 with BASIC',
    boards: [FRONT, MIDDLE, BACK].map((id, i) => ({ id, type: 'bb830', x: 0, z: -STEP * i })),
    wires: [],
    parts: [],
    nextId: 1,
  };
  const at = (board: string, row: string, col: number): HoleRef => ({ board, hole: `${row}${col + 1}` });
  const names = new Map<string, PartDoc>();
  const part = (name: string, def: string, pins: HoleRef[], extra: Partial<PartDoc> = {}): void => {
    const p: PartDoc = { id: `p${doc.nextId++}`, def, pins, ...extra };
    names.set(name, p);
    doc.parts.push(p);
  };
  const dip = (name: keyof Places, def: string, extra: Partial<PartDoc> = {}): void => {
    const { board, col, flip } = places[name];
    const holes = dipPinHoles(dipFootprint(PARTS[def])!, col, flip).map((p) => at(board, p.row, p.col));
    part(name, def, holes, extra);
  };
  const rail = (board: string, name: 'T+' | 'T-' | 'B+' | 'B-'): HoleRef[] =>
    spec.holes.filter((h) => h.rail === name).map((h) => ({ board, hole: h.name }));

  // ---- parts ----
  // The terminal's adapter is the first, so that it's what Code opens with.
  const cable = places.acia.col + 16;
  part(
    'usb',
    'usb-serial',
    Array.from({ length: 6 }, (_, i) => at(FRONT, 'j', cable + i)),
  );
  dip('rom', 'AT28C256', { data: encodeBytes(romFromSource(BIOS_SOURCE)), source: BIOS_SOURCE.join('\n') });
  dip('cpu', 'W65C02S');
  dip('ram', '62256');
  dip('via', 'W65C22');
  dip('acia', 'W65C51');
  dip('glue', '74LS00');
  dip('clock', 'oscillator', { value: 1e6 });
  part('crystal', 'crystal', [at(FRONT, 'i', places.acia.col - 4), at(FRONT, 'i', places.acia.col - 2)], {
    value: 1843200,
  });
  part(
    'power',
    'power',
    ['T+50', 'T-50', 'B+50', 'B-50'].map((hole) => ({ board: BACK, hole })),
    { state: 1 },
  );
  // Port B's lights, each with a resistor of the network to ground.
  dip('bar', 'bargraph');
  part(
    'network',
    'resistor-network',
    Array.from({ length: 9 }, (_, i) => at(FRONT, 'b', places.bar.col - 1 + i)),
    { value: 470 },
  );

  // ---- reset: a button across the channel, pulled up, and a capacitor that holds it down as the power comes on ----
  const RESET = 2;
  part('button', 'button', [
    at(BACK, 'f', RESET),
    at(BACK, 'f', RESET + 2),
    at(BACK, 'e', RESET),
    at(BACK, 'e', RESET + 2),
  ]);

  const taken = new Set<string>();
  /** The free hole of a rail nearest a column. */
  const railNear = (board: string, name: 'T+' | 'T-' | 'B+' | 'B-', col: number): HoleRef => {
    const x = (col - (COLUMNS - 1) / 2) * PITCH;
    const near = rail(board, name)
      .filter((r) => !taken.has(holeKey(r)))
      .sort((p, q) => Math.abs(spec.hole(p.hole)!.x - x) - Math.abs(spec.hole(q.hole)!.x - x))[0];
    taken.add(holeKey(near));
    return near;
  };
  const strip = (r: HoleRef): HoleRef[] => {
    if (/[+-]/.test(r.hole)) return [r];
    const [row, col] = [r.hole[0], r.hole.slice(1)];
    return [...(row <= 'e' ? 'abcde' : 'fghij')].map((l) => ({ board: r.board, hole: l + col }));
  };
  const pin = (name: string): HoleRef => {
    const [id, which] = name.split('.');
    const p = names.get(id)!;
    const def = PARTS[p.def];
    const all = 'pinNames' in def ? def.pinNames : [];
    const i = all.includes(which) ? all.indexOf(which) : Number(which) - 1;
    if (!p.pins[i]) throw new Error(`${id} has no pin ${which}`);
    return p.pins[i];
  };
  part('pull', 'resistor', [railNear(BACK, 'B+', RESET), at(BACK, 'j', RESET)], { value: 10000 });
  part('soon', 'cap-ceramic', [at(BACK, 'h', RESET), at(BACK, 'h', RESET + 2)], { value: 100e-9 });
  // The serial chip only ever pulls its interrupt low, so something has to bring it back up.
  const irq = pin('cpu.IRQB');
  const [side, edge] = irq.hole[0] <= 'e' ? (['T+', 'a'] as const) : (['B+', 'j'] as const);
  const column = Number(irq.hole.slice(1)) - 1;
  part('irqs', 'resistor', [railNear(MIDDLE, side, column), at(MIDDLE, edge, column)], { value: 10000 });

  // ---- wires ----
  const boards = new Map(doc.boards.map((b) => [b.id, b]));
  const spot = (r: HoleRef): { x: number; z: number } => {
    const [b, h] = [boards.get(r.board)!, spec.hole(r.hole)!];
    return { x: b.x + h.x, z: b.z + h.z };
  };
  const under = coveredHoles(doc);
  const used = new Set(doc.parts.flatMap((p) => p.pins.map(holeKey)));
  const free = (refs: HoleRef[]): HoleRef[] => refs.filter((r) => !under.has(holeKey(r)) && !used.has(holeKey(r)));
  const far = (a: HoleRef[], b: HoleRef[]): number =>
    Math.min(...a.flatMap((p) => b.map((q) => Math.abs(spot(p).x - spot(q).x) + Math.abs(spot(p).z - spot(q).z))));

  const needs: { a: HoleRef[]; b: HoleRef[]; color: WireColor }[] = [];
  const join = (a: HoleRef[], b: HoleRef[], color: WireColor): void => {
    if (!a.length || !b.length) throw new Error('No free hole');
    needs.push({ a, b, color });
  };
  // Power comes in at the back and goes on from board to board, and round each at its right-hand end.
  for (const [from, to] of [
    [BACK, MIDDLE],
    [MIDDLE, FRONT],
  ]) {
    join(free(rail(from, 'B+').slice(-10)), free(rail(to, 'T+').slice(-10)), 'red');
    join(free(rail(from, 'B-').slice(-10)), free(rail(to, 'T-').slice(-10)), 'black');
  }
  for (const board of [MIDDLE, FRONT]) {
    join(free(rail(board, 'T+').slice(-5)), free(rail(board, 'B+').slice(-5)), 'red');
    join(free(rail(board, 'T-').slice(-5)), free(rail(board, 'B-').slice(-5)), 'black');
  }
  for (const { pins, color } of joined()) {
    if (pins[0] === '+' || pins[0] === '-') {
      const to = pin(pins[1]);
      join(free(strip(to)), free([...rail(to.board, `T${pins[0]}`), ...rail(to.board, `B${pins[0]}`)]), color);
      continue;
    }
    const strips = pins.map((name) => free(strip(pin(name))));
    shortest(strips, far).forEach(([a, b]) => join(a, b, color));
  }

  const router = new LaneRouter(doc, { cross, bend: 6, perPitch: 3, beside: 0.8, brush: 0.3 });
  for (const p of doc.parts) {
    const xs = p.pins.map((r) => spot(r).x);
    const zs = p.pins.map((r) => spot(r).z);
    if (!dipFootprint(PARTS[p.def])) continue;
    // Nothing over a chip.
    router.avoid(Math.min(...xs) - 1.2, Math.max(...xs) + 1.2, Math.min(...zs) - 0.6, Math.max(...zs) + 0.6);
  }
  const [legA, legB] = names.get('crystal')!.pins.map(spot);
  router.avoid(legA.x - 3.5, legB.x + 3.5, legA.z - 2.6, legA.z + 2.6);
  const [half, front, back] = [BOARD_LENGTH / 2, BOARD_WIDTH / 2, -2 * STEP - BOARD_WIDTH / 2];
  router.avoid(-half - 60, -half - 0.5, back - 60, front + 60, OUTSIDE);
  router.avoid(half + 0.5, half + 60, back - 60, front + 60, OUTSIDE);
  router.avoid(-half - 60, half + 60, front + 0.5, front + 60, OUTSIDE);
  router.avoid(-half - 60, half + 60, back - 60, back - 0.5, OUTSIDE);
  // Nor over the adapter's plug and the leads that come out of it.
  router.avoid(spot(at(FRONT, 'j', cable)).x - 1, spot(at(FRONT, 'j', cable + 5)).x + 1, front - 14, front + 60);
  const order = needs.map((n) => ({ ...n, reach: far(n.a, n.b) })).sort((p, q) => q.reach - p.reach);
  for (const { a, b } of order)
    if (!router.lay(a, b)) throw new Error(`No way from ${holeKey(a[0])} to ${holeKey(b[0])}`);
  router.relieve(8);
  router.wires.forEach(({ a, b, points }, k) =>
    doc.wires.push({
      id: `w${doc.nextId++}`,
      a,
      b,
      color: order[k].color,
      ...(points.length ? { points } : {}),
    }),
  );
  return {
    doc,
    cost: router.wires.reduce((sum, w) => sum + w.cost, 0),
    squeezes: router.squeezes.length,
  };
}

/** The shortest way through all of them, each joined to the next. */
function shortest<T>(all: readonly T[], far: (a: T, b: T) => number): [T, T][] {
  let best: T[] = [];
  let least = Infinity;
  const walk = (way: T[], left: readonly T[], length: number): void => {
    if (length >= least) return;
    if (!left.length) {
      best = way;
      least = length;
      return;
    }
    for (const next of left)
      walk(
        [...way, next],
        left.filter((x) => x !== next),
        length + (way.length ? far(way[way.length - 1], next) : 0),
      );
  };
  walk([], all, 0);
  return best.slice(1).map((to, i) => [best[i], to]);
}
