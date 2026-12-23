// The WDC W65C51N: a serial port on a 6502's bus. A crystal across its XTLI and XTLO, or a clock on XTLI, sets the
// speeds it can go at.
//
// This one is made with a fault that never was put right: it always says that it's ready for another byte to send. So
// programs for it wait as long as a byte takes instead of asking, and one that doesn't loses bytes, here as well.

import type { Bit, ChipModel } from './chips';
import { frame, SerialReader, type Framing } from './serial';

const DATA = [18, 19, 20, 21, 22, 23, 24, 25] as const;
const RS = [13, 14] as const;
const PIN = {
  ...{ cs0: 2, cs1: 3, reset: 4, rxc: 5, xtli: 6, xtlo: 7, rts: 8, cts: 9, txd: 10, dtr: 11, rxd: 12 },
  ...{ dcd: 16, dsr: 17, irq: 26, phi2: 27, rw: 28 },
} as const;

/** What the crystal is divided by for each speed, for 16 ticks a bit: the speeds are for one of 1.8432 MHz. */
const DIVIDE = [1, 2304, 1536, 1048, 856, 768, 384, 192, 96, 64, 48, 32, 24, 16, 12, 6];
const PARITIES = ['odd', 'even', 'mark', 'space'] as const;

/** Bits of its status. */
const PARITY = 1;
const FRAMING = 2;
const OVERRUN = 4;
const FULL = 8;
const EMPTY = 16;
const DCD = 32;
const DSR = 64;
const IRQ = 128;

export class Acia {
  /** What its crystal runs at, or 0 without one. */
  hz = 0;
  private command = 0;
  private control = 0;
  private status = EMPTY;
  private received = 0;
  /** A byte waiting for the one being sent to be done, or -1. */
  private waiting = -1;
  /** When the one being sent is done. */
  private busy = -Infinity;
  /** What TXD has yet to do. */
  edges: [at: number, level: number][] = [];
  /** What it's been told RXD does, when it's handed that wire. */
  arriving: [at: number, level: number][] = [];
  private readonly reader = new SerialReader();
  private cts = 1;
  private lines = -1;

  reset(): void {
    this.command = this.control = 0;
    this.status = (this.status & (DCD | DSR)) | EMPTY;
    this.waiting = -1;
    this.busy = -Infinity;
    this.edges = [];
    this.arriving = [];
    this.reader.forget();
  }

  private get framing(): Framing {
    const data = 8 - ((this.control >> 5) & 3);
    const parity = this.command & 0x20 ? PARITIES[this.command >> 6] : undefined;
    const stops = !(this.control & 0x80) ? 1 : data === 5 && !parity ? 1.5 : data === 8 && parity ? 1 : 2;
    // Without a clock nothing ever comes of it.
    return { bit: this.hz ? (16 * DIVIDE[this.control & 15]) / this.hz : 1e9, data, parity, stops };
  }

  private get on(): boolean {
    return !!(this.command & 1);
  }

  /** Sending is off while RTS is held high, and stops for a break. */
  private get sends(): boolean {
    return (this.command & 0x0c) === 0x04 || (this.command & 0x0c) === 0x08;
  }

  /** The lines from the far end: RXD, and CTS, DCD and DSR, which are all on when low. */
  see(rxd: number | null, cts: number, dcd: number, dsr: number, now: number): void {
    this.passes(now);
    if (rxd !== null && !this.arriving.length) this.hear(rxd, now);
    this.cts = cts;
    const lines = (dcd ? DCD : 0) | (dsr ? DSR : 0);
    if (this.on && this.lines >= 0 && lines !== this.lines) this.status |= IRQ;
    this.lines = lines;
    this.status = (this.status & ~(DCD | DSR)) | lines;
    this.send(now);
  }

  private hear(level: number, at: number): void {
    // It only listens while it's on, and only its own crystal can tell it when to look at the line.
    if (this.on && this.control & 0x10) this.take(this.reader.change(level, at, this.framing));
    else this.reader.rest(level);
  }

  /** Time has gone by. */
  passes(now: number): void {
    while (this.arriving.length && this.arriving[0][0] <= now) {
      const [at, level] = this.arriving.shift()!;
      this.hear(level, at);
    }
    if (this.on) this.take(this.reader.look(now, this.framing));
    if (this.busy > -Infinity && now >= this.busy - 1e-9) {
      this.busy = -Infinity;
      if ((this.command & 0x0d) === 0x05) this.status |= IRQ;
      this.send(now);
    }
  }

  private take(got: ReturnType<SerialReader['look']>): void {
    if (!got) return;
    if (this.status & FULL) this.status |= OVERRUN;
    else {
      this.received = got.value;
      this.status = (this.status & ~(PARITY | FRAMING)) | FULL;
      if (got.parity) this.status |= PARITY;
      if (got.framing) this.status |= FRAMING;
    }
    if (!(this.command & 2)) this.status |= IRQ;
    // Echoing sends back whatever comes.
    if ((this.command & 0x1c) === 0x10) this.waiting = got.value;
  }

