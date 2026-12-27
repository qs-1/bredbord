// The solver that goes in small steps, by itself: against a plain reference that shares nothing with it, and against
// what can be worked out by hand.

import { describe, expect, it } from 'vitest';
import { Stepped, THERMAL } from '../src/engine/sim/stepped/stepped';
import { reference, tone, type Element } from './helpers/reference';
import { amplifier, D, fuzzFace, Q, readings, rig, sine, stages, steady } from './helpers/stepped-rig';

const PER = 200;
/** A circuit's tone over the last `turns` of 1 kHz before `until`, from the solver and from the reference. */
function both({ nets, els, waves, out }: ReturnType<typeof amplifier>, until: number, turns = 5) {
  const from = until - turns / 1000 + 1e-3 / PER;
  const s = rig(nets, els, waves);
  const mine = tone(readings(s, out - 1, from, until, 1e-3 / PER), PER);
  return { s, mine, real: tone(reference(nets, els, 1e-3 / PER, from, until, out), PER) };
}
const within = (a: number, b: number, share: number): void => expect(Math.abs(a - b)).toBeLessThan(share * Math.abs(b));

/** Parts thrown together: what a person might try, and a good deal nobody would. */
function anyCircuit(seed: number, made: boolean): { s: Stepped; m: number } {
  const next = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const upTo = (n: number): number => Math.floor(next() * n);
  const between = (a: number, b: number): number => a * (b / a) ** next();
  const valves = Math.max(0, (Math.abs(seed) % 9) - 6);
  const m = 3 + upTo(9);
  // 0 V, 9 V and −9 V are held.
  const s = new Stepped(m, [0, 9, -9], made);
  const other = (...but: number[]): number => {
    for (;;) {
      const n = upTo(m + 3);
      if (!but.includes(n)) return n;
    }
  };
  const [diodes, transistors, amps, caps] = [upTo(4), upTo(5), upTo(3), upTo(5)];
  s.source(0, 1 / 50, sine(between(0.005, 5), between(50, 5000)));
  for (let i = 0; i < m; i++) s.conductance(i, i ? upTo(i) : m, 1 / between(100, 1e5));
  for (let i = 0; i < diodes; i++) {
    const a = upTo(m);
    s.diode(a, other(a), { amps: D.is, volts: 0, slope: D.slope, ohms: 0.568 });
  }
  // In every third one, a valve or two: a chip's output that only gives.
  for (let i = 0; i < valves; i++) {
    const a = upTo(m);
    s.setValve(s.valve(a, other(a)), 1 / between(0.1, 1000), between(0.1, 5));
  }
  for (let i = 0; i < transistors; i++) {
    const b = upTo(m);
    const c = other(b);
    s.transistor(c, b, other(b, c), { ...Q, pnp: next() < 0.4 });
  }
  for (let i = 0; i < amps; i++) {
    const k = s.amp(other(), other(), upTo(m), { gain: 1e5, g: 1 / 50, bandwidth: 1e6, slew: 5e5 });
    s.setAmp(k, { high: 7.5, low: -7.5, mid: 0, source: 0.03, sink: 0.03 });
  }
  for (let i = 0; i < caps; i++) {
    const a = upTo(m);
    s.capacitor(a, other(a), between(1e-10, 1e-4));
  }
  s.begin(0);
  return { s, m };
}

