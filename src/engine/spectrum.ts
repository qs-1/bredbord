// The frequencies in what a scope has recorded: how much of the voltage goes up and down this often, for each of a few
// hundred frequencies side by side. That's an FFT, and it needs evenly spaced readings, which a recording hasn't got.

import { formatVolts, sampleBefore, valueAt, type Samples } from './scope';

export interface Spectrum {
  /** How strong each line is, volts RMS. The first is what's steady, and the n-th goes round n times in the stretch. */
  rms: Float64Array;
  /** Hertz from one line to the next. */
  hz: number;
}

/** Lines from nothing up to the highest frequency asked for: one to a pixel, or near enough. */
const LINES = 800;
/**
 * How many readings the stretch is cut into. It holds ten times the highest frequency asked for, so what's faster still,
 * as every sharp edge is, is averaged away rather than turning up as a slower wave that isn't there.
 */
const READINGS = 8192;
/** With fewer lines than this there's nothing to see. */
const TOO_FEW = 16;
/** Anything weaker than this is off the bottom of the screen, volts RMS. */
const FAINT = 1e-3;

/** The seconds of a signal it takes to tell its frequencies apart, up to `top` hertz. */
export const spectrumWindow = (top: number): number => LINES / top;

/** Cosines and sines of each turn's share, and Hann's window: worked out once. */
let tables: { cos: Float64Array; sin: Float64Array; hann: Float64Array } | null = null;
function made(): NonNullable<typeof tables> {
  if (tables) return tables;
  const turn = (k: number): number => (2 * Math.PI * k) / READINGS;
  return (tables = {
    cos: Float64Array.from({ length: READINGS / 2 }, (_, k) => Math.cos(turn(k))),
    sin: Float64Array.from({ length: READINGS / 2 }, (_, k) => -Math.sin(turn(k))),
    hann: Float64Array.from({ length: READINGS }, (_, k) => 0.5 - 0.5 * Math.cos(turn(k))),
  });
}

/** Turns readings into their frequencies, in place, and returns the other half of each (Cooley and Tukey's way). */
function transform(re: Float64Array): Float64Array {
  const im = new Float64Array(READINGS);
  const { cos, sin } = made();
  const n = READINGS;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const step = n / size;
    for (let from = 0; from < n; from += size)
      for (let k = 0; k < half; k++) {
        const a = from + k;
        const b = a + half;
        const c = cos[k * step];
        const s = sin[k * step];
        const x = re[b] * c - im[b] * s;
        const y = re[b] * s + im[b] * c;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
  }
  return im;
}

/**
 * The recording from `start` on as evenly spaced readings, `slot` seconds apart. Each is the average of what's round it,
 * the nearer the more it counts, and exactly so: a recording is straight lines, and their area is known. A reading of
 * one moment would catch a sharp edge now early, now late. Null if it was on nothing for any of it.
 */
function evenly(trace: Samples, start: number, slot: number): Float64Array | null {
  // For each slot, the voltage over it, and that weighed by how far along the slot it is.
  const all = new Float64Array(READINGS);
  const late = new Float64Array(READINGS);
  const { t, v } = trace;
  let i = Math.max(0, sampleBefore(trace, start) + 1);
  let [at, a] = [0, valueAt(trace, start)];
  if (!Number.isFinite(a)) return null;
  for (let k = 0; k < READINGS;) {
    // On to the next reading or the end of the slot, whichever comes first.
    const next = i < t.length ? (t[i] - start) / slot : Infinity;
    const to = Math.min(k + 1, next);
    const whole = next === Infinity ? a : v[i];
    if (!Number.isFinite(whole)) return null;
    const b = to === next ? whole : next > at && next !== Infinity ? a + ((whole - a) * (to - at)) / (next - at) : a;
    const [from, until, wide] = [at - k, to - k, to - at];
    if (wide > 0) {
      all[k] += ((a + b) / 2) * wide;
      late[k] += (wide / 6) * (2 * from * a + from * b + until * a + 2 * until * b);
    }
    [at, a] = [to, b];
    if (to === next) i++;
    if (to === k + 1) k++;
  }
  // Rising over the slot before and falling over its own. (The first has none before it, and Hann has no use for it.)
  const out = new Float64Array(READINGS);
  for (let k = 1; k < READINGS; k++) out[k] = late[k - 1] + all[k] - late[k];
  out[0] = all[0];
  return out;
}

