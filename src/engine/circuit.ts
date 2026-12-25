// The saved document: boards on the desk, wires and components plugged into holes.

import type { BoardType } from './breadboard';
import type { ScopeChannel, ScopeFft, ScopeTrigger } from './scope';
import type { MeterMode } from './meter';

export type Id = string;

export interface HoleRef {
  readonly board: Id;
  readonly hole: string;
}

export interface BoardDoc {
  id: Id;
  type: BoardType;
  /** Board centre on the desk, mm. */
  x: number;
  z: number;
  /** A rail strip clipped to this board's edge: it moves with the board. */
  on?: Id;
  /** Turned half way round: row a is at the front, column 1 at the right. Its holes keep their names. */
  turned?: true;
}

export const WIRE_COLORS = ['red', 'black', 'blue', 'yellow', 'green', 'orange', 'white', 'purple'] as const;
export type WireColor = (typeof WIRE_COLORS)[number];

/** A spot on the desk, mm. */
export interface DeskPoint {
  x: number;
  z: number;
}

export interface WireDoc {
  id: Id;
  a: HoleRef;
  b: HoleRef;
  color: WireColor;
  /** Bends between the ends, in order from a to b. */
  points?: DeskPoint[];
}

/** The longest code a part can have, in characters. */
export const SOURCE_MAX = 250_000;
/** The most of what a microcontroller has printed that's kept, characters: the start goes first. */
export const SERIAL_KEEP = 12_000;

/** A component plugged into holes. `pins[i]` is the hole for pin i + 1 (LEDs: anode, then cathode). */
export interface PartDoc {
  id: Id;
  def: string;
  pins: HoleRef[];
  /** Ohms for resistors and potentiometers, farads for capacitors, henries for inductors, millimetres across for LEDs. */
  value?: number;
  /** Switch positions as bits (power module, DIP and slide switches), or a potentiometer's knob (0–1000). */
  state?: number;
  /** What an EEPROM holds, base64. */
  data?: string;
  /** Initial contents for volatile RAM chips, as base64; this does not make them non-volatile. */
  initialMemory?: string;
  /** Compiled ATmega328P program memory, base64. */
  firmware?: string;
  /** What a microcontroller's own EEPROM holds, base64. */
  eeprom?: string;
  /** Original firmware filename, for the Nano inspector. */
  firmwareName?: string;
  /** The code written for it in the Code editor, as last typed: what the part holds may be older. */
  source?: string;
  /** What's round a sensor for it to notice, by `Sense.key` (parts.ts), where someone has set it. */
  around?: Record<string, number>;
  /** A microcontroller's USB cable is out: it goes on what's wired to its VIN or VSYS, or to its 5V or 3V3 pin. */
  unplugged?: true;
  /** What has burnt out in it, if anything has: see burnt.ts. */
  burnt?: Burnt[];
  /** How many times it has been replaced with a new one: what tells the part that's dead from the one put in for it. */
  renewed?: number;
}

export const BURNT_BY = ['amps', 'volts', 'watts', 'reversed'] as const;

/** Something that got more than it stands, and is dead for good. */
export interface Burnt {
  /** Too much of what; `reversed` is volts the wrong way round. */
  by: (typeof BURNT_BY)[number];
  /** How much of it there was, and how much it's made for: amps, volts or watts. */
  at: number;
  made: number;
  /** Only this pin of it, and what's behind that: an output, one of several LEDs, a transistor's base. Unset, all of it. */
  pin?: number;
}

/** What a part holds and how it's set, apart from where it is: what a copy of it starts with. */
export type PartContents = Omit<PartDoc, 'id' | 'def' | 'pins' | 'value' | 'burnt' | 'renewed'>;

/**
 * A bench power supply standing on the desk. Its terminals are holes like any other, named '+' and
 * '-' on a "board" with the supply's id, so leads to it are ordinary wires.
 */
export interface SupplyDoc {
  id: Id;
  /** Centre on the desk, mm. */
  x: number;
  z: number;
  /** Output voltage, 0–30 V. */
  volts: number;
  /** The most current it gives, amps (0.1–5): past this it lowers its voltage to hold the current there. */
  limit: number;
  /** Its output switched off: the terminals carry nothing until it's switched back on. */
  off?: boolean;
}

/** A bench signal generator: a wave or a sound out of its OUT socket, above whatever its GND socket is wired to. */
export interface GeneratorDoc {
  id: Id;
  /** Centre on the desk, mm. */
  x: number;
  z: number;
  wave: 'sine' | 'square' | 'triangle' | 'guitar' | 'drums' | 'file' | 'live';
  /** Cycles a second; it's nothing to a sound. */
  hz: number;
  /** How many times as fast as it was a sound is played, if not just as fast. */
  speed?: number;
  /** For 'file': the start of a sound of your own (`packSound`), and the name of the file it came from. */
  sound?: string;
  soundName?: string;
  /** From the bottom of the wave to its top. */
  volts: number;
  /** How far the middle of the wave is above its GND, volts. */
  offset: number;
  /** Its output switched off. */
  off?: boolean;
}

export interface MeterDoc {
  id: Id;
  /** Centre on the desk, mm. */
  x: number;
  z: number;
  mode: MeterMode;
}

