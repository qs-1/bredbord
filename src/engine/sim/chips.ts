// What each chip does, pin by pin (pin numbers are the datasheet's, starting at 1), and how its
// inputs and outputs behave electrically for its logic family.

import type { PartDoc } from '../circuit';
import { Cpu65, FLAG } from './cpu65';
import { L293D_MODEL, ULN2003A_MODEL } from './drivers';
import { LM386_MODEL } from './lm386';
import { OPAMP_MODELS, type Amplifiers } from './opamps';
import type { I2cTarget } from './i2c';
import type { LcdState } from './lcd';
import { mayRunAhead, runsAhead } from './machine';
import type { AmpState } from './amp';
import type { BoardRun } from './board/run';
import type { OpenReads } from './reads';
import type { TftState } from './tft';
import { W65C22_MODEL } from './w65c22';
import { W65C51_MODEL } from './w65c51';

export type Bit = 0 | 1;
/** What an output pin is doing: driving low, driving high, or letting go (high impedance). */
export type Drive = Bit | null;
export type Family =
  'LS' | 'HC' | 'CMOS' | 'NE555' | 'AVR' | 'C02' | 'RP2040' | 'ESP32' | 'CD4000' | 'CD4511' | 'ANALOG';

export interface FamilyTraits {
  /** High output level for a given supply voltage, and its source resistance. */
  voh: (vcc: number) => number;
  roh: (vcc: number) => number;
  vol: number;
  rol: (vcc: number) => number;
  /**
   * Bipolar TTL inputs: source ~0.4 mA when pulled low (g = 1/4kΩ to 1.6 V).
   * Above 1.6 V the junction is reverse-biased, so only a tiny leak current flows.
   */
  input: { volts: number; g: number; leak: number } | null;
  /** Input switching point for a given supply voltage, volts above the chip's ground. */
  threshold: (vcc: number) => number;
  /** Internal pull resistors, ohms; pull-ups go to the high output level. */
  pull: number;
  /**
   * The least supply it works from, volts: what its datasheet asks for, and where it goes off here. Parts
   * made for 5 V are let off a little: they carry on a bit under what they're guaranteed at.
   */
  supply: { min: number; off: number };
}

/** The same whatever the supply: where the inputs of TTL switch, and of parts made to be driven by it. */
const at = (value: number) => (): number => value;
/** CMOS inputs, which switch at about half the supply. */
const half = (vcc: number): number => vcc / 2;

export const FAMILIES: Readonly<Record<Family, FamilyTraits>> = {
  LS: {
    voh: (vcc) => vcc - 1.4,
    roh: at(110),
    vol: 0.12,
    rol: at(25),
    input: { volts: 1.6, g: 1 / 4000, leak: 1 / 200000 },
    threshold: at(1.3),
    pull: 20000,
    supply: { min: 4.75, off: 4 },
  },
  HC: {
    voh: (vcc) => vcc,
    roh: at(45),
    vol: 0,
    rol: at(30),
    input: null,
    threshold: half,
    pull: 20000,
    supply: { min: 2, off: 2 },
  },
  // The memories: 5 V parts with inputs a 74LS can drive.
  CMOS: {
    voh: (vcc) => vcc,
    roh: at(100),
    vol: 0,
    rol: at(50),
    input: null,
    threshold: at(1.4),
    pull: 20000,
    supply: { min: 4.5, off: 4 },
  },
  NE555: {
    voh: (vcc) => vcc - 1.7,
    roh: at(12),
    vol: 0.1,
    rol: at(8),
    input: null,
    threshold: half,
    pull: 20000,
    supply: { min: 4.5, off: 4 },
  },
  // The ATmega328P at a Nano's 16 MHz.
  AVR: {
    voh: (vcc) => vcc,
    roh: at(25),
    vol: 0,
    rol: at(25),
    input: null,
    threshold: half,
    pull: 35000,
    supply: { min: 4.5, off: 4 },
  },
  // The W65C02S: rail to rail, with outputs a little weaker than an HC gate's.
  C02: {
    voh: (vcc) => vcc,
    roh: at(60),
    vol: 0,
    rol: at(40),
    input: null,
    threshold: half,
    pull: 20000,
    supply: { min: 1.8, off: 1.8 },
  },
  // The RP2040's pads run from the Pico's own 3.3 V: 4 mA drive, 50 kΩ pulls.
  RP2040: {
    voh: () => 3.3,
    roh: at(75),
    vol: 0,
    rol: at(60),
    input: null,
    threshold: at(1.65),
    pull: 50000,
    supply: { min: 1.8, off: 1.8 },
  },
  // The ESP32's pads, on 3.3 V as well: 20 mA drive unless a program asks for another, 45 kΩ pulls.
  ESP32: {
    voh: () => 3.3,
    roh: at(33),
    vol: 0,
    rol: at(25),
    input: null,
    threshold: at(1.65),
    pull: 45000,
    supply: { min: 3, off: 2.43 },
  },
  // The CD4000 chips, which work from 3 V to 18. Their outputs are weak, the more so the less supply they get: each is
  // a transistor that by itself holds an LED to about 4 mA at 5 V and 18 at 10.
  CD4000: {
    voh: (vcc) => vcc,
    roh: (vcc) => 200 + 2400 / vcc,
    vol: 0,
    rol: (vcc) => 200 + 3000 / vcc,
    input: null,
    threshold: half,
    pull: 20000,
    supply: { min: 3, off: 3 },
  },
  // The one of them made to light displays: a bipolar transistor gives its outputs 25 mA.
  CD4511: {
    voh: (vcc) => vcc - 0.45,
    roh: at(40),
    vol: 0,
    rol: (vcc) => 200 + 3000 / vcc,
    input: null,
    threshold: half,
    pull: 20000,
    supply: { min: 3, off: 3 },
  },
  // Op-amps and comparators, which have no levels: only their supply counts here (see opamps.ts).
  ANALOG: {
    voh: (vcc) => vcc,
    roh: at(100),
    vol: 0,
    rol: at(100),
    input: null,
    threshold: half,
    pull: 20000,
    supply: { min: 3, off: 3 },
  },
};

/** The least supply a chip works from, volts: its own, or its family's (see FamilyTraits.supply). */
export const supplyOf = (model: ChipModel): FamilyTraits['supply'] =>
  model.minVcc === undefined ? FAMILIES[model.family].supply : { min: model.minVcc, off: model.minVcc };

/**
 * What counts as high and low on a wire, volts, for everything that shows or counts levels. A 74LS output
 * lighting an LED straight off it only gets to about 1.8 V, and it's high; an open 74LS input sits at 1.6 V,
 * and it's neither.
 */
export const LOGIC_HIGH = 1.7;
export const LOGIC_LOW = 0.8;

/** How a voltage reads, everywhere one is shown: on wires, pins, probes and cards. */
export function logicLevel(v: number): 'high' | 'low' | 'between' | 'floating' {
  if (!Number.isFinite(v)) return 'floating';
  return v >= LOGIC_HIGH ? 'high' : v <= LOGIC_LOW ? 'low' : 'between';
}

