// A TMP36: a thermometer that gives volts. Half a volt at 0 °C and a hundredth more for each degree, whatever it's
// powered from.

import type { ChipIO, ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';

const [VS, VOUT, GND] = [1, 2, 3];
const AT_0 = 0.5;
const PER_DEGREE = 0.01;
/** Its output sinks by 60 µV for each µA taken, and it takes 50 µA for itself. */
const OUT_G = 1 / 60;
const IDLE_G = 50e-6 / 5;

class Tmp36 implements ModuleState {
  private readonly around = new Around('sensor-tmp36');
  celsius = 0;

  volts(io: ChipIO): number {
    this.celsius = this.around.of(io).temperature;
    return AT_0 + this.celsius * PER_DEGREE;
  }
  says(): string {
    return `Giving ${(AT_0 + this.celsius * PER_DEGREE).toFixed(3)} V`;
  }
}

export const TMP36_MODEL: ChipModel = {
  family: 'HC',
  vcc: VS,
  gnd: GND,
  minVcc: 2.7,
  maxVcc: 5.5,
  inputs: [],
  outputs: [],
  joins: [
    [GND, VOUT],
    [VS, GND],
  ],
  // It gives current and doesn't take any.
  oneWay: [0],
  init: () => ({ module: new Tmp36() }),
  eval(io, s) {
    io.join!(0, OUT_G, -(s.module as Tmp36).volts(io));
    io.join!(1, IDLE_G);
  },
};
