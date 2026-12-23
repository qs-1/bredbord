// The 28BYJ-48 geared stepper and the ULN2003 board it comes with, on pins IN1, IN2, IN3, IN4, − and +.
//
// The rotor is worked out as it moves: each coil that's on pulls it towards itself, its gears hold it back, and it
// has a weight to get going. So the usual sequences each turn it one step, a wrong one only shakes it, and it
// slips behind when it's driven faster than it can follow, unless it's sped up to that, or has too little voltage.

import type { ChipIO, ChipModel } from '../chips';
import type { ModuleState } from './index';

const INS = [1, 2, 3, 4];
const [MINUS, PLUS] = [5, 6];

/** Half steps in a turn of the shaft: 8 a round of the coils, 8 of those a turn of the rotor, and 64 of those. */
export const HALF_STEPS = 4096;
/** Radians round the coils, which is how the rotor's place is counted, in a turn of the shaft. */
const ROUND = 2 * Math.PI;
const PER_TURN = (HALF_STEPS / 8) * ROUND;

/** A coil: what its driver takes, volts, and its resistance, ohms. */
const DRIVER = 0.9;
const COIL = 50;
/** How it pulls: nothing much under 2.2 V and all it has at 5 V; in units where that's 1. */
const pullAt = (volts: number): number => Math.max(0, (volts - 2.2) / 2.8);
/** Two coils on at once pull a little harder than one: the iron is nearly full with one. */
const BOTH = 0.3;
/** What a full pull does to the rotor, radians a second, each second; what its speed takes off; its gears' friction. */
const PULL = 2.2e6;
const DRAG = 1500;
const GEARS = 0.36 * PULL;
/** How quickly the current in a coil comes and goes, seconds. */
const LAG = 4e-4;

const STEP = 5e-5;
const RISE = 1 - Math.exp(-STEP / LAG);
/** How often it's brought up to date by itself while it moves, seconds. */
const TICK = 4e-3;
/** Under this it can't be counted on, volts. */
const WEAK = 4;
/** How long it's said after it has slipped, seconds. */
const SAID = 0.5;

export class Stepper implements ModuleState {
  /** Where the rotor is, radians round the coils since the power came on; clockwise seen from the shaft. */
  place = 0;
  /** Which coils are on, IN1 in bit 0, and for how long each has been, seconds, for its light. */
  coils = 0;
  readonly lit = new Float64Array(4);
  volts = 0;
  at = 0;
  private speed = 0;
  private readonly currents = [0, 0, 0, 0];
  /** Where its coils last asked it to be, counted on from step to step, and how far behind it was with that. */
  private asked = NaN;
  private slipped = -Infinity;
  /** When coils opposite each other were on at once: only a mix-up of its wires does that for longer than a moment. */
  private crossed: number[] = [];
  private since = 0;

  /** The way the coils that are on pull, radians round them, or null if they don't pull one way. */
  private get towards(): number | null {
    const x = (this.coils & 1) - ((this.coils >> 2) & 1);
    const y = ((this.coils >> 1) & 1) - ((this.coils >> 3) & 1);
    return x || y ? Math.atan2(y, x) : null;
  }

  switch(coils: number, now: number): void {
    if (coils === this.coils) return;
    if ((this.coils === 5 || this.coils === 10) && now - this.since > 3e-4) {
      this.crossed.push(now);
      if (this.crossed.length > 4) this.crossed.shift();
    }
    this.since = now;
    const before = this.towards;
    this.coils = coils;
    const to = this.towards;
    if (to === null) return;
    if (before === null || Number.isNaN(this.asked)) {
      // Pulled to the nearest place that fits, from wherever it stands.
      this.asked = this.place + Math.atan2(Math.sin(to - this.place), Math.cos(to - this.place));
      return;
    }
    this.asked += Math.atan2(Math.sin(to - before), Math.cos(to - before));
    // Half way round and more behind, it's nearer to the next round than to the one it was asked for.
    if (Math.abs(this.asked - this.place) < 1.3 * Math.PI) return;
    this.slipped = now;
    this.asked = this.place + Math.atan2(Math.sin(to - this.place), Math.cos(to - this.place));
  }

