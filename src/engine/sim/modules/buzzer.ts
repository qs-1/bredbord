// Buzzers, on two legs, + and −. An active one has its own oscillator in the can and beeps whenever it has a few
// volts across it. A passive one is only a piezo disc: it moves as the voltage across it moves, so it plays
// whatever tone it's driven with, and nothing on a steady voltage but a tick.

import type { ChipIO, ChipModel } from '../chips';
import { Voice, VOICE_HZ } from '../sound';
import { BUZZER_VOLTS } from '../../limits';
import type { ModuleState, Trouble } from './index';

const [PLUS, MINUS] = [1, 2];
/** How loud they get, against an amplifier's full 1. */
const LOUD = 0.2;
/** How often one that's sounding brings its sound up to date by itself, seconds of circuit time. */
const TICK = 5e-3;

const across = (io: ChipIO): number => {
  const v = io.volts(PLUS) - io.volts(MINUS);
  return Number.isFinite(v) ? v : 0;
};

// ---- the active one ----

/** What its oscillator needs before it starts, volts, and what it's made for. */
const STARTS = 1.6;
const RATED = 5;
const BEEP_HZ = 2300;

export class ActiveBuzzer implements ModuleState {
  readonly sound = new Voice();
  volts = 0;
  /** How hard it's beeping, 0–1: it takes a moment to get going and to stop. */
  private level = 0;
  private phase = 0;
  private samples = NaN;

  /** Carries the sound on to `now`, with the voltage it has had since last time. */
  run(now: number): void {
    const { sound, volts } = this;
    const to = Math.floor(now * VOICE_HZ);
    // After a silence it picks up from here.
    if (!(to - this.samples < VOICE_HZ / 4)) this.samples = to;
    const wants = volts < STARTS ? 0 : Math.min(1, 0.4 + (0.6 * (volts - STARTS)) / (RATED - STARTS));
    for (; this.samples < to; this.samples++) {
      this.level += (wants - this.level) * 0.03;
      this.phase = (this.phase + BEEP_HZ / VOICE_HZ) % 1;
      const w = this.phase * Math.PI * 2;
      sound.put(LOUD * this.level * (0.8 * Math.sin(w) + 0.2 * Math.sin(3 * w)));
    }
  }

  get beeping(): boolean {
    return this.volts >= STARTS;
  }
  get silent(): boolean {
    return !this.beeping && this.level < 1e-3;
  }

  says(): string {
    return this.beeping ? 'Beeping' : 'Quiet';
  }
  trouble(): Trouble | null {
    if (this.volts > BUZZER_VOLTS)
      return {
        message: `Too much voltage: ${this.volts.toFixed(1)} V, limit ${BUZZER_VOLTS} V.`,
        keep: this.volts,
        strain: { by: 'volts', at: this.volts, most: BUZZER_VOLTS },
      };
    if (this.volts < -STARTS) return { message: 'Backwards: its + leg goes to the higher voltage.' };
    return null;
  }
}

export const ACTIVE_BUZZER_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [PLUS, MINUS],
  outputs: [],
  // Its transistor and coil: 28 mA at 5 V, and nothing backwards.
  diodes: [{ anode: PLUS, cathode: MINUS, vf: 0.8, ohms: 150 }],
  clocked: true,
  init: () => ({ module: new ActiveBuzzer() }),
  eval(io, s) {
    const b = s.module as ActiveBuzzer;
    b.run(io.now);
    b.volts = across(io);
    s.wake = b.silent ? Infinity : io.now + TICK;
  },
};

// ---- the passive one ----

/** The voltage is averaged over steps this many times finer than the samples, then smoothed: edges don't grate. */
const FINER = 4;
const STEP = 1 / (VOICE_HZ * FINER);
/** One step of a filter that lets through what's slower than `hz`. */
const slower = (hz: number): number => 1 - Math.exp(-2 * Math.PI * hz * STEP);
/** A disc hardly moves the air under a few hundred hertz, nor much over 6 kHz. */
const LOW = slower(350);
const HIGH = slower(6000);
/** Quiet for this long, seconds, and it stops making samples. */
const REST = 0.25;

export class PassiveBuzzer implements ModuleState {
  readonly sound = new Voice();
  volts = 0;
  /** Circuit time it has got to, and where the step it's in began. */
  private at = NaN;
  private from = 0;
  private steps = 0;
  /** Volt-seconds in this step so far. */
  private sum = 0;
  private mean = 0;
  private a = 0;
  private b = 0;
  private heard = -Infinity;
  /** Its edges, for saying what it's playing. */
  private up = false;
  private rises: number[] = [];

  run(now: number): void {
    if (!(now - this.at < REST * 2)) {
      this.at = this.from = now;
      this.steps = this.sum = 0;
      this.mean = this.volts;
    }
    let end: number;
    while ((end = this.from + (this.steps + 1) * STEP) <= now) {
      this.step((this.sum + this.volts * (end - this.at)) / STEP);
      this.sum = 0;
      this.at = end;
      this.steps++;
    }
    this.sum += this.volts * (now - this.at);
    this.at = now;
  }

  private step(volts: number): void {
    this.mean += (volts - this.mean) * LOW;
    this.a += (volts - this.mean - this.a) * HIGH;
    this.b += (this.a - this.b) * HIGH;
    if (this.steps % FINER) return;
    // 5 V up and down is 2.5 V either side of the middle.
    const out = Math.max(-1, Math.min(1, this.b / 2.5)) * LOUD;
    if (Math.abs(out) > LOUD * 2e-3) this.heard = this.at;
    this.sound.put(out);
  }

  /** The voltage across it is now this. */
  moves(volts: number, now: number): void {
    if (volts !== this.volts) this.heard = now;
    this.volts = volts;
    const size = Math.abs(volts);
    if (this.up ? size > 0.5 : size < 1) return;
    this.up = !this.up;
    if (!this.up) return;
    this.rises.push(now);
    if (this.rises.length > 16) this.rises.shift();
  }

  get silent(): boolean {
    return this.at - this.heard > REST;
  }

  /** The tone it's driven with, hertz; 0 for none. */
  get tone(): number {
    const recent = this.rises.filter((t) => this.at - t < 0.15);
    if (recent.length < 3) return 0;
    return (recent.length - 1) / (recent[recent.length - 1] - recent[0]);
  }

  says(): string {
    const { tone } = this;
    if (!tone) return 'Quiet';
    if (tone > 16_000) return 'Driven too fast to hear';
    return `Playing ${Math.round(tone)} Hz`;
  }
}

export const PASSIVE_BUZZER_MODEL: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [PLUS, MINUS],
  outputs: [],
  // Next to nothing: a pin drives one straight.
  joins: [[PLUS, MINUS]],
  clocked: true,
  init: () => ({ module: new PassiveBuzzer() }),
  eval(io, s) {
    const b = s.module as PassiveBuzzer;
    io.join!(0, 1 / 2700);
    b.run(io.now);
    b.moves(across(io), io.now);
    // Through a capacitor the voltage slides instead of jumping: it's followed in small steps.
    const slide = Math.max(io.rate?.(PLUS) ?? 0, io.rate?.(MINUS) ?? 0);
    const next = slide > 0 ? Math.max(STEP * FINER, Math.min(TICK, 0.1 / slide)) : TICK;
    s.wake = b.silent && !slide ? Infinity : io.now + next;
  },
};
