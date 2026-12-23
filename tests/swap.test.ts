import { beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/app/example';
import type { CircuitDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { Simulator } from '../src/engine/sim/simulator';

// A circuit put on a desk that's still on (undo past New circuit, another tab's change) can have the same ids
// on other parts, with more pins or fewer. What the old ones were doing is nothing to the new ones.
describe('while the power is on', () => {
  let docs: CircuitDoc[];
  beforeAll(async () => {
    docs = await Promise.all(
      EXAMPLES.map(async (e) => {
        const doc = structuredClone(await e.make());
        doc.parts.forEach((p, i) => (p.id = `p${i}`));
        for (const p of doc.parts) if (p.def === 'power') p.state = (p.state ?? 0) | 1;
        return doc;
      }),
    );
  });

  it.each(EXAMPLES.map((e, i) => [e.title, i] as const))('takes any circuit after the %s', (_, i) => {
    const a = docs[i];
    for (const b of docs) {
      const sim = new Simulator();
      sim.update(a, new Connectivity(a), undefined, true);
      sim.advance(0.0005);
      sim.update(b, new Connectivity(b), undefined, true);
      sim.advance(0.0005);
      expect(sim.snapshot().time).toBeGreaterThan(0);
    }
  });
});
