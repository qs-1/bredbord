// A USB serial adapter: what's on its wires goes to a terminal, and what's typed there comes out of it. USB powers it,
// and its VCC pin gives out 5 V. Its speed, in baud, is the part's value.

import { speedOf } from '../../parts';
import { Terminal } from '../../terminal';
import type { Bit, ChipModel } from '../chips';
import { frame, SerialReader, type Framing } from '../serial';
import type { ModuleState } from './index';

/** In the order they are on most adapters and on the cables with a plug for them. */
export const USB_SERIAL_PIN = { gnd: 1, cts: 2, vcc: 3, txd: 4, rxd: 5, dtr: 6 } as const;
const PIN = USB_SERIAL_PIN;
/** So many bytes in the last eight ending wrong is no accident. */
const WRONG = 3;
/** Changes closer together than this many bits are from something faster. */
const SHORT = 0.7;

export class UsbSerial implements ModuleState {
  readonly terminal = new Terminal();
  private readonly reader = new SerialReader();
  /** What has yet to be sent, and when the byte under way is done. */
  private queue: number[] = [];
  private busy = -Infinity;
  private edges: [at: number, level: number][] = [];
  /** What it's been told is coming in, when it's handed its wire. */
  arriving: [at: number, level: number][] = [];
  /** Which of the last bytes ended wrong, as bits, with two for each change that came too soon after the last. */
  private wrong = 0;
  private changed = -Infinity;
  private level = 1;
  baud = 19200;
  /** How many bytes have come and gone, for the lights that wink at each. */
  heard = 0;
  sent = 0;
  private held = false;

  setBaud(baud: number): void {
    if (baud === this.baud) return;
    this.baud = baud;
    this.wrong = 0;
  }

  type(text: string | Uint8Array): void {
    const bytes = typeof text === 'string' ? [...text].map((c) => c.charCodeAt(0) & 0xff) : text;
    for (const byte of bytes) {
      // Ctrl-C is wanted now, not after all that's still to be sent.
      if (byte === 3) this.queue = [3];
      else this.queue.push(byte);
    }
  }

  /** How much of what was typed has yet to go. */
  get waiting(): number {
    return this.queue.length;
  }

  says(): string {
    const { waiting } = this;
    return waiting > 1
      ? `${this.baud} baud, ${waiting} letters to send${this.held ? ', waiting for CTS' : ''}`
      : `${this.baud} baud`;
  }

  trouble(): { message: string } | null {
    let count = 0;
    for (let w = this.wrong; w; w &= w - 1) count++;
    return count < WRONG ? null : { message: `What comes in on RXD isn’t at ${this.baud} baud.` };
  }

  private get framing(): Framing {
    return { bit: 1 / this.baud, data: 8, stops: 1 };
  }

  /** Goes on to `now`, with RXD at `rxd` unless that's being handed over. */
  listen(rxd: number | null, now: number): void {
    const how = this.framing;
    while (this.arriving.length && this.arriving[0][0] <= now) {
      const [at, level] = this.arriving.shift()!;
      this.change(level, at);
    }
    if (rxd !== null && !this.arriving.length) this.change(rxd, now);
    this.take(this.reader.look(now, how));
  }

  private change(level: number, at: number): void {
    const how = this.framing;
    if (level !== this.level) {
      if (at - this.changed < SHORT * how.bit) this.wrong = ((this.wrong << 2) | 3) & 0xff;
      this.changed = at;
      this.level = level;
    }
    this.take(this.reader.change(level, at, how));
  }

  private take(got: ReturnType<SerialReader['look']>): void {
    if (!got) return;
    this.heard++;
    this.wrong = ((this.wrong << 1) | (got.framing ? 1 : 0)) & 0xff;
    this.terminal.write([got.value]);
  }

  /** What it sends next, if it may: the changes on its TXD. */
  send(go: boolean, now: number): void {
    this.held = !go;
    if (now < this.busy - 1e-9 || !go || !this.queue.length) return;
    const { edges, end } = frame(this.queue.shift()!, now, this.framing);
    this.edges.push(...edges);
    this.busy = end;
    this.sent++;
  }

  /** The changes on TXD that are due by `until`. */
  due(until: number): [at: number, level: number][] {
    let n = 0;
    while (n < this.edges.length && this.edges[n][0] <= until + 1e-9) n++;
    return this.edges.splice(0, n);
  }

  next(): number {
    const how = this.framing;
    const from = this.reader.due(how);
    const reads = from < Infinity || !this.arriving.length ? from : this.arriving[0][0] + 9.5 * how.bit;
    const sends = this.queue.length && !this.held ? this.busy : Infinity;
    return Math.min(reads, sends, this.edges[0]?.[0] ?? Infinity);
  }
}

export const USB_SERIAL_MODEL: ChipModel = {
  family: 'HC',
  vcc: PIN.vcc,
  gnd: PIN.gnd,
  inputs: [PIN.rxd, PIN.cts],
  outputs: [PIN.txd, PIN.dtr],
  clocked: true,
  taps: true,
  bares: [PIN.txd],
  reads: { mode: 'wire', clock: PIN.rxd, data: PIN.rxd, select: 0 },
  init: () => ({ module: new UsbSerial(), wake: Infinity }),
  word(_io, s, level, _channel, _bits, at) {
    const its = s.module as UsbSerial;
    its.arriving.push([at, level]);
    s.wake = Math.min(s.wake ?? Infinity, its.next());
  },
  eval(io, s) {
    const its = s.module as UsbSerial;
    its.setBaud(speedOf(io.part));
    // With nothing on them, RXD is at rest and nobody minds what it sends.
    io.pull?.(PIN.rxd, true);
    its.listen(io.handed ? null : io.get(PIN.rxd), io.now);
    its.send(!io.connected?.(PIN.cts) || !io.get(PIN.cts), io.now);
    const link = io.links?.find((l) => l.data === PIN.txd);
    // Whoever's at the other end can be told of the whole byte at once, if nobody's looking at the wire.
    if (link) for (const [at, level] of its.due(Infinity)) link.deliver(level, 0, 0, at);
    const now = its.due(io.now).pop();
    if (now) s.q = now[1] ^ 1;
    io.set(PIN.txd, link ? 1 : ((s.q ^ 1) as Bit));
    io.set(PIN.dtr, 0);
    s.wake = Math.max(its.next(), io.now);
  },
};
