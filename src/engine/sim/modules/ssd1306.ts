// A 0.96" OLED module: 128 × 64 dots and an SSD1306 controller on I2C, on pins GND, VCC, SCL, SDA.
//
// Every transfer opens with a control byte: its D/C bit says whether commands or picture bytes follow, its Co
// bit whether that's for one byte or for all the rest. Picture bytes land in the controller's memory as eight
// dots down a column, and its address counter goes on by the mode it's in. As on the real module, nothing
// lights until the display is on and its charge pump, which makes the panel's 7.5 V, has been switched on.

import { i2cModel, I2cTarget, type I2cModule } from '../i2c';

export const OLED_W = 128;
export const OLED_H = 64;
const PAGES = OLED_H / 8;

/** How many bytes follow each command that takes any. */
const ARGS: Readonly<Record<number, number>> = {
  0x20: 1,
  0x21: 2,
  0x22: 2,
  0x26: 6,
  0x27: 6,
  0x29: 5,
  0x2a: 5,
  0x81: 1,
  0x8d: 1,
  0xa3: 2,
  0xa8: 1,
  0xd3: 1,
  0xd5: 1,
  0xd9: 1,
  0xda: 1,
  0xdb: 1,
};

const enum Mode {
  Horizontal,
  Vertical,
  Page,
}

/** What its memory holds at power-on: anything. The same anything each time, so a circuit looks the same twice. */
function noise(): Uint8Array {
  let x = 0x2f6e2b1;
  return Uint8Array.from({ length: OLED_W * PAGES }, () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return x & 0xff;
  });
}

export class Ssd1306 implements I2cModule {
  readonly port = new I2cTarget(this);
  readonly ram = noise();
  on = false;
  pump = false;
  /** Every dot lit, whatever the memory holds. */
  private all = false;
  private inverted = false;
  contrast = 0x7f;
  private mode: Mode = Mode.Page;
  private col = 0;
  private page = 0;
  private cols: [number, number] = [0, OLED_W - 1];
  private pages: [number, number] = [0, PAGES - 1];
  private startLine = 0;
  private offset = 0;
  private lines = OLED_H;
  private mirrored = false;
  private upsideDown = false;
  private cmd = 0;
  private args: number[] = [];
  /** What the bytes coming in are: a control byte, or what the last one said. */
  private expects: 'control' | 'command' | 'data' = 'control';
  private once = false;
  /** Counts changes to what's shown. */
  seq = 0;

  hears(address: number): boolean {
    return address === 0x3c;
  }

  begin(): void {
    this.expects = 'control';
  }

  write(byte: number): boolean {
    if (this.expects === 'control') {
      this.once = !!(byte & 0x80);
      this.expects = byte & 0x40 ? 'data' : 'command';
      return true;
    }
    if (this.expects === 'data') this.dots(byte);
    else this.command(byte);
    if (this.once) this.expects = 'control';
    return true;
  }

  /** Its status: bit 6 is set while the display is off. */
  read(): number {
    return this.on ? 0 : 0x40;
  }

  private dots(byte: number): void {
    this.ram[this.page * OLED_W + this.col] = byte;
    this.seq++;
    const { cols, pages } = this;
    if (this.mode === Mode.Page) {
      this.col = (this.col + 1) % OLED_W;
    } else if (this.mode === Mode.Horizontal) {
      if (this.col++ < cols[1]) return;
      this.col = cols[0];
      this.page = this.page === pages[1] ? pages[0] : (this.page + 1) % PAGES;
    } else {
      if (this.page++ < pages[1]) return;
      this.page = pages[0];
      this.col = this.col === cols[1] ? cols[0] : (this.col + 1) % OLED_W;
    }
  }

  private command(byte: number): void {
    if (this.args.length < (ARGS[this.cmd] ?? 0)) {
      this.args.push(byte);
      if (this.args.length === ARGS[this.cmd]) this.act(this.cmd, this.args);
      return;
    }
    this.cmd = byte;
    this.args = [];
    if (!ARGS[byte]) this.act(byte, []);
  }

  private act(c: number, [a = 0, b = 0]: readonly number[]): void {
    this.seq++;
    if (c < 0x10) {
      if (this.mode === Mode.Page) this.col = (this.col & 0x70) | c;
    } else if (c < 0x20) {
      if (this.mode === Mode.Page) this.col = (this.col & 0x0f) | ((c & 7) << 4);
    } else if (c >= 0x40 && c < 0x80) this.startLine = c & 0x3f;
    else if (c >= 0xb0 && c < 0xb8) {
      if (this.mode === Mode.Page) this.page = c & 7;
    } else
      switch (c) {
        case 0x20:
          this.mode = (a & 3) === 3 ? this.mode : ((a & 3) as Mode);
          break;
        case 0x21:
          this.cols = [a & 0x7f, b & 0x7f];
          this.col = a & 0x7f;
          break;
        case 0x22:
          this.pages = [a & 7, b & 7];
          this.page = a & 7;
          break;
        case 0x81:
          this.contrast = a;
          break;
        case 0x8d:
          this.pump = !!(a & 4);
          break;
        case 0xa0:
        case 0xa1:
          this.mirrored = c === 0xa1;
          break;
        case 0xa4:
        case 0xa5:
          this.all = c === 0xa5;
          break;
        case 0xa6:
        case 0xa7:
          this.inverted = c === 0xa7;
          break;
        case 0xa8:
          this.lines = Math.max(16, (a & 0x3f) + 1);
          break;
        case 0xae:
        case 0xaf:
          this.on = c === 0xaf;
          break;
        case 0xc0:
        case 0xc8:
          this.upsideDown = c === 0xc8;
          break;
        case 0xd3:
          this.offset = a & 0x3f;
          break;
      }
  }

  /** Whether the dot at column x, row y of the panel, as it's looked at with the pins at the top, is lit. */
  lit(x: number, y: number): boolean {
    // The module's panel is wired with its columns and rows both back to front, which is why libraries send A1 and C8.
    const seg = this.mirrored ? x : OLED_W - 1 - x;
    const com = this.upsideDown ? y : OLED_H - 1 - y;
    const row = (com - this.offset + OLED_H) % OLED_H;
    if (row >= this.lines) return false;
    if (this.all) return true;
    const line = (row + this.startLine) % OLED_H;
    const bit = (this.ram[(line >> 3) * OLED_W + seg] >> (line & 7)) & 1;
    return (bit === 1) !== this.inverted;
  }

  says(): string {
    if (!this.on) return 'Waiting for a program to switch it on';
    return this.pump ? 'On' : 'Its charge pump is off, so nothing lights';
  }

  /** How brightly its dots light, 0–1: 0 while it's off. */
  get glow(): number {
    return this.on && this.pump ? 0.35 + (0.65 * this.contrast) / 255 : 0;
  }
}

export const SSD1306_MODEL = i2cModel({ gnd: 1, vcc: 2, scl: 3, sda: 4, minVcc: 3, make: () => new Ssd1306() });
