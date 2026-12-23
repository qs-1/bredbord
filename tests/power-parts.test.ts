// The power parts: a Zener, a MOSFET and the regulators, in circuits people use them in.

import { describe, expect, it } from 'vitest';
import { Connectivity } from '../src/engine/netlist';
import type { SimResult } from '../src/engine/sim/simulator';
import { Bench, h } from './helpers/bench';

/** A board fed from a bench supply on its top rails. */
const on = (volts: number, limit = 3): Bench => {
  const b = new Bench(false);
  b.doc.parts = [];
  b.doc.supplies = [{ id: 's', x: -150, z: 0, volts, limit }];
  b.doc.wires.push({ id: 'ws1', a: { board: 's', hole: '+' }, b: h('T+1'), color: 'red' });
  b.doc.wires.push({ id: 'ws2', a: { board: 's', hole: '-' }, b: h('T-1'), color: 'black' });
  return b;
};
const run = (b: Bench): SimResult => b.sim.run(b.doc, new Connectivity(b.doc), new Set(), true);
const set = (b: Bench, volts: number): SimResult => ((b.doc.supplies![0].volts = volts), run(b));

describe('a Zener diode', () => {
  it('holds 5.1 V backwards, and is a diode forwards', () => {
    const b = on(9).part('r', 'resistor', ['a10', 'a15'], { value: 470 }).toRail('b10', 'T+');
    b.part('z', '1N4733A', ['a20', 'b15']).toRail('b20', 'T-');
    expect(run(b).volts(h('c15'))).toBeCloseTo(5.16, 1);
    expect(set(b, 4).volts(h('c15'))).toBeCloseTo(4, 2);
    b.doc.parts[1].pins.reverse();
    expect(set(b, 9).volts(h('c15'))).toBeCloseTo(0.72, 1);
  });
});

describe('a MOSFET', () => {
  /** A 10 Ω load from + to the drain, the source on −, and the gate brought out to column 30. */
  const switched = (volts: number): Bench =>
    on(volts)
      .part('m', 'IRLZ44N', ['a10', 'a11', 'a12'])
      .part('r', 'resistor', ['b11', 'b18'], { value: 47 })
      .toRail('c18', 'T+')
      .toRail('b12', 'T-')
      .wire('b10', 'a30');

  it('joins drain to source with 5 V on its gate, and lets go without', () => {
    const b = switched(5).toRail('b30', 'T+');
    const r = run(b);
    expect(r.volts(h('c11'))).toBeLessThan(0.01);
    expect((r.modules.get('m') as { says(): string }).says()).toBe('On');
    b.doc.wires.pop();
    // Nothing drains a gate: it stays on.
    expect(run(b).volts(h('c11'))).toBeLessThan(0.01);
    b.part('pull', 'resistor', ['b30', 'b36'], { value: 10_000 }).toRail('c36', 'T-');
    expect(run(b).volts(h('c11'))).toBeCloseTo(5, 3);
  });

  it('is only partly on with too little, and settles there', () => {
    const b = on(12)
      .part('m', 'IRLZ44N', ['a10', 'a11', 'a12'])
      .part('r', 'resistor', ['b11', 'b18'], { value: 22 })
      .toRail('c18', 'T+')
      .toRail('b12', 'T-');
    // 1.86 V on the gate.
    b.part('r1', 'resistor', ['b10', 'b20'], { value: 1000 }).toRail('c20', 'T-');
    b.part('r2', 'resistor', ['c10', 'c25'], { value: 5450 }).toRail('d25', 'T+');
    const r = run(b);
    expect(r.settled).toBe(true);
    expect(r.volts(h('c11'))!).toBeGreaterThan(5);
    expect(r.volts(h('c11'))!).toBeLessThan(11);
    b.sim.advance(0.01);
    expect(b.sim.snapshot().settled).toBe(true);
  });

  it('conducts backwards through the diode in it', () => {
    const b = switched(5);
    // Drain and source swapped round.
    b.doc.parts[0].pins = ['a10', 'a12', 'a11'].map(h);
    expect(run(b).volts(h('c11'))).toBeCloseTo(0.7, 1);
  });
});

describe('a voltage regulator', () => {
  const regulated = (def: 'L7805' | 'LD1117V33', volts: number, ohms: number): Bench => {
    const [vin, gnd, out] = def === 'L7805' ? [10, 11, 12] : [12, 10, 11];
    const b = on(volts).part('u', def, ['a10', 'a11', 'a12']).toRail(`b${vin}`, 'T+').toRail(`b${gnd}`, 'T-');
    return b
      .part('r', 'resistor', [`b${out}`, 'b20'], { value: ohms })
      .toRail('c20', 'T-')
      .wire(`c${out}`, 'a30');
  };
  const out = (r: SimResult): number => r.volts(h('b30'))!;

  it('gives its voltage whatever its input, and takes what it gives from it', () => {
    const b = regulated('L7805', 9, 100);
    for (const volts of [9, 12, 7.2]) {
      const r = set(b, volts);
      expect(out(r)).toBeCloseTo(5, 2);
      expect(r.supplies.get('s')!.amps).toBeCloseTo(0.05 + volts / 2000, 3);
      expect(r.problems).toEqual([]);
    }
    expect(out(run(regulated('LD1117V33', 5, 100)))).toBeCloseTo(3.3, 2);
  });

  it('can’t give more than it gets', () => {
    const b = regulated('L7805', 5, 1000);
    const v = out(run(b));
    expect(v).toBeGreaterThan(2.8);
    expect(v).toBeLessThan(3.6);
    expect(out(set(b, 0))).toBeCloseTo(0, 2);
    expect(out(set(b, 9))).toBeCloseTo(5, 2);
  });

  it('gets hot, and gives no more than it can into a short', () => {
    const hot = run(regulated('L7805', 12, 10));
    expect(hot.problems.map((p) => p.message)).toContain('Too hot: 3.5 W, limit 2.5 W without a heatsink.');
    const b = regulated('L7805', 9, 0.1);
    const r = run(b);
    expect(r.supplies.get('s')!.amps).toBeLessThan(1.6);
    expect(out(r)).toBeLessThan(0.3);
    b.doc.parts[1].value = 100;
    expect(out(run(b))).toBeCloseTo(5, 2);
  });

  it('runs chips, and doesn’t mind something else holding its output up', () => {
    const b = regulated('L7805', 9, 1000).wire('c30', 'B+1');
    b.doc.wires.push({ id: 'g', a: h('T-50'), b: h('B-50'), color: 'black' });
    b.chip('u2', '74LS00', 39, false);
    b.toRail('j40', 'B-', 40).toRail('j41', 'B-', 44);
    b.wire('a40', 'j30').wire('b30', 'f30');
    b.wire('g46', 'B-49');
    const r = run(b);
    expect(r.chips.get('u2')!.powered).toBe(true);
    // A 74LS chip's high.
    expect(r.volts(h('g42'))).toBeCloseTo(3.6, 1);
    b.doc.parts.push({ id: 'pwr', def: 'power', pins: ['T+49', 'T-49', 'B+49', 'B-48'].map(h), state: 1 });
    b.doc.wires = b.doc.wires.filter((w) => w.id !== 'ws1');
    b.doc.wires.push({ id: 'ws1', a: { board: 's', hole: '+' }, b: h('d10'), color: 'red' });
    expect(run(b).settled).toBe(true);
  });
});
