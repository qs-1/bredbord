// Sounds a signal generator can play into a circuit instead of a wave: a guitar and a drum kit, worked out here from
// how each makes its sound, and one of your own. Each goes round and round, at 48,000 samples a second and as loud as
// from -1 to 1.

import type { GeneratorDoc } from './circuit';
import { liveIn } from './live-in';
import { decodeBytes, encodeBytes } from './roms';
import type { Played } from './sim/wave';

const HZ = 48_000;

/** The same numbers from -1 to 1 every time, as good as noise. */
function noise(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return s / 2 ** 31;
  };
}

/** Takes what's above `hz` out of it, with a peak there of `peak` times. */
function below(all: Float64Array, hz: number, peak: number): Float64Array {
  const w = (2 * Math.PI * hz) / HZ;
  const alpha = Math.sin(w) / (2 * peak);
  const b = (1 - Math.cos(w)) / 2 / (1 + alpha);
  const [a1, a2] = [(-2 * Math.cos(w)) / (1 + alpha), (1 - alpha) / (1 + alpha)];
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return all.map((x) => {
    const y = b * (x + 2 * x1 + x2) - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, x, y1, y];
    return y;
  });
}

/** As loud as it may be, with what rings on past its end carried round to its start. */
function finish(from: Float64Array, length: number): Float32Array {
  const out = new Float32Array(length);
  from.forEach((v, i) => (out[i % length] += v));
  let [middle, most] = [0, 0];
  for (const v of out) middle += v / length;
  for (const v of out) most = Math.max(most, Math.abs(v - middle));
  return out.map((v) => (v - middle) / (most || 1));
}

/** Beats a second, and beats to a round. */
const BEAT = 60 / 100;
const BEATS = 8;
const ROUND = Math.round(BEATS * BEAT * HZ);

/**
 * A string plucked at `at` seconds for `lasts` seconds: a burst of noise as long as one turn of its note, going round
 * and losing its highest part each time, as a string does at its ends. The pick is a seventh of the way along it, and
 * the pickup a fifth: neither can have any of a harmonic that's still at that point.
 */
function pluck(out: Float64Array, hz: number, at: number, lasts: number, loud: number, seed: number): void {
  const turn = HZ / hz - 0.5;
  const whole = Math.floor(turn);
  // The rest of a sample, by a filter that delays and does nothing else.
  const part = turn - whole;
  const a = (1 - part) / (1 + part);
  const random = noise(seed);
  let smooth = 0;
  const burst = Float64Array.from({ length: whole }, () => (smooth += 0.35 * (random() - smooth)));
  const line = burst.map((v, i) => v - burst[(i + whole - Math.round(whole / 7)) % whole]);
  const mean = line.reduce((sum, v) => sum + v, 0) / whole;
  const heard = new Float64Array(whole);
  const pickup = Math.round(whole / 5);
  const keeps = 0.5 ** (1 / (hz * 1.4));
  const from = Math.round(at * HZ);
  const damped = from + Math.round(lasts * HZ);
  let [before, x1, y1, gone] = [0, 0, 0, 1];
  for (let i = 0; from + i < out.length && gone > 1e-4; i++) {
    const k = i % whole;
    const v = i < whole ? line[k] - mean : line[k];
    heard[k] = v;
    // A hand laid on it.
    if (from + i > damped) gone *= 0.9985;
    out[from + i] += loud * gone * Math.min(1, i / 40) * (v - 0.8 * heard[(k + whole - pickup) % whole]);
    const lower = keeps * (0.5 * v + 0.5 * before);
    before = v;
    const y = a * lower + x1 - a * y1;
    [x1, y1] = [lower, y];
    line[k] = y;
  }
}

/** Two bars in E minor: a chord to hear ring, and single notes. */
function guitar(): Float32Array {
  const out = new Float64Array(ROUND + 3 * HZ);
  const note = (semitones: number): number => 82.41 * 2 ** (semitones / 12);
  // The beat, how many beats it lasts, and notes counted from the open low E.
  const played: [beat: number, lasts: number, notes: number[]][] = [
    [0, 1.4, [0, 7, 12]],
    [1.5, 0.45, [3, 10]],
    [2, 1.4, [5, 12]],
    [3.5, 0.45, [12]],
    [4, 0.5, [15]],
    [4.5, 0.5, [17]],
    [5, 0.95, [19]],
    [6, 0.5, [17]],
    [6.5, 0.5, [15]],
    [7, 0.95, [12]],
  ];
  let seed = 1;
  for (const [beat, lasts, notes] of played)
    notes.forEach((n, i) => pluck(out, note(n), beat * BEAT + i * 0.008, lasts * BEAT, i ? 0.8 : 1, seed++));
  // The coil of its pickup and the cable it's on: brightest at 4.5 kHz, and little above.
  return finish(below(out, 4500, 1.6), ROUND);
}

