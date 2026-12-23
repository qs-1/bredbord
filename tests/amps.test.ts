import { describe, expect, it } from 'vitest';
import { Network, type AmpLimits } from '../src/engine/sim/electrical';

/** An op-amp on ±10 V that gets all the way to both, and a comparator that can only pull down to 0 V. */
const RAILS: AmpLimits = { high: 10, low: -10, mid: 0, source: 0.02, sink: 0.02 };
const PULL_DOWN: AmpLimits = { high: 100, low: 0, mid: 0, source: 0, sink: 0.016 };
const [GAIN, OUT] = [1e5, 1 / 50];

/** Nets by name: 0 V, 10 V and an input first, which are held. */
class Rig {
  readonly names = ['0', '+', 'in', 'a', 'b', 'c', 'd', 'e', 'f'];
  readonly net: Network;
  t = 0;
  events = 0;
  constructor(input: number) {
    this.net = new Network(this.names.length, new Map([0, 10, input].map((v, i) => [i, v])));
  }
  n(name: string): number {
    return this.names.indexOf(name);
  }
  r(a: string, b: string, ohms: number): this {
    this.net.addBranch(this.n(a), this.n(b), 1 / ohms);
    return this;
  }
  c(a: string, b: string, farads: number, volts = 0): this {
    this.net.addCapacitor(this.n(a), this.n(b), farads, volts);
    return this;
  }
  amp(plus: string, minus: string, out: string, limits = RAILS): this {
    this.net.setAmp(this.net.addAmp(this.n(plus), this.n(minus), this.n(out), GAIN, OUT), limits);
    return this;
  }
  go(): this {
    this.net.compile(0);
    return this;
  }
  input(volts: number): this {
    this.net.advanceTo(this.t);
    this.net.setFixed(2, volts);
    this.net.solveDirty(this.t, () => {});
    return this;
  }
  /** Runs on, looking every `every` seconds. */
  look(seconds: number, every: number, each: (t: number) => void): this {
    for (const end = this.t + seconds; this.t < end;) each(this.run(every).t);
    return this;
  }
  run(seconds: number, each: (t: number) => void = () => {}): this {
    const { net } = this;
    const end = this.t + seconds;
    for (;;) {
      net.predict(this.t, () => {});
      const next = net.nextEvent();
      if (next > end) break;
      this.t = next;
      net.advanceTo(next);
      net.fire(next, () => {});
      net.solveDirty(next, () => {});
      each(next);
      if (++this.events > 20_000) throw new Error(`stuck at ${next}`);
    }
    this.t = end;
    net.advanceTo(end);
    return this;
  }
  v(name: string): number {
    return this.net.volts[this.n(name)];
  }
}

