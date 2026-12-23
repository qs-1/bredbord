// An 8 × 8 matrix of red LEDs on a board with a MAX7219, on its pins DOUT, VCC, GND, DIN, CS and CLK.
//
// DIN is read each time CLK goes up, into a register of 16 bits, and when CS goes up what's in it is taken: an address
// and a value. What falls out of the far end of the register comes out of DOUT as CLK goes down, so with DOUT on the
// DIN of another, two words sent before CS goes up are one for each. The chip lights a row at a time, going round them
// all 800 times a second; here a row is as bright as that makes it look.
//
// It isn't handed whole bytes: a Pico's program for one of these often has its SPI change DIN just as CLK goes up,
// which works, as what's taken is what DIN was at till then. Only the wires themselves say so.

import type { ChipModel } from '../chips';
import type { ModuleState } from './index';

const [DOUT, VCC, GND, DIN, CS, CLK] = [1, 2, 3, 4, 5, 6];

/** Its registers past the rows' own, 1 to 8, by the datasheet's names. */
const REG = { decode: 9, intensity: 10, scanLimit: 11, shutdown: 12, displayTest: 15 };
/** The figures 0 to 9, then −, E, H, L, P and a blank, as its decoder shows them: the bars A to G in bits 6 to 0. */
const CODE_B = [0x7e, 0x30, 0x6d, 0x79, 0x33, 0x5b, 0x5f, 0x70, 0x7f, 0x7b, 0x01, 0x4f, 0x37, 0x0e, 0x67, 0x00];

/** What goes through an LED while its row is lit, amps, which the resistor on the board sets; what the chip needs. */
const PEAK = 0.04;
const IDLE = 0.008;
const ASLEEP = 1.5e-4;
/** What it's made for, volts, and where its LEDs go out. */
const LEAST = 4;
const GONE = 2.4;
/** An average current through an LED that looks as bright as it gets, amps. */
const FULL = 0.005;

export class Max7219 implements ModuleState {
  /** As its registers have it: a row a byte, the top row first, bit 7 at the left. */
  private readonly digits = new Uint8Array(8);
  private decode = 0;
  private intensity = 0;
  private scanLimit = 0;
  private awake = false;
  private test = false;
  private shift = 0;
  private clock = 0;
  private select = 0;
  /** What DOUT is at: the bit that's about to fall out, since CLK last went down. */
  out: 0 | 1 = 0;
  volts = 5;

  /** The rows as they show, a byte each like `digits`, how bright, 0 to 1, and how often either has changed. */
  readonly rows = new Uint8Array(8);
  level = 0;
  seq = 0;
  /** What it takes, amps. */
  amps = ASLEEP;

  /** A bit in at DIN, as CLK goes up. */
  private bit(data: number): void {
    this.shift = ((this.shift << 1) | data) & 0xffff;
  }

  pins(din: number, cs: number, clk: number): void {
    if (clk !== this.clock) {
      this.clock = clk;
      if (clk) this.bit(din);
      else this.out = (this.shift >> 15) as 0 | 1;
    }
    if (cs === this.select) return;
    this.select = cs;
    if (cs) this.take((this.shift >> 8) & 15, this.shift & 255);
  }

  private take(address: number, value: number): void {
    if (address >= 1 && address <= 8) this.digits[address - 1] = value;
    else if (address === REG.decode) this.decode = value;
    else if (address === REG.intensity) this.intensity = value & 15;
    else if (address === REG.scanLimit) this.scanLimit = value & 7;
    else if (address === REG.shutdown) this.awake = !!(value & 1);
    else if (address === REG.displayTest) this.test = !!(value & 1);
    else return;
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
    const { rows, digits, decode, test } = this;
    const last = test ? 7 : this.scanLimit;
    let [changed, lit] = [false, 0];
    for (let i = 0; i < 8; i++) {
      const digit = digits[i];
      let row = i > last ? 0 : (decode >> i) & 1 ? (digit & 0x80) | CODE_B[digit & 15] : digit;
      if (test) row = 255;
      else if (!this.awake) row = 0;
      if (rows[i] !== row) [rows[i], changed] = [row, true];
      for (let b = row; b; b &= b - 1) lit++;
    }
    // On for its share of each round of the rows, and for as much of that as its brightness says.
    const volts = Math.min(1, Math.max(0, (this.volts - GONE) / (LEAST - GONE)));
    const each = ((PEAK * volts) / (last + 1)) * ((2 * (test ? 15 : this.intensity) + 1) / 32);
    const level = Math.min(1, Math.sqrt(each / FULL));
    if (level !== this.level && lit) changed = true;
    this.level = level;
    if (changed) this.seq++;
    this.amps = (test || this.awake ? IDLE : ASLEEP) + lit * each;
  }

  says(): string {
    if (this.test) return 'Testing: every LED is on';
    if (!this.awake) return 'Shut down till a program wakes it';
    return `Brightness ${this.intensity} of 15${this.scanLimit < 7 ? `, ${this.scanLimit + 1} of 8 rows` : ''}`;
  }
  trouble(): { message: string } | null {
    if (this.volts >= LEAST - 0.05) return null;
    return { message: `Supply low: ${this.volts.toFixed(1)} V, made for 5 V. Its LEDs are dim under ${LEAST} V.` };
  }
}

export const MAX7219_MODEL: ChipModel = {
  family: 'HC',
  vcc: VCC,
  gnd: GND,
  minVcc: 2.7,
  maxVcc: 5.5,
  inputs: [DIN, CS, CLK],
  outputs: [DOUT],
  joins: [[VCC, GND]],
  init: () => ({ module: new Max7219() }),
  eval(io, s) {
    const m = s.module as Max7219;
    m.supplied(io.vcc);
    m.pins(io.rose(DIN) ? 0 : io.fell(DIN) ? 1 : io.get(DIN), io.get(CS), io.get(CLK));
    io.set(DOUT, m.out);
    io.join!(0, m.amps / io.vcc);
  },
};
