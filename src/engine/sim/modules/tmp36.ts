// The thermometers that give volts, a hundredth more for each degree whatever they're powered from: a TMP36, half a
// volt at 0 °C, and an LM35, nothing.

import type { ChipIO, ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';

const [VS, VOUT, GND] = [1, 2, 3];
const PER_DEGREE = 0.01;

interface Kind {
  id: string;
  /** What it gives at 0 °C, volts. */
  at0: number;
  /** How far its output sinks for each amp taken, ohms. */
  ohms: number;
  /** What it takes for itself, amps at 5 V. */
  idle: number;
  /** What its output can take rather than give, siemens: next to nothing. */
  sinks: number;
  supply: readonly [least: number, most: number];
}

class Thermometer implements ModuleState {
  private readonly around: Around;
  private given = 0;

  constructor(private readonly kind: Kind) {
    this.around = new Around(kind.id);
  }

  volts(io: ChipIO): number {
    return (this.given = this.kind.at0 + this.around.of(io).temperature * PER_DEGREE);
  }
  says(): string {
    return `Giving ${this.given.toFixed(3)} V`;
  }
}

const thermometer = (kind: Kind): ChipModel => ({
  family: 'HC',
  vcc: VS,
  gnd: GND,
  minVcc: kind.supply[0],
  maxVcc: kind.supply[1],
  inputs: [],
  outputs: [],
  joins: [
    [GND, VOUT],
    [VS, GND],
    [VOUT, GND],
  ],
  // It gives current and hardly takes any.
  oneWay: [0],
  init: () => ({ module: new Thermometer(kind) }),
  eval(io, s) {
    io.join!(0, 1 / kind.ohms, -(s.module as Thermometer).volts(io));
    io.join!(1, kind.idle / 5);
    io.join!(2, kind.sinks);
  },
});

export const TMP36_MODEL = thermometer({
  id: 'sensor-tmp36',
  at0: 0.5,
  ohms: 60,
  idle: 50e-6,
  sinks: 0,
  supply: [2.7, 5.5],
});

export const LM35_MODEL = thermometer({
  id: 'sensor-lm35',
  at0: 0,
  ohms: 0.4,
  idle: 56e-6,
  sinks: 1e-6,
  supply: [4, 30],
});
