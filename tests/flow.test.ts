import { describe, expect, it } from 'vitest';
import { WireFlow, type Hub } from '../src/engine/flow';

/** What goes through each wire with `into` amps put in at each strip, less what's drawn there. */
function flow(wires: [number, number][], into: Record<number, number>, hubs: Hub[] = []): (number | string)[] {
  const f = new WireFlow(wires, hubs);
  for (const [strip, amps] of Object.entries(into)) f.into[f.at(Number(strip))] = amps;
  f.solve();
  return [...f.amps].map((i) => (Number.isNaN(i) ? '?' : Math.round(i * 1e6) / 1e6 + 0));
}

describe('current through wires', () => {
  it('goes the only way there is through a tree, from where it comes in to where it’s drawn', () => {
    // 1 ── 2 ── 3, with 4 on 2.
    const wires: [number, number][] = [
      [1, 2],
      [3, 2],
      [2, 4],
    ];
    expect(flow(wires, { 1: 5, 3: -2, 4: -3 })).toEqual([5, -2, 3]);
  });

  it('goes both ways round a ring, less of it the longer way', () => {
    const ring: [number, number][] = [
      [1, 2],
      [2, 3],
      [3, 1],
    ];
    expect(flow(ring, { 1: 3, 2: -3 })).toEqual([2, -1, -1]);
  });

  it('is shared by two wires side by side, and none goes through one from a strip back to itself', () => {
    const wires: [number, number][] = [
      [1, 2],
      [2, 1],
      [2, 2],
    ];
    expect(flow(wires, { 1: 1, 2: -1 })).toEqual([0.5, -0.5, 0]);
  });

  it('has a source give what’s asked of it, by whichever of its legs is nearest', () => {
    // The source holds strips 10 and 20, and 30 at another voltage.
    const hubs = [
      { source: 0, strips: [10, 20] },
      { source: 0, strips: [30] },
    ];
    const wires: [number, number][] = [
      [10, 1],
      [20, 2],
      [30, 3],
    ];
    expect(flow(wires, { 1: -2, 2: -1, 3: 3 }, hubs)).toEqual([2, 1, -3]);
  });

  it('finds what one of two sources gives from what comes back to it', () => {
    // Each has its own ground wire; what they feed is joined.
    const hubs = [
      { source: 0, strips: [10] },
      { source: 0, strips: [11] },
      { source: 1, strips: [20] },
      { source: 1, strips: [21] },
    ];
    const wires: [number, number][] = [
      [10, 1],
      [20, 1],
      [11, 2],
      [21, 3],
    ];
    expect(flow(wires, { 1: -5, 2: 2, 3: 3 }, hubs)).toEqual([2, 3, -2, -3]);
  });

  it('doesn’t say what goes through a wire where two sources side by side share it, only there', () => {
    const hubs = [
      { source: 0, strips: [10] },
      { source: 0, strips: [11] },
      { source: 1, strips: [20] },
      { source: 1, strips: [21] },
    ];
    const wires: [number, number][] = [
      [10, 1],
      [20, 1],
      [1, 4],
      [11, 2],
      [21, 2],
    ];
    expect(flow(wires, { 4: -5, 2: 5 }, hubs)).toEqual(['?', '?', 5, '?', '?']);
  });

  it('says nothing about wires where more comes in than goes out, but goes on about the rest', () => {
    const wires: [number, number][] = [
      [1, 2],
      [3, 4],
    ];
    expect(flow(wires, { 1: 1, 2: -0.5, 3: 1, 4: -1 })).toEqual(['?', 1]);
    // A hair off is only how the circuit was solved.
    expect(flow(wires, { 1: 1, 2: -0.99, 3: 0, 4: 0 })[1]).toBe(0);
    expect(flow(wires, { 1: 1, 2: -0.99, 3: 0, 4: 0 })[0]).toBeCloseTo(1, 1);
  });

  it('works out a big grid of wires, as much coming in at each place as going out', () => {
    const N = 20;
    const wires: [number, number][] = [];
    for (let i = 0; i < N * N; i++) {
      if (i % N) wires.push([i - 1, i]);
      if (i >= N) wires.push([i - N, i]);
    }
    const f = new WireFlow(wires, []);
    f.into[f.at(0)] = 1;
    f.into[f.at(N * N - 1)] = -1;
    f.solve();
    const sum = new Float64Array(N * N);
    wires.forEach(([a, b], k) => {
      sum[a] += f.amps[k];
      sum[b] -= f.amps[k];
    });
    expect(sum[0]).toBeCloseTo(1, 9);
    expect(sum[N * N - 1]).toBeCloseTo(-1, 9);
    expect(Math.max(...[...sum.slice(1, -1)].map(Math.abs))).toBeLessThan(1e-9);
    expect(f.amps[0]).toBeCloseTo(0.5, 9);
  });

  it('knows wires and sources it was made for', () => {
    const f = new WireFlow([[1, 2]], [{ source: 0, strips: [1] }]);
    expect(f.isFor([[1, 2]], [{ source: 0, strips: [1] }])).toBe(true);
    expect(f.isFor([[2, 1]], [{ source: 0, strips: [1] }])).toBe(false);
    expect(f.isFor([[1, 2]], [{ source: 0, strips: [2] }])).toBe(false);
    expect(f.isFor([[1, 2]], [])).toBe(false);
  });
});
