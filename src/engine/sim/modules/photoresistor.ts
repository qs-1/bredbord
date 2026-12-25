// A photoresistor, a GL5528: a resistance that falls as the light on it grows. In the dark it's 1 MΩ, at 10 lux
// 10 kΩ, and for ten times the light it's about a fifth, which is what the makers' "gamma 0.7" comes to.
//
// It follows a change of light a little late. The light is what's set on its card, or nearly none of that with the
// desk lamp off.

import { formatOhms } from '../../parts';
import type { ChipIO, ChipModel } from '../chips';
import { Around } from './around';
import { PHOTORESISTOR_WATTS } from '../../limits';
import type { ModuleState, Trouble } from './index';

const DARK = 1e6;
const AT_10_LUX = 10e3;
const GAMMA = 0.7;
/** How much light is left with the lamp off. */
const LAMP_OFF = 0.01;
/** How quickly it follows, how often the circuit hears of it, seconds, and when it's near enough there. */
const LAG = 25e-3;
const STEP = 2e-3;
const NEAR = 0.003;

let lampOff = false;
/** Whether the lamp over the desk is on. The circuit has to be put together again for it to show. */
export function setDeskLamp(on: boolean): void {
  lampOff = !on;
}

/** What it lets through at `lux`, siemens. */
const conducts = (lux: number): number => 1 / DARK + (lux / 10) ** GAMMA / AT_10_LUX;

/** Three figures, as a meter would show it. */
export const roughly = (ohms: number): string => formatOhms(Number(ohms.toPrecision(3)));

/** What's wrong with a sensor that's a resistance and gets `watts` of heat, where it stands `most`. */
export const cooked = (watts: number, most: number): Trouble | null =>
  watts > most * 1.05
    ? {
        message: `Too hot: ${watts.toFixed(2)} W, limit ${most} W. Put more resistance with it.`,
        keep: watts,
        strain: { by: 'watts', at: watts, most },
      }
    : null;

/** The heat in a link of `siemens` between its two pins. */
export const heatIn = (io: ChipIO, siemens: number): number => (io.volts(1) - io.volts(2)) ** 2 * siemens || 0;

class Photoresistor implements ModuleState {
  private readonly around = new Around('sensor-light');
  siemens = NaN;
  watts = 0;
  private lux = 0;
  private at = 0;

  /** Brings it to `now` and the light there is: true once it has got to where that takes it. */
  run(io: ChipIO): boolean {
    // Till now it was on its way to what the light was last time.
    const was = conducts(this.lux);
    const left = Math.exp((this.at - io.now) / LAG);
    this.at = io.now;
    this.lux = this.around.of(io).light * (lampOff ? LAMP_OFF : 1);
    const to = conducts(this.lux);
    this.siemens = Number.isNaN(this.siemens) ? to : was + (this.siemens - was) * left;
    if (Math.abs(this.siemens / to - 1) > NEAR) return false;
    this.siemens = to;
    return true;
  }

  says(): string {
    const lux = `${Number(this.lux.toPrecision(2)).toLocaleString('en')} lux`;
    return `${roughly(1 / this.siemens)}, ${lux}${lampOff ? ' with the lamp off' : ''}`;
  }
  trouble(): Trouble | null {
    return cooked(this.watts, PHOTORESISTOR_WATTS);
  }
}

export const PHOTORESISTOR_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [1, 2],
  outputs: [],
  joins: [[1, 2]],
  clocked: true,
  init: () => ({ module: new Photoresistor() }),
  eval(io, s) {
    const m = s.module as Photoresistor;
    const there = m.run(io);
    io.join!(0, m.siemens);
    m.watts = heatIn(io, m.siemens);
    s.wake = there ? Infinity : io.now + STEP;
  },
};