/** Two bars on a kick, a snare and a closed hi-hat. */
function drums(): Float32Array {
  const out = new Float64Array(ROUND + HZ);
  const random = noise(7);
  const hit = (beat: number, seconds: number, sound: (t: number) => number): void => {
    const from = Math.round(beat * BEAT * HZ);
    for (let i = 0; i < seconds * HZ; i++) out[from + i] += Math.min(1, i / 20) * sound(i / HZ);
  };
  // Its skin is tightest as it's hit, so the note falls.
  const kick = (t: number): number => {
    const turns = 48 * t + (95 / 28) * (1 - Math.exp(-28 * t));
    return Math.sin(2 * Math.PI * turns) * Math.exp(-9 * t);
  };
  const snare = (): ((t: number) => number) => {
    let low = 0;
    return (t) => {
      const n = random();
      low += 0.25 * (n - low);
      return 0.55 * (n - low) * Math.exp(-17 * t) + 0.4 * Math.sin(2 * Math.PI * 185 * t) * Math.exp(-24 * t);
    };
  };
  const hat = (loud: number): ((t: number) => number) => {
    let [a, b] = [0, 0];
    return (t) => {
      const n = random();
      a += 0.6 * (n - a);
      b += 0.6 * (n - a - b);
      return loud * (n - a - b) * Math.exp(-55 * t);
    };
  };
  for (const beat of [0, 2.5, 4, 5.5, 6]) hit(beat, 0.5, kick);
  for (const beat of [1, 3, 5, 7]) hit(beat, 0.35, snare());
  for (let k = 0; k < BEATS * 2; k++) hit(k / 2, 0.12, hat(k % 2 ? 0.2 : 0.32));
  return finish(below(below(out, 9500, 0.54), 9500, 1.31), ROUND);
}

// ---- one of your own ----

/** What of a file is kept in the circuit: the start of it, seconds, and samples a second. */
export const OWN_SECONDS = 8;
export const OWN_HZ = 24_000;
export const OWN_LENGTH = OWN_SECONDS * OWN_HZ;

/** A sample in a byte, finer the quieter it is, as telephone lines carry them (µ-law). */
const MU = 255;
export function packSound(samples: Float32Array): string {
  const n = Math.min(samples.length, OWN_LENGTH);
  let most = 0;
  for (let i = 0; i < n; i++) most = Math.max(most, Math.abs(samples[i]));
  const bytes = Uint8Array.from({ length: n }, (_, i) => {
    // Its end meets its start: each fades to nothing in 5 ms.
    const fade = Math.min(1, i / 120, (n - 1 - i) / 120);
    const v = (samples[i] / (most || 1)) * fade;
    return Math.round(127.5 + 127.5 * Math.sign(v) * (Math.log1p(MU * Math.abs(v)) / Math.log1p(MU)));
  });
  return encodeBytes(bytes);
}

function unpack(packed: string): Float32Array {
  const bytes = decodeBytes(packed, Math.min(OWN_LENGTH, Math.floor((packed.length * 3) / 4)));
  const n = packed.endsWith('==') ? bytes.length - 2 : packed.endsWith('=') ? bytes.length - 1 : bytes.length;
  const half = Float32Array.from(bytes.subarray(0, n), (b) => {
    const v = (b - 127.5) / 127.5;
    return Math.sign(v) * ((1 + MU) ** Math.abs(v) - 1) * (1 / MU);
  });
  // Those in between, from the eight on either side.
  const taps = Array.from({ length: 8 }, (_, k) => {
    const x = Math.PI * (k + 0.5);
    return (Math.sin(x) / x) * Math.cos((Math.PI * (k + 0.5)) / 17) ** 2;
  });
  const out = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    out[2 * i] = half[i];
    for (let k = 0; k < 8; k++) out[2 * i + 1] += taps[k] * (half[(i - k + n) % n] + half[(i + 1 + k) % n]);
  }
  return out;
}

/** Tells one packed sound from another without going through all of it. */
export const soundKey = (packed = ''): string =>
  packed.length + Array.from({ length: 48 }, (_, k) => packed[Math.floor(((k + 0.5) / 48) * packed.length)]).join('');

// ---- playing one ----

const MADE = { guitar, drums } as const;
const kept = new Map<string, Float32Array>();
/** The last few worked out are kept: a circuit is put together again at every edit. */
function samplesOf({ wave, sound }: Pick<GeneratorDoc, 'wave' | 'sound'>): Float32Array {
  const key = wave === 'file' ? soundKey(sound) : wave;
  let samples = kept.get(key);
  if (!samples) {
    samples = wave === 'guitar' || wave === 'drums' ? MADE[wave]() : unpack(sound ?? '');
    if (kept.size > 7) kept.delete(kept.keys().next().value!);
    kept.set(key, samples);
  }
  return samples;
}

/** What a generator plays, `speed` times as fast as it was, or null if it's nothing yet. */
export function playedBy(g: Pick<GeneratorDoc, 'wave' | 'sound' | 'speed'>): Played | null {
  if (g.wave === 'live') return liveIn;
  const samples = samplesOf(g);
  const n = samples.length;
  if (!n) return null;
  const rate = HZ * (g.speed ?? 1);
  return {
    // Next to nothing in them is over 12 kHz: a look at every other sample misses nothing.
    step: 2 / rate,
    at(t) {
      const x = ((t * rate) % n) + (t < 0 ? n : 0);
      const k = Math.floor(x);
      const u = x - k;
      const [a, b, c, d] = [samples[(k + n - 1) % n], samples[k % n], samples[(k + 1) % n], samples[(k + 2) % n]];
      // A curve through the four round it, with no corners where one meets the next.
      return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
    },
  };
}
