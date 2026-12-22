// Makes the "8-bit computer" example (../8-bit-computer.breadboard.json): wires up the boards and parts laid
// out in eight-bit-computer-parts.ts. Not used by the app at run time: tests/eight-bit-computer.test.ts
// writes the file when run with MAKE_EXAMPLES=1 (it takes about ten seconds), and checks it.
//
// Which hole goes to which comes from the parts' own nets, so a wire can't be forgotten or cross two of them.
// Power goes straight from each pin to the nearest rail. Every other net is the shortest tree over its strips,
// first along each board and then between boards, and a net with a strip in the bus goes there from every
// board it's on. The lane router (engine/autoroute.ts) lays them all, clear of chips and lamps.
//
// The runs that make the picture are drawn by hand, as ribbons with a lane to a wire: the microcode's address,
// its outputs up to their lamps, and the segments from digit to digit.

import * as THREE from 'three';
import { LaneRouter } from '../../../engine/autoroute';
import { BOARD_HEIGHT, RAIL_GRID_ROW, type RailName } from '../../../engine/breadboard';
import {
  holeKey,
  type CircuitDoc,
  type DeskPoint,
  type HoleRef,
  type Id,
  type WireColor,
  type WireDoc,
} from '../../../engine/circuit';
import { PARTS } from '../../../engine/parts';
import { partObstacles } from '../../../view/components';
import { coveredHoles } from '../../../view/covered';
import {
  at,
  clockDoc,
  CONTROL,
  deskX,
  deskZ,
  FIBONACCI,
  L,
  LAMPS,
  layOut,
  R,
  RIGHT,
  round,
  ROW,
  type Nets,
} from './eight-bit-computer-parts';

/** Holes joined under a board: a wire can start from any of them that's free. */
type Strip = HoleRef[];

/** A wire still to lay, and how far apart its ends are, mm. */
interface Need {
  net: string;
  a: Strip;
  b: Strip;
  reach: number;
}

const CONTROL_LINE = new RegExp(`^/?(${CONTROL.flat().join('|')})$`);

/** Wires by what they carry, as Ben colours his. */
function colorOf(net: string): WireColor {
  if (net === 'VCC') return 'red';
  if (net === 'GND') return 'black';
  if (/^BUS/.test(net)) return 'blue';
  // And the ones that pick a digit.
  if (CONTROL_LINE.test(net) || /^\/D\d$/.test(net)) return 'yellow';
  if (/CLK$|^pulse$|tick$/.test(net)) return 'white';
  if (/RST$|^reset$/.test(net)) return 'purple';
  // Addresses, the instruction and the step, and what goes round between the B register, ALU and output.
  if (/^(RA|MA|SA|T|IR|B|X|O)\d$/.test(net)) return 'orange';
  return 'green';
}

export interface Built {
  doc: CircuitDoc;
  /** What each part's pins are meant to be wired to. */
  nets: ReadonlyMap<Id, Nets>;
  /** Places the router found no lane and laid one wire against another. */
  squeezes: number;
}

