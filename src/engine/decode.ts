// What the signals on probed wires say: I2C, SPI, serial and addressable LEDs, read off the edges the way a logic
// analyser does, whatever put them there. Each reader is fed a wire's changes as they come, and keeps what it has
// read as pieces with their times, so a long recording is only gone through once.

import type { Connectivity } from './netlist';
import type { CircuitDoc, HoleRef } from './circuit';
import { PARTS } from './parts';
import { LOGIC_HIGH, LOGIC_LOW } from './sim/chips';

/** What a wire is for. */
export type Role = 'sda' | 'scl' | 'serial' | 'mosi' | 'miso' | 'sck' | 'cs' | 'pixels';

/** Something read off a wire. */
export interface Piece {
  from: number;
  to: number;
  text: string;
  /** `address` starts a message, `mark` is a signal with no data in it, `bad` went wrong. */
  kind: 'address' | 'data' | 'mark' | 'bad';
  /** Longer words for it, where there's room. */
  long?: string;
  /** A character: neighbours that are too narrow to read by themselves are shown as one piece of text. */
  char?: boolean;
}

/** Most pieces kept; older ones go first. */
const KEPT = 20_000;

export const hexByte = (v: number): string => v.toString(16).toUpperCase().padStart(2, '0');

abstract class Reader {
  readonly pieces: Piece[] = [];
  protected add(piece: Piece): void {
    this.pieces.push(piece);
    if (this.pieces.length > KEPT) this.pieces.splice(0, KEPT / 2);
  }
  /** A wire went high or low. */
  abstract edge(role: Role, level: 0 | 1, t: number): void;
  /** Nothing has changed up to `t`. */
  settle(_t: number): void {}
}

/** I2C: a START, an address and a direction, bytes each with an answer, a STOP. */
class I2cReader extends Reader {
  private sda = 1;
  private scl = 1;
  private on = false;
  private first = false;
  private bits = 0;
  private acc = 0;
  private since = 0;

  edge(role: Role, level: 0 | 1, t: number): void {
    if (role === 'sda') {
      if (level === this.sda) return;
      this.sda = level;
      if (!this.scl) return;
      // Data changing while the clock is high starts or stops a message.
      if (level && this.on) this.add({ from: t, to: t, text: 'P', kind: 'mark', long: 'Stop' });
      if (!level) this.add({ from: t, to: t, text: 'S', kind: 'mark', long: this.on ? 'Start again' : 'Start' });
      this.on = !level;
      this.first = true;
      this.bits = this.acc = 0;
      return;
    }
    if (level === this.scl) return;
    this.scl = level;
    if (!this.on) return;
    if (!level) {
      if (this.bits !== 9) return;
      const byte = this.acc >> 1;
      const answered = !(this.acc & 1);
      const { since: from } = this;
      if (this.first) {
        const [to, way] = [hexByte(byte >> 1), byte & 1 ? 'read' : 'write'];
        this.add({
          from,
          to: t,
          text: `${to} ${byte & 1 ? 'R' : 'W'}`,
          kind: answered ? 'address' : 'bad',
          long: answered ? `0x${to} ${way}` : `0x${to} ${way}, no answer`,
        });
      }
      // The last byte read isn't answered, on purpose, so that's not said.
      else this.add({ from, to: t, text: hexByte(byte), kind: 'data' });
      this.first = false;
      this.bits = this.acc = 0;
      return;
    }
    if (!this.bits) this.since = t;
    this.acc = (this.acc << 1) | this.sda;
    this.bits++;
  }
}

/** SPI: a bit at each rise of the clock, most significant first, while the select is low if it's known. */
class SpiReader extends Reader {
  private data = 0;
  private clock = 0;
  private selected = true;
  private bits = 0;
  private acc = 0;
  private since = 0;
  private last = 0;
  private period = Infinity;

  edge(role: Role, level: 0 | 1, t: number): void {
    if (role === 'cs') {
      this.selected = !level;
      this.bits = this.acc = 0;
      return;
    }
    if (role !== 'sck') {
      this.data = level;
      return;
    }
    if (level === this.clock) return;
    this.clock = level;
    if (!level || !this.selected) return;
    const gap = t - this.last;
    // A long rest in the middle of a byte: it was the end of something else.
    if (this.bits && gap > 20 * this.period) this.bits = this.acc = 0;
    else if (this.bits) this.period = gap;
    this.last = t;
    if (!this.bits) this.since = t;
    this.acc = (this.acc << 1) | this.data;
    if (++this.bits < 8) return;
    this.add({
      from: this.since,
      to: t + (this.period < 1 ? this.period / 2 : 0),
      text: hexByte(this.acc),
      kind: 'data',
    });
    this.bits = this.acc = 0;
  }
}

