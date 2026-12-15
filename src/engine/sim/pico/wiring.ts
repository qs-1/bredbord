// How a module (a screen, an amplifier) is wired to a Pico, and whether that can work: each signal pin
// against what the RP2040 can do on the GPIO it's on, and against the pins the Pico's program says it uses.

import type { Id } from '../../circuit';
import type { PicoProgram } from './program';

/** What a module's pin is wired to: a GPIO of its Pico, something held low or high, or nothing that says. */
export type PinWire = number | 'low' | 'high' | null;

export interface PicoWiring {
  /** The Pico most of the signal pins go to, or null if none does. */
  pico: Id | null;
  /** By the module's own pin names. */
  pins: Record<string, PinWire>;
}

/** The pins that carry each module's signals, and the ones that work tied off instead of driven. */
export const TFT_SIGNALS = ['SCL', 'SDA', 'DC', 'CS', 'RES'] as const;
export const AMP_SIGNALS = ['DIN', 'BCLK', 'LRC'] as const;
const TIED: Record<string, PinWire> = { CS: 'low', RES: 'high' };

/** Each RP2040 SPI clock and data output is on every fourth GPIO, swapping between SPI0 and SPI1 every eight. */
const spiOf = (gpio: number): number => (gpio >> 3) & 1;
const isSck = (gpio: PinWire): boolean => typeof gpio === 'number' && gpio % 4 === 2;
const isTx = (gpio: PinWire): boolean => typeof gpio === 'number' && gpio % 4 === 3;

/** The GPIOs a screen is driven from (-1: tied off), or null if it isn't wired so that it could be. */
export function screenPins({ pico, pins }: PicoWiring): [number, number, number, number, number] | null {
  const { SCL, SDA, DC, CS, RES } = pins;
  if (!pico || !isSck(SCL) || !isTx(SDA) || spiOf(SCL as number) !== spiOf(SDA as number)) return null;
  const or = (wire: PinWire, tied: PinWire): number | null =>
    typeof wire === 'number' ? wire : wire === tied ? -1 : null;
  const cs = or(CS, TIED.CS);
  const res = or(RES, TIED.RES);
  if (typeof DC !== 'number' || cs === null || res === null) return null;
  return [SCL as number, SDA as number, DC, cs, res];
}

/** The GPIOs an I2S amplifier listens to, or null if any is missing. */
export function ampPins({ pico, pins }: PicoWiring): [number, number, number] | null {
  const { DIN, BCLK, LRC } = pins;
  return pico && typeof DIN === 'number' && typeof BCLK === 'number' && typeof LRC === 'number'
    ? [DIN, BCLK, LRC]
    : null;
}

/**
 * What's to change in the wiring, a line for each pin that's wrong; empty when it's right. The program's
 * pins go by the last word of what it calls them: "TFT SCL" is for the pin marked SCL.
 */
export function wiringFaults(signals: readonly string[], wiring: PicoWiring, program: PicoProgram | null): string[] {
  const { pins } = wiring;
  const faults: string[] = [];
  for (const name of signals) {
    const at = pins[name] ?? null;
    if (TIED[name] && at === TIED[name]) continue;
    const want = program?.pins.find((p) => p.label.split(' ').pop() === name)?.gpio;
    if (want !== undefined) {
      if (at !== want) faults.push(`Wire ${name} to GP${want}${typeof at === 'number' ? `, not GP${at}` : ''}`);
    } else if (typeof at !== 'number') faults.push(`${name} isn't wired to a Pico`);
    else if (name === 'SCL' && !isSck(at)) faults.push(`SCL is on GP${at}, which can't be an SPI clock`);
    else if (name === 'SDA' && !isTx(at)) faults.push(`SDA is on GP${at}, which can't send SPI data`);
    else if (name === 'SDA' && isSck(pins.SCL) && spiOf(at) !== spiOf(pins.SCL as number))
      faults.push(`SCL and SDA are on different SPI ports`);
  }
  return faults;
}
