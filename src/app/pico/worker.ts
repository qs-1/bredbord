// Runs one Raspberry Pi Pico: the RP2040 core (native/rp2040, built to rp2040.wasm) with its block
// compiler, off the main thread. The cores run as fast as they can; when they fall behind the wall
// clock, the chip's timer is moved on to match, so firmware timed by it (Doom's game clock) keeps
// its real pace and only draws fewer frames. An ST7735 and an I2S amplifier, on the GPIOs they're wired
// to, are modelled inside the core; the picture is posted whenever it changes, at most ~30 times a
// second, and the sound as it's made.
// The app hands it the core already compiled, so it loads nothing itself and runs as an inline worker
// as well (the phone app's desk is one file, with nothing beside it to load).

import { createJit, type Jit } from '../../engine/sim/pico/jit.mjs';
import { uf2Blocks } from '../../engine/sim/pico/program';
import { SCREEN_H, SCREEN_W, type FromPico, type PicoWires, type ToPico } from './protocol';

type Exports = Record<string, (...args: number[]) => number> & { memory: WebAssembly.Memory };

/** Cycles between looks at the wall clock: about 2 ms of the chip at 270 MHz, so its sound isn't made in lumps. */
const SLICE = 500_000;
/** How long one turn of the loop may run the cores before letting messages in, ms. */
const TURN_MS = 14;
const FRAME_MS = 33;
/** Further behind than this (the tab was hidden), the lost time is just let go, µs. */
const MAX_CATCH_UP = 250_000;

let x: Exports | null = null;
let jit: Jit | null = null;
let paused = false;
let looping = false;
/** Wall clock (ms) the chip's timer is lined up with, and the timer then (µs). */
let wallBase = 0;
let timerBase = 0;
let lastLo = 0;
let timerUs = 0;
const keys: number[] = [];
let lastWrites = -1;
let lastPost = 0;
/** Sound frames already posted. */
let heard = 0;
let wires: PicoWires = { screen: null, sound: null };
/** Since `at`: the chip's timer then, and how many pictures were posted. */
const stat = { at: 0, timer: 0, shown: 0 };

const post = (m: FromPico, transfer: Transferable[] = []): void => self.postMessage(m, { transfer });

/** The chip's timer in µs, kept as a float from its wrapping 32-bit count. */
function readTimer(): number {
  const lo = x!.rp_timer_us_lo() >>> 0;
  timerUs += (lo - lastLo) >>> 0;
  lastLo = lo;
  return timerUs;
}

function wire({ screen, sound }: PicoWires): void {
  x!.rp_lcd_attach(...(screen ?? [-1, -1, -1, -1, -1]));
  x!.rp_i2s_attach(...(sound ?? [-1, -1, -1]));
}

async function start(core: WebAssembly.Module, uf2: ArrayBuffer, whx?: ArrayBuffer): Promise<void> {
  const instance = await WebAssembly.instantiate(core, {});
  x = instance.exports as unknown as Exports;
  jit = createJit(instance);
  const mem = new Uint8Array(x.memory.buffer);
  const flash = x.rp_flash();
  mem.fill(0xff, flash, flash + x.rp_flash_size());
  let blocks = 0;
  for (const { address, data } of uf2Blocks(new Uint8Array(uf2))) {
    if (address < 0x10000000 || address + data.length > 0x10000000 + x.rp_flash_size()) continue;
    mem.set(data, flash + address - 0x10000000);
    blocks++;
  }
  if (!blocks) {
    post({ t: 'error', message: 'Not a UF2 for the RP2040' });
    return;
  }
  if (whx) mem.set(new Uint8Array(whx), flash + 0x40000);
  x.rp_reset();
  wire(wires);
  heard = 0;
  lastLo = x.rp_timer_us_lo() >>> 0;
  timerUs = 0;
  wallBase = performance.now();
  timerBase = 0;
  stat.at = wallBase;
  stat.timer = x.rp_time_us_lo() >>> 0;
  stat.shown = 0;
  if (!looping) {
    looping = true;
    loop();
  }
}

