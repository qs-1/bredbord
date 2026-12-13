import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { helloWorldDoc } from '../src/app/examples/make/hello-world';
import saved from '../src/app/examples/6502-hello-world.breadboard.json';
import { BOARD_LENGTH, BOARD_WIDTH } from '../src/engine/breadboard';
import type { CircuitDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { lcdText } from '../src/engine/sim/lcd';
import { Simulator } from '../src/engine/sim/simulator';

// MAKE_EXAMPLES=1 npx vitest run tests/examples.test.ts writes the made examples to their files.
if (process.env.MAKE_EXAMPLES) {
  const path = new URL('../src/app/examples/6502-hello-world.breadboard.json', import.meta.url);
  writeFileSync(path, JSON.stringify(helloWorldDoc(), null, 2) + '\n');
}

/** Runs a circuit for `seconds` of circuit time and returns its problems and what its LCD shows. */
function run(doc: CircuitDoc, seconds: number): { problems: string[]; screen: string[] } {
  const sim = new Simulator();
  sim.update(doc, new Connectivity(doc));
  for (let t = 0; t < seconds; t += 0.05) sim.advance(0.05);
  const r = sim.snapshot();
  const lcd = [...r.lcds.values()][0];
  return { problems: r.problems.map((p) => p.message), screen: lcd ? lcdText(lcd) : [] };
}

describe('6502 Hello world', () => {
  it('prints Hello, world! with nothing wrong', () => {
    const { problems, screen } = run(saved as CircuitDoc, 6);
    expect(problems).toEqual([]);
    expect(screen[0].trimEnd()).toBe('Hello, world!');
  });

  it('keeps every wire on the boards', () => {
    const doc = saved as CircuitDoc;
    const zs = doc.boards.map((b) => b.z);
    const off = doc.wires.flatMap((w) =>
      (w.points ?? []).filter(
        (p) =>
          Math.abs(p.x) > BOARD_LENGTH / 2 + 1 ||
          p.z < Math.min(...zs) - BOARD_WIDTH / 2 - 1 ||
          p.z > Math.max(...zs) + BOARD_WIDTH / 2 + 1,
      ),
    );
    expect(off).toEqual([]);
  });
});
