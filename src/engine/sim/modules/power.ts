// Three-legged power parts in a TO-220: a MOSFET that a logic level switches, and voltage regulators.
//
// Neither has a supply of its own: they're links between their pins, set again whenever a voltage on them moves. A
// curve is followed by its tangent where it's at, so the circuit round it settles in a few steps.

import type { ChipIO, ChipModel, ChipState } from '../chips';
import type { ModuleState } from './index';

// ---- IRLZ44N: gate, drain, source ----

const [GATE, DRAIN, SOURCE] = [1, 2, 3];
/** Where it starts to conduct, volts from gate to source, and how steeply: 25 mΩ at 5 V, as its datasheet has it. */
const VTH = 1.7;
const K = 12;
/** Its slope once it's holding the current rather than the voltage, as a share of that current for each volt. */
const LAMBDA = 0.01;
const LEAK = 1e-9;
/** The heat a TO-220 gets rid of with nothing bolted to it, watts. */
const BARE_WATTS = 2.5;

class Mosfet implements ModuleState {
  /** Gate to source, volts: with nothing on the gate it stays as it was, since nothing drains it. */
  vgs = 0;
  volts = 0;
  amps = 0;

  says(): string {
    if (this.vgs <= VTH) return 'Off';
    return this.volts < 0.3 ? 'On' : 'Partly on';
  }
  trouble(): { message: string; keep: number } | null {
    const watts = Math.abs(this.volts * this.amps);
    if (watts <= BARE_WATTS) return null;
    return { message: `Too hot: ${watts.toFixed(1)} W, limit ${BARE_WATTS} W without a heatsink.`, keep: watts };
  }
}

export const MOSFET_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [GATE, DRAIN, SOURCE],
  outputs: [],
  joins: [[DRAIN, SOURCE]],
  // The diode every power MOSFET has in it, from source to drain.
  diodes: [{ anode: SOURCE, cathode: DRAIN, vf: 0.7, ohms: 0.02 }],
  // A gate charging through a resistor is looked at again at each of these.
  thresholds: (pin, io) => {
    const s = io.volts(SOURCE);
    return pin === GATE && Number.isFinite(s) ? [1.7, 1.75, 1.8, 1.9, 2, 2.2, 2.5, 3, 4].map((v) => s + v) : [];
  },
  init: () => ({ module: new Mosfet() }),
  eval(io, s) {
    const m = s.module as Mosfet;
    const [g, d, src] = [GATE, DRAIN, SOURCE].map((pin) => io.volts(pin));
    if (Number.isFinite(g) && Number.isFinite(src)) m.vgs = g - src;
    m.volts = Number.isFinite(d - src) ? d - src : 0;
    m.amps = io.amps!(0);
    const over = m.vgs - VTH;
    if (over <= 0) return io.join!(0, LEAK);
    const v = Math.max(0, m.volts);
    // Under `over` volts it's a resistance that rises with the current; past that the current hardly grows.
    const holding = (K / 2) * over * over;
    const amps = v < over ? K * (over * v - (v * v) / 2) : holding * (1 + LAMBDA * (v - over));
    const slope = v < over ? Math.max(K * (over - v), LAMBDA * holding) : LAMBDA * holding;
    io.join!(0, slope, v - amps / slope);
  },
};

// ---- the regulators ----

interface Pins {
  in: number;
  gnd: number;
  out: number;
}
/** Its links, as `joins` has them: what passes through it, what holds its output, and what it takes at its input. */
const [PASS, OUT, DRAW] = [0, 1, 2];
/** The current it needs for itself, as a resistance from its input to ground. */
const IDLE_G = 1 / 2000;
const OUT_G = 50;
/** How much of what a switching one takes in it gives out. */
const SWITCHER = 0.85;

export class Regulator implements ModuleState {
  vin = 0;
  vout = 0;
  amps = 0;
  state: 'off' | 'even' | 'low' | 'full' = 'off';
  constructor(readonly volts: number) {}

  says(): string {
    if (this.state === 'off') return 'No input';
    if (this.state === 'low') return `Input too low: giving ${this.vout.toFixed(1)} V`;
    return `Giving ${this.vout.toFixed(1)} V, ${(this.amps * 1000).toFixed(0)} mA`;
  }
  trouble(): { message: string; keep: number } | null {
    const watts = (this.vin - this.vout) * this.amps;
    if (watts <= BARE_WATTS) return null;
    return { message: `Too hot: ${watts.toFixed(1)} W, limit ${BARE_WATTS} W without a heatsink.`, keep: watts };
  }
}

/**
 * A regulator for `volts` that needs its input `drop` volts over that, and gives at most `limit` amps. With `boosts`
 * it's a switching one, which works from that many volts up and takes less current the more volts it's given.
 */
export function regulator(pins: Pins, volts: number, drop: number, limit: number, boosts?: number): ChipModel {
  const TINY = 1e-6;
  return {
    family: 'HC',
    vcc: 0,
    gnd: 0,
    passive: true,
    inputs: [pins.in, pins.gnd, pins.out],
    outputs: [],
    joins: [
      [pins.in, pins.out],
      [pins.out, pins.gnd],
      [pins.in, pins.gnd],
    ],
    thresholds: (pin, io) => (pin === pins.in ? [1, boosts ?? volts + drop].map((v) => io.volts(pins.gnd) + v) : []),
    init: () => ({ module: new Regulator(volts) }),
    eval(io: ChipIO, s: ChipState) {
      const r = s.module as Regulator;
      const gnd = io.volts(pins.gnd);
      const vin = (r.vin = io.volts(pins.in) - gnd || 0);
      const vout = (r.vout = io.volts(pins.out) - gnd || 0);
      const given = r.state === 'even' ? -io.amps!(1) : io.amps!(0);
      r.amps = Math.max(0, given);
      const was = r.state;
      if (!(vin > (boosts ?? 1.5))) r.state = 'off';
      else if (!boosts && vin < volts + drop) r.state = 'low';
      // Shorted, or near it: it gives what it can and no more, until the load lets the voltage back up.
      else if (was === 'even' && given > limit) r.state = 'full';
      else if (was !== 'full' || vout >= volts) r.state = 'even';
      const { state } = r;
      // Something else holding its output up: nothing flows back through it.
      const held = state === 'even' && was === 'even' && given < -1e-6;
      if (state === 'low') io.join!(PASS, 2, Math.max(0, drop - 0.3));
      else if (state === 'full') io.join!(PASS, 1e-4, vin - vout - limit / 1e-4);
      else io.join!(PASS, 0);
      io.join!(OUT, state === 'even' ? (held ? TINY : OUT_G) : 0, volts);
      // What it gives out comes in at its input.
      const taken = boosts ? (r.amps * volts) / (vin * SWITCHER) : r.amps;
      io.join!(DRAW, IDLE_G, state === 'even' ? -taken / IDLE_G : 0);
    },
  };
}

export const L7805_MODEL = regulator({ in: 1, gnd: 2, out: 3 }, 5, 2, 1.5);
export const LD1117V33_MODEL = regulator({ in: 3, gnd: 1, out: 2 }, 3.3, 1.1, 0.8);
