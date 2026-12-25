// Every example runs for a minute without anything in it burning out or cutting out: parts can, in them.

import { writeSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/app/example';
import { burntText } from '../src/engine/burnt';
import { Connectivity } from '../src/engine/netlist';
import { Simulator } from '../src/engine/sim/simulator';
import { useEsp32, usePico } from './helpers/rig';

const SECONDS = 60;

describe('the examples last', () => {
  it.each(EXAMPLES.map(({ title, make }) => [title, make] as const))(
    '%s',
    async (title, make) => {
      const doc = await make();
      expect(doc.burns).toBe(true);
      usePico();
      useEsp32();
      const sim = new Simulator();
      sim.burning = true;
      sim.run(doc, new Connectivity(doc), new Set(), true);
      const said = new Set<string>();
      // Its program loads by itself, in real time.
      const board = doc.parts.find((p) => p.def === 'pico' || p.def === 'esp32');
      for (let i = 0; board && i < 400 && !sim.snapshot().mcus.get(board.id)?.serial; i++) {
        sim.advance(0.005);
        await new Promise((next) => setTimeout(next, 5));
      }
      const began = performance.now();
      for (let k = 0; sim.time < SECONDS; k++) {
        if (performance.now() - began > 40_000) {
          said.add(`Only got to ${sim.time.toFixed(2)} s`);
          break;
        }
        if (k % 100 === 0)
          writeSync(2, `EXAMPLE ${title} ${sim.time.toFixed(2)} ${(performance.now() - began).toFixed(0)}\n`);
        sim.advance(0.05, { deadline: performance.now() + 5000 });
        const { dead, cut } = sim.takeGone();
        for (const { id, burnt } of dead)
          said.add(
            burntText(
              doc.parts.find((p) => p.id === id)!,
              burnt,
            ),
          );
        if (cut) said.add('Something has cut out');
        if (dead.length || cut) break;
        // What runs on a thread of its own has its say in between.
        if (board && k % 4 === 0) await new Promise((next) => setTimeout(next));
      }
      expect([...said]).toEqual([]);
    },
    600_000,
  );
});