describe('the stepped solver', () => {
  it('amplifies as a transistor does, small and large', () => {
    for (const amp of [0.001, 0.005, 0.02]) {
      const { s, mine, real } = both(amplifier(amp), 0.05);
      within(mine.height, real.height, 0.003);
      expect(mine.distortion).toBeCloseTo(real.distortion, 2);
      expect(mine.middle).toBeCloseTo(real.middle, 2);
      expect(s.work.missed).toBe(0);
      expect(s.compiled).toBe(true);
    }
    // By hand: the load over the emitter's resistor and what the transistor has of its own.
    const { mine } = both(amplifier(0.05, false), 0.04);
    expect(mine.height / 0.05).toBeGreaterThan(4.3);
    expect(mine.height / 0.05).toBeLessThan(2200 / 470);
  });

  it('distorts as two of them do, driven far past what they can follow', () => {
    for (const amp of [0.01, 0.1]) {
      const { s, mine, real } = both(fuzzFace(amp), 0.05);
      within(mine.height, real.height, 0.02);
      within(mine.distortion, real.distortion, 0.02);
      expect(s.work.missed).toBe(0);
    }
  });

  it('rounds a wave off between two diodes', () => {
    for (const amp of [0.5, 1, 5]) {
      const els: Element[] = [
        { k: 'v', a: 1, ohms: 10_000, at: (t) => amp * Math.sin(2000 * Math.PI * t) },
        { k: 'd', a: 1, b: 0, ...D },
        { k: 'd', a: 0, b: 1, ...D },
      ];
      const { mine, real } = both({ nets: 2, els, waves: [sine(amp)], out: 1 }, 0.006);
      within(mine.height, real.height, 0.003);
      expect(mine.distortion).toBeCloseTo(real.distortion, 2);
    }
  });

  it('has the same answers with code made for the circuit as without', () => {
    const { nets, els, waves, out } = fuzzFace(0.05);
    const [a, b] = [true, false].map((made) => {
      const s = rig(nets, els, waves, made);
      const read = readings(s, out - 1, 0.001, 0.02, 1e-4);
      // Only once there's been enough to do for that to be worth it.
      expect(s.compiled).toBe(made);
      return read;
    });
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 4));
  });

  it('lets current through a valve one way, as straight as a resistor, and as much as it’s set to', () => {
    for (const made of [true, false]) {
      // 9 V by way of a valve to a capacitor and 100 Ω, with a sine and a transistor there for it to have to step.
      const s = new Stepped(4, [0, 9], made);
      const k = s.valve(5, 0);
      s.capacitor(0, 4, 1e-6);
      s.conductance(0, 4, 1 / 100);
      s.source(1, 1 / 50, sine(0.01));
      s.conductance(1, 2, 1 / 1000);
      s.conductance(5, 2, 1 / 1e6);
      s.conductance(5, 3, 1 / 1000);
      s.transistor(3, 2, 4, Q);
      s.begin(0);
      let t = 0;
      const after = (seconds: number): number => {
        for (t += seconds; s.front < t;) s.ahead(s.front);
        s.read(t);
        return s.volts[0];
      };
      expect(after(1e-3)).toBeCloseTo(0, 6);
      s.setValve(k, 1 / 10, 1.7);
      s.disturb(t);
      expect(after(5e-3)).toBeCloseTo(((9 - 1.7) * 100) / 110, 5);
      expect(s.current[0]).toBeCloseTo((9 - 1.7) / 110, 6);
      // 9 V less more than it's charged to: shut, it holds nothing back and gives nothing.
      s.setValve(k, 1 / 10, 5);
      s.disturb(t);
      expect(after(3e-5)).toBeCloseTo(((9 - 1.7) * 100 * Math.exp(-0.3)) / 110, 2);
      expect(s.current[0]).toBeCloseTo(0, 9);
      expect(after(5e-3)).toBeCloseTo(((9 - 5) * 100) / 110, 5);
      s.setValve(k, 0, 0);
      s.disturb(t);
      expect(after(5e-3)).toBeCloseTo(0, 5);
      expect(s.compiled).toBe(made);
    }
  });

  it('charges a capacitor and fills a coil at the pace they should', () => {
    const s = new Stepped(2, [0, 5]);
    s.conductance(0, 3, 1 / 1000);
    s.capacitor(0, 2, 1e-6);
    s.coilsOn([{ a: 3, b: 1, henries: 0.1, ohms: 10 }]);
    s.conductance(1, 2, 1 / 90);
    s.begin(0);
    for (const t of [2e-4, 1e-3, 3e-3]) {
      while (s.front < t) s.ahead(s.front);
      s.read(t);
      expect(s.volts[0]).toBeCloseTo(5 * (1 - Math.exp(-t / 1e-3)), 2);
      expect(s.coilAmps(0, t)).toBeCloseTo(0.05 * (1 - Math.exp(-t / 1e-3)), 4);
    }
  });

  it('adds up what goes through a resistance, wherever it’s stopped and once it rests', () => {
    // 5 V and 100 Ω into 10 mH.
    const s = new Stepped(1, [0, 5]);
    const r = s.meter(s.conductance(2, 0, 1 / 100));
    s.coilsOn([{ a: 0, b: 1, henries: 0.01, ohms: 0 }]);
    s.begin(0);
    const by = (t: number): number => 0.05 * (t - 1e-4 * (1 - Math.exp(-t / 1e-4)));
    for (let k = 1; k <= 100; k++) {
      const t = k * 7.3e-6;
      while (s.front < t) s.ahead(s.front);
      s.read(t);
      if (k > 10) within(s.carried[r], by(t), 0.01);
      // It goes on from there afresh, as when something round it switches.
      if (k % 3 === 0) s.disturb(t);
    }
    while (!s.resting && s.front < 1) s.ahead(s.front);
    expect(s.resting).toBe(true);
    s.read(1000);
    within(s.carried[r], by(1000), 1e-4);
  });

  it('stays at the same moment however often something changes in it', () => {
    // 5 V and 1 Ω into 330 nF, looked at again as often as a part that settles may.
    const s = new Stepped(1, [0, 5]);
    const g = s.conductance(2, 0, 1);
    s.capacitor(0, 1, 330e-9);
    s.begin(0);
    for (let k = 0; k < 400; k++) {
      s.setConductance(g, k % 2 ? 1 : 0.99);
      s.disturb(0);
    }
    expect(s.front).toBe(0);
    s.read(0);
    expect(s.volts[0]).toBeLessThan(0.1);
  });

  it('lets a coil and a capacitor ring on', () => {
    // 1 kHz: 25.33 mH and 1 µF, charged to 1 V, with next to nothing to lose it in.
    const s = new Stepped(1, [0]);
    s.capacitor(0, 1, 1e-6, 1);
    s.coilsOn([{ a: 0, b: 1, henries: 1 / ((2000 * Math.PI) ** 2 * 1e-6), ohms: 0 }]);
    s.begin(0);
    const v = readings(s, 0, 0.0095, 0.0105, 1e-6);
    // A capacitor's own 0.01 ohms take two parts in a thousand of it in ten turns.
    expect(Math.max(...v)).toBeGreaterThan(0.98);
    expect(Math.max(...v)).toBeLessThanOrEqual(1.0001);
    expect(9.5 + v.indexOf(Math.max(...v)) / 1000).toBeCloseTo(10, 1);
  });

  it('turns volts down and amps up in a transformer', () => {
    const s = new Stepped(2, [0]);
    s.source(0, 1, sine(10, 50));
    s.coilsOn(
      [
        { a: 0, b: 2, henries: 10, ohms: 1 },
        { a: 1, b: 2, henries: 0.1, ohms: 0.01 },
      ],
      0.9999,
    );
    s.conductance(1, 2, 1 / 10);
    s.begin(0);
    // Ten to one, as the root of the henries is.
    expect(tone(readings(s, 1, 0.1 + 1e-4, 0.2, 1e-4), 200).height).toBeCloseTo(1, 1);
  });

  it('gives an op-amp only the speed it has', () => {
    const LIM = { high: 14, low: -14, mid: 0, source: 0.03, sink: 0.03 };
    const amplify = (hz: number, amp: number, gain: number): number => {
      // In, −, out; 0 V held.
      const s = new Stepped(3, [0]);
      s.source(0, 1 / 50, sine(amp, hz));
      s.setAmp(s.amp(0, 1, 2, { gain: 1e5, g: 1 / 50, bandwidth: 1e6, slew: 5e5 }), LIM);
      s.conductance(1, 3, 1 / 1000);
      s.conductance(1, 2, 1 / (1000 * (gain - 1)));
      s.begin(0);
      const turn = 1 / hz;
      return tone(readings(s, 2, 20 * turn + turn / 100, 25 * turn, turn / 100), 100).height;
    };
    within(amplify(100, 0.01, 100), 1, 0.01);
    // A gain of 100 is all but gone by 100 kHz, and 1 MHz is where it has none left.
    within(amplify(1e5, 0.001, 100), 0.001 * (100 / Math.hypot(1, 10)), 0.03);
    // Half a volt a microsecond draws a triangle where 10 V at 50 kHz should be.
    within(amplify(5e4, 5, 2), ((8 / Math.PI ** 2) * 5e5) / (4 * 5e4), 0.05);
  });

  it('flips a pair of transistors over by itself, at the pace its capacitors set', () => {
    // An astable: 1k and 47k each side, 100 nF. Supply held; nets c1, b1, c2, b2.
    const s = new Stepped(4, [0, 5]);
    const [C1, B1, C2, B2, V] = [0, 1, 2, 3, 5];
    for (const [c, b] of [
      [C1, B1],
      [C2, B2],
    ]) {
      s.conductance(V, c, 1 / 1000);
      s.conductance(V, b, 1 / 47_000);
      s.transistor(c, b, 4, Q);
    }
    s.capacitor(C1, B2, 100e-9, 0.1);
    s.capacitor(C2, B1, 100e-9, 0);
    s.begin(0);
    const v = readings(s, C1, 0.02, 0.1, 1e-6);
    const rises = v.flatMap((x, i) => (i && v[i - 1] < 2.5 && x >= 2.5 ? [i * 1e-6] : []));
    const period = (rises[rises.length - 1] - rises[0]) / (rises.length - 1);
    // 2·RC·ln 2, and a little less for a base that starts from 0.7 V.
    within(period, 2 * 47e-4 * Math.log((10 - 0.9) / (5 - 0.62)), 0.03);
    expect(s.work.missed).toBe(0);
  });

  it('has a flip-flop turn over as often as its equations say', () => {
    // Two transistors that aren't quite alike, 100 nF one way and 150 nF the other, and 20 nF from every leg to 0 V. Gone
    // through on its own, equation by equation in 9 million explicit steps of 5 ns, it takes 8.9262 ms a turn.
    const [V, C1, B1, C2, B2] = [1, 2, 3, 4, 5];
    const q = (c: number, b: number, is: number): Element => ({ k: 'q', c, b, e: 0, is, bf: 150, br: 3 });
    const els: Element[] = [{ k: 'v', a: V, ohms: 0.01, at: () => 5 }, q(C1, B1, Q.is), q(C2, B2, Q.is * 1.05)];
    for (const n of [C1, C2]) els.push({ k: 'r', a: V, b: n, ohms: 1000 });
    for (const n of [B1, B2]) els.push({ k: 'r', a: V, b: n, ohms: 47_000 });
    els.push({ k: 'c', a: C1, b: B2, farads: 1e-7 }, { k: 'c', a: C2, b: B1, farads: 1.5e-7 });
    for (const n of [C1, B1, C2, B2]) els.push({ k: 'c', a: n, b: 0, farads: 2e-8 });
    const v = readings(rig(6, els, [steady(5)]), C1 - 1, 0.01, 0.05, 2e-6);
    const rises = v.flatMap((x, i) => (i && v[i - 1] <= 2.5 && x > 2.5 ? [i - (x - 2.5) / (x - v[i - 1])] : []));
    within(((rises.at(-1)! - rises[0]) / (rises.length - 1)) * 2e-6, 8.9262e-3, 0.001);
  });

  it('rests once it stands still, goes on when it is disturbed, and never on a point', () => {
    // A capacitor behind a diode: it charges, and that's that.
    const s = new Stepped(2, [0, 5]);
    s.conductance(3, 0, 1 / 1000);
    s.diode(0, 1, { amps: D.is, volts: 0, slope: D.slope, ohms: 0 });
    s.capacitor(1, 2, 1e-6);
    const load = s.conductance(1, 2, 1 / 10_000);
    s.begin(0);
    while (!s.resting && s.front < 1) s.ahead(s.front);
    expect(s.resting).toBe(true);
    expect(s.calmFrom).toBeLessThan(0.3);
    const { steps } = s.work;
    s.read(1000);
    const [held, through] = [s.volts[1], s.charge[0]];
    s.read(2000);
    expect(s.volts[1]).toBeCloseTo(held, 9);
    // What goes through it goes on: a thousand seconds of what the load takes.
    within(s.charge[0] - through, (1000 * held) / 10_000, 1e-3);
    s.setConductance(load, 1 / 1000);
    s.disturb(2000);
    expect(s.resting).toBe(false);
    s.ahead(s.front);
    s.read(2000.002);
    expect(s.volts[1]).toBeLessThan(held - 0.5);
    expect(s.work.steps - steps).toBeLessThan(200);

    // An amplifier that brings its own output back: exactly in the middle there's a balance, and it isn't one that holds.
    const flip = new Stepped(3, [0]);
    flip.conductance(0, 1, 1 / 1000);
    flip.conductance(1, 3, 1 / 1000);
    flip.capacitor(1, 3, 1e-9);
    flip.setAmp(flip.amp(1, 3, 0, { gain: 1e5, g: 0.02, bandwidth: 1e6, slew: 5e5 }), {
      high: 10,
      low: -10,
      mid: 0,
      source: 0.02,
      sink: 0.02,
    });
    flip.begin(0);
    while (flip.front < 1 && !flip.resting) flip.ahead(flip.front);
    flip.read(flip.calmFrom);
    expect(Math.abs(flip.volts[0])).toBeGreaterThan(9);
  });

  it('finds an answer for next to anything, the same with made code as without, and time always goes on', () => {
    let [unsolved, compared] = [0, 0];
    for (let seed = 1; seed <= 240; seed++) {
      const { s, m } = anyCircuit(seed, true);
      while (s.front < 1e-3 && s.work.steps < 4000) s.ahead(s.front);
      expect(s.front, `circuit ${seed}`).toBeGreaterThan(2e-4);
      const at = Math.min(1e-3, s.front);
      s.read(at);
      const volts = Array.from(s.volts.slice(0, m));
      expect(volts.every(Number.isFinite), `circuit ${seed}`).toBe(true);
      if (s.work.missed) unsolved++;
      else if (seed % 8 === 0 && s.work.steps < 2000) {
        const plain = anyCircuit(seed, false).s;
        while (plain.front < at) plain.ahead(plain.front);
        plain.read(at);
        volts.forEach((v, i) => expect(Math.abs(v - plain.volts[i]), `circuit ${seed}`).toBeLessThan(0.05));
        compared++;
      }
    }
    // One in a hundred or so of these is a tangle with none to be found.
    expect(unsolved).toBeLessThanOrEqual(3);
    expect(compared).toBeGreaterThan(20);
  });

  it('says a great deal of current, not nothing, for a transistor with nothing to limit it', () => {
    const s = new Stepped(1, [0, 9]);
    s.conductance(2, 0, 1 / 100);
    s.transistor(0, 2, 1, Q);
    s.begin(0);
    s.ahead(0);
    s.read(1e-6);
    expect(s.work.missed).toBe(0);
    expect(s.current[s.junctionsOf(0)]).toBeGreaterThan(1);
    expect(s.volts[0]).toBeGreaterThan(-0.1);
    expect(s.volts[0]).toBeLessThan(9);
  });

  it('goes on from any moment as if it had never looked further', () => {
    const { nets, els, waves, out } = amplifier(0.01);
    const [a, b] = [0, 1].map(() => rig(nets, els, waves));
    const plain = readings(a, out - 1, 1e-4, 0.01, 1e-4);
    const stirred: number[] = [];
    let t = 0;
    for (let k = 1; k <= 100; k++) {
      while (t < k * 1e-4 - 1e-12) {
        t = Math.min(k * 1e-4, t + 3.7e-5);
        while (b.front < t) b.ahead(b.front);
        b.disturb(t);
      }
      b.read(t);
      stirred.push(b.volts[out - 1]);
    }
    stirred.forEach((v, i) => expect(v).toBeCloseTo(plain[i], 2));
  });

  it('reads one net by itself as it does along with all the rest, to the last digit', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { s, m } = anyCircuit(seed, seed % 2 === 0);
      s.begin(0);
      let from = 0;
      for (let turn = 0; turn < 3; turn++) {
        while (s.front <= from) s.ahead(s.front);
        const to = s.front;
        for (let k = 0; k <= 40; k++) {
          const t = from + ((to - from) * k) / 40;
          const alone = Array.from({ length: m }, (_, i) => s.voltsAt(i, t));
          s.read(t);
          expect(alone).toEqual([...s.volts].slice(0, m));
        }
        from = to;
      }
    }
  });

  it('counts the charge through a diode, and says when a voltage is passed', () => {
    const s = new Stepped(2, [0]);
    s.source(0, 1 / 1000, sine(5, 1000));
    const d = s.diode(0, 1, { amps: D.is, volts: 0, slope: D.slope, ohms: 1 });
    s.conductance(1, 2, 1 / 1000);
    s.begin(0);
    let sum = 0;
    for (let k = 1; k <= 1000; k++) {
      while (s.front < k * 1e-6) s.ahead(s.front);
      s.read((k - 0.5) * 1e-6);
      sum += s.current[d] * 1e-6;
    }
    s.read(1e-3);
    within(s.charge[d], sum, 0.01);

    const w = new Stepped(1, [0]);
    w.source(0, 1, sine(1, 1000));
    w.begin(0);
    w.ahead(0);
    expect(w.passes(0, 0.5, 0)).toBeCloseTo(1e-3 / 12, 7);
    expect(w.passes(0, 1.5, 0)).toBe(Infinity);
    const at = w.land(0, 0.5, 0, w.passes(0, 0.5, 0));
    expect(at).toBe(w.front);
    expect(at).toBeCloseTo(1e-3 / 12, 7);
    w.read(at);
    expect(w.volts[0]).toBeGreaterThan(0.5);
    expect(w.volts[0]).toBeLessThan(0.5002);
    while (w.front < 6e-4) {
      const from = w.front;
      w.ahead(from);
      const down = w.passes(0, 0.5, from);
      if (down < Infinity) expect(down).toBeCloseTo(5e-3 / 12, 7);
    }
  });

  it('holds a Zener’s voltage, and finds where many stages in a row stand', () => {
    const s = new Stepped(1, [0, 12]);
    s.conductance(2, 0, 1 / 470);
    s.diode(0, 1, { amps: 0.01, volts: 5.1, slope: 2 * THERMAL, ohms: 7 });
    s.begin(0);
    s.read(0);
    expect(s.volts[0]).toBeGreaterThan(5.1);
    expect(s.volts[0]).toBeLessThan(5.3);
    expect(s.work.missed).toBe(0);
    const { nets, els, waves } = stages(8, 1);
    const many = rig(nets, els, waves);
    readings(many, 0, 0.02, 0.02, 0.02);
    expect(many.work.missed).toBe(0);
  });
});
