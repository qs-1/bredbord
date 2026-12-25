// The sound of a part burning out.

import { VOICE_HZ } from '../engine/sim/sound';
import { playOnce } from './pico/host';

const SECONDS = 0.35;

/** A snap with a dull knock under it, and a little fizz that dies away. */
function pop(): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.round(VOICE_HZ * SECONDS));
  let low = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / VOICE_HZ;
    const noise = Math.random() * 2 - 1;
    low += (noise - low) * 0.3;
    const snap = low * Math.exp(-t / 0.006);
    const knock = Math.sin(2 * Math.PI * (90 + 160 * Math.exp(-t / 0.01)) * t) * Math.exp(-t / 0.03);
    const fizz = (noise - low) * Math.exp(-t / 0.09) * Math.min(1, t / 0.02);
    // It ends in silence, not cut off.
    out[i] = (0.5 * snap + 0.3 * knock + 0.04 * fizz) * Math.min(1, i / 8, (out.length - i) / 200);
  }
  return out;
}

export const playPop = (): void => playOnce(pop(), VOICE_HZ);
