// A small loudspeaker on two legs: a coil on a cone, 8 ohms to whatever drives it. It takes real current, so a chip's
// pin or an op-amp hardly moves it without a transistor or a resistor and something after them. It plays what's across
// it, but a cone this small hardly moves the air at anything low: voices and tunes come out thin, as they do from a
// real one.
// https://www.adafruit.com/product/1890: 8 ohms, 0.25 W and 0.5 W at the most, at its easiest at 680 Hz, up to 10 kHz.

import type { ChipModel } from '../chips';
import { Ear, EAR_HZ, soft, type Hearing } from '../ear';
import { SPEAKER_WATTS as MOST } from '../../limits';
import type { ModuleState, Trouble } from './index';

const OHMS = 8;
/** What it's made for, watts, and the volts at the top of a sine of that. */
const RATED = 0.25;
const FULL = Math.sqrt(2 * RATED * OHMS);
const [LOWEST, HIGHEST] = [680, 10_000];
/** The time its coil takes to warm, seconds: a click is no harm. */
const WARMS = 0.2;

/** What its cone does of the volts across it: it follows what's between its lowest and highest. */
function cone(): Hearing {
  // Two resonances, one that lets through what's above it and one what's below, each as one step of a difference.
  const bent = (hz: number, above: boolean): Hearing => {
    const w = (2 * Math.PI * hz) / EAR_HZ;
    const [cos, alpha] = [Math.cos(w), Math.sin(w) / 1.6];
    const all = 1 + alpha;
    const b = (above ? 1 + cos : 1 - cos) / 2 / all;
    const [middle, a1, a2] = [above ? -2 * b : 2 * b, (-2 * cos) / all, (1 - alpha) / all];
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    return (x) => {
      const y = b * (x + x2) + middle * x1 - a1 * y1 - a2 * y2;
      [x2, x1, y2, y1] = [x1, x, y1, y];
      return y;
    };
  };
  const [above, below] = [bent(LOWEST, true), bent(HIGHEST, false)];
  return (volts) => soft(below(above(volts)) / FULL);
}

export class Speaker implements ModuleState {
  /** Average power in its coil lately, watts. */
  watts = 0;
  /** Where its cone is just now: out at 1, in at -1. A steady voltage holds it there and makes no sound. */
  moved = 0;
  private readonly plays = cone();
  readonly sound = new Ear((volts) => {
    this.watts += (volts ** 2 / OHMS - this.watts) / (WARMS * EAR_HZ);
    this.moved = soft(volts / FULL);
    return this.plays(volts);
  });

  says(): string {
    if (this.watts < 1e-6) return 'Quiet';
    const mw = this.watts * 1000;
    return `Playing, ${mw < 1 ? 'under 1' : mw.toFixed(mw < 10 ? 1 : 0)} mW`;
  }
  trouble(): Trouble | null {
    if (this.watts <= MOST) return null;
    return {
      message: `Too much power: ${this.watts.toFixed(this.watts < 1 ? 2 : 1)} W, limit ${MOST} W.`,
      keep: this.watts,
      strain: { by: 'watts', at: this.watts, most: MOST },
    };
  }
}

export const SPEAKER_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [],
  outputs: [],
  joins: [[1, 2]],
  hears: [1, 2],
  init: () => ({ module: new Speaker() }),
  eval: (io) => io.join!(0, 1 / OHMS),
};
