// Messages between the app and a Pico's worker (worker.ts).

export type ToPico =
  /**
   * Boot the RP2040 core (`core`, rp2040.wasm compiled) from a UF2 image; `whx` is Doom's WAD data,
   * written to flash at 0x10040000.
   */
  | { t: 'start'; core: WebAssembly.Module; uf2: ArrayBuffer; whx?: ArrayBuffer; wires: PicoWires }
  /** Something was rewired while it runs. */
  | { t: 'wires'; wires: PicoWires }
  /** While paused the chip stands still and its timer doesn't move on. */
  | { t: 'pause'; on: boolean }
  /** A key for the firmware's serial keyboard (UART0): an SDL scancode. */
  | { t: 'key'; code: number; down: boolean };

/** The GPIOs its modules are on, null for a module that isn't wired to it. */
export interface PicoWires {
  /** An ST7735's SCL, SDA, DC, CS and RES; -1 for a pin tied off. */
  screen: [number, number, number, number, number] | null;
  /** An I2S amplifier's DIN, BCLK and LRC. */
  sound: [number, number, number] | null;
}

export type FromPico =
  /** The screen's picture, 160 × 128 RGBA, top row first. */
  | { t: 'frame'; rgba: ArrayBuffer }
  /** Sound sent to the amplifier: 16-bit left, right, left…, `hz` pairs a second. */
  | { t: 'sound'; pcm: ArrayBuffer; hz: number }
  /** How fast it runs: the share of real time the cores keep up with, and screen frames a second. */
  | { t: 'stats'; speed: number; fps: number }
  | { t: 'error'; message: string };

export const SCREEN_W = 160;
export const SCREEN_H = 128;
