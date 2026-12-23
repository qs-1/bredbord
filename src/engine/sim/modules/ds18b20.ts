// A DS18B20, a thermometer in a transistor's package, on its legs GND, DQ and VDD.
//
// It speaks 1-Wire: a single wire that a resistor holds up and anybody can pull low, so any number of them can share
// it. The program starts by holding it low for 480 µs, and whoever is there answers with a low of their own. After
// that everything goes a bit at a time, in slots the program opens with a short low: it writes a 1 by letting go at
// once and a 0 by holding on, and reads by letting go and looking whether the sensor holds on. Bytes go lowest bit
// first. Each has a number of its own, of 64 bits, which can be asked for or searched for.
//
// It measures only when it's told to, and that takes it up to three quarters of a second.

import type { Bit, ChipIO, ChipModel } from '../chips';
import { Around } from './around';
import type { ModuleState } from './index';
import { noise } from './noise';

const [GND, DQ, VDD] = [1, 2, 3];

/** The commands that say who is meant, and those that say what's wanted of it, by the datasheet's names. */
const ROM = { search: 0xf0, read: 0x33, match: 0x55, skip: 0xcc, alarm: 0xec };
const DO = { convert: 0x44, write: 0x4e, read: 0xbe, copy: 0x48, recall: 0xb8, power: 0xb4 };

/**
 * Seconds. A low this long starts over: a program is asked for 480 µs, and one of these whose clock runs a bit slow
 * has to notice that too.
 */
const RESET = 400e-6;
/** How long after being let go of it says it's there, and for how long. */
const WAITS = 30e-6;
const PRESENT = 120e-6;
/** When in a slot it looks at the wire, and till when it holds on to it for a 0. */
const LOOKS = 30e-6;
const HOLDS = 30e-6;
/** How long measuring takes with all 12 bits, half as long for each one fewer; and how long keeping its settings takes. */
const CONVERTS = 750e-3;
const KEEPS = 10e-3;

/** What the factory left in the memory it keeps: the alarm's two temperatures, 75 and 70 °C, and 12 bits. */
const FACTORY = [0x4b, 0x46, 0x7f] as const;
/** What a byte of memory nobody has written holds. */
const ERASED = 0xff;
/** What it says before it has measured anything: 85 °C, in sixteenths. */
const UNMEASURED = 0x550;

/** The check that ends its number and its scratchpad. */
export function crc8(bytes: readonly number[]): number {
  let crc = 0;
  for (let byte of bytes) for (let i = 0; i < 8; i++, byte >>= 1) crc = (crc >> 1) ^ ((crc ^ byte) & 1 ? 0x8c : 0);
  return crc;
}

/** The number of the one with this id, eight bytes: what it is, one of its own made from the id, and the check. */
export function numberOf(id: string): number[] {
  let hash = 0x811c9dc5;
  for (const c of id) hash = Math.imul(hash ^ c.codePointAt(0)!, 0x01000193);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2c1b3c6d);
  hash ^= hash >>> 13;
  const own = [0x28, hash & 0xff, (hash >>> 8) & 0xff, (hash >>> 16) & 0xff, hash >>> 24, 0, 0];
  return [...own, crc8(own)];
}

/** What it does in a slot: listen to it, send a bit, or say whether it has finished what it was told to do. */
type Slot = 'hear' | Bit | 'done';
/** What it's saying or listening for, slot by slot; it's given each bit it hears. */
type Talk = Generator<Slot, void, Bit>;

export class Ds18b20 implements ModuleState {
  readonly around = new Around('sensor-ds18b20');
  /** Whether it's holding the wire low. */
  low = false;
  wake = Infinity;
  number: readonly number[] = [];
  /** The alarm's temperatures and the setting for how many bits, as they are now; and as it keeps them (see `kept`). */
  private settings: number[] = [];
  private memory: Uint8Array = new Uint8Array(3).fill(ERASED);
  private wrote = (): void => {};
  private io: ChipIO | null = null;