describe('op-amps', () => {
  it('follow, and amplify by their resistors, till they run out of volts or amps', () => {
    const follower = new Rig(3).amp('in', 'a', 'a').r('a', '0', 1000).go();
    expect(follower.v('a')).toBeCloseTo(3, 3);
    // 100 ohms at 3 V would take 30 mA, and it has 20.
    expect(new Rig(3).amp('in', 'a', 'a').r('a', '0', 100).go().v('a')).toBeCloseTo(2, 3);
    const inverting = new Rig(0.5).amp('0', 'a', 'b').r('in', 'a', 1000).r('a', 'b', 10_000).go();
    expect(inverting.v('b')).toBeCloseTo(-5, 2);
    expect(inverting.input(-2).v('b')).toBeCloseTo(9.95, 1);
    expect(inverting.input(0.1).v('b')).toBeCloseTo(-1, 2);
    const other = new Rig(0.5).amp('in', 'a', 'b').r('a', '0', 1000).r('a', 'b', 9000).go();
    expect(other.v('b')).toBeCloseTo(5, 2);
  });

  it('remember which way they went with feedback to the + side, and turn at both edges', () => {
    // Turns at ±10·1/(1+9) = ±1 V.
    const schmitt = new Rig(0).amp('a', 'in', 'b').r('a', '0', 1000).r('a', 'b', 9000).go();
    const seen = [2, 0.5, -0.5, -0.9, -1.1, -0.5, 0.9, 1.1, 0].map((v) => Math.sign(schmitt.input(v).v('b')));
    expect(seen).toEqual([-1, -1, -1, -1, 1, 1, 1, -1, -1]);
    // Two of them in the same circuit, each by itself.
    const two = new Rig(0)
      .amp('a', 'in', 'b')
      .r('a', '0', 1000)
      .r('a', 'b', 9000)
      .amp('c', 'in', 'd')
      .r('c', '0', 1000)
      .r('c', 'd', 4000)
      .r('b', 'd', 1e6)
      .go();
    const both = [3, -1.5, -2.5, 1.5, 2.5].map((v) => (two.input(v), [two.v('b'), two.v('d')].map(Math.sign)));
    expect(both).toEqual([
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
      [-1, -1],
    ]);
  });

  it('pull down or let go, as a comparator', () => {
    const rig = new Rig(3).amp('in', 'a', 'b', PULL_DOWN).r('+', 'a', 1000).r('a', '0', 1000);
    rig.r('b', '+', 10_000).go();
    expect(rig.v('b')).toBeLessThan(0.2);
    expect(rig.input(7).v('b')).toBeCloseTo(10, 5);
    const open = new Rig(7).amp('in', '0', 'b', PULL_DOWN).go();
    expect(open.v('b')).toBeNaN();
    expect(open.input(-1).v('b')).toBeCloseTo(0, 5);
  });

  it('integrate, and stop at the end of their range', () => {
    const rig = new Rig(1).amp('0', 'a', 'b').r('in', 'a', 10_000).c('a', 'b', 1e-6).go();
    // 1 V into 10 kΩ and 1 µF is 100 V a second.
    expect(rig.run(0.05).v('b')).toBeCloseTo(-5, 2);
    expect(rig.run(0.2).v('b')).toBeCloseTo(-10, 5);
    expect(rig.input(-1).run(0.02).v('b')).toBeGreaterThan(-10);
  });

  it('swing by themselves at the rate their resistor and capacitor say', () => {
    const [R, C] = [10_000, 1e-7];
    const rig = new Rig(0).amp('a', 'b', 'c').r('a', 'c', 1000).r('a', '0', 1000).r('b', 'c', R).c('b', '0', C, 0.1);
    const turns: number[] = [];
    let was = 0;
    rig.go().look(0.05, 5e-6, (t) => {
      const now = Math.sign(rig.v('c'));
      if (now !== was && now) turns.push(t);
      was = now;
    });
    const period = (turns.at(-1)! - turns[4]) / ((turns.length - 5) / 2);
    // Crossing 20 V at half a volt a microsecond takes a while, too, though the capacitor doesn't wait for all of it.
    const [charging, crossing] = [2 * R * C * Math.log(3), 2 * (20 / 5e5)];
    expect(period).toBeGreaterThan(charging + crossing / 2);
    expect(period).toBeLessThan(charging + crossing);
  });

  it('make a triangle and a square between two of them', () => {
    // An integrator (b) and what it's compared with (d): slopes of 10 V / (10 kΩ · 1 µF), turning at ±5 V.
    const rig = new Rig(0).amp('0', 'a', 'b').r('d', 'a', 10_000).c('a', 'b', 1e-6);
    rig.amp('c', '0', 'd').r('b', 'c', 1000).r('c', 'd', 2000).go();
    let [low, high, turns, was] = [0, 0, 0, 0];
    rig.look(0.2, 1e-4, () => {
      low = Math.min(low, rig.v('b'));
      high = Math.max(high, rig.v('b'));
      if (Math.sign(rig.v('d')) !== was) turns++;
      was = Math.sign(rig.v('d'));
    });
    // A little under 5 V, for what the output's own 50 ohms take.
    expect(high).toBeCloseTo(4.85, 1);
    expect(low).toBeCloseTo(-4.85, 1);
    expect(turns).toBeGreaterThan(17);
    expect(turns).toBeLessThan(24);
  });

  it('ring as a two-pole filter does', () => {
    // Sallen–Key at unity gain: ω = 1/(R·√(C1·C2)), Q = ½·√(C1/C2).
    const [R, C1, C2] = [10_000, 1e-6, 4e-8];
    const rig = new Rig(0).amp('b', 'c', 'c').r('in', 'a', R).r('a', 'b', R).c('a', 'c', C1).c('b', '0', C2).go();
    rig.input(1);
    const w = 1 / (R * Math.sqrt(C1 * C2));
    const zeta = 1 / Math.sqrt(C1 / C2);
    const wd = w * Math.sqrt(1 - zeta * zeta);
    for (let i = 1; i <= 40; i++) {
      rig.run(0.0005);
      const { t } = rig;
      const wanted =
        1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + (zeta / Math.sqrt(1 - zeta ** 2)) * Math.sin(wd * t));
      expect(rig.v('c')).toBeCloseTo(wanted, 2);
    }
  });

  it('settle as two equal stages do, which has no ordinary answer', () => {
    const [R, C] = [10_000, 1e-7];
    const rig = new Rig(0).r('in', 'a', R).c('a', '0', C).amp('a', 'b', 'b').r('b', 'c', R).c('c', '0', C).go();
    rig.input(5);
    for (let i = 1; i <= 10; i++) {
      const x = rig.run(0.0005).t / (R * C);
      expect(rig.v('c')).toBeCloseTo(5 * (1 - (1 + x) * Math.exp(-x)), 2);
    }
  });

  it('grow into a tone in a Wien bridge', () => {
    const [R, C] = [10_000, 1e-8];
    // A gain of 3.3, a little over the 3 it takes.
    const rig = new Rig(0).amp('a', 'b', 'c').r('b', '0', 1000).r('b', 'c', 2300);
    rig.c('c', 'd', C, 0.01).r('d', 'a', R).r('a', '0', R).c('a', '0', C).go();
    rig.run(0.02);
    const crossings: number[] = [];
    let was = rig.v('c');
    let peak = 0;
    for (let i = 0; i < 4000; i++) {
      const now = rig.run(5e-6).v('c');
      if (was < 0 && now >= 0) crossings.push(rig.t);
      peak = Math.max(peak, now);
      was = now;
    }
    expect(peak).toBeCloseTo(9.84, 1);
    const hz = (crossings.length - 1) / (crossings.at(-1)! - crossings[0]);
    // Clipping slows it down by a few percent.
    expect(hz * 2 * Math.PI * R * C).toBeGreaterThan(0.93);
    expect(hz * 2 * Math.PI * R * C).toBeLessThan(1.01);
  });
});
