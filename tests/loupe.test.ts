import { describe, expect, it } from 'vitest';
import { loupeSpot } from '../src/view/view';

const SIZE = 150;
/** The desk on a phone held upright, under the page's top bar. */
const desk = { left: 0, right: 423, top: 52 };

describe('the magnifier', () => {
  it('is all on the desk, wherever the finger is', () => {
    for (let x = 0; x <= 423; x += 3)
      for (let y = 52; y <= 800; y += 11) {
        const { left, top } = loupeSpot({ x, y }, desk);
        expect(left, `${x}, ${y}`).toBeGreaterThanOrEqual(0);
        expect(left + SIZE, `${x}, ${y}`).toBeLessThanOrEqual(423);
        expect(top, `${x}, ${y}`).toBeGreaterThanOrEqual(52);
      }
  });

  it('is never under the finger', () => {
    for (let x = 0; x <= 423; x += 3)
      for (const y of [60, 150, 250, 400, 700]) {
        const { left, top } = loupeSpot({ x, y }, desk);
        const away = Math.hypot(left + SIZE / 2 - x, top + SIZE / 2 - y);
        expect(away, `${x}, ${y}`).toBeGreaterThan(SIZE / 2);
      }
  });
});