/**
 * The frequencies up to `top` in the stretch that ends at `end`: as long as it takes to tell them apart, or as long as
 * there is. Null with too little of it, or where a wave has gone by too fast for all its turns to have been read.
 */
export function spectrum(trace: Samples | undefined, end: number, top: number): Spectrum | null {
  if (!trace?.t.length) return null;
  const start = Math.max(end - spectrumWindow(top), trace.t[0], trace.closeFrom ?? -Infinity);
  const span = end - start;
  const lines = Math.ceil(top * span - 1e-6);
  if (!(lines >= TOO_FEW)) return null;
  const re = evenly(trace, start, span / READINGS);
  if (!re) return null;
  const { hann } = made();
  // What's steady is taken off first: 5 V of it would drown a millivolt beside it.
  let steady = 0;
  for (let k = 0; k < READINGS; k++) steady += re[k] * hann[k];
  steady /= READINGS / 2;
  for (let k = 0; k < READINGS; k++) re[k] = (re[k] - steady) * hann[k];
  const im = transform(re);
  // One past the edge, for the line that's drawn off it.
  const rms = new Float64Array(lines + 2);
  rms[0] = Math.abs(steady);
  for (let k = 1; k < rms.length; k++) {
    // The averaging took a little off the faster ones.
    const x = (Math.PI * k) / READINGS;
    const lost = (Math.sin(x) / x) ** 2;
    rms[k] = (Math.hypot(re[k], im[k]) * 4) / READINGS / Math.SQRT2 / lost;
  }
  return { rms, hz: 1 / span };
}

/**
 * The strongest frequency, and how strong it is, volts RMS; null when there's none to speak of. It mostly lies between
 * two lines, and how much of it is in each says where, for a steady wave exactly. It has to stand out from those either
 * side: a voltage that climbs or steps, or a wave too slow for this, is all downhill from the left, and goes round at
 * none of them.
 */
export function strongest(s: Spectrum | null): { hz: number; rms: number } | null {
  if (!s) return null;
  const { rms, hz } = s;
  let k = 0;
  let most = FAINT;
  for (let i = 2; i < rms.length - 1; i++)
    if (rms[i] >= most && rms[i] > rms[i - 1] && rms[i] >= rms[i + 1]) [k, most] = [i, rms[i]];
  if (!k) return null;
  // Taking off what's steady takes something off the first line too, so the one after it goes by the line above it.
  const slow = k === 2;
  const side = slow || rms[k + 1] > rms[k - 1] ? 1 : -1;
  const a = rms[k + side] / rms[k];
  const found = (2 * a - 1) / (a + 1);
  if (slow && found < -0.5) return null;
  const off = Math.max(slow ? -0.5 : 0, Math.min(0.5, found));
  const x = Math.PI * off;
  const peak = off ? (x * (1 - off * off)) / Math.sin(x) : 1;
  return { hz: (k + side * off) * hz, rms: rms[k] * peak };
}

/** Volts RMS as dBV: 0 is 1 V, and every 20 less is a tenth. */
export const decibels = (rms: number): number => 20 * Math.log10(rms);

/** How strong a frequency is, in dBV or in volts. */
export const formatStrength = (rms: number, volts: boolean, space = ' '): string =>
  volts ? formatVolts(rms, space) : `${decibels(rms).toFixed(1).replace('-', '−')}${space}dBV`;
