// The WDC W65C22S: two 8-bit ports, two timers and a shift register, on a 6502's bus.
//
// It's worked out by the clock: PHI2 falling ends a cycle, and its counters go down by one. A timer that has run out
// says so half a cycle later, as PHI2 rises. Nothing in it depends on the circuit's time, so a run of cycles in which
// nothing happens can be skipped (see machine.ts).

import type { Bit, ChipModel } from './chips';

const PA = [2, 3, 4, 5, 6, 7, 8, 9] as const;
const PB = [10, 11, 12, 13, 14, 15, 16, 17] as const;
const DATA = [33, 32, 31, 30, 29, 28, 27, 26] as const;
const RS = [38, 37, 36, 35] as const;
const PIN = { cb1: 18, cb2: 19, irq: 21, rw: 22, cs2: 23, cs1: 24, phi2: 25, reset: 34, ca2: 39, ca1: 40 } as const;

/** Bits of the interrupt flags. */
const CA2 = 1;
const CA1 = 2;
const SR = 4;
const CB2 = 8;
const CB1 = 16;
const T2 = 32;
const T1 = 64;

/** What it puts on a pin: a level, or null where it only reads. */
type Out = Bit | null;

export class Via {
  private ora = 0;
  private orb = 0;
  private ddra = 0;
  private ddrb = 0;
  private acr = 0;
  private pcr = 0;
  private ifr = 0;
  private ier = 0;
  private sr = 0;

  private t1 = 0xffff;
  private t1Latch = 0xffff;
  /** It has gone past 0: it says so as PHI2 rises, and in free run it's loaded again as PHI2 falls. */
  private t1Out = false;
  /** Whether running out means anything still: in one-shot, only the first time. */
  private t1Armed = false;
  /** What timer 1 holds PB7 at when that's its. */
  private pb7: Bit = 1;

  private t2 = 0xffff;
  private t2Latch = 0xff;
  private t2Out = false;
  private t2Armed = false;

  /** Cycles until the shift register's clock next turns, and how many times it has to yet (Infinity: free running). */
  private shiftIn = Infinity;
  private turns = 0;

  /** Handshake lines: what CA2 and CB2 are held at in the modes where a port's use moves them, and the shift clock. */
  private ca2: Bit = 1;
  private cb2: Bit = 1;
  private cb1: Bit = 1;
  private pulseA = false;
  private pulseB = false;

  /** The pins as they are. */
  private pa = 0;
  private pb = 0;
  private lines = -1;
  /** What the ports read with their latches on, once CA1 or CB1 has caught it. */
  private caughtA = 0;
  private caughtB = 0;

  /** Cycles gone by, and whether PHI2 has risen in the one under way. */
  cycle = 0;
  private high = false;
  /** Whether it's counting them by the time, not by the edges on its PHI2 (then `cycle` is since the circuit began). */
  counts = false;

  /** RESB: everything to 0 but the timers, their latches and the shift register. */
  reset(): void {
    this.ora = this.orb = this.ddra = this.ddrb = this.acr = this.pcr = this.ifr = this.ier = 0;
    this.t1Armed = this.t2Armed = false;
    this.pb7 = this.ca2 = this.cb2 = this.cb1 = 1;
    this.pulseA = this.pulseB = false;
    this.shiftIn = Infinity;
  }

  /** The pins it reads: both ports, and CA1, CA2, CB1, CB2 in bits 0 to 3. */
  see(pa: number, pb: number, lines: number): void {
    const was = this.lines;
    // Timer 2 can count pulses on PB6.
    if (was >= 0 && this.acr & 0x20 && this.pb & ~pb & 0x40) this.countT2();
    this.pa = pa;
    this.pb = pb;
    this.lines = lines;
    if (was < 0) return;
    /** Whether a line has just gone the way it's watched for. */
    const edge = (bit: number, up: number): boolean => !!((was ^ lines) & bit) && !!(lines & bit) === !!up;
    if (edge(1, this.pcr & 1)) {
      this.ifr |= CA1;
      this.caughtA = pa;
      if ((this.pcr & 0x0e) === 0x08) this.ca2 = 1;
    }
    if (!(this.pcr & 0x08) && edge(2, this.pcr & 0x04)) this.ifr |= CA2;
    if (edge(4, this.pcr & 0x10)) {
      this.ifr |= CB1;
      this.caughtB = pb;
      if ((this.pcr & 0xe0) === 0x80) this.cb2 = 1;
    }
    if (!(this.pcr & 0x80) && edge(8, this.pcr & 0x40)) this.ifr |= CB2;
    // Shifted by a clock from outside.
    if ((this.shiftMode & 3) === 3 && (was ^ lines) & 4) this.shift(!!(lines & 4));
  }

  // ---- time ----

