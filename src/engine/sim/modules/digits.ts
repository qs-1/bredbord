// Four seven-segment digits in one body, as the 5461AS and 5461BS. The digits share their segment pins, and each has a
// common pin of its own, so a program lights one digit at a time, faster than the eye sees.

import { LED_VF } from '../../parts';
import type { ChipModel } from '../chips';

export const DIGITS = 4;
/** The pins of segments a to g and the point, then the common pins of digits 1 to 4, from the left. */
export const DIGIT_SEGMENTS: readonly number[] = [11, 7, 4, 2, 1, 10, 5, 3];
export const DIGIT_COMMONS: readonly number[] = [12, 9, 8, 6];
/** A segment's resistance past the volts it begins to light at. */
const OHMS = 12;

/** Its LEDs go digit by digit, each a to g and then the point. */
export const digits = (common: 'cathode' | 'anode'): ChipModel => ({
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [],
  outputs: [],
  leds: DIGIT_COMMONS.flatMap((shared) =>
    DIGIT_SEGMENTS.map((segment) => ({
      anode: common === 'anode' ? shared : segment,
      cathode: common === 'anode' ? segment : shared,
      vf: LED_VF.red,
      ohms: OHMS,
    })),
  ),
  eval: () => {},
});
