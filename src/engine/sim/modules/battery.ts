// A battery: a voltage that falls as it's used up, behind a resistance of its own that grows. So it sags under a load,
// two in a row add up, and one side by side with a fuller one is charged by it, all without a word about any of that
// here. How full it is when the power comes on is set on its card (`Sense` 'charge').

import { BATTERIES, insideOhms, insideVolts, type Battery } from '../../batteries';
import { aroundOf, PARTS } from '../../parts';
import type { ChipIO, ChipModel } from '../chips';
import type { ModuleState } from './index';

const [PLUS, MINUS] = [1, 2];
/** How much of its charge goes by before its voltage is looked at again, and the soonest that is, seconds. */
const [NEWS, SOONEST] = [0.002, 1e-3];
/** So little left is nothing. */
const EMPTY = 1e-6;
/** Less than this is nothing drawn, and more than this into it is it being charged, amps. */
const [IDLE, CHARGED] = [1e-6, 5e-3];
/** Its leads joined, or as good as: this little is left of its voltage. */
const SHORTED = 0.1;

/** What it gives is kept for this long, in pieces of at least this, and one shorter than that says nothing, seconds. */
const [LATELY, PIECE, SHORT] = [1, 0.01, 1e-4];
/** By how much of itself a current has to change to count as going up or down, and to be another than the average. */
const [MOVES, OTHER] = [0.2, 0.1];

const amount = (amps: number): string =>
  amps >= 1
    ? `${amps.toFixed(1)} A`
    : amps >= 1e-3
      ? `${(amps * 1000).toFixed(0)} mA`
      : `${(amps * 1e6).toFixed(0)} µA`;

/** "26 h", "40 min": to one figure or two, since it's only about. */
function duration(hours: number): string {
  if (hours >= 48) return `${Number((hours / 24).toPrecision(hours > 2400 ? 1 : 2))} days`;
  if (hours >= 1) return `${Math.round(hours)} h`;
  return `${Math.max(1, Math.round(hours * 60))} min`;
}

/** What it had given in all by some moment, coulombs, and whether that went up and down since the one before. */
interface Mark {
  at: number;
  gave: number;
  moved: boolean;
}

export class BatteryState implements ModuleState {
  private io: ChipIO | null = null;
  /** What it was set to at the start. */
  private set = NaN;
  /** When it was last run: how much was left, 0 to 1, what it had given in all, and its link's count of that, coulombs. */
  private had = 1;
  private sum = 0;
  private from = 0;
  /** What it gave lately, the oldest first. */
  private marks: Mark[] = [];
  /** Those from before the circuit was changed, and what it gave then, till it's seen whether that made a difference. */
  private before: { amps: number; marks: Mark[] } | null = null;

  constructor(readonly of: Battery) {}

  /** What it gives just now, amps: less than nothing while it's being charged. */
  get amps(): number {
    return -(this.io?.amps?.(0) ?? 0);
  }
  get volts(): number {
    const v = this.io ? this.io.volts(PLUS) - this.io.volts(MINUS) : 0;
    return Number.isFinite(v) ? v : 0;
  }
  /** How much of its charge is left, 0 to 1. */
  get left(): number {
    return this.holds < EMPTY ? 0 : this.holds;
  }

  /** What it has given since it was last run, coulombs. */
  private get since(): number {
    return this.from - (this.io?.carried?.(0) ?? this.from);
  }
  private get gave(): number {
    return this.sum + this.since;
  }
  private get holds(): number {
    return Math.max(0, Math.min(1, this.had - this.since / (3.6 * this.of.mAh)));
  }

  /** Carries it on to now, set to `charge` percent. */
  run(io: ChipIO, charge: number): void {
    const { holds, gave } = this;
    if (io !== this.io) {
      // The circuit was put together again, and what goes through its link is counted from nothing.
      this.compare();
      if (this.io) this.before = { amps: this.amps, marks: this.marks };
      this.marks = [];
    }
    this.io = io;
    this.had = charge === this.set ? holds : charge / 100;
    this.set = charge;
    this.sum = gave;
    this.from = io.carried!(0);
    const last = this.marks.at(-1);
    if (last && io.now - last.at < PIECE) return;
    this.marks = [...this.recent(), { at: io.now, gave, moved: moves(io.swing!(0, true)) }];
  }

  /** How long till what it gives has made a difference, seconds. */
  drain(): number {
    const [now, mean] = [this.amps, this.marks.length ? this.meanSince(this.marks[0]) : 0];
    const amps = Math.abs(mean) > Math.abs(now) ? mean : now;
    const nothing = amps > 0 ? this.left <= 0 : this.holds >= 1;
    if (Math.abs(amps) < IDLE || nothing) return Infinity;
    const some = amps > 0 ? Math.min(NEWS, this.holds) : NEWS;
    return Math.max(SOONEST, (some * 3.6 * this.of.mAh) / Math.abs(amps));
  }