// A zero-delay turn without setTimeout's 4 ms clamp.
const channel = new MessageChannel();
channel.port1.onmessage = () => loop();
const next = (): void => channel.port2.postMessage(0);

function loop(): void {
  if (!x || paused) {
    looping = false;
    return;
  }
  const began = performance.now();
  let ahead = false;
  while (performance.now() - began < TURN_MS) {
    feedKeys();
    if (readTimer() - timerBase >= (performance.now() - wallBase) * 1000) {
      ahead = true;
      break;
    }
    x.rp_run(SLICE);
    jit!.pump();
    // Behind the wall clock: move the timer on, so the firmware's own clock keeps real time.
    const behind = (performance.now() - wallBase) * 1000 - (readTimer() - timerBase);
    if (behind > MAX_CATCH_UP) {
      wallBase = performance.now();
      timerBase = timerUs;
    } else if (behind > 0) x.rp_timer_skew(Math.floor(behind));
  }
  x.rp_uart_tx_clear(0);
  postSound();
  postFrame();
  postStats();
  if (ahead) setTimeout(loop, 2);
  else next();
}

function feedKeys(): void {
  while (keys.length && x!.rp_uart_rx(0, keys[0])) keys.shift();
}

function postFrame(): void {
  const writes = x!.rp_lcd_writes();
  const now = performance.now();
  if (writes === lastWrites || now - lastPost < FRAME_MS) return;
  lastWrites = writes;
  lastPost = now;
  // The panel is 128 × 160 portrait, column by column; the firmware draws on it turned to landscape,
  // so the picture's top row is the panel's first column and its left edge the panel's last row.
  const fb = new Uint16Array(x!.memory.buffer, x!.rp_lcd_fb(), 128 * 160);
  const out = new Uint8Array(SCREEN_W * SCREEN_H * 4);
  for (let r = 0; r < SCREEN_H; r++) {
    for (let c = 0; c < SCREEN_W; c++) {
      const v = fb[(SCREEN_W - 1 - c) * 128 + r];
      const o = (r * SCREEN_W + c) * 4;
      out[o] = ((v >> 11) & 31) * 8.226;
      out[o + 1] = ((v >> 5) & 63) * 4.048;
      out[o + 2] = (v & 31) * 8.226;
      out[o + 3] = 255;
    }
  }
  post({ t: 'frame', rgba: out.buffer }, [out.buffer]);
  stat.shown++;
}

function postSound(): void {
  const count = x!.rp_i2s_count() >>> 0;
  const size = x!.rp_i2s_cap();
  const n = Math.min((count - heard) >>> 0, size);
  heard = count;
  if (!n) return;
  // A ring of left and right pairs: the low half of each word is the left.
  const ring = new Uint32Array(x!.memory.buffer, x!.rp_i2s_buf(), size);
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) out[i] = ring[(count - n + i) % size];
  post({ t: 'sound', pcm: out.buffer, hz: x!.rp_i2s_hz() }, [out.buffer]);
}

function postStats(): void {
  const now = performance.now();
  if (now - stat.at < 1000) return;
  const cpuUs = x!.rp_time_us_lo() >>> 0;
  const ran = (cpuUs - stat.timer) >>> 0;
  post({ t: 'stats', speed: ran / ((now - stat.at) * 1000), fps: (stat.shown * 1000) / (now - stat.at) });
  stat.at = now;
  stat.timer = cpuUs;
  stat.shown = 0;
}

self.onmessage = (e: MessageEvent<ToPico>) => {
  const m = e.data;
  if (m.t === 'start') {
    wires = m.wires;
    start(m.core, m.uf2, m.whx).catch((err: unknown) => post({ t: 'error', message: String(err) }));
  } else if (m.t === 'wires') {
    wires = m.wires;
    if (x) wire(wires);
  } else if (m.t === 'pause') {
    paused = m.on;
    if (!paused && x && !looping) {
      // Time that went by while paused doesn't count.
      wallBase = performance.now();
      timerBase = readTimer();
      looping = true;
      loop();
    }
  } else if (m.t === 'key') {
    keys.push(26, m.down ? 0 : 1, m.code);
  }
};
