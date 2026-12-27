// What a scope, a meter and a probe make of a wave, slow or far too fast to read all of.

import { describe, expect, it } from 'vitest';
import { Input } from '../src/app/input';
import type { GeneratorDoc } from '../src/engine/circuit';
import { GENERATOR_USUAL } from '../src/engine/generator';
import { Connectivity } from '../src/engine/netlist';
import { momentsOf, Recording, SCOPE_KEPT, type Curve, type Kept } from '../src/engine/recording';
import { extremes, findTrigger, measure, measureScreen, measureTurns, valueAt } from '../src/engine/scope';
import { spectrum, spectrumWindow, strongest } from '../src/engine/spectrum';
import { Bench, h } from './helpers/bench';

const FRAME = 1 / 60;

/** A generator into an RC filter, or straight into column 10, recorded for `frames` frames. */
function recorded(set: Partial<GeneratorDoc>, kept: Kept, look: number, frames: number, closely?: number) {
  const b = new Bench(false);
  b.doc.parts = [];
  b.doc.generators = [{ id: 'g1', x: -150, z: 0, ...GENERATOR_USUAL, wave: 'sine', volts: 4, offset: 1, ...set }];
  b.doc.wires.push({ id: 'g1o', a: { board: 'g1', hole: 'OUT' }, b: h('a10'), color: 'red' });
  b.doc.wires.push({ id: 'g1g', a: { board: 'g1', hole: 'GND' }, b: h('T-1'), color: 'black' });
  b.sim.run(b.doc, new Connectivity(b.doc), new Set(), true);
  const all = new Recording(kept);
  const input = new Input(b.sim, all, b.sim.netOf(h('b10')), b.sim.netOf(h('T-5')));
  b.sim.watcher = () => input.read(b.sim.time);
  b.sim.between = (from, to) => input.follow(from, to);
  input.read(b.sim.time);
  const began = performance.now();
  for (let k = 0; k < frames; k++) {
    b.sim.advance(FRAME);
    input.read(b.sim.time);
    all.settle(b.sim.time, look, closely);
  }
  return { all, now: b.sim.time, took: performance.now() - began };
}

