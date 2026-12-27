// An RC522 reader: a board with an MFRC522 and an aerial, on its SPI pins, and a card and a key fob to hold to it.
//
// The chip has 64 registers and a FIFO of 64 bytes. A program puts a message in the FIFO, has it sent, and then keeps
// asking a register whether an answer has come or the chip's own timer has run out. All of that is worked out as of
// the moment it's asked about; only its IRQ pin has to change by itself. Its registers, commands and flags are as the
// MFRC522's datasheet has them.

import type { ChipIO, ChipModel, ChipState } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';
import { blankCard, Card, CARD_BYTES, crcA, type Answer } from './mifare';

const [VCC, RST, GND, IRQ, MISO, MOSI, SCK, SDA] = [1, 2, 3, 4, 5, 6, 7, 8];

/** The numbers of the two that come with it: each has one of its own, that nobody can change. */
const UIDS = [
  [0x5a, 0x1c, 0x9e, 0x33],
  [0xb7, 0x42, 0x0d, 0x91],
];
/** What's held to it, as it's set on its card and by clicking them on the desk. */
export const HELD = { nothing: 0, card: 1, fob: 2 } as const;

const REG = {
  command: 0x01,
  comIEn: 0x02,
  divIEn: 0x03,
  comIrq: 0x04,
  divIrq: 0x05,
  error: 0x06,
  status1: 0x07,
  status2: 0x08,
  fifo: 0x09,
  fifoLevel: 0x0a,
  waterLevel: 0x0b,
  control: 0x0c,
  bitFraming: 0x0d,
  coll: 0x0e,
  mode: 0x11,
  txMode: 0x12,
  rxMode: 0x13,
  txControl: 0x14,
  demod: 0x19,
  crcHigh: 0x21,
  crcLow: 0x22,
  timerMode: 0x2a,
  prescaler: 0x2b,
  reloadHigh: 0x2c,
  reloadLow: 0x2d,
  countHigh: 0x2e,
  countLow: 0x2f,
  autoTest: 0x36,
  version: 0x37,
} as const;
/** What its registers are after a reset, where that isn't 0. */
const FRESH: Readonly<Record<number, number>> = {
  ...{ 0x01: 0x20, 0x02: 0x80, 0x04: 0x14, 0x07: 0x21, 0x0b: 0x08, 0x0c: 0x10, 0x0e: 0x80, 0x11: 0x3f, 0x14: 0x80 },
  ...{ 0x16: 0x10, 0x17: 0x84, 0x18: 0x84, 0x19: 0x4d, 0x1c: 0x62, 0x1f: 0xeb, 0x21: 0xff, 0x22: 0xff, 0x23: 0x88 },
  ...{ 0x24: 0x26, 0x25: 0x87, 0x26: 0x48, 0x27: 0x88, 0x28: 0x20, 0x29: 0x20, 0x33: 0x80, 0x36: 0x40, 0x37: 0x92 },
  ...{ 0x3c: 0xff, 0x3e: 0x03 },
};
const DO = { idle: 0, mem: 1, random: 2, crc: 3, transmit: 4, nothing: 7, receive: 8, both: 12, key: 14, reset: 15 };
/** The flags in ComIrqReg, and the one in DivIrqReg. */
const [TX, RX, IDLE, HIGH, LOW, ERR, TIMER] = [0x40, 0x20, 0x10, 0x08, 0x04, 0x02, 0x01];
const CRC_DONE = 0x04;
const [OVERFLOW, BAD_CRC, BAD_WRITE] = [0x10, 0x04, 0x80];
const CRYPTO = 0x08;
const POWER_DOWN = 0x10;

const FIFO = 64;
const CARRIER = 13.56e6;
/** A bit in the air, seconds; the silence between a message's end and its answer, and how long proving a key takes. */
const BIT = 128 / CARRIER;
const SILENCE = 1172 / CARRIER;
const PROOF = 2e-3;
/** From its clock coming on to it being ready, seconds. */
const READY = 1024 / 27.12e6;
const forBits = (bits: number): number => (bits + Math.floor(bits / 8) + 2) * BIT;

