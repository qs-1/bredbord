// Four digits with a colon between them on a board with a TM1637, on its pins CLK, DIO, VCC and GND.
//
// Its two wires look like I2C and aren't: no address, and the lowest bit first. DIO going down while CLK is high
// starts a message and going up ends it; in between, a bit is read each time CLK goes up. After eight the chip holds
// DIO low for one more tick, to say it got them. Both wires are pulled up by resistors on the board.

import type { ChipModel, Drive } from '../chips';
import type { ModuleState } from './index';

const [CLK, DIO, VCC, GND] = [1, 2, 3, 4];

/** How much of the time its digits are lit at each brightness, in sixteenths. */
const DUTY = [1, 2, 4, 10, 11, 12, 13, 14];
/** An average current through one bar at its brightest, what the chip takes with some lit, and with none, amps. */
const BAR = 2.6e-3;
const IDLE = 2e-3;
const ASLEEP = 1e-4;
/** Where its LEDs begin to dim, and go out, volts. */
const BRIGHT = 4;
const GONE = 2;
/** The bars A to G of each figure and letter it can say on its card, in bits 0 to 6. */
const FIGURES = new Map(
  [
    ...[0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f].map((bars, i) => [bars, String(i)] as const),
    // A letter, and its bars after it.
    ...'A77 b7C C39 c58 d5E E79 F71 G3D H76 h74 J1E L38 n54 o5C P73 q67 r50 t78 U3E u1C y6E _08'
      .split(' ')
      .map(([letter, ...bars]) => [Number.parseInt(bars.join(''), 16), letter] as const),
    [0x40, '−'] as const,
    [0x63, '°'] as const,
    [0, ' '] as const,
  ].map(([bars, figure]) => [bars, figure]),
);
/** The dot of the second digit lights the colon, and the others go nowhere. */
const POINT = 0x80;

export class Tm1637 implements ModuleState {
  /** The bars of each digit, A in bit 0; it has room for six and this board has four. */
  readonly digits = new Uint8Array(6);
  private lit = false;
  private brightness = 0;
  /** It takes a message: since it began, how many bits of this byte are in, and how many bytes came before. */
  private taking = false;
  private bits = 0;
  private byte = 0;
  private bytes = 0;
  private answering = false;
  /** Where the next byte for the digits goes, and whether the one after it goes to the next. */
  private at = 0;
  private moves = true;
  private command = 0;
  private volts = 5;

  /** The bars as they show, how bright, 0 to 1, and how often either has changed. */
  readonly shown = new Uint8Array(4);
  level = 0;
  seq = 0;
  /** What it takes, amps. */
  amps = ASLEEP;

  /** What it does with DIO once its two wires have gone to these. */
  pins(clk: number, dio: number, was: { clk: number; dio: number }): Drive {
    if (clk && was.clk && dio !== was.dio) {
      // The start of a message, or its end.
      this.taking = !dio;
      this.bits = this.byte = this.bytes = 0;
      this.answering = false;
    } else if (this.taking && clk && !was.clk) {
      if (this.bits < 8) this.byte |= dio << this.bits;
      this.bits++;
    } else if (this.taking && !clk && was.clk) {
      if (this.answering) {
        this.answering = false;
        this.bits = this.byte = 0;
      } else if (this.bits === 8) {
        this.answering = true;
        this.take(this.byte);
      }
    }
    return this.answering ? 0 : null;
  }

  private take(byte: number): void {
    if (this.bytes++ === 0) {
      this.command = byte >> 6;
      if (this.command === 1) this.moves = !(byte & 4);
      else if (this.command === 3) this.at = byte & 7;
      else if (this.command === 2) {
        this.lit = !!(byte & 8);
        this.brightness = byte & 7;
      }
    } else if (this.command === 3) {
      if (this.at < 6) this.digits[this.at] = byte;
      if (this.moves) this.at = (this.at + 1) & 7;
    }
    this.show();
  }

  supplied(volts: number): void {
    // Steps too small to see.
    const to = Math.round(volts * 20) / 20;
    if (to === this.volts) return;
    this.volts = to;
    this.show();
  }

  /** Works out what shows, and so what it takes. */
  private show(): void {
    let [changed, lit] = [false, 0];
    for (let i = 0; i < 4; i++) {
      const bars = this.lit ? this.digits[i] & (i === 1 ? 0xff : ~POINT) : 0;
      if (this.shown[i] !== bars) [this.shown[i], changed] = [bars, true];
      for (let b = bars; b; b &= b - 1) lit++;
    }
    const share = (DUTY[this.brightness] / 14) * Math.min(1, Math.max(0, (this.volts - GONE) / (BRIGHT - GONE)));
    const level = Math.sqrt(share);
    if (level !== this.level && lit) changed = true;
    this.level = level;
    if (changed) this.seq++;
    this.amps = this.lit ? IDLE + lit * BAR * share : ASLEEP;
  }

  says(): string {
    if (!this.lit) return 'Off till a program turns it on';
    const figures = [...this.shown].map((bars) => FIGURES.get(bars & ~POINT));
    if (figures.includes(undefined) || !this.shown.some((bars) => bars)) return `Brightness ${this.brightness} of 7`;
    return `Showing ${figures.slice(0, 2).join('')}${this.shown[1] & POINT ? ':' : ''}${figures.slice(2).join('')}`;
  }
}

export const TM1637_MODEL: ChipModel = {
  family: 'HC',
  vcc: VCC,
  gnd: GND,
  minVcc: 2.7,
  maxVcc: 5.5,
  inputs: [CLK, DIO],
  outputs: [DIO],
  bias: [CLK, DIO].map((pin) => ({ pin, volts: (vcc: number) => vcc, g: 1 / 10e3 })),
  joins: [[VCC, GND]],
  init: () => ({ module: new Tm1637() }),
  eval(io, s) {
    const m = s.module as Tm1637;
    const [clk, dio] = [io.get(CLK), io.get(DIO)];
    m.supplied(io.vcc);
    const was = (pin: number, now: number): number => (io.rose(pin) ? 0 : io.fell(pin) ? 1 : now);
    io.set(DIO, m.pins(clk, dio, { clk: was(CLK, clk), dio: was(DIO, dio) }));
    io.join!(0, m.amps / io.vcc);
  },
};
