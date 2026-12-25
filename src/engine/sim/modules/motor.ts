// A small brushed motor of the 130 size, on two leads. Its winding is a resistance with a voltage in it that grows
// with its speed, so it draws most as it starts and little once it's up to speed, and turned by something else it
// gives a voltage itself. Made for 4.5 to 9 V: at 5 V about 9000 rpm on 70 mA, and 550 mA held still.

import { aroundOf, PARTS } from '../../parts';
import type { ChipIO, ChipModel } from '../chips';
import { MOTOR_TAKES, MOTOR_VOLTS } from '../../limits';
import type { ModuleState, Trouble } from './index';

const [A, B] = [1, 2];
export const MOTOR_ID = 'motor-dc';

/** Its winding and brushes, ohms. */
const OHMS = 9;
/** Volts for each radian a second, which is also its torque for each amp. */
const K = 4.64e-3;
/** The torque it takes to keep it turning, to start it, and for each radian a second of speed. */
const RUBS = K * 0.045;
const STICKS = K * 0.09;
const DRAG = (K * 0.025) / 942;
/** The rotor and what's on its shaft, kg·m². */
const INERTIA = 2e-7;
/** Holding the shaft as hard as can be takes a bit more than it can push at 5 V. */
const HOLD = K * 0.65;

const STEP = 1e-3;
/** How far its own voltage may run on before the circuit hears of it, and how small a drift is let be, volts. */
const NEWS = 0.02;
const RPM = 60 / (2 * Math.PI);

export class Motor implements ModuleState {
  /** Radians a second, forwards with + on its + lead. */
  speed = 0;
  /** Turns since the power came on. */
  turns = 0;
  amps = 0;
  volts = 0;
  /** The torque of whatever holds its shaft back. */
  load = 0;
  /** Its own voltage, as the circuit has it. */
  told = 0;
  private at = 0;

  private get pushed(): number {
    return K * this.amps;
  }
  get still(): boolean {
    return !this.speed && Math.abs(this.pushed) <= STICKS + this.load;
  }

  run(now: number): void {
    let left = now - this.at;
    this.at = now;
    for (; left > 1e-12 && !this.still; left -= STEP) {
      const dt = Math.min(STEP, left);
      const before = this.speed;
      const way = Math.sign(before) || Math.sign(this.pushed);
      const torque = this.pushed - way * (RUBS + this.load) - DRAG * before;
      let next = before + (torque / INERTIA) * dt;
      // Friction stops it; it doesn't turn it back.
      if (before && Math.sign(next) !== way && Math.abs(this.pushed) < RUBS + this.load) next = 0;
      this.turns += ((before + next) / 2) * dt * (RPM / 60);
      // The current falls as it speeds up; one with nothing across it stays without.
      if (this.amps) this.amps -= (K * (next - before)) / OHMS;
      this.speed = next;
    }
  }

  /** How soon the circuit should look at it again, seconds. */
  get soon(): number {
    if (this.still) return Infinity;
    const way = Math.sign(this.speed) || Math.sign(this.pushed);
    const gain = Math.abs(this.pushed - way * (RUBS + this.load) - DRAG * this.speed) / INERTIA;
    return Math.max(STEP, Math.min(0.01, NEWS / (K * gain + 1e-9)));
  }

  get rpm(): number {
    return this.speed * RPM;
  }

  says(): string {
    const rpm = Math.round(Math.abs(this.rpm) / 10) * 10;
    if (rpm) return `${rpm} rpm${this.speed < 0 ? ', the other way' : ''}`;
    if (Math.abs(this.volts) < 0.2) return 'Still';
    if (!this.still) return 'Starting';
    return this.load > STICKS ? 'Held still' : 'Not enough to turn it';
  }
  trouble(): Trouble | null {
    const volts = Math.abs(this.volts);
    return volts > MOTOR_VOLTS * 1.05
      ? {
          message: `Too much voltage: ${volts.toFixed(1)} V, limit ${MOTOR_VOLTS} V.`,
          keep: volts,
          strain: { by: 'volts', at: volts, most: MOTOR_VOLTS * 1.05, made: MOTOR_VOLTS, takes: MOTOR_TAKES },
        }
      : null;
  }
}

/** The volts across it, or null with nothing on one of its leads to carry a current. */
const across = (io: ChipIO): number | null => {
  const v = io.volts(A) - io.volts(B);
  return Number.isFinite(v) ? v : null;
};

export const MOTOR_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [A, B],
  outputs: [],
  joins: [[A, B]],
  clocked: true,
  init: () => ({ module: new Motor() }),
  eval(io, s) {
    const m = s.module as Motor;
    m.run(io.now);
    m.load = ((aroundOf(PARTS[MOTOR_ID], io.part.around).load ?? 0) / 100) * HOLD;
    const own = K * m.speed;
    if (Math.abs(own - m.told) > NEWS / 4 || (!own && m.told)) m.told = own;
    io.join!(0, 1 / OHMS, m.told);
    const v = across(io);
    m.volts = v ?? 0;
    m.amps = v === null ? 0 : (v - own) / OHMS;
    s.wake = io.now + m.soon;
  },
};
