// An HC-SR04 distance sensor on its pins VCC, TRIG, ECHO, GND.
//
// A pulse on TRIG makes it click eight times at 40 kHz, too high to hear, and raise ECHO; ECHO falls when the sound
// comes back, 58 µs for every centimetre there and back. With nothing in range to send it back, ECHO stays up for
// 38 ms. Till ECHO is down again it takes no notice of TRIG.

import type { ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';
import { noise } from './noise';

const [VCC, TRIG, ECHO, GND] = [1, 2, 3, 4];

/** The shortest pulse it's sure to notice, seconds: asked for 10 µs, it's happy with a little less. */
const LEAST = 8e-6;
/** From the end of that pulse till ECHO goes up: it gets ready, then clicks for eight cycles of 40 kHz. */
const CLICKS = 250e-6 + 8 / 40e3;
/** Seconds of ECHO for each centimetre: sound does one in 29 µs, and has to come back too. */
const PER_CM = 58e-6;
/** The furthest it hears, centimetres, and how long ECHO is up when it hears nothing. */
export const HCSR04_RANGE = 400;
const NOTHING = 38e-3;
/** What it takes, amps: waiting, and while it's clicking and listening. */
const [IDLE, BUSY] = [2e-3, 15e-3];
/** How far its answers scatter, seconds: about a millimetre. And now and then it only hears the click after. */
const SCATTER = 7e-6;
const CYCLE = 25e-6;
const LATE = 2.4;

export class HcSr04 implements ModuleState {
  readonly around = new Around('sensor-hcsr04');
  /** Whether ECHO is up. */
  echo = false;
  /** When it next does something by itself: ECHO going up, or coming down. */
  wake = Infinity;
  private pulsed = NaN;
  private count = 0;
  /** How far it is to what's in front, centimetres. */
  private distance = 0;
  private heard: number | null = null;
  /** How long the last pulse on TRIG was if that was too short, seconds. */
  private short = 0;

  /** TRIG went high or low. */
  trig(high: boolean, now: number): void {
    if (high) this.pulsed = now;
    else if (this.wake === Infinity && now >= this.pulsed) {
      const held = now - this.pulsed;
      this.short = held < LEAST ? held : 0;
      if (!this.short) this.wake = now + CLICKS;
    }
  }

  get amps(): number {
    return this.wake === Infinity ? IDLE : BUSY;
  }

  run(now: number, distance: number): void {
    this.distance = distance;
    if (now < this.wake) return;
    if (this.echo) {
      this.echo = false;
      this.wake = Infinity;
      return;
    }
    this.echo = true;
    this.heard = distance > HCSR04_RANGE ? null : distance;
    this.wake += this.heard === null ? NOTHING : this.flight(this.heard);
  }

  /** How long the sound is on its way, there and back. */
  private flight(cm: number): number {
    const n = this.count++;
    const late = noise(n, 1) > LATE ? CYCLE : 0;
    return Math.max(PER_CM, cm * PER_CM + SCATTER * noise(n, 0) + late);
  }

  says(): string {
    if (this.short)
      return `Didn’t answer: the pulse on TRIG was ${(this.short * 1e6).toFixed(0)} µs, and it needs 10 µs`;
    if (this.distance > HCSR04_RANGE) return 'Nothing close enough to send the sound back';
    return this.heard === null ? 'Waiting for a pulse on TRIG' : `Heard an echo from ${Math.round(this.heard)} cm`;
  }
}

export const HCSR04_MODEL: ChipModel = {
  family: 'HC',
  vcc: VCC,
  gnd: GND,
  minVcc: 4.5,
  maxVcc: 5.5,
  inputs: [TRIG],
  outputs: [ECHO],
  joins: [[VCC, GND]],
  clocked: true,
  init: () => ({ module: new HcSr04() }),
  eval(io, s) {
    const m = s.module as HcSr04;
    m.run(io.now, m.around.of(io).distance);
    if (io.rose(TRIG)) m.trig(true, io.now);
    else if (io.fell(TRIG)) m.trig(false, io.now);
    io.set(ECHO, m.echo ? 1 : 0);
    io.join!(0, m.amps / io.vcc);
    s.wake = m.wake;
  },
};