/** What it takes, amps: with its aerial on, off, and asleep. */
const [SENDING, AWAKE, ASLEEP] = [26e-3, 13.5e-3, 1e-5];

/** What its test of itself leaves in the FIFO, for a chip of version 2.0. */
const TESTED = [
  0x00, 0xeb, 0x66, 0xba, 0x57, 0xbf, 0x23, 0x95, 0xd0, 0xe3, 0x0d, 0x3d, 0x27, 0x89, 0x5c, 0xde, 0x9d, 0x3b, 0xa7,
  0x00, 0x21, 0x5b, 0x89, 0x82, 0x51, 0x3a, 0xeb, 0x02, 0x0c, 0xa5, 0x00, 0x49, 0x7c, 0x84, 0x4d, 0xb3, 0xcc, 0xd2,
  0x1b, 0x81, 0x5d, 0x48, 0x76, 0xd5, 0x71, 0x61, 0x21, 0xa9, 0x86, 0x96, 0x83, 0x38, 0xcf, 0x9d, 0x5b, 0x6d, 0xdc,
  0x15, 0xba, 0x3e, 0x7d, 0x95, 0x3b, 0x2f,
];

export class Rc522 implements ModuleState {
  readonly around = new Around('rfid-rc522');
  private readonly regs = new Uint8Array(64);
  private fifo: number[] = [];
  private buffer: number[] = new Array(25).fill(0);
  private asleep = true;
  /** What's still to happen, soonest first; whatever it's doing in the air is thrown away with the command. */
  private due: { at: number; act: () => void; air?: boolean }[] = [];
  /** When its timer runs out, and how long a tick of it is; NaN while it's stopped. */
  private timer = NaN;
  private tick = 0;
  private sum = 0;
  private now = 0;

  /** The two cards, and which is held to it. */
  private cards: Card[] = [];
  private held = 0;

  /** The bus: the byte going each way, how much of it has gone, and the register being written, 0 for none yet. */
  private into = 0;
  private out = 0;
  private bits = 0;
  private clock = 0;
  private selected = false;
  private first = true;
  private writes = -1;
  miso: 0 | 1 = 0;

  constructor() {
    this.reset();
  }

  /** Its cards' bytes are kept as how they differ from new ones, so that they start new. */
  hold(mem: Uint8Array | undefined, wrote: () => void): void {
    if (this.cards.length || !mem) return;
    this.cards = UIDS.map((uid, k) => {
      const fresh = blankCard(uid);
      const kept = mem.subarray(k * CARD_BYTES, (k + 1) * CARD_BYTES);
      const bytes = fresh.map((b, i) => b ^ kept[i] ^ 0xff);
      return new Card(bytes, () => {
        bytes.forEach((b, i) => (kept[i] = b ^ fresh[i] ^ 0xff));
        wrote();
      });
    });
  }

  private get card(): Card | undefined {
    return this.cards[this.held - 1];
  }

  /** Its aerial is on. */
  private get on(): boolean {
    return !this.asleep && !(this.regs[REG.command] & POWER_DOWN) && (this.regs[REG.txControl] & 3) > 0;
  }

  private fields(at: number): void {
    this.cards.forEach((card, k) => card.field(this.on && this.held === k + 1, at));
  }

  private reset(): void {
    this.regs.fill(0);
    for (const [reg, value] of Object.entries(FRESH)) this.regs[Number(reg)] = value;
    this.fifo = [];
    this.due = [];
    this.timer = NaN;
  }

  /** Goes on to `at`, circuit time, doing what falls due on the way. */
  private to(at: number): void {
    for (;;) {
      const next = this.due[0];
      const rings = Number.isNaN(this.timer) ? Infinity : this.timer;
      if (Math.min(next?.at ?? Infinity, rings) > at) break;
      if (next && next.at <= rings) {
        this.due.shift();
        this.now = Math.max(this.now, next.at);
        next.act();
        continue;
      }
      this.now = Math.max(this.now, rings);
      if (this.regs[REG.timerMode] & 0x10) this.start();
      else this.timer = NaN;
      this.flag(TIMER);
    }
    this.now = Math.max(this.now, at);
  }

