import { describe, expect, it } from 'vitest';
import type { SupplyDoc } from '../src/engine/circuit';
import { buildNets } from '../src/engine/schematic/nets';
import { Bench, h, pinHole } from './helpers/bench';

/** A board with bench supplies on it, each by its volts, current limit and the holes its + and − go to. */
class Desk extends Bench {
  constructor(supplies: [volts: number, limit: number, plus: string, minus: string][], power = false) {
    super(power);
    if (!power) this.doc.parts.length = 0;
    this.doc.supplies = supplies.map(([volts, limit], i): SupplyDoc => ({
      id: `s${i}`,
      x: -150,
      z: 60 * i,
      volts,
      limit,
    }));
    supplies.forEach(([, , plus, minus], i) => {
      this.doc.wires.push(
        { id: `p${i}`, a: { board: `s${i}`, hole: '+' }, b: h(plus), color: 'red' },
        { id: `m${i}`, a: { board: `s${i}`, hole: '-' }, b: h(minus), color: 'black' },
      );
    });
  }
  says(): string[] {
    return this.sim.snapshot().problems.map((p) => p.message);
  }
  amps(i: number): number {
    return this.sim.snapshot().supplies.get(`s${i}`)!.amps * 1000;
  }
}

/** +12 V on the top + rail, −12 V on the bottom − one, and 0 V where they meet, on the top − one. */
const split = (limit = 1): Desk =>
  new Desk([
    [12, limit, 'T+1', 'T-1'],
    [12, limit, 'T-2', 'B-1'],
  ]);

describe('supplies one above another', () => {
  it('give a + and a − supply round the 0 V they meet at', () => {
    const b = split();
    b.part('a', 'resistor', ['T+10', 'T-10'], { value: 1000 }).part('b', 'resistor', ['T-20', 'B-20'], { value: 2000 });
    b.run();
    expect(['T+30', 'T-30', 'B-30'].map((at) => b.v(at))).toEqual([12, 0, -12]);
    expect(b.amps(0)).toBeCloseTo(12, 6);
    expect(b.amps(1)).toBeCloseTo(6, 6);
    expect(b.says()).toEqual([]);
    const names = buildNets(b.doc, (id) => id).nets.map((n) => n.name);
    expect(new Set(names)).toEqual(new Set(['+12V', 'GND', '−12V']));
  });

  it('add up when nothing else is where they meet', () => {
    const b = new Desk([
      [30, 1, 'a10', 'T-1'],
      [15, 1, 'T+1', 'b10'],
    ]);
    b.part('r', 'resistor', ['T+10', 'T-10'], { value: 45_000 }).run();
    expect(b.v('T+30')).toBe(45);
    expect(b.v('T-30')).toBe(0);
    expect([b.amps(0), b.amps(1)].map((v) => Math.round(v * 1000) / 1000)).toEqual([1, 1]);
  });

  it('hold their current each, the lower one too', () => {
    const b = split(0.01);
    b.part('b', 'resistor', ['T-20', 'B-20'], { value: 100 }).run();
    expect(b.v('B-30')).toBeCloseTo(-1, 3);
    expect(b.v('T+30')).toBe(12);
    expect(b.sim.snapshot().supplies.get('s1')).toMatchObject({ cc: true });
    expect(b.says()).toEqual(['At its current limit: giving 1.0 V of the 12 V set.']);
  });

  it('keep a board’s ground at 0 V', () => {
    // The power module's 5 V, and a supply below its ground.
    const b = new Desk([[9, 1, 'T-20', 'a10']], true);
    b.part('r', 'resistor', ['b10', 'T-25'], { value: 900 }).run();
    expect(b.v('T+30')).toBe(5);
    expect(b.v('c10')).toBe(-9);
    expect(b.amps(0)).toBeCloseTo(10, 6);
  });

  it('are a short circuit when they can’t both be right', () => {
    const b = new Desk([
      [5, 1, 'T+1', 'T-1'],
      [9, 1, 'T+2', 'T-2'],
    ]);
    b.run();
    expect(b.says()).toEqual(['Short circuit: + is wired to another supply. Power cut.']);
    // The same voltage side by side is only more current.
    b.doc.supplies![1].volts = 5;
    b.run();
    expect(b.says()).toEqual([]);
    expect(b.v('T+30')).toBe(5);
  });

  it('run an op-amp that swings both ways', () => {
    const b = split();
    b.chip('u', 'LM741', 20, false);
    const pin = (n: number, k = 0): string => {
      const hole = pinHole('LM741', 20, n);
      return `${(hole[0] <= 'e' ? 'abcd' : 'jihg')[k]}${hole.slice(1)}`;
    };
    b.wire(pin(7), 'T+20').wire(pin(4), 'B-25').wire(pin(3), 'T-26');
    // −10 times what's on f40, from a divider between the 0 V and the − supply.
    b.part('r1', 'resistor', ['f40', pin(2)], { value: 1000 }).part('r2', 'resistor', [pin(2, 1), pin(6)], {
      value: 10_000,
    });
    b.part('d1', 'resistor', ['g40', 'g45'], { value: 100 }).wire('h45', 'T-40');
    b.part('d2', 'resistor', ['i40', 'i50'], { value: 2300 }).wire('h50', 'B-45');
    b.run();
    const input = b.v('j40');
    expect(input).toBeCloseTo(-0.5, 1);
    expect(b.v(pin(6, 1))).toBeCloseTo(-10 * input, 1);
    expect(b.says()).toEqual([]);
  });
});