  private send(now: number): void {
    const echo = (this.command & 0x1c) === 0x10;
    if (this.waiting < 0 || this.busy > -Infinity || !(this.sends || echo) || this.cts || !this.on || !this.hz) return;
    const { edges, end } = frame(this.waiting, now, this.framing);
    this.edges.push(...edges);
    this.busy = end;
    this.waiting = -1;
  }

  /** When something next happens by itself. */
  next(): number {
    const how = this.framing;
    const from = this.reader.due(how);
    const first = this.arriving[0]?.[0] ?? Infinity;
    const reads = this.on ? Math.min(from, first + (from < Infinity ? 0 : 9.5 * how.bit)) : Infinity;
    return Math.min(reads, this.busy > -Infinity ? this.busy : Infinity, this.edges[0]?.[0] ?? Infinity);
  }

  get irq(): boolean {
    return !!(this.status & IRQ);
  }

  get rts(): Bit {
    return (this.command & 0x0c) === 0 ? 1 : 0;
  }

  get dtr(): Bit {
    return this.on ? 0 : 1;
  }

  peek(register: number): number {
    return register === 0 ? this.received : register === 1 ? this.status : register === 2 ? this.command : this.control;
  }

  used(register: number, write: boolean, value: number, now: number): void {
    if (write) {
      if (register === 0) {
        this.waiting = value;
        this.send(now);
      } else if (register === 1) {
        // Whatever is written there: a reset, but not of the speed, nor of the parity.
        this.command &= 0xe0;
        this.status &= ~OVERRUN;
      } else if (register === 2) {
        this.command = value;
        this.send(now);
      } else this.control = value;
    } else if (register === 0) this.status &= ~(FULL | PARITY | FRAMING | OVERRUN);
    else if (register === 1) this.status &= ~IRQ;
  }

  access(register: number, write: boolean, value: number, at: number): { value: number; changed: boolean } {
    const { irq } = this;
    const read = this.peek(register);
    this.used(register, write, value, at);
    return { value: read, changed: write || irq !== this.irq };
  }
}

export const W65C51_MODEL: ChipModel = {
  family: 'C02',
  vcc: 15,
  gnd: 1,
  inputs: [2, 3, 4, 5, 6, 9, 12, 13, 14, 16, 17, ...DATA, 27, 28],
  outputs: [PIN.rts, PIN.txd, PIN.dtr, ...DATA, PIN.irq],
  clocked: true,
  taps: true,
  bares: [PIN.txd],
  reads: { mode: 'wire', clock: PIN.rxd, data: PIN.rxd, select: 0 },
  word(_io, s, level, _channel, _bits, at) {
    const acia = s.module as Acia;
    acia.arriving.push([at, level]);
    s.wake = Math.min(s.wake ?? Infinity, Math.max(acia.next(), at));
  },
  times: [PIN.xtli],
  spare: [PIN.rxc, PIN.xtli],
  init: () => ({ module: new Acia() }),
  port: {
    clock: PIN.phi2,
    write: PIN.rw,
    select: [
      [PIN.cs0, 1],
      [PIN.cs1, 0],
    ],
    registers: RS,
    data: DATA,
    access: (s, register, write, value, cycle, hz) =>
      (s.module as Acia).access(register, write, value, (cycle + 1) / hz),
  },
  eval(io, s) {
    const acia = s.module as Acia;
    const word = (pins: readonly number[]): number => pins.reduce((v, p, i) => v | (io.get(p) << i), 0);
    acia.hz = io.clockOf?.(PIN.xtli, PIN.xtlo)?.hz ?? 0;
    const at = io.now;
    acia.see(io.handed ? null : io.get(PIN.rxd), io.get(PIN.cts), io.get(PIN.dcd), io.get(PIN.dsr), at);
    const selected = io.get(PIN.cs0) && !io.get(PIN.cs1);
    const write = !io.get(PIN.rw);
    if (io.fell(PIN.phi2) && selected) acia.used(word(RS), write, word(DATA), at);
    if (!io.get(PIN.reset)) acia.reset();

    const link = io.links?.find((l) => l.data === PIN.txd);
    // The far end can be told of the whole byte at once, if nobody's looking at the wire.
    if (link) for (const [t, level] of acia.edges.splice(0)) link.deliver(level, 0, 0, t);
    let level = -1;
    while (acia.edges.length && acia.edges[0][0] <= at + 1e-9) level = acia.edges.shift()![1];
    if (link) io.set(PIN.txd, 1);
    else if (level >= 0) io.set(PIN.txd, level as Bit);
    else if (!acia.edges.length) io.set(PIN.txd, 1);

    const read = selected && !write && io.get(PIN.phi2) ? acia.peek(word(RS)) : null;
    DATA.forEach((pin, i) => io.set(pin, read === null ? null : (((read >> i) & 1) as Bit)));
    io.set(PIN.irq, acia.irq ? 0 : null);
    io.set(PIN.rts, acia.rts);
    io.set(PIN.dtr, acia.dtr);
    s.wake = Math.max(acia.next(), at);
  },
};
