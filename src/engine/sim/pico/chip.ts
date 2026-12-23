// A Raspberry Pi Pico in the circuit: its RP2040 (the rp2040-wasm package's core, its block compiler
// and boot ROM) runs a little ahead of the circuit, and every change it makes on a pin that's wired
// to something lands on the circuit at its own moment, one at a time. Where a change on one of those pins
// could come back to it (wired to another chip that drives pins, or to another of its own), the chip stops
// there until the circuit has answered, so what it reads is what the circuit did. A bus from it to a part that reads the bus whole (a screen, an amplifier)
// is handed over a word at a time when nothing else is on those wires.
//
// A program that's played (it says which keys it takes) runs on a thread of its own, if nothing it's wired to
// answers it: see apart.ts.
//
// It's powered over USB from a computer that opens its USB serial port, which is the Code panel's serial
// monitor. The flash holds a UF2 image: MicroPython, with the code from the editor saved as main.py in its
// file system the way an editor on a computer saves it; another example program; or a file of the person's.

import { SERIAL_KEEP, type Id, type PartDoc } from '../../circuit';
import { PICO_PIN_NAMES, PICO_POWER } from '../../parts';
import type { BusLink, ChipIO, ChipModel, I2cBus } from '../chips';
import type { I2cTarget } from '../i2c';
import { openVolts } from '../open-pin';
import type { Jit } from 'rp2040-wasm/jit';
import type { FromPico, PicoPicture, ToPico } from './apart';
import {
  BYTE,
  makePico,
  PINS,
  picoSerialOut,
  powerPico,
  PULLS,
  SAMPLE,
  takeChanges,
  watchPico,
  type PicoChanges,
  type PicoExports,
  type PicoTap,
} from './core';
import { readProgram } from './program';

export { picoSerialOut, type PicoExports } from './core';

/** Header pin (1–40) of each GPIO; 0 for those only on the board: 23 (power save), 24 (VBUS sense), 25 (LED), 29 (VSYS/3). */
export const PICO_GPIO_PIN: readonly number[] = Array.from(
  { length: 30 },
  (_, g) => PICO_PIN_NAMES.indexOf(`GP${g}`) + 1,
);
const HEADER_GPIOS = PICO_GPIO_PIN.flatMap((pin, gpio) => (pin ? [gpio] : []));
const RUN = PICO_PIN_NAMES.indexOf('RUN') + 1;
export const PICO_LED_GPIO = 25;
const VBUS_SENSE = 24;
/** ADC inputs 0–2 are GP26–28; 3 is VSYS through a divider of 3. */
const ADC_GPIO = 26;
/** How often the voltage on an open one is worked out again, seconds. */
const OPEN_EVERY = 1e-4;

/** The furthest it runs ahead of the circuit, µs: no further than the next thing due in the circuit. */
const AHEAD = 2000;
/** Two moments this close are the same one, µs (a cycle is 8 ns). */
const SAME = 1e-4;
/** How far two that are wired together may be apart when nothing has passed between them for a while, µs; and for how long. */
const SLACK = 3;
const CALM = 2000;
/** While its program is still being fetched, or it's on its own thread, it looks again this often, seconds. */
const POLL = 0.005;

/** The programs it comes with, by name, as the part's `state` picks them. MicroPython is the first. */
export const PICO_FIRMWARE = ['micropython', 'doom'] as const;
export type PicoFirmware = (typeof PICO_FIRMWARE)[number];

/** Where the core, its boot ROM and the programs come from: the app fetches them, tests read them from disk. */
export interface PicoFiles {
  core(): Promise<WebAssembly.Module>;
  rom(): Promise<Uint8Array>;
  firmware(name: PicoFirmware): Promise<Uint8Array>;
  /** The files a program needs saved beside it: the drivers it imports, by name. */
  drivers?(code: string): ReadonlyMap<string, string>;
  /** A thread that runs worker.ts, where there are such. */
  thread?(): PicoThread | null;
}
export type PicoThread = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;

/** How far ahead of the circuit one on its own thread is let go, seconds: enough to last till the next frame. */
let lead = 0.05;
export function setPicoLead(seconds: number): void {
  lead = seconds;
}

let files: PicoFiles | null = null;
export function setPicoFiles(f: PicoFiles): void {
  files = f;
}

