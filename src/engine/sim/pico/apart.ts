// A Pico on a thread of its own (worker.ts), for programs that are played. One that keeps its processor busy, as Doom
// does, takes most of a computer's core: in step with the circuit on the page's thread it would leave little for
// drawing, and slow down with it.
//
// The circuit says how far the chip may go (`to`), a little ahead of itself, and what's on its pins. The chip runs up
// to there and sends back what it did in batches, each change with its time, for the circuit to land in order. Its
// time keeps to the circuit's clock. If this thread can't run the whole chip that fast, its processor is slowed
// (and only that: timers, sound and buses keep time), by as little as it takes.
//
// A screen with every signal on the chip's pins has its controller run here too, from the bus as the chip drives it:
// hundreds of thousands of bytes a second then come out as a few dozen pictures.

import type { Jit } from 'rp2040-wasm/jit';
import { freshTft, resetTft, tftByte, type TftState } from '../tft';
import { BYTE, PINS, PULLS, type BoardChanges, type BusTap } from '../board/core';
import { makePico, picoSerialOut, powerPico, takeChanges, watchPico, type PicoExports } from './core';

/** How its pins are wired, by GPIO. */
export interface PicoWires {
  /** Counts each change of the wiring: what it sends says which it's from. */
  n: number;
  taps: BusTap[];
  /** The pins wired to something, and of those the ones whose changes the circuit sees. */
  wired: number;
  seen: number;
  /** For each tap, the pins of the screen on it and its state, if its controller is to run here. */
  screens: ({ reset: number; command: number; select: number; tft?: TftState } | null)[];
}

/** What the circuit tells it, done in this order. */
export interface ToPico {
  start?: { core: WebAssembly.Module; rom: Uint8Array; uf2: Uint8Array };
  /** Powers it on, or lets it out of reset: its time starts at 0. What it sends from there on is marked with this. */
  run?: number;
  wires?: PicoWires;
  /** The level on each wired pin. */
  inputs?: number;
  /** ADC inputs: the channel, its volts now, and where they're heading. */
  adc?: [number, number, number][];
  /** Typed into its serial port. */
  typed?: Uint8Array;
  /** Screens (by tap) that have just been switched on. */
  fresh?: number[];
  /** How far it may go, µs of its time. */
  to?: number;
}

/** What's on the screen on a tap. It can be shown at once, if the changes on the pins up to `t` µs have landed. */
export interface PicoPicture {
  tap: number;
  t: number;
  tft: TftState;
}

export interface FromPico {
  /** The first thing it says: whether it has started, and if not, why ('' if the file isn't a program for it). */
  started?: boolean;
  why?: string;
  /** What it did up to `to` µs, the changes in time order; `run` and `wires` are the ones it was on. */
  did?: {
    run: number;
    wires: number;
    to: number;
    changes: BoardChanges | null;
    pictures: PicoPicture[];
    serial: Uint8Array | null;
    out: number;
    oe: number;
    /** How fast its processor goes: 1 is as fast as a real one. */
    cpu: number;
  };
}

/** The most it runs before looking for news from the circuit: of this thread's time, ms, and of its own, µs. */
const TURN = 8;
const STEP = 2000;
/** How much of this thread it may take, and the slowest its processor goes. */
const SHARE = 0.85;
const CPU_LEAST = 0.25;
/** It looks at how it's keeping up this often, µs of its time; waiting this long, ms, the circuit was paused. */
const LOOK = 50_000;
const PAUSED = 200;
/** Further behind where it may go than this, µs, it's about to hold the circuit up. */
const LATE = 45_000;
/**
 * Two pictures of a screen are at least this far apart, ms. One is sent when the next is started, or once nothing has
 * been drawn for QUIET ms; while something is, what there is of it is only shown after HALF_DRAWN.
 */
const PICTURE = 15;
const QUIET = 60;
const HALF_DRAWN = 400;
/** Memory write: where a program starts drawing. */
const RAMWR = 0x2c;

interface Screen {
  reset: number;
  command: number;
  select: number;
  tft: TftState;
  /** The count of changes in the picture last sent, and when that was, ms. */
  sent: number;
  at: number;
  /** The count when it was last looked at, and when that had last changed, ms. */
  seen: number;
  drawn: number;
}

export class PicoApart {
  private x: PicoExports | null = null;
  private jit: Jit | null = null;
  private run = 0;
  private to = 0;
  private going = false;
  private typed: number[] = [];
  private wires: PicoWires = { n: 0, taps: [], wired: 0, seen: 0, screens: [] };
  private inputs = 0;
  private given = -1;
  private screens: (Screen | null)[] = [];
  /** The pins only its screens are on: the circuit needn't hear every change there. */
  private quiet = 0;
  /** How it drives its pins, and what the circuit was last told. */
  private pins = { out: 0, oe: 0, up: 0, down: 0 };
  private told = { out: 0, oe: 0, at: 0 };
  /** What's to be sent: `n` changes. */
  private t = new Float64Array(4096);
  private words = new Uint32Array(4096 * 8);
  private n = 0;
  private pictures: PicoPicture[] = [];
  private cpu = 1;
  /** Since it last looked at how it keeps up: time spent running it, ms, its own time, µs, and where it was. */
  private busy = 0;
  private did = 0;
  private since = { at: 0, to: 0, compiling: 0 };
  private idle = 0;

