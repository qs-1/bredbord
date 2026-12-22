import { describe, expect, it } from 'vitest';
import { separate, type Gap, type Item } from '../src/view/separate';

const items = (...wants: number[]): Item[] => wants.map((want) => ({ want, weight: 1 }));
const chain = (n: number, gap: number): Gap[] =>
  Array.from({ length: n - 1 }, (_, k) => ({ low: k, high: k + 1, gap }));

describe('separate', () => {
  it('leaves things alone that are already far enough apart', () => {
    expect([...separate(items(0, 5, 9), chain(3, 2))]).toEqual([0, 5, 9]);
  });

  it('spreads things wanting one place evenly about it', () => {
    const at = separate(items(0, 0, 0, 0, 0), chain(5, 1));
    [-2, -1, 0, 1, 2].forEach((v, k) => expect(at[k]).toBeCloseTo(v, 6));
  });

  it('moves the one that minds least', () => {
    const at = separate(
      [
        { want: 0, weight: 1e6 },
        { want: 0, weight: 1 },
      ],
      [{ low: 0, high: 1, gap: 1 }],
    );
    expect(at[0]).toBeCloseTo(0, 4);
    expect(at[1]).toBeCloseTo(1, 4);
  });

  it('lets go of a gap that only pulls', () => {
    // The middle one is pressed up by the first, then all three would rather part above it.
    const at = separate(items(3, 0, 10), chain(3, 1));
    expect(at[0]).toBeCloseTo(1, 6);
    expect(at[1]).toBeCloseTo(2, 6);
    expect(at[2]).toBeCloseTo(10, 6);
  });

  it('finds the least there is, whatever the gaps', () => {
    // Against a slow but sure way: many small steps down the slope, with the gaps as stiff springs.
    let seed = 7;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 30; round++) {
      const n = 3 + Math.floor(random() * 8);
      const list = Array.from({ length: n }, () => ({ want: random() * 6, weight: 0.2 + random() }));
      const gaps: Gap[] = [];
      for (let a = 0; a < n; a++)
        for (let b = a + 1; b < n; b++) if (random() < 0.4) gaps.push({ low: a, high: b, gap: 0.3 + random() });
      const at = separate(list, gaps);
      for (const g of gaps) expect(at[g.high] - at[g.low]).toBeGreaterThan(g.gap - 1e-5);
      const cost = (v: ArrayLike<number>): number =>
        list.reduce((sum, item, i) => sum + item.weight * (v[i] - item.want) ** 2, 0);
      const push = gaps.map(() => 0);
      const slow = list.map((item) => item.want);
      for (let pass = 0; pass < 6000; pass++)
        gaps.forEach((g, k) => {
          const [la, lb] = [1 / list[g.low].weight, 1 / list[g.high].weight];
          const by = Math.max(-push[k], (g.gap - slow[g.high] + slow[g.low]) / (la + lb));
          push[k] += by;
          slow[g.low] -= by * la;
          slow[g.high] += by * lb;
        });
      expect(cost(at)).toBeCloseTo(cost(slow), 3);
    }
  });

  it('gives up a gap that closes a ring rather than going round for ever', () => {
    const at = separate(items(0, 1), [
      { low: 0, high: 1, gap: 1 },
      { low: 1, high: 0, gap: 1 },
    ]);
    expect(Math.abs(at[0] - at[1])).toBeCloseTo(1, 6);
  });
});
