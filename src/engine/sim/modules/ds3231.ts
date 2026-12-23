// A DS3231 real-time clock on its usual blue board (ZS-042), with a coin cell in the holder behind it, on pins 32K,
// SQW, SCL, SDA, VCC, GND. The clock answers at 0x68, and the board's AT24C32 memory at 0x57.
//
// It counts the circuit's seconds. With its cell in, it has kept the right time since before it was put on the
// board, so it starts at whatever the computer's clock says (`setWallClock`); without one, it starts as the chip
// itself does, at the first second of 2000 with its oscillator-stop flag set, which is what a program looks at to
// know that it has to be set.
//
// SQW is pulled low by an alarm that's switched on, or beats a square wave; 32K beats at 32.768 kHz. Both only
// ever pull low, and the board has pull-ups on them.

import { i2cModel, I2cTarget, type I2cModule } from '../i2c';
import { Around } from './around';

const PIN = { k32: 1, sqw: 2, scl: 3, sda: 4, vcc: 5, gnd: 6 } as const;

let wallClock: (() => Date) | null = null;
/** Where the time comes from that a clock with its cell in has kept. Without it, it starts at 2000 every time. */
export const setWallClock = (now: (() => Date) | null): void => void (wallClock = now);

const CLOCK = 0x68;
const MEMORY = 0x57;
const CONTROL = 0x0e;
const STATUS = 0x0f;
const TEMPERATURE = 0x11;
const LAST = 0x12;

const enum Bit {
  A1 = 0x01,
  A2 = 0x02,
  Interrupts = 0x04,
  Convert = 0x20,
  Busy = 0x04,
  Out32k = 0x08,
  Stopped = 0x80,
}

/** The square wave's frequency for each setting, Hz. */
const RATES = [1, 1024, 4096, 8192];
/** It measures the temperature this often, and takes this long over it, seconds. */
const MEASURES = { every: 64, takes: 0.2 };

const bcd = (v: number): number => (Math.floor(v / 10) << 4) | (v % 10);
const unBcd = (v: number): number => (v >> 4) * 10 + (v & 15);

const daysIn = (month: number, year: number): number =>
  month === 2 ? (year % 4 ? 28 : 29) : [4, 6, 9, 11].includes(month) ? 30 : 31;

/** The board's memory: 4096 bytes, written up to 32 at a time, which it then takes 10 ms to put away. */
const PAGE = 32;
const WRITE_TIME = 10e-3;

class Memory {
  /** Kept with the circuit, power or not. */
  bytes: Uint8Array = new Uint8Array(4096).fill(0xff);
  wrote = (): void => {};
  private at = 0;
  private told = 0;
  private page = new Map<number, number>();
  private busyUntil = 0;

  busy(now: number): boolean {
    return now < this.busyUntil;
  }
  begin(reading: boolean): void {
    this.told = reading ? 2 : 0;
  }
  write(byte: number): boolean {
    if (this.told < 2) this.at = (this.told++ ? (this.at & 0xf00) | byte : (byte & 15) << 8) & 0xfff;
    else {
      this.page.set(this.at, byte);
      // Past the end of a page it goes on at its start.
      this.at = (this.at & ~(PAGE - 1)) | ((this.at + 1) & (PAGE - 1));
    }
    return true;
  }
  read(): number {
    const byte = this.bytes[this.at];
    this.at = (this.at + 1) & 0xfff;
    return byte;
  }
  end(now: number): void {
    if (!this.page.size) return;
    for (const [at, byte] of this.page) this.bytes[at] = byte;
    this.page.clear();
    this.busyUntil = now + WRITE_TIME;
    this.wrote();
  }
}

export class Ds3231 implements I2cModule {
  readonly port = new I2cTarget(this);
  readonly around = new Around('sensor-ds3231');
  readonly memory = new Memory();
  /** From 0x07 on; the time itself is kept in numbers, and the temperature below. */
  private readonly regs = new Uint8Array(LAST + 1);
  private time = { second: 0, minute: 0, hour: 0, weekday: 1, date: 1, month: 1, year: 0, century: 0 };
  /** Whether the hours are read as 1–12 with a PM bit. */
  private twelve = false;
  /** Circuit time the second showing began, or null before it has had power. */
  private tick: number | null = null;
  private now = 0;
  private degrees = 0;
  private converts = 0;
  private at = 0;
  private told = false;
  private talking = CLOCK;
  /** The time as it was when this read began: it never changes half way through. */
  private shown: Uint8Array = new Uint8Array(7);

