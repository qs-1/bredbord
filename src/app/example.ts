// Small working circuits to learn from, in the examples menu. Each is a saved .breadboard.json.

import type { CircuitDoc } from '../engine/circuit';
import { EXAMPLE_LIST } from './example-list';
import nand from './examples/nand-gate.breadboard.json';
import clock555 from './examples/555-clock.breadboard.json';
import counter from './examples/4-bit-counter.breadboard.json';
import register from './examples/4-bit-register.breadboard.json';
import computerClock from './examples/8-bit-computer-clock.breadboard.json';
import hello from './examples/6502-hello-world.breadboard.json';

// Nothing in any of them gets more than it stands (tests/examples-last.test.ts), so what's changed in one can burn out.
const example = (i: number, saved: unknown) => ({
  title: EXAMPLE_LIST[i].title,
  make: (): CircuitDoc => ({ ...(structuredClone(saved) as CircuitDoc), burns: true }),
});
/** One that's fetched when it's opened, so the desk opens no slower for it. */
const later = (i: number, load: () => Promise<{ default: unknown }>) => ({
  title: EXAMPLE_LIST[i].title,
  make: async () => example(i, (await load()).default).make(),
});

/** The examples menu. */
export const EXAMPLES: readonly { title: string; make: () => CircuitDoc | Promise<CircuitDoc> }[] = [
  example(0, nand),
  example(1, clock555),
  example(2, counter),
  example(3, register),
  example(4, computerClock),
  example(5, hello),
  later(6, () => import('./examples/8-bit-computer.breadboard.json')),
  later(7, () => import('./examples/parking-sensor.breadboard.json')),
  later(8, () => import('./examples/keypad-lock.breadboard.json')),
  later(9, () => import('./examples/led-ring.breadboard.json')),
  later(10, () => import('./examples/weather-station.breadboard.json')),
  later(11, () => import('./examples/low-pass-filter.breadboard.json')),
  later(12, () => import('./examples/fuzz-pedal.breadboard.json')),
  later(13, () => import('./examples/6502-basic.breadboard.json')),
  later(14, () => import('./examples/wifi-lamp.breadboard.json')),
];
