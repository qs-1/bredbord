// The parts bin: what each component is, its pinout, and how it sits in the board.

import type { TerminalRow } from './breadboard';
import { UNO_SOCKETS } from './uno';

export type LedColor = 'red' | 'green' | 'yellow' | 'blue' | 'white';

interface PartBase {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
}

export interface DipDef extends PartBase {
  readonly kind: 'dip';
  readonly family: 'logic' | 'timing' | 'analog' | 'memory' | 'cpu';
  /** Text printed on the package. */
  readonly label: string;
  readonly pins: number;
  /** 0.6" wide package (EEPROMs, RAM) instead of 0.3". */
  readonly wide: boolean;
  readonly pinNames: readonly string[];
}

export interface LedDef extends PartBase {
  readonly kind: 'led';
  readonly color: LedColor;
}

export interface ResistorDef extends PartBase {
  readonly kind: 'resistor';
  /** The heat it's sold for, and its body's length and radius, mm: the more it has to get rid of, the bigger it is. */
  readonly watts: number;
  readonly length: number;
  readonly radius: number;
}

/**
 * An MB102-style module that plugs into the end of a board and feeds both pairs of rails. Like the
 * real one, each side has a jumper choosing 5 V, 3.3 V or off for its + rail; − is always ground.
 */
export interface PowerDef extends PartBase {
  readonly kind: 'power';
}

/** A power module jumper's positions, in the order they sit on the board. */
export const POWER_JUMPERS = [
  { label: '5 V', volts: 5 },
  { label: 'Off', volts: null },
  { label: '3.3 V', volts: 3.3 },
] as const;

/** Which side of a power module: 0 feeds the top rails (pins 1–2), 1 the bottom rails (pins 3–4). */
export type PowerSide = 0 | 1;

// A power module's state: bit 0 is its on switch, bits 1–2 the top jumper, bits 3–4 the bottom one.
// 0 is 5 V, so modules saved before the jumpers existed keep both sides at 5 V.
const jumperShift = (side: PowerSide): number => 1 + 2 * side;

/** Where a side's jumper sits: an index into POWER_JUMPERS. */
export function powerJumper(state: number | undefined, side: PowerSide): number {
  const j = ((state ?? 0) >> jumperShift(side)) & 3;
  return j < POWER_JUMPERS.length ? j : 0;
}

/** The state with a side's jumper moved to position `j`. */
export function withPowerJumper(state: number | undefined, side: PowerSide, j: number): number {
  const shift = jumperShift(side);
  return ((state ?? 0) & ~(3 << shift)) | ((j & 3) << shift);
}

/** What a side's + rail gets: volts, or null when its jumper is off. */
export const powerSideVolts = (state: number | undefined, side: PowerSide): number | null =>
  POWER_JUMPERS[powerJumper(state, side)].volts;

/** A power module's setting in words, such as "5 V" or "Top 5 V, bottom 3.3 V". */
export function powerText(state: number | undefined): string {
  const [top, bottom] = ([0, 1] as const).map((side) => POWER_JUMPERS[powerJumper(state, side)].label);
  return top === bottom
    ? top === 'Off'
      ? 'Both sides off'
      : top
    : `Top ${top === 'Off' ? 'off' : top}, bottom ${bottom === 'Off' ? 'off' : bottom}`;
}

/**
 * A 4-leg 6 mm tactile switch. Two pairs of legs are always joined inside, and pressing joins the pairs:
 * see `buttonPairs`.
 */
export interface ButtonDef extends PartBase {
  readonly kind: 'button';
}

/**
 * A button's two pairs of legs that are always joined, by index. As on a real 6 mm switch across the
 * channel, the legs facing each other over it (in the same column) are the joined ones, so pressing joins
 * one column to the other, the two legs on the same side, however its legs are listed. Legs not in a
 * column together (off the terminal rows) pair 1–2 and 3–4.
 */
export function buttonPairs(pins: readonly { hole: string }[]): readonly [[number, number], [number, number]] {
  const col = (i: number): string | undefined => /^[a-j](\d+)$/.exec(pins[i]?.hole ?? '')?.[1];
  if (col(0) && col(0) === col(2) && col(0) !== col(1))
    return [
      [0, 2],
      [1, 3],
    ];
  return [
    [0, 1],
    [2, 3],
  ];
}

/** A DIP switch: switch k joins pin k to the pin across from it. */
export interface SwitchDef extends PartBase {
  readonly kind: 'dipswitch';
  readonly positions: number;
}

/** Two legs side by side. `value` is in farads; electrolytics have a + leg (the first). */
export interface CapacitorDef extends PartBase {
  readonly kind: 'capacitor';
  readonly style: 'ceramic' | 'electrolytic';
}

/** A coil of copper wire on a ferrite core, on two legs. `value` is in henries. */
export interface InductorDef extends PartBase {
  readonly kind: 'inductor';
}

/** An axial diode, anode then cathode (the band). */
export interface DiodeDef extends PartBase {
  readonly kind: 'diode';
  readonly vf: number;
  /** Series resistance once it conducts, ohms. */
  readonly ohms: number;
  readonly glass: boolean;
  /** What it does to a signal: its saturation current, the volts for e times the current, and what's in series. */
  readonly curve?: { readonly amps: number; readonly slope: number; readonly ohms: number };
  /** A Zener's voltage: backwards it holds off anything less, and conducts past it. */
  readonly zener?: number;
}

/** Three legs in a row: end, wiper, end. `value` is the full resistance; `state` the knob, 0–1000. */
export interface PotDef extends PartBase {
  readonly kind: 'pot';
}

/** A TO-92 transistor, three legs in a row (datasheet pins 1–3, flat face towards you). */
export interface TransistorDef extends PartBase {
  readonly kind: 'transistor';
  /** What each leg is: emitter, base and collector, or the other way round. */
  readonly legs: 'EBC' | 'CBE';
  /** What's printed on it. */
  readonly marking?: string;
  readonly pnp: boolean;
  /** Forward current gain. */
  readonly beta: number;
  /** And with its collector and emitter the other way round: what sets how little it leaves across itself when it's full on. */
  readonly betaR: number;
  /** Saturation current, amps: what sets its base's voltage at a given current. */
  readonly is: number;
  /** Collector current it is rated for, amps. */
  readonly maxAmps: number;
}

/** Of a transistor's `legs`, in the order they're in: its emitter's, its base's and its collector's. */
export const ebc = <T>(def: TransistorDef, legs: readonly T[]): [emitter: T, base: T, collector: T] =>
  def.legs === 'EBC' ? [legs[0], legs[1], legs[2]] : [legs[2], legs[1], legs[0]];

/** SPDT slide switch, three legs in a row: the middle one joins the first (state 0) or the last (state 1). */
export interface SlideDef extends PartBase {
  readonly kind: 'slide';
}

/**
 * A latching DPDT push switch (8 × 8 mm, push on, push off) across the channel, pinned like a 6-pin DIP.
 * The middle pins, 2 and 5, are the commons: out (state 0) they join 1 and 6, pushed in (state 1) 3 and 4.
 */
export interface PushSwitchDef extends PartBase {
  readonly kind: 'pushswitch';
}

/** A 0.56" seven-segment digit straddling the channel, pinned like a 5161AS. */
export interface DisplayDef extends PartBase {
  readonly kind: 'display';
  readonly color: LedColor;
  readonly common: 'cathode' | 'anode';
}

/** A seven-segment display's part id: '7seg-cc' and '7seg-ca' are red, other colours add theirs. */
export function displayId(common: DisplayDef['common'], color: LedColor): string {
  return `7seg-c${common === 'cathode' ? 'c' : 'a'}${color === 'red' ? '' : `-${color}`}`;
}

/** A row of LED bars in a 0.3" DIP across the channel: one side all anodes, the other all cathodes. */
export interface BarGraphDef extends PartBase {
  readonly kind: 'bargraph';
  readonly color: LedColor;
  readonly segments: number;
}

/** A bussed resistor network in a single row (SIP): pin 1 is common to a resistor to each other pin. */
export interface NetworkDef extends PartBase {
  readonly kind: 'network';
  readonly pins: number;
}

/**
 * An Arduino Nano straddling the channel like a 0.6" DIP, USB end at pin 15. It runs one of a few
 * built-in sketches (`state`) or loaded ATmega328P firmware, powered over USB whenever the simulation runs.
 */
export interface NanoDef extends PartBase {
  readonly kind: 'nano';
  readonly pins: number;
  readonly pinNames: readonly string[];
}