  constructor(
    private readonly post: (m: FromPico, give: Transferable[]) => void,
    /** Calls back once any news from the circuit has been heard. */
    private readonly later: (fn: () => void) => void,
  ) {}

  async hear(ask: ToPico): Promise<void> {
    if (ask.start) {
      const { core, rom, uf2 } = ask.start;
      try {
        const chip = await makePico(core, rom, uf2);
        if (!chip) return this.post({ started: false, why: '' }, []);
        this.x = chip.x;
        this.jit = chip.jit;
      } catch (err) {
        return this.post({ started: false, why: err instanceof Error ? err.message : String(err) }, []);
      }
      this.post({ started: true }, []);
    }
    const { x } = this;
    if (!x) return;
    if (ask.run !== undefined) {
      this.run = ask.run;
      this.to = this.n = 0;
      this.pictures = [];
      this.typed = [];
      powerPico(x);
      this.look();
      this.rewire(this.wires);
    }
    if (ask.wires) this.rewire(ask.wires);
    if (ask.inputs !== undefined) this.inputs = ask.inputs;
    for (const [ch, volts, heading] of ask.adc ?? []) x.rp_adc_input(ch, volts, heading, 0);
    if (ask.typed) for (const b of ask.typed) this.typed.push(b);
    for (const tap of ask.fresh ?? []) {
      const s = this.screens[tap];
      if (s) Object.assign(s, { tft: freshTft(), sent: 0 });
    }
    if (ask.to !== undefined) {
      if (!this.going && performance.now() - this.idle > PAUSED) this.look();
      this.to = ask.to;
    }
    if (!this.going && x.rp_now_us() < this.to) {
      this.going = true;
      this.later(this.work);
    }
  }

  private rewire(wires: PicoWires): void {
    const x = this.x!;
    this.wires = wires;
    this.given = -1;
    watchPico(x, wires.taps, wires.seen, 0);
    this.quiet = 0;
    this.screens = wires.screens.map((pins, i) => {
      if (!pins) return null;
      for (const g of [pins.reset, pins.command, pins.select]) this.quiet |= 1 << g;
      const was = this.screens[i];
      const tft = was?.tft ?? pins.tft ?? freshTft();
      return { ...pins, tft, sent: was?.sent ?? tft.seq, at: was?.at ?? 0, seen: tft.seq, drawn: was?.drawn ?? 0 };
    });
    // From here only changes are noted: the circuit starts from how the pins are now.
    this.pins = { out: x.rp_pin_out(), oe: x.rp_pin_oe(), up: x.rp_pull_up(), down: x.rp_pull_down() };
    this.tellPins(x.rp_now_us(), PULLS);
  }

  private readonly work = (): void => {
    const x = this.x!;
    const began = performance.now();
    const from = x.rp_now_us();
    let now = from;
    while (now < this.to) {
      while (this.typed.length && x.rp_serial_open() && x.rp_serial_put(this.typed[0])) this.typed.shift();
      this.levels();
      const hz = x.rp_clk_sys() || 12e6;
      x.rp_run(Math.max(1, Math.round((Math.min(STEP, this.to - now) * hz) / 1e6)));
      this.jit!.pump();
      const changes = takeChanges(x);
      if (changes) this.take(changes);
      const then = now;
      now = x.rp_now_us();
      // With its clock stopped its time stands still.
      if (now === then) now = this.to;
      if (performance.now() - began > TURN) break;
    }
    const ended = performance.now();
    this.busy += ended - began;
    this.did += now - from;
    if (this.did >= LOOK) this.adapt(now, ended);
    this.send(now, ended);
    this.going = now < this.to;
    if (this.going) this.later(this.work);
    else this.idle = ended;
  };

  /** What's on its pins: what the circuit puts there, and its own levels where it drives them. */
  private levels(): void {
    const x = this.x!;
    const oe = x.rp_pin_oe() & this.wires.wired;
    const v = (this.inputs & ~oe) | (x.rp_pin_out() & oe);
    if (v === this.given) return;
    this.given = v;
    x.rp_pins_ext((this.wires.wired | (1 << 24)) >>> 0);
    x.rp_set_inputs((v | (1 << 24)) >>> 0);
  }

