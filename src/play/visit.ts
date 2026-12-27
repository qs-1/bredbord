// What's the same wherever a circuit is only played: on its page (player.ts) and on the phone app's desk (src/embed.ts).

import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import { programmable } from '../code/programs';
import type { CircuitDoc } from '../engine/circuit';
import { canPower } from '../engine/sources';

interface Desk {
  store: Store;
  sim: Simulation;
  tools: Tools;
}

/** Whether there's a program in it to read, or a terminal to type into. */
export const hasCode = (doc: CircuitDoc): boolean => doc.parts.some((p) => programmable(p));

/** The power comes on. When it's not `whole`, there's something in the circuit that couldn't be read, and it says so. */
export function begin({ store, sim, tools }: Desk, whole: boolean, say: (text: string, ms: number) => void): void {
  // One with nothing to power it is there to be looked at. Power works while the desk gets ready: it may be on.
  if (canPower(store.doc) && !sim.isOn) tools.toggleRunning();
  if (!whole) say('Some of this circuit can’t be shown here', 7000);
}
