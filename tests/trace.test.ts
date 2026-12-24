import { describe, expect, it } from 'vitest';
import { comeBy, drawTrace, type Readings } from '../src/ui/trace';

const LEVELS = { high: 0, low: 20, middle: 10 };

/** Draws one second of `r` across 100 pixels on a pen that only notes what it's told. */
function drawn(r: Readings, start = 0) {
  const lines: [number, number][] = [];
  const bars: { x: number; width: number }[] = [];
  const pen = {
    beginPath: () => {},
    stroke: () => {},
    setLineDash: () => {},
    moveTo: (x: number, y: number) => void lines.push([x, y]),
    lineTo: (x: number, y: number) => void lines.push([x, y]),
    fillRect: (x: number, _: number, width: number) => void bars.push({ x, width }),
  };
  const xOf = (t: number): number => (t - start) * 100;
  drawTrace(pen as unknown as CanvasRenderingContext2D, r, start, start + 1, xOf, LEVELS, '#123456');
  return { lines, bars, shade: bars.reduce((sum, b) => sum + b.width, 0) };
}
/** Low and high by turns, high for `duty` of each turn. */
const square = (hz: number, duty = 0.5, seconds = 1): Readings => {
  const turns = Math.round(hz * seconds);
  const t = Array.from({ length: 2 * turns }, (_, i) => ((i >> 1) + (i % 2 ? 1 - duty : 0)) / hz);
  return { t, v: t.map((_, i) => (i % 2 ? 5 : 0)) };
};

describe('a probe’s line', () => {
  it('has every edge where there’s room to see it', () => {
    const { lines, bars } = drawn(square(2));
    expect(bars).toEqual([
      { x: 25, width: 25 },
      { x: 75, width: 25 },
    ]);
    expect(lines).toEqual([
      [0, 20],
      [25, 20],
      [25, 0],
      [50, 0],
      [50, 20],
      [75, 20],
      [75, 0],
      [100, 0],
    ]);
  });

  it('is one tall line a pixel where there isn’t, with as much shade as it was high', () => {
    const { lines, bars, shade } = drawn(square(20_000, 0.25));
    expect(lines.length).toBeLessThan(1000);
    expect(bars.length).toBeLessThan(210);
    expect(shade).toBeCloseTo(25, 0);
    for (let x = 1; x < 99; x++) {
      const near = lines.filter(([at]) => Math.abs(at - x) <= 1).map(([, y]) => y);
      expect([Math.min(...near), Math.max(...near)]).toEqual([0, 20]);
    }
  });

  it('starts from what was read last before it', () => {
    expect(comeBy([1, 2, 2, 3], 2)).toBe(3);
    expect(comeBy([1, 2], 0.5)).toBe(0);
    expect(drawn({ t: [0, 1, 9], v: [0, 5, 0] }, 4).lines).toEqual([
      [0, 0],
      [100, 0],
    ]);
    expect(drawn({ t: [9], v: [5] }).lines).toEqual([]);
  });
});
