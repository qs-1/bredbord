// The drawings on the parts' cards: every pin that does something has its wire, and nothing else does.

import { describe, expect, it } from 'vitest';
import { PART_LIST, PARTS } from '../src/engine/parts';
import { CHIP_MODELS, GATE_LAYOUTS } from '../src/engine/sim/chips';
import { BLOCK_LAYOUTS, NETWORK_LAYOUT, transistorLayout } from '../src/ui/chip-drawings';
import { GATES_WIDTH, type BlockLayout } from '../src/ui/gates';
import { CHIP_SYMBOLS } from '../src/ui/pictures';

/** Every corner of a path, as [x, y]. */
function corners(d: string): [number, number][] {
  const at: [number, number][] = [];
  let [x, y] = [0, 0];
  for (const [, c, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = (rest.match(/-?[\d.]+/g) ?? []).map(Number);
    if (c === 'H') x = n[0];
    else if (c === 'V') y = n[0];
    else if (c === 'h') x += n[0];
    else if (c === 'v') y += n[0];
    else if (c !== 'Z') [x, y] = n.slice(-2);
    at.push([x, y]);
  }
  return at;
}

/** The pins a drawing has wires to, by number. */
function wired(layout: BlockLayout, pins: number, inLine: boolean): number[] {
  const width = layout.width ?? GATES_WIDTH;
  const found = new Set<number>();
  for (const [x, y] of corners(layout.leads)) {
    if (x !== width && (inLine || x !== 0)) continue;
    const row = (y - 12.5) / 22;
    expect(Number.isInteger(row), `a wire comes out at ${y}, between two pins`).toBe(true);
    found.add(inLine || x === 0 ? row + 1 : pins - row);
  }
  return [...found].sort((a, b) => a - b);
}

/** Ground, supply and unused pins have no wire inside: the names beside them say all there is. */
const SUPPLY = /^(V[CDS][CDS]\d?|GND|NC|COM_)$/;

describe('the drawing of what’s inside a part', () => {
  for (const [id, layout] of Object.entries(BLOCK_LAYOUTS)) {
    const def = PARTS[id];
    it(`has a wire to each of the ${id}’s pins`, () => {
      const names = 'pinNames' in def ? def.pinNames : [];
      const inLine = layout.width !== undefined;
      const wanted = names.map((_, i) => i + 1);
      // A regulator's ground is one of the three things there are to know about it, and a timer's is where pin 7 goes.
      const all = inLine || id === 'relay-5v';
      const signals = wanted.filter((p) => all || !SUPPLY.test(names[p - 1]) || (id === 'NE555' && p === 1));
      expect(wired(layout, names.length, inLine)).toEqual(signals);
    });
  }

  it('is there for every chip that isn’t a processor or a big memory', () => {
    const drawn = Object.keys(CHIP_MODELS).filter((id) => PARTS[id]?.kind === 'dip');
    const without = drawn.filter((id) => !GATE_LAYOUTS[id] && !BLOCK_LAYOUTS[id]);
    expect(without.sort()).toEqual(['28C16', '62256', 'AT28C256', 'W65C02S', 'W65C22', 'W65C51']);
  });

  it('has the same gate on a chip’s tile as inside it', () => {
    const inside = Object.entries(GATE_LAYOUTS).map(([id, { gate }]) => [id, gate]);
    expect(CHIP_SYMBOLS).toEqual(Object.fromEntries(inside));
  });

  it('has a wire to every leg of a transistor and a resistor network', () => {
    for (const def of PART_LIST)
      if (def.kind === 'transistor') expect(wired(transistorLayout(def), 3, true), def.id).toEqual([1, 2, 3]);
    expect(wired(NETWORK_LAYOUT, 9, true)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('keeps its bubbles and letters inside the outline', () => {
    for (const [id, layout] of Object.entries(BLOCK_LAYOUTS)) {
      const def = PARTS[id];
      const pins = 'pinNames' in def ? def.pinNames.length : 0;
      const width = layout.width ?? GATES_WIDTH;
      const height = (layout.width === undefined ? pins / 2 : pins) * 22 + 3;
      for (const [x, y] of [...(layout.bubbles ?? []), ...(layout.dots ?? [])]) {
        expect(x > 0 && x < width && y > 0 && y < height, `${id}: ${x}, ${y}`).toBe(true);
      }
      for (const [x, y, text, at] of layout.labels ?? []) {
        // About 4.2 px to a letter.
        const long = text.length * 4.2;
        const from = at === 'end' ? x - long : at === 'middle' ? x - long / 2 : x;
        expect(from >= 0 && from + long <= width && y < height, `${id}: ${text}`).toBe(true);
      }
    }
  });
});