const RATES = [
  300, 600, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 31250, 38400, 57600, 74880, 115200, 230400, 250000, 460800,
  500000, 921600, 1000000, 2000000,
];
/** How many short stretches settle the speed. */
const ENOUGH = 12;

/** Serial, 8 bits and no parity: the speed is worked out from the shortest pulses. */
class SerialReader extends Reader {
  /** Bits a second; 0 until it's known. */
  baud = 0;
  private level = 1;
  private at = -Infinity;
  private widths: number[] = [];
  /** Edges since the start, till the speed is known. */
  private held: [0 | 1, number][] = [];
  private start = NaN;
  private bits = 0;
  private acc = 0;

  edge(_role: Role, level: 0 | 1, t: number): void {
    if (level === this.level) return;
    this.learn(t);
    if (!this.baud) {
      this.held.push([level, t]);
      this.level = level;
      return;
    }
    this.sample(t);
    this.level = level;
    if (!level && Number.isNaN(this.start)) {
      this.start = t;
      this.bits = this.acc = 0;
    }
  }

  settle(t: number): void {
    if (this.baud) return this.sample(t);
    // A few characters and then silence are enough to go by.
    if (this.held.length > 3 && t - this.at > 0.02) this.decide();
  }

  private learn(t: number): void {
    const width = t - this.at;
    this.at = t;
    if (this.baud && !(width < 0.7 / this.baud) && this.widths.length >= ENOUGH) return;
    if (width < 0.02) this.widths.push(width);
    // Faster than it was taken for: what's been read so far was read wrong.
    if (this.baud && width < 0.7 / this.baud) {
      this.pieces.length = 0;
      this.start = NaN;
      this.widths = [width];
    }
    if (this.widths.length >= ENOUGH) this.decide();
  }

  private decide(): void {
    const shortest = Math.min(...this.widths);
    const rate = 1 / shortest;
    const near = RATES.reduce((best, r) => (Math.abs(Math.log(r / rate)) < Math.abs(Math.log(best / rate)) ? r : best));
    // A rate nobody uses is taken as it is.
    this.baud = Math.abs(near / rate - 1) < 0.08 ? near : rate;
    const { held } = this;
    this.held = [];
    this.level = 1;
    for (const [level, t] of held) {
      this.sample(t);
      this.level = level;
      if (!level && Number.isNaN(this.start)) {
        this.start = t;
        this.bits = this.acc = 0;
      }
    }
  }

  /** Reads the bits whose middle comes before `t`, the wire having been where it is till then. */
  private sample(t: number): void {
    const bit = 1 / this.baud;
    while (!Number.isNaN(this.start)) {
      const middle = this.start + (this.bits + 0.5) * bit;
      if (middle >= t) return;
      if (this.bits === 0 && this.level) this.start = NaN;
      else if (this.bits === 9) {
        const ok = this.level === 1;
        const c = this.acc;
        const shown = c >= 0x21 && c < 0x7f ? String.fromCharCode(c) : (NAMED[c] ?? hexByte(c));
        this.add({
          from: this.start,
          to: middle + bit / 2,
          text: ok ? shown : '?',
          kind: ok ? 'data' : 'bad',
          long: ok ? undefined : 'No stop bit',
          char: ok && c >= 0x20 && c < 0x7f,
        });
        this.start = NaN;
      } else {
        if (this.bits) this.acc |= this.level << (this.bits - 1);
        this.bits++;
      }
    }
  }
}
const NAMED: Readonly<Record<number, string>> = { 0x20: '␣', 0x0d: '\\r', 0x0a: '\\n', 0x09: '\\t' };

/** WS2812 LEDs: 24 bits to each, green, red and blue; a long high is a 1, and a long low starts over. */
class PixelReader extends Reader {
  private rose = NaN;
  private fell = NaN;
  private bits = 0;
  private acc = 0;
  private since = 0;
  private n = 0;

  edge(_role: Role, level: 0 | 1, t: number): void {
    if (level) {
      if (!(t - this.fell < 50e-6)) this.bits = this.acc = this.n = 0;
      if (!this.bits) this.since = t;
      this.rose = t;
      return;
    }
    if (Number.isNaN(this.rose)) return;
    this.acc = ((this.acc << 1) | (t - this.rose > 0.55e-6 ? 1 : 0)) >>> 0;
    this.fell = t;
    if (++this.bits < 24) return;
    const [g, r, b] = [this.acc >>> 16, (this.acc >>> 8) & 255, this.acc & 255];
    const text = `#${hexByte(r)}${hexByte(g)}${hexByte(b)}`;
    this.add({ from: this.since, to: t, text, kind: 'data', long: `LED ${++this.n}: ${text}` });
    this.bits = this.acc = 0;
  }
}

