// The bench signal generator, wired into circuits on a board.

import { describe, expect, it } from 'vitest';
import { Checker } from '../src/engine/check';
import type { GeneratorDoc } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { GENERATOR_USUAL, withinReach } from '../src/engine/generator';
import { mergeInto } from '../src/engine/merge';
import { Connectivity } from '../src/engine/netlist';
import { Bench, h } from './helpers/bench';

/** A board with a generator's OUT in column 10 and its GND on the top − rail, and nothing else to power it. */
function driven(set: Partial<GeneratorDoc>): Bench {
  const b = new Bench(false);
  b.doc.parts = [];
  b.doc.generators = [{ id: 'g1', x: -150, z: 0, ...GENERATOR_USUAL, ...set }];
  b.doc.wires.push({ id: 'g1o', a: { board: 'g1', hole: 'OUT' }, b: h('a10'), color: 'red' });
  b.doc.wires.push({ id: 'g1g', a: { board: 'g1', hole: 'GND' }, b: h('T-1'), color: 'black' });
  return b;
}
const start = (b: Bench): Bench => (b.sim.run(b.doc, new Connectivity(b.doc), new Set(), true), b);

/** The voltages at a hole every `step` seconds, `n` of them. */
const along = (b: Bench, hole: string, step: number, n: number): number[] =>
  Array.from({ length: n }, () => (b.sim.advance(step), b.v(hole)));

describe('a signal generator', () => {
  it('gives each of its waves, as big and as high up as it’s set', () => {
    const quarter = 1 / 4000;
    const sine = start(driven({ wave: 'sine', volts: 4, offset: 1 }));
    along(sine, 'b10', quarter, 8).forEach((v, i) => expect(v).toBeCloseTo([3, 1, -1, 1][i % 4], 6));
    const square = start(driven({ wave: 'square', volts: 5, offset: 2.5 }));
    square.sim.advance(quarter);
    along(square, 'b10', 2 * quarter, 6).forEach((v, i) => expect(v).toBeCloseTo(i % 2 ? 5 : 0, 6));
    const triangle = start(driven({ wave: 'triangle', volts: 2, offset: 0 }));
    along(triangle, 'b10', quarter, 8).forEach((v, i) => expect(v).toBeCloseTo([0, 1, 0, -1][i % 4], 4));
  });

  it('has 50 Ω in line, and nothing to give while it’s off or its GND hangs loose', () => {
    const b = driven({ wave: 'square', hz: 1, volts: 0, offset: 5 });
    b.part('r', 'resistor', ['b10', 'b15'], { value: 50 }).toRail('c15', 'T-');
    expect(start(b).v('c10')).toBeCloseTo(2.5, 6);
    b.doc.generators![0].off = true;
    expect(start(b).sim.snapshot().live).toBe(false);
    delete b.doc.generators![0].off;
    b.doc.wires = b.doc.wires.filter((w) => w.id !== 'g1g');
    expect(start(b).sim.snapshot().live).toBe(false);
  });

  it('keeps the circuit running, with next to nothing to work out for a sine', () => {
    const b = start(driven({ wave: 'sine', hz: 50_000 }));
    expect(b.sim.active).toBe(true);
    const at = b.sim.netOf(h('b10'));
    const curve = b.sim.netCurve(at)!;
    expect(curve.turns).toBeCloseTo(2 * Math.PI * 50_000, 3);
    expect([curve.middle, curve.reach]).toEqual([2.5, 2.5].map((v) => expect.closeTo(v, 6)));
    let events = 0;
    b.sim.watcher = () => events++;
    b.sim.advance(1);
    expect(events).toBe(0);
  });

  it('clocks a chip, and goes through an RC filter as it should', () => {
    const b = driven({ wave: 'square', hz: 1000 });
    b.doc.parts.push({ id: 'pwr', def: 'power', pins: ['T+1', 'T-2', 'B+1', 'B-1'].map(h), state: 1 });
    b.chip('u', '74LS74', 29);
    // Its first half: D from /Q, clocked by the generator, clear and set high.
    b.wire('g32', 'e10').wire('g31', 'g35').toRail('g30', 'B+', 20).toRail('g33', 'B+', 24);
    start(b);
    b.sim.advance(0.1);
    const q = b.sim.netOf(h('h34'));
    expect(b.sim.edges(q).rises).toBeGreaterThanOrEqual(49);
    expect(b.sim.edges(q).rises).toBeLessThanOrEqual(51);

    const rc = driven({ wave: 'sine', hz: 159.155, volts: 2, offset: 0 });
    rc.part('r', 'resistor', ['b10', 'b15'], { value: 950 }).part('c', 'cap-ceramic', ['c15', 'c20'], { value: 1e-6 });
    rc.toRail('d20', 'T-');
    start(rc).sim.advance(0.05);
    // At its corner: down to 0.707 of it.
    expect(Math.max(...along(rc, 'e15', 1e-5, 700))).toBeCloseTo(Math.SQRT1_2, 3);
  });

  it('is no reason for a hint, wired up', () => {
    const b = driven({ wave: 'sine' });
    b.part('r', 'resistor', ['b10', 'b15'], { value: 1000 }).toRail('c15', 'T-');
    start(b);
    expect(new Checker(b.doc, new Connectivity(b.doc)).hints(b.sim.snapshot())).toEqual([]);
  });

  it('stays within what its knobs reach, and is kept and copied with its circuit', () => {
    const set = { hz: 5e9, volts: 18, offset: -7 };
    expect(withinReach(set)).toEqual({ hz: 1e6, volts: 18, offset: -1 });
    const b = driven({ wave: 'triangle', hz: 1234.5678 });
    const { doc, notes } = readDoc(JSON.parse(JSON.stringify(b.doc))) as { doc: typeof b.doc; notes: string[] };
    expect(notes).toEqual([]);
    expect(doc.generators).toEqual([{ ...b.doc.generators![0], hz: 1235 }]);
    expect(doc.wires).toHaveLength(2);
    const odd = readDoc({ ...b.doc, generators: [{ id: 'g1', x: 0, z: 0, wave: 'sawtooth' }] }) as {
      doc: typeof b.doc;
    };
    expect(odd.doc.generators![0]).toMatchObject(GENERATOR_USUAL);
    const merged = mergeInto(doc, b.doc, 0, 300);
    expect(doc.generators).toHaveLength(2);
    expect(merged.instruments).toEqual([doc.generators![1].id]);
    expect(doc.wires[2].a.board).toBe(doc.generators![1].id);
  });
});
