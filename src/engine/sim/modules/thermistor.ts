// A thermistor, an MF52 bead: 10 kΩ at 25 °C, and less the warmer it is, by the makers' "B" of 3950.

import type { ChipIO, ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';
import { cooked, heatIn, roughly } from './photoresistor';

const AT_25 = 10e3;
const B = 3950;
const KELVIN = 273.15;
/** The heat it stands, watts. */
const MOST = 0.05;

const ohmsAt = (celsius: number): number => AT_25 * Math.exp(B / (celsius + KELVIN) - B / (25 + KELVIN));

class Thermistor implements ModuleState {
  private readonly around = new Around('sensor-thermistor');
  private celsius = 25;
  ohms = AT_25;
  watts = 0;

  run(io: ChipIO): void {
    this.celsius = this.around.of(io).temperature;
    this.ohms = ohmsAt(this.celsius);
    this.watts = heatIn(io, 1 / this.ohms);
  }

  says(): string {
    return `${roughly(this.ohms)} at ${this.celsius} °C`;
  }
  trouble(): { message: string; keep: number } | null {
    return cooked(this.watts, MOST);
  }
}

export const THERMISTOR_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [1, 2],
  outputs: [],
  joins: [[1, 2]],
  init: () => ({ module: new Thermistor() }),
  eval(io, s) {
    const m = s.module as Thermistor;
    m.run(io);
    io.join!(0, 1 / m.ohms);
  },
};
