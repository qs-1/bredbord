// An HC-SR501 motion sensor on its pins VCC, OUT, GND.
//
// It sees warm things that move, by how the infrared under its dome changes, and holds OUT high for a while after.
// How long, how far it reaches and what it does if there's more to see meanwhile are set on it, by two knobs and a
// jumper: at H each movement starts the time over, at L it runs out whatever happens. After that it's blind for a
// moment, so that OUT going low isn't itself taken for something. For its first minute it can go off by itself.

import type { ChipIO, ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';

const [VCC, OUT, GND] = [1, 2, 3];

/** How long it's blind after OUT goes low, seconds. */
const BLIND = 2.5;
/** How long it takes to settle once it has power, and when in that time it goes off for nothing, seconds. */
const SETTLES = 60;
const ITSELF = [2, 21];
/** Its own regulator's volts, which are what OUT gives through a resistor on the board, ohms. */
const LOGIC = 3.3;
const OHMS = 1000;

export class Pir implements ModuleState {
  readonly around = new Around('sensor-pir');
  state: 'watching' | 'high' | 'blind' = 'watching';
  /** When it next does something by itself. */
  wake = Infinity;
  /** Circuit time it got its power, and when it was last set off, or went blind. */
  private began = NaN;
  private since = 0;
  private falseAlarms = 0;
  private sees = false;
  private range = 0;
  private delay = 0;
  private repeats = true;
  private io: ChipIO | null = null;

  run(io: ChipIO): void {
    this.io = io;
    const { now } = io;
    if (Number.isNaN(this.began)) this.began = now;
    const { motion, delay, range, repeats } = this.around.of(io);
    [this.delay, this.range, this.repeats] = [delay, range, repeats > 0];
    const saw = this.sees;
    this.sees = motion > 0 && motion <= range;
    const alarm = now >= this.began + (ITSELF[this.falseAlarms] ?? Infinity);
    if (alarm) this.falseAlarms++;
    // The last of a movement counts too: the time runs from when it stops.
    if (this.state === 'high' && repeats && (this.sees || saw || alarm)) this.since = now;
    if (now >= this.ends) {
      this.state = this.state === 'high' ? 'blind' : 'watching';
      this.since = now;
    }
    if (this.state === 'watching' && (this.sees || alarm)) {
      this.state = 'high';
      this.since = now;
    }
    this.wake = Math.min(this.ends, this.began + (ITSELF[this.falseAlarms] ?? Infinity));
  }

  /** When what it's doing is over. */
  private get ends(): number {
    if (this.state === 'watching') return Infinity;
    return this.since + (this.state === 'high' ? this.delay : BLIND);
  }

  says(): string {
    const now = this.io?.now ?? 0;
    const left = Math.ceil(this.began + SETTLES - now);
    const settling = left > 0 ? `. Still settling: for another ${left} s it can go off by itself` : '';
    if (this.state === 'blind') return `OUT has just gone low, so it takes no notice for a moment${settling}`;
    if (this.state === 'high') {
      const stays = this.sees && this.repeats;
      return `OUT is high${stays ? '' : ` for another ${Math.max(1, Math.ceil(this.ends - now))} s`}${settling}`;
    }
    return `Nobody moving within ${this.range} m${settling}`;
  }
}

export const PIR_MODEL: ChipModel = {
  family: 'HC',
  vcc: VCC,
  gnd: GND,
  minVcc: 4.5,
  maxVcc: 20,
  inputs: [],
  outputs: [OUT],
  joins: [[OUT, GND]],
  clocked: true,
  init: () => ({ module: new Pir() }),
  eval(io, s) {
    const m = s.module as Pir;
    m.run(io);
    io.join!(0, 1 / OHMS, m.state === 'high' ? LOGIC : 0);
    s.wake = m.wake;
  },
};