  run(now: number): void {
    const { currents, coils } = this;
    const gone = now - this.at;
    for (let k = 0; k < 4; k++) if ((coils >> k) & 1) this.lit[k] += gone;
    const pull = PULL * pullAt(this.volts);
    let t = this.at;
    if (this.settled) t = now;
    // A step may run a little past now: the next begins where it ends.
    for (; t < now; t += STEP) {
      for (let k = 0; k < 4; k++) currents[k] += (((coils >> k) & 1) - currents[k]) * RISE;
      const x = currents[0] - currents[2];
      const y = currents[1] - currents[3];
      const size = Math.hypot(x, y);
      const twist = size > 1e-6 ? (y * Math.cos(this.place) - x * Math.sin(this.place)) * size ** (BOTH - 1) : 0;
      const push = pull * twist - DRAG * this.speed;
      const way = Math.sign(this.speed) || Math.sign(push);
      if (!this.speed && Math.abs(push) <= GEARS) continue;
      const next = this.speed + (push - way * GEARS) * STEP;
      this.speed = this.speed && Math.sign(next) !== way && Math.abs(push) <= GEARS ? 0 : next;
      this.place += this.speed * STEP;
    }
    this.at = Math.max(now, t);
  }

  /** Standing still with nothing about to change that by itself. */
  get settled(): boolean {
    return !this.speed && this.currents.every((i, k) => Math.abs(i - ((this.coils >> k) & 1)) < 1e-3) && !this.pushed;
  }

  /** Whether its coils pull harder than its gears hold. */
  private get pushed(): boolean {
    const [x, y] = [0, 1].map((k) => this.currents[k] - this.currents[k + 2]);
    const size = Math.hypot(x, y);
    if (size < 1e-6) return false;
    const twist = (y * Math.cos(this.place) - x * Math.sin(this.place)) * size ** (BOTH - 1);
    return Math.abs(PULL * pullAt(this.volts) * twist) > GEARS;
  }

  /** How far the shaft has turned since the power came on, degrees, clockwise. */
  get degrees(): number {
    return (this.place / PER_TURN) * 360;
  }

  /** What it draws, siemens past the driver's own drop. */
  get draws(): number {
    let on = 0;
    for (let k = 0; k < 4; k++) on += (this.coils >> k) & 1;
    return on / COIL;
  }

  get slipping(): boolean {
    return this.at - this.slipped < SAID;
  }
  get mixedUp(): boolean {
    return this.crossed.length === 4 && this.at - this.crossed[0] < 2 * SAID;
  }

  says(): string {
    // Half a step is a tenth of a degree: more than that isn't worth saying.
    const turned = Math.round(this.degrees);
    if (!turned) return this.coils ? 'Holding' : 'Not turned yet';
    const far = Math.abs(turned);
    const turns = Math.floor(far / 360);
    const rest = far % 360;
    const said = [turns ? `${turns} turn${turns > 1 ? 's' : ''}` : '', rest || !turns ? `${rest}°` : ''];
    return `Turned ${said.filter(Boolean).join(' and ')} ${turned > 0 ? 'clockwise' : 'anticlockwise'}`;
  }

  trouble(): { message: string } | null {
    if (this.mixedUp)
      return {
        message: 'Its coils come on in the wrong order. With Stepper.h, give their pins as IN1, IN3, IN2, IN4.',
      };
    if (this.volts && this.volts < WEAK)
      return { message: `Supply low: ${this.volts.toFixed(1)} V. It misses steps under ${WEAK} V: give it 5 V.` };
    return this.slipping ? { message: 'Missing steps: it can’t start faster than about 15 turns a minute.' } : null;
  }
}

const coilsOf = (io: ChipIO): number => INS.reduce((all, pin, k) => all | (io.get(pin) << k), 0);

export const STEPPER_MODEL: ChipModel = {
  family: 'HC',
  vcc: PLUS,
  gnd: MINUS,
  minVcc: 2.5,
  inputs: INS,
  outputs: [],
  // The ULN2003's inputs, which 3.3 V is enough for; left open, they're off.
  schmitt: { rise: 1.8, fall: 1.4 },
  bias: INS.map((pin) => ({ pin, volts: () => 0, g: 1 / 6000 })),
  joins: [[PLUS, MINUS]],
  clocked: true,
  init: () => ({ module: new Stepper() }),
  eval(io, s) {
    const m = s.module as Stepper;
    m.run(io.now);
    m.volts = io.vcc;
    m.switch(coilsOf(io), io.now);
    io.join!(0, m.draws, DRIVER);
    s.wake = !m.settled ? io.now + TICK : m.slipping || m.mixedUp ? io.now + SAID / 5 : Infinity;
  },
};
