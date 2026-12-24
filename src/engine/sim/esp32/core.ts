// The ESP32 itself: esp32sim's chip as WebAssembly (native/esp32/ builds it) with its boot ROM, MicroPython in its
// flash, and an access point in reach.

import type { BoardChanges, BoardCore, BoardPins, BusTap } from '../board/core';
import { esp32Imports, type Esp32Exports } from './jit';

/** The GPIO on each bit of a mask of its pins: those that come out on the board, less the ones its memory is on. */
export const ESP32_GPIOS: readonly number[] = [
  ...[0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33],
  // These four only read.
  ...[34, 35, 36, 39],
];
/** The network there is to join. */
export const ESP32_WIFI = { ssid: 'Bredbord', password: 'breadboard' } as const;

/** Its time is counted in clocks of 240 MHz, whatever its processor goes at. */
const CLOCKS = 240;
/** Clocks an instruction takes: about what real ones come to with their waits for memory. */
const PER_INSTRUCTION = 2;
const FLASH_MB = 4;
/** Where the bootloader starts: a board's image goes in from there. */
const IMAGE_AT = 0x1000;
/** The pin its blue light is on. */
const LED = 2;

/** Puts `bytes` where the core can read them, for as long as `use` takes. */
function give(x: Esp32Exports, bytes: Uint8Array, use: (at: number, length: number) => number | void): number {
  const at = x.es_alloc(bytes.length);
  new Uint8Array(x.memory.buffer, at, bytes.length).set(bytes);
  const answer = use(at, bytes.length) ?? 0;
  x.es_free(at, bytes.length);
  return answer;
}

/** A chip with `image` in its flash, not powered yet; null if that doesn't fit. */
export async function makeEsp32(
  core: WebAssembly.Module,
  rom: Uint8Array,
  image: Uint8Array,
): Promise<Esp32Core | null> {
  const log: string[] = [];
  const made: { x?: Esp32Exports } = {};
  const imports = esp32Imports(
    () => made.x!,
    (line) => {
      log.push(line);
      if (log.length > 20) log.shift();
    },
  );
  const x = (await WebAssembly.instantiate(core, imports)).exports as unknown as Esp32Exports;
  made.x = x;
  x.es_new(FLASH_MB, PER_INSTRUCTION);
  give(x, Uint8Array.from(ESP32_GPIOS), x.es_header);
  if (!give(x, rom, x.es_rom)) throw new Error('its boot ROM is damaged');
  if (!give(x, image, (at, length) => x.es_flash(IMAGE_AT, at, length))) return null;
  const network = `ssid=${ESP32_WIFI.ssid},psk=${ESP32_WIFI.password}`;
  give(x, new TextEncoder().encode(network), x.es_wifi);
  return new Esp32Core(x, log);
}

/** The chip for a circuit to run (see board/run.ts), its pins numbered as in `ESP32_GPIOS`. */
export class Esp32Core implements BoardCore {
  fault = '';
  /** Its clock when it was last powered. */
  private from = 0;
  private booted = false;
  private wired = 0;
  private words = new Uint32Array(0);

  constructor(
    readonly x: Esp32Exports,
    private readonly log: readonly string[],
  ) {}

  power(): void {
    const { x } = this;
    if (this.booted) x.es_reset();
    else x.es_boot();
    this.booted = true;
    this.from = x.es_cycles();
    x.es_notes_clear();
    // What it was saying when it went off.
    x.es_said();
  }
  now(): number {
    return (this.x.es_cycles() - this.from) / CLOCKS;
  }
  run(us: number): void {
    try {
      if (this.x.es_run(Math.max(1, us * CLOCKS), Date.now()) === 2) this.stop();
    } catch {
      this.stop();
    }
  }
  private stop(): void {
    this.fault = `The ESP32 stopped at something that can’t be simulated${this.log.length ? `: ${this.log.at(-1)}` : ''}`;
  }

  watch(
    taps: readonly BusTap[],
    seen: number,
    stop: number,
    wired: number,
    whole: readonly { scl: number; sda: number }[],
  ): void {
    this.wired = wired;
    const { x } = this;
    const serial = taps.filter((tap) => tap.mode !== 'wire');
    for (let i = 0; i < 4; i++) {
      const tap = serial[i];
      // It has no sound of its own to hand over (I2S).
      x.es_tap(i, tap?.mode === 'serial' ? 1 : 0, tap?.clock ?? 0, tap?.data ?? 0, tap?.select ?? 31);
    }
    give(x, Uint8Array.from(whole.flatMap(({ scl, sda }) => [scl, sda])), (at, length) => x.es_whole(at, length / 2));
    x.es_watch(seen, stop);
  }
  inputs(levels: number): void {
    this.x.es_inputs(levels, this.wired);
  }
  heard(value: number): void {
    this.x.es_heard(value);
  }
  analog(input: number, volts: number, heading: number, tau: number): void {
    this.x.es_analog(ESP32_ANALOG[input], volts, heading, tau);
  }
  pins(): BoardPins {
    const [out, oe, up, down] = [0, 1, 2, 3].map((what) => this.x.es_pads(what));
    return { out, oe, up, down };
  }
  led(): boolean {
    return this.x.es_lit(LED) > 0;
  }
  /** Pins its program made inputs that nothing on the chip holds. */
  loose(): number {
    return this.x.es_loose();
  }

  notes(): { words: Uint32Array; at: number; n: number } {
    const { x } = this;
    if (this.words.buffer !== x.memory.buffer) this.words = new Uint32Array(x.memory.buffer);
    return { words: this.words, at: x.es_notes_ptr() >> 2, n: x.es_notes() };
  }
  clear(): void {
    this.x.es_notes_clear();
  }
  take(): BoardChanges | null {
    const { words: all, at, n } = this.notes();
    if (!n) return null;
    const words = all.slice(at, at + n * 8);
    const t = new Float64Array(n);
    for (let i = 0; i < n; i++) t[i] = (words[i * 8] + words[i * 8 + 1] * 2 ** 32 - this.from) / CLOCKS;
    this.clear();
    return { t, words };
  }

  /** Whether it has joined the network. */
  joined(): boolean {
    return this.x.es_joined() !== 0;
  }
  /** Calls a port of the board over the network; then what's sent down that line, what has come back, and how it is. */
  dial(port: number): number {
    return this.x.es_dial(port);
  }
  send(line: number, bytes: Uint8Array): void {
    give(this.x, bytes, (at, length) => this.x.es_send(line, at, length));
  }
  answer(line: number): Uint8Array {
    const n = this.x.es_answer(line);
    return new Uint8Array(this.x.memory.buffer, this.x.es_answer_ptr(), n).slice();
  }
  line(line: number): 'open' | 'done' | 'cut' {
    const state = this.x.es_line(line);
    return state === 0 ? 'open' : state === 3 ? 'cut' : 'done';
  }
  hangUp(line: number): void {
    this.x.es_hang_up(line);
  }

  /** Its serial port is a chip of its own on the board, so it's there from the start. */
  listens(): boolean {
    return true;
  }
  put(byte: number): boolean {
    return give(this.x, Uint8Array.of(byte), this.x.es_type) === 1;
  }
  said(): Uint8Array {
    const n = this.x.es_said();
    return new Uint8Array(this.x.memory.buffer, this.x.es_said_ptr(), n).slice();
  }
}

/** The GPIOs that can read a voltage. */
export const ESP32_ANALOG: readonly number[] = [0, 2, 4, 12, 13, 14, 15, 25, 26, 27, 32, 33, 34, 35, 36, 39];
