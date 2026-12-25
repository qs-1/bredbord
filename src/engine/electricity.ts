// What a drawing of a circuit's electricity goes by: the scale its voltages are shown on, how fast to have current
// seem to move, and which pins of a chip are high or low.

import { BOARDS, isBoard } from './boards';
import type { PartDoc } from './circuit';
import { PARTS } from './parts';
import { CHIP_MODELS } from './sim/chips';

export interface VoltScale {
  readonly low: number;
  readonly high: number;
}

/** Where a scale can end, volts: what circuits are run on, and round numbers past those. */
const ENDS = [0.5, 1, 1.5, 2, 3.3, 5, 6, 9, 12, 15, 20, 24, 30, 40, 50, 60, 80, 100, 200, 500];
/** Past an end by no more than this share of it still counts as there: 5.1 V is on a 5 V scale. */
const OVER = 0.04;
/** This far below 0 V is a drive's own drop or a glitch, not a circuit that goes below. */
const BELOW = 0.25;

const endFor = (volts: number): number => ENDS.find((end) => volts <= end * (1 + OVER)) ?? Math.ceil(volts);

/** The scale for a circuit whose voltages go from `least` to `most`: from 0 V, unless some are below it. */
export function voltScale(least: number, most: number): VoltScale {
  const low = least < -BELOW ? -endFor(-least) : 0;
  return { low, high: low && most <= BELOW ? 0 : endFor(Math.max(0, most)) };
}

/** The voltages to mark on a scale: its ends, and 0 V between them or else its middle. */
export const scaleMarks = ({ low, high }: VoltScale): number[] =>
  low < 0 && high > 0 ? [low, 0, high] : [low, (low + high) / 2, high];

/** Where a voltage is on a scale, 0 at its low end and 1 at its high one. */
export const onScale = (volts: number, { low, high }: VoltScale): number =>
  Math.max(0, Math.min(1, (volts - low) / (high - low)));

/** Less than this isn't seen to move, amps. */
export const LEAST_AMPS = 5e-6;

/**
 * How fast the marks on a wire go for `amps`, mm a second, the way it goes. A thousand times the current is a little
 * over five times as fast, so a milliamp still moves and an amp can still be followed.
 */
export function markSpeed(amps: number): number {
  const a = Math.abs(amps);
  return a >= LEAST_AMPS ? Math.sign(amps) * 8 * (a / 1e-3) ** 0.243 : 0;
}

/** The pins of a chip, from 1, that are high or low: none for a part that isn't a chip with such pins. */
export function logicPins(part: PartDoc): readonly number[] {
  const def = PARTS[part.def];
  if (isBoard(def?.kind)) {
    const { pins, io } = BOARDS[def.kind as keyof typeof BOARDS];
    return pins.flatMap((name, i) => (io.test(name) ? [i + 1] : []));
  }
  const model = def?.kind === 'dip' ? CHIP_MODELS[def.id] : undefined;
  if (!model || model.passive || model.amplifiers || model.family === 'ANALOG') return [];
  const pins = new Set([...model.inputs, ...model.outputs]);
  return [...pins].filter((n) => n !== model.vcc && n !== model.gnd).sort((a, b) => a - b);
}