/**
 * An Arduino Uno: a Nano's chip on a board that lies on the desk by itself, which is a board of the circuit as well
 * (desk-boards.ts). Its pins are that board's sockets, so it's never in a breadboard's holes.
 */
export interface UnoDef extends PartBase {
  readonly kind: 'uno';
  readonly pins: number;
  readonly pinNames: readonly string[];
}

/**
 * A Raspberry Pi Pico straddling the channel, its header rows 0.7" apart (rows c and h), USB end at
 * pin 1. It runs RP2040 firmware (a UF2) in a worker, powered over USB whenever the simulation runs.
 */
export interface PicoDef extends PartBase {
  readonly kind: 'pico';
  readonly pins: number;
  readonly pinNames: readonly string[];
}

/**
 * A NodeMCU-32S: an ESP32 module on a board that leaves one row of holes free on either side (its header rows are
 * 0.9" apart, rows b and i), the antenna end at pin 1 and USB at the other. It runs MicroPython.
 */
export interface Esp32Def extends PartBase {
  readonly kind: 'esp32';
  readonly pins: number;
  readonly pinNames: readonly string[];
}

/**
 * A 1.8" 160 × 128 colour TFT module (ST7735 controller) on a single row of 8 header pins. Like the
 * character LCD it rides on its header above the board, the screen on the side away from the pins.
 */
export interface TftDef extends PartBase {
  readonly kind: 'tft';
  readonly pinNames: readonly string[];
}

/**
 * An I2S amplifier breakout (MAX98357A) with a small speaker on its output, on a single row of 7 header
 * pins. Like the TFT it rides above the board on its header.
 */
export interface AmpDef extends PartBase {
  readonly kind: 'amp';
  readonly pinNames: readonly string[];
  /** Its board reaches out to the wrong side of its pins, as all did before 0.9.0: it stays so in circuits from then. */
  readonly toward?: true;
}

/**
 * A module, usually a chip or a sensor on a small board with a row of header pins. What's round it for a
 * sensor to notice (how far off the wall is, how warm the room) is set on its card and kept in the part's `around`.
 */
export interface ModuleDef extends PartBase {
  readonly kind: 'module';
  readonly pinNames: readonly string[];
  /** The letters it goes by on a schematic, if not U. */
  readonly ref?: string;
  /**
   * For one with its pins either side of the centre channel, like a relay: the pins of a DIP, by number, that it
   * has. Left out, its pins are a single row.
   */
  readonly across?: { readonly pins: number; readonly wide: boolean; readonly legs: readonly number[] };
  /** How many columns its pins are apart, if not side by side: a buzzer's legs are three. */
  readonly apart?: number;
  /** It lies on the desk beside the board, plugged in by its lead, so it always faces off the edge nearer its pins. */
  readonly beside?: true;
  /** Put on a power rail, its + goes in the + row and its − in the − row next to it: a battery. */
  readonly rails?: true;
  readonly senses?: readonly Sense[];
  /** What can be done to it from its card as well as on it: the name of its control, and what the button says. */
  readonly does?: readonly (readonly [control: string, label: string])[];
  /** What the part's value sets, for one that has it: how fast it goes. */
  readonly speed?: Speed;
}

/** How fast a module goes: those made or set to, and what one is until it's changed. */
export interface Speed {
  readonly label: string;
  readonly unit: 'Hz' | 'baud';
  readonly choices: readonly number[];
  readonly usual: number;
}

/** 1.8432 MHz, 19200 baud. */
export const formatSpeed = (speed: number, unit: Speed['unit']): string =>
  unit === 'baud'
    ? `${speed} baud`
    : speed >= 1e6
      ? `${speed / 1e6} MHz`
      : speed >= 1e3
        ? `${speed / 1e3} kHz`
        : `${speed} Hz`;

/** How fast a part with a `speed` goes. */
export function speedOf(part: { readonly def: string; readonly value?: number }): number {
  const def = PARTS[part.def];
  return part.value ?? (def?.kind === 'module' && def.speed ? def.speed.usual : 0);
}

/** Something a sensor can notice, as a slider on its card. */
export interface Sense {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** What it is until someone sets it. */
  readonly usual: number;
  /** The slider goes up by so many times rather than by so much, as light does to the eye. `min` is over 0. */
  readonly byRatio?: true;
  /** It has no ends to slide between, only a step on and a step back: a knob that goes round and round. */
  readonly endless?: true;
  /** A few to choose from instead of a slider: whether anything's moving in front of it. */
  readonly choices?: readonly (readonly [number, string])[];
}

/** What a module notices, each thing as it's set on its card or as it usually is. */
export const aroundOf = (
  def: PartDef | undefined,
  set: Readonly<Record<string, number>> = {},
): Record<string, number> =>
  def?.kind === 'module' ? Object.fromEntries((def.senses ?? []).map((s) => [s.key, set[s.key] ?? s.usual])) : {};

/** Pico pins 1–40, counted like a DIP from GP0 at the USB end. */
export const PICO_PIN_NAMES: readonly string[] = [
  'GP0',
  'GP1',
  'GND',
  'GP2',
  'GP3',
  'GP4',
  'GP5',
  'GND',
  'GP6',
  'GP7',
  'GP8',
  'GP9',
  'GND',
  'GP10',
  'GP11',
  'GP12',
  'GP13',
  'GND',
  'GP14',
  'GP15',
  'GP16',
  'GP17',
  'GND',
  'GP18',
  'GP19',
  'GP20',
  'GP21',
  'GND',
  'GP22',
  'RUN',
  'GP26',
  'GP27',
  'GND',
  'GP28',
  'ADC_VREF',
  '3V3',
  '3V3_EN',
  'GND',
  'VSYS',
  'VBUS',
];
/** Pico pins of VBUS (5 V from USB), the 3.3 V output and the grounds, and VSYS, which is where to power it without USB. */
export const PICO_POWER = { vbus: 40, vsys: 39, v3: 36, gnd: [3, 8, 13, 18, 23, 28, 33, 38] } as const;

/** The ESP32 board's pins 1–38 as its maker numbers them, from the antenna end down one side and back up the other. */
export const ESP32_PIN_NAMES: readonly string[] = [
  ...['3V3', 'EN', 'P36/SVP', 'P39/SVN', 'P34', 'P35', 'P32', 'P33', 'P25', 'P26', 'P27', 'P14', 'P12', 'GND', 'P13'],
  ...['SD2', 'SD3', 'CMD', '5V'],
  ...['CLK', 'SD0', 'SD1', 'P15', 'P2', 'P0', 'P4', 'P16', 'P17', 'P5', 'P18', 'P19', 'GND', 'P21'],
  ...['P3/RX', 'P1/TX', 'P22', 'P23', 'GND'],
];
/** ESP32 board pins of the 5 V from USB (which is where to power it without), the 3.3 V output and the grounds. */
export const ESP32_POWER = { v5: 19, v3: 1, gnd: [14, 32, 38] } as const;

/** TFT header pins 1–8, as printed on the common red 1.8" module. */
export const TFT_PIN_NAMES: readonly string[] = ['GND', 'VCC', 'SCL', 'SDA', 'RES', 'DC', 'CS', 'BL'];
export const TFT_PINS = { gnd: 1, vcc: 2, sck: 3, sda: 4, reset: 5, dc: 6, cs: 7, led: 8 } as const;

/** Amplifier header pins 1–7, as printed on the common MAX98357A breakout. */
export const AMP_PIN_NAMES: readonly string[] = ['LRC', 'BCLK', 'DIN', 'GAIN', 'SD', 'GND', 'VIN'];

/**
 * A character LCD module (HD44780 controller) on a single row of 16 header pins. It rides on the
 * header above the board, its screen on the side away from the pins.
 */
export interface LcdDef extends PartBase {
  readonly kind: 'lcd';
  readonly cols: number;
  readonly rows: number;
  readonly pinNames: readonly string[];
}

/** LCD header pins 1–16. */
export const LCD_PIN_NAMES: readonly string[] = [
  'VSS',
  'VDD',
  'V0',
  'RS',
  'RW',
  'E',
  'D0',
  'D1',
  'D2',
  'D3',
  'D4',
  'D5',
  'D6',
  'D7',
  'A',
  'K',
];

export type PartDef =
  | DipDef
  | LedDef
  | ResistorDef
  | PowerDef
  | ButtonDef
  | SwitchDef
  | CapacitorDef
  | InductorDef
  | DiodeDef
  | PotDef
  | SlideDef
  | PushSwitchDef
  | TransistorDef
  | DisplayDef
  | NanoDef
  | UnoDef
  | BarGraphDef
  | NetworkDef
  | LcdDef
  | PicoDef
  | Esp32Def
  | TftDef
  | AmpDef
  | ModuleDef;