  constructor() {
    this.regs[CONTROL] = 0x1c;
    this.regs[STATUS] = Bit.Stopped | Bit.Out32k;
  }

  /** It has power, and it's this warm round it. */
  surround(now: number, around: Readonly<Record<string, number>>): void {
    if (this.tick === null) {
      this.tick = now;
      this.degrees = around.temperature;
      // With its cell in it has been going all along, and has measured already.
      this.converts = around.cell ? now - 1 : now;
      if (around.cell && wallClock) this.start(wallClock(), now);
    }
    this.run(now);
    this.degrees = around.temperature;
  }

  private start(at: Date, now: number): void {
    this.time = {
      second: at.getSeconds(),
      minute: at.getMinutes(),
      hour: at.getHours(),
      // Which number is which day is up to whoever sets it: most libraries make Monday 1.
      weekday: at.getDay() || 7,
      date: at.getDate(),
      month: at.getMonth() + 1,
      year: at.getFullYear() % 100,
      century: 0,
    };
    this.tick = now - at.getMilliseconds() / 1000;
    this.regs[STATUS] &= ~Bit.Stopped;
  }

  hears(address: number, now: number): boolean {
    if (address === MEMORY && this.memory.busy(now)) return false;
    this.talking = address;
    return address === CLOCK || address === MEMORY;
  }

  begin(reading: boolean, now: number): void {
    this.run(now);
    if (this.talking === MEMORY) return this.memory.begin(reading);
    this.told = reading;
    this.shown = this.clockRegs();
  }

  write(byte: number, now: number): boolean {
    this.run(now);
    if (this.talking === MEMORY) return this.memory.write(byte);
    if (!this.told) {
      this.at = byte % (LAST + 1);
      this.told = true;
      return true;
    }
    this.set(this.at, byte, now);
    this.next();
    return true;
  }

  read(now: number): number {
    this.run(now);
    if (this.talking === MEMORY) return this.memory.read();
    const { at } = this;
    this.next();
    return at < 7 ? this.shown[at] : at === STATUS ? this.regs[at] | (this.busy ? Bit.Busy : 0) : this.regs[at];
  }

  end(now: number): void {
    this.run(now);
    if (this.talking === MEMORY) this.memory.end(now);
  }

  private next(): void {
    this.at = this.at === LAST ? 0 : this.at + 1;
    if (!this.at) this.shown = this.clockRegs();
  }

  private clockRegs(): Uint8Array {
    const { second, minute, hour, weekday, date, month, year, century } = this.time;
    const hours = this.twelve ? 0x40 | (hour >= 12 ? 0x20 : 0) | bcd(hour % 12 || 12) : bcd(hour);
    return Uint8Array.of(bcd(second), bcd(minute), hours, weekday, bcd(date), (century << 7) | bcd(month), bcd(year));
  }

  private set(reg: number, v: number, now: number): void {
    const { time, regs } = this;
    switch (reg) {
      case 0:
        // The second starts afresh, and its square wave with it.
        time.second = unBcd(v & 0x7f);
        this.tick = now;
        break;
      case 1:
        time.minute = unBcd(v & 0x7f);
        break;
      case 2:
        this.twelve = !!(v & 0x40);
        time.hour = this.twelve ? (unBcd(v & 0x1f) % 12) + (v & 0x20 ? 12 : 0) : unBcd(v & 0x3f);
        break;
      case 3:
        time.weekday = v & 7;
        break;
      case 4:
        time.date = unBcd(v & 0x3f);
        break;
      case 5:
        time.month = unBcd(v & 0x1f);
        time.century = v >> 7;
        break;
      case 6:
        time.year = unBcd(v);
        break;
      case CONTROL:
        // CONV clears itself when the measurement it asks for is done, and can't cut into one.
        if (v & Bit.Convert && !this.busy) this.converts = now;
        regs[reg] = this.busy ? v : v & ~Bit.Convert;
        break;
      case STATUS:
        // Flags can only be cleared.
        regs[reg] = (regs[reg] & v & (Bit.Stopped | Bit.A1 | Bit.A2)) | (v & Bit.Out32k);
        break;
      default:
        if (reg < TEMPERATURE) regs[reg] = v;
    }
  }

  private get busy(): boolean {
    return this.now >= this.converts && this.now < this.converts + MEASURES.takes;
  }

