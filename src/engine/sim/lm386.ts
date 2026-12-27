// The LM386: an amplifier for a small speaker, from the drawing of its inside on the first page of its datasheet. All its
// resistors are there as they're drawn, so what's wired to its gain pins, or from one of them to its output, and a
// capacitor on its bypass pin do what they do to a real one.
//
// Each input holds an emitter a little above it. The two emitters are joined through 150 Ω and 1.35 kΩ, with pin 8
// between those and pin 1 at the far end. The one by pin 8 is fed from the supply through 30 kΩ, whose middle is
// pin 7, and pin 1 from the output through 15 kΩ. The output goes wherever makes the same current go into both.

import type { ChipIO, ChipModel } from './chips';
import type { ModuleState } from './modules';

const [GAIN, MINUS, PLUS, GND, OUT, VS, BYPASS, GAIN_8] = [1, 2, 3, 4, 5, 6, 7, 8];
/** The emitter by pin 8, inside it. */
const EMITTER = 9;

/** How far above its input an emitter is: two transistors' worth, volts. */
const ABOVE = 1.2;
/** A little of the 150 Ω, for the emitter's current to show across. */
const SENSE = 1;
/** The other transistor's collector: a megohm, which takes the same current out of pin 1. */
const COLLECTOR = 1e6;
/** What brings its output to half its supply with nothing going in, amps: half a volt or so in 15 kΩ. */
const CENTRES = ABOVE / 2 / 15e3;
/** Quicker than anything that would notice. */
const AT_ONCE = { slew: 1e30 };
const anything = { source: 1, sink: 1 };

/** The output's own gain, and where that has come down to 1: 300 kHz times the 21 it's 300 kHz at. */
const GAIN_WITHIN = 1e4;
const UNITY = 6.3e6;
/** How near its supply and ground it gets with no load, volts; its resistance there; and all it can give, amps. */
const SHORT_OF = 0.6;
const OHMS = 2;
const MOST = 0.43;
/** What its inputs take, volts from ground either way. */
const INPUT = 0.4;

const RESISTORS: readonly (readonly [a: number, b: number, ohms: number])[] = [
  [VS, BYPASS, 15e3],
  [BYPASS, EMITTER, 15e3],
  [EMITTER, GAIN_8, 150 - SENSE],
  [GAIN_8, GAIN, 1.35e3],
  [GAIN, OUT, 15e3],
  [MINUS, GND, 50e3],
  [PLUS, GND, 50e3],
];

class Lm386 implements ModuleState {
  io: ChipIO | null = null;

  trouble(): { message: string; keep?: number } | null {
    const { io } = this;
    if (!io) return null;
    for (const pin of [MINUS, PLUS]) {
      const volts = io.volts(pin);
      if (Math.abs(volts) > INPUT * 1.05)
        return {
          message: `Too much voltage on pin ${pin}: ${volts.toFixed(1)} V, limit ${INPUT} V.`,
          keep: Math.abs(volts),
        };
    }
    const amps = io.gives?.(2) ?? 0;
    return Math.abs(amps) > MOST * 0.999
      ? { message: `At its limit: pin ${OUT} ${amps > 0 ? 'gives' : 'takes'} ${MOST * 1000} mA, all it can.` }
      : null;
  }
}

const resistors = (io: ChipIO): void => RESISTORS.forEach(([, , ohms], k) => io.join!(k, 1 / ohms));

export const LM386_MODEL: ChipModel = {
  family: 'ANALOG',
  vcc: VS,
  gnd: GND,
  minVcc: 4,
  maxVcc: 15,
  idle: 0.004,
  within: 1,
  inputs: [],
  outputs: [OUT],
  joins: RESISTORS.map(([a, b]) => [a, b] as const),
  rest: resistors,
  amplifiers: {
    units: [
      // Holds the emitter by pin 8 over the − input.
      {
        ...{ plus: MINUS, minus: GND, out: EMITTER },
        ...{ gain: 1, ohms: SENSE, bandwidth: 1e9, ...AT_ONCE },
        limits: () => ({ high: 100, low: -100, mid: ABOVE, ...anything }),
      },
      // Takes the current that goes into it out of pin 1 as well.
      {
        ...{ plus: MINUS, minus: EMITTER, out: GAIN },
        ...{ gain: COLLECTOR / SENSE, ohms: COLLECTOR, bandwidth: (1e9 * COLLECTOR) / SENSE, ...AT_ONCE },
        limits: () => ({
          ...{ high: 1e5, low: -1e5, ...anything },
          mid: ABOVE + (ABOVE * COLLECTOR) / SENSE + CENTRES * COLLECTOR,
        }),
      },
      // Sends the output where that leaves pin 1 as far over the + input.
      { plus: PLUS, minus: GAIN, out: OUT },
    ],
    gain: GAIN_WITHIN,
    ohms: OHMS,
    bandwidth: UNITY,
    ...AT_ONCE,
    bias: 250e-9,
    limits: (vcc) => ({
      ...{ high: vcc - SHORT_OF, low: SHORT_OF, mid: GAIN_WITHIN * ABOVE },
      ...{ source: MOST, sink: MOST },
    }),
    range: () => [-INPUT, INPUT],
  },
  init: () => ({ module: new Lm386() }),
  eval(io, s) {
    resistors(io);
    (s.module as Lm386).io = io;
  },
};
