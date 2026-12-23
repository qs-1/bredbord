// Whether a circuit that stands still would stay there. An oscillator has a balance too, where nothing moves, as a pencil
// has one on its point: what tells the two apart is whether any way it can move by itself grows.

import { eigen } from '../eigen';

/** A way of moving that grows: how fast, how fast it turns (radians a second; 0 if it doesn't), and what moves in it. */
export interface Growth {
  rate: number;
  turning: number;
  way: Float64Array;
}

/** Growth slower than this, a second, and than this share of how fast the mode turns, isn't seen for what it is. */
const [SLOW, SLOW_SHARE] = [0.01, 1e-3];

/**
 * The quickest growing mode of what moves as y' = J·y, or null if everything in it dies away. `P` is
 * (I − k·J)⁻¹·J, n × n, which is what a solve of one short stage of length `k` gives.
 */
export function growing(P: Float64Array, n: number, k: number): Growth | null {
  const { re, im, V } = eigen(P, n);
  let found = -1;
  let most: Growth | null = null;
  for (let l = 0; l < n; l++) {
    // λ = p / (1 + k·p)
    const [a, b] = [1 + k * re[l], k * im[l]];
    const size = a * a + b * b;
    if (size < 1e-18) continue;
    const rate = (re[l] * a + im[l] * b) / size;
    const turning = Math.abs(im[l] * a - re[l] * b) / size;
    if (!(rate > SLOW + SLOW_SHARE * turning) || (most && rate <= most.rate)) continue;
    // A pair's vector is in the columns of the first of the two, the one with `im` above 0.
    found = im[l] < 0 ? l - 1 : l;
    most = { rate, turning, way: new Float64Array(0) };
  }
  if (most) most.way = Float64Array.from({ length: n }, (_, i) => V[i * n + found]);
  return most;
}
