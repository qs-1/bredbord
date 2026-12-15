// How a module (a screen, an amplifier) is wired to a Pico, against the pins the Pico's program says it
// uses for it: a program that says "TFT SCL" is on GP18 wants the module's SCL there.

import type { Id } from '../../circuit';
import type { PicoProgram } from './program';

/** What a module's pin is wired to: a GPIO of its Pico, something held low or high, or nothing that says. */
export type PinWire = number | 'low' | 'high' | null;

export interface PicoWiring {
  /** The Pico most of its pins go to, or null if none does. */
  pico: Id | null;
  /** By the module's own pin names. */
  pins: Record<string, PinWire>;
}

/**
 * What's to change in the wiring, a line for each pin that's not where the program wants it; empty when
 * they all are, or the program doesn't say. Its pins go by the last word of what it calls them.
 */
export function wiringFaults({ pins }: PicoWiring, program: PicoProgram | null): string[] {
  const faults: string[] = [];
  for (const { gpio, label } of program?.pins ?? []) {
    const name = label.split(' ').pop() ?? '';
    if (!(name in pins)) continue;
    const at = pins[name];
    if (at !== gpio) faults.push(`Wire ${name} to GP${gpio}${typeof at === 'number' ? `, not GP${at}` : ''}`);
  }
  return faults;
}
