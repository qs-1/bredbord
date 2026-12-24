// A board with a microcontroller on it (a Raspberry Pi Pico, an ESP32) in the circuit: its chip runs a little ahead of
// the circuit, and every change it makes on a pin that's wired to something lands on the circuit at its own moment, one
// at a time. Where a change on one of those pins could come back to it (wired to another chip that drives pins, or to
// another of its own), the chip stops there until the circuit has answered, so what it reads is what the circuit did. A
// bus from it to a part that reads the bus whole (a screen, an amplifier) is handed over a word at a time when nothing
// else is on those wires.
//
// It has MicroPython on it, with the code from the editor saved as main.py in its file system the way an editor on a
// computer saves it, over the serial port behind its USB socket. That port is the Code panel's serial monitor.

import { SERIAL_KEEP, type PartDoc } from '../../circuit';
import type { BusLink, ChipIO, I2cBus } from '../chips';
import type { I2cTarget } from '../i2c';
import { openVolts } from '../open-pin';
import {
  BYTE,
  I2C,
  I2C_READ,
  I2C_START,
  I2C_STOP,
  I2C_WRITE,
  NO_VOLTS,
  PINS,
  PULLS,
  SAMPLE,
  VOLTS,
  type BoardChanges,
  type BoardCore,
  type BoardPins,
  type BoardSpec,
  type BusTap,
} from './core';

/** How often the voltage on an open one is worked out again, seconds. */
const OPEN_EVERY = 1e-4;
/** The furthest it runs ahead of the circuit, µs: no further than the next thing due in the circuit. */
const AHEAD = 2000;
/** Two moments this close are the same one, µs (a cycle is 8 ns). */
export const SAME = 1e-4;
/** How far two that are wired together may be apart when nothing has passed between them for a while, µs; and for how long. */
const SLACK = 3;
const CALM = 2000;
/** While its program is still being fetched, or it's on its own thread, it looks again this often, seconds. */
export const POLL = 0.005;