export interface ChipIO {
  readonly vcc: number;
  /** Circuit time, seconds. */
  readonly now: number;
  /** The part being run, for chips with settings (a microcontroller's sketch). */
  readonly part: PartDoc;
  get(pin: number): Bit;
  rose(pin: number): boolean;
  fell(pin: number): boolean;
  /** Pin voltage above the chip's ground; NaN if nothing connects to it. */
  volts(pin: number): number;
  /** Where the pin's voltage is heading, ignoring capacitors that are still charging. */
  steady(pin: number): number;
  /** How quickly it's going there: 1 / its time constant, or 0 if it's holding still. */
  rate?(pin: number): number;
  set(pin: number, value: Drive): void;
  pull?(pin: number, enabled: boolean): void;
  /** A pull-down, for chips that have them; with a pull-up as well it holds the pin as it is (a bus keeper). */
  pullDown?(pin: number, enabled: boolean): void;
  /** Circuit time of the next thing due to happen in the rest of the circuit by itself (Infinity: nothing). */
  horizon?(): number;
  /**
   * Whether a change this chip makes on `pin` can come back to it: whether another chip's input, or
   * another of its own, is on the pin's net or joined to it through parts that aren't chips (a resistor,
   * a capacitor), short of the power rails.
   */
  answers?(pin: number): boolean;
  /**
   * Whether anything but this pin is on its net: another part's pin, or somebody looking at it with a probe or a
   * scope, who doesn't count when only `parts` do.
   */
  connected?(pin: number, parts?: 'parts'): boolean;
  /** Sets link `k` of its model's `joins`: how well it conducts, siemens (0 is open), and the volts in it. */
  join?(k: number, siemens: number, volts?: number): void;
  /** The current through link `k`, amps, from its first pin to its second. */
  amps?(k: number): number;
  /** The charge that has gone through it so far, coulombs, if it's one of its model's `counts`. */
  carried?(k: number): number;
  /** The least and the most amps there have been in such a one since it was last told to start `over`. */
  swing?(k: number, over?: boolean): { low: number; high: number };
  /** What the output of amplifier `k` of its model's `amplifiers` gives once capacitors have charged, amps; below 0 it takes. */
  gives?(k: number): number;
  /** Whether a button on the part itself (a keypad's key) is being pressed, by its name (see ModuleModel.controls). */
  pressed?(control: string): boolean;
  /** Buses from this chip's pins to a part that reads them whole (see `ChipModel.reads`). */
  readonly links?: readonly BusLink[];
  /** I2C buses this chip can work without the circuit's help. */
  readonly i2c?: readonly I2cBus[];
  /** Whether the wire it reads is being handed to it (`BusReader`'s 'wire'): its pin there says nothing meanwhile. */
  readonly handed?: boolean;
  /** Memory that keeps its contents without power (an EEPROM) was written. */
  wrote(): void;
  /** The clock on `pin`, if it's straight from an oscillator, or from a crystal between there and `other`. */
  clockOf?(pin: number, other?: number): Clock | undefined;
  /** The computer this CPU is the middle of, if all of it can run as one (see machine.ts). */
  readonly machine?: Machine;
  /** Nothing but pins that only want to know its speed is on this oscillator (see `ChipModel.times`). */
  readonly unheard?: boolean;
}

/**
 * A clock whose speed is known: `hz` cycles a second, the first since the circuit began, each low and then high. Until
 * `from`, circuit time, it isn't on the wire: whoever has it on a pin keeps count of it by the time.
 */
export interface Clock {
  hz: number;
  from: number;
}

/** What a CPU asks of the rest of its computer. */
export interface Machine {
  /** The oscillator it's clocked by, and how fast that goes. */
  readonly by: string;
  readonly hz: number;
  /** Runs as far ahead as it can and gives true; false when this clock has to go by on the circuit. */
  run(io: ChipIO, s: ChipState): boolean;
}

/** How a chip is read and written from a CPU's bus, a register at a time: a port chip, a serial chip. */
export interface RegisterPort {
  clock: number;
  /** Low for a write. */
  write: number;
  /** Which pins pick it, and the level each has to be at. */
  select: readonly (readonly [pin: number, level: Bit])[];
  registers: readonly number[];
  data: readonly number[];
  /**
   * One clock cycle on `register`, number `cycle` since the circuit began of a clock of `hz`: what it reads, and
   * whether it has changed anything the circuit can see.
   */
  access(
    s: ChipState,
    register: number,
    write: boolean,
    value: number,
    cycle: number,
    hz: number,
  ): { value: number; changed: boolean };
}

/** How a memory chip is wired inside: CE, OE and WE are all on when low. */
export interface MemoryPins {
  address: readonly number[];
  data: readonly number[];
  ce: number;
  oe: number;
  we: number;
}

export interface ChipState {
  q: number;
  latch: number;
  addr: number;
  mem?: Uint8Array;
  /** Circuit time a microcontroller next does something by itself. */
  wake?: number;
  /**
   * Of one that runs ahead, when `wake` is only how far it has got and nothing is due then: how much further than that
   * another may go before it must wait, seconds. The other hears of what this one does that much late at worst, so
   * it's the one that last broke a silence (`spoke`, circuit time) that goes, and what that one says is heard on time.
   */
  slack?: number;
  spoke?: number;
  /** A microcontroller's running sketch. */
  run?: SketchRun;
  avr?: AvrRun;
  /** What it had printed when its reset pin last stopped it: the serial monitor still shows it. */
  said?: string;
  /** A 6502 mid-program. */
  cpu?: Cpu65;
  /** A CPU's bus log, one row per clock cycle (see `ChipModel.bus`), and when it was last asked for, circuit time. */
  bus?: BusRecord[];
  asked?: number;
  /** Clock cycles logged since the power came on. */
  cycles?: number;
  /** A character LCD's controller. */
  lcd?: LcdState;
  /** The chip of a board that runs ahead of the circuit: a Pico's RP2040, an ESP32. */
  board?: BoardRun;
  /** A TFT screen's controller. */
  tft?: TftState;
  /** An I2S amplifier's sound. */
  amp?: AmpState;
  /** A module's own state (sim/modules/), of whatever kind its model keeps. */
  module?: object;
}

/**
 * How a part reads a bus: words clocked in on the rising edge (serial, 8 bits, while `select` is low), or I2S; or a
 * wire that says it all by how long its pulses last, which is its clock and its data both.
 */
export interface BusReader {
  mode: 'serial' | 'i2s' | 'wire';
  clock: number;
  data: number;
  /** The chip select (serial), or the word select (I2S); 0 for none. */
  select: number;
  /** The other pins that say what its words mean: a screen's RES and DC, in that order. */
  also?: readonly number[];
  /** Where it answers as it's told, a bit for a bit (MISO): only for a microcontroller that waits for that. */
  answer?: number;
}

/**
 * A bus from a microcontroller straight to a part that reads it, when the wires carry nothing else: the
 * microcontroller hands it words instead of putting every edge on the circuit. Pins are the
 * microcontroller's; `select` is 0 when the part's select isn't on one of them.
 */