  private talk: Talk | null = null;
  private slot: Slot = 'hear';
  /** What `wake` is for. */
  private due: 'answer' | 'let go' | 'look' | null = null;
  private fell = 0;
  /** When it has finished measuring, or keeping its settings. */
  private busy = -Infinity;
  private raw = UNMEASURED;
  /** What it's measuring, which can be read once it's done. */
  private next: number | null = null;
  private alarm = false;
  private count = 0;
  private now = 0;
  private degrees = 0;
  private loose = false;

  /** Points it at the circuit as it is now, which is put together again with every edit. */
  attach(io: ChipIO, memory: Uint8Array | undefined): void {
    this.io = io;
    this.memory = memory ?? this.memory;
    this.wrote = () => io.wrote();
    this.degrees = this.around.of(io).temperature;
    if (this.number.length) return;
    this.number = numberOf(io.part.id);
    this.settings = this.kept();
  }

  /** What its memory holds. That's kept as how it differs from the factory's, as a new one comes erased. */
  private kept(): number[] {
    return FACTORY.map((byte, i) => byte ^ ERASED ^ this.memory[i]);
  }

  /** Brings it to `now`, with the wire at `level`, which has just risen (1), fallen (-1) or neither (0). */
  run(now: number, level: Bit, moved: -1 | 0 | 1): void {
    this.now = now;
    this.finish();
    if (now >= this.wake) this.act(level);
    if (moved < 0 && !this.low) this.open();
    else if (moved > 0 && now - this.fell >= RESET) {
      // Whatever it was in the middle of, it's to start over.
      this.talk = null;
      this.plan('answer', WAITS);
    }
  }

  private plan(due: Ds18b20['due'], after: number): void {
    this.due = due;
    this.wake = due ? this.now + after : Infinity;
  }

  /** What's due at `wake`. */
  private act(level: Bit): void {
    const { due } = this;
    this.plan(null, 0);
    if (due === 'answer') {
      this.low = true;
      this.plan('let go', PRESENT);
      this.talk = this.session();
      // Its own low isn't a slot, nor long enough to be a reset.
      this.fell = Infinity;
      this.step(0);
    } else if (due === 'let go') this.low = false;
    else if (due === 'look') this.step(level);
  }

  /** The wire has gone low: a slot has begun, if it's in the middle of something. */
  private open(): void {
    this.fell = this.now;
    if (!this.talk) return;
    const { slot } = this;
    if (slot === 'hear') return this.plan('look', LOOKS);
    const bit = slot === 'done' ? this.now >= this.busy : slot;
    if (!bit) {
      this.low = true;
      this.plan('let go', HOLDS);
    }
    this.step(0);
  }

  private step(heard: Bit): void {
    const { value, done } = this.talk!.next(heard);
    if (done) this.talk = null;
    else this.slot = value;
  }

  // ---- what's said, from the reset on ----

  private *hear(): Generator<Slot, number, Bit> {
    let byte = 0;
    for (let i = 0; i < 8; i++) byte |= (yield 'hear') << i;
    return byte;
  }
  private *send(bytes: readonly number[]): Talk {
    for (const byte of bytes) for (let i = 0; i < 8; i++) yield ((byte >> i) & 1) as Bit;
  }

  private *session(): Talk {
    if (!(yield* this.called())) return;
    switch (yield* this.hear()) {
      case DO.convert:
        this.measure();
        break;
      case DO.write:
        for (let i = 0; i < 3; i++) {
          const byte = yield* this.hear();
          // Only two bits of the last one are there to be set.
          this.settings[i] = i < 2 ? byte : (byte & 0x60) | 0x1f;
        }
        return;
      case DO.read:
        return yield* this.send(this.scratchpad());
      case DO.copy:
        this.settings.forEach((byte, i) => (this.memory[i] = byte ^ ERASED ^ FACTORY[i]));
        this.wrote();
        this.busy = this.now + KEEPS;
        break;
      case DO.recall:
        this.settings = this.kept();
        break;
      case DO.power:
        // It has a supply of its own, and doesn't live off the wire.
        for (;;) yield 1;
      default:
        return;
    }
    // Slots read now say 0 until it has finished.
    for (;;) yield 'done';
  }

