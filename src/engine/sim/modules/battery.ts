// A battery: a voltage that falls as it's used up, behind a resistance of its own that grows. So it sags under a load,
// two in a row add up, and one side by side with a fuller one is charged by it, all without a word about any of that
// here. How full it is when the power comes on is set on its card (`Sense` 'charge').

import { BATTERIES, insideOhms, insideVolts, type Battery } from '../../batteries';
import { aroundOf, PARTS } from '../../parts';
import type { ChipIO, ChipModel } from '../chips';
import { BATTERY_TAKES } from '../../limits';
import type { ModuleState, Trouble } from './index';

const [PLUS, MINUS] = [1, 2];
/** How much of its charge goes by before its voltage is looked at again. */
const NEWS = 0.002;
/** Less than this is nothing drawn, and more than this into it is it being charged, amps. */
const [IDLE, CHARGED] = [1e-6, 5e-3];
/** Its leads joined, or as good as: this little is left of its voltage. */
const SHORTED = 0.1;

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

export class BatteryState implements ModuleState {
  /** How much of its charge is left, 0 to 1, and what it was set to at the start. */
  left = 1;
  private set = NaN;
  private at = 0;
  private gave = 0;
  io: ChipIO | null = null;

  constructor(readonly of: Battery) {}

  /** What it gives, amps: less than nothing while it's being charged. */
  get amps(): number {
    return -(this.io?.amps?.(0) ?? 0);
  }
  get volts(): number {
    const v = this.io ? this.io.volts(PLUS) - this.io.volts(MINUS) : 0;
    return Number.isFinite(v) ? v : 0;
  }

  /** Carries it on to `now`, set to `charge` percent. */
  run(now: number, charge: number): void {
    if (charge !== this.set) [this.set, this.left] = [charge, charge / 100];
    else this.left -= (this.gave * (now - this.at)) / (3.6 * this.of.mAh);
    this.left = Math.max(0, Math.min(1, this.left));
    this.at = now;
  }

  /** Notes what it gives from here on, and how long till that has made a difference, seconds. */
  drain(): number {
    this.gave = this.amps;
    const empty = this.gave > 0 ? this.left <= 0 : this.left >= 1;
    const some = this.gave > 0 ? Math.min(NEWS, this.left) : NEWS;
    return Math.abs(this.gave) < IDLE || empty ? Infinity : (some * 3.6 * this.of.mAh) / Math.abs(this.gave);
  }

  says(): string {
    const { amps, volts, left, of } = this;
    if (left <= 0) return 'Empty';
    if (amps < -IDLE) return `${volts.toFixed(1)} V, being charged`;
    if (amps < IDLE) return `${volts.toFixed(1)} V, nothing drawn`;
    return `${volts.toFixed(1)} V, ${amount(amps)}, about ${duration((left * of.mAh) / 1000 / amps)} left`;
  }

  trouble(): Trouble | null {
    const { amps, volts, left, of } = this;
    const strain = { by: 'amps', at: amps, most: of.most, takes: BATTERY_TAKES } as const;
    if (left <= 0) return { message: 'Empty. Set its charge back to 100 %.' };
    if (amps > of.most && volts < SHORTED * of.volts)
      return {
        message: `Its + and − are joined: ${amount(amps)}. It gets hot, and is empty in ${duration((left * of.mAh) / 1000 / amps)}.`,
        keep: amps,
        strain,
      };
    if (amps > of.most)
      return { message: `Too much current: ${amount(amps)}, limit ${amount(of.most)}.`, keep: amps, strain };
    if (amps < -CHARGED)
      return { message: `Something is charging it: ${amount(-amps)}. It isn’t made for that, and leaks.`, keep: -amps };
    return null;
  }
}

export const batteryModel = (id: string): ChipModel => ({
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  powers: true,
  inputs: [PLUS, MINUS],
  outputs: [],
  joins: [[PLUS, MINUS]],
  clocked: true,
  init: () => ({ module: new BatteryState(BATTERIES[id]) }),
  eval(io, s) {
    const b = s.module as BatteryState;
    b.io = io;
    b.run(io.now, aroundOf(PARTS[id], io.part.around).charge);
    io.join!(0, 1 / insideOhms(b.of, b.left), insideVolts(b.of, b.left));
    s.wake = io.now + b.drain();
  },
});
