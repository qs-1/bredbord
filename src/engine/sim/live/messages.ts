// What the page, the audio thread and a live circuit's own thread say to one another.

import type { Playing } from './player';

/** Page to the circuit's thread: the way to the audio thread, first of all, and then each circuit as it changes. */
export type ToLive = { port: MessagePort } | { run: number; playing: Playing };

/** Audio thread to the circuit's: what has been heard. */
export interface FromLine {
  run: number;
  samples: Float32Array;
}
/** And back: what's to be played for it; or, as there was no time for it, how many samples nothing comes for. */
export type ToLine = { run: number; samples: Float32Array } | { run: number; skipped: number };
