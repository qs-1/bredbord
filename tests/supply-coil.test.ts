// A bench supply's current limit with a coil on it, whose current can't jump: what's expected is worked out by hand.

import { describe, expect, it } from 'vitest';
import type { SupplyDoc } from '../src/engine/circuit';
import { windingOhms } from '../src/engine/parts';
import type { Motor } from '../src/engine/sim/modules/motor';
import type { SupplyReading } from '../src/engine/sim/simulator';
import { Bench, h } from './helpers/bench';

/** Bench supplies on a board, each by its volts, its limit and where its + and − go. */
class Desk extends Bench {
  constructor(...supplies: [volts: number, limit: number, plus: string, minus: string][]) {
    super(false);
    this.doc.parts.length = 0;
    this.doc.supplies = supplies.map(([volts, limit], i): SupplyDoc => ({ id: `s${i}`, x: -150, z: 0, volts, limit }));
    supplies.forEach(([, , plus, minus], i) =>
      this.doc.wires.push(
        { id: `p${i}`, a: { board: `s${i}`, hole: '+' }, b: h(plus), color: 'red' },
        { id: `m${i}`, a: { board: `s${i}`, hole: '-' }, b: h(minus), color: 'black' },
      ),
    );
  }
  gives(i = 0): SupplyReading {
    return this.sim.snapshot().supplies.get(`s${i}`)!;
  }
  /** What goes through the coil `l`. */
  coil(): number {
    return this.sim.snapshot().inductors.get('l')!;
  }
  says(): string[] {
    return this.sim.snapshot().problems.map((p) => p.message);
  }
  /** What it gives at each of so many frames. */
  frames(n: number): SupplyReading[] {
    return Array.from({ length: n }, () => {
      this.sim.advance(1 / 60);
      this.sim.frame();
      return this.gives();
    });
  }
}
const one = (volts: number, limit: number): Desk => new Desk([volts, limit, 'T+5', 'T-5']);
const inLine = (b: Desk, ohms: number, henries: number): Desk => {
  b.part('r', 'resistor', ['T+10', 'a10'], { value: ohms });
  b.part('l', 'inductor', ['b10', 'T-12'], { value: henries });
  return b;
};