  private later(seconds: number, act: () => void, air = true): void {
    this.due.push({ at: this.now + seconds, act, air });
    this.due.sort((a, b) => a.at - b.at);
  }

  private flag(bits: number): void {
    this.regs[REG.comIrq] |= bits;
  }
  private wrong(bits: number): void {
    this.regs[REG.error] |= bits;
    this.flag(ERR);
  }

  private start(): void {
    const { regs } = this;
    const by = ((regs[REG.timerMode] & 15) << 8) | regs[REG.prescaler];
    this.tick = (2 * by + (regs[REG.demod] & 0x10 ? 2 : 1)) / CARRIER;
    this.timer = this.now + (((regs[REG.reloadHigh] << 8) | regs[REG.reloadLow]) + 1) * this.tick;
  }
  private get count(): number {
    return Number.isNaN(this.timer) ? 0 : Math.max(0, Math.ceil((this.timer - this.now) / this.tick) - 1);
  }

  private put(byte: number): void {
    if (this.fifo.length >= FIFO) return this.wrong(OVERFLOW);
    this.fifo.push(byte);
    if (FIFO - this.fifo.length <= this.regs[REG.waterLevel]) this.flag(HIGH);
  }
  private take(): number {
    const byte = this.fifo.shift() ?? 0;
    if (this.fifo.length <= this.regs[REG.waterLevel]) this.flag(LOW);
    return byte;
  }

  private read(reg: number): number {
    const { regs } = this;
    switch (reg) {
      case REG.fifo:
        return this.take();
      case REG.fifoLevel:
        return this.fifo.length;
      case REG.countHigh:
        return this.count >> 8;
      case REG.countLow:
        return this.count & 255;
      case REG.status1: {
        const level = this.fifo.length;
        const water = regs[REG.waterLevel];
        return (
          0x20 |
          (this.sum === 0 ? 0x40 : 0) |
          (this.asks ? 0x10 : 0) |
          (Number.isNaN(this.timer) ? 0 : 8) |
          (FIFO - level <= water ? 2 : 0) |
          (level <= water ? 1 : 0)
        );
      }
      default:
        return regs[reg];
    }
  }

  private write(reg: number, value: number): void {
    const { regs } = this;
    switch (reg) {
      case REG.command:
        return this.command(value);
      case REG.comIrq:
      case REG.divIrq:
        // Its top bit says whether the bits marked go on or off.
        if (value & 0x80) regs[reg] |= value & 0x7f;
        else regs[reg] &= ~value;
        return;
      case REG.fifo:
        if ((regs[REG.command] & 15) === DO.key) return this.wrong(BAD_WRITE);
        this.put(value);
        if ((regs[REG.command] & 15) === DO.crc) this.sums();
        return;
      case REG.fifoLevel:
        if (value & 0x80) {
          this.fifo = [];
          regs[REG.error] &= ~OVERFLOW;
        }
        return;
      case REG.control:
        if (value & 0x80) this.timer = NaN;
        if (value & 0x40) this.start();
        return;
      case REG.bitFraming:
        regs[reg] = value & 0x7f;
        if (value & 0x80 && (regs[REG.command] & 15) === DO.both) this.send(true);
        return;
      case REG.status2:
        // A program can let go of a card's key, and not say it has one.
        regs[reg] = (value & 0xc0) | (regs[reg] & value & CRYPTO);
        return;
      case REG.error:
      case REG.status1:
      case REG.crcHigh:
      case REG.crcLow:
      case REG.countHigh:
      case REG.countLow:
      case REG.version:
        return;
      default:
        regs[reg] = value;
        if (reg === REG.txControl) this.fields(this.now);
    }
  }

