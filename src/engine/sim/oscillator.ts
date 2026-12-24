// A crystal oscillator in a metal can: power it, and it gives a square wave at the frequency printed on it, for as long
// as it has power. Its frequency is the part's value (`speedOf`).

import { speedOf } from '../parts';
import type { Bit, ChipModel } from './chips';

/** Its four legs are where a 14-pin chip has pins 1, 7, 8 and 14. */
export const OSCILLATOR_OUT = 3;

/** One that a CPU keeps count of by itself (see machine.ts) holds still, and goes on by itself from `from`. */
export interface Oscillator {
  from: number;
  kept: boolean;
}

export const OSCILLATOR_MODEL: ChipModel = {
  family: 'HC',
  vcc: 4,
  gnd: 2,
  inputs: [],
  outputs: [OSCILLATOR_OUT],
  clocked: true,
  minVcc: 3,
  init: () => ({ module: { from: 0, kept: false } satisfies Oscillator }),
  eval(io, s) {
    const { from, kept } = s.module as Oscillator;
    const twice = 2 * speedOf(io.part);
    const still = kept || io.unheard;
    if (still || io.now < from - 1e-12) {
      io.set(OSCILLATOR_OUT, 0);
      s.wake = still ? Infinity : from;
      return;
    }
    // Low for the first half of each cycle since the circuit began, high for the second: nothing to add up, and so
    // nothing to drift.
    const half = Math.floor(io.now * twice + 1e-5);
    io.set(OSCILLATOR_OUT, (half & 1) as Bit);
    s.wake = (half + 1) / twice;
  },
};
