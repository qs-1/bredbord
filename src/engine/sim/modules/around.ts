// What's round a sensor for it to notice, as it's set on its card. A module on a bus somebody's watching is run at
// every edge of its clock, so it's only worked out again when somebody has moved something.

import { aroundOf, PARTS } from '../../parts';
import type { ChipIO } from '../chips';

export class Around {
  private set: Readonly<Record<string, number>> | undefined;
  private values: Readonly<Record<string, number>>;

  constructor(private readonly id: string) {
    this.values = aroundOf(PARTS[id]);
  }

  of(io: ChipIO): Readonly<Record<string, number>> {
    if (io.part.around !== this.set) this.values = aroundOf(PARTS[this.id], (this.set = io.part.around));
    return this.values;
  }
}
