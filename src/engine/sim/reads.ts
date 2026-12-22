// Which pins a microcontroller's program reads while nothing holds them: no output, no pull, so what it
// reads is noise. The commonest reason a button on an Arduino does nothing (see check.ts, which says so).

/** How long one stays listed after the last time it was read open, circuit seconds: a press of its button holds it. */
const KEEP = 1;

export class OpenReads {
  /** By pin, when it was last read open. */
  private readonly last = new Map<number, number>();

  /** The program has read `pin`, with this voltage on it (NaN: nothing holds it), at circuit time `now`. */
  note(pin: number, volts: number, now: number): void {
    if (Number.isNaN(volts)) this.last.set(pin, now);
    else if (this.last.size && now - (this.last.get(pin) ?? now) > KEEP) this.last.delete(pin);
  }

  clear(): void {
    this.last.clear();
  }

  get pins(): number[] {
    return [...this.last.keys()].sort((a, b) => a - b);
  }
}