export interface BusLink {
  mode: BusReader['mode'];
  clock: number;
  data: number;
  select: number;
  /**
   * A serial byte; or an I2S sample, `channel` 0 left, 1 right, MSB at bit 31; or the level a wire has gone to. `at`
   * is when it was sent, in circuit seconds: a run of words between two changes on the chip's other pins can come at
   * once. What comes back is the byte that came the other way, from a part that has one.
   */
  deliver(value: number, channel: number, bits: number, at: number): number | void;
  /** The pin that byte would have come in on. */
  answer?: number;
  /** A 'wire' to nowhere: `data` has nothing on it, and what's delivered is only counted. */
  bare?: boolean;
  /**
   * For a screen whose every signal comes from this chip and goes nowhere else, so the chip can run its controller
   * itself and send pictures: its RES and DC pins there.
   */
  screen?: {
    reset: number;
    command: number;
    /** Gives it its controller's state, and so its picture. */
    show(tft: TftState): void;
    /** Its state as the circuit has it: another one once its power has been off, null while it is. */
    readonly state: ChipState | null;
  };
}

/**
 * An I2C bus with nothing on it but one microcontroller, parts with a port on it and their pull-ups, and nobody
 * looking at its wires: the microcontroller works the ports itself, and the wires stay at rest.
 */
export interface I2cBus {
  /** The microcontroller's pins. */
  sda: number;
  scl: number;
  /** The ports of the parts on it that have power. */
  ports(): I2cTarget[];
  /** How often its wires would have gone high, and how long they'd have been low, for whoever asks how they switch. */
  tally(sda: { rises: number; low: number }, scl: { rises: number; low: number }): void;
}

/** Which pins make up a CPU's bus, so the simulator can log it for the bus trace panel. */
export interface BusTap {
  clock: number;
  addr: readonly number[];
  data: readonly number[];
  rw: number;
  sync?: number;
}

/** One clock cycle on a CPU's bus. */
export interface BusRecord {
  t: number;
  /** Which clock cycle since the power came on, counting from 1. */
  n?: number;
  addr: number;
  data: number;
  read: boolean;
  sync: boolean;
}

/** A sketch part way through: what it was started from, where it's up to, and what it printed. */
export interface SketchRun {
  key: string;
  steps: Iterator<number, void>;
  /** The pins it works through, pointed at the chip as it is now (it's rebuilt with every edit). */
  board: { io: ChipIO };
  serial: string;
  /** How far through its job it is, 0–1, if it has one. */
  progress?: number;
  /** Circuit time its TX light stays on until, and its RX light. */
  txUntil: number;
  rxUntil?: number;
  /** The pins it has read with nothing holding them. */
  readonly open: OpenReads;
}

/**
 * How long a byte keeps an Arduino's TX or RX light on, seconds: longer than a real one's does, or one byte could come
 * and go between two pictures of the desk.
 */
export const LIGHT_TIME = 0.04;

/** A compiled AVR program attached to a clocked chip. */
export interface AvrRun {
  key: string;
  serial: string;
  txUntil: number;
  rxUntil?: number;
  readonly open: OpenReads;
  progress?: number;
  /** How long until it next does something, seconds. */
  step(io: ChipIO): number;
  /** See `ChipModel.crossings`. */
  crossings(pin: number): readonly number[];
  /** Text typed into its serial monitor. */
  type(text: string): void;
}

/** Some of a chip's outputs: what those that are high may give between them, or those that are low may take. */
export interface Together {
  pins: readonly number[];
  level: Bit;
  amps: number;
  /** Which they are, in words. */
  called: string;
}

export interface ChipModel {
  family: Family;
  vcc: number;
  gnd: number;
  /** Pins that read the circuit (bidirectional pins appear in both lists). */
  inputs: readonly number[];
  /** Pins that can drive, including tri-state and open-collector ones. */
  outputs: readonly number[];
  /** Pins that get their current from the same place in it, and the most they may give or take together, amps. */
  together?: readonly Together[];
  /** Fixed pulls while powered, inside it or on its board, like the 555's divider on its control pin. */
  bias?: readonly { pin: number; volts: (vcc: number) => number; g: number }[];
  /**
   * For inputs read as voltages: where (volts above the chip's ground) the pin starts doing
   * something different. Other inputs switch at the family's threshold.
   */
  thresholds?(pin: number, io: ChipIO): readonly number[];
  /** More voltages it's to hear of an input passing, on top of where it switches: a Nano's analog comparator's. */
  crossings?(pin: number, s: ChipState): readonly number[];
  /**
   * Schmitt-trigger inputs: an input reads high once it climbs above `rise` and low once it falls
   * below `fall` (volts above the chip's ground, or parts of the supply if they're `ofSupply`), and holds
   * its last reading in between. A floating input of a TTL chip reads high.
   */
  schmitt?: { rise: number; fall: number; ofSupply?: true };
  eval(io: ChipIO, s: ChipState): void;
  /** Fresh state at power-up. */
  init?(): Partial<ChipState>;
  /** Bytes of memory that keep their contents with the power off (EEPROMs). */
  nonvolatile?: number;
  /** The same, for a microcontroller's own EEPROM: kept in the part's `eeprom`. */
  eeprom?: number;
  /** Does things by itself as time passes (a microcontroller): `state.wake` says when next. */
  clocked?: boolean;
  /** The output that a little light on a microcontroller's board follows. */
  lamp?: number;
  /** A CPU: which pins to log in the bus trace panel. */
  bus?: BusTap;
  /** The least supply it works from, volts, if that isn't its family's (see `supplyOf`). */
  minVcc?: number;
  /** And the most it stands. */
  maxVcc?: number;
  /** What it uses itself, amps, if that isn't what its family does. */
  idle?: number;
  /** Points of the circuit inside it that are on no pin of its own: as pins, they're numbered on from its last. */
  within?: number;
  /** The op-amps or comparators in it. The circuit works them itself, so their pins aren't `inputs` it reads. */
  amplifiers?: Amplifiers;
  /**
   * A bus it can take whole: when only a microcontroller's pins are on the other end of its wires, it's
   * handed words through `word` instead of following edges in `eval` (which it still does otherwise).
   */
  reads?: BusReader;
  word?(io: ChipIO, s: ChipState, value: number, channel: number, bits: number, at: number): number | void;
  /** A screen's state, from a microcontroller that has run its controller for it (see BusLink.screen). */
  show?(s: ChipState, tft: TftState): void;
  /**
   * A part with no supply of its own, such as a motor or a light sensor: it goes whenever anything has power, and
   * reads voltages from 0 V. Its `vcc` and `gnd` are 0. It's evaluated again whenever the voltage on one of its
   * `inputs` moves.
   */
  passive?: boolean;
  /** It gives power itself, so its `joins` are nothing a meter can measure and no way round for a wire: a battery. */
  powers?: boolean;
  /**
   * Links between two of its pins that current flows through, set with `io.join`: a relay's contacts, a motor's
   * winding, a resistance that follows the light. Without power they're open, or as `rest` leaves them.
   */
  joins?: readonly (readonly [number, number])[];
  /** Which of its `joins`, by number, it's told the charge through: none that only go one way. */
  counts?: readonly number[];
  /** The two pins it makes a sound of the voltage across, for a module whose `sound` is an `Ear`. */
  hears?: readonly [number, number];
  /**
   * Which of its `joins`, by number, only carry current from their first pin to their second, and only past the
   * volts they're set with: a driver's output transistors and the diodes round them.
   */
  oneWay?: readonly number[];
  /** Sets its `joins` as they are without power: the contact a relay rests on. */
  rest?(io: ChipIO): void;
  /** LEDs of its own straight across two of its pins; what each gives is in `SimResult.segments`, in this order. */
  leds?: readonly { anode: number; cathode: number; vf: number; ohms: number }[];
  /** Diodes of its own across its pins that give no light: a MOSFET's body diode, a driver's clamps. */
  diodes?: readonly { anode: number; cathode: number; vf: number; ohms: number }[];
  /** Its port on an I2C bus (see i2c.ts). */
  i2c?: { sda: number; scl: number; port(s: ChipState): I2cTarget };
  /** A microcontroller that can hand such a bus over (it's given `io.links` and `io.i2c`). */
  taps?: boolean;
  /** Whether it takes what comes back for each byte of that (see `BusReader.answer`). */
  waits?: boolean;
  /** Pins it can keep to itself when they change very fast with nothing on them: it's given links for those too. */
  bares?: readonly number[];
  /** Its buses go too fast to follow, so they're handed over even while somebody looks at them. */
  rushes?: boolean;
  /** Runs its program ahead of the circuit, as far as that can't matter. */
  ahead?: boolean;
  /** Its outputs follow from its inputs and nothing else: gates, decoders, buffers. */
  logic?: boolean;
  /** Inputs that are often left with nothing on them, and no harm done. */
  spare?: readonly number[];
  /** Inputs that stay as they last were when nothing drives them: it has a weak holder on each. */
  holds?: readonly number[];
  /** While this pin is at this level, nothing on its other inputs matters to it. */
  still?: { pin: number; level: Bit };
  /** Inputs that only want to know how fast the clock on them goes (see `ChipIO.clockOf`). */
  times?: readonly number[];
  /** How a CPU reads and writes it, for a memory and for a chip with registers. */
  memory?: MemoryPins;
  port?: RegisterPort;
}

