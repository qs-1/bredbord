// What an analog pin with nothing on it reads. A real one is an aerial with a little charge on it: it hums at the
// mains' 50 Hz, drifts, and is never the same twice, which is why sketches start their random numbers from one.

import { noise } from './modules/noise';

/** Which run this is: the same each time in tests, and another each time the power comes on at the desk. */
let run = 0;
export function setRun(n: number): void {
  run = n;
}

/** The volts on open analog input `channel` at circuit time `now`, on a chip that runs on `supply` volts. */
export function openVolts(channel: number, now: number, supply: number): number {
  const phase = noise(run, channel);
  const hum = Math.sin(2 * Math.PI * (50 * now + phase)) * (0.07 + 0.02 * noise(run, channel + 32));
  const drift = Math.sin(2 * Math.PI * (0.31 * now + phase * 3)) * 0.05 + 0.06 * noise(run, channel + 64);
  const hiss = 0.006 * noise(Math.floor(now * 1e5) + run * 7919, channel + 96);
  return supply * Math.max(0.02, Math.min(0.98, 0.36 + hum + drift + hiss));
}