  /** Keeps its processor as fast as lets its time keep up with the circuit's. */
  private adapt(now: number, at: number): void {
    // (Compiling a part of the program it's new to happens once.)
    const load = ((this.busy - (this.jit!.stats.ms - this.since.compiling)) * 1000) / this.did;
    // The circuit may be going slower than real time, and then there's more time to run it.
    const asked = (this.to - this.since.to) / 1000 / Math.max(1, at - this.since.at);
    let by = SHARE / Math.max(0.2, Math.min(1, asked)) / Math.max(load, 0.01);
    if (this.to - now > LATE) by = Math.min(by, 1) * 0.95;
    const cpu = Math.max(CPU_LEAST, Math.min(1, this.cpu * Math.max(0.8, Math.min(1.08, by))));
    if (cpu !== this.cpu) {
      this.cpu = cpu;
      this.x!.rp_slow(Math.round(256 / cpu) - 256);
    }
    this.look();
  }
  private look(): void {
    this.busy = this.did = 0;
    this.since = { at: performance.now(), to: this.to, compiling: this.jit!.stats.ms };
  }

  /** Runs the screens on what it did, and keeps the rest for the circuit. */
  private take({ t, words }: BoardChanges): void {
    const { screens, pins } = this;
    for (let i = 0; i < t.length; i++) {
      const r = i * 8;
      const kind = words[r + 5];
      if (kind === BYTE) {
        const tap = words[r + 6] & 0xff;
        const s = screens[tap];
        if (!s) this.keep(t[i], words, r);
        else if (this.level(s.reset) && !this.level(s.select)) {
          const command = !this.level(s.command);
          const b = words[r + 7] & 0xff;
          // Starting to draw again, so what's there is whole: the moment to look at it.
          if (command && b === RAMWR) this.picture(tap, s, PICTURE);
          tftByte(s.tft, !command, b);
        }
        continue;
      }
      if (kind !== PINS && kind !== PULLS) {
        this.keep(t[i], words, r);
        continue;
      }
      pins.out = words[r + 3];
      pins.oe = words[r + 4];
      if (kind === PULLS) {
        pins.up = words[r + 6];
        pins.down = words[r + 7];
      }
      for (const s of screens) {
        if (!s) continue;
        const reset = !this.level(s.reset);
        if (reset && !s.tft.reset) resetTft(s.tft);
        s.tft.reset = reset;
      }
      const { told, quiet } = this;
      if (kind === PULLS || ((pins.out ^ told.out) | (pins.oe ^ told.oe)) & ~quiet) this.tellPins(t[i], kind);
    }
  }

  /** The level on a pin of its own that only a part that listens is on. */
  private level(gpio: number): boolean {
    const { out, oe, up } = this.pins;
    return !!((((oe >> gpio) & 1 ? out : up) >> gpio) & 1);
  }

  private keep(t: number, words: ArrayLike<number>, from: number): void {
    if (this.n === this.t.length) {
      const [was, wasWords] = [this.t, this.words];
      this.t = new Float64Array(was.length * 2);
      this.words = new Uint32Array(wasWords.length * 2);
      this.t.set(was);
      this.words.set(wasWords);
    }
    this.t[this.n] = t;
    const to = this.n++ * 8;
    for (let k = 3; k < 8; k++) this.words[to + k] = words[from + k];
  }

  private tellPins(t: number, kind: number): void {
    const { out, oe, up, down } = this.pins;
    this.keep(t, [0, 0, 0, out, oe, kind, up, down], 0);
    this.told = { out, oe, at: t };
  }

  /** Sends screen `s`'s picture if it's changed, and `gap` ms after the last one at the soonest. */
  private picture(tap: number, s: Screen, gap: number): void {
    const { tft } = s;
    const at = performance.now();
    if (tft.seq === s.sent || at - s.at < gap) return;
    s.sent = tft.seq;
    s.at = at;
    this.pictures.push({ tap, t: this.told.at, tft: { ...tft, ram: tft.ram.slice() } });
  }

  private send(to: number, at: number): void {
    const { pins, told } = this;
    if (pins.out !== told.out || pins.oe !== told.oe) this.tellPins(to, PINS);
    // A program that draws once and stops, or bits at a time.
    this.screens.forEach((s, tap) => {
      if (!s) return;
      if (s.tft.seq !== s.seen) Object.assign(s, { seen: s.tft.seq, drawn: at });
      this.picture(tap, s, at - s.drawn > QUIET ? PICTURE : HALF_DRAWN);
    });
    const give: Transferable[] = [];
    let changes: BoardChanges | null = null;
    if (this.n) {
      changes = { t: this.t.slice(0, this.n), words: this.words.slice(0, this.n * 8) };
      give.push(changes.t.buffer, changes.words.buffer);
      this.n = 0;
    }
    const pictures = this.pictures;
    this.pictures = [];
    for (const p of pictures) give.push(p.tft.ram.buffer);
    const said = picoSerialOut(this.x!);
    const serial = said.length ? said : null;
    this.post(
      {
        did: {
          ...{ run: this.run, wires: this.wires.n, to, changes, pictures, serial, cpu: this.cpu },
          ...{ out: this.x!.rp_pin_out(), oe: this.x!.rp_pin_oe() },
        },
      },
      give,
    );
  }
}
