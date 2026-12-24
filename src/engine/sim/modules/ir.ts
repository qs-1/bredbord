// An infrared receiver, a VS1838B, on its legs OUT, GND and VCC, and the little remote control that comes with it.
//
// The remote flashes its LED 38 000 times a second in bursts, in the way NEC made up: a long burst and a gap, then
// the remote's number, that upside down, the key's number and that upside down, eight bits each and the lowest first.
// A burst is always as short, and the gap after it says 0 or 1. While a key is held it sends only a "still" after
// that, every 108 ms. The receiver takes the 38 kHz out, and holds OUT low for as long as a burst lasts.

import type { ChipIO, ChipModel } from '../chips';
import type { ModuleState } from './index';

const [OUT, GND, VCC] = [1, 2, 3];

/** The remote's keys, from its top left, and the number each sends. */
export const REMOTE_KEYS: Readonly<Record<string, number>> = {
  1: 0x45,
  2: 0x46,
  3: 0x47,
  4: 0x44,
  5: 0x40,
  6: 0x43,
  7: 0x07,
  8: 0x15,
  9: 0x09,
  '*': 0x16,
  0: 0x19,
  '#': 0x0d,
  up: 0x18,
  left: 0x08,
  OK: 0x1c,
  right: 0x5a,
  down: 0x52,
};
const REMOTE = 0x00;

/** One burst, the gaps after it for a 0 and a 1, and the long ones at the front, seconds. */
const BURST = 562.5e-6;
const GAP = [BURST, 3 * BURST];
const LEAD = 16 * BURST;
const LEAD_GAP = 8 * BURST;
const STILL_GAP = 4 * BURST;
const EVERY = 0.108;
/** The receiver sees a burst a few of its flashes late, and its end later still, so OUT is low a little too long. */
const LATE = { start: 0.2e-3, end: 0.25e-3 };

/** How long OUT is low, then high, and so on, for a key's number. */
function message(command: number): number[] {
  const bits = [REMOTE, ~REMOTE, command, ~command].flatMap((byte) =>
    Array.from({ length: 8 }, (_, i) => GAP[(byte >> i) & 1]),
  );
  return [LEAD, LEAD_GAP, ...bits.flatMap((gap) => [BURST, gap]), BURST];
}
const STILL = [LEAD, STILL_GAP, BURST];

/** What the remote takes to be sure a key is down. A chip that runs ahead of the circuit hears the first burst on time. */
const NOTICE = 5e-3;
/** The least time between the end of one key's message and the start of another's, seconds. */
const APART = 0.02;

export class IrReceiver implements ModuleState {
  /** The key that's down, and the last that was. */
  key: string | null = null;
  private last: string | null = null;
  /** A key pressed while a message was still going out, which its own is to follow. */
  private due: string | null = null;
  /** When OUT goes the other way: it goes low at the first of these. */
  private edges: number[] = [];
  private next = 0;
  /** When the message being sent, or the last, began. */
  private began = -Infinity;

  /** Brings it to `now`: whether OUT is low, and when it next does something by itself. */
  run(io: ChipIO): { low: boolean; wake: number } {
    const now = io.now + 1e-9;
    const key = Object.keys(REMOTE_KEYS).find((name) => io.pressed?.(name)) ?? null;
    if (key !== this.key) {
      this.key = key;
      if (key) this.last = this.due = key;
    }
    while (this.next < this.edges.length && this.edges[this.next] <= now) this.next++;
    if (this.next === this.edges.length) {
      if (this.due) {
        this.send(message(REMOTE_KEYS[this.due]), Math.max(io.now + NOTICE, (this.edges.at(-1) ?? -Infinity) + APART));
        this.due = null;
      } else if (this.key && now >= this.began + EVERY) this.send(STILL, this.began + EVERY);
    }
    const wake = this.edges[this.next] ?? (this.key ? this.began + EVERY : Infinity);
    return { low: this.next % 2 === 1, wake };
  }

  private send(lengths: readonly number[], at: number): void {
    this.began = at;
    this.next = 0;
    let t = at;
    this.edges = [t + LATE.start];
    lengths.forEach((length, i) => this.edges.push((t += length) + (i % 2 ? LATE.start : LATE.end)));
  }

  says(): string {
    if (!this.last) return 'Press a key of its remote';
    const hex = REMOTE_KEYS[this.last].toString(16).toUpperCase().padStart(2, '0');
    return `${this.key ? 'Getting' : 'Last got'} ${this.last}, number 0x${hex}`;
  }
}

export const IR_MODEL: ChipModel = {
  family: 'HC',
  vcc: VCC,
  gnd: GND,
  minVcc: 2.7,
  maxVcc: 5.5,
  inputs: [],
  outputs: [OUT],
  // It only pulls OUT down; a resistor inside holds it up.
  bias: [{ pin: OUT, volts: (vcc) => vcc, g: 1 / 30e3 }],
  joins: [[VCC, GND]],
  clocked: true,
  init: () => ({ module: new IrReceiver() }),
  eval(io, s) {
    const { low, wake } = (s.module as IrReceiver).run(io);
    io.set(OUT, low ? 0 : null);
    // 0.4 mA for itself.
    io.join!(0, 4e-4 / io.vcc);
    s.wake = wake;
  },
};
