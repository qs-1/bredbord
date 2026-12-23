// The listening end of an I2C bus. A part's `I2cDevice` is what it does with its bytes; `I2cTarget` is the
// port in front of it, which follows SDA and SCL edge by edge as a real chip does: a START is SDA falling while
// SCL is high and a STOP is it rising, bits are taken as SCL rises, and SDA only ever changes while SCL is low.
//
// Where a bus has nothing on it but one microcontroller, parts like these and their pull-ups, and nobody has a
// probe on it, the microcontroller works the ports itself (see I2cBus in chips.ts): a screenful of picture is ten
// thousand clocks, which would otherwise each go round the whole circuit.

import type { ChipIO, ChipModel, ChipState } from './chips';

/** Times are the circuit's, seconds. */
export interface I2cDevice {
  /** Whether it answers to this 7-bit address. */
  hears(address: number, now: number): boolean;
  /** It has been called, to be written to or read from. */
  begin?(reading: boolean, now: number): void;
  /** A byte written to it; false to refuse it (no ACK). */
  write(byte: number, now: number): boolean;
  /** The next byte it's asked for. */
  read(now: number): number;
  /** The transfer is over: a STOP, or a START that calls someone. */
  end?(now: number): void;
}

const enum Phase {
  /** Not being spoken to: waits for a START. */
  Idle,
  Address,
  Write,
  Read,
}

export class I2cTarget {
  /** It's holding SDA low: an ACK, or a 0 it's sending. */
  low = false;
  private phase = Phase.Idle;
  /** Bits of the byte so far; the ninth is the ACK. */
  private bits = 0;
  private acc = 0;
  private out = 0;
  private called = false;
  /** Whether the byte just taken is ACKed (or the one just sent was), and what comes after the address. */
  private ack = false;
  private next = Phase.Write;
  private sda = 1;
  private scl = 1;

  constructor(readonly device: I2cDevice) {}

  /** The levels on the bus are now these; returns whether it holds SDA low. */
  step(sda: number, scl: number, now: number): boolean {
    const [wasSda, wasScl] = [this.sda, this.scl];
    this.sda = sda;
    this.scl = scl;
    if (scl && wasScl) {
      if (sda !== wasSda) this.mark(!sda, now);
    } else if (scl) this.sample(sda, now);
    else if (wasScl) this.shift(now);
    return this.low;
  }

  /** A START, or a STOP. */
  private mark(start: boolean, now: number): void {
    if (this.called) this.device.end?.(now);
    this.called = this.low = false;
    this.phase = start ? Phase.Address : Phase.Idle;
    this.bits = this.acc = 0;
  }

  /** SCL has risen: SDA is a bit, or on the ninth, the answer to a byte it sent. */
  private sample(bit: number, now: number): void {
    if (this.phase === Phase.Idle) return;
    if (++this.bits === 9) {
      // The master has had enough when it doesn't ACK.
      if (this.phase === Phase.Read) this.ack = !bit;
      return;
    }
    this.acc = (this.acc << 1) | bit;
    if (this.bits < 8 || this.phase === Phase.Read) return;
    if (this.phase === Phase.Write) {
      this.ack = this.device.write(this.acc, now);
      return;
    }
    this.ack = this.called = this.device.hears(this.acc >> 1, now);
    this.next = this.acc & 1 ? Phase.Read : Phase.Write;
    if (this.called) this.device.begin?.(this.next === Phase.Read, now);
  }

  /** SCL has fallen: SDA may change. */
  private shift(now: number): void {
    if (this.phase === Phase.Idle) return;
    if (this.bits === 8) {
      // The ninth clock: its ACK, or room for the master's.
      this.low = this.phase !== Phase.Read && this.ack;
      return;
    }
    if (this.bits === 9) {
      this.bits = this.acc = 0;
      this.low = false;
      if (!this.ack) {
        this.phase = Phase.Idle;
        return;
      }
      if (this.phase === Phase.Address) this.phase = this.next;
      if (this.phase === Phase.Read) this.out = this.device.read(now);
    }
    if (this.phase === Phase.Read) this.low = !((this.out >> (7 - this.bits)) & 1);
  }
}

/** What an I2C module's model keeps: its port is made with it. */
export interface I2cModule extends I2cDevice {
  readonly port: I2cTarget;
}

/** The pull-ups most breakout boards have on them, ohms. */
const PULL_UP = 4700;

/** The chip model of a module that does nothing but answer on I2C. */
export function i2cModel(spec: {
  vcc: number;
  gnd: number;
  sda: number;
  scl: number;
  minVcc: number;
  /** Fresh at power-on. */
  make: () => I2cModule;
  /** Its other pins, and what it does with them. */
  inputs?: readonly number[];
  outputs?: readonly number[];
  bias?: ChipModel['bias'];
  /** What its pull-ups go to, for a board with a regulator that works its bus from that. Its supply if not said. */
  pullUp?: (vcc: number) => number;
  /** It does things by itself too: `eval` sets `s.wake`. */
  clocked?: boolean;
  /**
   * Run when it gets power, when an input or what's round it changes, and when it's woken. While it's handed whole
   * bytes that isn't at every one of them.
   */
  eval?(io: ChipIO, module: I2cModule, s: ChipState): void;
}): ChipModel {
  const { sda, scl, pullUp = (vcc: number) => vcc } = spec;
  const port = (s: ChipState): I2cTarget => (s.module as I2cModule).port;
  return {
    family: 'CMOS',
    vcc: spec.vcc,
    gnd: spec.gnd,
    inputs: [sda, scl, ...(spec.inputs ?? [])],
    outputs: [sda, ...(spec.outputs ?? [])],
    minVcc: spec.minVcc,
    bias: [...[sda, scl].map((pin) => ({ pin, volts: pullUp, g: 1 / PULL_UP })), ...(spec.bias ?? [])],
    clocked: spec.clocked,
    init: () => ({ module: spec.make() }),
    i2c: { sda, scl, port },
    eval(io, s) {
      io.set(sda, port(s).step(io.get(sda), io.get(scl), io.now) ? 0 : null);
      spec.eval?.(io, s.module as I2cModule, s);
    },
  };
}
