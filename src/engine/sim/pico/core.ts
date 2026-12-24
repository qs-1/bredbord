// The RP2040 itself: the rp2040-wasm package's core with its boot ROM and a program in its flash.

import { createJit, type Jit } from 'rp2040-wasm/jit';
import type { BoardChanges, BoardCore, BoardPins, BusTap } from '../board/core';
import { uf2Blocks } from './program';

export type PicoExports = Record<string, (...args: number[]) => number> & { memory: WebAssembly.Memory };

/** A chip with `uf2` in its flash, or null if it holds nothing for the flash. Not powered yet. */
export async function makePico(
  core: WebAssembly.Module,
  rom: Uint8Array,
  uf2: Uint8Array,
): Promise<{ x: PicoExports; jit: Jit } | null> {
  const instance = await WebAssembly.instantiate(core, {});
  const x = instance.exports as unknown as PicoExports;
  const mem = new Uint8Array(x.memory.buffer);
  // The core comes without the boot ROM: it's copied in before the first reset.
  mem.set(rom, x.rp_rom());
  const flash = x.rp_flash();
  const size = x.rp_flash_size();
  mem.fill(0xff, flash, flash + size);
  let blocks = 0;
  for (const { address, data } of uf2Blocks(uf2)) {
    if (address < 0x10000000 || address + data.length > 0x10000000 + size) continue;
    mem.set(data, flash + address - 0x10000000);
    blocks++;
  }
  return blocks ? { x, jit: createJit(instance) } : null;
}

/** VSYS is VBUS less the drop of the board's Schottky diode. */
const VSYS = 5 - 0.3;

/** Power on (or out of reset): plugged into the computer, with VSYS/3 on ADC input 3. */
export function powerPico(x: PicoExports): void {
  x.rp_reset();
  x.rp_usb_plug(1);
  x.rp_adc_input(3, VSYS / 3, VSYS / 3, 0);
}

/** The buses it hands over (up to four), the pins whose changes are noted, and of those the ones it stops at. */
export function watchPico(x: PicoExports, taps: readonly BusTap[], seen: number, stop: number): void {
  for (let i = 0; i < 4; i++) {
    const t = taps[i];
    if (t && t.mode !== 'wire') x.rp_tap(i, t.mode === 'serial' ? 1 : 2, t.clock, t.data, t.select);
    else x.rp_tap(i, 0, 0, 0, 31);
  }
  x.rp_pins_seen(seen >>> 0, stop >>> 0);
}

/** Takes what the chip noted since the last look, or null if it did nothing. */
export function takeChanges(x: PicoExports): BoardChanges | null {
  const n = x.rp_rec_n();
  if (!n) return null;
  const words = new Uint32Array(x.memory.buffer, x.rp_recs(), n * 8).slice();
  const t = new Float64Array(n);
  for (let i = 0; i < n; i++) t[i] = x.rp_us_at(words[i * 8], words[i * 8 + 1]);
  x.rp_rec_clear();
  return { t, words };
}

/** Takes what a chip has printed on its USB serial port. */
export function picoSerialOut(x: PicoExports): Uint8Array {
  const n = x.rp_serial_out_n();
  if (!n) return new Uint8Array(0);
  const bytes = new Uint8Array(x.memory.buffer, x.rp_serial_out(), n).slice();
  x.rp_serial_out_clear();
  return bytes;
}

/** GPIOs only the board itself is on: VBUS, which it can sense, and its LED. */
export const VBUS_SENSE = 24;
const LED = 25;

/** The chip for a circuit to run (see board/run.ts), its pins numbered by GPIO. */
export class PicoCore implements BoardCore {
  readonly fault = '';
  private words = new Uint32Array(0);

  constructor(
    private readonly x: PicoExports,
    private readonly jit: Jit,
  ) {}

  power(): void {
    powerPico(this.x);
  }
  now(): number {
    return this.x.rp_now_us();
  }
  run(us: number): void {
    const hz = this.x.rp_clk_sys() || 12e6;
    this.x.rp_run(Math.max(1, Math.round((us * hz) / 1e6)));
    this.jit.pump();
  }
  watch(taps: readonly BusTap[], seen: number, stop: number, wired: number): void {
    watchPico(this.x, taps, seen, stop);
    this.x.rp_pins_ext((wired | (1 << VBUS_SENSE)) >>> 0);
  }
  inputs(levels: number): void {
    this.x.rp_set_inputs(levels >>> 0);
  }
  analog(input: number, volts: number, heading: number, tau: number): void {
    this.x.rp_adc_input(input, volts, heading, tau);
  }
  pins(): BoardPins {
    const { x } = this;
    return { out: x.rp_pin_out(), oe: x.rp_pin_oe(), up: x.rp_pull_up(), down: x.rp_pull_down() };
  }
  led(): boolean {
    return !!(this.x.rp_pin_out() & this.x.rp_pin_oe() & (1 << LED));
  }
  notes(): { words: Uint32Array; at: number; n: number } {
    const { x } = this;
    if (this.words.buffer !== x.memory.buffer) this.words = new Uint32Array(x.memory.buffer);
    return { words: this.words, at: x.rp_recs() >> 2, n: x.rp_rec_n() };
  }
  clear(): void {
    this.x.rp_rec_clear();
  }
  take(): BoardChanges | null {
    return takeChanges(this.x);
  }
  listens(): boolean {
    return !!this.x.rp_serial_open();
  }
  put(byte: number): boolean {
    return !!this.x.rp_serial_put(byte);
  }
  said(): Uint8Array {
    return picoSerialOut(this.x);
  }
}
