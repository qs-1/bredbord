// An SG90 micro servo, on its lead's pins GND, VCC, SIG.
//
// It's told where to turn to by how long each pulse on SIG lasts, some 50 times a second. The chip in it compares
// each pulse with where its shaft is and drives its motor for a moment to bring the two together, so with no pulses
// it stays where it is. How fast it turns and how hard it pulls go by its supply.

import type { ChipModel } from '../chips';
import type { ModuleState } from './index';

const [GND, VCC, SIG] = [1, 2, 3];

/** Pulses for 0° and 180°, seconds: what Arduino's Servo library sends for them. */
const PULSE = { from: 544e-6, to: 2400e-6 };
export const SERVO_TURN = 180;
/** Pulses it makes something of, seconds; past the ends of its turn it goes as far as it can. */
const HEARD = { least: 300e-6, most: 3000e-6 };
/** How long one pulse keeps the motor going, seconds. */
const DRIVE = 25e-3;
/** It lets errors smaller than this be, degrees: 5 µs of pulse. */
const DEAD = 0.5;

/** Its motor: 0.1 s for 60° at 4.8 V, and next to nothing left at 2.4 V. */
const SPEED = { perSecond: 600, at: 4.8, gone: 2.4 };
/** How fast it closes in on where it's going, per second, and how long the motor takes to get up to speed. */
const CLOSING = 100;
const SPIN_UP = 4e-3;
/** The motor's resistance, ohms (650 mA held still), and what the rest draws, siemens (6 mA at 5 V). */
const WINDING = 7.4;
const IDLE = 1 / 830;
/** The current it turns with nothing to push, amps. */
const FREE = 0.13;

const STEP = 1e-3;
/** How often it's brought up to date as it turns, seconds. */
const TICK = 2e-3;
/** This long without a pulse and they've stopped, seconds. */
const QUIET = 0.1;
/** Under this it's slow and weak, volts. */
const WEAK = 4;

export class Servo implements ModuleState {
  /** Where the shaft is, degrees: servos are shipped at the middle. */
  angle = 90;
  /** Where the last pulse told it to be, or null before the first. */
  target: number | null = null;
  volts = 0;
  /** Degrees a second. */
  private speed = 0;
  private rose = NaN;
  private lastPulse = -Infinity;
  private at = 0;
  private moving = false;

  pulse(high: boolean, now: number): void {
    if (high) {
      this.rose = now;
      return;
    }
    const long = now - this.rose;
    this.rose = NaN;
    if (!(long >= HEARD.least && long <= HEARD.most)) return;
    const to = ((long - PULSE.from) / (PULSE.to - PULSE.from)) * SERVO_TURN;
    this.target = Math.max(0, Math.min(SERVO_TURN, to));
    this.lastPulse = now;
    if (Math.abs(this.target - this.angle) > DEAD) this.moving = true;
  }

  /** Turns it on to `now`. */
  run(now: number): void {
    const top = Math.max(0, (SPEED.perSecond * (this.volts - SPEED.gone)) / (SPEED.at - SPEED.gone));
    let left = now - this.at;
    // Nothing happens while it stands still, however long that was.
    if (this.resting) left = 0;
    for (; left > 1e-9; left -= STEP) {
      const dt = Math.min(STEP, left);
      const off = this.target! - this.angle;
      const driven = now - left < this.lastPulse + DRIVE;
      const wants = driven && this.moving ? Math.max(-top, Math.min(top, off * CLOSING)) : 0;
      this.speed += (wants - this.speed) * (1 - Math.exp(-dt / SPIN_UP));
      this.angle = Math.max(0, Math.min(SERVO_TURN, this.angle + this.speed * dt));
      if (Math.abs(off) < 0.05 && Math.abs(this.speed) < 20) {
        this.angle = this.target!;
        this.moving = false;
      }
      if (!this.moving || (!driven && Math.abs(this.speed) < 1)) {
        this.speed = 0;
        break;
      }
    }
    this.at = now;
  }

  /** Whether it stands still till another pulse comes. */
  get resting(): boolean {
    return !this.speed && (!this.moving || this.at >= this.lastPulse + DRIVE);
  }

  /** Whether pulses are still coming. */
  get pulsed(): boolean {
    return this.at - this.lastPulse < QUIET;
  }

  /** What it draws, as siemens across its supply. */
  get draws(): number {
    if (this.resting || this.volts <= 0) return IDLE;
    const top = (SPEED.perSecond * (this.volts - SPEED.gone)) / (SPEED.at - SPEED.gone);
    const slip = top > 0 ? Math.max(0, 1 - Math.abs(this.speed) / top) : 1;
    // Slowing down to stop, it's let run rather than pushed.
    const near = Math.abs(this.target! - this.angle) * CLOSING < top;
    return IDLE + (FREE + (near ? 0 : slip) * Math.max(0, this.volts / WINDING - FREE)) / this.volts;
  }

  says(): string {
    const at = `${Math.round(this.angle)}°`;
    if (this.target === null) return `At ${at}, waiting for pulses`;
    if (!this.resting) return `Turning to ${Math.round(this.target)}°`;
    return this.pulsed ? `Turned to ${at}` : `At ${at}, no pulses coming`;
  }
  trouble(): { message: string } | null {
    if (this.volts >= WEAK || !this.volts) return null;
    return { message: `Supply low: ${this.volts.toFixed(1)} V. It’s slow and weak under ${WEAK} V: give it 5 V.` };
  }
}

export const SERVO_MODEL: ChipModel = {
  family: 'HC',
  vcc: VCC,
  gnd: GND,
  minVcc: 3,
  inputs: [SIG],
  outputs: [],
  // A 3.3 V pin is enough for it, whatever it runs on.
  schmitt: { rise: 1.6, fall: 1 },
  bias: [{ pin: SIG, volts: () => 0, g: 1e-5 }],
  joins: [[VCC, GND]],
  clocked: true,
  init: () => ({ module: new Servo() }),
  eval(io, s) {
    const m = s.module as Servo;
    m.run(io.now);
    m.volts = io.vcc;
    if (io.rose(SIG)) m.pulse(true, io.now);
    else if (io.fell(SIG)) m.pulse(false, io.now);
    io.join!(0, m.draws);
    s.wake = !m.resting ? io.now + TICK : m.pulsed ? io.now + QUIET : Infinity;
  },
};
