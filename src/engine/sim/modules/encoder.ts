// A KY-040: a rotary encoder on a board, with 10 kΩ from CLK and from DT up to +. Turning its shaft shorts the two to GND
// by turns, once each from one click to the next, and which goes first says which way it's going. Pushing the shaft
// shorts SW to GND: nothing on the board pulls that one up.

import type { ChipIO, ChipModel, ChipState } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';

const [CLK, DT, SW, PLUS, GND] = [1, 2, 3, 4, 5];
const PULL_UP = 1 / 10e3;
const CONTACT = 1 / 0.1;
/** A quarter of the way to the next click, seconds, turned as fast as a hand does. */
const QUARTER = 5e-3;

/** What pushing its shaft is called, among the controls. */
export const KNOB = 'knob';
/** Clicks in a whole turn. */
export const CLICKS = 20;

export class Encoder implements ModuleState {
  readonly around = new Around('encoder-ky040');
  /** Where the shaft is, in quarters of a click. */
  at = NaN;
  down = false;
  private next = 0;

  /** Turns it on towards where it's been turned to; when it's to go on, or Infinity. */
  private turn(now: number, clicks: number): number {
    const to = Math.round(clicks) * 4;
    // As the power comes on it's already there.
    if (Number.isNaN(this.at)) this.at = to;
    if (this.at !== to && now >= this.next) {
      this.at += Math.sign(to - this.at);
      this.next = now + QUARTER;
    }
    return this.at === to ? Infinity : this.next;
  }

  run(io: ChipIO, s: ChipState): void {
    s.wake = this.turn(io.now, this.around.of(io).turn);
    this.down = !!io.pressed?.(KNOB);
    // Clockwise CLK goes first: low, then DT, and back up in the same order.
    const quarter = ((this.at % 4) + 4) % 4;
    io.join!(2, quarter === 1 || quarter === 2 ? CONTACT : 0);
    io.join!(3, quarter === 2 || quarter === 3 ? CONTACT : 0);
    io.join!(4, this.down ? CONTACT : 0);
  }

  says(): string {
    const clicks = Math.round(this.at / 4);
    const where = clicks
      ? `${Math.abs(clicks)} ${Math.abs(clicks) > 1 ? 'clicks' : 'click'} ${clicks > 0 ? 'on' : 'back'}`
      : 'Not turned';
    return this.down ? `${where}, pressed` : where;
  }
}

const pullUps = (io: ChipIO): void => {
  io.join!(0, PULL_UP);
  io.join!(1, PULL_UP);
};

export const ENCODER_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  clocked: true,
  inputs: [],
  outputs: [],
  joins: [
    [PLUS, CLK],
    [PLUS, DT],
    [CLK, GND],
    [DT, GND],
    [SW, GND],
  ],
  rest: pullUps,
  init: () => ({ module: new Encoder() }),
  eval(io, s) {
    pullUps(io);
    (s.module as Encoder).run(io, s);
  },
};
