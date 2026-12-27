// Op-amps and comparators. The circuit itself works out what they do (Network.addAmp), as each one's output hangs on
// its inputs and, through the parts round it, its inputs on its output. Here is what each chip's can do, from its
// datasheet, at the few volts and light loads of a breadboard.

import type { ChipIO, ChipModel } from './chips';
import type { AmpLimits } from './electrical';
import type { ModuleState } from './modules';

export interface AmpUnit extends Partial<AmpTraits> {
  readonly plus: number;
  readonly minus: number;
  readonly out: number;
}

/** What an amplifier is like: the same for all in a chip, but for what one says of itself. */
interface AmpTraits {
  /** How many times the volts between its inputs its output goes to. */
  readonly gain: number;
  /** Its output's resistance. */
  readonly ohms: number;
  /** Where its gain has come down to 1, hertz, and the fastest its output can move, volts a second. */
  readonly bandwidth: number;
  readonly slew: number;
  /** What its output can do on `vcc` volts, volts above its − supply pin. */
  limits(vcc: number): AmpLimits;
}

export interface Amplifiers extends AmpTraits {
  readonly units: readonly AmpUnit[];
  /** What its inputs give out, amps: enough to say where one is with nothing on it. */
  readonly bias: number;
  /** Between which volts, above its − supply pin, at least one of its inputs has to be. */
  range(vcc: number): readonly [from: number, to: number];
}

/** What it says about itself while it has power. */
class AmpState implements ModuleState {
  io: ChipIO | null = null;
  constructor(private readonly spec: Amplifiers) {}

  trouble(): { message: string } | null {
    const { io, spec } = this;
    if (!io) return null;
    // Half of a double one is often left over: what isn't wired to anything isn't wrong.
    const used = spec.units.filter(({ out }) => io.connected?.(out));
    const open = used.flatMap(({ plus, minus }) => [plus, minus]).filter((pin) => !Number.isFinite(io.volts(pin)));
    if (open.length)
      return {
        message: `Input${open.length > 1 ? 's' : ''} not connected: pin${open.length > 1 ? 's' : ''} ${open.sort((a, b) => a - b).join(', ')}.`,
      };
    // One input in reach is enough for its output to be right, or to go the right way as far as it can.
    const [from, to] = spec.range(io.vcc);
    for (const { plus, minus } of used) {
      const volts = [io.volts(plus), io.volts(minus)];
      const pins = `pins ${Math.min(plus, minus)} and ${Math.max(plus, minus)}`;
      if (Math.min(...volts) > to + 0.2)
        return { message: `Inputs too high: ${pins} are both over ${to.toFixed(1)} V, the most it works up to here.` };
      if (Math.max(...volts) < from - 0.2)
        return {
          message: `Inputs too low: ${pins} are both under ${from.toFixed(1)} V, the least it works from here.`,
        };
    }
    const limits = spec.limits(io.vcc);
    for (const [k, { out }] of spec.units.entries()) {
      const amps = io.gives?.(k) ?? 0;
      const most = amps > 0 ? limits.source : limits.sink;
      if (Math.abs(amps) > most * 0.999 && most > 0)
        return {
          message: `At its limit: pin ${out} ${amps > 0 ? 'gives' : 'takes'} ${(most * 1000).toFixed(0)} mA, all it can.`,
        };
    }
    return null;
  }
}

function amplifier(vcc: number, gnd: number, minVcc: number, maxVcc: number, spec: Amplifiers): ChipModel {
  return {
    family: 'ANALOG',
    vcc,
    gnd,
    minVcc,
    maxVcc,
    inputs: [],
    outputs: spec.units.map(({ out }) => out),
    amplifiers: spec,
    init: () => ({ module: new AmpState(spec) }),
    eval(io, s) {
      (s.module as AmpState).io = io;
    },
  };
}

/** The pins nearly every double op-amp and comparator has. */
const DOUBLE: readonly AmpUnit[] = [
  { plus: 3, minus: 2, out: 1 },
  { plus: 5, minus: 6, out: 7 },
];

export const OPAMP_MODELS: Readonly<Record<string, ChipModel>> = {
  // Its output gets down to 0 V, but only to about 1.5 V below its supply.
  LM358: amplifier(8, 4, 3, 32, {
    units: DOUBLE,
    gain: 1e5,
    ohms: 40,
    bandwidth: 1e6,
    slew: 3e5,
    bias: 20e-9,
    limits: (vcc) => ({ high: Math.max(0.1, vcc - 1.4), low: 0.005, mid: vcc / 2, source: 0.04, sink: 0.02 }),
    range: (vcc) => [0, vcc - 1.5],
  }),
  // CMOS, and all the way to both: the one for 3.3 V.
  MCP6002: amplifier(8, 4, 1.8, 7, {
    units: DOUBLE,
    gain: 4e5,
    ohms: 60,
    bandwidth: 1e6,
    slew: 6e5,
    bias: 1e-12,
    limits: (vcc) => ({ high: vcc - 0.01, low: 0.01, mid: vcc / 2, source: 0.023, sink: 0.023 }),
    range: (vcc) => [-0.3, vcc + 0.3],
  }),
  // JFET inputs. For sound, on a + and a − supply.
  TL072: amplifier(8, 4, 7, 36, {
    units: DOUBLE,
    gain: 2e5,
    ohms: 100,
    bandwidth: 3e6,
    slew: 1.3e7,
    bias: 65e-12,
    limits: (vcc) => ({ high: vcc - 1.5, low: 1.5, mid: vcc / 2, source: 0.026, sink: 0.026 }),
    range: (vcc) => [3, vcc],
  }),
  LM741: amplifier(7, 4, 10, 44, {
    units: [{ plus: 3, minus: 2, out: 6 }],
    gain: 2e5,
    ohms: 75,
    bandwidth: 1e6,
    slew: 5e5,
    bias: 80e-9,
    limits: (vcc) => ({ high: vcc - 1.2, low: 1.8, mid: vcc / 2, source: 0.025, sink: 0.025 }),
    range: (vcc) => [2, vcc - 2],
  }),
  // Two comparators, across in a microsecond or so. Their outputs only pull down, so each needs a resistor up to whatever counts as high.
  LM393: amplifier(8, 4, 2, 36, {
    units: DOUBLE,
    gain: 2e5,
    ohms: 32,
    bandwidth: 1e9,
    slew: 1e9,
    bias: 25e-9,
    limits: () => ({ high: 100, low: 0, mid: 0, source: 0, sink: 0.016 }),
    range: (vcc) => [0, vcc - 1.5],
  }),
};