const bits = (io: ChipIO, pins: readonly number[]): number => pins.reduce((acc, p, i) => acc | (io.get(p) << i), 0);
const put = (io: ChipIO, pins: readonly number[], value: number | null): void =>
  pins.forEach((p, i) => io.set(p, value === null ? null : (((value >> i) & 1) as Bit)));
const not = (b: Bit): Bit => (b ? 0 : 1);

/** RAM wakes up holding whatever it likes. */
function randomMemory(words: number, mask: number): Uint8Array {
  return Uint8Array.from({ length: words }, () => Math.floor(Math.random() * 256) & mask);
}

/** One flip-flop of a 74LS74/76/107: [clock, preset, clear, D or J, K, Q, Q̄]. Preset 0 = none; K 0 = a D flip-flop. */
type FlipFlopPins = readonly [number, number, number, number, number, number, number];

function flipFlops(io: ChipIO, s: ChipState, ffs: readonly FlipFlopPins[], edge: 'rise' | 'fall'): void {
  ffs.forEach(([clk, pre, clr, j, k, q, nq], i) => {
    const bit = 1 << i;
    const clear = !io.get(clr);
    const preset = pre > 0 && !io.get(pre);
    if (clear && preset) {
      // Both forced at once: Q and Q̄ both go high until one lets go.
      io.set(q, 1);
      io.set(nq, 1);
      return;
    }
    if (clear) s.q &= ~bit;
    else if (preset) s.q |= bit;
    else if (edge === 'rise' ? io.rose(clk) : io.fell(clk)) {
      if (!k) s.q = io.get(j) ? s.q | bit : s.q & ~bit;
      else if (io.get(j) && io.get(k)) s.q ^= bit;
      else if (io.get(j)) s.q |= bit;
      else if (io.get(k)) s.q &= ~bit;
    }
    const v: Bit = s.q & bit ? 1 : 0;
    io.set(q, v);
    io.set(nq, not(v));
  });
}

/** The 555's comparators switch at its control voltage (normally two thirds of VCC) and at half of it. */
function control555(io: ChipIO): number {
  const v = io.steady(5);
  return Number.isFinite(v) ? v : (2 * io.vcc) / 3;
}

/** Quad 2-input gates: [a, b, y] for each gate. */
function quad(op: (a: Bit, b: Bit) => Bit, gates: readonly (readonly [number, number, number])[]): ChipModel {
  return {
    family: 'LS',
    vcc: 14,
    gnd: 7,
    inputs: gates.flatMap(([a, b]) => [a, b]),
    outputs: gates.map(([, , y]) => y),
    logic: true,
    eval(io) {
      for (const [a, b, y] of gates) io.set(y, op(io.get(a), io.get(b)));
    },
  };
}

/** Triple 3-input gates: [a, b, c, y] for each gate. */
function triple(
  op: (a: Bit, b: Bit, c: Bit) => Bit,
  gates: readonly (readonly [number, number, number, number])[],
): ChipModel {
  return {
    family: 'LS',
    vcc: 14,
    gnd: 7,
    inputs: gates.flatMap(([a, b, c]) => [a, b, c]),
    outputs: gates.map(([, , , y]) => y),
    logic: true,
    eval(io) {
      for (const [a, b, c, y] of gates) io.set(y, op(io.get(a), io.get(b), io.get(c)));
    },
  };
}

/** The segments that light, a–g, as bits from a up. */
const segments = (shapes: readonly string[]): readonly number[] =>
  shapes.map((lit) => [...lit].reduce((mask, seg) => mask | (1 << (seg.charCodeAt(0) - 97)), 0));

/**
 * 74LS47 segment patterns for BCD 0–15 as the segments that light (a–g). Its 6 and 9 have no tails (TI's
 * 74LS247 is the one that draws them), and 10–15 are the chip's odd shapes.
 */
const SEGMENTS_47 = segments([
  'abcdef',
  'bc',
  'abdeg',
  'abcdg',
  'bcfg',
  'acdfg',
  'cdefg',
  'abc',
  'abcdefg',
  'abcfg',
  'deg',
  'cdg',
  'bfg',
  'adfg',
  'defg',
  '',
]);
/** 74LS47 output pins for segments a–g; a CD4511 has the same. */
const SEGMENT_PINS_47 = [13, 12, 11, 10, 9, 15, 14] as const;
/** A CD4026's 0–9, whose 6 and 9 do have tails, and its output pins for them. */
const SEGMENTS_4026 = segments([
  'abcdef',
  'bc',
  'abdeg',
  'abcdg',
  'bcfg',
  'acdfg',
  'acdefg',
  'abc',
  'abcdefg',
  'abcdfg',
]);
const SEGMENT_PINS_4026 = [10, 12, 13, 9, 11, 6, 7] as const;