/** UF2 files loaded for a Pico this session: not saved with the circuit, which only says what it runs. */
const own = new Map<Id, { bytes: Uint8Array; name: string; n: number }>();
let ownCount = 0;
export function setOwnUf2(id: Id, file: { bytes: Uint8Array; name: string } | null): void {
  if (file) own.set(id, { ...file, n: ++ownCount });
  else own.delete(id);
}
export const ownUf2 = (id: Id): { bytes: Uint8Array; name: string } | null => own.get(id) ?? null;

/** A chip with `uf2` in its flash, or null if it holds nothing for the flash. Not powered yet. */
export async function startPico(uf2: Uint8Array | PicoFirmware): Promise<{ x: PicoExports; jit: Jit } | null> {
  return makePico(...(await fetchPico(uf2)));
}

async function fetchPico(uf2: Uint8Array | PicoFirmware): Promise<[WebAssembly.Module, Uint8Array, Uint8Array]> {
  if (!files) throw new Error('The Pico’s core isn’t available here');
  return Promise.all([files.core(), files.rom(), typeof uf2 === 'string' ? files.firmware(uf2) : uf2]);
}

export const picoFirmware = (part: PartDoc): PicoFirmware => PICO_FIRMWARE[part.state ?? 0] ?? PICO_FIRMWARE[0];

