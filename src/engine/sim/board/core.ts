// What a microcontroller board's chip is to the circuit it runs in (see run.ts): the Pico's RP2040, the ESP32.

import type { BusReader } from '../chips';

/**
 * A bus handed over a word at a time, by the bits of its pins: how the core is to read it. `select` 31 is none. A wire
 * read by its pulses it only has to watch, as it does any pin.
 */
export interface BusTap {
  mode: BusReader['mode'];
  clock: number;
  data: number;
  select: number;
}

/**
 * Changes a chip has made, in time order: when each was (µs of its own time), and what, as eight words (of
 * which 3 on are used): what it drives, where it drives, the kind, and two more. Kind 0 is a change on the pins, 2 one
 * of their pulls too (up, down); 1 is a serial byte on a tap (a: the tap, b: the byte), 3 an I2S sample (a: the tap, the
 * channel above it and the bits above that, b: the sample); 4 a voltage it puts on a pin (a: the pin, b: millivolts, or
 * NO_VOLTS once it lets go). 5 is something done on an I2C bus worked by the board (a: `I2C_START` and so on, SCL's bit
 * above it and SDA's above that; b: the byte, or whether it ACKs what it reads), which waits for `heard`.
 */
export interface BoardChanges {
  t: Float64Array;
  words: Uint32Array;
}
export const PINS = 0;
export const BYTE = 1;
export const PULLS = 2;
export const SAMPLE = 3;
export const VOLTS = 4;
export const I2C = 5;
export const [I2C_START, I2C_WRITE, I2C_READ, I2C_STOP] = [0, 1, 2, 3];
export const NO_VOLTS = 0xffffffff;

/** Its pins as masks: the level it drives, where it does, and its pulls. */
export interface BoardPins {
  out: number;
  oe: number;
  up: number;
  down: number;
}

/** A chip that runs a little ahead of the circuit. Pins are bits of a word, numbered as its board says (`BoardSpec`). */
export interface BoardCore {
  /** Power on, or out of reset: its time starts over. */
  power(): void;
  /** Its own time, µs. */
  now(): number;
  /** Goes on for `us` more, or till a change on a pin it stops at. */
  run(us: number): void;
  /**
   * The buses it hands over (up to four), the pins whose changes are noted, of those the ones it stops at, all with
   * something on them, and the I2C buses the board works by itself: it may hand those over a byte at a time.
   */
  watch(
    taps: readonly BusTap[],
    seen: number,
    stop: number,
    wired: number,
    own: readonly { scl: number; sda: number }[],
  ): void;
  /** The answer to a byte on one of those: 1 for an ACK and 256 for none, or the byte that was read. */
  heard?(value: number): void;
  /** The levels on its pins. */
  inputs(levels: number): void;
  /** What's at one of its analog inputs: volts now, where they're heading, and with what time constant, µs. */
  analog(input: number, volts: number, heading: number, tau: number): void;
  pins(): BoardPins;
  /** Whether its own light is lit. */
  led(): boolean;
  /** The changes noted: `n` lots of eight words from word `at` on. They're gone once cleared. */
  notes(): { words: Uint32Array; at: number; n: number };
  clear(): void;
  /** What it has noted since the last look, or null if it did nothing; cleared. */
  take(): BoardChanges | null;
  /** Its serial port: whether it's there yet, a byte for it (false if it can't take one now), and what it has said. */
  listens(): boolean;
  put(byte: number): boolean;
  said(): Uint8Array;
  /** Why it can't go on, or ''. */
  readonly fault: string;
}

/** The board a chip is on. */
export interface BoardSpec {
  /** What it's called: "The Pico couldn't start". */
  name: string;
  /** Header pin of each bit; 0 for those that don't come out. */
  pins: readonly number[];
  /** The header pin that holds it in reset while it's low. */
  reset: number;
  /** Bits the board itself holds high. */
  high: number;
  /** The bit each of its analog inputs is on. */
  analog: readonly number[];
  /** How long MicroPython's prompt can take to come up, µs, once its serial port is there. */
  prompt: number;
}
