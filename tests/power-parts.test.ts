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

  it('gives a load under its source what’s on its gate less a bit under 2 V', () => {
    const b = on(12)
      .part('m', 'IRLZ44N', ['a10', 'a11', 'a12'])
      .toRail('b11', 'T+')
      .part('r', 'resistor', ['b12', 'b18'], { value: 100 })
      .toRail('c18', 'T-');
    // 5 V on the gate.
    b.part('r1', 'resistor', ['b10', 'b20'], { value: 5000 }).toRail('c20', 'T-');
    b.part('r2', 'resistor', ['c10', 'c25'], { value: 7000 }).toRail('d25', 'T+');
    const r = run(b);
    // A square law: 12/2 · (5 − v − 1.7)² amps go through the 100 Ω.
    expect(r.volts(h('c12'))).toBeCloseTo(3.23, 2);
    expect(r.settled).toBe(true);
    expect(r.problems).toEqual([]);
    // Fed from its own drain, it sits where it just conducts.
    const self = on(9).part('m', 'IRLZ44N', ['a10', 'a11', 'a12']).toRail('b12', 'T-').wire('b10', 'b11');
    self.part('r', 'resistor', ['c11', 'c18'], { value: 1000 }).toRail('d18', 'T+');
    const s = run(self);
    expect(s.volts(h('d11'))).toBeCloseTo(1.735, 2);
    expect(s.settled).toBe(true);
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
    const tenOhms = regulated('L7805', 12, 10);
    run(tenOhms);
    tenOhms.sim.advance(0.5);
    const hot = tenOhms.sim.snapshot();
    expect(hot.problems.map((p) => p.message)).toContain('Too hot: 3.5 W, limit 2.5 W without a heatsink.');
    const b = regulated('L7805', 9, 0.1);
    const r = run(b);
    expect(r.supplies.get('s')!.amps).toBeLessThan(1.6);
    expect(out(r)).toBeLessThan(0.3);
    b.doc.parts[1].value = 100;
    expect(out(run(b))).toBeCloseTo(5, 2);
  });

  it('fills the capacitor on its output to its voltage and no further', () => {
    const b = regulated('L7805', 9, 100);
    b.part('c', 'cap-electrolytic', ['d12', 'd25'], { value: 1e-4 }).toRail('e25', 'T-');
    b.part('ci', 'cap-electrolytic', ['c10', 'c26'], { value: 1e-4 }).toRail('d26', 'T-');
    run(b);
    b.sim.advance(1e-4);
    // At the 1.5 A it can give, about.
    expect(b.v('b30')).toBeGreaterThan(1);
    expect(b.v('b30')).toBeLessThan(1.7);
    b.sim.advance(0.5);
    expect(b.v('b30')).toBeCloseTo(5, 2);
    const r = b.sim.snapshot();
    expect(r.supplies.get('s')!.amps).toBeCloseTo(0.0545, 2);
    expect(r.problems).toEqual([]);
  });

  it('says so when its input is too low, with a capacitor on its output too, and lets it be', () => {
    const b = regulated('L7805', 5, 1000);
    b.part('c', 'cap-electrolytic', ['d12', 'd25'], { value: 1e-4 }).toRail('e25', 'T-');
    run(b);
    b.sim.advance(0.5);
    const said = (b.sim.snapshot().modules.get('u') as { says(): string }).says();
    expect(said).toBe('Input too low: giving 3.3 V');
    expect(b.sim.nextEventTime).toBe(Infinity);
  });

  it('makes do with an input that can’t give it enough', () => {
    // 100 Ω before it leaves it (12 − v) / 100 amps, of which 30 Ω after it gets v less what it loses.
    const b = regulated('L7805', 12, 30);
    b.doc.wires = b.doc.wires.filter((w) => ![w.a.hole, w.b.hole].includes('b10'));
    b.part('rs', 'resistor', ['b10', 'b5'], { value: 100 }).toRail('c5', 'T+', 5);
    const r = run(b);
    expect(r.settled).toBe(true);
    expect(r.volts(h('c10'))).toBeCloseTo(4.06, 1);
    expect(out(r)).toBeCloseTo(2.32, 1);
    // And a supply at its limit lets its voltage down till it takes no more than that.
    const s = regulated('L7805', 9, 10);
    s.doc.supplies![0].limit = 0.2;
    const held = run(s).supplies.get('s')!;
    expect(held.amps).toBeCloseTo(0.2, 2);
    expect(held.volts).toBeCloseTo(3.8, 0);
  });

  it('lets something higher hold its output up', () => {
    const b = regulated('L7805', 9, 1e6);
    b.doc.supplies!.push({ id: 's2', x: 150, z: 0, volts: 6, limit: 1 });
    b.doc.wires.push({ id: 's2p', a: { board: 's2', hole: '+' }, b: h('j40'), color: 'red' });
    b.doc.wires.push({ id: 's2m', a: { board: 's2', hole: '-' }, b: h('T-2'), color: 'black' });
    b.part('r2', 'resistor', ['i40', 'i45'], { value: 100 }).wire('h45', 'c30');
    const r = run(b);
    expect(r.settled).toBe(true);
    expect(out(r)).toBeCloseTo(6, 2);
  });

  it('makes up its mind when something holds its output only just higher', () => {
    // Half a microvolt over its own voltage, by way of next to nothing: neither side of it is quite right.
    const b = regulated('L7805', 9, 1e6);
    b.doc.supplies!.push({ id: 's2', x: 150, z: 0, volts: 5.0000005, limit: 1 });
    b.doc.wires.push({ id: 's2p', a: { board: 's2', hole: '+' }, b: h('j40'), color: 'red' });
    b.doc.wires.push({ id: 's2m', a: { board: 's2', hole: '-' }, b: h('T-2'), color: 'black' });
    b.part('r2', 'resistor', ['i40', 'i45'], { value: 0.01 }).wire('h45', 'c30');
    const r = run(b);
    expect(r.settled).toBe(true);
    expect(out(r)).toBeCloseTo(5, 5);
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