  /** Goes on to cycle `cycle`, and past PHI2's rise in it if `high`. */
  sync(cycle: number, high: boolean): void {
    while (this.cycle < cycle) {
      if (!this.high) this.rise();
      const quiet = Math.min(cycle - this.cycle - 1, this.quiet());
      if (quiet > 0) {
        this.t1 -= quiet;
        if (!(this.acr & 0x20)) this.t2 -= quiet;
        this.cycle += quiet;
      }
      this.fall();
    }
    if (high && !this.high) this.rise();
  }

  /** How many cycles from here do nothing but count the timers down. */
  private quiet(): number {
    if (this.t1Out || this.t2Out || this.shiftIn < Infinity || this.pulseA || this.pulseB) return 0;
    return this.acr & 0x20 ? this.t1 : Math.min(this.t1, this.t2);
  }

  rise(): void {
    this.high = true;
    if (this.t1Out && this.t1Armed) {
      this.ifr |= T1;
      if (this.acr & 0x40) this.pb7 = this.pb7 ? 0 : 1;
      else {
        this.pb7 = 1;
        this.t1Armed = false;
      }
    }
    if (this.t2Out) {
      this.t2Out = false;
      if (this.t2Armed) this.ifr |= T2;
      this.t2Armed = false;
    }
  }

  fall(): void {
    this.high = false;
    this.cycle++;
    if (this.t1Out && this.acr & 0x40) {
      this.t1Out = false;
      this.t1 = this.t1Latch;
    } else {
      this.t1Out = this.t1 === 0;
      this.t1 = (this.t1 - 1) & 0xffff;
    }
    if (!(this.acr & 0x20)) this.countT2();
    if (this.pulseA) this.ca2 = 1;
    if (this.pulseB) this.cb2 = 1;
    this.pulseA = this.pulseB = false;
    if (this.shiftIn < Infinity && --this.shiftIn <= 0) {
      this.cb1 = this.cb1 ? 0 : 1;
      this.shiftIn = --this.turns > 0 ? this.shiftEvery : Infinity;
      this.shift(!!this.cb1);
    }
  }

  private countT2(): void {
    if (this.t2 === 0) this.t2Out = true;
    this.t2 = (this.t2 - 1) & 0xffff;
  }

  /** When something it does next shows on a pin by itself, in cycles (a half is PHI2's rise); Infinity if nothing will. */
  next(): number {
    const { cycle } = this;
    let next = Infinity;
    const out = (left: number, now: boolean): number => (now ? cycle + 0.5 : cycle + left + 1.5);
    const asks = (flag: number): boolean => !!(this.ier & flag) && !(this.ifr & flag);
    if (this.t1Armed && (this.acr & 0x80 || asks(T1))) {
      const done = this.t1Out && this.high;
      if (!done) next = out(this.t1, this.t1Out);
      else if (this.acr & 0x40) next = out(this.t1Latch + 1, false);
    }
    if (this.t2Armed && asks(T2) && !(this.acr & 0x20)) next = Math.min(next, out(this.t2, this.t2Out));
    if (this.shiftIn < Infinity) next = Math.min(next, cycle + Math.max(1, this.shiftIn));
    if (this.pulseA || this.pulseB) next = Math.min(next, cycle + 1);
    return next;
  }

  // ---- the shift register ----

  private get shiftMode(): number {
    return (this.acr >> 2) & 7;
  }

  /** Cycles between turns of its own shift clock: every one, or as long as the low half of timer 2 takes. */
  private get shiftEvery(): number {
    return (this.shiftMode & 3) === 2 ? 1 : this.t2Latch + 2;
  }

  private startShift(): void {
    this.ifr &= ~SR;
    const mode = this.shiftMode;
    this.turns = mode === 4 ? Infinity : 16;
    this.cb1 = 1;
    this.shiftIn = mode === 0 || (mode & 3) === 3 ? Infinity : this.shiftEvery;
    this.shifted = 0;
  }

  private shifted = 0;

  /** Its clock has turned: a bit goes out as it falls, or comes in as it rises. */
  private shift(up: boolean): void {
    const out = this.shiftMode >= 4;
    if (out && !up) this.sr = ((this.sr << 1) | (this.sr >> 7)) & 0xff;
    if (!up) return;
    if (!out) this.sr = ((this.sr << 1) | ((this.lines >> 3) & 1)) & 0xff;
    if (++this.shifted === 8) {
      this.shifted = 0;
      if (this.shiftMode !== 4) this.ifr |= SR;
    }
  }

  // ---- the bus ----

  get irq(): boolean {
    return !!(this.ifr & this.ier & 0x7f);
  }