/** The code saved on a board with MicroPython as main.py, or null for none. */
export function mainOf(part: PartDoc): string | null {
  if (!part.data) return null;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** The wires it's on: the buses handed over, the pins with something on them, those the circuit sees, and the screens. */
export interface BoardWires {
  /** Counts each change of the wiring. */
  n: number;
  taps: BusTap[];
  wired: number;
  seen: number;
  /** For each tap, the pins of the screen on it. */
  screens: ({ reset: number; command: number; select: number } | undefined)[];
}

/** A MicroPython error's line in main.py, from what it printed. */
const MAIN_LINE = /File "main\.py", line (\d+)/g;

/**
 * Saving main.py: MicroPython's raw REPL (Ctrl-A) takes code ended by Ctrl-D and answers OK, its output,
 * Ctrl-D, its errors, Ctrl-D, then ">". Out of it (Ctrl-B), a soft reset (Ctrl-D) runs main.py.
 */
type Saving = { step: 'boot' | 'raw' | 'write' | 'reboot'; heard: string; since: number };

/** An I2C bus it works by itself (see I2cBus): its pins, how they stand, and since when, µs. */
interface OwnBus {
  bus: I2cBus;
  ports: I2cTarget[];
  sda: number;
  scl: number;
  levels: [number, number];
  since: [number, number];
  rises: [number, number];
  low: [number, number];
  /** Lines the chip holds low between bytes it hands over whole, and when it last did something there, µs. */
  holds: { scl: boolean; at: number };
}

export abstract class BoardRun {
  /** What it has printed on its USB serial port. */
  serial = '';
  /** Why it isn't running, or ''. */
  fault = '';
  /** How far through saving main.py, 0–1, while it is. */
  progress?: number;
  /** The last error MicroPython printed about main.py: its line, and what it said. */
  error: { line: number; text: string } | null = null;

  /** The chip, once it has started here; or on a thread of its own (see pico/apart.ts). */
  protected x: BoardCore | null = null;
  /** Its power-ons and changes of wiring are counted, so what it noted before one is known from what came after. */
  protected runs = 0;
  protected wirings = 0;
  private loading = false;
  protected closed = false;
  protected io!: ChipIO;
  /** Circuit time at its power-on, seconds. */
  protected start = NaN;
  /** Pin changes still to land on the circuit, in time order, `head` the next of the first lot. */
  protected queue: (BoardChanges & { wirings: number })[] = [];
  protected head = 0;
  /** How it drives its pins, as far as the circuit has been told. */
  protected pins: BoardPins = { out: 0, oe: 0, up: 0, down: 0 };
  /** Its pins wired to something, and of those, ones it reads or watches: as masks. */
  private wired = -1;
  private tapped = 0;
  /** When a change on one of the pins the circuit sees last landed, µs. */
  private landed = -1;
  /** Pins another chip can hear or answer on, as a mask; when one last changed, µs, and how soon after the one before. */
  private shared = 0;
  private stirred = -Infinity;
  private apace = Infinity;
  /** When it last changed one that had been still for a while: see `ChipState.spoke`. */
  spoke = -Infinity;
  protected links: readonly BusLink[] = [];
  /** Those of them that are a wire read by its pulses: the pin each is on, and all of those as a mask. */
  private wires: { bit: number; link: BusLink }[] = [];
  private handed = 0;
  private i2c: readonly I2cBus[] = [];
  private buses: OwnBus[] = [];
  /** The pins of those buses, as a mask, and the levels on them. */
  private own = 0;
  private ownLevels = 0;
  private wiredAs = '';
  protected inputs = -1;
  private volts: number[] = [];
  protected held = false;
  private saving: Saving | null = null;
  protected readonly typed: number[] = [];
  private readonly text = new TextDecoder();

  /** The bits that come out on the header. */
  private readonly bits: readonly number[];

  constructor(
    readonly key: string,
    protected readonly part: PartDoc,
    protected readonly board: BoardSpec,
  ) {
    this.bits = board.pins.flatMap((pin, bit) => (pin ? [bit] : []));
  }

  /** Fetches its program and puts a chip in `x` (or on a thread) with it; why there's nothing to run, or ''. */
  protected abstract open(): Promise<string>;
  /** The files to save on it, by name, main.py the last of them; null for none. */
  protected abstract files(): readonly (readonly [name: string, text: string])[] | null;

  /** Text, or bytes, typed into its serial port. */
  type(text: string | Uint8Array): void {
    const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
    for (const b of bytes) this.typed.push(b);
  }

  /** Whether the board's own LED is lit. */
  get led(): boolean {
    return !this.held && !!this.x?.led();
  }

  /** How it keeps up on its own thread: its processor's speed, and its time against the circuit's; 1 is all of it. */
  get keepsUp(): { cpu: number; pace: number } {
    return { cpu: 1, pace: 1 };
  }

  /** Header pins wired to something that its program reads, with nothing holding them. Somebody looking at one is nothing. */
  get unheld(): number[] {
    const { io } = this;
    if (!io || this.held || this.saving || !this.running) return [];
    const loose = this.wired & ~this.tapped & this.loose();
    return this.bits.flatMap((bit) => {
      const pin = this.board.pins[bit];
      return (loose >> bit) & 1 && Number.isNaN(io.volts(pin)) && io.connected?.(pin, 'parts') ? [pin] : [];
    });
  }
  /** The pins its program reads that it holds with nothing: no pull, nor its own output. */
  protected abstract loose(): number;

  /** Whether there's a chip going, here or on a thread of its own (see pico/apart.ts). */
  protected get running(): boolean {
    return !!this.x;
  }

  /** It isn't wanted any more. */
  close(): void {
    this.closed = true;
  }

  /** Brings it up to `io.now`, and returns how long until it next does something, in seconds. */
  step(io: ChipIO): number {
    this.io = io;
    return this.go(io);
  }

  private go(io: ChipIO): number {
    const { x } = this;
    if (!this.running) {
      this.load();
      for (const bit of this.bits) io.set(this.board.pins[bit], null);
      return this.fault ? Infinity : POLL;
    }
    if (Number.isNaN(this.start)) this.start = io.now;
    // Its reset pin held low keeps it in reset, every pin let go.
    if (!io.get(this.board.reset)) {
      if (!this.held) {
        this.held = true;
        this.forget();
        for (const bit of this.bits) {
          io.set(this.board.pins[bit], null);
          this.pull(this.board.pins[bit], false, false);
        }
        for (const bit of this.bits) this.volt(bit, NaN);
      }
      return Infinity;
    }
    if (this.held) {
      this.held = false;
      this.power();
      this.start = io.now;
      this.wired = -1;
      if (this.saving) this.saving = { step: 'boot', heard: '', since: 0 };
    }
    this.rewire();
    let now = (io.now - this.start) * 1e6;
    if (!x) return this.follow(now);
    if (this.land(now)) return this.next(now, true);
    // Still ahead of the circuit: wait for the next change it has, or its own time.
    const over = x.now() - now;
    if (over > SAME) {
      if (!this.woken(now, over)) return this.next(now, false);
      this.start -= over / 1e6;
      now += over;
    }
    // What's on the pin it has just changed hasn't had its say yet: what it answers, or when it's going to.
    if (now === this.landed) return this.next(now, true);
    // Caught up with the circuit: on from here, with what the circuit has on its pins now.
    this.read();
    this.talk(now);
    // Nothing on its pins changes before the next thing due in the circuit, unless it's the chip's own doing.
    const horizon = this.wired ? ((io.horizon?.() ?? Infinity) - this.start) * 1e6 - now : AHEAD;
    const until = now + Math.min(AHEAD, horizon);
    for (const b of this.buses) b.ports = b.bus.ports();
    do {
      x.run(until - x.now());
    } while (this.own && this.answerOwn() && x.now() < until);
    this.tallyOwn();
    const changes = x.take();
    if (changes) this.queue.push({ ...changes, wirings: this.wirings });
    this.listen(x.said());
    if (x.fault) {
      this.fault = x.fault;
      this.x = null;
    }
    return this.next(now, this.land(now));
  }

  /**
   * After it has stopped at a change on a bus of its own: the parts on it answer there and then. True if that was
   * all that changed, so it can go straight on.
   */
  private answerOwn(): boolean {
    const x = this.x!;
    const { words, at: from, n } = x.notes();
    if (!n) return false;
    const { own, pins } = this;
    let alone = true;
    for (let r = from; r < from + n * 8; r += 8) {
      const [out, oe, kind] = [words[r + 3], words[r + 4], words[r + 5]];
      if (kind === I2C) {
        this.wholeStep(words[r + 6], words[r + 7]);
        continue;
      }
      if (kind === BYTE || kind === SAMPLE || kind === VOLTS) {
        alone = false;
        continue;
      }
      if (kind !== PINS || ((out ^ pins.out) & oe & ~own) | ((oe ^ pins.oe) & ~own)) alone = false;
      this.stepOwn(out, oe);
      if (!alone) continue;
      pins.out = out;
      pins.oe = oe;
    }
    if (alone) x.clear();
    return alone;
  }

  /** Works out the levels on its own buses with it driving them so, and what the parts there make of them. */
  private stepOwn(out: number, oe: number): void {
    const x = this.x!;
    const t = x.now();
    const now = this.start + t / 1e6;
    let levels = 0;
    for (const b of this.buses) {
      const held = (g: number): boolean => !!((oe >> g) & 1) && !((out >> g) & 1);
      const scl = held(b.scl) || b.holds.scl ? 0 : 1;
      const sda = this.lines(b, !held(b.sda), scl, now, t);
      levels |= (sda << b.sda) | (scl << b.scl);
    }
    this.ownLevels = levels;
    this.setInputs((this.inputs & ~this.own) | levels);
  }

  /** One of its own buses, with the chip letting SDA go or not and SCL at a level, at `t` µs: the level of SDA. */
  private lines(b: OwnBus, free: boolean, scl: number, now: number, t: number): number {
    const { ports } = b;
    let sda = 0;
    // A part's answer changes SDA, which the others hear too.
    for (let i = 0; i < 3; i++) {
      const next = !free || ports.some((p) => p.low) ? 0 : 1;
      if (i && next === sda) break;
      sda = next;
      for (const p of ports) p.step(sda, scl, now);
    }
    for (let line = 0; line < 2; line++) {
      const level = line ? scl : sda;
      if (level === b.levels[line]) continue;
      if (level) {
        b.rises[line]++;
        b.low[line] += (t - b.since[line]) / 1e6;
      }
      b.levels[line] = level;
      b.since[line] = t;
    }
    return sda;
  }

  /** The chip has done something whole on one of its own buses, up to now: the parts there answer it bit by bit. */
  private wholeStep(what: number, value: number): void {
    const x = this.x!;
    const b = this.buses.find(({ scl, sda }) => scl === ((what >> 8) & 0xff) && sda === what >> 16);
    if (!b) return;
    const act = what & 0xff;
    const end = x.now();
    const from = Math.max(b.holds.at, end - 1000);
    const steps = act === I2C_START ? 4 : act === I2C_STOP ? 3 : 27;
    let n = 0;
    const line = (free: boolean, scl: number): number => {
      const t = from + ((end - from) * ++n) / steps;
      return this.lines(b, free, scl, this.start + t / 1e6, t);
    };
    const clock = (free: boolean): number => {
      line(free, 0);
      const bit = line(free, 1);
      line(free, 0);
      return bit;
    };
    if (act === I2C_START) {
      if (b.holds.scl) line(true, 0);
      line(true, 1);
      line(false, 1);
      line(false, 0);
    } else if (act === I2C_STOP) {
      line(false, 0);
      line(false, 1);
      line(true, 1);
    } else {
      let got = 0;
      for (let i = 7; i >= 0; i--) got = (got << 1) | clock(act === I2C_READ || !!((value >> i) & 1));
      const nack = clock(act === I2C_WRITE || !value);
      x.heard?.(act === I2C_READ ? got : nack ? 256 : 1);
    }
    b.holds = { scl: act !== I2C_STOP, at: end };
  }

  private tallyOwn(): void {
    for (const b of this.buses) {
      if (!b.rises[0] && !b.rises[1]) continue;
      b.bus.tally({ rises: b.rises[0], low: b.low[0] }, { rises: b.rises[1], low: b.low[1] });
      b.rises = [0, 0];
      b.low = [0, 0];
    }
  }

  protected setInputs(v: number): void {
    if (v === this.inputs) return;
    if ((v ^ this.inputs) & this.shared) this.stir((this.io.now - this.start) * 1e6, false);
    this.inputs = v;
    this.x?.inputs(v);
  }

  /** On its own thread: lands what it has done by `now` (µs), and lets it go further. */
  protected follow(_now: number): number {
    return POLL;
  }

  /** How long until the next change lands, or till the chip's own time, seconds; a moment at least once it's changed a pin. */
  protected next(now: number, changed: boolean): number {
    const due = this.queue.length ? this.queue[0].t[this.head] : Infinity;
    const t = Math.min(due, this.pictured(), this.x ? (due < Infinity ? due : this.x.now()) : now + POLL * 1e6);
    return Math.max(t - now, changed ? 0.008 : 0) / 1e6;
  }

  /** When the next picture its thread has drawn is due (see pico/apart.ts). */
  protected pictured(): number {
    return Infinity;
  }

  /** A pin it shares with another chip has changed, by its `own` doing or the other's. */
  private stir(now: number, own: boolean): void {
    const since = now - this.stirred;
    if (since < SAME) return;
    if (since > CALM && own) this.spoke = this.io.now;
    this.apace = since > CALM ? Infinity : Math.min(since, this.apace * 1.1);
    this.stirred = now;
  }

  /**
   * Whether the other chip has just broken a silence, with this one `over` µs ahead of it. Then this one's clock goes
   * on by that much and it hears of it there and then: told late, it would miss a start bit shorter than that.
   */
  private woken(now: number, over: number): boolean {
    if (over > SLACK + SAME || now - this.stirred <= CALM || this.queue.length) return false;
    return this.bits.some(
      (bit) => (this.shared >> bit) & 1 && this.io.get(this.board.pins[bit]) !== ((this.inputs >> bit) & 1),
    );
  }

  /** See `ChipState.slack`: a small part of the time between two changes, while there are any. */
  slack(at: number): number {
    if (!this.x || this.queue.length) return 0;
    const calm = (at - this.start) * 1e6 - this.stirred > CALM;
    return (calm ? SLACK : Math.max(SLACK / 50, Math.min(SLACK, this.apace / 8))) / 1e6;
  }

  private load(): void {
    if (this.loading || this.fault) return;
    this.loading = true;
    this.open()
      .then((why) => {
        this.fault = why;
        if (why || this.closed) return;
        if (this.x && this.files()) this.saving = { step: 'boot', heard: '', since: 0 };
        this.power();
      })
      .catch((err: unknown) => {
        this.fault = `The ${this.board.name} couldn’t start: ${err instanceof Error ? err.message : String(err)}`;
      })
      .finally(() => (this.loading = false));
  }

  protected power(): void {
    this.forget();
    this.runs++;
    this.x?.power();
    this.volts = [];
    this.inputs = -1;
    this.error = null;
  }
  protected forget(): void {
    this.queue.length = this.head = 0;
    this.landed = -1;
    this.pins = { out: 0, oe: 0, up: 0, down: 0 };
  }

  /** Works out again which pins the circuit sees and which buses are handed over, when the wiring has changed. */
  private rewire(): void {
    const { io, x } = this;
    let wired = 0;
    for (const bit of this.bits) if (io.connected?.(this.board.pins[bit])) wired |= 1 << bit;
    const links = io.links ?? [];
    const i2c = (this.x && io.i2c) || [];
    if (wired === this.wired && links === this.links && i2c === this.i2c) return this.rewired(null);
    this.links = links;
    this.i2c = i2c;
    let tapped = 0;
    const bitOf = (pin: number): number => this.board.pins.indexOf(pin);
    const taps = links.map(({ mode, clock, data, select }): BusTap => {
      const tap = { mode, clock: bitOf(clock), data: bitOf(data), select: select ? bitOf(select) : 31 };
      if (mode === 'wire') return tap;
      tapped |= (1 << tap.clock) | (1 << tap.data) | (mode === 'i2s' && select ? 1 << tap.select : 0);
      return tap;
    });
    tapped &= wired;
    this.wires = links.flatMap((link) => (link.mode === 'wire' ? [{ bit: bitOf(link.data), link }] : []));
    this.handed = this.wires.reduce((mask, w) => mask | (1 << w.bit), 0);
    const was = this.buses;
    this.buses = i2c.map((bus) => {
      const [sda, scl] = [bitOf(bus.sda), bitOf(bus.scl)];
      const before = was.find((b) => b.sda === sda && b.scl === scl);
      return {
        ports: [],
        levels: [1, 1],
        since: [0, 0],
        rises: [0, 0],
        low: [0, 0],
        holds: { scl: false, at: 0 },
        ...before,
        bus,
        sda,
        scl,
      } as OwnBus;
    });
    this.own = this.buses.reduce((mask, b) => mask | (1 << b.sda) | (1 << b.scl), 0);
    this.ownLevels = this.buses.reduce((mask, b) => mask | (b.levels[0] << b.sda) | (b.levels[1] << b.scl), 0);
    const seen = wired & ~tapped & ~this.own;
    const screens = links.map(
      ({ screen, select }) =>
        screen && { reset: bitOf(screen.reset), command: bitOf(screen.command), select: bitOf(select) },
    );
    // The circuit is put together again at every edit and press of a button, mostly with these wires as they were.
    const as = JSON.stringify([wired, taps, screens, this.own]);
    const same = this.wired !== -1 && as === this.wiredAs;
    this.wiredAs = as;
    this.wired = wired;
    this.tapped = tapped;
    if (!same) this.wirings++;
    if (x) {
      // It stops where a change could come back to it, so it reads the answer.
      let stop = 0;
      for (const bit of this.bits)
        if (((seen & ~this.handed) >> bit) & 1 && io.answers?.(this.board.pins[bit]) !== false) stop |= 1 << bit;
      this.shared = stop;
      x.watch(taps, seen | this.own, stop | this.own, wired, this.buses);
      // It's ahead of the circuit, which goes on from the last change that has landed unless the wires are others.
      if (!same) this.pins = { ...x.pins() };
    }
    this.rewired(same ? null : { n: this.wirings, taps, wired, seen, screens });
    this.inputs = -1;
    // From here only changes are noted: start the circuit from how the pins are now.
    this.drive(true);
  }

  /** The wires it's on were looked at again: how they are now, or null if they're as they were. */
  protected rewired(_wires: BoardWires | null): void {}

  /** Puts its pins on the circuit as it drives them, and its pulls too if they've changed. */
  private drive(pulls: boolean): void {
    const { io, pins } = this;
    const seen = this.wired & ~this.tapped & ~this.own;
    for (const bit of this.bits) {
      const on = (seen >> bit) & 1;
      if (!on && !pulls) continue;
      const pin = this.board.pins[bit];
      io.set(pin, on && (pins.oe >> bit) & 1 ? (((pins.out >> bit) & 1) as 0 | 1) : null);
      if (pulls) this.pull(pin, !!(on && (pins.up >> bit) & 1), !!(on && (pins.down >> bit) & 1));
    }
  }

  private pull(pin: number, up: boolean, down: boolean): void {
    this.io.pull?.(pin, up);
    this.io.pullDown?.(pin, down);
  }

  /** Puts `volts` on a pin, or lets go of it (NaN): a chip that has a converter for it. */
  protected volt(_bit: number, _volts: number): void {}

  /** Gives the chip the levels on the pins wired to something, and the voltages at its analog inputs. */
  protected read(): void {
    const { io, board } = this;
    let v = board.high;
    for (const bit of this.bits) if ((this.wired >> bit) & 1 && io.get(board.pins[bit])) v |= 1 << bit;
    this.setInputs((v & ~this.own) | this.ownLevels);
    board.analog.forEach((bit, input) => {
      const pin = board.pins[bit];
      const at = (this.wired >> bit) & 1 ? io.volts(pin) : NaN;
      const volts = Number.isFinite(at) ? Math.max(0, Math.min(3.3, at)) : this.aerial(input);
      if (volts === this.volts[input]) return;
      this.volts[input] = volts;
      const steady = io.steady(pin);
      const heading = Number.isFinite(steady) ? Math.max(0, Math.min(3.3, steady)) : volts;
      const rate = io.rate?.(pin) ?? 0;
      this.analog(input, volts, heading, rate ? 1e6 / rate : 0);
    });
  }
  protected analog(input: number, volts: number, heading: number, tau: number): void {
    this.x?.analog(input, volts, heading, tau);
  }

  /** The volts at an analog input with nothing on it: none till the program lets go of the pull-down it may start with. */
  private aerial(input: number): number {
    const { io, pins } = this;
    if (((pins.oe | pins.up | pins.down) >> this.board.analog[input]) & 1) return 0;
    // It moves too slowly for more often than this to matter, and each new one may be a message to its thread.
    const step = Math.floor(io.now / OPEN_EVERY);
    return openVolts(input, step * OPEN_EVERY, 3.3);
  }

  /**
   * Puts on the circuit what's due by `now` (µs): one change on the pins, each settled by the circuit before
   * the next, so whatever reads them sees every edge; true if there was anything.
   */
  protected land(now: number): boolean {
    const { queue } = this;
    let any = false;
    while (queue.length) {
      const { t, words, wirings } = queue[0];
      const r = this.head * 8;
      const at = t[this.head];
      const kind = words[r + 5];
      const { pins } = this;
      let moved = (pins.out ^ words[r + 3]) | (pins.oe ^ words[r + 4]);
      const onWire = kind === PINS && !!(moved & this.handed) && !(moved & this.wired & ~this.handed);
      const word = kind === BYTE || kind === SAMPLE || onWire;
      // Words on a bus handed over go to their reader as soon as they're due, with the ones after them up to
      // the next change on another pin: nothing else sees those wires, so only their order with the pins counts.
      if (!(word && any) && at > now + SAME) break;
      if (!word && any) break;
      if (++this.head === t.length) {
        queue.shift();
        this.head = 0;
      }
      any = true;
      if (onWire) {
        pins.out = words[r + 3];
        pins.oe = words[r + 4];
        this.hand(this.start + at / 1e6);
        this.drive(false);
        continue;
      }
      if (word) {
        // Which bus it was on is only known by how it was wired then.
        if (wirings !== this.wirings) continue;
        const [a, b] = [words[r + 6], words[r + 7]];
        const link = this.links[a & 0xff];
        const when = this.start + at / 1e6;
        if (kind === BYTE) link?.deliver(b & 0xff, 0, 8, when);
        else link?.deliver(b, (a >> 8) & 0xff, a >>> 16, when);
        continue;
      }
      pins.out = words[r + 3];
      pins.oe = words[r + 4];
      if (kind === PULLS) {
        moved |= (pins.up ^ words[r + 6]) | (pins.down ^ words[r + 7]);
        pins.up = words[r + 6];
        pins.down = words[r + 7];
      }
      if (kind === I2C) continue;
      if (kind === VOLTS) this.volt(words[r + 6], words[r + 7] === NO_VOLTS ? NaN : words[r + 7] / 1000);
      if (kind === VOLTS || moved & this.wired & ~this.handed) this.landed = now;
      if (moved & this.shared) this.stir(now, true);
      if (this.handed) this.hand(this.start + at / 1e6);
      this.drive(kind === PULLS);
      break;
    }
    return this.show(now) || any;
  }

  /** Says what level it has each wire at that's read by its pulses, from `at` on: one that stays as it is isn't heard. */
  private hand(at: number): void {
    const { out, oe, up } = this.pins;
    for (const { bit, link } of this.wires) link.deliver((((oe >> bit) & 1 ? out : up) >> bit) & 1, 0, 1, at);
  }

  /** Gives its screens the pictures its thread has drawn that may be shown; true if there were any. */
  protected show(_now: number): boolean {
    return false;
  }

  /** Sends what's been typed, and goes on saving main.py. */
  private talk(now: number): void {
    const x = this.x!;
    if (this.saving) this.save(now);
    if (!x.listens()) return;
    while (this.typed.length && x.put(this.typed[0])) this.typed.shift();
  }

  private save(now: number): void {
    const s = this.saving!;
    if (!this.x!.listens()) return;
    const send = (text: string): void => this.type(text);
    if (s.step === 'boot') {
      // Its prompt, or a moment's quiet after the port opens (main.py may already be running).
      if (!s.since) s.since = now;
      if (!s.heard.includes('>>> ') && now - s.since < this.board.prompt) return;
      s.step = 'raw';
      s.heard = '';
      send('\r\x03\x03\x01');
    } else if (s.step === 'raw') {
      if (!s.heard.includes('raw REPL; CTRL-B to exit\r\n>')) return;
      s.step = 'write';
      s.heard = '';
      const all = this.files() ?? [];
      send(
        `${all.map(([name, text]) => `f=open('${name}','w')\nf.write(${JSON.stringify(text)})\nf.close()\n`).join('')}\x04`,
      );
      this.progress = 0.5;
    } else if (s.step === 'write') {
      // OK, nothing printed, Ctrl-D, its errors, Ctrl-D, ">".
      const end = s.heard.lastIndexOf('\x04>');
      if (end < 0) return;
      const said = s.heard.slice(0, end);
      s.step = 'reboot';
      s.heard = '';
      this.progress = undefined;
      const error = said.split('\x04')[1] ?? '';
      if (error.trim()) this.print(`Couldn’t save main.py: ${error.trim()}\n`);
      // Out of the raw REPL, then a soft reset runs main.py.
      send('\x02\x04');
    }
  }

  /** Takes what it's printed on its serial port. */
  protected listen(bytes: Uint8Array): void {
    if (!bytes.length) return;
    const text = this.text.decode(bytes, { stream: true });
    // While main.py is being saved, what it says is the REPL's, not the program's, till the soft reset.
    const saving = this.saving;
    if (!saving) return this.print(text);
    saving.heard += text;
    const from = saving.step === 'reboot' ? saving.heard.indexOf('MPY: soft reboot') : -1;
    if (from < 0) return;
    this.saving = null;
    this.print(saving.heard.slice(from));
  }

  private print(text: string): void {
    const s = this.serial + text;
    this.serial = s.length > SERIAL_KEEP ? s.slice(s.length - SERIAL_KEEP) : s;
    if (text.includes('soft reboot')) this.error = null;
    if (!text.includes('main.py') && !text.includes('Error')) return;
    // The last line of a traceback about main.py says what went wrong.
    const tail = this.serial.slice(-2000);
    const lines = [...tail.matchAll(MAIN_LINE)];
    const last = lines.at(-1);
    if (!last) return;
    const after = tail.slice(last.index).split(/\r?\n/);
    const message = after.find((l, i) => i > 0 && /^\w*(Error|Exception)\b/.test(l.trim()));
    if (message) this.error = { line: Number(last[1]), text: message.trim() };
  }
}