/**
 * Where each LED colour starts to conduct, volts; on top of this its series resistance adds about
 * 0.1–0.2 V at normal currents. Red is fitted to ngspice's common red LED model: 1.82 V at 14.5 mA
 * through 220 Ω from 5 V.
 */
export const LED_VF: Readonly<Record<LedColor, number>> = { red: 1.64, yellow: 2.0, green: 2.1, blue: 2.9, white: 2.9 };

/** Seven-segment pins (1–10) of segments a–g and the decimal point. The two common pins are 3 and 8. */
export const SEGMENT_PINS: readonly number[] = [7, 6, 4, 2, 1, 9, 10, 5];
export const SEGMENT_NAMES: readonly string[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];

/** An Uno's sockets as its pins: the power and analog side from the USB end, then the digital side back to it. */
export const UNO_PIN_NAMES: readonly string[] = UNO_SOCKETS.map((s) => s.name);

/** Nano header pins 1–30, counted like a DIP from TX, at the end away from the USB socket. */
export const NANO_PIN_NAMES: readonly string[] = [
  'D1/TX',
  'D0/RX',
  'RST',
  'GND',
  'D2',
  'D3',
  'D4',
  'D5',
  'D6',
  'D7',
  'D8',
  'D9',
  'D10',
  'D11',
  'D12',
  'D13',
  '3V3',
  'AREF',
  'A0',
  'A1',
  'A2',
  'A3',
  'A4',
  'A5',
  'A6',
  'A7',
  '5V',
  'RST',
  'GND',
  'VIN',
];

/** The W65C02S, pin 1 first. */
const CPU_PINS = [
  'VPB',
  'RDY',
  'PHI1O',
  'IRQB',
  'MLB',
  'NMIB',
  'SYNC',
  'VDD',
  'A0',
  'A1',
  'A2',
  'A3',
  'A4',
  'A5',
  'A6',
  'A7',
  'A8',
  'A9',
  'A10',
  'A11',
  'VSS',
  'A12',
  'A13',
  'A14',
  'A15',
  'D7',
  'D6',
  'D5',
  'D4',
  'D3',
  'D2',
  'D1',
  'D0',
  'RWB',
  'NC',
  'BE',
  'PHI2',
  'SOB',
  'PHI2O',
  'RESB',
];

/** The 32K × 8 EEPROM and static RAM share a 28-pin pinout. */
const MEMORY_32K_PINS = [
  'A14',
  'A12',
  'A7',
  'A6',
  'A5',
  'A4',
  'A3',
  'A2',
  'A1',
  'A0',
  'IO0',
  'IO1',
  'IO2',
  'GND',
  'IO3',
  'IO4',
  'IO5',
  'IO6',
  'IO7',
  'CE',
  'A10',
  'OE',
  'A11',
  'A9',
  'A8',
  'A13',
  'WE',
  'VCC',
];

const GATES = ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'];
const GATES_3 = ['1A', '1B', '2A', '2B', '2C', '2Y', 'GND', '3Y', '3A', '3B', '3C', '1Y', '1C', 'VCC'];

/** `name` with 0, 1 and so on after it. */
const numbered = (name: string, count: number): string[] => Array.from({ length: count }, (_, i) => `${name}${i}`);

const VIA_PINS = [
  ...['VSS', ...numbered('PA', 8), ...numbered('PB', 8), 'CB1', 'CB2', 'VDD'],
  ...['IRQB', 'RWB', 'CS2B', 'CS1', 'PHI2', ...numbered('D', 8).reverse(), 'RESB', ...numbered('RS', 4).reverse()],
  ...['CA2', 'CA1'],
];
const ACIA_PINS = [
  ...['VSS', 'CS0', 'CS1B', 'RESB', 'RXC', 'XTLI', 'XTLO', 'RTSB', 'CTSB', 'TXD', 'DTRB', 'RXD', 'RS0', 'RS1'],
  ...['VDD', 'DCDB', 'DSRB', ...numbered('D', 8), 'IRQB', 'PHI2', 'RWB'],
];

function dip(
  id: string,
  label: string,
  subtitle: string,
  pinNames: string[],
  family: DipDef['family'] = 'logic',
  wide = false,
): DipDef {
  return { kind: 'dip', id, title: id, subtitle, label, pins: pinNames.length, wide, pinNames, family };
}

function led(color: LedColor): LedDef {
  return {
    kind: 'led',
    id: `led-${color}`,
    title: `${color[0].toUpperCase()}${color.slice(1)}`,
    subtitle: '5 mm LED',
    color,
  };
}

/** A battery on two leads: how full it is when the power comes on is set on its card. */
const battery = (id: string, title: string, subtitle: string): ModuleDef => ({
  kind: 'module',
  id,
  title,
  subtitle,
  pinNames: ['+', '−'],
  ref: 'BT',
  beside: true,
  rails: true,
  senses: [{ key: 'charge', label: 'Charge', unit: '%', min: 0, max: 100, step: 1, usual: 100 }],
});

/** The pins nearly every double op-amp and comparator has. */
const DOUBLE_AMP = ['1OUT', '1IN−', '1IN+', 'V−', '2IN+', '2IN−', '2OUT', 'V+'];

