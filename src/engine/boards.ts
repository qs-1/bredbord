// The microcontroller boards: what each is called, which of its header pins are which, and what it takes and gives
// when it comes to power.

import {
  ESP32_PIN_NAMES,
  ESP32_POWER,
  NANO_PIN_NAMES,
  PICO_PIN_NAMES,
  PICO_POWER,
  UNO_PIN_NAMES,
  type PartDef,
} from './parts';
import { NANO_POWER } from './sim/nano';
import { UNO_JACK, UNO_POWER } from './uno';

export interface Board {
  /** As in "the Nano". */
  name: string;
  /** Header pin names, pin 1 first; some have a second after a slash. */
  pins: readonly string[];
  /** Header pins that give 5 V and 3.3 V while it's plugged in, and its grounds. */
  v5: number;
  v3: number;
  gnd: readonly number[];
  /** The most its 3.3 V pin may give, amps, by its maker. */
  amps3: number;
  /** Where to power it from without its USB, and with what. */
  feed: { pin: number; volts: string };
  /** The pin a circuit's + rail is wired to. */
  plus: number;
  /** Which pins are I/O, and which of those can read a voltage. */
  io: RegExp;
  analog: RegExp;
  /** The most its pins stand, volts, for one that isn't made for 5 V; its reset pin is one of those. */
  most?: number;
  reset?: RegExp;
  /** An Arduino's: it runs programs for the ATmega328P, and theirs run on it. */
  atmega?: true;
  /** What may be plugged into its barrel jack, volts, and what's usual there. */
  jack?: { readonly min: number; readonly max: number; readonly usual: readonly number[] };
  /** Its pins are found by the names printed on it, not counted from pin 1. */
  named?: true;
}

export type BoardKind = 'nano' | 'uno' | 'pico' | 'esp32';

export const BOARDS: Readonly<Record<BoardKind, Board>> = {
  nano: {
    name: 'Nano',
    pins: NANO_PIN_NAMES,
    v5: NANO_POWER.v5,
    v3: NANO_POWER.v3,
    gnd: NANO_POWER.gnd,
    amps3: 0.05,
    feed: { pin: NANO_POWER.vin, volts: '7 to 12 V' },
    plus: NANO_POWER.v5,
    io: /^[DA]\d/,
    analog: /^A\d/,
    atmega: true,
  },
  uno: {
    name: 'Uno',
    pins: UNO_PIN_NAMES,
    v5: UNO_POWER.v5,
    v3: UNO_POWER.v3,
    gnd: UNO_POWER.gnd,
    amps3: 0.05,
    feed: { pin: UNO_POWER.vin, volts: '7 to 12 V' },
    plus: UNO_POWER.v5,
    io: /^[DA]\d/,
    analog: /^A\d/,
    atmega: true,
    jack: UNO_JACK,
    named: true,
  },
  pico: {
    name: 'Pico',
    pins: PICO_PIN_NAMES,
    v5: PICO_POWER.vbus,
    v3: PICO_POWER.v3,
    gnd: PICO_POWER.gnd,
    amps3: 0.3,
    feed: { pin: PICO_POWER.vsys, volts: '1.8 to 5.5 V' },
    plus: PICO_POWER.v3,
    io: /^GP\d/,
    analog: /^GP2[678]\b/,
    // The RP2040 stands half a volt more than its 3.3 V supply.
    most: 3.8,
    reset: /^RUN$/,
  },
  esp32: {
    name: 'ESP32',
    pins: ESP32_PIN_NAMES,
    v5: ESP32_POWER.v5,
    v3: ESP32_POWER.v3,
    gnd: ESP32_POWER.gnd,
    // What its regulator has over once the chip has had what WiFi takes.
    amps3: 0.5,
    feed: { pin: ESP32_POWER.v5, volts: '5 V' },
    plus: ESP32_POWER.v3,
    io: /^P\d/,
    // Those that can be read with WiFi on too, and the ones that can't.
    analog: /^P(3[2-69]|[024]|1[2-5]|2[5-7])\b/,
    most: 3.7,
    reset: /^EN$/,
  },
};

export const isBoard = (kind: string | undefined): kind is BoardKind => !!kind && Object.hasOwn(BOARDS, kind);

/** What's known of a board, or null for a part that isn't one. */
export const boardOf = (def: PartDef | undefined): Board | null => (isBoard(def?.kind) ? BOARDS[def.kind] : null);

/** Whether a part is an Arduino with an ATmega328P, a Nano or an Uno: what runs on one runs on the other. */
export const isAtmega = (def: PartDef | undefined): def is Extract<PartDef, { kind: 'nano' | 'uno' }> =>
  !!boardOf(def)?.atmega;

/** A pin's name in a sentence. */
export const pinOf = (board: Board, pin: number): string => board.pins[pin - 1].split('/')[0];

/** The same for finding it on the board: "VIN (pin 30)", or only its name on one that has no numbers. */
export const pinAt = (board: Board, pin: number): string => `${pinOf(board, pin)}${board.named ? '' : ` (pin ${pin})`}`;
