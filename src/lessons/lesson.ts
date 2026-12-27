// What a lesson is: a circuit to start from, the parts it needs and steps. Each step says what has to be
// true to go on, never how it has to be built, so any way of building it that works will do (check.ts).

import type { CircuitDoc } from '../engine/circuit';

/**
 * Somewhere in the circuit, by what's there: '+' and '-' (whatever's held at the supply's two ends), a leg of a
 * part ('led.-', 'NE555.OUT', any one of them if there are several), any leg of a part ('button'), or a hole
 * of the first breadboard ('c10', 'T-3'). A button's legs are all 'button.side'.
 */
export type End = string;
/** What's between two ends. Any of several pairs will do. */
export type Ways = readonly (readonly [End, End])[];
/** From one number to another, both included. */
export type Range = readonly [number, number];

/** Something that has to be true. `part` is a part's id, or its kind ('led' is any colour of LED). */
export type Need =
  | { is: 'power' }
  /** So many of a part are on the board with their legs apart, set to a value in this range. */
  | { is: 'put'; part: string; count?: number; value?: Range }
  | { is: 'joined'; a: End; b: End }
  /** An LED the right way round with so much resistance in line, from the first end to the second. */
  | { is: 'light'; ways: Ways; ohms: Range; count?: number }
  /**
   * A part with one leg at each end, the + leg at the first if it has one. `legs` for a part with more than two,
   * but a button, which has two sides.
   */
  | { is: 'between'; part: string; ways: Ways; value?: Range; legs?: readonly [number, number]; count?: number }
  | { is: 'volts'; at: End; value: Range }
  /** So many LEDs are lit, and if `of` is given, there are that many on the board. */
  | { is: 'lit'; count: number; of?: number }
  /** So many amps go through an LED. */
  | { is: 'amps'; value: Range }
  /** An LED that's lit while a button is down and only then; `through` the transistor, not the button. */
  | { is: 'pressed'; through?: 'transistor' }
  /** An LED goes from bright to dark as a knob turns. */
  | { is: 'dims' }
  /** An LED stays lit this long after a button's let go, seconds, and then goes dark. */
  | { is: 'fades'; seconds: number }
  /** An LED goes on and off by itself, once in this many seconds. */
  | { is: 'blinks'; every: Range }
  /** An LED is lit in just so many of the four ways two switches can be set. */
  | { is: 'settings'; lit: number };

export interface Step {
  /** "Add a resistor". */
  title: string;
  /** What to do, a line each, with the holes it goes in. Lines of a program end in a semicolon. */
  say: string;
  /** The same for fingers, where they go about it another way. */
  tap?: string;
  need: readonly Need[];
  /**
   * What the hint points at: ends (a free hole there lights up), or a part by itself ('button'), which lights
   * up whole. 'led.+|c20' is the leg once there's an LED, wherever it went, and the hole till then. The same leg twice
   * is that leg of two parts.
   */
  at: readonly End[];
  /** Also done when the step it leads to is, the next one without this: there's more than one way there. */
  onTheWay?: true;
}

export interface Lesson {
  start: CircuitDoc;
  /** The parts panel's tiles that it needs. */
  parts: readonly string[];
  steps: readonly Step[];
  /** The power is off to begin with. */
  off?: true;
}