/**
 * Whether a CD4000 counter counts now: its clock goes high while its inhibit is low. Inside, the two meet in a gate, so
 * the inhibit going low while the clock is high does it too.
 */
function counts(io: ChipIO, clock: number, inhibit: number): boolean {
  const was = (pin: number): number => (io.rose(pin) ? 0 : io.fell(pin) ? 1 : io.get(pin));
  return !!io.get(clock) && !io.get(inhibit) && !(was(clock) && !was(inhibit));
}

const STANDARD_GATES = [
  [1, 2, 3],
  [4, 5, 6],
  [9, 10, 8],
  [12, 13, 11],
] as const;
const NOR_GATES = [
  [2, 3, 1],
  [5, 6, 4],
  [8, 9, 10],
  [11, 12, 13],
] as const;
const INVERTERS = [
  [1, 2],
  [3, 4],
  [5, 6],
  [9, 8],
  [11, 10],
  [13, 12],
] as const;
/** The 74LS10, 11 and 27 share a pinout. */
const TRIPLE_GATES = [
  [1, 2, 13, 12],
  [3, 4, 5, 6],
  [9, 10, 11, 8],
] as const;
/** Quad tri-state buffers: [enable (active low), a, y]. */
const BUFFERS = [
  [1, 2, 3],
  [4, 5, 6],
  [10, 9, 8],
  [13, 12, 11],
] as const;

/**
 * What a gate chip's gates are, for drawing them: each gate's input pins, its output pin, and an enable pin (active
 * low). An op-amp's or a comparator's are drawn the same way, its inputs − then +.
 */
export interface GateLayout {
  gate: 'and' | 'nand' | 'or' | 'nor' | 'xor' | 'not' | 'buffer' | 'amp';
  /** Inputs with hysteresis (the 74LS14 and the CD40106). */
  schmitt?: boolean;
  gates: readonly { inputs: readonly number[]; output: number; enable?: number }[];
}

const two = (gates: readonly (readonly [number, number, number])[]): GateLayout['gates'] =>
  gates.map(([a, b, y]) => ({ inputs: [a, b], output: y }));
const three = TRIPLE_GATES.map(([a, b, c, y]) => ({ inputs: [a, b, c], output: y }));
const inverters = INVERTERS.map(([a, y]) => ({ inputs: [a], output: y }));

export const GATE_LAYOUTS: Readonly<Record<string, GateLayout>> = {
  '74LS00': { gate: 'nand', gates: two(STANDARD_GATES) },
  '74LS02': { gate: 'nor', gates: two(NOR_GATES) },
  '74LS08': { gate: 'and', gates: two(STANDARD_GATES) },
  '74LS32': { gate: 'or', gates: two(STANDARD_GATES) },
  '74LS86': { gate: 'xor', gates: two(STANDARD_GATES) },
  '74LS10': { gate: 'nand', gates: three },
  '74LS11': { gate: 'and', gates: three },
  '74LS27': { gate: 'nor', gates: three },
  '74LS04': { gate: 'not', gates: inverters },
  '74LS14': { gate: 'not', schmitt: true, gates: inverters },
  CD40106: { gate: 'not', schmitt: true, gates: inverters },
  '74LS125': { gate: 'buffer', gates: BUFFERS.map(([g, a, y]) => ({ inputs: [a], output: y, enable: g })) },
  ...Object.fromEntries(
    Object.entries(OPAMP_MODELS).map(([id, { amplifiers }]): [string, GateLayout] => [
      id,
      { gate: 'amp', gates: amplifiers!.units.map(({ plus, minus, out }) => ({ inputs: [minus, plus], output: out })) },
    ]),
  ),
  LM386: { gate: 'amp', gates: [{ inputs: [2, 3], output: 5 }] },
};

const hexInverter: ChipModel = {
  family: 'LS',
  vcc: 14,
  gnd: 7,
  inputs: INVERTERS.map(([a]) => a),
  outputs: INVERTERS.map(([, y]) => y),
  logic: true,
  eval(io) {
    for (const [a, y] of INVERTERS) io.set(y, not(io.get(a)));
  },
};

/** The W65C02S: A0–A11 are pins 9–20 and A12–A15 pins 22–25; D0–D7 run down from pin 33. */
const CPU_ADDRESS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 23, 24, 25] as const;
const CPU_DATA = [33, 32, 31, 30, 29, 28, 27, 26] as const;

/** The 28-pin 32K × 8 chips (AT28C256 EEPROM and 62256 RAM) share a pinout: A0–A14, IO0–IO7, then CE, OE, WE. */
const MEMORY_ADDRESS = [10, 9, 8, 7, 6, 5, 4, 3, 25, 24, 21, 23, 2, 26, 1] as const;
const MEMORY_DATA = [11, 12, 13, 15, 16, 17, 18, 19] as const;
const MEMORY_CE = 20;
const MEMORY_OE = 22;
const MEMORY_WE = 27;
const MEMORY_BYTES = 32768;

/**
 * A 32K × 8 memory. It reads while CE and OE are low and WE is high. A write is on while CE and WE are both low
 * and ends when either goes high, and the byte that lands is whatever the address and data pins held just before
 * that, so a CPU is free to change the address or let go of the bus in the same instant.
 */
function memory32k(nonvolatile: boolean): ChipModel {
  const commit = (io: ChipIO, s: ChipState): void => {
    if (s.mem![s.addr] === s.latch) return;
    s.mem![s.addr] = s.latch;
    if (nonvolatile) io.wrote();
  };
  return {
    family: 'CMOS',
    vcc: 28,
    gnd: 14,
    inputs: [...MEMORY_ADDRESS, ...MEMORY_DATA, MEMORY_CE, MEMORY_OE, MEMORY_WE],
    outputs: MEMORY_DATA,
    memory: { address: MEMORY_ADDRESS, data: MEMORY_DATA, ce: MEMORY_CE, oe: MEMORY_OE, we: MEMORY_WE },
    ...(nonvolatile ? { nonvolatile: MEMORY_BYTES } : { init: () => ({ mem: randomMemory(MEMORY_BYTES, 0xff) }) }),
    eval(io, s) {
      const address = bits(io, MEMORY_ADDRESS);
      const selected = !io.get(MEMORY_CE);
      const writing = selected && !io.get(MEMORY_WE);
      if (writing) {
        // Moving to another address in the middle of a write finishes the one before it.
        if (s.q && s.addr !== address) commit(io, s);
        s.addr = address;
        s.latch = bits(io, MEMORY_DATA);
        s.q = 1;
      } else if (s.q) {
        commit(io, s);
        s.q = 0;
      }
      put(io, MEMORY_DATA, selected && !io.get(MEMORY_OE) && !writing && io.get(MEMORY_WE) ? s.mem![address] : null);
    },
  };
}