  /** Counts the seconds up to `now`, each with a look at the alarms. */
  private run(now: number): void {
    if (this.tick === null || now < this.now) return;
    this.now = now;
    while (now - this.tick >= 1 - 1e-9) {
      this.tick += 1;
      this.count();
      this.alarms();
    }
    while (now >= this.converts + MEASURES.takes) {
      // In quarters of a degree, across two registers.
      const quarters = Math.round(this.degrees * 4);
      this.regs[TEMPERATURE] = (quarters >> 2) & 0xff;
      this.regs[TEMPERATURE + 1] = (quarters & 3) << 6;
      this.regs[CONTROL] &= ~Bit.Convert;
      this.converts += MEASURES.every;
    }
  }

  private count(): void {
    const t = this.time;
    if (++t.second < 60) return;
    t.second = 0;
    if (++t.minute < 60) return;
    t.minute = 0;
    if (++t.hour < 24) return;
    t.hour = 0;
    t.weekday = (t.weekday % 7) + 1;
    if (++t.date <= daysIn(t.month, t.year)) return;
    t.date = 1;
    if (++t.month <= 12) return;
    t.month = 1;
    if (++t.year < 100) return;
    t.year = 0;
    t.century ^= 1;
  }

  /** An alarm goes off when what it's set to look at matches: the top bit of each of its registers leaves that one out. */
  private alarms(): void {
    const { regs } = this;
    const [second, minute, hour, weekday, date] = this.clockRegs();
    const same = (reg: number, value: number): boolean => !!(regs[reg] & 0x80) || (regs[reg] & 0x7f) === value;
    const day = (reg: number): boolean =>
      !!(regs[reg] & 0x80) || (regs[reg] & 0x40 ? (regs[reg] & 0x0f) === weekday : (regs[reg] & 0x3f) === date);
    if (same(0x07, second) && same(0x08, minute) && same(0x09, hour) && day(0x0a)) regs[STATUS] |= Bit.A1;
    if (!second && same(0x0b, minute) && same(0x0c, hour) && day(0x0d)) regs[STATUS] |= Bit.A2;
  }

  /** Whether SQW is pulled low, and when that changes by itself. */
  sqw(): { low: boolean; next: number } {
    const control = this.regs[CONTROL];
    const tick = this.tick!;
    if (control & Bit.Interrupts) {
      const ringing = this.regs[STATUS] & control & (Bit.A1 | Bit.A2);
      return { low: !!ringing, next: tick + 1 };
    }
    return beat(this.now - tick, RATES[(control >> 3) & 3], tick);
  }

  /** The same for 32K. */
  k32(): { low: boolean; next: number } {
    if (!(this.regs[STATUS] & Bit.Out32k)) return { low: false, next: Infinity };
    return beat(this.now - this.tick!, 32768, this.tick!);
  }

  says(): string {
    const { second, minute, hour, date, month, year } = this.time;
    const two = (v: number): string => String(v).padStart(2, '0');
    const name = MONTHS[month - 1] ?? month;
    return `${two(hour)}:${two(minute)}:${two(second)}, ${date} ${name} ${2000 + year}${this.regs[STATUS] & Bit.Stopped ? ', never set' : ''}`;
  }
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** A square wave `since` seconds after a second began at `tick`, where it goes low. */
function beat(since: number, hz: number, tick: number): { low: boolean; next: number } {
  const half = Math.floor(since * 2 * hz + 1e-6);
  return { low: half % 2 === 0, next: tick + (half + 1) / (2 * hz) };
}

export const DS3231_MODEL = {
  ...i2cModel({
    ...PIN,
    minVcc: 2.3,
    make: () => new Ds3231(),
    outputs: [PIN.k32, PIN.sqw],
    bias: [PIN.k32, PIN.sqw].map((pin) => ({ pin, volts: (vcc: number) => vcc, g: 1 / 4700 })),
    clocked: true,
    eval(io, module, s) {
      const clock = module as Ds3231;
      clock.memory.bytes = s.mem ?? clock.memory.bytes;
      clock.memory.wrote = () => io.wrote();
      clock.surround(io.now, clock.around.of(io));
      s.wake = Infinity;
      for (const [pin, { low, next }] of [
        [PIN.sqw, clock.sqw()],
        [PIN.k32, clock.k32()],
      ] as const) {
        io.set(pin, low ? 0 : null);
        if (io.connected?.(pin)) s.wake = Math.min(s.wake, next);
      }
    },
  }),
  nonvolatile: 4096,
};