  /** What a register reads as now, without anything coming of it. */
  peek(register: number): number {
    switch (register) {
      case 0: {
        const pins = this.acr & 2 && this.ifr & CB1 ? this.caughtB : this.pb;
        const b = (this.orb & this.ddrb) | (pins & ~this.ddrb);
        return this.acr & 0x80 ? (b & 0x7f) | (this.pb7 << 7) : b & 0xff;
      }
      case 1:
      case 15:
        return this.acr & 1 && this.ifr & CA1 ? this.caughtA : this.pa;
      case 2:
        return this.ddrb;
      case 3:
        return this.ddra;
      case 4:
        return this.t1 & 0xff;
      case 5:
        return this.t1 >> 8;
      case 6:
        return this.t1Latch & 0xff;
      case 7:
        return this.t1Latch >> 8;
      case 8:
        return this.t2 & 0xff;
      case 9:
        return this.t2 >> 8;
      case 10:
        return this.sr;
      case 11:
        return this.acr;
      case 12:
        return this.pcr;
      case 13:
        return this.ifr | (this.irq ? 0x80 : 0);
      default:
        return this.ier | 0x80;
    }
  }

  /** A read of `register` has ended, or a write of `value` to it, as PHI2 fell: what comes of that. */
  used(register: number, write: boolean, value: number): void {
    switch (register) {
      case 0:
        if (write) this.orb = value;
        this.handshakeB(write);
        return;
      case 1:
        if (write) this.ora = value;
        // Its own way of using CA2, unless that's watched for itself.
        this.ifr &= ~(CA1 | ((this.pcr & 0x0a) === 0x02 ? 0 : CA2));
        if ((this.pcr & 0x0c) === 0x08) {
          this.ca2 = 0;
          this.pulseA = !!(this.pcr & 2);
        }
        return;
      case 15:
        if (write) this.ora = value;
        return;
      case 4:
        if (write) this.t1Latch = (this.t1Latch & 0xff00) | value;
        else this.ifr &= ~T1;
        return;
      case 8:
        if (write) this.t2Latch = value;
        else this.ifr &= ~T2;
        return;
      case 10:
        if (write) this.sr = value;
        this.startShift();
        return;
    }
    if (!write) return;
    switch (register) {
      case 2:
        this.ddrb = value;
        return;
      case 3:
        this.ddra = value;
        return;
      case 5:
        this.t1Latch = (this.t1Latch & 0xff) | (value << 8);
        this.t1 = this.t1Latch;
        this.t1Out = false;
        this.t1Armed = true;
        this.pb7 = 0;
        this.ifr &= ~T1;
        return;
      case 6:
        this.t1Latch = (this.t1Latch & 0xff00) | value;
        return;
      case 7:
        this.t1Latch = (this.t1Latch & 0xff) | (value << 8);
        this.ifr &= ~T1;
        return;
      case 9:
        this.t2 = (value << 8) | this.t2Latch;
        this.t2Out = false;
        this.t2Armed = true;
        this.ifr &= ~T2;
        return;
      case 11: {
        const was = this.shiftMode;
        this.acr = value;
        if (this.shiftMode === was) return;
        this.shiftIn = Infinity;
        // Free running needs nothing to start it.
        if (this.shiftMode === 4) this.startShift();
        return;
      }
      case 12:
        this.pcr = value;
        this.ca2 = this.cb2 = 1;
        return;
      case 13:
        this.ifr &= ~value;
        return;
      case 14:
        this.ier = value & 0x80 ? this.ier | (value & 0x7f) : this.ier & ~value;
        return;
    }
  }

  private handshakeB(write: boolean): void {
    this.ifr &= ~(CB1 | ((this.pcr & 0xa0) === 0x20 ? 0 : CB2));
    if (!write || (this.pcr & 0xc0) !== 0x80) return;
    this.cb2 = 0;
    this.pulseB = !!(this.pcr & 0x20);
  }

  // ---- its pins ----

  a(bit: number): Out {
    return (this.ddra >> bit) & 1 ? (((this.ora >> bit) & 1) as Bit) : null;
  }

  b(bit: number): Out {
    if (bit === 7 && this.acr & 0x80) return this.pb7;
    return (this.ddrb >> bit) & 1 ? (((this.orb >> bit) & 1) as Bit) : null;
  }

  get outCa2(): Out {
    const mode = (this.pcr >> 1) & 7;
    return mode < 4 ? null : mode < 6 ? this.ca2 : ((mode & 1) as Bit);
  }

  get outCb2(): Out {
    // Shifting out, the bit that has just gone round is on its way: the lowest.
    if (this.shiftMode >= 4) return (this.sr & 1) as Bit;
    const mode = (this.pcr >> 5) & 7;
    return mode < 4 ? null : mode < 6 ? this.cb2 : ((mode & 1) as Bit);
  }

  get outCb1(): Out {
    return this.shiftMode && (this.shiftMode & 3) !== 3 ? this.cb1 : null;
  }

