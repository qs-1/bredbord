import { expect, it } from 'vitest';
import { eigen } from '../src/engine/sim/eigen';

/** The furthest A·v is from λ·v over all its modes, a pair's by its real and imaginary parts. */
function off(A: Float64Array, n: number): number {
  const { re, im, V } = eigen(A, n);
  let worst = 0;
  const times = (j: number, i: number): number => {
    let v = 0;
    for (let k = 0; k < n; k++) v += A[i * n + k] * V[k * n + j];
    return v;
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      if (im[j] > 0) {
        // A·(x + iy) = (α + iω)(x + iy)
        const [x, y] = [V[i * n + j], V[i * n + j + 1]];
        worst = Math.max(worst, Math.abs(times(j, i) - (re[j] * x - im[j] * y)));
        worst = Math.max(worst, Math.abs(times(j + 1, i) - (re[j] * y + im[j] * x)));
      } else if (im[j] === 0) worst = Math.max(worst, Math.abs(times(j, i) - re[j] * V[i * n + j]));
    }
  }
  return worst;
}

it('finds the modes of any small matrix, ringing ones too', () => {
  let seed = 7;
  const random = (): number => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;
  let ringing = 0;
  for (let round = 0; round < 3000; round++) {
    const n = 1 + (round % 8);
    const A = Float64Array.from({ length: n * n }, () => (random() > 0.6 ? 0 : random()));
    expect(off(A, n), `${n}: ${A.join(' ')}`).toBeLessThan(1e-10);
    if (eigen(A, n).im.some((v) => v > 0)) ringing++;
  }
  expect(ringing).toBeGreaterThan(500);
});

it('gives a known pair, and the slow mode of a stiff matrix', () => {
  const { re, im } = eigen(Float64Array.of(-1, -2, 2, -1), 2);
  expect(re[0]).toBeCloseTo(-1, 12);
  expect(im[0]).toBeCloseTo(2, 12);
  // Time constants from picoseconds to hours, in seconds.
  const stiff = eigen(Float64Array.of(1e-12, 3e-13, 0, 1e-3, 5e-2, 1e-2, 7, 100, 3600), 3);
  expect(Math.max(...stiff.re)).toBeCloseTo(3600.000278, 5);
});
