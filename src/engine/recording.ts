// What's recorded of a voltage for a scope, a meter or a probe. Most of it is written down as it happens. A wave
// that goes round by itself isn't: the engine has it exactly, for as long as nothing disturbs it, and a fast one
// goes round thousands of times a frame. So it's kept as the curve it is until the end of the frame, and then
// read: closely where somebody is looking, and thinly before that.

import { addSample, readingsBetween, SAME_VOLTS, type Samples } from './scope';

/** A voltage that goes round and round by itself, as the engine has it. */
export interface Curve {
  at(t: number): number;
  /** How fast it goes round, radians a second. */
  readonly turns: number;
  /** When it has died down too far to see: never, for one that something keeps going. */
  readonly until: number;
  /** How fast it settles besides, 1 / the time constant. */
  readonly rate: number;
}

/** A curve followed from `from` to `to` with nothing disturbing it. */
interface Stretch {
  curve: Curve;
  from: number;
  to: number;
}
interface Reading {
  t: number;
  v: number;
}

/** Readings a turn that draw a sine true. */
const PER_TURN = 25;
/** The last this many turns are always read that closely, so there's something to measure. */
const TAIL = 40;
/** And no more than this many, however many are asked for: a turn for each line of a spectrum. */
const LONG_TAIL = 800;
/** The most readings one frame adds, where it's looked at and before that. */
const NEAR = 3000;
const FAR = 300;
/** Fewer than this to a turn, and evenly spaced ones would draw a slower wave that isn't there. */
const TOO_FEW = 5;
const GOLDEN = (Math.sqrt(5) - 1) / 2;

/**
 * Moments from `from` to `to` (that one left out) to read a wave at, `rate` a second. Too few to draw each turn are
 * spread so that they catch it everywhere in its swing: joined up they make the solid band a scope shows.
 */
export function momentsOf(from: number, to: number, turns: number, rate: number): number[] {
  const n = Math.ceil((to - from) * rate - 1e-6);
  const spread = rate * ((2 * Math.PI) / turns) < TOO_FEW;
  const out: number[] = [];
  for (let k = 0; k < n; k++) out.push(from + ((to - from) * (k + (spread ? (k * GOLDEN) % 1 : 0))) / n);
  return out;
}

/** How a recording is kept. */
export interface Kept {
  /** Readings a turn of a wave: more for a meter or a scope, which work out its RMS from them. */
  perTurn?: number;
  /** With this many it still counts as read closely, where there's no room for as many as that. */
  enough?: number;
  /** Voltages closer than this are the same reading. */
  same?: number;
  /**
   * As a probe has it, each reading holding till the next, rather than with straight lines in between. What's
   * asked of it is when it got to these voltages, so on a wave that's found to the nanosecond.
   */
  levels?: readonly number[];
}

/**
 * How a scope's channels are kept: closely enough for the RMS of a wave to come out right to a part in a thousand, or
 * five where there's a lot of it, and for a small one's steps not to show.
 */
export const SCOPE_KEPT: Kept = { perTurn: 64, enough: PER_TURN, same: 5e-4 };

/** The most readings kept, how many are left once that's too many, and how far back: a little more than the widest view. */
const MOST = 200_000;
const LEFT = 160_000;
const SECONDS = 12;

export class Recording implements Samples {
  readonly t: number[] = [];
  readonly v: number[] = [];
  held: Samples['held'] = null;
  closeFrom = -Infinity;
  private waiting: (Stretch | Reading)[] = [];
  /** When it was last settled, and the end of it from then that's to be read again: from which reading on, and what it was. */
  private settled = -Infinity;
  private again: { from: number; held: Samples['held']; waiting: (Stretch | Reading)[] } | null = null;
  /** How far back it was looked at then, and how close voltages have to be now to count as the same reading. */
  private look = 0;
  private same: number;

  constructor(private readonly kept: Kept = {}) {
    this.same = kept.same ?? SAME_VOLTS;
  }

  /** It reads `v` at `t`. */
  read(t: number, v: number): void {
    if (this.waiting.length) this.waiting.push({ t, v });
    else {
      this.again = null;
      this.add(t, v);
    }
  }

  /** It goes along `curve` from `from` to `to`. */
  follow(curve: Curve, from: number, to: number): void {
    const last = this.waiting[this.waiting.length - 1];
    if (last && 'curve' in last && last.curve === curve && last.to === from) last.to = to;
    else this.waiting.push({ curve, from, to });
  }

  /** Whether it's going along `curve` already, up to `t`: then there's nothing to read there. */
  following(curve: Curve, t: number): boolean {
    const last = this.waiting[this.waiting.length - 1];
    return !!last && 'curve' in last && last.curve === curve && last.to === t;
  }