  /** What its ports show, and what the rest of its pins do. */
  private get ports(): number {
    const { ora, orb, ddra, ddrb } = this;
    return (ora & ddra) | (ddra << 8) | ((orb & ddrb) << 16) | (ddrb << 24);
  }

  private get others(): number {
    const three = (out: Out): number => (out === null ? 2 : out);
    const { irq, outCa2, outCb1, outCb2 } = this;
    const pb7 = this.acr & 0x80 ? this.pb7 : 2;
    return [three(outCa2), three(outCb1), three(outCb2), pb7].reduce((v, x) => v * 3 + x, irq ? 1 : 0);
  }

  /**
   * One cycle of the bus on `register`, the one after `cycle` have gone by: what it reads, and whether anything the
   * circuit can see is different for it.
   */
  access(register: number, write: boolean, value: number, cycle: number): { value: number; changed: boolean } {
    this.sync(cycle, true);
    const read = this.peek(register);
    // Reading most of them does nothing else.
    const { ifr, pcr } = this;
    const clears = [CB1 | CB2, CA1 | CA2, 0, 0, T1, 0, 0, 0, T2, 0, 0xff][register] ?? 0;
    const plain = !write && !(ifr & clears) && register !== 10 && !(register === 1 && (pcr & 0x0c) === 8);
    const { ports, others } = this;
    const next = plain ? 0 : this.next();
    this.fall();
    if (plain) return { value: read, changed: this.others !== others };
    this.used(register, write, value);
    return { value: read, changed: this.ports !== ports || this.others !== others || this.next() !== next };
  }
}

export const W65C22_MODEL: ChipModel = {
  family: 'C02',
  vcc: 20,
  gnd: 1,
  inputs: [...PA, ...PB, 18, 19, ...DATA, ...RS, PIN.rw, PIN.cs2, PIN.cs1, PIN.phi2, PIN.reset, PIN.ca1, PIN.ca2],
  outputs: [...PA, ...PB, PIN.cb1, PIN.cb2, PIN.irq, ...DATA, PIN.ca2],
  clocked: true,
  spare: [...PA, ...PB, PIN.ca1, PIN.ca2, PIN.cb1, PIN.cb2],
  // Every pin but PHI2 has a bus holding device, says its datasheet.
  holds: [...PA, ...PB, PIN.ca1, PIN.ca2, PIN.cb1, PIN.cb2, ...DATA, ...RS, PIN.rw, PIN.cs1, PIN.cs2, PIN.reset],
  init: () => ({ module: new Via() }),
  port: {
    clock: PIN.phi2,
    write: PIN.rw,
    select: [
      [PIN.cs1, 1],
      [PIN.cs2, 0],
    ],
    registers: RS,
    data: DATA,
    access: (s, register, write, value, cycle) => (s.module as Via).access(register, write, value, cycle),
  },
  eval(io, s) {
    const via = s.module as Via;
    const word = (pins: readonly number[]): number => pins.reduce((v, p, i) => v | (io.get(p) << i), 0);
    const clock = io.clockOf?.(PIN.phi2);
    // While its clock isn't on the wire it's as far on as the time says, or further if the CPU has been here.
    const counts = !!clock && io.now < clock.from - 1e-12;
    if (counts) {
      const cycles = io.now * clock.hz + 1e-5;
      if (!via.counts) via.cycle = Math.floor(cycles);
      via.sync(Math.floor(cycles), cycles % 1 >= 0.5);
    } else if (via.counts && clock) via.sync(Math.round(clock.from * clock.hz), false);
    via.counts = counts;
    via.see(word(PA), word(PB), word([PIN.ca1, PIN.ca2, PIN.cb1, PIN.cb2]));
    const selected = io.get(PIN.cs1) && !io.get(PIN.cs2);
    const write = !io.get(PIN.rw);
    if (io.rose(PIN.phi2)) via.rise();
    else if (io.fell(PIN.phi2)) {
      via.fall();
      if (selected && io.get(PIN.reset)) via.used(word(RS), write, word(DATA));
    }
    if (!io.get(PIN.reset)) via.reset();
    const read = selected && !write && io.get(PIN.phi2) ? via.peek(word(RS)) : null;
    DATA.forEach((pin, i) => io.set(pin, read === null ? null : (((read >> i) & 1) as Bit)));
    PA.forEach((pin, i) => io.set(pin, via.a(i)));
    PB.forEach((pin, i) => io.set(pin, via.b(i)));
    io.set(PIN.ca2, via.outCa2);
    io.set(PIN.cb1, via.outCb1);
    io.set(PIN.cb2, via.outCb2);
    io.set(PIN.irq, via.irq ? 0 : 1);
    const next = counts ? via.next() : Infinity;
    s.wake = next < Infinity ? Math.max(next / clock!.hz, io.now) : Infinity;
  },
};
