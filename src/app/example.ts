// Small working circuits to learn from, in the examples menu. Each is a saved .breadboard.json.

import type { CircuitDoc } from '../engine/circuit';
import { EXAMPLE_LIST } from './example-list';
import nand from './examples/nand-gate.breadboard.json';
import clock555 from './examples/555-clock.breadboard.json';
import counter from './examples/4-bit-counter.breadboard.json';
import register from './examples/4-bit-register.breadboard.json';
import computerClock from './examples/8-bit-computer-clock.breadboard.json';
import latch from './examples/sr-latch.breadboard.json';
import hello from './examples/6502-hello-world.breadboard.json';

const example = (i: number, saved: unknown) => ({
  title: EXAMPLE_LIST[i].title,
  make: (): CircuitDoc => structuredClone(saved) as CircuitDoc,
});

/** The examples menu. */
export const EXAMPLES: readonly { title: string; make: () => CircuitDoc | Promise<CircuitDoc> }[] = [
  example(0, nand),
  example(1, clock555),
  example(2, counter),
  example(3, register),
  example(4, computerClock),
  example(5, latch),
  example(6, hello),
];