describe('a bench supply with a coil on it', () => {
  it('holds its current at the limit, without jumping, and says so', () => {
    const b = inLine(one(5, 0.1), 10, 10e-3);
    const ohms = 10 + windingOhms(10e-3);
    b.run();
    // It fills as fast as the 5 V has it, and then no further.
    for (let k = 1; k <= 40; k++) {
      b.sim.advance(2e-5);
      const free = (5 / ohms) * (1 - Math.exp((-b.sim.time * ohms) / 10e-3));
      // Read between two steps, it's on a straight line from one to the other.
      expect(Math.abs(b.coil() - Math.min(0.1, free))).toBeLessThan(0.002);
      expect(b.gives().amps).toBeLessThan(0.1 + 1e-6);
    }
    for (const { volts, amps, cc } of b.frames(40)) {
      expect(amps).toBeCloseTo(0.1, 5);
      expect(volts).toBeCloseTo(0.1 * ohms, 2);
      expect(cc).toBe(true);
    }
    expect(b.v('T+20')).toBeCloseTo(0.1 * ohms, 2);
    expect(b.says()).toEqual(['At its current limit: giving 2.3 V of the 5 V set.']);
  });

  it('holds it with nothing but the coil', () => {
    const b = one(5, 0.5).part('l', 'inductor', ['T+10', 'T-10'], { value: 1e-3 });
    b.run();
    const ohms = windingOhms(1e-3);
    const full = (1e-3 / ohms) * -Math.log(1 - (0.5 * ohms) / 5);
    for (const share of [0.25, 0.5, 0.9, 1.1, 1.5, 3, 30]) {
      b.sim.advance(share * full - b.sim.time);
      const free = (5 / ohms) * (1 - Math.exp((-b.sim.time * ohms) / 1e-3));
      expect(Math.abs(b.coil() - Math.min(0.5, free))).toBeLessThan(0.01);
    }
    for (const { volts, amps, cc } of b.frames(10)) {
      expect(amps).toBeCloseTo(0.5, 5);
      expect(volts).toBeCloseTo(0.5 * ohms, 2);
      expect(cc).toBe(true);
    }
  });

  it('holds it with a capacitor on it as well', () => {
    const b = inLine(one(5, 0.1), 10, 10e-3).part('c', 'cap-electrolytic', ['T+20', 'T-20'], { value: 1e-4 });
    b.run();
    // The capacitor takes nearly all of it to begin with: a volt a millisecond.
    b.sim.advance(5e-4);
    expect(b.gives().amps).toBeCloseTo(0.1, 5);
    expect(b.v('T+20')).toBeGreaterThan(0.4);
    expect(b.v('T+20')).toBeLessThan(0.51);
    for (const { amps, cc } of b.frames(30)) expect([amps.toFixed(4), cc]).toEqual(['0.1000', true]);
    expect(b.gives().volts).toBeCloseTo(2.3, 2);
  });

  it('holds it while a motor behind a coil gets up to speed', () => {
    const b = one(5, 0.1);
    b.part('l', 'inductor', ['T+10', 'a20'], { value: 10e-3 })
      .part('m', 'motor-dc', ['b20', 'a21'])
      .wire('b21', 'T-20');
    b.run();
    let was = 0;
    for (const { volts, amps, cc } of b.frames(20)) {
      expect(amps).toBeCloseTo(0.1, 4);
      expect(cc).toBe(true);
      expect(volts).toBeGreaterThan(was - 0.02);
      was = volts;
    }
    // Its 9 Ω and the coil's wire at 100 mA, and 4.64 mV for each radian a second.
    const { speed } = b.sim.snapshot().modules.get('m') as Motor;
    expect(speed).toBeGreaterThan(100);
    expect(was).toBeCloseTo(0.1 * (9 + windingOhms(10e-3)) + 4.64e-3 * speed, 1);
    expect(b.says().some((m) => m.startsWith('At its current limit'))).toBe(true);
  });

  it('gives its voltage while that takes less', () => {
    const b = inLine(one(5, 1), 10, 10e-3);
    b.run();
    b.sim.advance(0.05);
    expect(b.gives()).toMatchObject({ volts: 5, cc: false });
    expect(b.gives().amps).toBeCloseTo(5 / (10 + windingOhms(10e-3)), 4);
    expect(b.v('T+20')).toBeCloseTo(5, 2);
    expect(b.says()).toEqual([]);
  });

  it('lets a coil’s current go round by itself when its limit is turned down', () => {
    const b = inLine(one(5, 1), 10, 1e-3);
    b.run();
    b.sim.advance(0.01);
    expect(b.coil()).toBeCloseTo(5 / (10 + windingOhms(1e-3)), 3);
    b.doc.supplies![0].limit = 0.1;
    b.run();
    expect(b.v('T+20')).toBeGreaterThan(-1.2);
    expect(b.gives().amps).toBeCloseTo(0.1, 5);
    b.sim.advance(0.005);
    expect(b.coil()).toBeCloseTo(0.1, 4);
    expect(b.says().filter((m) => m.includes('cut off'))).toEqual([]);
  });

  it('holds it below 0 V too, and leaves the supply above as it is', () => {
    const b = new Desk([12, 0.1, 'T+1', 'T-1'], [12, 0.1, 'T-2', 'B-1']);
    b.part('a', 'resistor', ['T+10', 'T-10'], { value: 1000 });
    b.part('r', 'resistor', ['T-20', 'a10'], { value: 10 }).part('l', 'inductor', ['b10', 'B-20'], { value: 10e-3 });
    b.run();
    for (let k = 0; k < 10; k++) {
      b.sim.advance(1 / 60);
      expect(b.gives(1).amps).toBeCloseTo(0.1, 5);
      expect(b.v('B-30')).toBeCloseTo(-2.3, 2);
      expect(b.v('T+30')).toBe(12);
    }
    expect(b.gives(0)).toMatchObject({ volts: 12, cc: false });
  });
});