/**
 * A high-impedance oscilloscope standing on the desk. Its channels' settings lie side by side under names of their own
 * (`channelOf` and `channelChange` in scope.ts read and write them), because older versions look for them there.
 */
export interface ScopeDoc {
  id: Id;
  /** Centre on the desk, mm. */
  x: number;
  z: number;
  /** One with four channels. Unset, it has two. */
  channels?: 4;
  /** Seconds across the screen (ten divisions), one of SCOPE_TIMEBASES. */
  timebase: number;
  /** CH1's volts per division, one of SCOPE_VOLTS_PER_DIV. */
  voltsPerDiv: number;
  /** CH2's volts per division; CH1's when unset (older saves had one knob for both). */
  voltsPerDiv2?: number;
  voltsPerDiv3?: number;
  voltsPerDiv4?: number;
  /** 20 V a division. The setting itself says 10, the most an older version knows: it would keep a 20 as a 10. */
  wide1?: boolean;
  wide2?: boolean;
  wide3?: boolean;
  wide4?: boolean;
  /** Where each channel's 0 V line sits, in divisions above the middle of the screen. */
  offset1?: number;
  offset2?: number;
  offset3?: number;
  offset4?: number;
  /** A channel switched off the screen. */
  off1?: boolean;
  off2?: boolean;
  off3?: boolean;
  off4?: boolean;
  /** AC coupling: the channel's average is taken off, so a small ripple on a steady voltage shows. */
  ac1?: boolean;
  ac2?: boolean;
  ac3?: boolean;
  ac4?: boolean;
  /** A channel shown upside down. */
  flip1?: boolean;
  flip2?: boolean;
  flip3?: boolean;
  flip4?: boolean;
  /** With four channels, the one the vertical knobs turn; CH1 when unset. */
  chosen?: ScopeChannel;
  /** What the picture locks onto; the default is CH1 rising through the middle of its swing. */
  trigger?: ScopeTrigger;
  /** The screen shows a signal's frequencies in place of the waves. */
  fft?: ScopeFft;
}

/** Which way a probe's level has to go to pause the circuit. */
export type Edge = 'rise' | 'fall' | 'any';

/** A logic probe clipped onto a hole, shown as a channel in the probes panel. */
export interface ProbeDoc {
  id: Id;
  at: HoleRef;
  /** A breakpoint: the circuit pauses when the probe's level goes this way. */
  break?: Edge;
}

/** A note on the board: a short label pinned to a hole, to say what something is ("Clock", "A register"). */
export interface NoteDoc {
  id: Id;
  /** The hole it's pinned to. */
  at: HoleRef;
  text: string;
  /**
   * Where the label sits, moved off its hole: across and back on the desk (x, z, in the desk's units)
   * from the hole, with a faint line back to it. Unset: just above the hole.
   */
  off?: [number, number];
}

/** The furthest a note's label can sit from its hole, either way, in the desk's units. */
export const NOTE_REACH = 400;

/** The longest a note can be, in characters. */
export const NOTE_MAX = 140;
/** The most notes a circuit can hold. */
export const NOTES_MAX = 100;

export interface CircuitDoc {
  version: 1;
  name?: string;
  boards: BoardDoc[];
  wires: WireDoc[];
  parts: PartDoc[];
  probes?: ProbeDoc[];
  notes?: NoteDoc[];
  supplies?: SupplyDoc[];
  meters?: MeterDoc[];
  scopes?: ScopeDoc[];
  generators?: GeneratorDoc[];
  /**
   * Parts in it burn out when they get more than they stand. Only a circuit put together since they can has this: one
   * from before goes on as it did.
   */
  burns?: true;
  nextId: number;
}

export const holeKey = (r: HoleRef): string => `${r.board}:${r.hole}`;
export const sameHole = (a: HoleRef, b: HoleRef): boolean => a.board === b.board && a.hole === b.hole;

/** A clear desk: what a new circuit starts from. */
export function emptyDoc(): CircuitDoc {
  return { version: 1, boards: [], wires: [], parts: [], nextId: 1 };
}

/** One breadboard and nothing on it (tests and benchmarks build on this). */
export function createDoc(): CircuitDoc {
  return { version: 1, boards: [{ id: 'b1', type: 'bb830', x: 0, z: 0 }], wires: [], parts: [], nextId: 2 };
}

/** Hands out a fresh id and advances the document's counter. */
export function allocId(doc: CircuitDoc, prefix: string): Id {
  return `${prefix}${doc.nextId++}`;
}

export interface Occupant {
  kind: 'wire' | 'part';
  id: Id;
  /** Wire end (0 = a, 1 = b) or part pin index. */
  pin: number;
}

/** Which lead sits in each hole. A real breadboard hole takes exactly one lead. */
export function occupancy(doc: CircuitDoc): Map<string, Occupant> {
  const map = new Map<string, Occupant>();
  for (const w of doc.wires) {
    map.set(holeKey(w.a), { kind: 'wire', id: w.id, pin: 0 });
    map.set(holeKey(w.b), { kind: 'wire', id: w.id, pin: 1 });
  }
  for (const p of doc.parts) p.pins.forEach((ref, pin) => map.set(holeKey(ref), { kind: 'part', id: p.id, pin }));
  return map;
}