  private command(value: number): void {
    const { regs } = this;
    const does = value & 15;
    const was = regs[REG.command];
    if (does === DO.reset) {
      this.reset();
      this.wakes();
      this.fields(this.now);
      return;
    }
    regs[REG.command] = (value & 0x30) | (does === DO.nothing ? was & 15 : does);
    if (was & POWER_DOWN && !(value & POWER_DOWN)) this.wakes();
    this.fields(this.now);
    if (does === DO.nothing) return;
    this.due = this.due.filter((one) => !one.air);
    if (does === DO.idle) return;
    regs[REG.error] = 0;
    switch (does) {
      case DO.mem:
        if (this.fifo.length) this.buffer = Array.from({ length: 25 }, () => this.take());
        else this.buffer.forEach((b) => this.put(b));
        return this.done();
      case DO.random:
        // Not chance, so that a circuit comes to the same twice: the time it's asked at, stirred.
        this.buffer = this.buffer.map((b, i) =>
          i < 10 ? (Math.imul(Math.floor(this.now * 1e7) + i + 1, 0x9e3779b1) >>> 13) & 255 : b,
        );
        return this.done();
      case DO.crc:
        if ((regs[REG.autoTest] & 15) === 9) {
          this.fifo = [...TESTED];
          regs[REG.divIrq] |= CRC_DONE;
          return;
        }
        this.sum = [0x0000, 0x6363, 0xa671, 0xffff][regs[REG.mode] & 3];
        return this.sums();
      case DO.transmit:
        return this.send(false);
      case DO.both:
      case DO.receive:
        return;
      case DO.key:
        return this.proves();
      default:
        this.done();
    }
  }

  /** It has done what it was told to by itself. */
  private done(): void {
    this.regs[REG.command] &= 0xf0;
    this.flag(IDLE);
  }

  /** Its clock has to get going again. */
  private wakes(): void {
    this.regs[REG.command] |= POWER_DOWN;
    this.later(
      READY,
      () => {
        this.regs[REG.command] &= ~POWER_DOWN;
        this.fields(this.now);
      },
      false,
    );
  }

  private sums(): void {
    this.sum = crcA(this.fifo, this.sum);
    this.fifo = [];
    this.regs[REG.crcHigh] = this.sum >> 8;
    this.regs[REG.crcLow] = this.sum & 255;
    this.regs[REG.divIrq] |= CRC_DONE;
    this.flag(LOW);
  }

  /** Sends what's in the FIFO, and then listens if it's to. */
  private send(listens: boolean): void {
    const { regs } = this;
    const bytes = this.fifo.splice(0);
    this.flag(LOW);
    const last = regs[REG.bitFraming] & 7;
    if (regs[REG.txMode] & 0x80) {
      const crc = crcA(bytes);
      bytes.push(crc & 255, crc >> 8);
    }
    this.later(forBits(bytes.length * 8 - (last ? 8 - last : 0)), () => {
      this.flag(TX);
      if (!listens) return this.done();
      if (regs[REG.timerMode] & 0x80) this.start();
      if (!this.on || !bytes.length) return;
      const answer = this.card?.hears(bytes, last, !!(regs[REG.status2] & CRYPTO), this.now);
      if (answer) this.later(SILENCE + (answer.after ?? 0), () => this.hears(answer));
    });
  }

  private hears({ bytes, last = 0 }: Answer): void {
    const { regs } = this;
    if (!(regs[REG.rxMode] & 4)) this.timer = NaN;
    this.later(forBits(bytes.length * 8 - (last ? 8 - last : 0)), () => {
      let kept = [...bytes];
      if (regs[REG.rxMode] & 0x80) {
        if (last || kept.length < 3 || crcA(kept)) this.wrong(BAD_CRC);
        else kept = kept.slice(0, -2);
      }
      for (const b of kept) this.put(b);
      regs[REG.control] = (regs[REG.control] & ~7) | last;
      this.flag(RX);
    });
  }

  /** Proves to the card held to it that it has a key: 12 bytes, which key, for what block, the key and whose it is. */
  private proves(): void {
    const { regs } = this;
    if (this.fifo.length < 12) return;
    const [which, block, ...rest] = this.fifo.splice(0, 12);
    this.later(PROOF / 4, () => {
      if (regs[REG.timerMode] & 0x80) this.start();
      const key = which === 0x60 ? 'A' : 'B';
      const opens = this.on && this.card?.opens(key, block, rest.slice(0, 6), rest.slice(6), this.now);
      // With the wrong key it hears nothing more, and it's for its timer to say so.
      if (!opens) return;
      this.later((PROOF * 3) / 4, () => {
        this.timer = NaN;
        regs[REG.status2] |= CRYPTO;
        this.done();
      });
    });
  }