/** The wires each kind of reader goes by, the one it shows its pieces on first. */
export const READS: Partial<Record<Role, { with: Role[]; also: Role[]; make: () => Reader }>> = {
  sda: { with: ['scl'], also: [], make: () => new I2cReader() },
  mosi: { with: ['sck'], also: ['cs'], make: () => new SpiReader() },
  miso: { with: ['sck'], also: ['cs'], make: () => new SpiReader() },
  serial: { with: [], also: [], make: () => new SerialReader() },
  pixels: { with: [], also: [], make: () => new PixelReader() },
};

export interface Recording {
  readonly t: readonly number[];
  readonly v: readonly number[];
}

/** Reads recordings of a few wires together, going on from where it was each time. */
export class Decoder {
  private readonly reader: Reader;
  private done = -Infinity;
  private readonly levels = new Map<Role, 0 | 1>();

  constructor(readonly role: Role) {
    this.reader = READS[role]!.make();
  }

  get pieces(): readonly Piece[] {
    return this.reader.pieces;
  }
  /** The speed of a serial line, worked out from it; 0 if it's not known, or not serial. */
  get baud(): number {
    return this.reader instanceof SerialReader ? Math.round(this.reader.baud) : 0;
  }

  /** Takes what's new in the recordings, up to `now`. */
  update(wires: readonly (readonly [Role, Recording])[], now: number): void {
    const at = wires.map(([, { t }]) => after(t, this.done));
    for (;;) {
      // The next change on any of them. At the same moment a clock falls first and rises last, as it's meant.
      let [next, when] = [-1, Infinity];
      wires.forEach(([role, { t, v }], i) => {
        const time = t[at[i]];
        if (time === undefined || time > when) return;
        const clock = role === 'scl' || role === 'sck';
        if (time < when || (clock && v[at[i]] <= LOGIC_LOW)) [next, when] = [i, time];
        else if (next >= 0 && !clock && (wires[next][0] === 'scl' || wires[next][0] === 'sck')) {
          if (wires[next][1].v[at[next]] > LOGIC_LOW) next = i;
        }
      });
      if (next < 0) break;
      const [role, { v }] = wires[next];
      const volts = v[at[next]++];
      const level = volts >= LOGIC_HIGH ? 1 : volts <= LOGIC_LOW ? 0 : (this.levels.get(role) ?? 1);
      this.done = when;
      if (this.levels.get(role) === level) continue;
      const known = this.levels.has(role);
      this.levels.set(role, level);
      // Where a wire is to begin with isn't a change, unless it isn't at rest there.
      if (known || !level || role === 'cs' || role === 'mosi' || role === 'miso') this.reader.edge(role, level, when);
    }
    this.reader.settle(now);
  }
}

/** The first index in ascending `t` past time `x`. */
function after(t: readonly number[], x: number): number {
  let [lo, hi] = [0, t.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** What the pins of parts say a wire is for, by the part and the name of the pin. */
const NAMES: readonly [RegExp, RegExp, Role][] = [
  // A TFT's pins are named as on I2C, though it's on SPI.
  [/^tft/, /^SCL$/, 'sck'],
  [/^tft/, /^SDA$/, 'mosi'],
  [/ws2812|neopixel/, /^(DIN|DI|DOUT|DO|IN)$/, 'pixels'],
  // An Uno's are only its A4 and A5 again, which may be anything.
  [/^(?!uno$)/, /^SDA$/, 'sda'],
  [/^(?!uno$)/, /^SCL$/, 'scl'],
  [/./, /^(SCK|SCLK|CLK|SRCLK|SHCP)$/, 'sck'],
  [/./, /^(MOSI|DIN|SDI|SER|DS|COPI)$/, 'mosi'],
  [/./, /^(MISO|SDO|CIPO)$/, 'miso'],
  [/./, /^(CS|SS|CSN|NSS|CE|LOAD)$/, 'cs'],
  [/^(nano|uno)$/, /^D[01]\/(TX|RX)$/, 'serial'],
];

/** What the wire at a hole is for, going by the pins on it; null where they don't say. */
export function roleAt(doc: CircuitDoc, conn: Connectivity, at: HoleRef): Role | null {
  const net = conn.netOf(at);
  if (net < 0) return null;
  let found: Role | null = null;
  for (const part of doc.parts) {
    const def = PARTS[part.def];
    if (!def || !('pinNames' in def)) continue;
    // An amplifier's three wires are sound, not messages.
    if (def.kind === 'amp') continue;
    part.pins.forEach((ref, i) => {
      if (conn.netOf(ref) !== net) return;
      const role = NAMES.find(([id, pin]) => id.test(part.def) && pin.test(def.pinNames[i]))?.[2];
      // What a part's own pin says goes before what a microcontroller's could be used for.
      if (role && (!found || found === 'serial')) found = role;
    });
  }
  return found;
}
