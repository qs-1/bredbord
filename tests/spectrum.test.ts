// The frequencies a scope finds in what it has recorded.

import { describe, expect, it } from 'vitest';
import { Recording, SCOPE_KEPT, type Curve } from '../src/engine/recording';
import { addSample, type Samples } from '../src/engine/scope';
import { decibels, formatStrength, spectrum, spectrumWindow, strongest } from '../src/engine/spectrum';

/** A sine of this many volts RMS over a steady voltage, read as closely as a scope reads one. */
function sine(hz: number, rms: number, seconds: number, steady = 0): Samples {
  const trace: Samples = { t: [], v: [] };
  const readings = Math.round(seconds * hz * 64);
  for (let k = 0; k <= readings; k++) {
    const t = (seconds * k) / readings;
    addSample(trace, t, steady + rms * Math.SQRT2 * Math.sin(2 * Math.PI * hz * t), 1e-6);
  }
  return trace;
}

/** From −1 V to 1 V and back, with the steps where they come and nothing in between. */
function square(hz: number, seconds: number): Samples {
  const trace: Samples = { t: [0], v: [1] };
  for (let k = 1; k / (2 * hz) < seconds; k++) {
    const [t, v] = [k / (2 * hz), k % 2 ? -1 : 1];
    trace.t.push(t, t);
    trace.v.push(-v, v);
  }
  return trace;
}

const lineAt = (s: NonNullable<ReturnType<typeof spectrum>>, hz: number): number => s.rms[Math.round(hz / s.hz)];

describe('a spectrum', () => {
  it('finds how often a sine goes round and how strong it is, on a line and between two', () => {
    const top = 5000;
    for (const hz of [1000, 1002.5, 1003.1, 1001.3, 4321]) {
      const all = sine(hz, 0.5, 0.2);
      const s = spectrum(all, 0.2, top)!;
      expect(s.hz).toBeCloseTo(top / 800, 6);
      const found = strongest(s)!;
      expect(found.hz / hz).toBeCloseTo(1, 5);
      expect(Math.abs(decibels(found.rms) - decibels(0.5))).toBeLessThan(0.02);
    }
  });

  it('has a square wave’s third and fifth as much weaker as they are, and nothing where there’s nothing', () => {
    const s = spectrum(square(1000, 0.2), 0.2, 10_000)!;
    const first = lineAt(s, 1000);
    expect(first).toBeCloseTo((4 / Math.PI) * Math.SQRT1_2, 3);
    for (const [n, less] of [
      [3, -9.54],
      [5, -13.98],
      [7, -16.9],
      [9, -19.08],
    ])
      expect(decibels(lineAt(s, 1000 * n) / first)).toBeCloseTo(less, 1);
    // Its edges have harmonics far past the right of the screen, which mustn't be folded back onto it.
    for (let k = 1; k < s.rms.length - 1; k++) {
      const n = (k * s.hz) / 1000;
      const odd = 2 * Math.round((n - 1) / 2) + 1;
      if (Math.abs(n - odd) * 1000 > 3 * s.hz) expect(decibels(s.rms[k] / first)).toBeLessThan(-55);
    }
  });

  it('has a steady voltage at nothing hertz and nowhere else', () => {
    const s = spectrum({ t: [0, 1], v: [-5, -5] }, 1, 1000)!;
    expect(s.rms[0]).toBeCloseTo(5, 9);
    expect(Math.max(...s.rms.slice(1))).toBeLessThan(1e-9);
    expect(strongest(s)).toBeNull();
    // Beside a wave too, however small.
    const both = spectrum(sine(100, 0.01, 1, 12), 1, 1000)!;
    expect(both.rms[0]).toBeCloseTo(12, 4);
    expect(strongest(both)!.rms).toBeCloseTo(0.01, 4);
  });

  it('finds none in what only climbs, steps or settles, nor in a wave too slow to go round in it twice', () => {
    const made = (f: (t: number) => number): Samples => {
      const trace: Samples = { t: [], v: [] };
      for (let k = 0; k <= 4000; k++) addSample(trace, k / 4000, f(k / 4000), 1e-9);
      return trace;
    };
    for (const only of [
      made((t) => 5 * t),
      made((t) => 5 * (1 - Math.exp(-t / 0.2))),
      ...[0, 0.3, 0.7, 1].map((turn) => made((t) => Math.sin(2 * Math.PI * (1.25 * t + turn)))),
      ...[0.2, 0.37, 0.5, 0.6, 0.9].map((at): Samples => ({ t: [0, at, at, 1], v: [0, 0, 5, 5] })),
    ])
      expect(strongest(spectrum(only, 1, 1000))).toBeNull();
    // Twice round is enough, and near enough to that will do.
    for (const hz of [2.5, 2.2, 3.1])
      expect(strongest(spectrum(sine(hz, 1, 1), 1, 1000))).toEqual({
        hz: expect.closeTo(hz, 1),
        rms: expect.closeTo(1, 1),
      });
    // A ripple on top of one is still found, though far weaker.
    const both = made((t) => 5 * t + 0.02 * Math.SQRT2 * Math.sin(2 * Math.PI * 100 * t));
    expect(strongest(spectrum(both, 1, 1000))).toEqual({ hz: expect.closeTo(100, 0), rms: expect.closeTo(0.02, 3) });
  });

  it('goes by as much as there is, once that’s enough to go by', () => {
    const all = sine(1000, 1, 0.05);
    expect(spectrumWindow(5000)).toBeGreaterThan(0.05);
    const s = spectrum(all, 0.05, 5000)!;
    expect(s.hz).toBeCloseTo(20, 6);
    expect(strongest(s)!.hz).toBeCloseTo(1000, 1);
    expect(spectrum(all, 0.05, 100)).toBeNull();
    for (const nothing of [undefined, { t: [], v: [] }, { t: [0, 1], v: [NaN, NaN] }])
      expect(spectrum(nothing, 1, 1000)).toBeNull();
  });

  it('leaves out what went by too fast to read, and finds nothing if that’s all of it', () => {
    const turns = 2 * Math.PI * 1e5;
    const wave: Curve = { at: (t) => Math.sin(turns * t), turns, until: Infinity, rate: 0 };
    const all = new Recording(SCOPE_KEPT);
    // A frame at a time: far more turns than it writes down, but for the last of them.
    for (let k = 0; k < 6; k++) all.follow(wave, k / 60, (k + 1) / 60);
    all.settle(0.1, 0.002, spectrumWindow(5e5));
    expect(all.closeFrom).toBeGreaterThan(0.09);
    const s = spectrum(all, 0.1, 5e5)!;
    expect(s.hz).toBeLessThan(1000);
    expect(strongest(s)!.hz / 1e5).toBeCloseTo(1, 4);
    // Read 64 times a turn, a sine loses a part in a thousand of its height.
    expect(strongest(s)!.rms / Math.SQRT1_2).toBeCloseTo(1, 2);
    expect(spectrum(all, all.closeFrom - 1e-6, 5e5)).toBeNull();
    expect(spectrum(all, 0.1, 1000)).toBeNull();
  });

  it('says how strong in dBV or in volts', () => {
    expect(formatStrength(1, false)).toBe('0.0 dBV');
    expect(formatStrength(0.1, false)).toBe('−20.0 dBV');
    expect(formatStrength(1.41, true)).toBe('1.41 V');
  });
});
