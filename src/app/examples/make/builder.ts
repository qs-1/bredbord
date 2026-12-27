// What the made examples are put together with: parts by the holes they go in, and wires by what they join, each laid
// in a lane of its own by the lane router. Not used by the app at run time.

import { BOARD_LENGTH, BOARD_WIDTH, boardSpec, RAIL_GRID_ROW, type RailName } from '../../../engine/breadboard';
import { holeKey, type CircuitDoc, type HoleRef, type PartDoc, type WireColor } from '../../../engine/circuit';
import { LaneRouter } from '../../../engine/autoroute';
import {
  type DipDef,
  dipFootprint,
  dipPinHoles,
  NANO_PIN_NAMES,
  PARTS,
  ESP32_PIN_NAMES,
  PICO_PIN_NAMES,
} from '../../../engine/parts';
import { coveredHoles } from '../../../view/covered';

const spec = boardSpec('bb830');
const BOARD = 'b1';
const hole = (name: string): HoleRef => ({ board: BOARD, hole: name });

/** The hole of a rail by column `col` (from 1), or the next one along where it has a gap. */
export const railHole = (rail: RailName, col: number): string =>
  (spec.holeAt(col - 1, RAIL_GRID_ROW[rail]) ?? spec.holeAt(col, RAIL_GRID_ROW[rail]))!.name;

/** Where a wire can end: a hole (or any joined to it), a rail, or a pin of the Nano or Pico by name. */
export type End = string;

export class Builder {
  readonly doc: CircuitDoc;
  private readonly needs: { from: End; to: End; color: WireColor }[] = [];
  private readonly pins = new Map<string, string[]>();

  constructor(name: string) {
    this.doc = {
      version: 1,
      name: `Example: ${name}`,
      boards: [{ id: BOARD, type: 'bb830', x: 0, z: 0 }],
      wires: [],
      parts: [],
      nextId: 1,
    };
  }

  private id(letter: string): string {
    return `${letter}${this.doc.nextId++}`;
  }

  /** A part with its legs in `holes`, 'a1 a2 a3'. */
  part(def: string, holes: string, extra: Partial<PartDoc> = {}): this {
    this.doc.parts.push({ id: this.id('p'), def, pins: holes.split(' ').map(hole), ...extra });
    return this;
  }

  /** The Nano, the Pico or the ESP32, its left end in column `col` (from 1): its pins can be named from then on. */
  brain(def: 'nano' | 'pico' | 'esp32', col: number, extra: Partial<PartDoc>): this {
    const names = { nano: NANO_PIN_NAMES, pico: PICO_PIN_NAMES, esp32: ESP32_PIN_NAMES }[def];
    const holes = dipPinHoles(dipFootprint(PARTS[def])!, col - 1, false).map((p) => `${p.row}${p.col + 1}`);
    names.forEach((name, i) => {
      const [short] = name.split('/');
      this.pins.set(short, [...(this.pins.get(short) ?? []), holes[i]]);
    });
    return this.part(def, holes.join(' '), extra);
  }

  /** A chip across the channel, its pin 1 in column `col` (from 1). Its pins go by its id and their names: 'NE555.OUT'. */
  chip(def: string, col: number): this {
    const chip = PARTS[def] as DipDef;
    const holes = dipPinHoles(chip, col - 1, false).map((p) => `${p.row}${p.col + 1}`);
    chip.pinNames.forEach((name, i) => this.pins.set(`${def}.${name}`, [holes[i]]));
    return this.part(def, holes.join(' '));
  }

  /** A wire from anywhere joined to `from` to anywhere joined to `to`. */
  join(from: End, to: End, color: WireColor): this {
    this.needs.push({ from, to, color });
    return this;
  }

  /** The + and − rails at the front joined to those at the back, at the right-hand end. */
  rails(): this {
    return this.join('T+>', 'B+>', 'red').join('T->', 'B->', 'black');
  }

  /** Lays the wires, longest first so the short ones fit in round them, and gives the circuit. */
  finish(): CircuitDoc {
    const { doc } = this;
    const under = coveredHoles(doc);
    const used = new Set(doc.parts.flatMap((p) => p.pins.map(holeKey)));
    const free = (end: End): HoleRef[] =>
      this.holes(end).filter((r) => !under.has(holeKey(r)) && !used.has(holeKey(r)));
    const router = new LaneRouter(doc, { cross: 20 });
    const [x, z] = [BOARD_LENGTH / 2, BOARD_WIDTH / 2];
    // Nothing out past the board's edges.
    router.avoid(-x - 60, -x - 1, -z - 60, z + 60);
    router.avoid(x + 1, x + 60, -z - 60, z + 60);
    router.avoid(-x - 60, x + 60, z + 1, z + 60);
    router.avoid(-x - 60, x + 60, -z - 60, -z - 1);
    const spot = (r: HoleRef): { x: number; z: number } => spec.hole(r.hole)!;
    const order = this.needs
      .map(({ from, to, color }) => {
        const [a, b] = [free(from), free(to)];
        if (!a.length || !b.length) throw new Error(`No free hole for ${a.length ? to : from}`);
        const far = (p: HoleRef, q: HoleRef): number =>
          Math.abs(spot(p).x - spot(q).x) + Math.abs(spot(p).z - spot(q).z);
        return { a, b, color, reach: Math.min(...a.flatMap((p) => b.map((q) => far(p, q)))) };
      })
      .sort((p, q) => q.reach - p.reach);
    for (const { a, b } of order) if (!router.lay(a, b)) throw new Error(`No way for ${holeKey(a[0])}`);
    router.relieve(20);
    router.wires.forEach(({ a, b, points }, k) =>
      doc.wires.push({ id: this.id('w'), a, b, color: order[k].color, ...(points.length ? { points } : {}) }),
    );
    return doc;
  }

  private holes(end: End): HoleRef[] {
    const rail = /^([TB][+-])([<>]?)$/.exec(end);
    if (rail) {
      const all = spec.holes.filter((h) => h.rail === (rail[1] as RailName)).map((h) => hole(h.name));
      return rail[2] === '<' ? all.slice(0, 5) : rail[2] === '>' ? all.slice(-5) : all;
    }
    return (this.pins.get(end) ?? [end]).flatMap((name) => {
      const [row, col] = [name[0], name.slice(1)];
      return [...(row <= 'e' ? 'abcde' : 'fghij')].map((r) => hole(r + col));
    });
  }
}
