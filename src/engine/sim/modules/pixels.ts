// WS2812B LEDs in a row on one board, on its pins GND, DIN, VCC and DOUT: each red, green and blue, with a chip
// inside.
//
// Colours come down one wire, 24 bits to an LED, green first. A bit is a pulse, and how long it lasts says which.
// The first LED keeps the first 24 bits and sends on what comes after them, so the second keeps the next 24, and so
// on out of DOUT to another board. Nothing shows till the wire has been low for a while.

import type { BusLink, ChipIO, ChipModel } from '../chips';
import type { ModuleState } from './index';

const [GND, DIN, VCC, DOUT] = [1, 2, 3, 4];

/** A pulse this long is a 1, seconds: a 0 is 0.4 µs and a 1 is 0.8 µs, give or take 0.15. */
const ONE = 0.55e-6;
/** Low for this long, seconds, and they show what they've been sent. */
const LATCH = 50e-6;
/** What comes out of each LED: how much later, how long it makes a 0 and a 1, and the least between two, seconds. */
const PASSES = { after: 0.2e-6, zero: 0.35e-6, one: 0.75e-6, apart: 0.3e-6 };

/** What each LED's chip takes, and each of its three colours full on, amps. */
const IDLE = 0.7e-3;
const FULL = 17e-3;
/**
 * What they're made for, volts. Under the least the green and the blue in them get too little, as they want 3 V
 * themselves, and by the last of these they're out.
 */
const MADE_FOR = { least: 3.5, most: 5.3 };
const GONE = 2.6;

/** Circuit times come out a hair off. */
const HAIR = 1e-9;

export class Pixels implements ModuleState {
  /** What each LED shows: red, green and blue, 0–255. */
  readonly colors: Uint8Array;
  /** Goes up whenever any of that changes. */
  seq = 0;
  /** What it puts out on DOUT. */
  out: 0 | 1 = 0;
  volts = 5;
  /** All the reds there are between them, and all the greens and blues, in LEDs full on. */
  private reds = 0;
  private others = 0;

  /** What has come since the wire was last low for long, as it came: green, red and blue. */
  private readonly coming: Uint8Array;
  private bits = 0;
  private level = 0;
  private rose = NaN;
  private fell = NaN;
  private told = false;
  private ahead = false;
  /** Changes on their way out of DOUT. */
  private readonly going: { at: number; level: 0 | 1 }[] = [];
  /** When the last of them is over. */
  private sent = -Infinity;
  /** Where DOUT goes, if that's straight to another of these. */
  next: ((level: 0 | 1, at: number) => void) | null = null;
  link: BusLink | undefined;
  /** Whether anything is on DOUT. */
  heard = false;

  constructor(readonly count: number) {
    this.colors = new Uint8Array(count * 3);
    this.coming = new Uint8Array(count * 3);
  }

  /** Told by whoever drives DIN, who can be ahead of the circuit, that it goes high or low at `at`. */
  tell(level: number, at: number): void {
    this.ahead = true;
    if (at < Math.max(this.rose || 0, this.fell || 0) - HAIR) {
      // What it was told was to come never will: whoever sends it has started over.
      this.bits = this.level = 0;
      this.coming.fill(0);
      this.rose = this.fell = NaN;
    }
    this.edge(level, at);
  }

  /** What's on DIN now, when nobody tells it: nothing new till the wire has got to where it was told it would. */
  follow(level: number, at: number): void {
    if (this.ahead && level !== this.level) return;
    this.ahead = false;
    this.edge(level, at);
  }

  /** DIN has gone high or low, at circuit time `at`. */
  edge(level: number, at: number): void {
    if (level === this.level) return;
    this.level = level;
    if (level) {
      if (at - this.fell >= LATCH) this.show();
      this.rose = at;
      return;
    }
    this.fell = at;
    const bit = at - this.rose >= ONE;
    if (!(at >= this.rose)) return;
    const mine = this.count * 24;
    if (this.bits < mine) {
      if (bit) this.coming[this.bits >> 3] |= 0x80 >> (this.bits & 7);
      this.bits++;
    } else if (this.heard) this.pass(bit, at);
  }

  /** DOUT goes straight to another of these from now on, and what's on its way out too; or no longer. */
  joined(next: Pixels['next']): void {
    this.next = next;
    if (next) for (const { at, level } of this.going.splice(0)) next(level, at);
  }