/** The whole computer, wired, with `program` in its RAM. */
export function eightBitComputer(program: readonly number[] = FIBONACCI): Built {
  const { doc, specs, nets, tracks } = layOut(program);
  const boards = new Map(doc.boards.map((b) => [b.id, b]));

  const position = (r: HoleRef): DeskPoint => {
    const b = boards.get(r.board)!;
    const h = specs.get(r.board)!.hole(r.hole)!;
    return { x: b.x + h.x, z: b.z + h.z };
  };
  const strip = (r: HoleRef): Strip => {
    const spec = specs.get(r.board)!;
    return spec.groups[spec.hole(r.hole)!.group].map((i) => ({ board: r.board, hole: spec.holes[i].name }));
  };
  const keyOf = (s: Strip): string => holeKey(s[0]);
  const railHoles = (b: Id, name: RailName): Strip =>
    specs
      .get(b)!
      .holes.filter((h) => h.rail === name)
      .map((h) => ({ board: b, hole: h.name }));
  const rail = (b: Id, name: RailName, col: number): HoleRef => {
    const h = specs.get(b)!.holeAt(col, RAIL_GRID_ROW[name]);
    if (!h) throw new Error(`No ${name} hole in column ${col} of ${b}`);
    return { board: b, hole: h.name };
  };
  const line = (col: number, row: number): DeskPoint => ({ x: deskX(col), z: deskZ(row) });

  // The clock's wires are its own example's, moved to its board here.
  const clock = clockDoc();
  const [from, to] = [clock.boards[0], boards.get(L[0])!];
  const clockWires: WireDoc[] = clock.wires.map((w) => ({
    ...w,
    id: `clock-${w.id}`,
    a: { board: to.id, hole: w.a.hole },
    b: { board: to.id, hole: w.b.hole },
    ...(w.points && {
      points: w.points.map((p) => ({ x: round(p.x + to.x - from.x), z: round(p.z + to.z - from.z) })),
    }),
  }));

  // ---- the router ----
  const router = new LaneRouter(
    { ...doc, wires: clockWires },
    { cross: 5, bend: 8, perPitch: 3, beside: 0.8, brush: 0.3 },
  );
  const colors: WireColor[] = [];
  /** Keeps wires out of a stretch of desk, from hole to hole of the grid. */
  const avoid = (col0: number, col1: number, row0: number, row1: number, cost?: number): void =>
    router.avoid(deskX(col0), deskX(col1), deskZ(row0), deskZ(row1), cost);
  /** The outermost holes, and past the edges of the desk's boards. */
  const [west, east, north, south, far] = [-1.5, RIGHT + 63.5, -5.2, ROW * 6 + 16.2, 200];

  // Nothing over a chip or a lamp; over a resistor only if there's no other way.
  for (const p of doc.parts) {
    const def = PARTS[p.def];
    if (def.kind === 'power') continue;
    const pins = p.pins.map((r) => {
      const { x, z } = position(r);
      return new THREE.Vector3(x, BOARD_HEIGHT, z);
    });
    const cost = def.kind === 'resistor' || def.kind === 'capacitor' ? 20 : 100;
    for (const o of partObstacles(def, pins, { value: p.value, state: p.state }))
      router.avoid(o.minX - 0.45, o.maxX + 0.45, o.minZ - 0.45, o.maxZ + 0.45, cost);
  }
  avoid(-far, west + 0.4, -far, far);
  avoid(east - 0.4, far, -far, far);
  avoid(-far, far, -far, north + 0.4);
  avoid(-far, far, south - 0.4, far);
  // Round the bus's lamps, and rather between the columns of boards than over them.
  avoid(65, 83, 117, 134, 10);
  avoid(west, 62, north, south, 0.9);
  avoid(RIGHT + 1, east, north, south, 0.9);

  const covered = coveredHoles(doc);
  const taken = new Set(
    [...doc.parts.flatMap((p) => p.pins), ...clockWires.flatMap((w) => [w.a, w.b])].map((r) => holeKey(r)),
  );
  const free = (s: Strip): Strip => s.filter((r) => !covered.has(holeKey(r)) && !taken.has(holeKey(r)));
  const lay = ({ net, a, b }: Pick<Need, 'net' | 'a' | 'b'>): void => {
    if (!router.lay(free(a), free(b))) throw new Error(`No way for ${net} from ${keyOf(a)} to ${keyOf(b)}`);
    colors.push(colorOf(net));
  };
  /** A wire drawn by hand. */
  const draw = (net: string, a: HoleRef, b: HoleRef, points: DeskPoint[] = []): void => {
    router.draw(a, b, points);
    colors.push(colorOf(net));
  };
  /** Strips whose net has been wired to them already. */
  const done = new Set<string>();

  // ---- by hand: power from board to board ----
  // Down the outer edge of each column, and across from one to the other at the top and the bottom.
  [L, R].forEach((column, right) =>
    column.forEach((b, k) => {
      // Across the board, but for those with something in the way. Their two sides are fed from either end.
      const col = right ? 59 : 2;
      if (b !== L[0] && b !== R[0] && b !== L[6]) {
        draw('VCC', rail(b, 'T+', col), rail(b, 'B+', col));
        draw('GND', rail(b, 'T-', col + 1), rail(b, 'B-', col + 1));
      }
      if (k === 6) return;
      const [plus, minus] = right ? [58, 57] : k ? [4, 5] : [39, 40];
      draw('VCC', rail(b, 'B+', plus), rail(column[k + 1], 'T+', plus));
      draw('GND', rail(b, 'B-', minus), rail(column[k + 1], 'T-', minus));
    }),
  );
  draw('VCC', rail(L[6], 'B+', 59), rail(R[6], 'B+', 2));
  draw('GND', rail(L[6], 'B-', 60), rail(R[6], 'B-', 3));
  draw('VCC', rail(L[0], 'T+', 60), rail(R[0], 'T+', 2));
  draw('GND', rail(L[0], 'T-', 60), rail(R[0], 'T-', 2));
  // Ground along the bus's lamps.
  for (let i = 0; i < 7; i++) {
    const row = i % 2 ? 'i' : 'h';
    draw('GND', at(LAMPS, row, 1 + 2 * i), at(LAMPS, row, 3 + 2 * i));
    done.add(keyOf(strip(at(LAMPS, row, 1 + 2 * i))));
  }

  // ---- by hand: the segments, from digit to digit ----
  // Lanes this far apart stay where they're drawn: any closer and the desk packs them into a bundle.
  const front = ROW * 6;
  const segment = (net: string, offset: number, behind: boolean, lane: number): void => {
    const [inner, outer, row] = behind ? (['b', 'a', 1] as const) : (['i', 'j', 10] as const);
    for (let i = 0; i < 3; i++) {
      const col = 38 + 5 * i + offset;
      const x = RIGHT + col;
      const beside = x + 1 / 3;
      draw(net, at(R[6], inner, col), at(R[6], outer, col + 5), [
        line(beside, front + row),
        line(beside, front + lane),
        line(x + 5, front + lane),
      ]);
      done.add(keyOf(strip(at(R[6], inner, col + 5))));
    }
  };
  segment('seg b', 4, true, -1);
  segment('seg a', 3, true, -8 / 3);
  segment('seg f', 1, true, -13 / 3);
  segment('seg g', 0, true, -6);
  segment('seg c', 3, false, 12 + 1 / 3);
  segment('seg d', 1, false, 14);
  segment('seg e', 0, false, 15 + 2 / 3);

  // ---- by hand: the microcode ----
  // Its address runs under both EEPROMs, a lane to a line: the step from the counter beside them, and the
  // instruction from its register two boards up.
  const [first, second] = [2, 16];
  ['T0', 'T1', 'T2', 'IR4', 'IR5', 'IR6', 'IR7'].forEach((net, k) => {
    const [a, b] = [first + 7 - k, second + 7 - k];
    const lane = front + 12 + k / 3;
    draw(net, at(L[6], 'j', a), at(L[6], 'j', b), [line(a, lane), line(b, lane)]);
    done.add(keyOf(strip(at(L[6], 'j', a))));
    done.add(keyOf(strip(at(L[6], 'j', b))));
    const out = [line(b + 1 / 3, front + 10), line(b + 1 / 3, lane)];
    if (k < 3) {
      draw(net, at(L[6], 'i', b), at(L[6], 'j', 42 + k), [...out, line(42 + k, lane)]);
      return;
    }
    const n = (k - 3) / 3;
    const pin = 37 + k;
    const [up, across, over] = [29 + n, front - 2 + n, ROW * 4 + 16 + n];
    draw(net, at(L[6], 'i', b), at(L[4], 'j', pin), [
      ...out,
      line(up, lane),
      line(up, across),
      line(up + 10, across),
      line(up + 10, over),
      line(pin, over),
    ]);
  });

  // Its outputs go straight up to their lamps: five from the back of each EEPROM, three from its front and
  // round its right-hand end.
  const lamps = front - 5;
  CONTROL.forEach((word, k) => {
    const c = [first, second][k];
    const lamp = 6 + 16 * k;
    const toLamp = (i: number, a: HoleRef, x: number, lane: number, before: DeskPoint[] = []): void => {
      const col = lamp + 2 * i;
      draw(word[i], a, at(L[5], 'j', col), x === col ? before : [...before, line(x, lane), line(col, lane)]);
      done.add(keyOf(strip(a)));
    };
    // Which third of a pitch each turns in, so that none of them cross. Nought goes straight up.
    const turns = k ? [1, 0, -4, -3, -2] : [1, 0, -1, 0, -2];
    turns.forEach((n, i) => toLamp(i, at(L[6], 'a', c + 7 + i), c + 7 + i, lamps + n / 3));
    [10, 11, 11 + 1 / 3].forEach((row, i) => {
      const col = c + 10 - i;
      const end = c + 12 + i / 3;
      const down = i === 2 ? [line(col, front + row)] : [];
      toLamp(5 + i, at(L[6], i ? 'j' : 'i', col), end, lamps + (i - 1) / 3, [...down, line(end, front + row)]);
    });
  });
  avoid(5, 38, ROW * 5 + 7.3, ROW * 5 + 10.7, 3);

  // ---- power ----
  const strips = new Map<string, Strip[]>();
  const add = (net: string, s: Strip): void => {
    if (done.has(keyOf(s))) return;
    done.add(keyOf(s));
    (strips.get(net) ?? strips.set(net, []).get(net)!).push(s);
  };
  const between = (a: Strip, b: Strip): number => {
    let best = Infinity;
    const others = b.map(position);
    for (const p of a.map(position))
      for (const q of others) best = Math.min(best, Math.abs(p.x - q.x) + Math.abs(p.z - q.z));
    return best;
  };
  // The bus first, so a net's tree grows from its strip there. The clock board has a place each for the two
  // lines that leave it.
  for (const [net, t] of tracks) add(net, railHoles(t.board, t.rail));
  add('CLK', strip(at(L[0], 'e', 50)));
  add('HLT', strip(at(L[0], 'e', 40)));
  const power: Need[] = [];
  for (const p of doc.parts)
    nets.get(p.id)!.forEach((net, i) => {
      const pin = p.pins[i];
      if (!net || pin.board === L[0] || specs.get(pin.board)!.hole(pin.hole)!.rail) return;
      const s = strip(pin);
      if (net !== 'VCC' && net !== 'GND') return add(net, s);
      if (done.has(keyOf(s))) return;
      done.add(keyOf(s));
      const name = `${/^[a-e]/.test(pin.hole) ? 'T' : 'B'}${net === 'VCC' ? '+' : '-'}` as RailName;
      // The two small boards have no rails: they take the ones on either side.
      const near = specs.get(pin.board)!.holes.some((h) => h.rail) ? [pin.board] : [L[6], R[6]];
      const b = near.flatMap((n) => railHoles(n, name));
      power.push({ net, a: s, b, reach: between(s, b) });
    });
  power.sort((p, q) => p.reach - q.reach).forEach(lay);

  // ---- everything else ----
  /** Lamps hang off the end of a net rather than have it run on through them. */
  const dead = new Set(
    doc.parts
      .filter((p) => PARTS[p.def].kind === 'led' && p.pins[0].board !== L[5])
      .flatMap((p) => p.pins.map((r) => keyOf(strip(r)))),
  );
  const cost = (a: Strip, b: Strip): number =>
    between(a, b) + (dead.has(keyOf(a)) ? 60 : 0) + (dead.has(keyOf(b)) ? 60 : 0);
  /** Which half of which board a strip is on. */
  const half = ([{ board, hole }]: Strip): string =>
    board + (/^[a-e]/.test(hole) ? 'a' : /^[f-j]/.test(hole) ? 'f' : '');
  const needs: Need[] = [];
  /** Joins groups of strips into one tree by the shortest wires, growing it from the first. */
  const join = (net: string, groups: Strip[][], price: (a: Strip, b: Strip) => number, hub = false): void => {
    const joined = [groups[0]];
    const rest = groups.slice(1);
    while (rest.length) {
      let best: Need = { net, a: [], b: [], reach: Infinity };
      let next = 0;
      rest.forEach((group, k) => {
        for (const a of (hub ? [groups[0]] : joined).flat())
          for (const b of group) {
            const reach = price(a, b);
            if (reach < best.reach) [best, next] = [{ net, a, b, reach }, k];
          }
      });
      needs.push(best);
      joined.push(...rest.splice(next, 1));
    }
  };
  for (const [net, all] of strips) {
    const halves = [...new Set(all.map(half))].map((h) => all.filter((s) => half(s) === h));
    for (const h of halves)
      join(
        net,
        h.map((s) => [s]),
        cost,
      );
    // Round the end of a chip to the other half of a board is further than it looks.
    const around = (a: Strip, b: Strip): number => cost(a, b) + (a[0].board === b[0].board ? 18 : 0);
    join(net, halves, around, tracks.has(net));
  }

  // The longest first, so the short ones fit in round them; but the long control lines last of all, with the
  // boards made dearer to cross, so that they go up beside the bus.
  const isControl = (n: Need): boolean => colorOf(n.net) === 'yellow' && n.reach >= 60;
  const stays = (n: Need): boolean => n.a[0].board[0] === n.b[0].board[0];
  needs.sort((p, q) => q.reach - p.reach);
  needs.filter((n) => !isControl(n)).forEach(lay);
  avoid(56, 82.5, north, 109, 1.5);
  avoid(west, 5.3, north, south, 6);
  for (let k = 0; k < 7; k++) {
    avoid(west, 61, ROW * k + 2, ROW * k + 9, 10);
    avoid(RIGHT + 3, east, ROW * k + 2, ROW * k + 9, 6);
  }
  needs.filter((n) => isControl(n) && !stays(n)).forEach(lay);
  needs.filter((n) => isControl(n) && stays(n)).forEach(lay);
  router.relieve(6);

  doc.wires = [
    ...clockWires,
    ...router.wires.map(({ a, b, points }, k) => ({
      id: `w${k + 1}`,
      a,
      b,
      color: colors[k],
      ...(points.length ? { points } : {}),
    })),
  ];
  doc.nextId = router.wires.length + 1;
  return { doc, nets, squeezes: router.squeezes.length };
}
