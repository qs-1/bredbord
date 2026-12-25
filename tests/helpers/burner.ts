// A bench whose parts burn out, and what the desk does as they go: each is noted down in the circuit, which is put
// together again without it.

import { burn, burntText, type Death } from '../../src/engine/burnt';
import type { CircuitDoc } from '../../src/engine/circuit';
import { Connectivity } from '../../src/engine/netlist';
import type { Simulator } from '../../src/engine/sim/simulator';
import { Bench } from './bench';

/** Runs `sim` on, frame by frame, till something has gone or `seconds` are over. Says what went, and after how long. */
export function runDown(
  doc: CircuitDoc,
  sim: Simulator,
  seconds: number,
  on?: boolean,
): { dead: Death[]; cut: boolean; after: number } {
  const from = sim.time;
  while (sim.time - from < seconds) {
    sim.advance(1 / 60);
    const gone = sim.takeGone();
    if (!gone.dead.length && !gone.cut) continue;
    burn(doc, gone.dead);
    sim.run(doc, new Connectivity(doc), new Set(), on);
    return { ...gone, after: sim.time - from };
  }
  return { dead: [], cut: false, after: Infinity };
}

export class Burner extends Bench {
  constructor() {
    super();
    this.sim.burning = true;
  }
  /** Switches it on and runs it till something goes. */
  down(seconds: number): ReturnType<typeof runDown> {
    if (!this.sim.time) this.run();
    return runDown(this.doc, this.sim, seconds);
  }
  /** What's listed just now. */
  says(): string[] {
    return this.sim.snapshot().problems.map((p) => p.message);
  }
  /** What has burnt out in a part, as its card says it. */
  burnt(id: string): string[] {
    const part = this.doc.parts.find((p) => p.id === id)!;
    return (part.burnt ?? []).map((b) => burntText(part, b));
  }
}
