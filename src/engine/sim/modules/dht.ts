// A DHT22 or a DHT11, temperature and humidity on one wire, on the small board it's sold on: +, OUT, −, with the
// 10 kΩ on the board that holds OUT up.
//
// Holding OUT low for long enough, and letting go, asks for a reading. It answers with a low and a high of 80 µs,
// then 40 bits: each a low of 50 µs and a high whose length says which it is. The last byte is the sum of the others.
//
// What it sends is what it measured the last time it was asked; being asked is what makes it measure again, after it
// has answered. So the first reading after a change is still the old one, and so is one asked for too soon: the
// later datasheets of both say so, and to ask twice.

import type { ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';
import { noise } from './noise';

const [VCC, OUT, GND] = [1, 2, 3];

export interface DhtKind {
  id: string;
  /** The shortest low that asks it for a reading, seconds, and what its datasheet wants. */
  least: number;
  wants: string;
  /** How soon it measures again, seconds. */
  every: number;
  /** The highest supply it's made for, volts. */
  most: number;
  /** The four bytes it sends for °C and %. */
  bytes(temperature: number, humidity: number): [number, number, number, number];
  /** How far its readings scatter, °C and %. */
  scatter: readonly [number, number];
  /** Digits after the point. */
  digits: 0 | 1;
}

const within = (v: number, least: number, most: number): number => Math.min(most, Math.max(least, v));

/** Tenths, sixteen bits each, the temperature's first one saying it's below zero. */
export const DHT22: DhtKind = {
  id: 'sensor-dht22',
  least: 0.8e-3,
  wants: '1 ms',
  every: 2,
  most: 6,
  bytes(temperature, humidity) {
    const h = Math.round(within(humidity, 0, 100) * 10);
    const t = Math.round(within(temperature, -40, 80) * 10);
    const cold = t < 0 ? 0x80 : 0;
    return [h >> 8, h & 0xff, (Math.abs(t) >> 8) | cold, Math.abs(t) & 0xff];
  },
  scatter: [0.04, 0.1],
  digits: 1,
};

/** Whole numbers, and the bytes for what comes after the point always 0. */
export const DHT11: DhtKind = {
  id: 'sensor-dht11',
  // Its datasheet's 18 ms, less what a sketch's delay(18) can come out short by.
  least: 17e-3,
  wants: '18 ms',
  every: 1,
  most: 5.5,
  bytes: (temperature, humidity) => [
    Math.round(within(humidity, 20, 90)),
    0,
    Math.round(within(temperature, 0, 50)),
    0,
  ],
  scatter: [0.1, 0.2],
  digits: 0,
};

/** How long after the power comes on it takes no notice, seconds. */
const WAKES = 1;
/** A low shorter than this was never meant to ask for anything, seconds. */
const FLICKER = 50e-6;
/** The answer, seconds: how long it leaves the wire after being let go of, then its first low and high. */
const LEAVES = 30e-6;
const HELLO = 80e-6;
/** The low each bit starts with, and the high of a 0 and a 1. */
const GAP = 50e-6;
const HIGH = [26e-6, 70e-6] as const;

export class Dht implements ModuleState {
  readonly around: Around;
  /** Whether it's holding the wire low. */
  low = false;
  /** When it next does something by itself. */
  wake = NaN;
  /** What it's sending: how long each stretch lasts, high and low by turns. */
  private sending: number[] | null = null;
  private at = 0;
  /** Since when somebody else has held the wire low. */
  private since = 0;
  private awake = false;
  private measured = 0;
  private count = 0;
  private reading: [temperature: number, humidity: number] = [0, 0];
  private sent: [temperature: number, humidity: number] | null = null;
  /** Why it didn't answer the last time, or ''. */
  private quiet = '';

  constructor(readonly kind: DhtKind) {
    this.around = new Around(kind.id);
  }

  /** Brings it to `now`: `moved` is 1 if the wire has just gone high, -1 low, and 0 neither. */
  run(now: number, moved: -1 | 0 | 1, air: Readonly<Record<string, number>>): void {
    if (Number.isNaN(this.wake)) {
      this.since = now;
      this.wake = now + WAKES;
    }
    while (now >= this.wake) this.next(air);
    if (this.sending) return;
    if (moved < 0) this.since = now;
    else if (moved > 0) this.let(now);
  }

  /** The wire has been let go of. */
  private let(now: number): void {
    const held = now - this.since;
    // Till it's held low again: its own last low ends with the wire going up too.
    this.since = Infinity;
    // Nor is a pin on its way to being an output that's high asking anything.
    if (!(held > FLICKER)) return;
    if (held < this.kind.least) {
      const ms = held < 1e-3 ? (held * 1e3).toPrecision(2) : (held * 1e3).toFixed(1);
      this.quiet = `Didn’t answer: OUT was held low for ${ms} ms, and it needs ${this.kind.wants}`;
      return;
    }
    if (!this.awake) {
      this.quiet = 'Didn’t answer: it needs a second after the power comes on';
      return;
    }
    this.quiet = '';
    const bytes = this.bytes(this.reading);
    const all = [...bytes, bytes.reduce((sum, b) => sum + b, 0) & 0xff];
    this.sending = [LEAVES, HELLO, HELLO];
    for (const byte of all) for (let bit = 7; bit >= 0; bit--) this.sending.push(GAP, HIGH[(byte >> bit) & 1]);
    this.sending.push(GAP);
    this.sent = this.reading;
    this.at = 0;
    this.wake = now + this.sending[0];
  }

  private bytes([temperature, humidity]: readonly [number, number]): [number, number, number, number] {
    return this.kind.bytes(temperature, humidity);
  }

  /** What's due at `wake`. */
  private next(air: Readonly<Record<string, number>>): void {
    const now = this.wake;
    this.wake = Infinity;
    if (!this.sending) {
      this.awake = true;
      return this.measure(now, air);
    }
    if (++this.at < this.sending.length) {
      this.low = this.at % 2 === 1;
      this.wake = now + this.sending[this.at];
      return;
    }
    this.low = false;
    this.sending = null;
    // A little early still counts, for a program that's a little quick with its delay.
    if (now - this.measured > this.kind.every * 0.98) this.measure(now, air);
  }

  private measure(now: number, air: Readonly<Record<string, number>>): void {
    const [dt, dh] = this.kind.scatter;
    const n = this.count++;
    this.measured = now;
    this.reading = [air.temperature + dt * noise(n, 0), air.humidity + dh * noise(n, 1)];
  }

  private text(reading: readonly [number, number]): string {
    const [h, tenths, t, u] = this.bytes(reading);
    const { digits } = this.kind;
    const [humidity, size] = digits ? [((h << 8) | tenths) / 10, (((t & 0x7f) << 8) | u) / 10] : [h, t];
    const sign = digits && t & 0x80 ? '−' : '';
    return `${sign}${size.toFixed(digits)} °C and ${humidity.toFixed(digits)} %`;
  }

  says(): string {
    if (this.quiet) return this.quiet;
    if (!this.sent) return 'Waiting to be asked';
    const sent = `Sent ${this.text(this.sent)}`;
    // Not for what's only its scatter.
    const moved = this.reading.some((v, i) => Math.abs(v - this.sent![i]) > 5 * this.kind.scatter[i]);
    return moved ? `${sent}. Next time: ${this.text(this.reading)}` : sent;
  }
}

export const dhtModel = (kind: DhtKind): ChipModel => ({
  family: 'HC',
  vcc: VCC,
  gnd: GND,
  minVcc: 3,
  maxVcc: kind.most,
  inputs: [OUT],
  outputs: [OUT],
  bias: [{ pin: OUT, volts: (vcc) => vcc, g: 1 / 10_000 }],
  clocked: true,
  init: () => ({ module: new Dht(kind) }),
  eval(io, s) {
    const m = s.module as Dht;
    m.run(io.now, io.rose(OUT) ? 1 : io.fell(OUT) ? -1 : 0, m.around.of(io));
    io.set(OUT, m.low ? 0 : null);
    s.wake = m.wake;
  },
});
