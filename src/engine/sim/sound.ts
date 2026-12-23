// Sound made on the desk, on its way to the speakers: samples at a steady rate of circuit time, kept in a ring
// till someone takes them. An amplifier's come from what it's sent, a buzzer's from the voltage across it.

/** What the speaker plays, -1–1, as a ring; `written` counts every sample put in, `hz` how many come in a second. */
export interface Sounding {
  ring: Float32Array;
  written: number;
  hz: number;
}

/** The samples made since `from` (a count of `written`), and the rate they're at. */
export function soundSince(
  a: Readonly<Sounding> | undefined,
  from: number,
): { samples: Float32Array; hz: number; to: number } | null {
  if (!a || !a.hz) return null;
  const { ring, written, hz } = a;
  const n = Math.max(0, Math.min(written - from, ring.length));
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = ring[(written - n + i) & (ring.length - 1)];
  return { samples, hz, to: written };
}

/** Samples a second of what parts make themselves. */
export const VOICE_HZ = 24_000;

/** The sound of a part that isn't an amplifier. */
export class Voice implements Sounding {
  readonly ring = new Float32Array(1 << 14);
  written = 0;
  readonly hz = VOICE_HZ;

  put(sample: number): void {
    this.ring[this.written++ & (this.ring.length - 1)] = sample;
  }
}
