// A 5 V relay with two changeover contacts, in the outline of a 16-pin DIP with 8 of its legs. Its coil is a
// resistance here; what makes it slow to act is kept: the current in a coil takes a few milliseconds to come and
// go, which is also why a fast PWM on it holds it in rather than rattling it.

import type { ChipIO, ChipModel } from '../chips';
import { Voice, VOICE_HZ } from '../sound';
import { RELAY, SLOWLY } from '../../limits';
import type { ModuleState, Trouble } from './index';

/** Its pins in the order of the part's: the DIP's 1, 4, 6, 8, 9, 11, 13 and 16. */
const [COIL_A, COM1, NC1, NO1, NO2, NC2, COM2, COIL_B] = [1, 2, 3, 4, 5, 6, 7, 8];

/** Its coil, ohms: 100 mA at 5 V. */
const COIL = 50;
/** The volts it pulls in at, and lets go at. */
const PULLS = 3.5;
const DROPS = 0.75;
/** How quickly the coil's current follows its voltage, and how long the contacts take to cross, seconds. */
const LAG = 2.5e-3;
const TRAVEL = { in: 2e-3, out: 1e-3 };
/** Contacts, siemens. */
const CLOSED = 20;

export class Relay implements ModuleState {
  readonly sound = new Voice();
  /** Whether COM is joined to NO, and whether it's to neither, on its way over. */
  on = false;
  between = false;
  /** The coil's volts, and what its current amounts to, as volts held across it. */
  volts = 0;
  private pull = 0;
  private at = 0;
  private lands = Infinity;
  /** The chip's pins as they are now, for reading what its contacts carry. */
  io: ChipIO | null = null;

  /** Carries it on to `now`. */
  run(now: number): void {
    const target = Math.abs(this.volts);
    this.pull = target + (this.pull - target) * Math.exp(-(now - this.at) / LAG);
    this.at = now;
    if (now >= this.lands) {
      this.lands = Infinity;
      this.between = false;
      this.on = !this.on;
      this.click(this.on);
    }
    if (!this.between && (this.on ? this.pull <= DROPS + 1e-6 : this.pull >= PULLS - 1e-6)) {
      this.between = true;
      this.lands = now + (this.on ? TRAVEL.out : TRAVEL.in);
    }
  }

  /** When its coil next has it move, with the voltage it has now. */
  get due(): number {
    if (this.between) return this.lands;
    const target = Math.abs(this.volts);
    const at = this.on ? DROPS : PULLS;
    if (this.on ? target >= at : target <= at) return Infinity;
    return this.at + LAG * Math.log(Math.max(1, (this.pull - target) / (at - target))) + 1e-7;
  }

  /** A small click, all of it at once: a snap that rings in its case. */
  private click(on: boolean): void {
    const loud = on ? 0.16 : 0.1;
    let x = 0x2f6e2b1;
    for (let i = 0; i < VOICE_HZ * 0.03; i++) {
      const t = i / VOICE_HZ;
      x = Math.imul(x, 48271) & 0x7fffffff;
      const snap = (x / 0x3fffffff - 1) * Math.exp(-t / 0.0008);
      const ring = Math.sin(2 * Math.PI * (on ? 3100 : 2500) * t) * Math.exp(-t / 0.004);
      this.sound.put(loud * (0.6 * snap + 0.6 * ring) * Math.min(1, i / 3));
    }
  }

  says(): string {
    return this.on ? 'Pulled in: COM to NO' : 'At rest: COM to NC';
  }
  trouble(): Trouble | null {
    const { coilVolts, contactAmps } = RELAY;
    const volts = Math.abs(this.volts);
    if (volts > coilVolts)
      return {
        message: `Too much voltage on its coil: ${volts.toFixed(1)} V, limit ${coilVolts} V.`,
        keep: volts,
        strain: { by: 'volts', at: volts, most: coilVolts, takes: SLOWLY },
      };
    const amps = Math.max(...[1, 2, 3, 4].map((k) => Math.abs(this.io?.amps?.(k) ?? 0)));
    return amps > contactAmps
      ? {
          message: `Too much current through its contacts: ${amps.toFixed(1)} A, limit ${contactAmps} A.`,
          keep: amps,
          strain: { by: 'amps', at: amps, most: contactAmps, takes: SLOWLY },
        }
      : null;
  }
}

export const RELAY_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [COIL_A, COIL_B],
  outputs: [],
  joins: [
    [COIL_A, COIL_B],
    [COM1, NC1],
    [COM2, NC2],
    [COM1, NO1],
    [COM2, NO2],
  ],
  clocked: true,
  init: () => ({ module: new Relay() }),
  eval(io, s) {
    const r = s.module as Relay;
    r.io = io;
    r.run(io.now);
    const v = io.volts(COIL_A) - io.volts(COIL_B);
    r.volts = Number.isFinite(v) ? v : 0;
    io.join!(0, 1 / COIL);
    const [nc, no] = [!r.on && !r.between, r.on && !r.between];
    for (const [k, closed] of [nc, nc, no, no].entries()) io.join!(k + 1, closed ? CLOSED : 0);
    s.wake = r.due;
  },
};
