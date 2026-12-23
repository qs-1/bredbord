// Shares each frame out between the circuit and the desk. While the circuit keeps up, the desk is drawn on every
// frame. While it can't, what it does to the desk (lights, screens, readings) is shown less often, so the circuit has
// that time instead: only as often as leaves it most of each second, and easing in and out, so nobody has to
// notice, or do anything about it. Moving the view, or anything on it, still draws every frame.

/** The most of the time showing the desk may take while the circuit is behind, and the longest between two showings, ms. */
const SHARE = 0.22;
const LONGEST = 80;
/** Seconds to ease all the way to that, and back again: slowly, or it would only fall behind again. */
const EASE_IN = 1;
const EASE_OUT = 12;
/** What counts as falling behind and as keeping up, as a share of the time asked for: in between, all stays as it is. */
const FALLING = 0.9;
const KEEPING = 0.97;

/** Too busy to keep up is said once it's under the first of these for so long, seconds, till it's over the second. */
const SLOW = { under: 0.8, over: 0.92, after: 0.6, till: 2.5 } as const;
/** The speed is an average over about this long, seconds: less is a number nobody could read. */
const SMOOTH = 0.4;

/** The least the circuit gets of a frame, ms, however long the desk takes. */
const LEAST = 3;
/** The share of a frame that can be filled before the next one is late: learnt, between these. */
const FILL = { start: 0.7, least: 0.45, most: 0.92, up: 0.004, down: 0.06 } as const;
/** And no less than this while something plays: a frame that's late is hardly seen, and sound that's late is a gap. */
const FILL_PLAYING = 0.85;
/** A gap longer than this, ms, is a stop (a hidden tab, a dialog), and says nothing about how long a frame takes. */
const STOP = 250;

export class Pace {
  /** How much of the time asked for the circuit gets through (1 = all of it). */
  speed = 1;
  /** It has been too busy to keep up for long enough to say so. */
  behind = false;
  /** Something in the circuit is being heard, so keeping up comes before drawing every frame. */
  playing = false;
  /** The screen's frame interval, ms: the shortest seen lately. */
  interval = 1000 / 60;
  /** How far the desk has eased off, 0 to 1. */
  private eased = 0;
  /** What showing the desk takes out of a frame, ms. */
  private cost = 0;
  /** How full a frame can be, with the desk drawn in it (which never takes quite the same) and without. */
  private readonly fill: Record<'desk' | 'bare', number> = { desk: FILL.start, bare: FILL.start };
  private shownAt = -Infinity;
  /** The last frame: whether the desk was drawn in it, what it was expected to take, and what the circuit had of it, ms. */
  private last: { drew: boolean; length: number; ran: number } | null = null;
  /** Seconds since the speed was last on the other side of what's said. */
  private since = 0;

  /** Milliseconds from one showing of the desk to the next: 0 is every frame. */
  get gap(): number {
    return this.eased * Math.min(LONGEST, this.cost / SHARE);
  }

  /** The circuit starts, or goes on after a stop: whatever held it up before is over. */
  restart(): void {
    this.speed = 1;
    this.behind = false;
    this.since = 0;
    this.last = null;
  }

  /**
   * A frame begins, `gap` ms after the last one; `drew`: the desk has been drawn in it already. Returns how long the
   * circuit can run, ms, and whether to show the desk what comes of it.
   */
  frame(now: number, gap: number, drew: boolean): { budget: number; show: boolean } {
    const { last } = this;
    if (gap > 0 && gap < STOP) {
      this.interval = Math.min(gap, this.interval * 1.01);
      if (last) {
        const late = gap > last.length + this.interval / 2;
        const kind = last.drew ? 'desk' : 'bare';
        const fill = this.fill[kind];
        this.fill[kind] = late ? Math.max(FILL.least, fill - FILL.down) : Math.min(FILL.most, fill + FILL.up);
        // A graphics card that can't keep up shows only in when the next frame comes, a whole frame late at the least.
        const least = gap - last.ran - this.interval;
        if (late && last.drew && least > this.cost) this.took(least);
      }
    }
    const cost = drew ? this.cost : 0;
    const fill = Math.max(this.fill[drew ? 'desk' : 'bare'], this.playing ? FILL_PLAYING : 0);
    // Drawing that takes longer than a frame spreads over two or more, and the circuit has the rest of them.
    const length = this.interval * Math.max(1, Math.ceil((cost + LEAST) / (this.interval * fill)));
    this.last = { drew, length, ran: 0 };
    const show = now - this.shownAt >= this.gap - this.interval / 2;
    if (show) this.shownAt = now;
    return { budget: Math.max(LEAST, length * fill - cost), show };
  }

  /** Showing the desk took `ms`: working out what's on it and drawing it. */
  took(ms: number): void {
    this.cost += (Math.min(ms, STOP) - this.cost) * 0.15;
  }

  /** The circuit was asked to run for `asked` seconds, ran for `done`, and took `ms` over it. */
  ran(asked: number, done: number, ms: number, scale = 1): void {
    if (this.last) this.last.ran = ms;
    if (!(asked > 0)) return;
    const dt = asked / scale;
    this.speed += (done / asked - this.speed) * (1 - Math.exp(-dt / SMOOTH));
    if (this.speed < FALLING) this.eased = Math.min(1, this.eased + dt / EASE_IN);
    else if (this.speed > KEEPING) this.eased = Math.max(0, this.eased - dt / EASE_OUT);
    const other = this.behind ? this.speed > SLOW.over : this.speed < SLOW.under;
    this.since = other ? this.since + dt : 0;
    if (this.since > (this.behind ? SLOW.till : SLOW.after)) {
      this.behind = !this.behind;
      this.since = 0;
    }
  }
}