  /** What it has given on average since then, amps; nothing sensible comes of too short a time, so that's 0. */
  private meanSince({ at, gave }: Mark): number {
    const span = (this.io?.now ?? 0) - at;
    return span < SHORT ? 0 : (this.gave - gave) / span;
  }

  /** The marks that aren't too long ago to say anything, and the last one however long ago it is. */
  private recent(): Mark[] {
    const { marks } = this;
    const from = (this.io?.now ?? 0) - LATELY;
    return marks.filter((m, i) => m.at >= from || i === marks.length - 1);
  }

  /** What it gave before the circuit was changed still counts, if that made no difference to it. */
  private compare(): void {
    const { before } = this;
    if (!before) return;
    this.before = null;
    if (Math.abs(this.amps - before.amps) > IDLE + 0.01 * Math.abs(before.amps)) return;
    const from = this.marks[0]?.at ?? Infinity;
    this.marks = [...before.marks.filter((m) => from - m.at >= PIECE), ...this.marks];
  }

  /**
   * What it gives, amps, for people: on average lately, if that goes up and down as with something that switches, and
   * otherwise what it is now. A load that's put on and stays on is there at once.
   */
  private lately(): number {
    this.compare();
    const { amps } = this;
    const marks = this.recent();
    if (!marks.length || (this.io?.now ?? 0) - marks[0].at < SHORT) return amps;
    const mean = this.meanSince(marks[0]);
    const near = Math.abs(mean - amps) <= OTHER * Math.max(Math.abs(mean), Math.abs(amps));
    return near || this.switches(marks) ? mean : amps;
  }

  private switches(marks: readonly Mark[]): boolean {
    const pieces = marks.slice(1).map(({ at, gave, moved }, i) => ({
      mean: (gave - marks[i].gave) / (at - marks[i].at),
      moved,
    }));
    const last = marks[marks.length - 1];
    if ((this.io?.now ?? 0) - last.at >= SHORT)
      pieces.push({ mean: this.meanSince(last), moved: !!this.io?.swing && moves(this.io.swing(0)) });
    // Too quickly to see: within each piece. One of them alone is something put on or taken off halfway through it.
    if (pieces.slice(-3).filter(({ moved }) => moved).length > 1) return true;
    // Or from one to the next, up and down again.
    let [low, high, rose, fell] = [Infinity, -Infinity, 0, 0];
    for (const { mean } of pieces) {
      [rose, fell] = [Math.max(rose, mean - low), Math.max(fell, high - mean)];
      [low, high] = [Math.min(low, mean), Math.max(high, mean)];
    }
    return Math.min(rose, fell) > MOVES * Math.max(Math.abs(low), Math.abs(high));
  }

  /** What's across it while it gives `amps`. */
  private voltsAt(amps: number): number {
    return this.volts + insideOhms(this.of, this.left) * (this.amps - amps);
  }

  says(): string {
    const { left, of } = this;
    const amps = this.lately();
    const volts = this.voltsAt(amps);
    if (left <= 0) return 'Empty';
    if (amps < -IDLE) return `${volts.toFixed(1)} V, being charged`;
    if (amps < IDLE) return `${volts.toFixed(1)} V, nothing drawn`;
    return `${volts.toFixed(1)} V, ${amount(amps)}, about ${duration((left * of.mAh) / 1000 / amps)} left`;
  }

  trouble(): { message: string; keep?: number; heat?: true } | null {
    const { left, of, io } = this;
    if (left <= 0) return { message: 'Empty. Set its charge back to 100 %.' };
    const amps = this.lately();
    const volts = this.voltsAt(amps);
    // While its voltage moves, it may only be a capacitor filling up: then it has to last.
    const passing: { heat?: true } = io?.rate?.(PLUS) || io?.rate?.(MINUS) ? { heat: true } : {};
    if (amps > of.most && volts < SHORTED * of.volts)
      return {
        message: `Its + and − are joined: ${amount(amps)}. It gets hot, and is empty in ${duration((left * of.mAh) / 1000 / amps)}.`,
        keep: amps,
        ...passing,
      };
    if (amps > of.most)
      return { message: `Too much current: ${amount(amps)}, limit ${amount(of.most)}.`, keep: amps, ...passing };
    if (amps < -CHARGED)
      return {
        message: `Something is charging it: ${amount(-amps)}. It isn’t made for that, and leaks.`,
        keep: -amps,
        ...passing,
      };
    return null;
  }
}

const moves = ({ low, high }: { low: number; high: number }): boolean =>
  high - low > MOVES * Math.max(Math.abs(low), Math.abs(high));

export const batteryModel = (id: string): ChipModel => ({
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  powers: true,
  inputs: [PLUS, MINUS],
  outputs: [],
  joins: [[PLUS, MINUS]],
  counts: [0],
  clocked: true,
  init: () => ({ module: new BatteryState(BATTERIES[id]) }),
  eval(io, s) {
    const b = s.module as BatteryState;
    b.run(io, aroundOf(PARTS[id], io.part.around).charge);
    io.join!(0, 1 / insideOhms(b.of, b.left), insideVolts(b.of, b.left));
    s.wake = io.now + b.drain();
  },
});
