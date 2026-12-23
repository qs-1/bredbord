// The noise in a sensor's readings. It's made from which reading it is and nothing else, so a circuit comes to the
// same twice, and whether its wires are followed or not.

/** Noise for reading `n`, a different one for each `channel`: bell-shaped, 1 its usual size and never past 3.5. */
export function noise(n: number, channel: number): number {
  let x = Math.imul((n % 0x7fffffff) + 1, 0x9e3779b1) ^ Math.imul(channel + 1, 0x85ebca6b);
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    x ^= x >>> 15;
    x = Math.imul(x, 0x2c1b3c6d);
    x ^= x >>> 12;
    sum += (x >>> 0) / 0x1_0000_0000;
  }
  return (sum - 2) * Math.sqrt(3);
}
