// What parts stand before they're harmed, all in one place, and how long they stand more than that. A part that's sold
// by what it stands has that figure with it instead: a resistor's watts, and a transistor's and a diode's amps, in
// parts.ts, a battery's in batteries.ts, a board's pins in boards.ts and a sensor's supply in its model.
//
// The simulator says so while something gets more, and if parts can burn out it adds up what that does to them.

import type { Burnt } from './circuit';
import type { Family } from './sim/chips';

// ---- lights and small parts ----

/** What LEDs are made for, amps, and where one starts to burn out. */
export const LED_MADE = 0.02;
export const LED_LIMIT = 0.045;
/** More than this into a base is one with no resistor to hold it back, amps: nothing here needs a tenth of it. */
export const BASE_LIMIT = 0.2;
/**
 * How many times what it's sold for a resistor burns out at. It stands twice that well enough that people rarely
 * notice, so it isn't said before.
 */
export const RESISTOR_STANDS = 2;
/** What a small coil's wire stands, watts, and the volts from one cut off that hurt what's round it. */
export const COIL_WATTS = 0.5;
export const KICK_VOLTS = 60;
/** What an electrolytic capacitor stands the wrong way round, volts. */
export const REVERSE_LIMIT = 1;
export const PHOTORESISTOR_WATTS = 0.1;
export const THERMISTOR_WATTS = 0.05;

// ---- chips ----

/** Supply voltage past which each family is damaged (absolute maximum ratings), and what any of them stands backwards. */
export const MAX_VCC: Readonly<Record<Family, number>> = {
  LS: 7,
  HC: 7,
  CMOS: 6.25,
  NE555: 18,
  AVR: 6,
  C02: 7,
  RP2040: 3.63,
  ESP32: 3.6,
  ANALOG: 32,
};
export const BACKWARDS_LIMIT = 0.5;
/**
 * What the protection inside a microcontroller's pin carries away for good, amps. Too many volts through a few kΩ, as
 * from a module that pulls its wires up to 5 V, are no good for reading but don't kill it.
 */
export const PIN_BEARS = 0.002;
/**
 * Current one output pin can take before it's damaged (absolute maximum ratings). 74LS, the memories and
 * the 65C02 give no figure, so they get 100 mA, the top of a 74LS's short-circuit current: an LED straight
 * on one of their outputs is fine, as people often wire them.
 */
export const MAX_OUT_AMPS: Readonly<Record<Family, number>> = {
  LS: 0.1,
  HC: 0.025,
  CMOS: 0.1,
  NE555: 0.2,
  AVR: 0.04,
  C02: 0.1,
  RP2040: 0.05,
  ESP32: 0.04,
  // They hold their current themselves.
  ANALOG: Infinity,
};
/** What one output of each motor driver switches, amps. */
export const L293D_AMPS = 0.6;
export const ULN_AMPS = 0.5;

// ---- power ----

/** The most a USB port and a power module give out, amps. */
export const RAIL_AMPS = { usb: 0.5, module: 0.7 } as const;
/** The heat a TO-220 gets rid of with nothing bolted to it, watts. */
export const BARE_WATTS = 2.5;
/** What a Nano's VIN stands, volts, and what a regulator that small can get rid of, soldered to that little board, watts. */
export const NANO_VIN = 20;
export const NANO_WATTS = 1;
export const PICO_VSYS = 5.5;
/** What the ESP32 board's AMS1117 stands, volts, and can get rid of there, watts. */
export const ESP32_VIN = 15;
export const ESP32_WATTS = 1.2;

// ---- what moves and what sounds ----

export const MOTOR_VOLTS = 9;
export const BUZZER_VOLTS = 8;
export const SPEAKER_WATTS = 0.5;
export const RELAY = { coilVolts: 7.5, contactAmps: 2 } as const;

// ---- how long that lasts ----

/** Something in a part that's getting more than it stands. */
export interface Strain {
  by: Burnt['by'];
  /** How much it gets, and what it stands: amps, volts or watts. */
  at: number;
  most: number;
  /** What it's said to be made for, if that isn't what it stands. */
  made?: number;
  /** The pin it's at, if only what's behind that goes: see `Burnt`. */
  pin?: number;
  /** How slowly it goes, seconds: TAKES, if it isn't said. */
  takes?: number;
  /** It looks after itself: it cuts out instead, till the power has been off. What does, in a sentence. */
  cuts?: string;
}

/** Something making twice the heat it stands lasts this long, seconds, unless it says otherwise. */
export const TAKES = 3;
/** Things with more to heat up, or that rarely go at once. */
export const SLOWLY = 10;
export const MOTOR_TAKES = 20;
export const BATTERY_TAKES = 1200;

/**
 * How much of its life a second of this costs, 1 being all of it. What makes the heat is the current or the voltage
 * squared, so a fifth over lasts for several seconds, three times over for less than half of one, and ten times over is
 * gone at once.
 */
export function wear({ by, at, most, takes = TAKES }: Strain): number {
  const over = at / most;
  return ((by === 'amps' || by === 'volts' ? over * over : over) - 1) / takes;
}
