// Makes the "6502 Hello world" example (../6502-hello-world.breadboard.json): a W65C02S running from an
// AT28C256, printing on a 16×2 LCD wired straight onto its bus, clocked by a 555. Not used by the app at
// run time: tests/examples.test.ts writes the file when run with MAKE_EXAMPLES=1, and checks it works.
//
// Two boards. In front: the CPU, the EEPROM and the LCD, its header in the front row so the screen
// hangs off the front edge with nothing under it. Behind: the 555 clock, a reset button, a 74LS02 for
// the glue, and the power module.
//
// The parts are placed by hand; every wire is laid by the lane router (engine/autoroute.ts), which
// keeps each wire in a lane of its own, square to the board, instead of piling wires on one line. It's
// told to keep clear of the LCD and of the desk past the boards' edges.

import {
  BOARD_LENGTH,
  BOARD_WIDTH,
  boardSpec,
  COLUMNS,
  PITCH,
  RAIL_GRID_ROW,
  type RailName,
} from '../../../engine/breadboard';
import { holeKey, type CircuitDoc, type HoleRef, type PartDoc, type WireColor } from '../../../engine/circuit';
import { LaneRouter } from '../../../engine/autoroute';
import { dipPinHoles, PARTS, type DipDef } from '../../../engine/parts';
import { encodeBytes } from '../../../engine/roms';
import { buildRom } from '../../../engine/roms6502';
import { coveredHoles } from '../../../view/covered';

export const HELLO_SOURCE: readonly string[] = [
  '; Hello, world on a 16x2 LCD, wired straight onto the 6502 bus.',
  '; The LCD answers anywhere in $0000-$7FFF (A15 low); A0 is its RS.',
  '; The clock is slow (about 150 Hz), so the LCD has always finished',
  '; before the next byte comes: no need to wait on its busy flag, and',
  '; its R/W is tied low.',
  'LCD_CMD  = $6000    ; instructions',
  'LCD_DATA = $6001    ; characters',
  '',
  '        .org $8000',
  'reset:  LDX #0',
  'setup:  LDA init,X  ; send the LCD its setup, one byte at a time',
  '        BEQ print   ; a 0 ends the list',
  '        STA LCD_CMD',
  '        INX',
  '        JMP setup',
  'print:  LDX #0',
  'next:   LDA message,X',
  '        BEQ done',
  '        STA LCD_DATA',
  '        INX',
  '        JMP next',
  'done:   JMP done',
  '',
  '; 8-bit bus, 2 lines; display on; move right; clear',
  'init:   .byte $38, $0C, $06, $01, 0',
  'message: .ascii "Hello, world!"',
  '        .byte 0',
];

const spec = boardSpec('bb830');
/** What a crossing costs the router, in mm of extra wire: dear, so the buses run side by side. */
const CROSS = 20;
/** The front board (CPU, EEPROM, LCD) and the one behind it (clock, reset, glue, power). */
const F = 'b1';
const B = 'b2';
/** The back board sits right behind the front one, a little gap between. */
const BACK_Z = -(BOARD_WIDTH + 1.5);

/** Where a chip goes: its board, the column (0-based) its left end is in, and whether it's turned round. */
export interface Place {
  board: typeof F | typeof B;
  col: number;
  flip?: boolean;
}

/** Where everything goes. The LCD is always at the front of the front board; the 555 and button behind. */
export interface Layout {
  cpu: Place;
  rom: Place;
  glue: Place;
  /** Column of the LCD's pin 1, and of the 555's and reset button's left ends on the back board. */
  lcd: number;
  timer: number;
  reset: number;
}

export const LAYOUT: Layout = {
  cpu: { board: F, col: 18, flip: true },
  rom: { board: B, col: 27 },
  glue: { board: F, col: 2 },
  lcd: 45,
  timer: 9,
  reset: 16,
};

const hole = (board: string, name: string): HoleRef => ({ board, hole: name });
const at = (board: string, row: string, col: number): HoleRef => hole(board, `${row}${col + 1}`);

/** Where pin `pin` (1-based) of a DIP with pin 1 in column `start` goes. */
function pinRef(def: string, place: Place, pin: number): HoleRef {
  const p = dipPinHoles(PARTS[def] as DipDef, place.col, !!place.flip)[pin - 1];
  return at(place.board, p.row, p.col);
}

