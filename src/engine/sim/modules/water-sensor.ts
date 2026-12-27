// The red water level sensor: ten bare traces, every other one on the supply and those between on the base of a
// transistor whose emitter is S. Water joins them, the better the more of them it covers, so S rises with it.

import type { ChipIO, ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';

const [S, PLUS, MINUS] = [1, 2, 3];
/** The resistors to the traces and from S to ground, ohms, and the transistor's gain and base volts. */
const R = 100;
const GAIN = 200;
const BASE = 0.7;
/** What tap water leaves between the traces with a millimetre of them in it, ohms: all 40 give S about half the supply. */
const TAP_WATER = 600e3;

/** What S gives with `mm` of the traces in water, volts. */
function given(mm: number, vcc: number): number {
  if (!(mm > 0)) return 0;
  const seen = R * (GAIN + 1);
  return (Math.max(0, vcc - BASE) * seen) / (seen + R + TAP_WATER / mm);
}

class WaterSensor implements ModuleState {
  private readonly around = new Around('sensor-water');
  private now = 0;

  volts(io: ChipIO): number {
    return (this.now = given(this.around.of(io).water, io.vcc));
  }
  says(): string {
    return `Giving ${this.now.toFixed(2)} V`;
  }
}

export const WATER_SENSOR_MODEL: ChipModel = {
  family: 'HC',
  vcc: PLUS,
  gnd: MINUS,
  minVcc: 3,
  maxVcc: 5.5,
  inputs: [],
  outputs: [],
  joins: [
    [PLUS, S],
    [S, MINUS],
  ],
  leds: [{ anode: PLUS, cathode: MINUS, vf: 1.7, ohms: 1000 }],
  init: () => ({ module: new WaterSensor() }),
  eval(io, s) {
    const volts = (s.module as WaterSensor).volts(io);
    // The transistor lets through what the resistor under it needs for that.
    io.join!(0, volts / (R * (io.vcc - volts)));
    io.join!(1, 1 / R);
  },
};
