// An SW-520D: a little can with two loose balls in it, standing on its two legs. Upright, the balls lie across the legs
// and join them; leant past 45° they roll away and leave them apart.

import type { ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';

/** How far it's leant when the balls go, degrees, and the little less it takes to bring them back. */
const GOES = 45;
const BACK = 42;
const CLOSED = 1 / 0.1;
/** What it's made to carry, amps. */
const MOST = 0.02;

class TiltSwitch implements ModuleState {
  readonly around = new Around('tilt-switch');
  closed = true;
  amps = 0;

  /** Leans it to `degrees`: true if that leaves its legs joined. */
  lean(degrees: number): boolean {
    return (this.closed = degrees <= (this.closed ? GOES : BACK));
  }

  says(): string {
    return this.closed ? 'Closed' : 'Open';
  }
  trouble(): { message: string; keep: number } | null {
    return this.amps > MOST * 1.05
      ? { message: `Too much current through it: ${Math.round(this.amps * 1000)} mA, limit 20 mA.`, keep: this.amps }
      : null;
  }
}

export const TILT_SWITCH_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [1, 2],
  outputs: [],
  joins: [[1, 2]],
  init: () => ({ module: new TiltSwitch() }),
  eval(io, s) {
    const m = s.module as TiltSwitch;
    io.join!(0, m.lean(m.around.of(io).lean) ? CLOSED : 0);
    m.amps = m.closed ? Math.abs(io.volts(1) - io.volts(2)) * CLOSED || 0 : 0;
  },
};