describe('recording a wave', () => {
  it('reads a slow one all the way along', () => {
    const { all, now } = recorded({ hz: 100 }, {}, 0.1, 30);
    const m = measure(all, now - 0.1, now)!;
    expect(m.frequency).toBeCloseTo(100, 2);
    expect(m.min).toBeCloseTo(-1, 1);
    expect(m.max).toBeCloseTo(3, 1);
    expect(m.mean).toBeCloseTo(1, 2);
    for (let i = 1; i < all.t.length; i++) expect(all.t[i]).toBeGreaterThanOrEqual(all.t[i - 1]);
  });

  it('keeps up with a megahertz, and draws and measures it right however wide the screen is', () => {
    for (const span of [1e-5, 1e-3, 0.1]) {
      const { all, now, took } = recorded({ hz: 1e6 }, {}, 2 * span, 60);
      expect(took).toBeLessThan(1000);
      const end = findTrigger(all, now, span, 'rise', 1)!;
      expect(end).toBeGreaterThan(now - span);
      expect(measure(all, end - span, end)!.frequency / 1e6).toBeCloseTo(1, 3);
      // Top to bottom all across the screen, in a tenth of a division too.
      for (let k = 0; k < 100; k++) {
        const { min, max } = extremes(all, end - span + (span * k) / 100, end - span + (span * (k + 1)) / 100);
        if (span < 1e-4) continue;
        expect(min).toBeLessThan(-0.7);
        expect(max).toBeGreaterThan(2.7);
      }
    }
  });

  it('is measured by a scope to a part in a thousand, and small ones by no less', () => {
    const kept = SCOPE_KEPT;
    for (const hz of [50, 1000, 250_000]) {
      const { all, now } = recorded({ hz, volts: 2 * Math.SQRT2, offset: 0 }, kept, 0.02, 30);
      const m = measureTurns(all, 0.02, now)!;
      expect(Math.abs(m.rms - 1)).toBeLessThan(0.001);
    }
    // 10 mV RMS: steps of 5 mV, which is what a probe is read in, would be half of it.
    const { all, now } = recorded({ hz: 1000, volts: 0.02 * Math.SQRT2, offset: 0 }, kept, 0.2, 30);
    const found = strongest(spectrum(all, now, 5000))!;
    expect(Math.abs(20 * Math.log10(found.rms / 0.01))).toBeLessThan(0.1);
    expect(found.hz).toBeCloseTo(1000, 1);
  });

  it('counts a wave as read closely from as early on, however many readings a turn there might be', () => {
    for (const hz of [1000, 4000, 10_000, 100_000, 1e6]) {
      const [plain, close] = [{}, SCOPE_KEPT].map((kept) => recorded({ hz, volts: 4 }, kept, 0.02, 6).all.closeFrom);
      expect(close).toBeLessThanOrEqual(plain + 1e-12);
    }
  });

  it('reads as much of a wave as a spectrum needs, when it’s asked for one', () => {
    const waves = { hz: 100_000, volts: 4, offset: 0 };
    const look = spectrumWindow(500_000);
    // However long a stretch is looked at besides, for the wave or for what's measured of it.
    for (const wider of [look, 0.1, 2]) {
      const { all, now } = recorded(waves, SCOPE_KEPT, wider, 6, look);
      expect(now - all.closeFrom).toBeGreaterThan(look * 0.999);
      const s = spectrum(all, now, 500_000)!;
      expect(s.hz).toBeCloseTo(625, 0);
      expect(strongest(s)!.hz / 1e5).toBeCloseTo(1, 5);
      expect(strongest(s)!.rms / Math.SQRT2).toBeCloseTo(1, 2);
    }
    const { all, now } = recorded(waves, SCOPE_KEPT, 0.1, 6);
    expect(now - all.closeFrom).toBeLessThan(look / 2);
  });

  it('has room for all of a screen, however fast a wave is on however slow a time base', () => {
    for (const [timebase, hzs] of [
      [0.1, [2000, 20_000]],
      [1, [5000]],
      [2, [2000]],
      [5, [1000]],
    ] as const)
      for (const hz of hzs) {
        const turns = 2 * Math.PI * hz;
        const wave: Curve = { at: (t) => 1 + Math.sin(turns * t), turns, until: Infinity, rate: 0 };
        const all = new Recording(SCOPE_KEPT);
        const frames = Math.ceil(Math.max(0.5, timebase * 1.7) / FRAME);
        for (let k = 0; k < frames; k++) {
          all.follow(wave, k * FRAME, (k + 1) * FRAME);
          all.settle((k + 1) * FRAME, timebase * 2);
        }
        const now = frames * FRAME;
        const says = `${hz} Hz on ${timebase} s`;
        // Half a screen before the trigger and half after it.
        const end = findTrigger(all, now, timebase, 'rise', 1);
        expect(end, says).not.toBeNull();
        const m = measureScreen(all, end! - timebase, end!)!;
        expect(m.frequency / hz, says).toBeCloseTo(1, 3);
        expect(m.rms / Math.sqrt(1.5), says).toBeCloseTo(1, 2);
        expect(m.pp, says).toBeCloseTo(2, 1);
      }
  });

  it('lets the smallest changes go rather than the beginning of a slow screen', () => {
    // Sound as an amplifier has it: read as it comes, 50 000 times a second, and never twice the same.
    const heard = (look: number): Recording => {
      const all = new Recording(SCOPE_KEPT);
      for (let k = 0; k <= 5 * 50_000; k++) {
        all.read(k / 50_000, 0.1 * Math.sin(k / 40) + 0.002 * Math.sin(k * 2.4));
        if (k % 800 === 0) all.settle(k / 50_000, look);
      }
      return all;
    };
    const all = heard(6);
    expect(all.t[0]).toBeLessThan(0.1);
    expect(extremes(all, 0.2, 4.9)).toEqual({ min: expect.closeTo(-0.1, 2), max: expect.closeTo(0.1, 2) });
    expect(all.t.every((t, i) => i === 0 || t >= all.t[i - 1])).toBe(true);
    // With less than that looked at, there's no need to.
    expect(heard(0.5).t[0]).toBeGreaterThan(1);
  });

  it('keeps what’s read in place of the end of it when something else comes after', () => {
    const turns = 2 * Math.PI * 20_000;
    const wave: Curve = { at: (t) => Math.sin(turns * t), turns, until: Infinity, rate: 0 };
    const all = new Recording(SCOPE_KEPT);
    const settle = (t: number): void => all.settle(t, 2);
    all.follow(wave, 0, 0.05);
    settle(0.05);
    // It stops at 3 V, is steady for a while, and goes on.
    all.read(0.05, 3);
    all.read(0.08, 3);
    settle(0.08);
    all.follow(wave, 0.08, 0.1);
    all.read(0.1, 3);
    settle(0.1);
    all.follow(wave, 0.1, 0.12);
    settle(0.12);
    expect(all.t.every((t, i) => i === 0 || t >= all.t[i - 1])).toBe(true);
    expect(all.t).toHaveLength(all.v.length);
    for (const t of [0.0501, 0.065, 0.0799]) expect(valueAt(all, t)).toBe(3);
    for (const [from, to] of [
      [0.01, 0.05],
      [0.081, 0.099],
      [0.101, 0.12],
    ])
      expect(extremes(all, from, to - 1e-6)).toEqual({ min: expect.closeTo(-1, 1), max: expect.closeTo(1, 1) });
  });

  it('says nothing of how fast a wave is where it was read too thinly to tell', () => {
    const turns = 2 * Math.PI * 100_000;
    const wave: Curve = { at: (t) => Math.SQRT2 * Math.sin(turns * t), turns, until: Infinity, rate: 0 };
    const all = new Recording(SCOPE_KEPT);
    for (let k = 0; k < 30; k++) {
      all.follow(wave, k * FRAME, (k + 1) * FRAME);
      all.settle((k + 1) * FRAME, 0.2);
    }
    // A screen that ends a while ago, as a slower channel's trigger has it.
    const m = measureScreen(all, 0.3, 0.4)!;
    expect(m.frequency).toBeNaN();
    expect(m.duty).toBeNaN();
    expect(m.rms).toBeCloseTo(1, 1);
    expect(m.pp).toBeCloseTo(2 * Math.SQRT2, 1);
  });

  it('is measured by a meter to a part in a thousand', () => {
    for (const hz of [50, 1000, 250_000]) {
      const { all, now } = recorded({ hz }, { perTurn: 64, same: 1e-5 }, 0, 30);
      const m = measureTurns(all, 0.25, now)!;
      expect(Math.abs(Math.sqrt(m.rms ** 2 - m.mean ** 2) / Math.SQRT2 - 1)).toBeLessThan(0.001);
      expect(m.mean).toBeCloseTo(1, 3);
      expect(m.frequency / hz).toBeCloseTo(1, 3);
    }
  });

  it('has a probe’s edges where the voltage gets to its levels', () => {
    const { all } = recorded({ hz: 1000 }, { perTurn: 12, same: 0.02, levels: [0.8, 2] }, 12, 3);
    const high = all.v.map((v) => v >= 2);
    // It's 1 + 2 sin: up through 2 V a twelfth of a turn in, down through it at five twelfths.
    const at = all.t.filter((_, i) => i > 0 && high[i] !== high[i - 1]);
    expect(at.length).toBeGreaterThan(90);
    at.forEach((t, i) => expect(t * 1000 - Math.floor(i / 2)).toBeCloseTo(i % 2 ? 5 / 12 : 1 / 12, 6));
  });

  it('draws steps square beside a wave, and lets one that dies down lie', () => {
    const { all } = recorded({ wave: 'square', hz: 50 }, {}, 0.1, 6);
    expect(new Set(all.v.map((v) => Math.round(v * 1e6) / 1e6))).toEqual(new Set([-1, 3]));
    // One that has died down by a tenth of a second, and goes on settling slowly.
    const at = (t: number): number => Math.exp(-100 * t) * Math.sin(31_400 * t) + Math.exp(-2 * t);
    const ring = new Recording();
    ring.follow({ at, turns: 31_400, until: 0.1, rate: 2 }, 0, 1);
    ring.settle(1, 1);
    const [early, late] = [ring.t.filter((t) => t < 0.1).length, ring.t.filter((t) => t >= 0.1).length];
    expect(early).toBeGreaterThan(100);
    expect(late).toBeGreaterThan(10);
    expect(late).toBeLessThan(40);
    for (const t of [0.15, 0.4, 0.8]) expect(valueAt(ring, t)).toBeCloseTo(at(t), 2);
  });

  it('spreads readings it hasn’t enough of over the whole swing', () => {
    const moments = momentsOf(0, 1, 2 * Math.PI * 1000, 100);
    const phases = moments.map((t) => (t * 1000) % 1).sort((a, b) => a - b);
    for (let k = 1; k < phases.length; k++) expect(phases[k] - phases[k - 1]).toBeLessThan(0.05);
    for (let k = 1; k < moments.length; k++) expect(moments[k]).toBeGreaterThan(moments[k - 1]);
    expect(momentsOf(0, 1, 2 * Math.PI, 25)).toHaveLength(25);
  });
});