  /**
   * Writes down what's waiting, at circuit time `now`, with the last `look` seconds of it being looked at, and the last
   * `closely` seconds of a wave read closely however fast it is, as far as LONG_TAIL goes.
   */
  settle(now: number, look: number, closely = 0): void {
    if (look !== this.look) {
      this.look = look;
      this.same = this.kept.same ?? SAME_VOLTS;
    }
    if (!this.waiting.length) return;
    this.readAgain();
    const { waiting, settled } = this;
    this.waiting = [];
    this.settled = now;
    const { perTurn = PER_TURN, enough = perTurn, levels } = this.kept;
    const start = 'curve' in waiting[0] ? waiting[0].from : waiting[0].t;
    const looked = Math.max(start, now - look);
    // All that's looked at has to stay: read any closer, its beginning would have to go before its end had come.
    const room = levels ? Infinity : (LEFT - LONG_TAIL * PER_TURN) / Math.min(look, SECONDS);
    const near = Math.min(NEAR / Math.max(now - Math.max(looked, settled), 1e-12), room);
    const far = Math.min(FAR / Math.max(looked - Math.max(start, settled), 1e-12), near);
    // Whether the end of it is read any closer than the rest.
    let closer = false;
    waiting.forEach((w, i) => {
      if (!('curve' in w)) return this.add(w.t, w.v);
      const { curve, from, to } = w;
      const turn = (2 * Math.PI) / curve.turns;
      const end = Math.min(to, curve.until);
      const turns = Math.min(LONG_TAIL, Math.max(TAIL, closely / turn));
      const tail = now - turns * turn;
      closer ||= near < perTurn / turn;
      let at = from;
      for (const [until, most] of [
        [Math.min(looked, tail), far],
        [tail, near],
        [Infinity, Math.max(near, (LONG_TAIL * PER_TURN) / (turns * turn))],
      ] as const) {
        const stop = Math.min(end, until);
        if (stop <= at) continue;
        const last = until === Infinity;
        if (last && !this.again) {
          const rest = [{ curve, from: at, to }, ...waiting.slice(i + 1)];
          this.again = { from: this.t.length, held: this.held, waiting: rest };
        }
        const moments = momentsOf(at, stop, curve.turns, Math.min(perTurn / turn, most));
        // Too thin to find its way between them.
        if (!last && most < enough / turn) {
          for (const t of moments) this.add(t, curve.at(t));
          this.closeFrom = stop;
        } else this.trace(curve, [...moments, stop]);
        at = stop;
      }
      if (to > at) this.trace(curve, [at, ...readingsBetween(at, to, curve.rate), to]);
    });
    if (!closer || !look || levels) this.again = null;
  }

  /**
   * Takes back the end that was only read closely for being the end, to be read as the rest of it is: one from every
   * frame would soon leave no room for anything else.
   */
  private readAgain(): void {
    const { again } = this;
    if (!again) return;
    this.again = null;
    this.t.length = this.v.length = again.from;
    this.held = again.held;
    this.waiting = [...again.waiting, ...this.waiting];
  }

  /** Reads a curve at each of these moments, and where it gets to one of the levels asked about in between. */
  private trace(curve: Curve, moments: readonly number[]): void {
    const { levels } = this.kept;
    if (!levels) {
      for (const t of moments) this.add(t, curve.at(t));
      return;
    }
    let [before, was] = [NaN, NaN];
    for (const t of moments) {
      const v = curve.at(t);
      const passed = levels.filter((level) => was < level !== v < level && !Number.isNaN(was));
      if (v < was) passed.reverse();
      for (const level of passed) {
        let [a, b] = [before, t];
        for (let k = 0; k < 30; k++) {
          const mid = (a + b) / 2;
          if (curve.at(mid) < level === was < level) a = mid;
          else b = mid;
        }
        this.add(b, curve.at(b));
      }
      this.add(t, v);
      [before, was] = [t, v];
    }
  }

  private add(t: number, v: number): void {
    if (this.kept.levels) this.step(t, v);
    else addSample(this, t, v, this.same);
    if (this.t.length > MOST || (this.t.length & 1023) === 0) this.prune(t);
  }

  private step(t: number, v: number): void {
    const n = this.v.length;
    const last = n ? this.v[n - 1] : undefined;
    const { same = 0, levels = [] } = this.kept;
    // The same to look at, unless it has got to one of the levels.
    const near = (a: number, b: number): boolean =>
      Number.isNaN(a) ? Number.isNaN(b) : Math.abs(a - b) < same && levels.every((l) => a < l === b < l);
    if (last !== undefined && near(v, last)) return;
    // Two changes at the same moment: the later one wins.
    if (n && this.t[n - 1] === t) this.v[n - 1] = v;
    else {
      this.t.push(t);
      this.v.push(v);
    }
  }

  private prune(now: number): void {
    if (this.t.length > MOST && this.t[this.t.length - LEFT] > now - this.look) this.easeOff();
    // Room for a good few more, since moving what's left down for each one that comes would take all day.
    let drop = this.t.length > MOST ? this.t.length - LEFT : 0;
    // One from before the widest view is kept, so the trace starts with the right value.
    while (drop < this.t.length - 1 && this.t[drop + 1] < now - SECONDS) drop++;
    if (!drop) return;
    this.t.splice(0, drop);
    this.v.splice(0, drop);
    if (this.again && (this.again.from -= drop) < 0) this.again = null;
  }

  /** Lets go of its smallest changes, so that less of the beginning of what's looked at has to go. */
  private easeOff(): void {
    if (this.kept.levels || this.same >= SAME_VOLTS) return;
    this.same = SAME_VOLTS;
    const [t, v] = [this.t.slice(), this.v.slice()];
    this.t.length = this.v.length = 0;
    this.held = this.again = null;
    t.forEach((at, i) => addSample(this, at, v[i], this.same));
  }
}
