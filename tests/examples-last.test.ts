// Every example runs for a minute without anything in it burning out, cutting out or standing still: parts can, in them.

import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/app/example';
import { burntText } from '../src/engine/burnt';
import { Connectivity } from '../src/engine/netlist';
import { Simulator } from '../src/engine/sim/simulator';
import { useEsp32, usePico } from './helpers/rig';

const SECONDS = 60;
/** Longer than this for that minute, ms, and it's stuck: they take 1 to 15 seconds. */
const STUCK = 90_000;

describe('the examples last', () => {
  it.each(EXAMPLES.map(({ title, make }) => [title, make] as const))(
    '%s',
    async (_, make) => {
      const doc = await make();
      expect(doc.burns).toBe(true);
      usePico();
      useEsp32();
      const sim = new Simulator();
      sim.burning = true;
      sim.run(doc, new Connectivity(doc), new Set(), true);
      // Its program loads by itself, in real time.
      const board = doc.parts.find((p) => p.def === 'pico' || p.def === 'esp32');
      for (let i = 0; board && i < 400 && !sim.snapshot().mcus.get(board.id)?.serial; i++) {
        sim.advance(0.005);
        await new Promise((next) => setTimeout(next, 5));
      }
      const deadline = performance.now() + STUCK;
      for (let k = 0; sim.time < SECONDS && performance.now() < deadline; k++) {
        sim.advance(0.05, { deadline });
        const { dead, cut } = sim.takeGone();
        expect(
          dead.map(({ id, burnt }) =>
            burntText(
              doc.parts.find((p) => p.id === id)!,
              burnt,
            ),
          ),
        ).toEqual([]);
        expect(cut).toBe(false);
        // What runs on a thread of its own has its say in between.
        if (board && k % 4 === 0) await new Promise((next) => setTimeout(next));
      }
      expect(sim.time).toBeGreaterThanOrEqual(SECONDS);
    },
    2 * STUCK,
  );
});