/** The code saved on a MicroPython Pico as main.py, or null for none. */
export function picoMain(part: PartDoc): string | null {
  if (!part.data) return null;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** What it was started from: changing any of it starts it again. */
function imageKey(part: PartDoc): string {
  const file = own.get(part.id);
  if (file) return `own:${file.n}`;
  const firmware = picoFirmware(part);
  return firmware === 'micropython' ? `${firmware}:${part.data ?? ''}` : firmware;
}

/** A MicroPython error's line in main.py, from what it printed. */
const MAIN_LINE = /File "main\.py", line (\d+)/g;

/**
 * Saving main.py: MicroPython's raw REPL (Ctrl-A) takes code ended by Ctrl-D and answers OK, its output,
 * Ctrl-D, its errors, Ctrl-D, then ">". Out of it (Ctrl-B), a soft reset (Ctrl-D) runs main.py.
 */
type Saving = { step: 'boot' | 'raw' | 'write' | 'reboot'; heard: string; since: number };

/** An I2C bus it works by itself (see I2cBus): its GPIOs, how they stand, and since when, µs. */
interface OwnBus {
  bus: I2cBus;
  ports: I2cTarget[];
  sda: number;
  scl: number;
  levels: [number, number];
  since: [number, number];
  rises: [number, number];
  low: [number, number];
}

export class PicoRun {
  /** What it has printed on its USB serial port. */
  serial = '';
  /** Why it isn't running, or ''. */
  fault = '';
  /** How far through saving main.py, 0–1, while it is. */
  progress?: number;
  /** The last error MicroPython printed about main.py: its line, and what it said. */
  error: { line: number; text: string } | null = null;

  private x: PicoExports | null = null;
  private jit: Jit | null = null;
  /** Its own thread instead, once it has started there; what it's to be told next; and how far it has got, µs. */
  private thread: PicoThread | null = null;
  private tell: ToPico = {};
  private reached = 0;
  private asked = 0;
  /** Its power-ons and changes of wiring are counted, so what it sent before one is known from what it sent after. */
  private runs = 0;
  private wirings = 0;
  /** The fastest its processor goes there, 1 being a real one, and how fast its time goes by the circuit's. */
  private cpu = 1;
  private pace = 1;
  private last = NaN;
  private screens: (object | null | undefined)[] = [];
  private loading = false;
  private closed = false;
  private io!: ChipIO;
  /** Circuit time at its power-on, seconds. */
  private start = NaN;
  /** Pin changes still to land on the circuit, in time order, `head` the next of the first lot. */
  private queue: (PicoChanges & { wirings: number })[] = [];
  private head = 0;
  private pictures: PicoPicture[] = [];
  /** How it drives its pins, as far as the circuit has been told. */
  private pins = { out: 0, oe: 0, up: 0, down: 0, led: false };
  /** GPIOs wired to something, and of those, ones it reads or watches: as masks. */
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
  private links: readonly BusLink[] = [];
  /** Those of them that are a wire read by its pulses: the GPIO each is on, and all of those as a mask. */
  private wires: { gpio: number; link: BusLink }[] = [];
  private handed = 0;
  private i2c: readonly I2cBus[] = [];
  private buses: OwnBus[] = [];
  /** The GPIOs of those buses, as a mask, and the levels on them. */
  private own = 0;
  private ownLevels = 0;
  private memory: Uint32Array | null = null;
  private wiredAs = '';
  private inputs = -1;
  private volts = [NaN, NaN, NaN];
  private held = false;
  private saving: Saving | null = null;
  private readonly typed: number[] = [];
  private readonly text = new TextDecoder();

  constructor(
    readonly key: string,
    private readonly part: PartDoc,
  ) {}

  /** Text, or bytes, typed into its serial port. */
  type(text: string | Uint8Array): void {
    const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
    for (const b of bytes) this.typed.push(b);
    if (this.thread) this.send();
  }

  /** Whether the board's LED (GP25) is lit. */
  get led(): boolean {
    if (this.held) return false;
    const x = this.x;
    return x ? !!(x.rp_pin_out() & x.rp_pin_oe() & (1 << PICO_LED_GPIO)) : this.pins.led;
  }

  /** How it keeps up on its own thread: its processor's speed, and its time against the circuit's; 1 is all of it. */
  get keepsUp(): { cpu: number; pace: number } {
    return { cpu: this.cpu, pace: this.pace };
  }

  /**
   * Header pins wired to something that are inputs with no pull and nothing holding them. They all start with
   * a pull-down, so one without is one the program set up to read. Somebody looking at one is nothing on it.
   */
  get unheld(): number[] {
    const { io, pins } = this;
    if (!io || this.held || this.saving || !(this.x || (this.thread && this.runs))) return [];
    const loose = this.wired & ~this.tapped & ~(pins.oe | pins.up | pins.down);
    return HEADER_GPIOS.map((g) => ((loose >> g) & 1 ? PICO_GPIO_PIN[g] : 0)).filter(
      (pin) => pin && Number.isNaN(io.volts(pin)) && io.connected?.(pin, 'parts'),
    );
  }

  /** It isn't wanted any more: its thread ends. */
  close(): void {
    this.closed = true;
    this.thread?.terminate();
    this.thread = null;
  }

  /** Brings it up to `io.now`, and returns how long until it next does something, in seconds. */
  step(io: ChipIO): number {
    this.io = io;
    const wait = this.go(io);
    this.send();
    return wait;
  }

  private go(io: ChipIO): number {
    const { x } = this;
    if (!x && !(this.thread && this.runs)) {
      this.load();
      for (const g of HEADER_GPIOS) io.set(PICO_GPIO_PIN[g], null);
      return this.fault ? Infinity : POLL;
    }
    if (Number.isNaN(this.start)) this.start = io.now;
    // RUN held low keeps it in reset, every pin let go.
    if (!io.get(RUN)) {
      if (!this.held) {
        this.held = true;
        this.forget();
        if (this.thread) this.tell.to = 0;
        for (const g of HEADER_GPIOS) io.set(PICO_GPIO_PIN[g], null);
        for (const g of HEADER_GPIOS) this.pull(PICO_GPIO_PIN[g], false, false);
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
    const over = x.rp_now_us() - now;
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
    const hz = x.rp_clk_sys() || 12e6;
    // Nothing on its pins changes before the next thing due in the circuit, unless it's the chip's own doing.
    const horizon = this.wired ? ((io.horizon?.() ?? Infinity) - this.start) * 1e6 - now : AHEAD;
    const until = now + Math.min(AHEAD, horizon);
    for (const b of this.buses) b.ports = b.bus.ports();
    do {
      x.rp_run(Math.max(1, Math.round(((until - x.rp_now_us()) * hz) / 1e6)));
      this.jit!.pump();
    } while (this.own && this.answerOwn() && x.rp_now_us() < until);
    this.tallyOwn();
    const changes = takeChanges(x);
    if (changes) this.queue.push({ ...changes, wirings: this.wirings });
    this.listen(picoSerialOut(x));
    return this.next(now, this.land(now));
  }

  /**
   * After it has stopped at a change on a bus of its own: the parts on it answer there and then. True if that was
   * all that changed, so it can go straight on.
   */
  private answerOwn(): boolean {
    const x = this.x!;
    const n = x.rp_rec_n();
    if (!n) return false;
    if (this.memory?.buffer !== x.memory.buffer) this.memory = new Uint32Array(x.memory.buffer);
    const words = this.memory!;
    const { own, pins } = this;
    const from = x.rp_recs() >> 2;
    let alone = true;
    for (let r = from; r < from + n * 8; r += 8) {
      const [out, oe, kind] = [words[r + 3], words[r + 4], words[r + 5]];
      if (kind === BYTE || kind === SAMPLE) {
        alone = false;
        continue;
      }
      if (kind !== PINS || ((out ^ pins.out) & oe & ~own) | ((oe ^ pins.oe) & ~own)) alone = false;
      this.stepOwn(out, oe);
      if (!alone) continue;
      pins.out = out;
      pins.oe = oe;
    }
    if (alone) x.rp_rec_clear();
    return alone;
  }

  /** Works out the levels on its own buses with it driving them so, and what the parts there make of them. */
  private stepOwn(out: number, oe: number): void {
    const x = this.x!;
    const t = x.rp_now_us();
    const now = this.start + t / 1e6;
    let levels = 0;
    for (const b of this.buses) {
      const { ports } = b;
      const held = (g: number): boolean => !!((oe >> g) & 1) && !((out >> g) & 1);
      const scl = held(b.scl) ? 0 : 1;
      let sda = 0;
      // A part's answer changes SDA, which the others hear too.
      for (let i = 0; i < 3; i++) {
        const next = held(b.sda) || ports.some((p) => p.low) ? 0 : 1;
        if (i && next === sda) break;
        sda = next;
        for (const p of ports) p.step(sda, scl, now);
      }
      [sda, scl].forEach((level, line) => {
        if (level === b.levels[line]) return;
        if (level) {
          b.rises[line]++;
          b.low[line] += (t - b.since[line]) / 1e6;
        }
        b.levels[line] = level;
        b.since[line] = t;
      });
      levels |= (sda << b.sda) | (scl << b.scl);
    }
    this.ownLevels = levels;
    this.setInputs((this.inputs & ~this.own) | levels);
  }

  private tallyOwn(): void {
    for (const b of this.buses) {
      if (!b.rises[0] && !b.rises[1]) continue;
      b.bus.tally({ rises: b.rises[0], low: b.low[0] }, { rises: b.rises[1], low: b.low[1] });
      b.rises = [0, 0];
      b.low = [0, 0];
    }
  }

  private setInputs(v: number): void {
    if (v === this.inputs) return;
    if ((v ^ this.inputs) & this.shared) this.stir((this.io.now - this.start) * 1e6, false);
    this.inputs = v;
    if (this.x) this.x.rp_set_inputs(v >>> 0);
    else this.tell.inputs = v;
  }

  /** On its own thread: lands what it has done by `now` (µs), and lets it go further. */
  private follow(now: number): number {
    const changed = this.land(now);
    this.read();
    const to = now + lead * 1e6;
    if (to - this.asked >= 2000) this.tell.to = this.asked = to;
    if (changed) return this.next(now, true);
    // Not there yet, so its time stops where it's got to and goes on from here when there's more.
    const behind = Math.max(0, now - this.reached);
    this.start += behind / 1e6;
    const passed = this.io.now - this.last;
    this.last = this.io.now;
    if (passed > 0) this.pace += (1 - Math.min(1, behind / 1e6 / passed) - this.pace) * Math.min(1, passed / 0.5);
    return behind ? POLL : this.next(now, false);
  }

  /** How long until the next change lands, or till the chip's own time, seconds; a moment at least once it's changed a pin. */
  private next(now: number, changed: boolean): number {
    const due = this.queue.length ? this.queue[0].t[this.head] : Infinity;
    const picture = this.pictures.length ? this.pictures[0].t : Infinity;
    const t = Math.min(due, picture, this.x ? (due < Infinity ? due : this.x.rp_now_us()) : now + POLL * 1e6);
    return Math.max(t - now, changed ? 0.008 : 0) / 1e6;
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
    if (over > SLACK + SAME || now - this.stirred <= CALM || this.queue.length || this.pictures.length) return false;
    return HEADER_GPIOS.some(
      (g) => (this.shared >> g) & 1 && this.io.get(PICO_GPIO_PIN[g]) !== ((this.inputs >> g) & 1),
    );
  }

  /** See `ChipState.slack`: a small part of the time between two changes, while there are any. */
  slack(at: number): number {
    if (!this.x || this.queue.length || this.pictures.length) return 0;
    const calm = (at - this.start) * 1e6 - this.stirred > CALM;
    return (calm ? SLACK : Math.max(SLACK / 50, Math.min(SLACK, this.apace / 8))) / 1e6;
  }

  private load(): void {
    if (this.loading || this.fault) return;
    this.loading = true;
    this.open()
      .then((started) => {
        if (!started) this.fault = 'That isn’t a program for the Pico (a .uf2 for the RP2040)';
        else if (!this.closed) this.power();
      })
      .catch((err: unknown) => {
        this.fault = `The Pico couldn’t start: ${err instanceof Error ? err.message : String(err)}`;
      })
      .finally(() => (this.loading = false));
  }

  /** Fetches its program and starts a chip with it; false if there's nothing in it for one. */
  private async open(): Promise<boolean> {
    const file = own.get(this.part.id);
    const firmware = picoFirmware(this.part);
    const main = file ? null : firmware === 'micropython' ? picoMain(this.part) : null;
    const image = await fetchPico(file ? file.bytes : firmware);
    if (this.closed) return true;
    const { io } = this;
    const alone = HEADER_GPIOS.every((g) => {
      const pin = PICO_GPIO_PIN[g];
      return !io.connected?.(pin) || io.answers?.(pin) === false;
    });
    if (main === null && alone && readProgram(image[2]).keys.length) {
      const started = await this.openApart(image);
      if (started !== null) return started;
    }
    const chip = await makePico(...image);
    if (!chip) return false;
    this.x = chip.x;
    this.jit = chip.jit;
    if (main !== null) this.saving = { step: 'boot', heard: '', since: 0 };
    return true;
  }

  /** Starts it on a thread of its own; null if there's none to be had. */
  private openApart([core, rom, uf2]: [WebAssembly.Module, Uint8Array, Uint8Array]): Promise<boolean | null> {
    let thread: PicoThread | null = null;
    try {
      thread = files?.thread?.() ?? null;
    } catch {
      // It runs in step instead.
    }
    if (!thread) return Promise.resolve(null);
    const own = thread;
    return new Promise((resolve) => {
      const failed = (): void => {
        own.terminate();
        this.thread = null;
        resolve(null);
      };
      own.onerror = failed;
      own.onmessage = ({ data }: MessageEvent<FromPico>) => {
        if (data.did) return this.hear(data.did);
        if (!data.started && data.why) return failed();
        own.onerror = (e) => {
          this.fault = `The Pico stopped: ${e.message}`;
          this.close();
        };
        this.thread = own;
        if (this.closed) this.close();
        resolve(!!data.started);
      };
      const start: ToPico = { start: { core, rom, uf2 } };
      own.postMessage(start);
    });
  }

  /** What it has done on its own thread. */
  private hear(did: NonNullable<FromPico['did']>): void {
    if (did.run !== this.runs || this.held) return;
    this.reached = did.to;
    this.cpu = did.cpu;
    this.pins.led = !!(did.out & did.oe & (1 << PICO_LED_GPIO));
    if (did.changes) this.queue.push({ ...did.changes, wirings: did.wires });
    if (did.wires === this.wirings) this.pictures.push(...did.pictures);
    if (did.serial) this.listen(did.serial);
  }

  /** Tells it, on its own thread, what there is to tell. */
  private send(): void {
    const { thread, tell, typed } = this;
    if (!thread || !this.runs) return;
    if (typed.length) tell.typed = Uint8Array.from(typed.splice(0));
    for (const _ in tell) {
      thread.postMessage(tell);
      this.tell = {};
      break;
    }
  }

  private power(): void {
    this.forget();
    this.runs++;
    if (this.x) powerPico(this.x);
    else this.tell.run = this.runs;
    this.volts = [NaN, NaN, NaN];
    this.inputs = -1;
    this.error = null;
  }
  private forget(): void {
    this.queue.length = this.head = this.pictures.length = 0;
    this.reached = this.asked = 0;
    this.landed = -1;
    this.pins = { out: 0, oe: 0, up: 0, down: 0, led: false };
  }

  /** Works out again which pins the circuit sees and which buses are handed over, when the wiring has changed. */
  private rewire(): void {
    const { io, x } = this;
    let wired = 0;
    for (const g of HEADER_GPIOS) if (io.connected?.(PICO_GPIO_PIN[g])) wired |= 1 << g;
    const links = io.links ?? [];
    const i2c = (this.x && io.i2c) || [];
    if (wired === this.wired && links === this.links && i2c === this.i2c) return this.watchScreens();
    this.links = links;
    this.i2c = i2c;
    let tapped = 0;
    const gpio = (pin: number): number => PICO_GPIO_PIN.indexOf(pin);
    const taps = links.map(({ mode, clock, data, select }): PicoTap => {
      const tap = { mode, clock: gpio(clock), data: gpio(data), select: select ? gpio(select) : 31 };
      if (mode === 'wire') return tap;
      tapped |= (1 << tap.clock) | (1 << tap.data) | (mode === 'i2s' && select ? 1 << tap.select : 0);
      return tap;
    });
    tapped &= wired;
    this.wires = links.flatMap((link) => (link.mode === 'wire' ? [{ gpio: gpio(link.data), link }] : []));
    this.handed = this.wires.reduce((mask, w) => mask | (1 << w.gpio), 0);
    const was = this.buses;
    this.buses = i2c.map((bus) => {
      const [sda, scl] = [gpio(bus.sda), gpio(bus.scl)];
      const before = was.find((b) => b.sda === sda && b.scl === scl);
      return {
        ports: [],
        levels: [1, 1],
        since: [0, 0],
        rises: [0, 0],
        low: [0, 0],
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
        screen && { reset: gpio(screen.reset), command: gpio(screen.command), select: gpio(select) },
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
      for (const g of HEADER_GPIOS)
        if (((seen & ~this.handed) >> g) & 1 && io.answers?.(PICO_GPIO_PIN[g]) !== false) stop |= 1 << g;
      this.shared = stop;
      watchPico(x, taps, seen | this.own, stop | this.own);
      x.rp_pins_ext((wired | (1 << VBUS_SENSE)) >>> 0);
      // It's ahead of the circuit, which goes on from the last change that has landed unless the wires are others.
      if (!same)
        Object.assign(this.pins, {
          out: x.rp_pin_out(),
          oe: x.rp_pin_oe(),
          up: x.rp_pull_up(),
          down: x.rp_pull_down(),
        });
    } else {
      if (!same) {
        this.tell.wires = {
          ...{ n: this.wirings, taps, wired, seen },
          screens: screens.map((s, i) => (s ? { ...s, tft: links[i].screen!.state?.tft } : null)),
        };
        this.screens = [];
        this.pictures.length = 0;
      }
      this.watchScreens();
    }
    this.inputs = -1;
    // From here only changes are noted: start the circuit from how the pins are now.
    this.drive(true);
  }

  /** Says which of the screens it runs have been switched on since it was last told. */
  private watchScreens(): void {
    if (this.x) return;
    this.links.forEach(({ screen }, i) => {
      if (!screen || screen.state === this.screens[i]) return;
      // One that was on already goes on as it is.
      if (screen.state && this.screens[i] !== undefined) (this.tell.fresh ??= []).push(i);
      this.screens[i] = screen.state;
    });
  }

  /** Puts its pins on the circuit as it drives them, and its pulls too if they've changed. */
  private drive(pulls: boolean): void {
    const { io, pins } = this;
    const seen = this.wired & ~this.tapped & ~this.own;
    for (const g of HEADER_GPIOS) {
      const on = (seen >> g) & 1;
      if (!on && !pulls) continue;
      const pin = PICO_GPIO_PIN[g];
      io.set(pin, on && (pins.oe >> g) & 1 ? (((pins.out >> g) & 1) as 0 | 1) : null);
      if (pulls) this.pull(pin, !!(on && (pins.up >> g) & 1), !!(on && (pins.down >> g) & 1));
    }
  }

  private pull(pin: number, up: boolean, down: boolean): void {
    this.io.pull?.(pin, up);
    this.io.pullDown?.(pin, down);
  }

  /** Gives the chip the levels on the pins wired to something, and the voltages at its ADC inputs. */
  private read(): void {
    const { io, x } = this;
    let v = 1 << VBUS_SENSE;
    for (const g of HEADER_GPIOS) if ((this.wired >> g) & 1 && io.get(PICO_GPIO_PIN[g])) v |= 1 << g;
    this.setInputs((v & ~this.own) | this.ownLevels);
    for (let ch = 0; ch < 3; ch++) {
      const pin = PICO_GPIO_PIN[ADC_GPIO + ch];
      const at = (this.wired >> (ADC_GPIO + ch)) & 1 ? io.volts(pin) : NaN;
      const volts = Number.isFinite(at) ? Math.max(0, Math.min(3.3, at)) : this.aerial(ch);
      if (volts === this.volts[ch]) continue;
      this.volts[ch] = volts;
      const steady = io.steady(pin);
      const heading = Number.isFinite(steady) ? Math.max(0, Math.min(3.3, steady)) : volts;
      const rate = io.rate?.(pin) ?? 0;
      if (x) x.rp_adc_input(ch, volts, heading, rate ? 1e6 / rate : 0);
      else (this.tell.adc ??= []).push([ch, volts, heading]);
    }
  }

  /** The volts at ADC input `ch` with nothing on it: none till the program lets go of the pull-down it starts with. */
  private aerial(ch: number): number {
    const { io, pins } = this;
    if (((pins.oe | pins.up | pins.down) >> (ADC_GPIO + ch)) & 1) return 0;
    // It moves too slowly for more often than this to matter, and each new one is a message to its thread.
    const step = Math.floor(io.now / OPEN_EVERY);
    return openVolts(ch, step * OPEN_EVERY, 3.3);
  }

  /**
   * Puts on the circuit what's due by `now` (µs): one change on the pins, each settled by the circuit before
   * the next, so whatever reads them sees every edge; true if there was anything.
   */
  private land(now: number): boolean {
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
      if (moved & this.wired & ~this.handed) this.landed = now;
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
    for (const { gpio, link } of this.wires) link.deliver((((oe >> gpio) & 1 ? out : up) >> gpio) & 1, 0, 1, at);
  }

  /** Gives its screens the pictures that may be shown; true if there were any. */
  private show(now: number): boolean {
    let any = false;
    // What changed on the pins before it has to have landed, and been settled.
    const t = this.queue.length ? this.queue[0].t[this.head] : Infinity;
    while (this.pictures.length && this.pictures[0].t <= now + SAME && this.pictures[0].t < t) {
      const { tap, tft } = this.pictures.shift()!;
      this.links[tap]?.screen?.show(tft);
      any = true;
    }
    return any;
  }

  /** Sends what's been typed, and goes on saving main.py. */
  private talk(now: number): void {
    const x = this.x!;
    if (this.saving) this.save(now);
    if (!x.rp_serial_open()) return;
    while (this.typed.length && x.rp_serial_put(this.typed[0])) this.typed.shift();
  }

  private save(now: number): void {
    const s = this.saving!;
    const x = this.x!;
    if (!x.rp_serial_open()) return;
    const send = (text: string): void => this.type(text);
    if (s.step === 'boot') {
      // Its prompt, or a moment's quiet after the port opens (main.py may already be running).
      if (!s.since) s.since = now;
      if (!s.heard.includes('>>> ') && now - s.since < 300_000) return;
      s.step = 'raw';
      s.heard = '';
      send('\r\x03\x03\x01');
    } else if (s.step === 'raw') {
      if (!s.heard.includes('raw REPL; CTRL-B to exit\r\n>')) return;
      s.step = 'write';
      s.heard = '';
      const main = picoMain(this.part) ?? '';
      const all = [...(files?.drivers?.(main) ?? []), ['main.py', main]];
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
  private listen(bytes: Uint8Array): void {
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

/** How the board looks to the circuit. */
export const PICO_MODEL: ChipModel = {
  family: 'RP2040',
  vcc: PICO_POWER.v3,
  gnd: PICO_POWER.gnd[7],
  inputs: [...HEADER_GPIOS.map((g) => PICO_GPIO_PIN[g]), RUN],
  outputs: HEADER_GPIOS.map((g) => PICO_GPIO_PIN[g]),
  // Schmitt inputs at 3.3 V.
  schmitt: { rise: 1.8, fall: 1.45 },
  // RUN has the chip's own pull-up to 3.3 V.
  bias: [{ pin: RUN, volts: () => 3.3, g: 1 / 50000 }],
  clocked: true,
  taps: true,
  ahead: true,
  eval(io, s) {
    const key = imageKey(io.part);
    if (s.pico?.key !== key) {
      s.pico?.close();
      s.pico = new PicoRun(key, io.part);
    }
    s.wake = io.now + s.pico.step(io);
    s.slack = s.pico.slack(io.now);
    s.spoke = s.pico.spoke;
  },
};