  private pass(bit: boolean, now: number): void {
    const from = Math.max(now, this.rose + this.count * PASSES.after, this.sent + PASSES.apart);
    const to = (this.sent = from + (bit ? PASSES.one : PASSES.zero));
    if (this.next) {
      this.next(1, from);
      this.next(0, to);
    } else this.going.push({ at: from, level: 1 }, { at: to, level: 0 });
  }

  /** Low for long enough: each LED that got all its 24 bits shows them. */
  private show(): void {
    if (!this.bits) return;
    const { colors, coming } = this;
    let changed = false;
    const sums = [0, 0];
    for (let i = 0; i < this.count * 3; i += 3) {
      if (this.bits >= (i + 3) * 8)
        for (const [to, from] of [
          [i, i + 1],
          [i + 1, i],
          [i + 2, i + 2],
        ]) {
          if (colors[to] === coming[from]) continue;
          colors[to] = coming[from];
          changed = true;
        }
      sums[0] += colors[i];
      sums[1] += colors[i + 1] + colors[i + 2];
    }
    this.told = true;
    this.bits = 0;
    coming.fill(0);
    if (!changed) return;
    this.seq++;
    [this.reds, this.others] = sums.map((sum) => sum / 255);
  }

  /** The current they take between them, amps. */
  get amps(): number {
    const [red, others] = this.dim;
    return this.count * IDLE + (this.reds * red + this.others * others) * FULL;
  }

  /** Carries it on to `now`. */
  run(now: number): void {
    if (!this.level && now - this.fell >= LATCH - HAIR) this.show();
    while (this.going.length && this.going[0].at <= now + HAIR) this.out = this.going.shift()!.level;
  }

  /** When it next does something by itself. */
  get due(): number {
    const shows = this.bits && !this.level ? this.fell + LATCH : Infinity;
    return Math.min(shows, this.going[0]?.at ?? Infinity);
  }

  /** How bright its reds are, and its greens and blues, of what they'd be with enough volts. */
  get dim(): readonly [red: number, others: number] {
    const others = Math.min(1, Math.max(0, (this.volts - GONE) / (MADE_FOR.least - GONE)));
    return [Math.min(1, 0.6 + others), others];
  }

  says(): string {
    if (!this.told) return 'Dark, waiting for colours';
    let lit = 0;
    for (let i = 0; i < this.count * 3; i += 3) if (this.colors[i] | this.colors[i + 1] | this.colors[i + 2]) lit++;
    return lit ? `${lit} of ${this.count} lit, taking ${Math.round(this.amps * 1000)} mA` : 'All dark';
  }
  trouble(): { message: string } | null {
    const { least } = MADE_FOR;
    if (this.volts >= least) return null;
    return {
      message: `Supply low: ${this.volts.toFixed(1)} V, made for 5 V. Under ${least} V its greens and blues are dim.`,
    };
  }
}

const model = (count: number): ChipModel => ({
  family: 'HC',
  vcc: VCC,
  gnd: GND,
  minVcc: 2.7,
  maxVcc: MADE_FOR.most,
  inputs: [DIN],
  outputs: [DOUT],
  joins: [[VCC, GND]],
  clocked: true,
  reads: { mode: 'wire', clock: DIN, data: DIN, select: 0 },
  taps: true,
  init: () => ({ module: new Pixels(count) }),
  eval(io, s) {
    const p = s.module as Pixels;
    wired(io, p);
    p.volts = io.vcc;
    if (!io.handed) p.follow(io.get(DIN), io.now);
    p.run(io.now);
    io.set(DOUT, p.out);
    io.join!(0, p.amps / io.vcc);
    s.wake = p.due;
  },
  word(io, s, level, _channel, _bits, at) {
    const p = s.module as Pixels;
    wired(io, p);
    p.tell(level, at);
    s.wake = p.due;
  },
});

/** Where what it sends on goes, which an edit can change. */
function wired(io: ChipIO, p: Pixels): void {
  const link = io.links?.find((l) => l.data === DOUT);
  if (link !== p.link) {
    p.link = link;
    p.joined(link ? (level, at) => link.deliver(level, 0, 1, at) : null);
  }
  p.heard = !!io.connected?.(DOUT);
}

export const PIXEL_STICK_MODEL = model(8);
export const PIXEL_RING_MODEL = model(16);
export const PIXEL_PANEL_MODEL = model(64);
export const PIXEL_STRIP_MODEL = model(30);