export const CHIP_MODELS: Readonly<Record<string, ChipModel>> = {
  '74LS00': quad((a, b) => not((a & b) as Bit), STANDARD_GATES),
  '74LS02': quad((a, b) => not((a | b) as Bit), NOR_GATES),
  '74LS08': quad((a, b) => (a & b) as Bit, STANDARD_GATES),
  '74LS32': quad((a, b) => (a | b) as Bit, STANDARD_GATES),
  '74LS86': quad((a, b) => (a ^ b) as Bit, STANDARD_GATES),

  '74LS10': triple((a, b, c) => not((a & b & c) as Bit), TRIPLE_GATES),
  '74LS11': triple((a, b, c) => (a & b & c) as Bit, TRIPLE_GATES),
  '74LS27': triple((a, b, c) => not((a | b | c) as Bit), TRIPLE_GATES),

  '74LS04': hexInverter,

  // Hex inverter with Schmitt-trigger inputs: switches up at about 1.6 V and down at about 0.8 V.
  '74LS14': { ...hexInverter, schmitt: { rise: 1.6, fall: 0.8 } },

  // Quad buffer: Y follows A while its enable is low, and lets go of the line while it is high.
  '74LS125': {
    family: 'LS',
    vcc: 14,
    gnd: 7,
    inputs: BUFFERS.flatMap(([g, a]) => [g, a]),
    outputs: BUFFERS.map(([, , y]) => y),
    logic: true,
    eval(io) {
      for (const [g, a, y] of BUFFERS) io.set(y, io.get(g) ? null : io.get(a));
    },
  },

  // Dual D flip-flop, rising edge, with preset and clear (active low).
  '74LS74': {
    family: 'LS',
    vcc: 14,
    gnd: 7,
    inputs: [1, 2, 3, 4, 10, 11, 12, 13],
    outputs: [5, 6, 9, 8],
    eval(io, s) {
      flipFlops(
        io,
        s,
        [
          [3, 4, 1, 2, 0, 5, 6],
          [11, 10, 13, 12, 0, 9, 8],
        ],
        'rise',
      );
    },
  },

  // Dual JK flip-flop, falling edge, with preset and clear. VCC is pin 5 and GND pin 13 on this one.
  '74LS76': {
    family: 'LS',
    vcc: 5,
    gnd: 13,
    inputs: [1, 2, 3, 4, 16, 6, 7, 8, 9, 12],
    outputs: [15, 14, 11, 10],
    eval(io, s) {
      flipFlops(
        io,
        s,
        [
          [1, 2, 3, 4, 16, 15, 14],
          [6, 7, 8, 9, 12, 11, 10],
        ],
        'fall',
      );
    },
  },

  // Dual JK flip-flop, falling edge, with clear.
  '74LS107': {
    family: 'LS',
    vcc: 14,
    gnd: 7,
    inputs: [1, 4, 12, 13, 8, 11, 9, 10],
    outputs: [3, 2, 5, 6],
    eval(io, s) {
      flipFlops(
        io,
        s,
        [
          [12, 0, 13, 1, 4, 3, 2],
          [9, 0, 10, 8, 11, 5, 6],
        ],
        'fall',
      );
    },
  },

  // Dual 2-to-4 decoder: the selected output of each half goes low while its G is low.
  '74LS139': {
    family: 'LS',
    vcc: 16,
    gnd: 8,
    inputs: [1, 2, 3, 15, 14, 13],
    outputs: [4, 5, 6, 7, 12, 11, 10, 9],
    logic: true,
    eval(io) {
      const halves = [
        [1, 2, 3, [4, 5, 6, 7]],
        [15, 14, 13, [12, 11, 10, 9]],
      ] as const;
      for (const [g, a, b, ys] of halves) {
        const selected = io.get(a) | (io.get(b) << 1);
        ys.forEach((y, i) => io.set(y, !io.get(g) && i === selected ? 0 : 1));
      }
    },
  },

  // 16 × 4 RAM: with ME low, WE low writes D1–D4 and WE high reads the word back inverted. Outputs let go otherwise.
  '74LS189': {
    family: 'LS',
    vcc: 16,
    gnd: 8,
    inputs: [1, 15, 14, 13, 2, 3, 4, 6, 10, 12],
    outputs: [5, 7, 9, 11],
    init: () => ({ mem: randomMemory(16, 15) }),
    eval(io, s) {
      const address = bits(io, [1, 15, 14, 13]);
      const selected = !io.get(2);
      const writing = !io.get(3);
      if (selected && writing) s.mem![address] = bits(io, [4, 6, 10, 12]);
      put(io, [5, 7, 9, 11], selected && !writing ? ~s.mem![address] & 15 : null);
    },
  },

  // 3-to-8 decoder: the selected output goes low while G1 is high and G2A, G2B are low.
  '74LS138': {
    family: 'LS',
    vcc: 16,
    gnd: 8,
    inputs: [1, 2, 3, 4, 5, 6],
    outputs: [15, 14, 13, 12, 11, 10, 9, 7],
    logic: true,
    eval(io) {
      const enabled = io.get(6) && !io.get(4) && !io.get(5);
      const selected = bits(io, [1, 2, 3]);
      [15, 14, 13, 12, 11, 10, 9, 7].forEach((p, i) => io.set(p, enabled && i === selected ? 0 : 1));
    },
  },

  // Quad 2-to-1 mux: Y = A when S is low, B when S is high; G (active low) forces all Y low.
  '74LS157': {
    family: 'LS',
    vcc: 16,
    gnd: 8,
    inputs: [1, 2, 3, 5, 6, 10, 11, 13, 14, 15],
    outputs: [4, 7, 9, 12],
    logic: true,
    eval(io) {
      const mux = [
        [2, 3, 4],
        [5, 6, 7],
        [11, 10, 9],
        [14, 13, 12],
      ] as const;
      for (const [a, b, y] of mux) io.set(y, io.get(15) ? 0 : io.get(1) ? io.get(b) : io.get(a));
    },
  },

  // Dual 4-to-1 mux: B and A (shared by both halves) pick which C input each Y copies; G (active low) forces its Y low.
  '74HC153': {
    family: 'HC',
    vcc: 16,
    gnd: 8,
    inputs: [1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 14, 15],
    outputs: [7, 9],
    logic: true,
    eval(io) {
      const selected = io.get(14) | (io.get(2) << 1);
      const halves = [
        [1, [6, 5, 4, 3], 7],
        [15, [10, 11, 12, 13], 9],
      ] as const;
      for (const [g, c, y] of halves) io.set(y, io.get(g) ? 0 : io.get(c[selected]));
    },
  },

  // 4-bit synchronous counter: async clear, synchronous load, counts when ENP and ENT are high.
  '74LS161': {
    family: 'LS',
    vcc: 16,
    gnd: 8,
    inputs: [1, 2, 3, 4, 5, 6, 7, 9, 10],
    outputs: [14, 13, 12, 11, 15],
    eval(io, s) {
      if (!io.get(1)) s.q = 0;
      else if (io.rose(2)) {
        if (!io.get(9)) s.q = bits(io, [3, 4, 5, 6]);
        else if (io.get(7) && io.get(10)) s.q = (s.q + 1) & 15;
      }
      put(io, [14, 13, 12, 11], s.q);
      io.set(15, io.get(10) && s.q === 15 ? 1 : 0);
    },
  },

  // Up/down counter: CLR (active high) and LOAD (active low) act at once, the count goes up on a rising edge
  // of UP while DOWN is high, and down on a rising edge of DOWN while UP is high. CO and BO (active low)
  // pulse low with the clock input at the top and bottom of the count, so they chain into the next stage's UP and DOWN.
  '74LS193': {
    family: 'LS',
    vcc: 16,
    gnd: 8,
    inputs: [15, 1, 10, 9, 5, 4, 11, 14],
    outputs: [3, 2, 6, 7, 12, 13],
    eval(io, s) {
      if (io.get(14)) s.q = 0;
      else if (!io.get(11)) s.q = bits(io, [15, 1, 10, 9]);
      else if (io.rose(5) && io.get(4)) s.q = (s.q + 1) & 15;
      else if (io.rose(4) && io.get(5)) s.q = (s.q + 15) & 15;
      put(io, [3, 2, 6, 7], s.q);
      io.set(12, s.q === 15 && !io.get(5) ? 0 : 1);
      io.set(13, s.q === 0 && !io.get(4) ? 0 : 1);
    },
  },

  // BCD to 7-segment decoder with open-collector, active-low outputs: a lit segment sinks current, an unlit one lets go.
  // BI/RBO (pin 4) low blanks everything; otherwise LT low lights everything; otherwise RBI low blanks a zero and pulls
  // RBO low to blank the next digit along. s.q remembers that the chip itself is holding pin 4 low.
  '74LS47': {
    family: 'LS',
    vcc: 16,
    gnd: 8,
    inputs: [7, 1, 2, 6, 3, 4, 5],
    outputs: [...SEGMENT_PINS_47, 4],
    eval(io, s) {
      const blanked = !io.get(4) && !s.q;
      const lampTest = !io.get(3);
      const rippleBlank = !lampTest && !io.get(5) && bits(io, [7, 1, 2, 6]) === 0;
      const lit = blanked ? 0 : lampTest ? 127 : rippleBlank ? 0 : SEGMENTS_47[bits(io, [7, 1, 2, 6])];
      SEGMENT_PINS_47.forEach((pin, i) => io.set(pin, (lit >> i) & 1 ? 0 : null));
      s.q = rippleBlank && !blanked ? 1 : 0;
      io.set(4, s.q ? 0 : null);
    },
  },

  // 4-bit register: loads on the clock edge when G1 and G2 are low; outputs only while M and N are low.
  '74LS173': {
    family: 'LS',
    vcc: 16,
    gnd: 8,
    inputs: [1, 2, 7, 9, 10, 11, 12, 13, 14, 15],
    outputs: [3, 4, 5, 6],
    eval(io, s) {
      if (io.get(15)) s.q = 0;
      else if (io.rose(7) && !io.get(9) && !io.get(10)) s.q = bits(io, [14, 13, 12, 11]);
      put(io, [3, 4, 5, 6], !io.get(1) && !io.get(2) ? s.q : null);
    },
  },

  // Bus transceiver: with OE low, copies A to B (DIR high) or B to A (DIR low).
  '74LS245': {
    family: 'LS',
    vcc: 20,
    gnd: 10,
    inputs: [1, 19, 2, 3, 4, 5, 6, 7, 8, 9, 18, 17, 16, 15, 14, 13, 12, 11],
    outputs: [2, 3, 4, 5, 6, 7, 8, 9, 18, 17, 16, 15, 14, 13, 12, 11],
    logic: true,
    eval(io) {
      const A = [2, 3, 4, 5, 6, 7, 8, 9];
      const B = [18, 17, 16, 15, 14, 13, 12, 11];
      if (io.get(19)) {
        put(io, A, null);
        put(io, B, null);
      } else if (io.get(1)) {
        put(io, A, null);
        put(io, B, bits(io, A));
      } else {
        put(io, B, null);
        put(io, A, bits(io, B));
      }
    },
  },

  // Octal D flip-flop with async clear (active low).
  '74LS273': {
    family: 'LS',
    vcc: 20,
    gnd: 10,
    inputs: [1, 11, 3, 4, 7, 8, 13, 14, 17, 18],
    outputs: [2, 5, 6, 9, 12, 15, 16, 19],
    eval(io, s) {
      if (!io.get(1)) s.q = 0;
      else if (io.rose(11)) s.q = bits(io, [3, 4, 7, 8, 13, 14, 17, 18]);
      put(io, [2, 5, 6, 9, 12, 15, 16, 19], s.q);
    },
  },

  // 4-bit full adder.
  '74LS283': {
    family: 'LS',
    vcc: 16,
    gnd: 8,
    inputs: [5, 3, 14, 12, 6, 2, 15, 11, 7],
    outputs: [4, 1, 13, 10, 9],
    eval(io) {
      const sum = bits(io, [5, 3, 14, 12]) + bits(io, [6, 2, 15, 11]) + io.get(7);
      put(io, [4, 1, 13, 10, 9], sum);
    },
  },

  // Shift register with output latch: SER shifts in on SRCLK, RCLK copies to the outputs.
  '74HC595': {
    family: 'HC',
    vcc: 16,
    gnd: 8,
    inputs: [10, 11, 12, 13, 14],
    outputs: [15, 1, 2, 3, 4, 5, 6, 7, 9],
    eval(io, s) {
      if (io.rose(12)) s.latch = s.q;
      if (!io.get(10)) s.q = 0;
      else if (io.rose(11)) s.q = ((s.q << 1) | io.get(14)) & 0xff;
      put(io, [15, 1, 2, 3, 4, 5, 6, 7], io.get(13) ? null : s.latch);
      io.set(9, ((s.q >> 7) & 1) as Bit);
    },
  },

  // Parallel-load shift register: while SH/LD is low, A–H are copied in at once (QH shows H). With SH/LD high, a
  // rising edge of CLK while INH (the datasheet's CLK INH) is low shifts SER into A and every bit one place on towards
  // H. Inside, the two clock pins are ORed, so a rising INH while CLK is low shifts too: the datasheet calls them
  // interchangeable.
  '74HC165': {
    family: 'HC',
    vcc: 16,
    gnd: 8,
    inputs: [1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 14, 15],
    outputs: [7, 9],
    eval(io, s) {
      const was = (pin: number): number => (io.rose(pin) ? 0 : io.fell(pin) ? 1 : io.get(pin));
      const clocked = (io.get(2) | io.get(15)) === 1 && (was(2) | was(15)) === 0;
      if (!io.get(1)) s.q = bits(io, [11, 12, 13, 14, 3, 4, 5, 6]);
      else if (clocked) s.q = ((s.q << 1) | io.get(10)) & 0xff;
      const qh = ((s.q >> 7) & 1) as Bit;
      io.set(9, qh);
      io.set(7, not(qh));
    },
  },

  // Six inverters like the 74LS14's, from 3 V to 18: they switch up at about 0.59 of the supply and down at 0.39.
  CD40106: { ...hexInverter, family: 'CD4000', schmitt: { rise: 0.587, fall: 0.388, ofSupply: true } },

  // Decade counter with an output for each count: one of the ten is high at a time. RESET high takes it to 0 at once.
  // CARRY is high for 0–4 and low for 5–9, so it clocks the next one as this one starts over.
  CD4017: {
    family: 'CD4000',
    vcc: 16,
    gnd: 8,
    inputs: [13, 14, 15],
    outputs: [3, 2, 4, 7, 10, 1, 5, 6, 9, 11, 12],
    eval(io, s) {
      if (io.get(15)) s.q = 0;
      else if (counts(io, 14, 13)) s.q = (s.q + 1) % 10;
      put(io, [3, 2, 4, 7, 10, 1, 5, 6, 9, 11], 1 << s.q);
      io.set(12, s.q < 5 ? 1 : 0);
    },
  },

  // The same counter with the segments of a digit for outputs, high to light. DISPLAY ENABLE low turns those off and
  // is passed on; the carry and the second c, which is low only for a 2, go on regardless.
  CD4026: {
    family: 'CD4000',
    vcc: 16,
    gnd: 8,
    inputs: [1, 2, 3, 15],
    outputs: [...SEGMENT_PINS_4026, 4, 5, 14],
    eval(io, s) {
      if (io.get(15)) s.q = 0;
      else if (counts(io, 1, 2)) s.q = (s.q + 1) % 10;
      put(io, SEGMENT_PINS_4026, io.get(3) ? SEGMENTS_4026[s.q] : 0);
      io.set(4, io.get(3));
      io.set(5, s.q < 5 ? 1 : 0);
      io.set(14, s.q === 2 ? 0 : 1);
    },
  },

  // BCD to 7-segment decoder that keeps its number, its outputs high to light: it follows its inputs while LE is low
  // and holds the last while it's high. LT low lights everything; otherwise BL low blanks it, as does a number over 9.
  CD4511: {
    family: 'CD4511',
    vcc: 16,
    gnd: 8,
    inputs: [7, 1, 2, 6, 3, 4, 5],
    outputs: SEGMENT_PINS_47,
    eval(io, s) {
      if (!io.get(5)) s.latch = bits(io, [7, 1, 2, 6]);
      const lit = !io.get(3) ? 127 : !io.get(4) || s.latch > 9 ? 0 : SEGMENTS_47[s.latch];
      put(io, SEGMENT_PINS_47, lit);
    },
  },

  // 2K × 8 EEPROM: reads while CE and OE are low; a WE pulse (with CE low) writes the data pins.
  '28C16': {
    family: 'CMOS',
    vcc: 24,
    gnd: 12,
    inputs: [8, 7, 6, 5, 4, 3, 2, 1, 23, 22, 19, 18, 20, 21, 9, 10, 11, 13, 14, 15, 16, 17],
    outputs: [9, 10, 11, 13, 14, 15, 16, 17],
    nonvolatile: 2048,
    memory: {
      address: [8, 7, 6, 5, 4, 3, 2, 1, 23, 22, 19],
      data: [9, 10, 11, 13, 14, 15, 16, 17],
      ce: 18,
      oe: 20,
      we: 21,
    },
    eval(io, s) {
      const DATA = [9, 10, 11, 13, 14, 15, 16, 17];
      const address = bits(io, [8, 7, 6, 5, 4, 3, 2, 1, 23, 22, 19]);
      const ce = !io.get(18);
      const writing = !io.get(21);
      if (ce && io.rose(21)) {
        s.mem![s.addr] = bits(io, DATA);
        io.wrote();
      }
      if (ce && writing) s.addr = address;
      put(io, DATA, ce && !io.get(20) && !writing ? s.mem![address] : null);
    },
  },

  // 555 timer, from real pin voltages: TRIG below a third of VCC sets it, THR above two thirds resets it,
  // RESET low forces it off. DIS is open collector, pulling low whenever the output is low.
  NE555: {
    family: 'NE555',
    vcc: 8,
    gnd: 1,
    inputs: [2, 4, 5, 6],
    outputs: [3, 7],
    bias: [{ pin: 5, volts: (vcc) => (2 * vcc) / 3, g: 1 / 3333 }],
    thresholds(pin, io) {
      const upper = control555(io);
      return pin === 2 ? [upper / 2] : pin === 6 ? [upper] : pin === 4 ? [0.7] : [];
    },
    eval(io, s) {
      const upper = control555(io);
      if (io.volts(4) < 0.7) s.q = 0;
      else if (io.volts(2) < upper / 2) s.q = 1;
      else if (io.volts(6) > upper) s.q = 0;
      io.set(3, s.q ? 1 : 0);
      io.set(7, s.q ? null : 0);
    },
  },

  // The WDC W65C02S. PHI2 is its clock: a read samples the data bus as PHI2 falls, and the address for the next
  // cycle appears right after. A write drives the data bus while PHI2 is high. RESB low holds it in reset; IRQB is
  // a level, NMIB a falling edge, a falling SOB sets overflow, RDY low stops it at the next read, BE low lets go of
  // the buses. None of these inputs has a pull-up, so wire the ones you aren't using high.
  W65C02S: {
    family: 'C02',
    vcc: 8,
    gnd: 21,
    inputs: [2, 4, 6, 36, 37, 38, 40, ...CPU_DATA],
    outputs: [1, 3, 5, 7, 34, 39, ...CPU_ADDRESS, ...CPU_DATA],
    bus: { clock: 37, addr: CPU_ADDRESS, data: CPU_DATA, rw: 34, sync: 7 },
    clocked: true,
    ahead: true,
    init: () => ({ cpu: new Cpu65(), wake: Infinity }),
    eval(io, s) {
      const cpu = s.cpu!;
      cpu.resetLow = !io.get(40);
      cpu.irqLow = !io.get(4);
      if (io.fell(6)) cpu.nmiPending = true;
      if (io.fell(38)) cpu.p |= FLAG.V;
      if (runsAhead(io, s)) return;
      if (io.fell(37) && (cpu.bus.write || io.get(2))) {
        cpu.advance(bits(io, CPU_DATA));
        mayRunAhead(io, s);
      }
      const bus = cpu.bus;
      const phi2 = io.get(37);
      const driving = io.get(36) === 1;
      put(io, CPU_ADDRESS, driving ? bus.addr : null);
      put(io, CPU_DATA, driving && bus.write && phi2 ? bus.data : null);
      io.set(34, driving ? (bus.write ? 0 : 1) : null);
      io.set(7, bus.sync ? 1 : 0);
      io.set(1, bus.vectorPull ? 0 : 1);
      io.set(5, bus.memoryLock ? 0 : 1);
      io.set(3, not(phi2));
      io.set(39, phi2);
    },
  },

  W65C22: W65C22_MODEL,
  W65C51: W65C51_MODEL,

  // 32K × 8 EEPROM. Keeps its contents with the power off.
  AT28C256: memory32k(true),

  // 32K × 8 static RAM. Wakes up holding whatever it likes.
  '62256': memory32k(false),

  L293D: L293D_MODEL,
  ...OPAMP_MODELS,
  LM386: LM386_MODEL,
  ULN2003A: ULN2003A_MODEL,
};
