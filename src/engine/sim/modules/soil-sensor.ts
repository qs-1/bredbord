// The capacitive soil sensor: a timer chip sends a fast square wave into a long bare plate, and the damper the soil
// round it, the more of it that takes away. What's left, evened out, is AOUT: high when dry, lower when wet.

import type { ChipIO, ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';

const [GND, VCC, AOUT] = [1, 2, 3];
/** In air and in water, volts: its maker's 520 and 260 out of 1023 at 5 V. It has a regulator, so it's the same at 3.3 V. */
const DRY = (520 / 1023) * 5;
const WET = (260 / 1023) * 5;
/** What it takes, amps at 5 V, and what's between the plate and AOUT, ohms. */
const IDLE = 5e-3;
const OUT = 10e3;
/** What lets AOUT down again, ohms. */
const DOWN = 1e6;

class SoilSensor implements ModuleState {
  private readonly around = new Around('sensor-soil');
  private now = 0;

  volts(io: ChipIO): number {
    return (this.now = DRY + (WET - DRY) * (this.around.of(io).moisture / 100));
  }
  says(): string {
    return `Giving ${this.now.toFixed(2)} V`;
  }
}

export const SOIL_SENSOR_MODEL: ChipModel = {
  family: 'HC',
  vcc: VCC,
  gnd: GND,
  minVcc: 3,
  maxVcc: 5.5,
  inputs: [],
  outputs: [],
  joins: [
    [GND, AOUT],
    [VCC, GND],
    [AOUT, GND],
  ],
  // It comes through a diode, which only gives.
  oneWay: [0],
  init: () => ({ module: new SoilSensor() }),
  eval(io, s) {
    // With what lets it down taken into account, it's what its maker measured.
    io.join!(0, 1 / OUT, -(s.module as SoilSensor).volts(io) * (1 + OUT / DOWN));
    io.join!(1, IDLE / io.vcc);
    io.join!(2, 1 / DOWN);
  },
};
