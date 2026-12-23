// A 5 mm LED with a red, a green and a blue one in it, on four legs: R, the one they share, G and B. They're three
// LEDs like any others, each lighting by itself and needing a resistor of its own.

import type { ChipModel } from '../chips';

/** The volts at which each begins to light, and its resistance past that: 2 V and 3.1 V with 20 mA through them. */
const [RED, OTHERS, OHMS] = [1.76, 2.86, 12];
const SHARED = 2;

export const rgbLed = (shared: 'cathode' | 'anode'): ChipModel => ({
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [],
  outputs: [],
  leds: [1, 3, 4].map((leg) => ({
    anode: shared === 'anode' ? SHARED : leg,
    cathode: shared === 'anode' ? leg : SHARED,
    vf: leg === 1 ? RED : OTHERS,
    ohms: OHMS,
  })),
  eval: () => {},
});
