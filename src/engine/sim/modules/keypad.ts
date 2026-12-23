// A 4 × 4 membrane keypad: eight wires, four for its rows and four for its columns, and under each key a contact that
// joins the wire of its row to that of its column while it's pressed.

import type { ChipIO, ChipModel } from '../chips';
import type { ModuleState } from './index';

/** Its keys as they're printed, a row at a time. */
export const KEYS = ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D'] as const;

/** The printed silver tracks and the carbon dot of a key, ohms. */
const CONTACT = 1 / 60;

class Keypad implements ModuleState {
  private down: string[] = [];

  run(io: ChipIO): void {
    this.down = KEYS.filter((key) => io.pressed?.(key));
    KEYS.forEach((key, k) => io.join!(k, this.down.includes(key) ? CONTACT : 0));
  }
  says(): string {
    return this.down.length ? `Pressed: ${this.down.join(' ')}` : 'No key pressed';
  }
}

export const KEYPAD_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [],
  outputs: [],
  // Its rows are pins 1 to 4 and its columns 5 to 8.
  joins: KEYS.map((_, k) => [(k >> 2) + 1, (k & 3) + 5] as const),
  init: () => ({ module: new Keypad() }),
  eval: (io, s) => (s.module as Keypad).run(io),
};
