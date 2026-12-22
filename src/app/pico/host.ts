// The app's side of the Picos on the desk: where the RP2040 core and the programs a Pico comes with are
// fetched from, what a program says about itself, the keys typed to one, and the sound its amplifiers play.

import { driversFor } from '../../code/pico/drivers';
import type { PartDoc } from '../../engine/circuit';
import coreUrl from 'rp2040-wasm/rp2040.wasm?url';
import romUrl from 'rp2040-wasm/bootrom-b2.bin?url';
import PicoWorker from '../../engine/sim/pico/worker?worker&inline';
import { ownUf2, picoFirmware, setPicoFiles, type PicoFirmware } from '../../engine/sim/pico/chip';
import { readProgram, type PicoProgram } from '../../engine/sim/pico/program';

const get = (path: string): Promise<ArrayBuffer> =>
  fetch(path).then((r) => {
    // A dev server answers with the app's page for a file that isn't there.
    if (!r.ok || r.headers.get('content-type')?.startsWith('text/html')) throw new Error(`${path} is missing`);
    return r.arrayBuffer();
  });

let core: Promise<WebAssembly.Module> | null = null;
let rom: Promise<Uint8Array> | null = null;
const firmware = new Map<PicoFirmware, Promise<Uint8Array>>();
/** What each program says about itself, once it's been fetched. */
const programs = new Map<PicoFirmware, PicoProgram>();
let changed: () => void = () => {};

/** The program a Pico comes with, fetched once; served beside the app (see firmware/). */
function fetchFirmware(name: PicoFirmware): Promise<Uint8Array> {
  let got = firmware.get(name);
  if (!got) {
    // The phone app's desk is a file on the phone, so it asks the site for them.
    const at = new URL(
      `${import.meta.env.BASE_URL}pico/${name}.uf2`,
      location.protocol === 'file:' ? 'https://bredbord.vercel.app' : location.href,
    );
    got = get(at.href).then((bytes) => {
      const uf2 = new Uint8Array(bytes);
      programs.set(name, readProgram(uf2));
      changed();
      return uf2;
    });
    firmware.set(name, got);
    got.catch(() => firmware.delete(name));
  }
  return got;
}

setPicoFiles({
  drivers: driversFor,
  core: () =>
    (core ??= get(coreUrl)
      .then((bytes) => WebAssembly.compile(bytes))
      .catch((err: unknown) => {
        core = null;
        throw err;
      })),
  rom: () =>
    (rom ??= get(romUrl)
      .then((bytes) => new Uint8Array(bytes))
      .catch((err: unknown) => {
        rom = null;
        throw err;
      })),
  firmware: fetchFirmware,
  thread: () => new PicoWorker(),
});

/** `fn` is called when a program has been fetched and has more to say about itself. */
export function onPicoProgram(fn: () => void): void {
  changed = fn;
}

const own = new WeakMap<Uint8Array, PicoProgram>();

/** What the Pico's program says about itself, or null until it's been fetched. */
export function picoProgramOf(part: PartDoc): PicoProgram | null {
  const file = ownUf2(part.id);
  if (file) {
    let program = own.get(file.bytes);
    if (!program) own.set(file.bytes, (program = readProgram(file.bytes)));
    return program;
  }
  const name = picoFirmware(part);
  if (!programs.has(name)) void fetchFirmware(name).catch(() => {});
  return programs.get(name) ?? null;
}

/**
 * Keys for a program that says it takes them (a "Keys" group in its binary info): sent on its USB serial
 * port as three bytes, 26, then 0 for down or 1 for up, then the key's USB HID usage (SDL's scancode).
 */
const SCANCODES: Record<string, number> = {
  Enter: 40,
  Escape: 41,
  Backspace: 42,
  Tab: 43,
  Space: 44,
  Minus: 45,
  Equal: 46,
  Comma: 54,
  Period: 55,
  ArrowRight: 79,
  ArrowLeft: 80,
  ArrowDown: 81,
  ArrowUp: 82,
  ControlLeft: 224,
  ShiftLeft: 225,
  AltLeft: 226,
  ControlRight: 228,
  ShiftRight: 229,
  AltRight: 230,
};
for (let i = 0; i < 26; i++) SCANCODES[`Key${String.fromCharCode(65 + i)}`] = 4 + i;
for (let i = 1; i <= 9; i++) SCANCODES[`Digit${i}`] = 29 + i;
SCANCODES.Digit0 = 39;
for (let i = 1; i <= 12; i++) SCANCODES[`F${i}`] = 57 + i;

export const keyBytes = (code: string, down: boolean): Uint8Array | null =>
  SCANCODES[code] === undefined ? null : Uint8Array.of(26, down ? 0 : 1, SCANCODES[code]);

/** How far ahead of the speakers the sound is kept, seconds; more than `MOST` of it waiting is dropped. */
const LEAD = 0.09;
const MOST = 0.3;

/** What an amplifier plays: chunks laid end to end a little ahead of time, so one that's late leaves no gap. */
export class AmpSound {
  private ctx: AudioContext | null = null;
  private next = 0;
  // A browser lets a page play only once it's been clicked or typed in.
  private readonly wake = (): void => void this.ctx?.resume();

  constructor() {
    for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, this.wake, true);
  }

  play(samples: Float32Array, hz: number): void {
    if (hz < 8000 || hz > 96000 || !samples.length) return;
    this.ctx ??= new AudioContext();
    const { ctx } = this;
    if (ctx.state !== 'running') {
      void ctx.resume();
      return;
    }
    const now = ctx.currentTime;
    if (this.next < now) this.next = now + LEAD;
    if (this.next > now + MOST) return;
    const buffer = ctx.createBuffer(1, samples.length, hz);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(this.next);
    this.next += samples.length / hz;
  }

  close(): void {
    for (const type of ['pointerdown', 'keydown']) window.removeEventListener(type, this.wake, true);
    void this.ctx?.close();
    this.ctx = null;
  }
}
