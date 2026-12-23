// What a signal generator can drive a net with: a voltage that moves by itself.

/** A sound being played: what it's at from one moment to the next, -1 to 1. */
export interface Played {
  at(t: number): number;
  /** How far apart to look at it for all of what's in it, seconds. */
  readonly step: number;
  /** For one that's still coming in, the time it's known up to. */
  readonly known?: number;
}

/**
 * `dc` plus `amp` times a sine of `omega` radians a second, or times an exponential that dies away at `lambda` a second
 * (so slow it's a straight line, for a ramp), both counted from time `from`; or times a sound that's played.
 */
export interface Wave {
  dc: number;
  amp: number;
  omega: number;
  lambda: number;
  from: number;
  play?: Played;
}

export function waveAt({ dc, amp, omega, lambda, from, play }: Wave, t: number): number {
  if (!amp) return dc;
  if (play) return dc + amp * play.at(t);
  return dc + amp * (omega ? Math.sin(omega * (t - from)) : Math.exp(-lambda * (t - from)));
}
