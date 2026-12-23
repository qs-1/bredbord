import { describe, expect, it } from 'vitest';
import { glideAt, glideSpeed, type Glide } from '../src/view/glide';

describe('a glide', () => {
  it('sets off gently, arrives, and comes to rest', () => {
    const g: Glide = { from: 3, to: 11, speed: 0 };
    expect([glideAt(g, 0), glideAt(g, 1)]).toEqual([3, 11]);
    expect([glideSpeed(g, 0), glideSpeed(g, 1)]).toEqual([0, 0]);
  });

  it('goes as fast as it says', () => {
    const g: Glide = { from: -2, to: 5, speed: 4 };
    for (let t = 0.01; t < 1; t += 0.07) {
      const measured = (glideAt(g, t + 1e-5) - glideAt(g, t - 1e-5)) / 2e-5;
      expect(glideSpeed(g, t)).toBeCloseTo(measured, 4);
    }
  });

  // T pressed, and pressed again at any moment of the way there: no jump, no sudden stop, and never past the end.
  it('turns back without a jerk and without overshooting', () => {
    const there: Glide = { from: 0, to: 1, speed: 0 };
    for (let t = 0; t <= 1; t += 0.01) {
      const back: Glide = { from: glideAt(there, t), to: 0, speed: glideSpeed(there, t) };
      expect(glideAt(back, 0)).toBeCloseTo(glideAt(there, t), 12);
      expect(glideSpeed(back, 0)).toBeCloseTo(glideSpeed(there, t), 12);
      for (let u = 0; u <= 1; u += 0.01) {
        expect(glideAt(back, u)).toBeLessThanOrEqual(1 + 1e-9);
        expect(glideAt(back, u)).toBeGreaterThanOrEqual(-1e-9);
      }
    }
  });
});
