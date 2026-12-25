// The 16 × 2 character LCD with a PCF8574 on a small board behind it, so it takes four wires: GND, VCC, SDA, SCL.
//
// A PCF8574 is eight pins on I2C, no more: each byte written to it sets them all, and reading gives how they stand.
// The board wires them to the LCD, and a library does the LCD's own 4-bit transfers through them:
//   P0 RS, P1 R/W, P2 E, P3 the backlight's transistor, P4–P7 the LCD's D4–D7.
// Its outputs only pull up weakly, so one written high can be read as an input: that's how the busy flag is read.
// At power-on they're all high, which is why the backlight comes on before any program has run.

import { i2cModel, I2cTarget, type I2cModule } from '../i2c';
import { lcdLines, lcdReading, powerUp, type LcdReading, type LcdState } from '../lcd';
import { Around } from './around';

const RS = 1;
const RW = 2;
const E = 4;
const BACKLIGHT = 8;
/** The cursor's blink, which nothing on the bus says to redraw. */
const BLINK = 0.4096;
/** Which blink it is at a moment. Right at the start of one, dividing can come out a hair short of it. */
const blinkAt = (time: number): number => Math.floor(time / BLINK + 1e-9);
/** What the backlight takes off the supply before it lights, volts, and the resistor behind it. */
const LIGHT = { volts: 2.2, ohms: 100, full: 0.012 };

export class Lcd1602I2c implements I2cModule {
  readonly port = new I2cTarget(this);
  readonly around = new Around('lcd-1602-i2c');
  private lcd: LcdState | null = null;
  /** What was last written to its pins. */
  private pins = 0xff;
  private vcc = 5;
  /** The blue knob on its back, 0–1: how far V0 is turned down from VCC. */
  private contrast = 0;
  private now = 0;
  /** Counts what could have changed the screen. */
  seq = 0;

  /** The power's on, or something round it has changed. */
  at(now: number, vcc: number, contrast: number): void {
    const blinks = this.lcd?.display && this.lcd.blink && blinkAt(now) !== blinkAt(this.now);
    if (!this.lcd || blinks || vcc !== this.vcc || contrast !== this.contrast) this.seq++;
    this.lcd ??= powerUp(now);
    this.vcc = vcc;
    this.contrast = contrast;
    this.now = Math.max(now, this.now);
  }

  hears(address: number): boolean {
    return address === 0x27;
  }

  write(byte: number, now: number): boolean {
    this.now = now;
    const fell = !!(this.pins & E) && !(byte & E);
    // As E falls the LCD takes what was there: RS and R/W have to have been set before.
    const before = this.pins;
    this.pins = byte;
    if (fell) this.lines(before, true);
    this.seq++;
    return true;
  }

  read(now: number): number {
    this.now = now;
    const driven = this.lines(this.pins, false);
    // A pin written low stays low whoever pulls at it.
    return driven === null ? this.pins : this.pins & (0x0f | driven);
  }

  /** The LCD with its lines as `pins` has them; what it puts on them, if anything. */
  private lines(pins: number, fell: boolean): number | null {
    // D0–D3 aren't wired to anything, and pull themselves high.
    const lines = { rs: pins & RS ? 1 : 0, rw: pins & RW ? 1 : 0, e: !fell && pins & E ? 1 : 0, data: pins | 0x0f };
    return this.lcd && lcdLines(this.lcd, lines, fell, this.now);
  }

  /** How brightly its backlight shines, 0–1. */
  get glow(): number {
    const amps = this.pins & BACKLIGHT ? Math.max(0, this.vcc - LIGHT.volts) / LIGHT.ohms : 0;
    return Math.min(1, (amps / LIGHT.full) ** 0.55);
  }

  reading(): LcdReading {
    return lcdReading(this.lcd!, this.vcc * this.contrast, this.now);
  }

  says(): string {
    const { lcd } = this;
    if (!lcd?.configured) return 'Waiting for a program to set it up';
    const { contrast } = this.reading();
    if (contrast < 0.05) return 'Its contrast is too low to read';
    return lcd.display ? 'On' : 'Switched off by the program';
  }
}

export const LCD1602_I2C_MODEL = i2cModel({
  gnd: 1,
  vcc: 2,
  sda: 3,
  scl: 4,
  minVcc: 2.7,
  make: () => new Lcd1602I2c(),
  clocked: true,
  eval(io, module, s) {
    const lcd = module as Lcd1602I2c;
    lcd.at(io.now, io.vcc, lcd.around.of(io).contrast / 100);
    s.wake = (blinkAt(io.now) + 1) * BLINK;
  },
});