  /** Whether it has something to say on IRQ. */
  private get asks(): boolean {
    const { regs } = this;
    return !!(regs[REG.comIrq] & regs[REG.comIEn] & 0x7f) || !!(regs[REG.divIrq] & regs[REG.divIEn] & 0x14);
  }

  /** A byte in at MOSI, and the one that went out at MISO with it. */
  private byte(value: number): number {
    const gone = this.out;
    const [reg, reads] = [(value >> 1) & 63, value >> 7];
    this.out = 0;
    if (this.first) this.writes = reads ? -1 : reg;
    else if (this.writes >= 0) this.write(this.writes, value);
    if (this.writes < 0 && reads) this.out = this.read(reg);
    this.first = false;
    return gone;
  }

  private select(on: boolean): void {
    if (on === this.selected) return;
    this.selected = on;
    this.first = true;
    this.writes = -1;
    this.bits = this.out = 0;
    this.miso = 0;
  }

  /** The same without its wires, from a chip that hands it over whole. */
  handed(value: number, at: number): number {
    if (this.asleep || !this.selected) return 0;
    this.to(at);
    return this.byte(value);
  }

  run(io: ChipIO, s: ChipState): void {
    this.hold(s.mem, () => io.wrote());
    const { now } = io;
    const asleep = !io.get(RST);
    if (asleep !== this.asleep) {
      this.asleep = asleep;
      this.now = Math.max(this.now, now);
      this.reset();
      this.fields(this.now);
      if (!asleep) this.wakes();
    }
    this.to(now);
    const { held } = this.around.of(io);
    if (held !== this.held) {
      this.held = held;
      this.fields(this.now);
    }
    this.select(!asleep && !io.get(SDA));
    const clock = io.get(SCK);
    if (clock !== this.clock) {
      this.clock = clock;
      if (this.selected && clock) {
        this.into = ((this.into << 1) | io.get(MOSI)) & 255;
        if (++this.bits === 8) {
          this.bits = 0;
          this.byte(this.into);
        }
      }
    }
    if (this.selected && !clock) this.miso = ((this.out >> (7 - this.bits)) & 1) as 0 | 1;
    io.set(MISO, this.selected ? this.miso : null);

    const [flips, pushes] = [this.regs[REG.comIEn] & 0x80, this.regs[REG.divIEn] & 0x80];
    const level = this.asks === !flips ? 1 : 0;
    io.set(IRQ, asleep || (level && !pushes) ? null : level);
    io.join!(0, (asleep || this.regs[REG.command] & POWER_DOWN ? ASLEEP : this.on ? SENDING : AWAKE) / io.vcc);
    s.wake = Infinity;
    if (!asleep && io.connected?.(IRQ))
      s.wake = Math.min(this.due[0]?.at ?? Infinity, Number.isNaN(this.timer) ? Infinity : this.timer);
  }

  says(): string {
    const uid = this.card?.uid.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
    return [uid && `UID ${uid}`, !this.on && 'Antenna off'].filter(Boolean).join(', ') || 'Nothing on it';
  }
}

export const RC522_MODEL: ChipModel = {
  family: 'HC',
  vcc: VCC,
  gnd: GND,
  minVcc: 2.5,
  maxVcc: 3.6,
  idle: 0,
  clocked: true,
  nonvolatile: UIDS.length * CARD_BYTES,
  inputs: [SDA, SCK, MOSI, RST],
  outputs: [MISO, IRQ],
  bias: [{ pin: RST, volts: (vcc) => vcc, g: 1 / 10e3 }],
  joins: [[VCC, GND]],
  leds: [{ anode: VCC, cathode: GND, vf: 1.8, ohms: 1000 }],
  reads: { mode: 'serial', clock: SCK, data: MOSI, select: SDA, answer: MISO },
  word: (_io, s, value, _channel, _bits, at) => (s.module as Rc522).handed(value, at),
  init: () => ({ module: new Rc522() }),
  eval(io, s) {
    (s.module as Rc522).run(io, s);
  },
};