  /** Listens for who is meant: whether it's this one. */
  private *called(): Generator<Slot, boolean, Bit> {
    const bits = this.number.flatMap((byte) => Array.from({ length: 8 }, (_, i) => ((byte >> i) & 1) as Bit));
    const command = yield* this.hear();
    switch (command) {
      case ROM.skip:
        return true;
      case ROM.read:
        yield* this.send(this.number);
        return true;
      case ROM.match:
        for (const bit of bits) if ((yield 'hear') !== bit) return false;
        return true;
      case ROM.alarm:
      case ROM.search:
        if (command === ROM.alarm && !this.alarm) return false;
        // Each sends its next bit and then the opposite of it, all at once, so the program sees whether they agree;
        // then it says which of them are to go on.
        for (const bit of bits) {
          yield bit;
          yield bit ? 0 : 1;
          if ((yield 'hear') !== bit) return false;
        }
        return true;
      default:
        return false;
    }
  }

  // ---- measuring ----

  private get bits(): number {
    return 9 + ((this.settings[2] >> 5) & 3);
  }

  private measure(): void {
    const step = 2 ** (12 - this.bits);
    const t = Math.min(125, Math.max(-55, this.degrees + 0.015 * noise(this.count++, 0)));
    this.next = Math.round((t * 16) / step) * step;
    this.busy = this.now + CONVERTS / step;
  }

  /** Takes over what it was measuring once it's done. */
  private finish(): void {
    if (this.next === null || this.now < this.busy) return;
    this.raw = this.next;
    this.next = null;
    const whole = this.raw >> 4;
    const [high, low] = this.settings.map((byte) => (byte << 24) >> 24);
    this.alarm = whole >= high || whole <= low;
  }

  private scratchpad(): number[] {
    const bytes = [this.raw & 0xff, (this.raw >> 8) & 0xff, ...this.settings, 0xff, 0x0c, 0x10];
    return [...bytes, crc8(bytes)];
  }

  says(): string {
    const { next, raw, count, io } = this;
    const last = next !== null && io && io.now >= this.busy ? next : raw;
    const doing = !count
      ? 'Hasn’t been told to measure yet, so it would say 85 °C'
      : last === UNMEASURED && next !== null
        ? 'Measuring'
        : `Measured ${(last / 16).toFixed(2).replace('-', '−')} °C`;
    return `${doing}. Its number is ${this.number.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}`;
  }

  trouble(): { message: string } | null {
    const { io } = this;
    if (!io || !io.connected?.(DQ)) return null;
    const volts = io.volts(DQ);
    // While it's held low there's no telling.
    if (Number.isNaN(volts)) this.loose = true;
    else if (volts > 1) this.loose = false;
    return this.loose ? { message: 'Nothing holds DQ up: it needs a 4.7 kΩ resistor to VDD.' } : null;
  }
}

export const DS18B20_MODEL: ChipModel = {
  family: 'HC',
  vcc: VDD,
  gnd: GND,
  minVcc: 3,
  maxVcc: 5.5,
  inputs: [DQ],
  outputs: [DQ],
  clocked: true,
  nonvolatile: 3,
  init: () => ({ module: new Ds18b20() }),
  eval(io, s) {
    const m = s.module as Ds18b20;
    m.attach(io, s.mem);
    m.run(io.now, io.get(DQ), io.rose(DQ) ? 1 : io.fell(DQ) ? -1 : 0);
    io.set(DQ, m.low ? 0 : null);
    s.wake = m.wake;
  },
};