/** The five holes joined to a pin's hole. */
function strip(ref: HoleRef): HoleRef[] {
  const row = ref.hole[0];
  const col = ref.hole.slice(1);
  return (row <= 'e' ? 'abcde' : 'fghij').split('').map((r) => hole(ref.board, r + col));
}

const railHoles = (board: string, name: RailName): HoleRef[] =>
  spec.holes.filter((h) => h.rail === name).map((h) => hole(board, h.name));

interface Need {
  from: HoleRef[];
  to: HoleRef[];
  color: WireColor;
}

export function helloWorldDoc(layout: Layout = LAYOUT, cross = CROSS): CircuitDoc {
  const { lcd: LCD, timer: TIMER, reset: RESET } = layout;
  const doc: CircuitDoc = {
    version: 1,
    name: 'Example: 6502 Hello world',
    boards: [
      { id: F, type: 'bb830', x: 0, z: 0 },
      { id: B, type: 'bb830', x: 0, z: BACK_Z },
    ],
    wires: [],
    parts: [],
    nextId: 1,
  };
  const id = (p: string): string => `${p}${doc.nextId++}`;
  /** Rail holes the parts' legs have taken. */
  const taken = new Set<string>();
  const part = (def: string, pins: HoleRef[], extra: Partial<PartDoc> = {}): PartDoc => {
    const p: PartDoc = { id: id('p'), def, pins, ...extra };
    doc.parts.push(p);
    return p;
  };
  const dip = (def: string, place: Place, extra: Partial<PartDoc> = {}): PartDoc =>
    part(
      def,
      dipPinHoles(PARTS[def] as DipDef, place.col, !!place.flip).map((p) => at(place.board, p.row, p.col)),
      extra,
    );
  /** The free hole of a rail nearest column `col`. */
  const railNear = (board: string, name: RailName, col: number): HoleRef => {
    for (let d = 0; d < 10; d++)
      for (const c of [col + d, col - d]) {
        const h = spec.holeAt(c, RAIL_GRID_ROW[name]);
        if (h && !taken.has(`${board}:${h.name}`)) {
          taken.add(`${board}:${h.name}`);
          return hole(board, h.name);
        }
      }
    throw new Error(`No free ${name} hole near ${col}`);
  };
  const cpu = (pin: number): HoleRef => pinRef('W65C02S', layout.cpu, pin);
  const rom = (pin: number): HoleRef => pinRef('AT28C256', layout.rom, pin);
  const glue = (pin: number): HoleRef => pinRef('74LS02', layout.glue, pin);
  const timer = (pin: number): HoleRef => pinRef('NE555', { board: B, col: TIMER }, pin);
  const lcd = (pin: number): HoleRef => at(F, 'j', LCD + pin - 1);

  // ---- parts ----
  part('power', [hole(B, 'T+50'), hole(B, 'T-50'), hole(B, 'B+50'), hole(B, 'B-50')], { state: 1 });
  dip('W65C02S', layout.cpu);
  const { rom: image } = buildRom(HELLO_SOURCE);
  dip('AT28C256', layout.rom, { data: encodeBytes(image), source: HELLO_SOURCE.join('\n') });
  part(
    'lcd-1602',
    Array.from({ length: 16 }, (_, i) => lcd(i + 1)),
  );
  // Contrast: V0 through 1 kΩ to VSS, beside it.
  part('resistor', [at(F, 'h', LCD), at(F, 'h', LCD + 2)], { value: 1000 });
  dip('74LS02', layout.glue);
  dip('NE555', { board: B, col: TIMER });
  // The 555 runs free at about 150 Hz: R1 1 kΩ from + to DIS, R2 47 kΩ from DIS over to a spare strip
  // that THR and TRIG join, and 100 nF from there to ground.
  const node = TIMER - 5;
  part('resistor', [railNear(B, 'T+', TIMER + 1), at(B, 'a', TIMER + 1)], { value: 1000 });
  part('resistor', [at(B, 'c', TIMER + 1), at(B, 'c', node)], { value: 47000 });
  part('cap-ceramic', [at(B, 'a', node), railNear(B, 'T-', node)], { value: 100e-9 });
  // Reset: a button across the channel, pulled up through 10 kΩ.
  part('button', [at(B, 'e', RESET), at(B, 'e', RESET + 2), at(B, 'f', RESET), at(B, 'f', RESET + 2)]);
  part('resistor', [railNear(B, 'T+', RESET), at(B, 'a', RESET)], { value: 10000 });

  // ---- wires ----
  // Holes under a part's body (the power module's) can't take a wire.
  const under = coveredHoles(doc);
  const used = new Set(doc.parts.flatMap((p) => p.pins.map(holeKey)));
  const free = (refs: HoleRef[]): HoleRef[] => refs.filter((r) => !under.has(holeKey(r)) && !used.has(holeKey(r)));
  const needs: Need[] = [];
  /** A wire from any free hole joined to `a` to any free hole joined to `b`. */
  const join = (a: HoleRef | HoleRef[], b: HoleRef | HoleRef[], color: WireColor): void => {
    const from = free(Array.isArray(a) ? a : strip(a));
    const to = free(Array.isArray(b) ? b : strip(b));
    if (!from.length || !to.length) throw new Error(`No free hole for ${holeKey([a].flat()[0])}`);
    needs.push({ from, to, color });
  };
  const rail = (board: string, ...names: RailName[]): HoleRef[] => names.flatMap((n) => railHoles(board, n));

  // Power: the module feeds the back board; the front board's rails come from it, and its two sides
  // are joined at the left-hand end.
  join(rail(B, 'B+'), rail(F, 'T+'), 'red');
  join(rail(B, 'B-'), rail(F, 'T-'), 'black');
  join(rail(F, 'T+').slice(0, 5), rail(F, 'B+').slice(0, 5), 'red');
  join(rail(F, 'T-').slice(0, 5), rail(F, 'B-').slice(0, 5), 'black');
  join(rail(B, 'B+').slice(0, 5), rail(B, 'T+').slice(0, 5), 'red');
  join(rail(B, 'B-').slice(0, 5), rail(B, 'T-').slice(0, 5), 'black');

  // The CPU's power, and the inputs it needs held high: RDY, IRQB, NMIB below; BE and SOB above.
  const plus = (p: Place): HoleRef[] => rail(p.board, 'T+', 'B+');
  const minus = (p: Place): HoleRef[] => rail(p.board, 'T-', 'B-');
  join(cpu(8), plus(layout.cpu), 'red');
  join(cpu(21), minus(layout.cpu), 'black');
  for (const pin of [2, 4, 6, 36, 38]) join(cpu(pin), plus(layout.cpu), 'red');
  // The EEPROM: power, never written (WE high), always giving its output (OE low).
  join(rom(28), plus(layout.rom), 'red');
  join(rom(14), minus(layout.rom), 'black');
  join(rom(27), plus(layout.rom), 'red');
  join(rom(22), minus(layout.rom), 'black');

  // Address bus: A0–A14 to the EEPROM (A15 picks it, through the glue).
  const CPU_A = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 23, 24];
  const ROM_A = [10, 9, 8, 7, 6, 5, 4, 3, 25, 24, 21, 23, 2, 26, 1];
  CPU_A.forEach((pin, i) => join(cpu(pin), rom(ROM_A[i]), 'yellow'));
  // Data bus: to the EEPROM and on to the LCD.
  const CPU_D = [33, 32, 31, 30, 29, 28, 27, 26];
  const ROM_D = [11, 12, 13, 15, 16, 17, 18, 19];
  CPU_D.forEach((pin, i) => join(cpu(pin), rom(ROM_D[i]), 'blue'));
  // The LCD takes each bit from whichever end of it is nearer.
  CPU_D.forEach((pin, i) => join(lcd(7 + i), [...strip(cpu(pin)), ...strip(rom(ROM_D[i]))], 'blue'));

  // The LCD: power, backlight, and its control lines.
  join(lcd(1), rail(F, 'B-', 'T-'), 'black');
  join(lcd(2), rail(F, 'B+', 'T+'), 'red');
  join(lcd(15), rail(F, 'T+'), 'red');
  join(lcd(16), rail(F, 'T-'), 'black');
  join(lcd(4), [...strip(cpu(9)), ...strip(rom(10))], 'yellow'); // RS is A0
  join(lcd(5), lcd(1), 'black'); // R/W low: only ever written to

  // Glue, one 74LS02. Gate 3 turns A15 round for the EEPROM's CE. Gate 1 turns the 555's clock round;
  // gate 2 makes the LCD's E from that and A15 (E high while the clock is high and A15 low), and gate 4
  // turns it back for the CPU's PHI2. So the CPU's clock comes through two gates, as E does, and E falls
  // while the address, R/W and data are still the write's: the LCD takes a byte as E falls.
  join(glue(14), plus(layout.glue), 'red');
  join(glue(7), minus(layout.glue), 'black');
  join(timer(3), glue(2), 'white');
  join(glue(2), glue(3), 'white');
  join(glue(1), glue(5), 'white');
  join(glue(1), glue(11), 'white');
  join(glue(11), glue(12), 'white');
  join(glue(13), cpu(37), 'white');
  join(cpu(25), glue(6), 'yellow');
  join(glue(6), glue(8), 'yellow');
  join(glue(8), glue(9), 'yellow');
  join(glue(10), rom(20), 'green');
  join(glue(4), lcd(6), 'green');

  // Clock: a 555 running free.
  join(timer(8), rail(B, 'T+'), 'red');
  join(timer(1), rail(B, 'B-'), 'black');
  join(timer(4), rail(B, 'B+'), 'red');
  join(timer(6), at(B, 'a', node), 'white');
  join(timer(6), timer(2), 'white');

  // Reset: the button's other side to ground, and the pulled-up side to RESB.
  join(at(B, 'f', RESET + 2), rail(B, 'B-'), 'black');
  join(at(B, 'f', RESET), cpu(40), 'orange');

  // Lay them, longest first, so the short ones fit in round the long ones.
  const router = new LaneRouter(doc, { cross });
  const x = (col: number): number => (col - (COLUMNS - 1) / 2) * PITCH;
  // Nothing over a chip, the LCD's screen, or out past the boards' edges.
  for (const p of doc.parts) {
    if (PARTS[p.def]?.kind !== 'dip') continue;
    const xs = p.pins.map((r) => position(r).x);
    const zs = p.pins.map((r) => position(r).z);
    router.avoid(Math.min(...xs) - 1.2, Math.max(...xs) + 1.2, Math.min(...zs) - 0.6, Math.max(...zs) + 0.6);
  }
  router.avoid(x(LCD - 4), x(LCD + 30), 12.5, 60);
  const half = BOARD_LENGTH / 2;
  const front = BOARD_WIDTH / 2;
  const back = BACK_Z - BOARD_WIDTH / 2;
  router.avoid(-half - 60, -half - 1, back - 60, front + 60);
  router.avoid(half + 1, half + 60, back - 60, front + 60);
  router.avoid(-half - 60, half + 60, front + 1, front + 60);
  router.avoid(-half - 60, half + 60, back - 60, back - 1);
  const reach = (n: Need): number => {
    let best = Infinity;
    for (const a of n.from)
      for (const b of n.to) {
        const p = position(a);
        const q = position(b);
        best = Math.min(best, Math.abs(p.x - q.x) + Math.abs(p.z - q.z));
      }
    return best;
  };
  const order = needs.map((n) => ({ n, reach: reach(n) })).sort((p, q) => q.reach - p.reach);
  for (const { n } of order) if (!router.lay(n.from, n.to)) throw new Error(`No way for ${holeKey(n.from[0])}`);
  router.relieve(20);
  router.wires.forEach((laid, k) =>
    doc.wires.push({
      id: id('w'),
      a: laid.a,
      b: laid.b,
      color: order[k].n.color,
      ...(laid.points.length ? { points: laid.points } : {}),
    }),
  );
  return doc;

  function position(r: HoleRef): { x: number; z: number } {
    const board = doc.boards.find((b) => b.id === r.board)!;
    const h = spec.hole(r.hole)!;
    return { x: board.x + h.x, z: board.z + h.z };
  }
}
