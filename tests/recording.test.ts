// What a scope, a meter and a probe make of a wave, slow or far too fast to read all of.

import { describe, expect, it } from 'vitest';
import { Input } from '../src/app/input';
import type { GeneratorDoc } from '../src/engine/circuit';
import { GENERATOR_USUAL } from '../src/engine/generator';
import { Connectivity } from '../src/engine/netlist';
import { momentsOf, Recording, type Kept } from '../src/engine/recording';
import { extremes, findTrigger, measure, measureTurns, valueAt } from '../src/engine/scope';
import { Bench, h } from './helpers/bench';

const FRAME = 1 / 60;

/** A generator into an RC filter, or straight into column 10, recorded for `frames` frames. */
function recorded(set: Partial<GeneratorDoc>, kept: Kept, look: number, frames: number) {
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
    all.settle(b.sim.time, look);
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
