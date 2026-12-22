// Saving waits until the changes stop coming for a moment, so a drag or a word typed is one save. But a
// circuit can go on changing for as long as it runs (one that writes its own EEPROM), so there's a limit
// to the waiting too: without it nothing would be saved until the power went off.

export class Settle {
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** When the first change still waiting came. */
  private since = 0;

  constructor(
    private readonly work: () => void,
    /** How long it has to be quiet, ms. */
    private readonly quiet: number,
    /** The longest a change waits, ms. */
    private readonly most = 4000,
  ) {}

  get waiting(): boolean {
    return this.timer !== undefined;
  }

  /** Something changed. */
  soon(): void {
    const now = Date.now();
    if (!this.waiting) this.since = now;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.now(), Math.max(0, Math.min(this.quiet, this.since + this.most - now)));
  }

  /** Does it now, if it's waiting. */
  now(): void {
    if (!this.waiting) return;
    this.stop();
    this.work();
  }

  /** Calls off what's waiting. */
  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
