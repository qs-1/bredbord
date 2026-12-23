// The RP2040 itself: the rp2040-wasm package's core with its boot ROM and a program in its flash.

import { createJit, type Jit } from 'rp2040-wasm/jit';
import type { BusReader } from '../chips';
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

/**
 * A bus handed over a word at a time, by GPIO: how the core is to read it. `select` 31 is none. A wire read by its
 * pulses it only has to watch, as it does any pin.
 */
export interface PicoTap {
  mode: BusReader['mode'];
  clock: number;
  data: number;
  select: number;
}

/** The buses it hands over (up to four), the pins whose changes are noted, and of those the ones it stops at. */
export function watchPico(x: PicoExports, taps: readonly PicoTap[], seen: number, stop: number): void {
  for (let i = 0; i < 4; i++) {
    const t = taps[i];
    if (t && t.mode !== 'wire') x.rp_tap(i, t.mode === 'serial' ? 1 : 2, t.clock, t.data, t.select);
    else x.rp_tap(i, 0, 0, 0, 31);
  }
  x.rp_pins_seen(seen >>> 0, stop >>> 0);
}

/**
 * Changes a chip has made, in time order: when each was (µs of its own time), and what, as eight words (of
 * which 3 on are used): what it drives, where it drives, the kind, and two more. Kind 0 is a change on the pins, 2 one
 * of their pulls too (up, down); 1 is a serial byte on a tap (a: the tap, b: the byte), 3 an I2S sample (a: the tap, the
 * channel above it and the bits above that, b: the sample).
 */
export interface PicoChanges {
  t: Float64Array;
  words: Uint32Array;
}
export const PINS = 0;
export const BYTE = 1;
export const PULLS = 2;
export const SAMPLE = 3;

/** Takes what the chip noted since the last look, or null if it did nothing. */
export function takeChanges(x: PicoExports): PicoChanges | null {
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
