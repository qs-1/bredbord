// Listening to a voltage: what a loudspeaker's cone or a pair of headphones makes of one, as sound for the speakers.
//
// A net's voltage is known for every moment, not only at some, so each sample is its true average over a very short
// time. Read at points instead, a square wave's edges would fall between two of them and grate, and something far too
// quick to hear would come out as a tone that isn't there.

import type { Sounding } from './sound';

/** Samples a second that an ear gives, and how many times finer it listens. */
export const EAR_HZ = 48_000;
const FINER = 4;
export const EAR_WIDTH = 1 / (EAR_HZ * FINER);

/** What's let through on the way from one to the other: all that can be heard, and nothing that'd fold back on to it. */
const TAPS = ((): Float64Array => {
  const [length, corner] = [96, 21_500 * EAR_WIDTH];
  const taps = Float64Array.from({ length }, (_, k) => {
    const x = k - (length - 1) / 2;
    const w = (2 * Math.PI * (k + 0.5)) / length;
    return (Math.sin(2 * Math.PI * corner * x) / (Math.PI * x)) * (0.42 - 0.5 * Math.cos(w) + 0.08 * Math.cos(2 * w));
  });
  const all = taps.reduce((sum, tap) => sum + tap, 0);
  return taps.map((tap) => tap / all);
})();

/** Makes sound, -1 to 1, of volts: one sample at a time, every 1 / EAR_HZ seconds. */
export type Hearing = (volts: number) => number;

/** Longer than this between two calls and it wasn't listening: it starts again, seconds. */
const GAP = 1e-6;

export class Ear implements Sounding {
  readonly ring = new Float32Array(1 << 15);
  written = 0;
  readonly hz = EAR_HZ;
  /** Circuit time it has listened up to, and the slice of time that's in. */
  private at = NaN;
  private slice = 0;
  /** Volt-seconds in that slice so far, and the last slices' volts, round and round. */
  private part = 0;
  private readonly last = new Float64Array(TAPS.length * 2);
  private next = 0;
  private sums = new Float64Array(64);

  constructor(private readonly hears: Hearing) {}

  /** Listens from `from` to `to`: `add` puts the volt-seconds of each slice of time in its place, from the one `from` is in. */
  follow(from: number, to: number, add: (out: Float64Array) => void): void {
    const slice = Math.floor(from / EAR_WIDTH);
    const n = Math.floor(to / EAR_WIDTH) - slice + 1;
    if (this.sums.length < n) this.sums = new Float64Array(n * 2);
    this.sums.fill(0, 0, n);
    add(this.sums);
    if (!(Math.abs(from - this.at) < GAP) || slice !== this.slice) {
      this.slice = slice;
      // As if it had always been what it is.
      const volts = this.sums[0] / (Math.min(to, (slice + 1) * EAR_WIDTH) - from) || 0;
      this.last.fill(volts);
      this.part = volts * (from - slice * EAR_WIDTH);
    }
    for (let k = 0; k < n - 1; k++) {
      this.put((this.part + this.sums[k]) / EAR_WIDTH);
      this.part = 0;
    }
    this.part += this.sums[n - 1];
    this.at = to;
    this.slice = slice + n - 1;
  }

  private put(volts: number): void {
    const { last } = this;
    const N = TAPS.length;
    // Written twice over, so that the last N are always in a row.
    last[this.next] = last[this.next + N] = volts;
    this.next = (this.next + 1) % N;
    if (this.next % FINER) return;
    let sum = 0;
    for (let k = 0; k < N; k++) sum += TAPS[k] * last[this.next + k];
    this.ring[this.written++ & (this.ring.length - 1)] = this.hears(sum);
  }
}

/** One sample's share of what a filter at `hz` lets through. */
const share = (hz: number): number => 1 - Math.exp((-2 * Math.PI * hz) / EAR_HZ);

/** Up to 1 as it is to near 0.7, and then round, as a loudspeaker's cone comes to its end. */
export const soft = (x: number): number => {
  const [size, knee] = [Math.abs(x), 0.7];
  return size <= knee ? x : Math.sign(x) * (knee + (1 - knee) * Math.tanh((size - knee) / (1 - knee)));
};

/**
 * Headphones with an amplifier of their own, which they need: they take nothing from what they're on. A few
 * millivolts can be heard, and 5 V isn't too loud, but more volts are always louder.
 */
export function headphones(): Hearing {
  const [low, falls] = [share(20), 1 / EAR_HZ];
  /** How loud 1 V is, how little that changes with the volts, and the least it takes for a sound. */
  const [loud, evenness, least] = [0.2, 0.2, 2e-3];
  let middle = NaN;
  let level = least;
  return (volts) => {
    if (Number.isNaN(middle)) middle = volts;
    middle += (volts - middle) * low;
    const v = volts - middle;
    // It goes by the loudest there has been in the last second or so: a note that dies away is heard to.
    level = Math.max(Math.abs(v), least, level * (1 - falls));
    return soft((v / level) * loud * level ** evenness);
  };
}
