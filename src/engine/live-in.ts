// Sound that's coming in as it's played, from a microphone or a guitar's lead, for a signal generator to put into a
// circuit. It comes a little at a time, so the circuit can only be worked out as far as it has got.

import type { Played } from './sim/wave';

export const LIVE_HZ = 48_000;
/** Samples kept: over a second, a power of two. */
const KEPT = 1 << 16;

export class LiveIn implements Played {
  // As for the sounds it plays by itself: next to nothing is over 12 kHz.
  readonly step = 2 / LIVE_HZ;
  private readonly ring = new Float32Array(KEPT);
  private written = 0;
  /** Which sample is played at circuit time 0. */
  private first = 0;
  private open = false;

  /** Whether anything is coming in. While nothing is, it's silent. */
  get on(): boolean {
    return this.open;
  }

  start(): void {
    this.open = true;
    this.written = this.first = 0;
    this.ring.fill(0);
  }

  stop(): void {
    this.open = false;
  }

  hear(samples: Float32Array): void {
    for (const v of samples) this.ring[this.written++ & (KEPT - 1)] = v;
  }

  /** The circuit time it's known up to: what's drawn between two samples takes the two after as well. */
  get known(): number {
    return this.open ? (this.written - 2 - this.first) / LIVE_HZ : Infinity;
  }

  /** Has circuit time `t` be `behind` seconds before the last of what's known. */
  put(t: number, behind = 0): void {
    this.first = this.written - 2 - Math.round((t + behind) * LIVE_HZ);
  }

  /** For a circuit that isn't always as fast as the sound: it's moved on, or held back, only when it has to be. */
  follow(t: number, behind: number, most: number): void {
    if (!this.open) return;
    const ahead = this.known - t;
    if (ahead < 0 || ahead > most) this.put(t, behind);
  }

  at(t: number): number {
    if (!this.open) return 0;
    const x = t * LIVE_HZ + this.first;
    const k = Math.floor(x);
    const u = x - k;
    const [a, b, c, d] = [this.sample(k - 1), this.sample(k), this.sample(k + 1), this.sample(k + 2)];
    return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
  }

  private sample(k: number): number {
    return k < 0 || k >= this.written || k < this.written - KEPT ? 0 : this.ring[k & (KEPT - 1)];
  }
}

/** There's one, whichever generators play it. */
export const liveIn = new LiveIn();
