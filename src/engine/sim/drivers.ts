// Chips that switch more current than a logic pin can: the L293D, which pushes and pulls, and the ULN2003A, which
// only pulls down. What goes through a motor on them comes from the motor's supply, so their outputs are links to
// it, each with the volts it loses on the way.

import type { ChipIO, ChipModel } from './chips';
import type { ModuleState } from './modules';

/** The most one of a chip's outputs is carrying, amps, and which it is. */
function worst(io: ChipIO, links: readonly { k: number; pin: number }[]): { amps: number; pin: number } {
  let most = { amps: 0, pin: 0 };
  for (const { k, pin } of links) {
    const amps = Math.abs(io.amps?.(k) ?? 0);
    if (amps > most.amps) most = { amps, pin };
  }
  return most;
}

/** Its limits are what it stands for good: a motor's capacitor filling is over long before it warms. */
const tooMuch = (
  { amps, pin }: { amps: number; pin: number },
  limit: number,
): { message: string; keep: number; heat: true } => ({
  message: `Too much output current: ${(amps * 1000).toFixed(0)} mA on pin ${pin}, limit ${limit * 1000} mA.`,
  keep: amps,
  heat: true,
});

/** A resistance that says where an output is with nothing on it. */
const LOOSE = 1 / 5000;

// ---- L293D: four half bridges ----

const VCC2 = 8;
const HALVES = [
  { enable: 1, a: 2, y: 3 },
  { enable: 1, a: 7, y: 6 },
  { enable: 9, a: 10, y: 11 },
  { enable: 9, a: 15, y: 14 },
] as const;
const GND = 4;
/** What its output transistors lose, volts and ohms: 1.4 V at 0.6 A to push, and 1.2 V to pull. */
const PUSH = { vf: 1, g: 1 / 0.67 };
const PULL = { vf: 0.8, g: 1 / 0.67 };
const L293D_AMPS = 0.6;

/** Four links to an output: its push and its pull, and the same two weakly for when it carries nothing. */
const LINKS = 4;
const HALF_LINKS = HALVES.flatMap(({ y }, i) => [
  { k: LINKS * i, pin: y },
  { k: LINKS * i + 1, pin: y },
]);

/** What it says about itself while it has power; a chip's card shows problems only. */
class L293d implements ModuleState {
  io: ChipIO | null = null;
  trouble(): { message: string; keep?: number; heat?: true } | null {
    const { io } = this;
    if (!io) return null;
    if (!(io.volts(VCC2) > 1) && (io.get(1) || io.get(9)))
      return { message: 'No power for its outputs: VCC2 (pin 8) goes to the motors’ supply.' };
    const most = worst(io, HALF_LINKS);
    return most.amps > L293D_AMPS ? tooMuch(most, L293D_AMPS) : null;
  }
}

export const L293D_MODEL: ChipModel = {
  family: 'LS',
  vcc: 16,
  gnd: GND,
  minVcc: 4.5,
  inputs: [1, 9, 2, 7, 10, 15],
  outputs: HALVES.map(({ y }) => y),
  joins: [
    ...HALVES.flatMap(({ y }): [number, number][] => [
      [VCC2, y],
      [y, GND],
      [VCC2, y],
      [y, GND],
    ]),
    // Its four ground pins are one inside.
    [GND, 5],
    [GND, 12],
    [GND, 13],
  ],
  oneWay: HALF_LINKS.map(({ k }) => k),
  diodes: HALVES.flatMap(({ y }) => [
    { anode: y, cathode: VCC2, vf: 0.9, ohms: 0.7 },
    { anode: GND, cathode: y, vf: 0.9, ohms: 0.7 },
  ]),
  rest: (io) => [5, 12, 13].forEach((_, i) => io.join!(LINKS * HALVES.length + i, 100)),
  init: () => ({ module: new L293d() }),
  eval(io, s) {
    (s.module as L293d).io = io;
    HALVES.forEach(({ enable, a }, i) => {
      const [up, down] = io.get(enable) ? [io.get(a) === 1, io.get(a) === 0] : [false, false];
      io.join!(LINKS * i, up ? PUSH.g : 0, PUSH.vf);
      io.join!(LINKS * i + 1, down ? PULL.g : 0, PULL.vf);
      io.join!(LINKS * i + 2, up ? LOOSE : 0, PUSH.vf - 0.3);
      io.join!(LINKS * i + 3, down ? LOOSE : 0);
    });
    L293D_MODEL.rest!(io);
  },
};

// ---- ULN2003A: seven Darlington pairs to ground ----

const SINKS = 7;
const [E, COM] = [8, 9];
const inOf = (i: number): number => i + 1;
const outOf = (i: number): number => 16 - i;
/** An input switches its pair at two junctions' worth, and a bit for its resistor, volts. */
const ON = 1.7;
/** 0.9 V lost at 100 mA and 1.2 V at 350 mA. */
const SINK = { vf: 0.78, g: 1 / 1.2 };
const ULN_AMPS = 0.5;

class Uln2003 implements ModuleState {
  io: ChipIO | null = null;
  trouble(): { message: string; keep?: number; heat?: true } | null {
    const { io } = this;
    if (!io) return null;
    if (!Number.isFinite(io.volts(E)))
      return Array.from({ length: SINKS }, (_, i) => io.volts(inOf(i))).some((v) => v > ON)
        ? { message: 'GND (pin 8) isn’t connected, so its outputs can’t pull anything down.' }
        : null;
    const most = worst(
      io,
      Array.from({ length: SINKS }, (_, i) => ({ k: 2 * i, pin: outOf(i) })),
    );
    return most.amps > ULN_AMPS ? tooMuch(most, ULN_AMPS) : null;
  }
}

export const ULN2003A_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [...Array.from({ length: SINKS }, (_, i) => inOf(i)), E],
  outputs: Array.from({ length: SINKS }, (_, i) => outOf(i)),
  thresholds: (pin, io) => (pin === E ? [] : [(io.volts(E) || 0) + ON]),
  joins: Array.from({ length: SINKS }, (_, i): [number, number][] => [
    [outOf(i), E],
    [outOf(i), E],
  ]).flat(),
  oneWay: Array.from({ length: SINKS }, (_, i) => 2 * i),
  diodes: Array.from({ length: SINKS }, (_, i) => [
    // Its 2.7 kΩ resistor and the pair's two junctions, and the clamp to COM.
    { anode: inOf(i), cathode: E, vf: 1.35, ohms: 2700 },
    { anode: outOf(i), cathode: COM, vf: 0.9, ohms: 2.3 },
  ]).flat(),
  init: () => ({ module: new Uln2003() }),
  eval(io, s) {
    (s.module as Uln2003).io = io;
    const e = io.volts(E);
    for (let i = 0; i < SINKS; i++) {
      const on = io.volts(inOf(i)) - e > ON;
      io.join!(2 * i, on ? SINK.g : 0, SINK.vf);
      io.join!(2 * i + 1, on ? LOOSE : 0);
    }
  },
};