export const PART_LIST: readonly PartDef[] = [
  dip('74LS00', 'SN74LS00N', 'Quad 2-input NAND', GATES),
  dip('74LS02', 'SN74LS02N', 'Quad 2-input NOR', [
    '1Y',
    '1A',
    '1B',
    '2Y',
    '2A',
    '2B',
    'GND',
    '3A',
    '3B',
    '3Y',
    '4A',
    '4B',
    '4Y',
    'VCC',
  ]),
  dip('74LS04', 'SN74LS04N', 'Hex inverter', [
    '1A',
    '1Y',
    '2A',
    '2Y',
    '3A',
    '3Y',
    'GND',
    '4Y',
    '4A',
    '5Y',
    '5A',
    '6Y',
    '6A',
    'VCC',
  ]),
  dip('74LS14', 'SN74LS14N', 'Hex Schmitt-trigger inverter', [
    '1A',
    '1Y',
    '2A',
    '2Y',
    '3A',
    '3Y',
    'GND',
    '4Y',
    '4A',
    '5Y',
    '5A',
    '6Y',
    '6A',
    'VCC',
  ]),
  dip('74LS08', 'SN74LS08N', 'Quad 2-input AND', GATES),
  dip('74LS10', 'SN74LS10N', 'Triple 3-input NAND', GATES_3),
  dip('74LS11', 'SN74LS11N', 'Triple 3-input AND', GATES_3),
  dip('74LS27', 'SN74LS27N', 'Triple 3-input NOR', GATES_3),
  dip('74LS32', 'SN74LS32N', 'Quad 2-input OR', GATES),
  dip('74LS86', 'SN74LS86N', 'Quad 2-input XOR', GATES),
  dip('74LS74', 'SN74LS74AN', 'Dual D flip-flop', [
    '1CLR',
    '1D',
    '1CLK',
    '1PRE',
    '1Q',
    '1Q̄',
    'GND',
    '2Q̄',
    '2Q',
    '2PRE',
    '2CLK',
    '2D',
    '2CLR',
    'VCC',
  ]),
  dip('74LS76', 'SN74LS76AN', 'Dual JK flip-flop', [
    '1CLK',
    '1PRE',
    '1CLR',
    '1J',
    'VCC',
    '2CLK',
    '2PRE',
    '2CLR',
    '2J',
    '2Q̄',
    '2Q',
    '2K',
    'GND',
    '1Q̄',
    '1Q',
    '1K',
  ]),
  dip('74LS107', 'SN74LS107AN', 'Dual JK flip-flop', [
    '1J',
    '1Q̄',
    '1Q',
    '1K',
    '2Q',
    '2Q̄',
    'GND',
    '2J',
    '2CLK',
    '2CLR',
    '2K',
    '1CLK',
    '1CLR',
    'VCC',
  ]),
  dip('74LS138', 'SN74LS138N', '3-to-8 decoder', [
    'A',
    'B',
    'C',
    'G2A',
    'G2B',
    'G1',
    'Y7',
    'GND',
    'Y6',
    'Y5',
    'Y4',
    'Y3',
    'Y2',
    'Y1',
    'Y0',
    'VCC',
  ]),
  dip('74LS139', 'SN74LS139AN', 'Dual 2-to-4 decoder', [
    '1G',
    '1A',
    '1B',
    '1Y0',
    '1Y1',
    '1Y2',
    '1Y3',
    'GND',
    '2Y3',
    '2Y2',
    '2Y1',
    '2Y0',
    '2B',
    '2A',
    '2G',
    'VCC',
  ]),
  dip('74LS47', 'SN74LS47N', 'BCD to 7-segment decoder', [
    'B',
    'C',
    'LT',
    'BI/RBO',
    'RBI',
    'D',
    'A',
    'GND',
    'e',
    'd',
    'c',
    'b',
    'a',
    'g',
    'f',
    'VCC',
  ]),
  dip('74LS125', 'SN74LS125AN', 'Quad tri-state buffer', [
    '1G',
    '1A',
    '1Y',
    '2G',
    '2A',
    '2Y',
    'GND',
    '3Y',
    '3A',
    '3G',
    '4Y',
    '4A',
    '4G',
    'VCC',
  ]),
  dip('74LS157', 'SN74LS157N', 'Quad 2-to-1 mux', [
    'S',
    '1A',
    '1B',
    '1Y',
    '2A',
    '2B',
    '2Y',
    'GND',
    '3Y',
    '3B',
    '3A',
    '4Y',
    '4B',
    '4A',
    'G',
    'VCC',
  ]),
  dip('74HC153', 'SN74HC153N', 'Dual 4-to-1 mux', [
    '1G',
    'B',
    '1C3',
    '1C2',
    '1C1',
    '1C0',
    '1Y',
    'GND',
    '2Y',
    '2C0',
    '2C1',
    '2C2',
    '2C3',
    'A',
    '2G',
    'VCC',
  ]),
  dip('74LS161', 'SN74LS161AN', '4-bit counter', [
    'CLR',
    'CLK',
    'A',
    'B',
    'C',
    'D',
    'ENP',
    'GND',
    'LOAD',
    'ENT',
    'QD',
    'QC',
    'QB',
    'QA',
    'RCO',
    'VCC',
  ]),
  dip('74LS193', 'SN74LS193N', '4-bit up/down counter', [
    'B',
    'QB',
    'QA',
    'DOWN',
    'UP',
    'QC',
    'QD',
    'GND',
    'D',
    'C',
    'LOAD',
    'CO',
    'BO',
    'CLR',
    'A',
    'VCC',
  ]),
  dip('74LS173', 'SN74LS173AN', '4-bit register', [
    'M',
    'N',
    '1Q',
    '2Q',
    '3Q',
    '4Q',
    'CLK',
    'GND',
    'G1',
    'G2',
    '4D',
    '3D',
    '2D',
    '1D',
    'CLR',
    'VCC',
  ]),
  dip('74LS245', 'SN74LS245N', 'Octal bus transceiver', [
    'DIR',
    'A1',
    'A2',
    'A3',
    'A4',
    'A5',
    'A6',
    'A7',
    'A8',
    'GND',
    'B8',
    'B7',
    'B6',
    'B5',
    'B4',
    'B3',
    'B2',
    'B1',
    'OE',
    'VCC',
  ]),
  dip('74LS273', 'SN74LS273N', 'Octal D flip-flop', [
    'CLR',
    '1Q',
    '1D',
    '2D',
    '2Q',
    '3Q',
    '3D',
    '4D',
    '4Q',
    'GND',
    'CLK',
    '5Q',
    '5D',
    '6D',
    '6Q',
    '7Q',
    '7D',
    '8D',
    '8Q',
    'VCC',
  ]),
  dip('74LS283', 'SN74LS283N', '4-bit adder', [
    'S2',
    'B2',
    'A2',
    'S1',
    'A1',
    'B1',
    'C0',
    'GND',
    'C4',
    'S4',
    'B4',
    'A4',
    'S3',
    'A3',
    'B3',
    'VCC',
  ]),
  dip('74HC595', 'SN74HC595N', '8-bit shift register', [
    'QB',
    'QC',
    'QD',
    'QE',
    'QF',
    'QG',
    'QH',
    'GND',
    "QH'",
    'SRCLR',
    'SRCLK',
    'RCLK',
    'OE',
    'SER',
    'QA',
    'VCC',
  ]),
  dip('74HC165', 'SN74HC165N', '8-bit parallel-load shift register', [
    'SH/LD',
    'CLK',
    'E',
    'F',
    'G',
    'H',
    'Q̄H',
    'GND',
    'QH',
    'SER',
    'A',
    'B',
    'C',
    'D',
    'INH',
    'VCC',
  ]),
  dip('NE555', 'NE555P', 'Timer', ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THR', 'DIS', 'VCC'], 'timing'),
  dip('LM358', 'LM358P', 'Dual op-amp', DOUBLE_AMP, 'analog'),
  dip('MCP6002', 'MCP6002', 'Dual op-amp, rail to rail', DOUBLE_AMP, 'analog'),
  dip('TL072', 'TL072CP', 'Dual op-amp, JFET inputs', DOUBLE_AMP, 'analog'),
  dip('LM741', 'LM741CN', 'Op-amp', ['NULL', 'IN−', 'IN+', 'V−', 'NULL', 'OUT', 'V+', 'NC'], 'analog'),
  dip('LM393', 'LM393P', 'Dual comparator', DOUBLE_AMP, 'analog'),
  dip(
    'LM386',
    'LM386N-1',
    'Speaker amplifier',
    ['GAIN', 'IN−', 'IN+', 'GND', 'VOUT', 'VS', 'BYPASS', 'GAIN'],
    'analog',
  ),
  dip('L293D', 'L293D', 'Motor driver, 2 motors both ways', [
    'EN1,2',
    '1A',
    '1Y',
    'GND',
    'GND',
    '2Y',
    '2A',
    'VCC2',
    'EN3,4',
    '3A',
    '3Y',
    'GND',
    'GND',
    '4Y',
    '4A',
    'VCC1',
  ]),
  dip('ULN2003A', 'ULN2003AN', '7 Darlington drivers', [
    'IN1',
    'IN2',
    'IN3',
    'IN4',
    'IN5',
    'IN6',
    'IN7',
    'GND',
    'COM',
    'OUT7',
    'OUT6',
    'OUT5',
    'OUT4',
    'OUT3',
    'OUT2',
    'OUT1',
  ]),
  dip('CD4017', 'CD4017BE', 'Decade counter, 10 outputs', [
    'Q5',
    'Q1',
    'Q0',
    'Q2',
    'Q6',
    'Q7',
    'Q3',
    'VSS',
    'Q8',
    'Q4',
    'Q9',
    'CO',
    'INH',
    'CLK',
    'RST',
    'VDD',
  ]),
  dip('CD4026', 'CD4026BE', 'Decade counter, 7-segment outputs', [
    'CLK',
    'INH',
    'DE IN',
    'DE OUT',
    'CO',
    'f',
    'g',
    'VSS',
    'd',
    'a',
    'e',
    'b',
    'c',
    'UC',
    'RST',
    'VDD',
  ]),
  dip('CD4511', 'CD4511BE', 'BCD to 7-segment, with a latch', [
    'B',
    'C',
    'LT',
    'BL',
    'LE',
    'D',
    'A',
    'VSS',
    'e',
    'd',
    'c',
    'b',
    'a',
    'g',
    'f',
    'VDD',
  ]),
  dip('CD40106', 'CD40106BE', 'Hex Schmitt-trigger inverter', [
    '1A',
    '1Y',
    '2A',
    '2Y',
    '3A',
    '3Y',
    'VSS',
    '4Y',
    '4A',
    '5Y',
    '5A',
    '6Y',
    '6A',
    'VDD',
  ]),
  dip(
    '74LS189',
    'SN74LS189N',
    '64-bit RAM (16 × 4)',
    ['A0', 'ME', 'WE', 'D0', 'Q̄0', 'D1', 'Q̄1', 'GND', 'Q̄2', 'D2', 'Q̄3', 'D3', 'A3', 'A2', 'A1', 'VCC'],
    'memory',
  ),
  dip('W65C02S', 'W65C02S6TPG-14', '8-bit microprocessor', CPU_PINS, 'cpu', true),
  dip('AT28C256', 'AT28C256-15PU', '32K × 8 EEPROM', MEMORY_32K_PINS, 'memory', true),
  dip('62256', 'HM62256BLP-7', '32K × 8 static RAM', MEMORY_32K_PINS, 'memory', true),
  dip('W65C22', 'W65C22S6TPG-14', 'Two 8-bit ports and two timers', VIA_PINS, 'memory', true),
  dip('W65C51', 'W65C51N6TPG-14', 'Serial port', ACIA_PINS, 'memory', true),
  dip(
    '28C16',
    'AT28C16-15PC',
    '2K × 8 EEPROM',
    [
      'A7',
      'A6',
      'A5',
      'A4',
      'A3',
      'A2',
      'A1',
      'A0',
      'IO0',
      'IO1',
      'IO2',
      'GND',
      'IO3',
      'IO4',
      'IO5',
      'IO6',
      'IO7',
      'CE',
      'A10',
      'OE',
      'WE',
      'A9',
      'A8',
      'VCC',
    ],
    'memory',
    true,
  ),
  led('red'),
  led('green'),
  led('yellow'),
  led('blue'),
  led('white'),
  {
    kind: 'resistor',
    id: 'resistor',
    title: 'Resistor',
    subtitle: '¼ W axial',
    watts: 0.25,
    length: 6.3,
    radius: 1.25,
  },
  {
    kind: 'resistor',
    id: 'resistor-half',
    title: '½ W resistor',
    subtitle: '½ W axial',
    watts: 0.5,
    length: 8.8,
    radius: 1.6,
  },
  {
    kind: 'resistor',
    id: 'resistor-1w',
    title: '1 W resistor',
    subtitle: '1 W axial',
    watts: 1,
    length: 11,
    radius: 2.2,
  },
  {
    kind: 'resistor',
    id: 'resistor-2w',
    title: '2 W resistor',
    subtitle: '2 W axial',
    watts: 2,
    length: 15,
    radius: 2.6,
  },
  {
    kind: 'resistor',
    id: 'resistor-5w',
    title: '5 W resistor',
    subtitle: '5 W, in cement',
    watts: 5,
    length: 21.5,
    radius: 4.5,
  },
  { kind: 'inductor', id: 'inductor', title: 'Inductor', subtitle: 'Not polarised' },
  { kind: 'capacitor', id: 'cap-ceramic', title: 'Ceramic capacitor', subtitle: 'Not polarised', style: 'ceramic' },
  {
    kind: 'capacitor',
    id: 'cap-electrolytic',
    title: 'Electrolytic capacitor',
    subtitle: 'Polarised',
    style: 'electrolytic',
  },
  { kind: 'pot', id: 'pot', title: 'Potentiometer', subtitle: 'Turn the knob' },
  {
    kind: 'diode',
    id: '1N4148',
    title: '1N4148',
    subtitle: 'Signal diode',
    vf: 0.62,
    ohms: 4,
    glass: true,
    curve: { amps: 2.52e-9, slope: 0.0453, ohms: 0.568 },
  },
  {
    kind: 'diode',
    id: '1N4007',
    title: '1N4007',
    subtitle: 'Rectifier diode',
    vf: 0.7,
    ohms: 0.3,
    glass: false,
    curve: { amps: 7.03e-9, slope: 0.0467, ohms: 0.034 },
  },
  {
    kind: 'diode',
    id: '1N4733A',
    title: '1N4733A',
    subtitle: 'Zener diode, 5.1 V',
    vf: 0.7,
    ohms: 1,
    glass: true,
    zener: 5.1,
  },
  {
    kind: 'transistor',
    id: '2N3904',
    title: '2N3904',
    subtitle: 'NPN, 200 mA',
    legs: 'EBC',
    pnp: false,
    beta: 150,
    betaR: 0.737,
    is: 6.734e-15,
    maxAmps: 0.2,
  },
  {
    kind: 'transistor',
    id: '2N2222',
    title: '2N2222',
    subtitle: 'NPN, 600 mA',
    legs: 'EBC',
    pnp: false,
    beta: 150,
    betaR: 6.09,
    is: 1.434e-14,
    maxAmps: 0.6,
  },
  {
    kind: 'transistor',
    id: '2N3906',
    title: '2N3906',
    subtitle: 'PNP, 200 mA',
    legs: 'EBC',
    pnp: true,
    beta: 120,
    betaR: 4.98,
    is: 1.41e-15,
    maxAmps: 0.2,
  },
  // These four from what their datasheets say they usually do: the gain, the volts on the base at 2 mA (10 mA for the
  // S8050) and what's left across them when they're full on.
  {
    kind: 'transistor',
    id: 'BC547',
    title: 'BC547',
    subtitle: 'NPN, 100 mA',
    legs: 'CBE',
    marking: 'BC547B',
    pnp: false,
    beta: 290,
    betaR: 0.72,
    is: 2.39e-14,
    maxAmps: 0.1,
  },
  {
    kind: 'transistor',
    id: 'BC557',
    title: 'BC557',
    subtitle: 'PNP, 100 mA',
    legs: 'CBE',
    marking: 'BC557B',
    pnp: true,
    beta: 290,
    betaR: 1.32,
    is: 7.7e-14,
    maxAmps: 0.1,
  },
  {
    kind: 'transistor',
    id: 'S8050',
    title: 'S8050',
    subtitle: 'NPN, 500 mA',
    legs: 'EBC',
    marking: 'S8050 D',
    pnp: false,
    beta: 245,
    betaR: 2.5,
    is: 1.46e-13,
    maxAmps: 0.5,
  },
  { kind: 'power', id: 'power', title: 'Power module', subtitle: '5 V or 3.3 V per side' },
  { kind: 'button', id: 'button', title: 'Push button', subtitle: '6 mm tactile switch' },
  { kind: 'slide', id: 'slide-switch', title: 'Slide switch', subtitle: 'SPDT' },
  { kind: 'pushswitch', id: 'push-switch', title: 'Push switch', subtitle: 'DPDT, push on, push off' },
  { kind: 'dipswitch', id: 'dip-switch-4', title: 'DIP switch', subtitle: '4 positions', positions: 4 },
  { kind: 'dipswitch', id: 'dip-switch-8', title: 'DIP switch', subtitle: '8 positions', positions: 8 },
  ...(['cathode', 'anode'] as const).flatMap((common) =>
    (['red', 'green', 'yellow', 'blue', 'white'] as const).map((color): DisplayDef => ({
      kind: 'display',
      id: displayId(common, color),
      title: '7-segment display',
      subtitle: `Common ${common}`,
      color,
      common,
    })),
  ),
  { kind: 'bargraph', id: 'bargraph', title: 'LED bar graph', subtitle: '10 segments', color: 'red', segments: 10 },
  {
    kind: 'network',
    id: 'resistor-network',
    title: 'Resistor network',
    subtitle: '8 resistors, pin 1 common',
    pins: 9,
  },
  { kind: 'nano', id: 'nano', title: 'Arduino Nano', subtitle: 'ATmega328P', pins: 30, pinNames: NANO_PIN_NAMES },
  {
    kind: 'uno',
    id: 'uno',
    title: 'Arduino Uno',
    subtitle: 'ATmega328P',
    pins: UNO_PIN_NAMES.length,
    pinNames: UNO_PIN_NAMES,
  },
  {
    kind: 'lcd',
    id: 'lcd-1602',
    title: 'LCD',
    subtitle: '16 × 2 characters',
    cols: 16,
    rows: 2,
    pinNames: LCD_PIN_NAMES,
  },
  { kind: 'pico', id: 'pico', title: 'Raspberry Pi Pico', subtitle: 'RP2040', pins: 40, pinNames: PICO_PIN_NAMES },
  {
    kind: 'esp32',
    id: 'esp32',
    title: 'ESP32',
    subtitle: 'NodeMCU-32S, with WiFi',
    pins: 38,
    pinNames: ESP32_PIN_NAMES,
  },
  { kind: 'tft', id: 'tft-st7735', title: 'TFT screen', subtitle: '1.8" 160 × 128, ST7735', pinNames: TFT_PIN_NAMES },
  {
    kind: 'amp',
    id: 'amp-max98357',
    title: 'I2S amplifier',
    subtitle: 'MAX98357A, with a speaker',
    pinNames: AMP_PIN_NAMES,
  },
  {
    kind: 'amp',
    id: 'i2s-amp',
    title: 'I2S amplifier',
    subtitle: 'MAX98357A, with a speaker',
    pinNames: AMP_PIN_NAMES,
    toward: true,
  },
  {
    kind: 'module',
    id: 'oscillator',
    title: 'Crystal oscillator',
    subtitle: 'A steady square wave',
    pinNames: ['NC', 'GND', 'OUT', 'VCC'],
    ref: 'X',
    across: { pins: 14, wide: false, legs: [1, 7, 8, 14] },
    speed: { label: 'Frequency', unit: 'Hz', usual: 1e6, choices: [1e6, 1843200, 2e6, 4e6, 8e6, 1e7, 1.6e7] },
  },
  {
    kind: 'module',
    id: 'crystal',
    title: 'Crystal',
    subtitle: 'Sets a chip’s speed',
    pinNames: ['1', '2'],
    ref: 'Y',
    apart: 2,
    speed: { label: 'Frequency', unit: 'Hz', usual: 1843200, choices: [1843200, 2457600, 3686400, 4e6, 8e6, 1.6e7] },
  },
  {
    kind: 'module',
    id: 'usb-serial',
    title: 'USB serial adapter',
    subtitle: 'A terminal to type into',
    pinNames: ['GND', 'CTS', 'VCC', 'TXD', 'RXD', 'DTR'],
    beside: true,
    speed: {
      label: 'Speed',
      unit: 'baud',
      usual: 19200,
      choices: [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200],
    },
  },
  {
    kind: 'module',
    id: 'oled-ssd1306',
    title: 'OLED screen',
    subtitle: '0.96" 128 × 64, SSD1306',
    pinNames: ['GND', 'VCC', 'SCL', 'SDA'],
  },
  {
    kind: 'module',
    id: 'servo-sg90',
    title: 'Micro servo',
    subtitle: 'SG90, turns 180°',
    pinNames: ['GND', 'VCC', 'SIG'],
    ref: 'MT',
    beside: true,
  },
  battery('battery-9v', '9 V battery', 'PP3, on a clip'),
  battery('battery-2aa', '2 AA batteries', '3 V, in a holder'),
  battery('battery-4aa', '4 AA batteries', '6 V, in a holder'),
  battery('battery-coin', 'Coin cell', '3 V, CR2032 in a holder'),
  {
    kind: 'module',
    id: 'motor-dc',
    title: 'DC motor',
    subtitle: '130 size, 4.5 to 9 V',
    pinNames: ['+', '−'],
    ref: 'MT',
    beside: true,
    senses: [{ key: 'load', label: 'Hold the shaft', unit: '%', min: 0, max: 100, step: 5, usual: 0 }],
  },
  {
    kind: 'module',
    id: 'stepper-28byj48',
    title: 'Stepper motor',
    subtitle: '28BYJ-48 with a ULN2003 board',
    pinNames: ['IN1', 'IN2', 'IN3', 'IN4', '−', '+'],
    ref: 'MT',
    beside: true,
  },
  {
    kind: 'module',
    id: 'relay-5v',
    title: 'Relay',
    subtitle: '5 V coil, 2 changeover contacts',
    pinNames: ['COIL A', 'COM1', 'NC1', 'NO1', 'NO2', 'NC2', 'COM2', 'COIL B'],
    ref: 'K',
    across: { pins: 16, wide: false, legs: [1, 4, 6, 8, 9, 11, 13, 16] },
  },
  {
    kind: 'module',
    id: 'buzzer-active',
    title: 'Active buzzer',
    subtitle: 'Beeps by itself, 3 to 5 V',
    pinNames: ['+', '−'],
    ref: 'BZ',
    apart: 3,
  },
  {
    kind: 'module',
    id: 'buzzer-passive',
    title: 'Passive buzzer',
    subtitle: 'Plays the tone it’s driven with',
    pinNames: ['+', '−'],
    ref: 'BZ',
    apart: 3,
  },
  {
    kind: 'module',
    id: 'speaker-8ohm',
    title: 'Speaker',
    subtitle: '8 Ω, 0.25 W, 28 mm across',
    pinNames: ['1', '2'],
    ref: 'LS',
    beside: true,
  },
  {
    kind: 'module',
    id: 'lcd-1602-i2c',
    title: 'I2C LCD',
    subtitle: '16 × 2 characters, with a PCF8574',
    pinNames: ['GND', 'VCC', 'SDA', 'SCL'],
    senses: [{ key: 'contrast', label: 'Contrast', unit: '%', min: 0, max: 100, step: 1, usual: 84 }],
  },
  {
    kind: 'module',
    id: 'sensor-mpu6050',
    title: 'Tilt sensor',
    subtitle: 'Accelerometer and gyroscope, MPU-6050',
    pinNames: ['INT', 'AD0', 'XCL', 'XDA', 'SDA', 'SCL', 'GND', 'VCC'],
    senses: ['X', 'Y'].map((axis) => ({
      key: axis.toLowerCase(),
      label: `Tilt about ${axis}`,
      unit: '°',
      min: -90,
      max: 90,
      step: 1,
      usual: 0,
    })),
  },
  {
    kind: 'module',
    id: 'sensor-bme280',
    title: 'Weather sensor',
    subtitle: 'Temperature, humidity and pressure, BME280',
    pinNames: ['SDA', 'SCL', 'GND', 'VIN'],
    senses: [
      { key: 'temperature', label: 'Temperature', unit: '°C', min: -40, max: 85, step: 0.5, usual: 22 },
      { key: 'humidity', label: 'Humidity', unit: '%', min: 0, max: 100, step: 1, usual: 45 },
      { key: 'pressure', label: 'Pressure', unit: 'hPa', min: 300, max: 1100, step: 1, usual: 1013 },
    ],
  },
  {
    kind: 'module',
    id: 'sensor-ds3231',
    title: 'Real-time clock',
    subtitle: 'DS3231, keeps the time and date',
    pinNames: ['32K', 'SQW', 'SCL', 'SDA', 'VCC', 'GND'],
    senses: [
      {
        key: 'cell',
        label: 'Coin cell',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        usual: 1,
        choices: [
          [1, 'In'],
          [0, 'None'],
        ],
      },
      { key: 'temperature', label: 'Temperature', unit: '°C', min: -40, max: 85, step: 0.5, usual: 22 },
    ],
  },
  {
    kind: 'module',
    id: 'sensor-hcsr04',
    title: 'Distance sensor',
    subtitle: 'Ultrasonic, HC-SR04',
    pinNames: ['VCC', 'TRIG', 'ECHO', 'GND'],
    senses: [{ key: 'distance', label: 'Distance', unit: 'cm', min: 2, max: 450, step: 1, usual: 30 }],
  },
  {
    kind: 'module',
    id: 'sensor-dht22',
    title: 'Humidity sensor',
    subtitle: 'Temperature and humidity, DHT22',
    pinNames: ['+', 'OUT', '−'],
    senses: [
      { key: 'temperature', label: 'Temperature', unit: '°C', min: -40, max: 80, step: 0.5, usual: 22 },
      { key: 'humidity', label: 'Humidity', unit: '%', min: 0, max: 100, step: 1, usual: 45 },
    ],
  },
  {
    kind: 'module',
    id: 'sensor-dht11',
    title: 'DHT11 sensor',
    subtitle: 'Temperature and humidity, whole numbers',
    pinNames: ['+', 'OUT', '−'],
    senses: [
      { key: 'temperature', label: 'Temperature', unit: '°C', min: 0, max: 50, step: 1, usual: 22 },
      { key: 'humidity', label: 'Humidity', unit: '%', min: 20, max: 90, step: 1, usual: 45 },
    ],
  },
  {
    kind: 'module',
    id: 'sensor-ds18b20',
    title: 'Thermometer',
    subtitle: 'DS18B20, on one wire',
    pinNames: ['GND', 'DQ', 'VDD'],
    senses: [{ key: 'temperature', label: 'Temperature', unit: '°C', min: -55, max: 125, step: 0.5, usual: 22 }],
  },
  {
    kind: 'module',
    id: 'sensor-tmp36',
    title: 'Temperature sensor',
    subtitle: 'TMP36, gives volts',
    pinNames: ['+VS', 'VOUT', 'GND'],
    senses: [{ key: 'temperature', label: 'Temperature', unit: '°C', min: -40, max: 125, step: 0.5, usual: 22 }],
  },
  {
    kind: 'module',
    id: 'sensor-lm35',
    title: 'Temperature sensor',
    subtitle: 'LM35, gives volts',
    pinNames: ['+VS', 'VOUT', 'GND'],
    senses: [{ key: 'temperature', label: 'Temperature', unit: '°C', min: 0, max: 100, step: 0.5, usual: 22 }],
  },
  {
    kind: 'module',
    id: 'sensor-water',
    title: 'Water level sensor',
    subtitle: 'Gives more volts the deeper it is',
    pinNames: ['S', '+', '−'],
    beside: true,
    senses: [{ key: 'water', label: 'Water', unit: 'mm', min: 0, max: 40, step: 1, usual: 20 }],
  },
  {
    kind: 'module',
    id: 'sensor-soil',
    title: 'Soil sensor',
    subtitle: 'Capacitive, gives fewer volts the wetter it is',
    pinNames: ['GND', 'VCC', 'AOUT'],
    beside: true,
    senses: [{ key: 'moisture', label: 'Moisture', unit: '%', min: 0, max: 100, step: 1, usual: 40 }],
  },
  {
    kind: 'module',
    id: 'tilt-switch',
    title: 'Tilt switch',
    subtitle: 'SW-520D, opens past 45°',
    pinNames: ['1', '2'],
    ref: 'S',
    senses: [{ key: 'lean', label: 'Leaning', unit: '°', min: 0, max: 90, step: 1, usual: 0 }],
  },
  {
    kind: 'module',
    id: 'sensor-thermistor',
    title: 'Thermistor',
    subtitle: '10 kΩ at 25 °C, less when warmer',
    pinNames: ['1', '2'],
    ref: 'RT',
    senses: [{ key: 'temperature', label: 'Temperature', unit: '°C', min: -40, max: 125, step: 0.5, usual: 22 }],
  },
  {
    kind: 'module',
    id: 'sensor-light',
    title: 'Light sensor',
    subtitle: 'Photoresistor, GL5528',
    pinNames: ['1', '2'],
    ref: 'LDR',
    senses: [
      { key: 'light', label: 'Light', unit: 'lux', min: 0.1, max: 20_000, step: 0.1, usual: 200, byRatio: true },
    ],
  },
  {
    kind: 'module',
    id: 'sensor-sound',
    title: 'Sound sensor',
    subtitle: 'Microphone and comparator, KY-038',
    pinNames: ['DO', '+', 'G', 'AO'],
    beside: true,
    senses: [
      { key: 'sound', label: 'Sound', unit: 'dB', min: 30, max: 120, step: 1, usual: 40 },
      // The 25 turns of a real one go on to 100 kΩ. Past these it's no use, as the microphone gets no volts.
      { key: 'trimmer', label: 'Trimmer', unit: 'kΩ', min: 4, max: 16, step: 0.05, usual: 9.8 },
    ],
    does: [['clap', 'Clap']],
  },
  {
    kind: 'module',
    id: 'sensor-pir',
    title: 'Motion sensor',
    subtitle: 'Infrared, HC-SR501',
    pinNames: ['VCC', 'OUT', 'GND'],
    senses: [
      {
        key: 'motion',
        label: 'Movement',
        unit: 'm',
        min: 0,
        max: 6,
        step: 1,
        usual: 0,
        choices: [
          [0, 'None'],
          [2, '2 m'],
          [6, '6 m'],
        ],
      },
      { key: 'range', label: 'Sees up to', unit: 'm', min: 3, max: 7, step: 0.5, usual: 5 },
      { key: 'delay', label: 'Stays on for', unit: 's', min: 3, max: 300, step: 1, usual: 3 },
      {
        key: 'repeats',
        label: 'Jumper',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        usual: 1,
        choices: [
          [1, 'H, repeats'],
          [0, 'L, once'],
        ],
      },
    ],
  },
  {
    kind: 'module',
    id: 'IRLZ44N',
    title: 'IRLZ44N',
    subtitle: 'N-channel MOSFET, 47 A',
    pinNames: ['G', 'D', 'S'],
    ref: 'Q',
  },
  { kind: 'module', id: 'L7805', title: 'L7805', subtitle: '5 V regulator, 1.5 A', pinNames: ['IN', 'GND', 'OUT'] },
  {
    kind: 'module',
    id: 'LD1117V33',
    title: 'LD1117V33',
    subtitle: '3.3 V regulator, 800 mA',
    pinNames: ['GND', 'OUT', 'IN'],
  },
  {
    kind: 'module',
    id: 'pixels-ws2812-8',
    title: 'LED stick',
    subtitle: '8 colour LEDs, WS2812B',
    pinNames: ['GND', 'DIN', 'VCC', 'DOUT'],
    ref: 'D',
    beside: true,
  },
  {
    kind: 'module',
    id: 'pixels-ws2812-16',
    title: 'LED ring',
    subtitle: '16 colour LEDs, WS2812B',
    pinNames: ['GND', 'DIN', 'VCC', 'DOUT'],
    ref: 'D',
    beside: true,
  },
  {
    kind: 'module',
    id: 'pixels-ws2812-64',
    title: 'LED panel',
    subtitle: '64 colour LEDs, WS2812B',
    pinNames: ['GND', 'DIN', 'VCC', 'DOUT'],
    ref: 'D',
    beside: true,
  },
  {
    kind: 'module',
    id: 'pixels-ws2812-30',
    title: 'LED strip',
    subtitle: '30 colour LEDs, WS2812B',
    pinNames: ['GND', 'DIN', 'VCC', 'DOUT'],
    ref: 'D',
    beside: true,
  },
  {
    kind: 'module',
    id: 'rgb-led',
    title: 'RGB LED',
    subtitle: 'Red, green and blue in one, common cathode',
    pinNames: ['R', '−', 'G', 'B'],
    ref: 'D',
  },
  {
    kind: 'module',
    id: 'rgb-led-ca',
    title: 'RGB LED',
    subtitle: 'Red, green and blue in one, common anode',
    pinNames: ['R', '+', 'G', 'B'],
    ref: 'D',
  },
  {
    kind: 'module',
    id: 'digits-4-cc',
    title: '4-digit display',
    subtitle: 'Common cathode',
    pinNames: ['e', 'd', 'dp', 'c', 'g', 'DIG4', 'b', 'DIG3', 'DIG2', 'f', 'a', 'DIG1'],
    ref: 'DS',
    across: { pins: 12, wide: true, legs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
  },
  {
    kind: 'module',
    id: 'digits-4-ca',
    title: '4-digit display',
    subtitle: 'Common anode',
    pinNames: ['e', 'd', 'dp', 'c', 'g', 'DIG4', 'b', 'DIG3', 'DIG2', 'f', 'a', 'DIG1'],
    ref: 'DS',
    across: { pins: 12, wide: true, legs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
  },
  {
    kind: 'module',
    id: 'matrix-max7219',
    title: 'LED matrix',
    subtitle: '8 × 8 red LEDs, MAX7219',
    pinNames: ['DOUT', 'VCC', 'GND', 'DIN', 'CS', 'CLK'],
    beside: true,
  },
  {
    kind: 'module',
    id: 'tm1637',
    title: 'Clock display',
    subtitle: '4 digits and a colon, TM1637',
    pinNames: ['CLK', 'DIO', 'VCC', 'GND'],
    beside: true,
  },
  {
    kind: 'module',
    id: 'keypad-4x4',
    title: 'Keypad',
    subtitle: '16 keys, 4 × 4',
    pinNames: ['R1', 'R2', 'R3', 'R4', 'C1', 'C2', 'C3', 'C4'],
    ref: 'KP',
    beside: true,
  },
  {
    kind: 'module',
    id: 'encoder-ky040',
    title: 'Rotary encoder',
    subtitle: 'KY-040, turns without end, with a switch',
    pinNames: ['CLK', 'DT', 'SW', '+', 'GND'],
    ref: 'S',
    beside: true,
    senses: [
      { key: 'turn', label: 'Turned', unit: 'clicks', min: -10000, max: 10000, step: 1, usual: 0, endless: true },
    ],
    does: [['knob', 'Press']],
  },
  {
    kind: 'module',
    id: 'rfid-rc522',
    title: 'RFID reader',
    subtitle: 'RC522, with a card and a key fob',
    pinNames: ['3.3V', 'RST', 'GND', 'IRQ', 'MISO', 'MOSI', 'SCK', 'SDA'],
    beside: true,
    senses: [
      {
        key: 'held',
        label: 'Held to it',
        unit: '',
        min: 0,
        max: 2,
        step: 1,
        usual: 0,
        choices: [
          [0, 'Nothing'],
          [1, 'Card'],
          [2, 'Fob'],
        ],
      },
    ],
  },
  {
    kind: 'module',
    id: 'joystick-ky023',
    title: 'Joystick',
    subtitle: 'Two axes and a switch, KY-023',
    pinNames: ['GND', '+5V', 'VRx', 'VRy', 'SW'],
    ref: 'JS',
    beside: true,
    senses: [
      { key: 'x', label: 'Left to right', unit: '%', min: -100, max: 100, step: 1, usual: 0 },
      { key: 'y', label: 'Up to down', unit: '%', min: -100, max: 100, step: 1, usual: 0 },
    ],
  },
  {
    kind: 'module',
    id: 'sensor-ir',
    title: 'Remote control',
    subtitle: 'Infrared, with its receiver',
    pinNames: ['OUT', 'GND', 'VCC'],
    beside: true,
  },
];

export const PARTS: Readonly<Record<string, PartDef>> = Object.fromEntries(PART_LIST.map((p) => [p.id, p]));

/** Lead there has to be past the ends of a resistor's body for it to bend down into its holes, both together, mm. */
export const LEAD_BENDS = 1.3;
/** The sizes a resistor comes in, smallest first. */
export const RESISTOR_SIZES: readonly ResistorDef[] = PART_LIST.filter((p) => p.kind === 'resistor');

// The values offered first. Any other can be typed (values.ts).
export const RESISTOR_VALUES: readonly number[] = [220, 330, 470, 1000, 2200, 4700, 10000, 47000, 100000, 1000000];
export const CERAMIC_VALUES: readonly number[] = [
  22e-12, 47e-12, 100e-12, 220e-12, 470e-12, 1e-9, 2.2e-9, 4.7e-9, 10e-9, 22e-9, 47e-9, 100e-9, 220e-9, 470e-9, 1e-6,
];
export const ELECTROLYTIC_VALUES: readonly number[] = [
  1e-6, 2.2e-6, 4.7e-6, 10e-6, 22e-6, 47e-6, 100e-6, 220e-6, 470e-6, 1000e-6,
];
export const INDUCTOR_VALUES: readonly number[] = [
  10e-6, 22e-6, 47e-6, 100e-6, 220e-6, 470e-6, 1e-3, 2.2e-3, 4.7e-3, 10e-3, 22e-3, 47e-3, 100e-3,
];
export const POT_VALUES: readonly number[] = [1000, 5000, 10000, 50000, 100000, 250000, 500000, 1000000];
/** Resistor networks: LED current limiting, and pull-ups or pull-downs. */
export const NETWORK_VALUES: readonly number[] = [220, 330, 470, 1000, 4700, 10000];

/** What a freshly placed part holds in `value`. */
export function defaultValue(def: PartDef): number | undefined {
  switch (def.kind) {
    case 'led':
      return 5;
    case 'resistor':
      return 470;
    case 'capacitor':
      return def.style === 'ceramic' ? 100e-9 : 1e-6;
    case 'inductor':
      return 10e-3;
    case 'pot':
      return 1000000;
    case 'network':
      return 1000;
    case 'module':
      return def.speed?.usual;
    default:
      return undefined;
  }
}

/** How many legs a part has (and so how many holes it takes). */
export function pinCount(def: PartDef): number {
  switch (def.kind) {
    case 'led':
    case 'resistor':
    case 'capacitor':
    case 'inductor':
    case 'diode':
      return 2;
    case 'dip':
    case 'nano':
    case 'uno':
    case 'pico':
    case 'esp32':
    case 'network':
      return def.pins;
    case 'bargraph':
      return def.segments * 2;
    case 'dipswitch':
      return def.positions * 2;
    case 'pot':
    case 'slide':
    case 'transistor':
      return 3;
    case 'lcd':
      return 16;
    case 'tft':
      return 8;
    case 'amp':
      return 7;
    case 'module':
      return def.pinNames.length;
    case 'button':
    case 'power':
      return 4;
    case 'pushswitch':
      return 6;
    case 'display':
      return 10;
  }
}

/** Pin count and width of a part that sits across the centre channel like a DIP; `rows` (near, far) for one wider than 0.6". */
export interface DipFootprint {
  pins: number;
  wide: boolean;
  /** The pins it has of the DIP's, if not all. */
  legs?: readonly number[];
  rows?: readonly [TerminalRow, TerminalRow];
}

/** Pin count and width of the parts that sit across the centre channel like a DIP. */
export function dipFootprint(def: PartDef): DipFootprint | null {
  if (def.kind === 'dip') return def;
  if (def.kind === 'dipswitch') return { pins: def.positions * 2, wide: false };
  if (def.kind === 'pushswitch') return { pins: 6, wide: false };
  if (def.kind === 'display') return { pins: 10, wide: true };
  if (def.kind === 'bargraph') return { pins: def.segments * 2, wide: false };
  if (def.kind === 'nano') return { pins: def.pins, wide: true };
  if (def.kind === 'pico') return { pins: def.pins, wide: true, rows: ['h', 'c'] };
  if (def.kind === 'esp32') return { pins: def.pins, wide: true, rows: ['i', 'b'] };
  if (def.kind === 'module') return def.across ?? null;
  return null;
}

/**
 * Holes for each pin of a DIP straddling the centre channel, pin 1 first.
 * Unflipped, the notch points left and pin 1 is bottom-left (row f), as in a datasheet's top view.
 * Wide packages use rows d and h, six holes apart.
 */
export function dipPinHoles(
  def: DipFootprint,
  startCol: number,
  flipped: boolean,
): { row: TerminalRow; col: number }[] {
  const n = def.pins / 2;
  const near: TerminalRow = def.rows?.[0] ?? (def.wide ? 'h' : 'f');
  const far: TerminalRow = def.rows?.[1] ?? (def.wide ? 'd' : 'e');
  const pins: { row: TerminalRow; col: number }[] = [];
  for (let i = 0; i < n; i++)
    pins.push(flipped ? { row: far, col: startCol + n - 1 - i } : { row: near, col: startCol + i });
  for (let i = 0; i < n; i++)
    pins.push(flipped ? { row: near, col: startCol + i } : { row: far, col: startCol + n - 1 - i });
  return def.legs ? def.legs.map((leg) => pins[leg - 1]) : pins;
}

const BAND_NAMES = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey', 'white'];

/** A value as two figures and how many zeros go after them: 22 and 3 for 22 000. */
function twoFigures(value: number): [figures: number, zeros: number] {
  const zeros = Math.floor(Math.log10(value) + 1e-9) - 1;
  const figures = Math.round(value / 10 ** zeros);
  return figures >= 100 ? [Math.round(figures / 10), zeros + 1] : [figures, zeros];
}

/** Four-band colour code: two digits, a multiplier, then gold for 5 % tolerance. */
export function resistorBands(ohms: number): string[] {
  const [figures, zeros] = twoFigures(ohms);
  const multiplier = zeros >= 0 ? BAND_NAMES[zeros] : zeros === -1 ? 'gold' : 'silver';
  return [BAND_NAMES[Math.floor(figures / 10)], BAND_NAMES[figures % 10], multiplier, 'gold'];
}

export function formatOhms(ohms: number): string {
  const trim = (v: number): string => String(Number(v.toFixed(2)));
  if (ohms >= 1e6) return `${trim(ohms / 1e6)} MΩ`;
  if (ohms >= 1e3) return `${trim(ohms / 1e3)} kΩ`;
  return `${trim(ohms)} Ω`;
}

/** Capacitance the way kits label it: µF from 0.01 µF up, then nF and pF. */
export function formatFarads(farads: number): string {
  const trim = (v: number): string => String(Number(v.toPrecision(3)));
  if (farads >= 1e-8 * 0.999) return `${trim(farads * 1e6)} µF`;
  if (farads >= 1e-9 * 0.999) return `${trim(farads * 1e9)} nF`;
  return `${trim(farads * 1e12)} pF`;
}

/** What a resistor is sold for, as shops write it: ¼ W, 2 W. */
export const formatWatts = (watts: number): string => `${watts === 0.25 ? '¼' : watts === 0.5 ? '½' : watts} W`;

export function formatHenries(henries: number): string {
  const trim = (v: number): string => String(Number(v.toPrecision(3)));
  if (henries >= 0.9995) return `${trim(henries)} H`;
  if (henries >= 0.9995e-3) return `${trim(henries * 1e3)} mH`;
  return `${trim(henries * 1e6)} µH`;
}

/** Ohms of a coil's own wire: the more turns it takes, the longer and thinner that is. About as small ones are sold. */
export const windingOhms = (henries: number): number => Number((3 * (henries / 1e-3) ** 0.65).toPrecision(2));

/** What's printed on parts too small for more: two figures and a count of zeros, or under 10 an R for the point (4R7). */
function printedCode(value: number): string {
  const [figures, zeros] = twoFigures(value);
  if (zeros >= 0) return `${figures}${zeros}`;
  return String(Number((figures * 10 ** zeros).toPrecision(2)))
    .replace(/^0?\./, 'R')
    .replace('.', 'R');
}

/** A resistor network's value code: 102 is 1 kΩ. */
export const ohmsCode = (ohms: number): string => printedCode(ohms);

/** The code printed on a ceramic capacitor: 104 is 10 × 10⁴ pF = 0.1 µF. */
export const capacitorCode = (farads: number): string => printedCode(farads * 1e12);

/** The code printed on a coil: 103 is 10 × 10³ µH = 10 mH. */
export const inductorCode = (henries: number): string => printedCode(henries * 1e6);
