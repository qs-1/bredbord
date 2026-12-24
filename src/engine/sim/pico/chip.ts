// A Raspberry Pi Pico in the circuit (see board/run.ts for how a board runs in one): its RP2040 is the rp2040-wasm
// package's core, with its block compiler and boot ROM. The flash holds a UF2 image: MicroPython; another example
// program; or a file of the person's.
//
// A program that's played (it says which keys it takes) runs on a thread of its own, if nothing it's wired to
// answers it: see apart.ts.
//
// It's powered over USB from a computer that opens its USB serial port.

import type { Id, PartDoc } from '../../circuit';
import { PICO_PIN_NAMES, PICO_POWER } from '../../parts';
import type { BoardSpec } from '../board/core';
import { BoardRun, mainOf, POLL, SAME, type BoardWires } from '../board/run';
import type { ChipIO, ChipModel } from '../chips';
import type { Jit } from 'rp2040-wasm/jit';
import type { FromPico, PicoPicture, ToPico } from './apart';
import { makePico, PicoCore, VBUS_SENSE, type PicoExports } from './core';
import { readProgram } from './program';

/** Header pin (1–40) of each GPIO; 0 for those only on the board: 23 (power save), 24 (VBUS sense), 25 (LED), 29 (VSYS/3). */
export const PICO_GPIO_PIN: readonly number[] = Array.from(
  { length: 30 },
  (_, g) => PICO_PIN_NAMES.indexOf(`GP${g}`) + 1,
);
const HEADER_GPIOS = PICO_GPIO_PIN.flatMap((pin, gpio) => (pin ? [gpio] : []));
const RUN = PICO_PIN_NAMES.indexOf('RUN') + 1;

const BOARD: BoardSpec = {
  name: 'Pico',
  pins: PICO_GPIO_PIN,
  reset: RUN,
  high: 1 << VBUS_SENSE,
  // Inputs 0–2 are GP26–28; 3 is VSYS through a divider of 3.
  analog: [26, 27, 28],
  prompt: 300_000,
};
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

/** What it was started from: changing any of it starts it again. */
function imageKey(part: PartDoc): string {
  const file = own.get(part.id);
  if (file) return `own:${file.n}`;
  const firmware = picoFirmware(part);
  return firmware === 'micropython' ? `${firmware}:${part.data ?? ''}` : firmware;
}

export class PicoRun extends BoardRun {
  /** Its own thread instead, once it has started there; what it's to be told next; and how far it has got, µs. */
  private thread: PicoThread | null = null;
  private tell: ToPico = {};
  private reached = 0;
  private asked = 0;
  /** The fastest its processor goes there, 1 being a real one, and how fast its time goes by the circuit's. */
  private cpu = 1;
  private pace = 1;
  private last = NaN;
  private screens: (object | null | undefined)[] = [];
  private pictures: PicoPicture[] = [];
  private lit = false;

  constructor(key: string, part: PartDoc) {
    super(key, part, BOARD);
  }

  override type(text: string | Uint8Array): void {
    super.type(text);
    if (this.thread) this.send();
  }

  override get led(): boolean {
    return this.thread ? !this.held && this.lit : super.led;
  }

  override get keepsUp(): { cpu: number; pace: number } {
    return { cpu: this.cpu, pace: this.pace };
  }

  /** They all start with a pull-down, so one without is one the program set up to read. */
  protected loose(): number {
    const { oe, up, down } = this.pins;
    return ~(oe | up | down);
  }

  protected override get running(): boolean {
    return super.running || !!(this.thread && this.runs);
  }

  override close(): void {
    super.close();
    this.thread?.terminate();
    this.thread = null;
  }

  override step(io: ChipIO): number {
    const wait = super.step(io);
    this.send();
    return wait;
  }

  protected files(): [string, string][] | null {
    const main = !own.has(this.part.id) && picoFirmware(this.part) === 'micropython' ? mainOf(this.part) : null;
    return main === null ? null : [...(files?.drivers?.(main) ?? []), ['main.py', main]];
  }

  protected async open(): Promise<string> {
    const image = await fetchPico(own.get(this.part.id)?.bytes ?? picoFirmware(this.part));
    if (this.closed) return '';
    const { io } = this;
    const alone = HEADER_GPIOS.every((g) => {
      const pin = PICO_GPIO_PIN[g];
      return !io.connected?.(pin) || io.answers?.(pin) === false;
    });
    const nothing = 'That isn’t a program for the Pico (a .uf2 for the RP2040)';
    if (!this.files() && alone && readProgram(image[2]).keys.length) {
      const started = await this.openApart(image);
      if (started !== null) return started ? '' : nothing;
    }
    const chip = await makePico(...image);
    if (!chip) return nothing;
    this.x = new PicoCore(chip.x, chip.jit);
    return '';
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
    this.lit = !!(did.out & did.oe & (1 << 25));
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

  protected override power(): void {
    super.power();
    if (!this.x) this.tell.run = this.runs;
  }

  protected override forget(): void {
    super.forget();
    this.pictures.length = 0;
    this.reached = this.asked = 0;
    this.lit = false;
    // In reset it goes no further.
    if (this.held && this.thread) this.tell.to = 0;
  }

  protected override setInputs(v: number): void {
    if (!this.x && v !== this.inputs) this.tell.inputs = v;
    super.setInputs(v);
  }

  protected override analog(input: number, volts: number, heading: number, tau: number): void {
    if (this.x) super.analog(input, volts, heading, tau);
    else (this.tell.adc ??= []).push([input, volts, heading]);
  }

  /** On its own thread: lands what it has done by `now` (µs), and lets it go further. */
  protected override follow(now: number): number {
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

  protected override rewired(wires: BoardWires | null): void {
    if (this.x) return;
    if (wires) {
      const { screens, ...rest } = wires;
      this.tell.wires = {
        ...rest,
        screens: screens.map((s, i) => (s ? { ...s, tft: this.links[i].screen!.state?.tft } : null)),
      };
      this.screens = [];
      this.pictures.length = 0;
    }
    // Which of the screens it runs have been switched on since it was last told.
    this.links.forEach(({ screen }, i) => {
      if (!screen || screen.state === this.screens[i]) return;
      // One that was on already goes on as it is.
      if (screen.state && this.screens[i] !== undefined) (this.tell.fresh ??= []).push(i);
      this.screens[i] = screen.state;
    });
  }

  protected override pictured(): number {
    return this.pictures.length ? this.pictures[0].t : Infinity;
  }

  /** Gives its screens the pictures that may be shown; true if there were any. */
  protected override show(now: number): boolean {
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
  rushes: true,
  ahead: true,
  eval(io, s) {
    const key = imageKey(io.part);
    if (s.board?.key !== key) {
      s.board?.close();
      s.board = new PicoRun(key, io.part);
    }
    s.wake = io.now + s.board.step(io);
    s.slack = s.board.slack(io.now);
    s.spoke = s.board.spoke;
  },
};
