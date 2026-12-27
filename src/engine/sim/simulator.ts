// Runs the circuit through time. Every change (an edit, a button, a switch) rebuilds the network and
// lets the chips settle. As time passes, clusters with capacitors predict when a chip input or a
// diode is next crossed, and only then is anything worked out again. At each such moment the chips
// react in passes, one gate delay each, until nothing changes, so flip-flops see clean edges.

import type { CircuitDoc, GeneratorDoc, HoleRef, Id, PartDoc, SupplyDoc } from '../circuit';
import { GENERATOR_OHMS, isSound, waveOf } from '../generator';
import type { Connectivity } from '../netlist';
import { METER_OHMS, SHUNT_A, SHUNT_MA } from '../meter';
import {
  buttonPairs,
  ebc,
  formatWatts,
  LED_VF,
  PARTS,
  powerSideVolts,
  SEGMENT_PINS,
  speedOf,
  TFT_PINS,
  type PartDef,
  type TransistorDef,
  windingOhms,
} from '../parts';
import { decodeBytes, encodeBytes } from '../roms';
import { soundKey } from '../sounds';
import { levelsOf, offUsb, sourcesOf, type Source } from '../sources';
import type { Cpu65 } from './cpu65';
import {
  CHIP_MODELS,
  FAMILIES,
  LOGIC_HIGH,
  LOGIC_LOW,
  supplyOf,
  type Bit,
  type BusLink,
  type BusReader,
  type BusRecord,
  type BusTap,
  type ChipIO,
  type ChipModel,
  type ChipState,
  type Clock,
  type Drive,
  type Family,
  type FamilyTraits,
  type I2cBus,
  type Together,
} from './chips';
import { Ear, EAR_WIDTH } from './ear';
import { Network, type NetCurve } from './electrical';
import { Computer, readLog, type Fitted } from './machine';
import { OSCILLATOR_MODEL, OSCILLATOR_OUT, type Oscillator } from './oscillator';
import { AMP_MODEL, type AmpState } from './amp';
import { boardOf, BOARDS, isAtmega, isBoard, pinAt, pinOf } from '../boards';
import { BOARD_REGULATORS, JACK_AMPS, JACK_DIODE, tooMuchFrom } from './board-power';
import { isPinAgain } from '../uno';
import { ESP32_MODEL, Esp32Run } from './esp32/chip';
import type { BoardWeb } from './esp32/web';
import { NANO_MODEL, UNO_MODEL } from './nano';
import { PICO_MODEL } from './pico/chip';
import { TFT_MODEL, type TftState } from './tft';
import { MODULE_MODELS, type ModuleState } from './modules';
import { USB_SERIAL_PIN, UsbSerial } from './modules/usb-serial';
import { noise } from './modules/noise';
import { LCD_BACKLIGHT, LCD_MODEL, LCD_V0, lcdReading, type LcdReading } from './lcd';

export { decodeBytes, encodeBytes };

/** Closed switch contacts, 10 mΩ. */
const G_CONTACT = 100;
/** LED series resistance. */
const G_LED = 1 / 12;
const MAX_PASSES = 400;
/** A CPU's bus log keeps about this many cycles; the oldest half goes when it's full. */
const BUS_LOG_MAX = 8192;
/** Current at which an LED looks fully bright, and where it would start to burn out. */
const LED_FULL = 0.012;
const LED_LIMIT = 0.045;
/** Logic inputs switch this far either side of their threshold, so a slow edge can't chatter. */
const HYSTERESIS = 0.02;
/** Halfway between high and low for a chip's inputs, volts above its ground: the same for all of them. */
const middleOf = (chip: ChipRun): number => (chip.model.schmitt ? NaN : chip.fam.threshold(chip.vcc));
/** Volts above the chip's ground at which an input reading `chip.levels[pin]` flips; `middle` as `middleOf` has it. */
function switchPoint(chip: ChipRun, pin: number, middle: number): number {
  const { schmitt } = chip.model;
  if (schmitt) return (chip.levels[pin] ? schmitt.fall : schmitt.rise) * (schmitt.ofSupply ? chip.vcc : 1);
  return middle + (chip.levels[pin] ? -HYSTERESIS : HYSTERESIS);
}
/** How far a net has to move, volts, to count as having gone high or low (see `noteLevel`). */
const EDGE_SWING = 1;
/** Less than this between a chip's supply pins is no supply at all, volts. */
const NO_SUPPLY = 0.3;
/**
 * What every small-signal transistor here is made of: junctions conducting from 0.65 V (base–emitter) and
 * 0.58 V (base–collector), which leaves about 0.07 V across a saturated one. That's for one that's only switched:
 * where its real curve is gone by, its saturation current and gains say all of it.
 */
const TRANSISTOR_JUNCTIONS = { emitter: { vf: 0.65, ohms: 50 }, collector: { vf: 0.58, ohms: 5 } };

/** More than this into a base is one with no resistor to hold it back, amps: nothing here needs a tenth of it. */
const BASE_LIMIT = 0.2;

/** Whether a push button's contacts chatter as they meet and part, as a real one's do; otherwise it's a clean switch. */
export const bounces = (part: PartDoc): boolean => PARTS[part.def]?.kind === 'button' && !!((part.state ?? 0) & 1);

/** When a button's contacts change after it's pressed or let go at `at`, ending up `down`: over a millisecond or few. */
function chatterTimes(id: Id, at: number, down: boolean): number[] {
  const seed = [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) | 0, Math.round(at * 1e6) | 0);
  const some = (k: number): number => Math.max(0, Math.min(1, 0.5 + noise(seed, k) / 5));
  const edges: number[] = [];
  // They meet at once and part again, or the other way about: the first change is now, so an even number follow.
  const times = 2 * (2 + Math.floor(some(0) * 4));
  let t = at;
  for (let k = 0; k < times; k++)
    edges.push((t += (k % 2 === (down ? 1 : 0) ? 40 : 90) * 1e-6 * (1 + 6 * some(k + 1))));
  return edges;
}

/** Adds a transistor; returns its index in the network. */
function addTransistor(net: Network, def: TransistorDef, nets: readonly number[]): number {
  const [emitter, base, collector] = ebc(def, nets);
  return net.addTransistor(collector, base, emitter, {
    ...TRANSISTOR_JUNCTIONS,
    pnp: def.pnp,
    betaF: def.beta,
    betaR: def.betaR,
    is: def.is,
  });
}

/**
 * Adds a part made only of resistance, contacts and diodes: everything but chips, capacitors,
 * transistors and power. `light` hears of each diode that glows (an LED, a segment, a bar).
 * False if the part isn't one of those.
 */
function addPassive(
  net: Network,
  part: PartDoc,
  def: PartDef,
  nets: readonly number[],
  pressed: ReadonlySet<Id>,
  light: (diode: number, segment: number) => void = () => {},
): boolean {
  switch (def.kind) {
    case 'resistor':
      net.addBranch(nets[0], nets[1], 1 / (part.value ?? 470));
      return true;
    case 'inductor':
      // Only for a meter, which sees the wire it's wound of.
      net.addBranch(nets[0], nets[1], 1 / windingOhms(part.value ?? 10e-3));
      return true;
    case 'led':
      light(net.addDiode(nets[0], nets[1], LED_VF[def.color], G_LED), -1);
      return true;
    case 'diode':
      net.addDiode(nets[0], nets[1], def.vf, 1 / def.ohms, def.curve && { ...def.curve, volts: 0 });
      if (def.zener) net.addDiode(nets[1], nets[0], def.zener, 1 / ZENER_OHMS);
      return true;
    case 'pot': {
      const ohms = part.value ?? 1e6;
      const at = (part.state ?? 500) / 1000;
      net.addBranch(nets[0], nets[1], 1 / (ohms * Math.max(at, POT_END)));
      net.addBranch(nets[1], nets[2], 1 / (ohms * Math.max(1 - at, POT_END)));
      return true;
    }
    case 'slide':
      net.addBranch(nets[1], (part.state ?? 0) & 1 ? nets[2] : nets[0], G_CONTACT);
      return true;
    case 'pushswitch': {
      const pushed = ((part.state ?? 0) & 1) === 1;
      net.addBranch(nets[1], pushed ? nets[2] : nets[0], G_CONTACT);
      net.addBranch(nets[4], pushed ? nets[3] : nets[5], G_CONTACT);
      return true;
    }
    case 'button': {
      const [[a, b], [c, d]] = buttonPairs(part.pins);
      net.addBranch(nets[a], nets[b], G_CONTACT);
      net.addBranch(nets[c], nets[d], G_CONTACT);
      if (pressed.has(part.id) && !bounces(part)) net.addBranch(nets[a], nets[c], G_CONTACT);
      return true;
    }
    case 'dipswitch':
      for (let s = 0; s < def.positions; s++) {
        if (((part.state ?? 0) >> s) & 1) net.addBranch(nets[s], nets[2 * def.positions - 1 - s], G_CONTACT);
      }
      return true;
    case 'display': {
      // The two common pins are joined inside; each segment is an LED to (or from) them.
      const common = nets[2];
      net.addBranch(nets[2], nets[7], G_CONTACT);
      SEGMENT_PINS.forEach((pin, s) => {
        const seg = nets[pin - 1];
        light(
          def.common === 'cathode'
            ? net.addDiode(seg, common, LED_VF[def.color], G_LED)
            : net.addDiode(common, seg, LED_VF[def.color], G_LED),
          s,
        );
      });
      return true;
    }
    case 'bargraph':
      // Pins 1–10 are the anodes; each bar's cathode is straight across, pin 20 down to 11.
      for (let s = 0; s < def.segments; s++)
        light(net.addDiode(nets[s], nets[2 * def.segments - 1 - s], LED_VF[def.color], G_LED), s);
      return true;
    case 'network':
      for (let k = 1; k < def.pins; k++) net.addBranch(nets[0], nets[k], 1 / (part.value ?? 1000));
      return true;
    case 'module': {
      // Only for a meter measuring with the power off: what a part with no supply of its own is between its pins.
      const model = MODULE_MODELS[def.id];
      if (!model?.passive || model.powers) return false;
      for (const { anode, cathode, vf, ohms } of [...(model.leds ?? []), ...(model.diodes ?? [])])
        net.addDiode(nets[anode - 1], nets[cathode - 1], vf, 1 / ohms);
      const oneWay = new Set(model.oneWay);
      const joins = (model.joins ?? []).map(([a, b], k) =>
        oneWay.has(k) ? net.addValve(nets[a - 1], nets[b - 1]) : net.addBranch(nets[a - 1], nets[b - 1], 0),
      );
      const none = (): void => {};
      model.eval(
        {
          vcc: 0,
          now: 0,
          part,
          get: () => 0,
          rose: () => false,
          fell: () => false,
          volts: () => 0,
          steady: () => 0,
          set: none,
          wrote: none,
          join: (k, g, v = 0) => (oneWay.has(k) ? net.setValve(joins[k], g, v) : net.setBranch(joins[k], g, v)),
          amps: () => 0,
          pressed: (control) => pressed.has(`${part.id}:${control}`),
        },
        { q: 0, latch: 0, addr: 0, ...model.init?.() },
      );
      return true;
    }
    default:
      return false;
  }
}

/**
 * What a meter on resistance, diode test or continuity sees across its leads: the volts from V to
 * COM with the meter driving V from `volts` through `ohms` and nothing else powered. Chips and
 * power are left out (unpowered, their pins hardly conduct), capacitors are open (charged up),
 * and a meter's own current jacks keep their shunts. A real meter reads nonsense on a live
 * circuit; this reads as if the power were off. `volts` itself if the leads aren't joined.
 */
export function ohmmeterVolts(
  doc: CircuitDoc,
  conn: Connectivity,
  meterId: Id,
  source: { volts: number; ohms: number },
  pressed: ReadonlySet<Id> = new Set(),
): number {
  const index = new Map<number, number>();
  const netOf = (ref: HoleRef): number => {
    const root = conn.netOf(ref);
    if (root < 0) return -1;
    let i = index.get(root);
    if (i === undefined) index.set(root, (i = index.size));
    return i;
  };
  const v = netOf({ board: meterId, hole: 'V' });
  const com = netOf({ board: meterId, hole: 'COM' });
  if (
    v < 0 ||
    com < 0 ||
    conn.members({ board: meterId, hole: 'V' }).length < 2 ||
    conn.members({ board: meterId, hole: 'COM' }).length < 2
  )
    return source.volts;
  if (v === com) return 0;
  const partNets = doc.parts.map((p) => p.pins.map(netOf));
  // The meter's own source is one more net, held at its test voltage.
  const src = index.size;
  const count = src + 1;
  const net = new Network(
    count,
    new Map([
      [com, 0],
      [src, source.volts],
    ]),
  );
  net.addBranch(src, v, 1 / source.ohms);
  doc.parts.forEach((part, k) => {
    const def = PARTS[part.def];
    const nets = partNets[k];
    if (!def || nets.some((n) => n < 0)) return;
    if (def.kind === 'transistor') addTransistor(net, def, nets);
    else addPassive(net, part, def, nets, pressed);
  });
  for (const meter of doc.meters ?? []) {
    const c = netOf({ board: meter.id, hole: 'COM' });
    const across = netOf({ board: meter.id, hole: 'V' });
    // Another meter there is one more thing to measure.
    if (meter.id !== meterId && c >= 0 && across >= 0 && across !== c && c < src && across < src)
      net.addLoad(across, c, 1 / METER_OHMS);
    for (const [hole, ohms] of [
      ['mA', SHUNT_MA],
      ['A', SHUNT_A],
    ] as const) {
      const n = netOf({ board: meter.id, hole });
      if (c >= 0 && n >= 0 && n !== c && n < src && c < src) net.addBranch(n, c, 1 / ohms);
    }
  }
  net.compile(0);
  net.solveDirty(0, () => {});
  const out = net.volts[v];
  return Number.isFinite(out) ? out : source.volts;
}
/** A potentiometer's track never quite reaches zero ohms at its ends. */
const POT_END = 0.002;
/**
 * How many times what it's sold for a resistor burns out at. It stands twice that well enough that people rarely
 * notice, so it isn't said before.
 */
const RESISTOR_STANDS = 2;
/** What a small coil's wire stands, watts. */
const COIL_WATTS = 0.5;
/**
 * What there is across a coil besides: the little its turns and its core leak, as one resistance. It's all that's in
 * the way of the current when a switch opens, so it says how high the voltage goes. A real one is held back about as
 * much by the capacitance between its turns, some 20 pF.
 */
const looseOhms = (henries: number): number => Math.sqrt(henries / 20e-12);
/** More than this from a coil whose current is cut off hurts what's round it, volts. */
const KICK_VOLTS = 60;
const kick = (volts: number): string => Number(volts.toPrecision(2)).toLocaleString('en-US');
/** The most a USB port and a power module give out, amps. */
const RAIL_AMPS = { usb: 0.5, module: 0.7 };
/**
 * What ties a battery's circuit to the 0 V of another that it only shares a wire with, or that an open switch parts
 * it from: next to nothing, so that it has voltages of its own and no current comes round this way.
 */
const G_LOOSE = 1e-9;
/** Something that's due later than this, seconds, doesn't keep the desk busy till then: a battery running down. */
const SOON = 1;
/** A motor starting or a capacitor filling takes more for a moment: it counts once it has lasted this long, seconds. */
const OVERLOAD_AFTER = 0.3;
/** A Zener diode's resistance once it gives way, ohms. */
const ZENER_OHMS = 7;
/** A chip's link between two pins is kept in step this finely: smaller changes, as a share of it, are let be. */
const JOIN_CLOSE = 1e-3;
/** Electrolytic capacitors complain past this much reverse voltage. */
const REVERSE_LIMIT = 1;
/** Supply voltage past which each family is damaged (absolute maximum ratings). */
const MAX_VCC: Record<Family, number> = {
  LS: 7,
  HC: 7,
  CMOS: 6.25,
  NE555: 18,
  AVR: 6,
  C02: 7,
  RP2040: 3.63,
  ESP32: 3.6,
  CD4000: 20,
  CD4511: 20,
  ANALOG: 32,
};
/**
 * Current one output pin can take before it's damaged (absolute maximum ratings). 74LS, the memories and
 * the 65C02 give no figure, so they get 100 mA, the top of a 74LS's short-circuit current: an LED straight
 * on one of their outputs is fine, as people often wire them. A CD4000's hold their own current, but past this it's
 * from 10 V or more, and far more heat than the 100 mW it says they stand.
 */
const MAX_OUT_AMPS: Record<Family, number> = {
  LS: 0.1,
  HC: 0.025,
  CMOS: 0.1,
  NE555: 0.2,
  AVR: 0.04,
  C02: 0.1,
  RP2040: 0.05,
  ESP32: 0.04,
  CD4000: 0.025,
  CD4511: 0.025,
  // They hold their current themselves.
  ANALOG: Infinity,
};
/** What a chip draws from its supply just being powered, amps. */
const IDLE_AMPS: Record<Family, number> = {
  LS: 0.008,
  HC: 0.00005,
  CMOS: 0.03,
  NE555: 0.003,
  AVR: 0.02,
  C02: 0.004,
  RP2040: 0.025,
  ESP32: 0.05,
  CD4000: 1e-6,
  CD4511: 1e-6,
  ANALOG: 0.001,
};
const idleAmps = (model: ChipModel): number => model.idle ?? IDLE_AMPS[model.family];
/** More events than this within a microsecond of circuit time means it's switching too fast to follow. */
const ZENO_EVENTS = 20000;
const noop = (): void => {};
const NOTHING = new Float64Array(0);
/** How close (as a fraction of the limit) a bench supply holds its current before it counts as at the limit. */
const CC_TOLERANCE = 0.002;
/**
 * A bench supply that has a coil on it: its own resistance, what it takes back without its voltage rising, and the diode
 * across it that a real one has, which a coil's current goes round by when the supply won't give as much.
 */
const [SUPPLY_OHMS, SUPPLY_TAKES] = [1e-3, 1000];
const SUPPLY_DIODE = { vf: 0.7, ohms: 0.02 } as const;
/** While a supply holds its current, how soon it looks again (seconds), and the longest it waits once steady. */
const CC_RECHECK = 1e-4;
const CC_RECHECK_MAX = 0.05;

/**
 * What goes on at some legs just now: puts the amps each gives the holes it's in on to `into`, or takes off what it
 * draws from them, by the number of the place it's in.
 */
export type Legs = (into: Float64Array) => void;

/** `amps` drawn at one place and given back at another; a place that's -1 isn't counted. */
const flows =
  (from: number, to: number, amps: () => number): Legs =>
  (into) => {
    const i = amps();
    if (from >= 0) into[from] -= i;
    if (to >= 0) into[to] += i;
  };

export interface LedReading {
  current: number;
  brightness: number;
  overCurrent: boolean;
}

export interface ChipReading {
  powered: boolean;
  problems: string[];
}

export interface Problem {
  partId?: Id;
  message: string;
  /**
   * Set for a problem that stays listed once seen (most harm the part): how bad it is (amps, volts), or 0
   * when there's no measure. It stays at its worst until the circuit changes or the power goes off, even
   * if it only happens while a blinking output is high.
   */
  keep?: number;
  /** Nothing is wrong with a part: it's why the circuit does nothing, and what to do about it (see check.ts). */
  hint?: true;
  /** The wire it's about, if it's about one. */
  wireId?: Id;
}

/** Whether a problem is one that harms a part or holds the whole supply down, rather than something left to do. */
export const harms = (p: Problem, live: boolean): boolean =>
  !p.hint && (p.keep !== undefined || (!live && p.partId !== undefined));

export interface SupplyReading {
  volts: number;
  amps: number;
  /** Holding its current at the limit, with the voltage lowered to do it (constant current). */
  cc: boolean;
}

interface SupplyRun {
  doc: SupplyDoc;
  plus: number;
  minus: number;
  volts: number;
  /** Which of its terminals nothing else holds, so it can move to keep to the current limit; null for neither. */
  free: 'plus' | 'minus' | null;
  /** With a coil on it, what gives its voltage in the network (see `giveFreely`); -1 for one that's simply held at it. */
  amp: number;
  shorted: boolean;
}

/** What to say when a source is wired so it's held at two voltages at once. */
function shortOf(source: Source, doc: CircuitDoc): string {
  if (source.kind === 'serial') return 'Short circuit on the VCC or GND pin. Power cut.';
  const board = isBoard(source.kind) && BOARDS[source.kind];
  if (board) return `Short circuit on the ${pinOf(board, board.v5)}, ${pinOf(board, board.v3)} or GND pin. Power cut.`;
  if (source.kind === 'supply') return 'Short circuit: + is wired to another supply. Power cut.';
  const state = doc.parts.find((p) => p.id === source.id)?.state;
  const [a, b] = ([0, 1] as const).map((side) => powerSideVolts(state, side));
  return a !== null && b !== null && a !== b
    ? 'Short circuit: + is wired to −, or the 5 V side to the 3.3 V side. Power cut.'
    : 'Short circuit: + is wired to −. Power cut.';
}

/** Amps into a transistor's base and collector (out of them for a PNP). */
export interface TransistorReading {
  base: number;
  collector: number;
  overCurrent: boolean;
}

/** A microcontroller board: its serial output and its little lights. */
export interface McuReading {
  serial: string;
  /** How far its sketch is through its job, 0–1, if it has one. */
  progress?: number;
  /** The L LED (pin 13), and the TX and RX ones; a Pico's LED (GP25). */
  led: boolean;
  tx: boolean;
  rx: boolean;
  /** The last error its program reported, at a line of its code. */
  error?: { line: number; text: string } | null;
  /** Why it isn't running, or ''. */
  fault?: string;
  /** Header pins its program reads with nothing holding them high or low. */
  unheld?: readonly number[];
  /** A Nano's header pins that are inputs with their pull-up on. */
  pulled?: readonly number[];
  /** A Pico on its own thread: how fast its processor goes, and its time against the circuit's; 1 is all of it. */
  keepsUp?: { cpu: number; pace: number };
}

export interface SimResult {
  /** At least one power module is switched on (and not shorted). */
  live: boolean;
  /** Circuit time, seconds. */
  time: number;
  /** Voltage of the net a hole belongs to: null if nothing electrical is there, NaN if floating. */
  volts(ref: HoleRef): number | null;
  leds: Map<Id, LedReading>;
  /** Seven-segment displays: segments a–g, then the decimal point. Bar graphs: bar 1 first. */
  segments: Map<Id, LedReading[]>;
  chips: Map<Id, ChipReading>;
  /** Voltage across each capacitor, first leg minus second (+ minus − on an electrolytic). */
  capacitors: Map<Id, number>;
  /** Current through each inductor, amps from its first leg to its second. */
  inductors: Map<Id, number>;
  transistors: Map<Id, TransistorReading>;
  /** Bench supplies with something wired to them. */
  supplies: Map<Id, SupplyReading>;
  /** Arduino Nanos, running or as they were left when the simulation stopped. */
  mcus: Map<Id, McuReading>;
  /** Character LCDs whose controller is powered: what's on the screen. Their backlights are in `segments`. */
  lcds: Map<Id, LcdReading>;
  /** TFT screens whose controller is powered. Their backlights are in `segments`. */
  tfts: Map<Id, TftState>;
  /** I2S amplifiers that are powered, and what they've played. */
  amps: Map<Id, AmpState>;
  /** Modules that are powered: what each one's model keeps (sim/modules/). */
  modules: Map<Id, object>;
  problems: Problem[];
  settled: boolean;
  /** Something's wrong that only counts once it has lasted: worth reading again soon, even if nothing changes. */
  waits: boolean;
}

/** The TFT's backlight: white LEDs behind a small resistor on the module. */
const TFT_BACKLIGHT = { vf: 2.8, ohms: 33 } as const;

export interface Budget {
  /** performance.now() time to stop by. */
  deadline?: number;
  maxEvents?: number;
  /** Checked after each moment something switches: true stops the circuit right there. */
  stop?: () => boolean;
}

/** A chip while the circuit runs; it is also what the chip model reads its pins through. */
class ChipRun implements ChipIO {
  powered = false;
  state: ChipState | null = null;
  dirty = false;
  vcc = 0;
  gnd = 0;
  /** Per pin: 0 or 1 when driving, -1 when letting go. */
  readonly drives: Int8Array;
  readonly levels: Uint8Array;
  readonly prev: Uint8Array;
  readonly slots: Int32Array;
  readonly isInput: Uint8Array;
  readonly pullups: Uint8Array;
  readonly pulldowns: Uint8Array;
  readonly bias: ({ volts: (vcc: number) => number; g: number } | undefined)[] = [];
  /** The network's branch for each of its model's `joins` (a diode for a one-way one), or -1 where a pin isn't in anything. */
  private readonly joins: number[];
  /** What each of them was last set to. */
  private readonly joined: [siemens: number, volts: number][] = [];
  private readonly oneWay: ReadonlySet<number>;
  /** Its amplifiers in the network, and the slots that give each one's inputs their trickle. */
  private readonly amplifiers: { index: number; bias: number[] }[];
  links: BusLink[] = [];
  i2c: I2cBus[] = [];
  handed = false;
  machine: Computer | undefined;
  unheard = false;

  constructor(
    readonly part: PartDoc,
    readonly model: ChipModel,
    readonly fam: FamilyTraits,
    /** Net per pin number (index 0 unused). */
    readonly nets: Int32Array,
    private readonly network: Network,
    private readonly onWrite: (id: Id) => void,
    private readonly clock: () => number,
    /** Part pins on each net. */
    private readonly users: Int32Array,
    private readonly watched: ReadonlySet<number>,
    private readonly next: (chip: ChipRun) => number,
    private readonly answering: (chip: ChipRun, pin: number) => boolean,
    private readonly held: (control: string) => boolean,
    readonly clockOf: (pin: number, other?: number) => Clock | undefined,
  ) {
    this.oneWay = new Set(model.oneWay);
    this.joins = (model.joins ?? []).map(([a, b], k) =>
      nets[a] < 0 || nets[b] < 0
        ? -1
        : this.oneWay.has(k)
          ? network.addValve(nets[a], nets[b])
          : network.addBranch(nets[a], nets[b], 0),
    );
    for (const k of model.counts ?? []) if (this.joins[k] >= 0) network.tally(this.joins[k]);
    const spec = model.amplifiers;
    this.amplifiers = (spec?.units ?? []).map((unit) => {
      const { plus, minus, out, gain, ohms, bandwidth, slew } = { ...spec!, ...unit };
      return {
        index: network.addAmp(nets[plus], nets[minus], nets[out], gain, 1 / ohms, { bandwidth, slew }),
        bias: [nets[plus], nets[minus]].map((n) => network.addSlot(n)),
      };
    });
    const size = nets.length;
    this.drives = new Int8Array(size).fill(-1);
    this.levels = new Uint8Array(size);
    this.prev = new Uint8Array(size);
    this.slots = new Int32Array(size).fill(-1);
    this.isInput = new Uint8Array(size);
    this.pullups = new Uint8Array(size);
    this.pulldowns = new Uint8Array(size);
    for (const p of model.inputs) this.isInput[p] = 1;
    for (const b of model.bias ?? []) this.bias[b.pin] = b;
    for (let pin = 1; pin < size; pin++) {
      const pulls = this.isInput[pin] || (!spec && model.outputs.includes(pin)) || this.bias[pin];
      if (pulls && nets[pin] >= 0) this.slots[pin] = network.addSlot(nets[pin]);
    }
  }

  get now(): number {
    return this.clock();
  }

  get(pin: number): Bit {
    return this.levels[pin] as Bit;
  }

  rose(pin: number): boolean {
    return this.prev[pin] === 0 && this.levels[pin] === 1;
  }

  fell(pin: number): boolean {
    return this.prev[pin] === 1 && this.levels[pin] === 0;
  }

  volts(pin: number): number {
    const n = this.nets[pin];
    return n < 0 ? NaN : this.network.volts[n] - this.gnd;
  }

  steady(pin: number): number {
    const n = this.nets[pin];
    return n < 0 ? NaN : this.network.steady[n] - this.gnd;
  }

  rate(pin: number): number {
    const n = this.nets[pin];
    return n < 0 ? 0 : this.network.rateAt(n, this.now);
  }

  set(pin: number, value: Drive): void {
    this.drives[pin] = value === null ? -1 : value;
  }

  pull(pin: number, enabled: boolean): void {
    this.pullups[pin] = enabled ? 1 : 0;
  }

  pullDown(pin: number, enabled: boolean): void {
    this.pulldowns[pin] = enabled ? 1 : 0;
  }

  horizon(): number {
    return this.next(this);
  }

  answers(pin: number): boolean {
    return this.answering(this, pin);
  }

  connected(pin: number, parts?: 'parts'): boolean {
    const n = this.nets[pin];
    return n >= 0 && (this.users[n] > 1 || (!parts && this.watched.has(n)));
  }

  join(k: number, siemens: number, volts = 0): void {
    if (this.joins[k] < 0) return;
    // As good as there already: let be, so a part that follows a curve settles.
    const was = this.joined[k];
    if (was && Math.abs(siemens - was[0]) <= JOIN_CLOSE * was[0]) {
      if (siemens === 0 || Math.abs(volts - was[1]) <= JOIN_CLOSE * Math.max(0.1, Math.abs(volts))) return;
    }
    this.joined[k] = [siemens, volts];
    if (this.oneWay.has(k)) this.network.setValve(this.joins[k], siemens, volts);
    else this.network.setBranch(this.joins[k], siemens, volts);
  }

  amps(k: number): number {
    if (this.joins[k] < 0) return 0;
    return this.oneWay.has(k) ? this.network.diodeCurrent(this.joins[k]) : this.network.branchCurrent(this.joins[k]);
  }

  carried(k: number): number {
    return this.network.chargeThrough(this.joins[k]);
  }

  swing(k: number, over?: boolean): { low: number; high: number } {
    return this.network.swing(this.joins[k], over);
  }

  gives(k: number): number {
    return this.network.ampCurrent(this.amplifiers[k].index, this.network.steady);
  }

  /** Gives its amplifiers their supply as it is now, or none. */
  feed(on: boolean): void {
    const spec = this.model.amplifiers;
    if (!spec) return;
    const { gnd, vcc } = this;
    for (const [k, { index, bias }] of this.amplifiers.entries()) {
      const { high, low, mid, source, sink } = (spec.units[k].limits ?? spec.limits)(vcc);
      this.network.setAmp(index, on ? { high: gnd + high, low: gnd + low, mid: gnd + mid, source, sink } : null);
      for (const slot of bias) this.network.setSlot(slot, on ? spec.bias / vcc : 0, gnd + vcc);
    }
  }

  /** What each of its amplifiers is doing; or puts them back to doing `does`. */
  amplifiersDo(does?: readonly number[]): number[] {
    if (does) this.amplifiers.forEach(({ index }, k) => this.network.putAmp(index, does[k]));
    return this.amplifiers.map(({ index }) => this.network.ampDoes(index));
  }

  /** What its amplifiers' outputs give, amps in all, which comes from its + supply; or with `way` −1, what they take. */
  given(settled: boolean, way: 1 | -1 = 1): number {
    const volts = settled ? this.network.steady : this.network.volts;
    return this.amplifiers.reduce(
      (sum, { index }) => sum + Math.max(0, way * this.network.ampCurrent(index, volts)),
      0,
    );
  }

  pressed(control: string): boolean {
    return this.held(control);
  }

  /** Its first diode in the network, the ones its model lists following on from there. */
  firstDiode = 0;

  /**
   * What its pins give and draw, `at` saying where each is (-1 for none). What its outputs give comes in at its supply
   * and what they take goes out at its ground, with what it uses itself. `draw`: the branch that stands for all it
   * takes, where it's on a supply that nothing holds.
   */
  *legs(at: (pin: number) => number, draw: number): Generator<Legs> {
    const { model, network: net } = this;
    for (const [k, [a, b]] of (model.joins ?? []).entries()) yield flows(at(a), at(b), () => this.amps(k));
    for (const [k, { anode, cathode }] of [...(model.diodes ?? []), ...(model.leds ?? [])].entries())
      yield flows(at(anode), at(cathode), () => net.diodeCurrent(this.firstDiode + k));
    if (model.passive) return;
    const slots = [...this.slots].flatMap((slot, pin) => (slot < 0 ? [] : [{ slot, to: at(pin) }]));
    const outs = this.amplifiers.map(({ index }, k) => ({ index, to: at(model.amplifiers!.units[k].out) }));
    for (const [k, { bias }] of this.amplifiers.entries()) {
      const { plus, minus } = model.amplifiers!.units[k];
      slots.push({ slot: bias[0], to: at(plus) }, { slot: bias[1], to: at(minus) });
    }
    const [vcc, gnd] = [at(model.vcc), at(model.gnd)];
    yield (into) => {
      if (!this.powered) return;
      let [given, taken] = [0, 0];
      const goes = (i: number, to: number): void => {
        if (to >= 0) into[to] += i;
        if (i > 0) given += i;
        else taken -= i;
      };
      for (const { slot, to } of slots) goes(net.slotCurrent(slot), to);
      for (const { index, to } of outs) goes(net.ampCurrent(index), to);
      const own = draw < 0 ? idleAmps(model) : Math.max(0, net.branchCurrent(draw) - given);
      if (vcc >= 0) into[vcc] -= given + own;
      if (gnd >= 0) into[gnd] += taken + own;
    };
  }

  wrote(): void {
    this.onWrite(this.part.id);
  }
}

interface Remembered {
  /** What kind of chip it was: another kind with the same id (a different circuit, put on a desk that's on) starts afresh. */
  model: ChipModel;
  state: ChipState;
  drives: Int8Array;
  levels: Uint8Array;
  prev: Uint8Array;
  pullups: Uint8Array;
  pulldowns: Uint8Array;
  amplifiers: number[];
}

/** Something that lights up: an LED, or one segment of a display. */
interface Light {
  id: Id;
  diode: number;
  /** Segment of a display (a–g, dp), or -1 for an LED. */
  segment: number;
}

/** Where a part keeps what its memory holds with the power off. */
/** How a part that's a chip behaves: a DIP's, or an Arduino's, which is a board with a chip on it. */
/** Boards and modules with a chip on them, by kind. */
const BOARD_MODELS: Partial<Record<PartDef['kind'], ChipModel>> = {
  nano: NANO_MODEL,
  uno: UNO_MODEL,
  pico: PICO_MODEL,
  esp32: ESP32_MODEL,
  tft: TFT_MODEL,
  amp: AMP_MODEL,
};
const modelOf = (part: PartDoc): ChipModel | undefined => {
  const kind = PARTS[part.def]?.kind;
  return (kind && BOARD_MODELS[kind]) || CHIP_MODELS[part.def] || MODULE_MODELS[part.def];
};

export const memoryField = (part: PartDoc): 'data' | 'eeprom' => (modelOf(part)?.eeprom ? 'eeprom' : 'data');

/**
 * Everything in a document the simulator reads, as text: while that stays the same, an edit is nothing to a
 * running circuit. Left out is what's only for people: names, notes, probes, wires' colours and bends, where
 * things stand on the desk, how big an LED is, a meter's dial, and code that hasn't been written to its chip.
 */
export function electricalKey(doc: CircuitDoc): string {
  return JSON.stringify([
    doc.boards.map((b) => [b.id, b.type]),
    doc.wires.map((w) => [w.a.board, w.a.hole, w.b.board, w.b.hole]),
    doc.parts.map(({ source, firmwareName, value, ...part }) =>
      PARTS[part.def]?.kind === 'led' ? part : { ...part, value },
    ),
    (doc.supplies ?? []).map((s) => [s.id, s.volts, s.limit, !!s.off]),
    (doc.meters ?? []).map((m) => m.id),
    (doc.scopes ?? []).map((s) => [s.id, s.channels]),
    (doc.generators ?? []).map((g) => [
      ...[g.id, g.wave, g.hz, g.volts, g.offset, !!g.off],
      ...(isSound(g.wave) ? [g.speed, g.wave === 'file' && soundKey(g.sound)] : []),
    ]),
  ]);
}

export class Simulator {
  /** Circuit time, seconds. */
  time = 0;

  private net: Network | null = null;
  private conn: Connectivity | null = null;
  private netIndex = new Map<number, number>();
  private fixed = new Map<number, number>();
  /** Those nets, and the ones batteries feed, with about what they're at: what counts as a supply to the parts on it. */
  private rails = new Map<number, number>();
  private live = false;
  private chips: ChipRun[] = [];
  /** Chips that do things by themselves over time (microcontrollers). */
  private clocked: ChipRun[] = [];
  /** What each Nano last showed, kept after the power goes off like a serial monitor keeps its text. */
  private mcuLast = new Map<Id, McuReading>();
  /** Per net: chips with an input, VCC or GND there. */
  private readers: ChipRun[][] = [];
  /** Per net: chip pins whose thresholds are watched there. */
  private watched: { chip: ChipRun; pin: number }[][] = [];
  private dirty: ChipRun[] = [];
  private spare: ChipRun[] = [];
  /** Part pins on each net. */
  private users = new Int32Array(0);
  /**
   * Nets joined through parts that aren't chips, the rails apart: each net's group (see `answers`), and
   * the chip inputs in each group.
   */
  private group = new Int32Array(0);
  /** For each chip that runs ahead of the circuit, the others that do and can't hear or be heard by it. */
  private readonly strangers = new Map<ChipRun, ReadonlySet<ChipRun>>();
  private groupInputs = new Map<number, { chip: ChipRun; pin: number }[]>();
  private lights: Light[] = [];
  /** Which part a chip that's only something on it belongs to: a board's regulators. */
  private readonly boardOf = new Map<Id, Id>();
  /** Chips on a supply that nothing holds, and what each is down as taking from it, amps (see `load`). */
  private draws: { chip: ChipRun; branch: number; amps: number }[] = [];
  /** Buttons that bounce: whether each is down, and when its contacts have yet to change before they stay so. */
  private contacts = new Map<Id, { down: boolean; edges: number[]; branch: number }>();
  private caps: { id: Id; index: number; polarised: boolean }[] = [];
  /** Inductors: `ohms` in the wire, and `loose` in what else there is across it. */
  private coils: { id: Id; index: number; ohms: number; loose: number }[] = [];
  private transistors: { id: Id; def: TransistorDef; index: number }[] = [];
  private staticProblems: Problem[] = [];
  private resistors: { id: Id; a: number; b: number; ohms: number; watts: number }[] = [];
  private crystals: { a: number; b: number; hz: number }[] = [];
  /** Whether everything is to go by on its wires, for looking at it a moment at a time. */
  private close = false;
  /** Unos that run from VIN though their USB is in: here they're as good as unplugged. */
  private byVin: ReadonlySet<Id> = new Set();
  /** Power pins of boards that give only so much, and since when each has given more. */
  private feeds: { partId: Id; net: number; name: string; amps: number }[] = [];
  private overSince = new Map<number, number>();
  /** Since when each part has made more heat than it can get rid of. One switched on for a moment at a time isn't hot. */
  private hotSince = new Map<Id, number>();
  /** Problems to keep listed, seen since the last rebuild, by part and kind, each at its worst. */
  private kept = new Map<string, { problem: Problem; amount: number }>();
  /**
   * Bench supplies in use. Each holds its + at the set voltage until the circuit would draw more than
   * the limit, then lowers it to hold the current at the limit (`volts` is what it's giving now).
   * `shorted`: its leads are joined.
   */
  private supplies: SupplyRun[] = [];
  /** What gives it power, while it's on. */
  private sources: readonly Source[] = [];
  /** For each part, where the conductances and diodes it's made of start in the network. */
  private starts: (Network['counts'] | undefined)[] = [];
  /** The jacks of meters that let current through to COM, and the branch each does it by. */
  private jacks: { id: Id; hole: string; branch: number }[] = [];
  /** Signal generators in use: where each puts its wave, what its GND is at, and until when the wave goes on as it is. */
  private generators: { doc: GeneratorDoc; drive: number; ground: number; until: number }[] = [];
  /** When a supply holding its current looks again, and how long it waits between looks. */
  private ccWake = Infinity;
  private ccGap = CC_RECHECK;
  private oscillating = false;
  private tooFast = false;

  /** Chip state carried across edits while the power stays on, like a live breadboard. */
  private memory = new Map<Id, Remembered>();
  private capVolts = new Map<Id, number>();
  /** What each inductor passes, kept while the circuit is put together again: that can't stop at once. */
  private coilAmps = new Map<Id, number>();
  /** EEPROM contents, kept through power cycles, and the document text they were last in step with. */
  private nvram = new Map<Id, { bytes: Uint8Array; source: string | undefined }>();
  private written = new Set<Id>();

  /**
   * Per net, for showing pins that switch faster than the screen: its logic level as last seen (-1
   * none yet), how many times it has gone high, when it last did, and how long it has been high in
   * all (`highFrom`: since when, while it is). Counted from the last rebuild, which bumps `generation`.
   */
  private edgeLevel = new Int8Array(0);
  /** Nets that a chip says the edges of itself: see `noteTold`. */
  private told = new Uint8Array(0);
  /** And those whose edges are added so many at a time, what's on them having been handed over. */
  private tallied = new Uint8Array(0);
  /** The lowest it has been since it last went low, or the highest since it last went high. */
  private edgePeak = new Float64Array(0);
  private rises = new Float64Array(0);
  private lastRise = new Float64Array(0);
  private highFrom = new Float64Array(0);
  private highTotal = new Float64Array(0);
  generation = 0;

  /** Lights are shown averaged over each frame, so fast blinking reads as dimmer, like it does to the eye. */
  private windowStart = 0;
  private windowCharge = new Float64Array(0);
  private average: Float64Array | null = null;

  reset(): void {
    this.memory.clear();
    this.capVolts.clear();
    this.net = null;
  }

  /**
   * Rebuilds the circuit after a change and lets it settle, carrying on from where it was. `on` starts
   * or stops every power module at once; left out, each module's own switch (its state) decides.
   */
  update(doc: CircuitDoc, conn: Connectivity, pressed: ReadonlySet<Id> = new Set(), on?: boolean): void {
    const boards = this.chips.flatMap((c) => c.state?.board ?? []);
    this.build(doc, conn, pressed, on);
    for (const board of boards) if (!this.chips.some((c) => c.state?.board === board)) board.close();
  }

  private build(given: CircuitDoc, conn: Connectivity, pressed: ReadonlySet<Id>, on?: boolean): void {
    let doc = given;
    this.keepState();
    this.pressed = pressed;
    this.kept.clear();
    this.conn = conn;
    const netIndex = (this.netIndex = new Map());
    const netOf = (ref: HoleRef): number => {
      const root = conn.netOf(ref);
      if (root < 0) return -1;
      let i = netIndex.get(root);
      if (i === undefined) netIndex.set(root, (i = netIndex.size));
      return i;
    };
    const partNets = doc.parts.map((p) => p.pins.map(netOf));
    const users = (this.users = new Int32Array(netIndex.size + 1));
    doc.parts.forEach(({ def }, k) => {
      partNets[k].forEach((n, i) => {
        if (n >= 0 && !isPinAgain(def, i)) users[n]++;
      });
    });
    // A supply's, a meter's or a generator's lead counts too.
    for (const id of [...(doc.supplies ?? []), ...(doc.meters ?? []), ...(doc.generators ?? [])].map((x) => x.id))
      for (const hole of ['+', '-', 'COM', 'V', 'mA', 'A', 'OUT', 'GND']) {
        const n = netOf({ board: id, hole });
        if (n >= 0 && n < users.length) users[n]++;
      }

    const problems: Problem[] = [];
    const runs = (part: PartDoc): boolean =>
      PARTS[part.def]?.kind === 'power' ? !!(on ?? (part.state ?? 0) & 1) : on !== false;
    // A microcontroller's board is powered over USB whenever the simulation runs, and its pins power the rest.
    const powered = (): Source[] =>
      sourcesOf(doc, conn, runs).filter((s) => (s.kind !== 'supply' && s.kind !== 'generator') || on !== false);
    let sources = powered();
    const byVin = (this.byVin = offUsb(doc, conn, sources));
    if (byVin.size) {
      doc = { ...doc, parts: doc.parts.map((p) => (byVin.has(p.id) ? { ...p, unplugged: true } : p)) };
      sources = powered();
    }
    const levels = levelsOf(sources, doc, conn);
    const fixed = new Map([...levels.volts].map(([root, volts]) => [netIndex.get(root)!, volts]));
    this.rails = new Map([...levels.near].map(([root, volts]) => [netIndex.get(root)!, volts]));
    const before = this.supplies;
    this.supplies = [];
    this.generators = [];
    this.starts = [];
    this.jacks = [];
    this.sources = levels.clash ? [] : sources;
    if (levels.clash) {
      problems.push({ partId: levels.clash.id, message: shortOf(levels.clash, doc) });
      fixed.clear();
    } else {
      // How many sources' terminals are on each net: one by itself is free to move.
      const ends = new Map<number, number>();
      for (const s of sources)
        if (s.kind !== 'battery')
          for (const n of new Set(s.holds.map(({ at }) => netOf(at)))) ends.set(n, (ends.get(n) ?? 0) + 1);
      for (const supply of doc.supplies ?? []) {
        const source = sources.find((s) => s.id === supply.id);
        if (!source) continue;
        const [minus, plus] = [source.holds[0], source.holds[1] ?? source.holds[0]].map(({ at }) => netOf(at));
        const joined = plus === minus;
        this.supplies.push({
          doc: supply,
          plus,
          minus,
          volts: joined ? 0 : supply.volts,
          free: joined ? null : ends.get(plus) === 1 ? 'plus' : ends.get(minus) === 1 ? 'minus' : null,
          amp: -1,
          shorted: joined,
        });
      }
    }
    const live = !levels.clash && sources.length > 0;
    this.fixed = fixed;
    this.live = live;
    this.staticProblems = problems;
    this.oscillating = false;
    this.tooFast = false;
    this.chips = [];
    this.clocked = [];
    this.speakers = [];
    this.lights = [];
    this.caps = [];
    this.coils = [];
    this.transistors = [];
    this.resistors = [];
    this.crystals = [];
    this.feeds = [];
    this.draws = [];
    this.boardOf.clear();
    this.overSince.clear();
    this.hotSince.clear();
    for (const id of this.nvram.keys()) if (!doc.parts.some((p) => p.id === id)) this.nvram.delete(id);

    if (!live) {
      // Without power every chip forgets, and capacitors drain away.
      this.net = null;
      this.memory.clear();
      this.capVolts.clear();
      this.coilAmps.clear();
      this.resetWindow();
      this.resetEdges(0);
      return;
    }

    let inside = netIndex.size;
    // What's in an Uno's barrel jack is a net of its own, behind the diode there.
    const jacks = new Map<Id, number>();
    doc.parts.forEach((part, k) => {
      if (!part.jack || !sources.some((s) => s.id === part.id)) return;
      const ground = fixed.get(partNets[k][UNO_MODEL.gnd - 1]) ?? 0;
      jacks.set(part.id, inside);
      fixed.set(inside++, ground + part.jack);
    });
    // Each inductor has one inside it, between its winding and that wire's resistance, and a few chips have some.
    const insides = (model: ChipModel): number[] => Array.from({ length: model.within ?? 0 }, () => inside++);
    const count = doc.parts.reduce(
      (sum, p) => sum + (PARTS[p.def]?.kind === 'inductor' ? 1 : (modelOf(p)?.within ?? 0)),
      inside,
    );
    const net = (this.net = new Network(count, fixed));
    for (const root of levels.loose) net.setSlot(net.addSlot(netIndex.get(root)!, true), G_LOOSE, 0);
    for (const g of doc.generators ?? []) {
      const at = netOf({ board: g.id, hole: 'OUT' });
      // On something that's held where it is, it can't move it.
      if (fixed.has(at) || !sources.some((s) => s.id === g.id)) continue;
      const ground = fixed.get(netOf({ board: g.id, hole: 'GND' })) ?? 0;
      const { wave, until } = waveOf(g, ground, this.time);
      this.generators.push({ doc: g, ground, until, drive: net.addDrive(at, 1 / GENERATOR_OHMS, wave) });
    }
    // A supply that was holding its current goes on from the voltage it had got down to: its circuit isn't
    // given the full voltage again for a moment by an edit.
    for (const s of this.supplies) {
      const was = before.find((x) => x.doc.id === s.doc.id && !x.shorted)?.volts ?? Infinity;
      if (!s.free || !(was < s.volts)) continue;
      this.giveVolts(s, was);
    }
    const contacts: typeof this.contacts = new Map();
    this.resetEdges(count);
    this.readers = Array.from({ length: count }, () => []);
    this.watched = Array.from({ length: count }, () => []);
    doc.parts.forEach((part, k) => {
      const def = PARTS[part.def];
      const nets = partNets[k];
      if (!def || nets.some((n) => n < 0)) return;
      this.starts[k] = net.counts;
      const feed = (pin: number, name: string, amps: number): void =>
        void this.feeds.push({ partId: part.id, net: nets[pin - 1], name, amps });
      switch (def.kind) {
        case 'resistor':
          this.resistors.push({ id: part.id, a: nets[0], b: nets[1], ohms: part.value ?? 470, watts: def.watts });
          addPassive(net, part, def, nets, pressed);
          break;
        case 'power':
          for (const side of [0, 1] as const)
            if (powerSideVolts(part.state, side) !== null) feed(side * 2 + 1, 'the power module', RAIL_AMPS.module);
          break;
        case 'transistor':
          this.transistors.push({ id: part.id, def, index: addTransistor(net, def, nets) });
          break;
        case 'capacitor':
          this.caps.push({
            id: part.id,
            index: net.addCapacitor(nets[0], nets[1], part.value ?? 1e-6, this.capVolts.get(part.id) ?? 0),
            polarised: def.style === 'electrolytic',
          });
          break;
        case 'inductor': {
          const henries = part.value ?? 10e-3;
          const [a, b, within] = [nets[0], nets[1], inside++];
          const ohms = windingOhms(henries);
          const index = net.addCoil(a, within, henries, this.coilAmps.get(part.id) ?? 0);
          net.addBranch(within, b, 1 / ohms);
          net.addBranch(a, within, 1 / looseOhms(henries));
          this.coils.push({ id: part.id, index, ohms, loose: looseOhms(henries) });
          break;
        }
        case 'button': {
          addPassive(net, part, def, nets, pressed);
          if (!bounces(part)) break;
          const [[a], [c]] = buttonPairs(part.pins);
          const down = pressed.has(part.id);
          const last = this.contacts.get(part.id);
          // The branch that's there or not as the contacts chatter; pressing it is what `addPassive` leaves to this.
          const contact =
            last?.down === down
              ? last
              : { down, edges: last ? chatterTimes(part.id, this.time, down) : [], branch: -1 };
          contact.branch = net.addBranch(nets[a], nets[c], 0);
          contacts.set(part.id, contact);
          break;
        }
        case 'dip': {
          const model = CHIP_MODELS[def.id];
          if (model) this.addChip(part, model, [...nets, ...insides(model)]);
          break;
        }
        case 'nano':
        case 'uno':
        case 'pico':
        case 'esp32': {
          const board = BOARDS[def.kind];
          if (part.unplugged) this.addRegulators(part, BOARD_REGULATORS[def.kind], board.gnd, nets);
          else {
            feed(board.v5, `the ${board.name}’s ${pinOf(board, board.v5)} pin`, RAIL_AMPS.usb);
            feed(board.v3, `the ${board.name}’s ${pinOf(board, board.v3)} pin`, board.amps3);
          }
          const jack = jacks.get(part.id);
          if (jack !== undefined) {
            const vin = nets[board.feed.pin - 1];
            net.addDiode(jack, vin, JACK_DIODE.vf, 1 / JACK_DIODE.ohms);
            // On USB, its regulators do nothing but take a little.
            if (!part.unplugged) net.addBranch(vin, nets[board.gnd[0] - 1], 1 / JACK_DIODE.idle);
            this.feeds.push({ partId: part.id, net: jack, name: `the ${board.name}’s barrel jack`, amps: JACK_AMPS });
          }
          this.addChip(part, BOARD_MODELS[def.kind]!, nets);
          break;
        }
        case 'amp':
          this.addChip(part, AMP_MODEL, nets);
          break;
        case 'module': {
          const model = MODULE_MODELS[def.id];
          if (def.id === 'crystal') this.crystals.push({ a: nets[0], b: nets[1], hz: speedOf(part) });
          if (def.id === 'usb-serial') feed(USB_SERIAL_PIN.vcc, 'the serial adapter’s VCC pin', RAIL_AMPS.usb);
          if (model) this.addChip(part, model, [...nets, ...insides(model)]);
          break;
        }
        case 'lcd': {
          this.addChip(part, LCD_MODEL, nets);
          // The backlight: an LED behind the module's own resistor, lit or not whatever the controller does.
          const { anode, cathode, vf, ohms } = LCD_BACKLIGHT;
          this.lights.push({
            id: part.id,
            diode: net.addDiode(nets[anode - 1], nets[cathode - 1], vf, 1 / ohms),
            segment: 0,
          });
          break;
        }
        case 'tft': {
          const { vf, ohms } = TFT_BACKLIGHT;
          this.lights.push({
            id: part.id,
            diode: net.addDiode(nets[TFT_PINS.led - 1], nets[TFT_PINS.gnd - 1], vf, 1 / ohms),
            segment: 0,
          });
          this.addChip(part, TFT_MODEL, nets);
          break;
        }
        default:
          addPassive(net, part, def, nets, pressed, (diode, segment) =>
            this.lights.push({ id: part.id, diode, segment }),
          );
      }
    });
    this.contacts = contacts;
    this.chatter();
    // Each meter's current jacks are joined to COM through its shunts, whatever its dial says, and its V jack lets a
    // little through.
    for (const meter of doc.meters ?? []) {
      const com = netOf({ board: meter.id, hole: 'COM' });
      const volts = netOf({ board: meter.id, hole: 'V' });
      const jack = (hole: string): void => void this.jacks.push({ id: meter.id, hole, branch: net.counts.branches });
      if (com >= 0 && volts >= 0 && volts !== com) {
        jack('V');
        net.addLoad(volts, com, 1 / METER_OHMS);
      }
      for (const [hole, ohms] of [
        ['mA', SHUNT_MA],
        ['A', SHUNT_A],
      ] as const) {
        const n = netOf({ board: meter.id, hole });
        if (com < 0 || n < 0 || n === com) continue;
        jack(hole);
        net.addBranch(n, com, 1 / ohms);
      }
    }

    this.giveFreely();
    this.partNets = partNets;
    this.doc = doc;
    this.linkBuses();
    this.joinGroups(doc, partNets);
    net.compile(this.time);
    net.passing = (n, v, t) => this.noteLevel(n, v, t);
    for (const chip of this.chips) this.mark(chip);
    if (!this.settle()) this.oscillating = true;
    this.ccWake = Infinity;
    this.ccGap = CC_RECHECK;
    this.regulate();
    net.predict(this.time, this.thresholdsOf);
    this.resetWindow();
    this.watcher?.();
  }

  /** What the circuit is made of that `legs` goes by, or null with no power. */
  get wired(): { doc: CircuitDoc; conn: Connectivity; sources: readonly Source[]; rails: Iterable<number> } | null {
    if (!this.net || !this.doc || !this.conn) return null;
    // One with its leads joined gives what it's set to, which is known; the rest give whatever they're asked for.
    const shorted = new Set(this.supplies.flatMap((s) => (s.shorted ? [s.doc.id] : [])));
    const sources = this.sources.filter(
      ({ id, kind }) => kind !== 'battery' && kind !== 'generator' && !shorted.has(id),
    );
    return { doc: this.doc, conn: this.conn, sources, rails: this.rails.values() };
  }

  /**
   * What every leg in the circuit gives and draws, to be asked at any moment till it's rebuilt. `at` gives the place
   * each is in, for a hole and what's plugged in to it, or -1 for one that needn't be counted. All of it but what
   * `wired.sources` give, which is whatever's left over.
   */
  legs(at: (hole: HoleRef, of: Id) => number): Legs[] {
    const { net, doc } = this;
    if (!net || !doc) return [];
    const out: Legs[] = [];
    const chips = new Map<Id, ChipRun[]>();
    for (const chip of this.chips) {
      const id = this.boardOf.get(chip.part.id) ?? chip.part.id;
      chips.set(id, [...(chips.get(id) ?? []), chip]);
    }
    const drawn = new Map(this.draws.map(({ chip, branch }) => [chip, branch]));
    const byId = <T extends { id: Id }>(list: readonly T[]): Map<Id, T> => new Map(list.map((x) => [x.id, x]));
    const [transistors, caps, lights] = [byId(this.transistors), byId(this.caps), byId(this.lights)] as const;
    doc.parts.forEach((part, k) => {
      const def = PARTS[part.def];
      const start = this.starts[k];
      if (!def || !start) return;
      const pin = (n: number): number => (n > 0 && n <= part.pins.length ? at(part.pins[n - 1], part.id) : -1);
      const branch = (a: number, b: number, i: number): void =>
        void out.push(flows(pin(a), pin(b), () => net.branchCurrent(i)));
      for (const chip of chips.get(part.id) ?? []) out.push(...chip.legs(pin, drawn.get(chip) ?? -1));
      switch (def.kind) {
        case 'transistor': {
          const { index } = transistors.get(part.id)!;
          const [emitter, base, collector] = ebc(def, [1, 2, 3]).map(pin);
          out.push((into) => {
            const i = net.transistorCurrents(index);
            const way = def.pnp ? -1 : 1;
            if (base >= 0) into[base] -= way * i.base;
            if (collector >= 0) into[collector] -= way * i.collector;
            if (emitter >= 0) into[emitter] += way * (i.base + i.collector);
          });
          break;
        }
        case 'capacitor': {
          const { index } = caps.get(part.id)!;
          out.push(flows(pin(1), pin(2), () => net.capacitorCurrent(index)));
          break;
        }
        case 'inductor':
          // All of it goes through the wire it's wound of, the first branch of its two.
          branch(1, 2, start.branches);
          break;
        case 'nano':
        case 'pico':
        case 'esp32':
          // Without its USB, its grounds are joined on the board.
          if (part.unplugged) {
            const [first, ...rest] = BOARDS[def.kind].gnd;
            rest.forEach((n, i) => branch(first, n, start.branches + i));
          }
          break;
        case 'lcd':
        case 'tft': {
          const { anode, cathode } =
            def.kind === 'lcd' ? LCD_BACKLIGHT : { anode: TFT_PINS.led, cathode: TFT_PINS.gnd };
          const { diode } = lights.get(part.id)!;
          out.push(flows(pin(anode), pin(cathode), () => net.diodeCurrent(diode)));
          break;
        }
        case 'dip':
        case 'module':
        case 'amp':
        case 'power':
          break;
        default: {
          // Made again on nothing but its own pins, to see which of them each thing in it runs between.
          const own = new Network(part.pins.length, new Map());
          const nets = part.pins.map((_, i) => i);
          addPassive(own, part, def, nets, this.pressed);
          const { branches, diodes } = own.counts;
          for (let i = 0; i < branches; i++) {
            const [a, b] = own.branchEnds(i);
            branch(a + 1, b + 1, start.branches + i);
          }
          for (let i = 0; i < diodes; i++) {
            const [a, b] = own.diodeEnds(i);
            out.push(flows(pin(a + 1), pin(b + 1), () => net.diodeCurrent(start.diodes + i)));
          }
          const contact = this.contacts.get(part.id);
          if (contact) {
            const [[a], [c]] = buttonPairs(part.pins);
            branch(a + 1, c + 1, contact.branch);
          }
        }
      }
    });
    for (const { id, hole, branch } of this.jacks)
      out.push(flows(at({ board: id, hole }, id), at({ board: id, hole: 'COM' }, id), () => net.branchCurrent(branch)));
    for (const { doc: g, drive } of this.generators)
      out.push(
        flows(at({ board: g.id, hole: 'GND' }, g.id), at({ board: g.id, hole: 'OUT' }, g.id), () =>
          net.driveCurrent(drive, this.readAt),
        ),
      );
    for (const s of this.supplies) {
      const { id, limit } = s.doc;
      if (s.shorted) out.push(flows(at({ board: id, hole: '-' }, id), at({ board: id, hole: '+' }, id), () => limit));
    }
    return out;
  }

  private readAt = 0;

  /**
   * Every net's voltage at time `t`, now or, from `between`, before what's next to switch does: the list itself, which
   * goes on changing. What `legs` say is as of then too.
   */
  readAll(t = this.time): Float64Array {
    this.readAt = t;
    this.net?.advanceTo(t);
    return this.net?.volts ?? NOTHING;
  }

  /** Holes someone is watching (a probe, a scope's leads): the nets they're on show every edge. */
  private watching: readonly HoleRef[] = [];
  /** Those nets. */
  private readonly lookedAt = new Set<number>();
  private doc: CircuitDoc | null = null;
  private pressed: ReadonlySet<string> = new Set();
  private partNets: number[][] = [];

  /** Says which holes are being watched. A bus on one of them is played out edge by edge, however slow that is. */
  lookAt(holes: readonly HoleRef[]): void {
    const key = (refs: readonly HoleRef[]): string => refs.map((r) => `${r.board}:${r.hole}`).join();
    if (key(holes) === key(this.watching)) return;
    this.watching = [...holes];
    this.relink();
  }

  /** Works out again who hands what to whom. */
  private relink(): void {
    if (!this.net) return;
    this.linkBuses();
    // Each takes the wires as they are now: ones handed over till now, and ones that will be from here on.
    for (const chip of this.chips) this.mark(chip);
    if (!this.settle()) this.oscillating = true;
    this.net.predict(this.time, this.thresholdsOf);
  }

  /** Called whenever something switches (and after every rebuild), at that moment's circuit time. */
  watcher: (() => void) | null = null;

  /**
   * Called just before the circuit runs on from `from` to `to` with nothing switching in between,
   * so voltages that move smoothly (a capacitor charging) can be read along the way with
   * `netVoltsAt`. The oscilloscope uses it to draw their real curves.
   */
  between: ((from: number, to: number) => void) | null = null;

  /** Nets that somebody is listening to, and what with. */
  ears: readonly { net: number; ear: Ear }[] = [];
  /** Parts that make a sound of the voltage across them. */
  private speakers: ChipRun[] = [];

  /** A net's voltage at a time between now and the next event, for `between`: NaN if floating or off. */
  netVoltsAt(n: number, t: number): number {
    const net = this.net;
    if (!net || n < 0) return NaN;
    return net.voltsAt(n, t);
  }

  /** How quickly a net's voltage is still moving right now (1 / its time constant); 0 if it's steady. */
  netRate(n: number): number {
    const net = this.net;
    return net && n >= 0 ? net.rateAt(n, this.time) : 0;
  }

  /** How a net's voltage moves by itself till something next disturbs it, or null if it doesn't. */
  netCurve(n: number): NetCurve | null {
    return this.net && n >= 0 ? this.net.curveOf(n) : null;
  }

  /** Nets on which going high or low is to be a moment of its own, so that the circuit can be stopped there. */
  stopOn(nets: readonly number[]): void {
    const changed = [...this.stops, ...nets].filter((n) => this.stops.has(n) !== nets.includes(n));
    this.stops = new Set(nets);
    if (!this.net || !changed.length) return;
    for (const n of changed) if (n >= 0) this.net.watchChanged(n);
    this.net.predict(this.time, this.thresholdsOf);
  }

  private stops: ReadonlySet<number> = new Set();

  /** The net a hole is on, for reading it often with `netVolts`: -1 if nothing electrical is there. */
  netOf(ref: HoleRef): number {
    const root = this.conn ? this.conn.netOf(ref) : -1;
    return root < 0 ? -1 : (this.netIndex.get(root) ?? -1);
  }

  /** A net's voltage right now: NaN if it's floating or the power is off. */
  netVolts(n: number): number {
    const net = this.net;
    if (!net || n < 0) return NaN;
    net.advanceTo(this.time);
    return net.volts[n];
  }

  /** Runs the circuit on by `seconds`, or until the budget runs out. Returns the time actually covered. */
  advance(seconds: number, budget: Budget = {}): number {
    this.lookClosely(false);
    return this.goOn(seconds, budget);
  }

  private lookClosely(close: boolean): void {
    if (close === this.close) return;
    this.close = close;
    if (this.chips.some((c) => c.model.bus)) this.relink();
  }

  private goOn(seconds: number, budget: Budget = {}): number {
    // Running backwards would send every capacitor's exponential the wrong way, off to infinity.
    if (!(seconds >= 0)) return 0;
    const net = this.net;
    const start = this.time;
    const target = start + seconds;
    if (!net) {
      this.time = target;
      return seconds;
    }
    const maxEvents = budget.maxEvents ?? Infinity;
    let events = 0;
    let burst = 0;
    let burstStart = start;
    for (;;) {
      const next = Math.min(net.nextEvent(), this.nextWake());
      if (next > target) break;
      if (events >= maxEvents) return this.time - start;
      if (budget.deadline !== undefined && (events & 15) === 15 && performance.now() > budget.deadline)
        return this.time - start;
      if (next > this.time) this.passes(this.time, next);
      this.time = Math.max(this.time, next);
      if (this.time - burstStart > 1e-6) {
        burstStart = this.time;
        burst = 0;
      } else if (++burst > ZENO_EVENTS) this.tooFast = true;
      net.advanceTo(this.time);
      net.fire(this.time, this.touched);
      if (this.contacts.size) this.chatter();
      if (this.generators.length) this.turnWaves();
      for (const chip of this.clocked) if ((chip.state?.wake ?? Infinity) <= this.time) this.mark(chip);
      if (!this.settle()) this.oscillating = true;
      this.regulate();
      net.predict(this.time, this.thresholdsOf);
      this.watcher?.();
      events++;
      if (budget.stop?.()) return this.time - start;
    }
    if (target > this.time) this.passes(this.time, target);
    this.time = target;
    net.advanceTo(target);
    return seconds;
  }

  /** Time goes by from `from` to `to` with nothing switching: for whoever records it or listens. */
  private passes(from: number, to: number): void {
    this.between?.(from, to);
    for (const { model, nets, state } of this.speakers) {
      const ear = (state?.module as ModuleState | undefined)?.sound;
      if (ear instanceof Ear) this.hear(ear, nets[model.hears![0]], nets[model.hears![1]], from, to);
    }
    for (const { ear, net } of this.ears) this.hear(ear, net, -1, from, to);
  }

  /** Lets `ear` hear the voltage from net `b` up to net `a`; from 0 V, without a `b`. */
  private hear(ear: Ear, a: number, b: number, from: number, to: number): void {
    const net = this.net!;
    ear.follow(from, to, (out) => {
      if (a >= 0) net.sum(a, from, to, EAR_WIDTH, out);
      if (b >= 0) net.sum(b, from, to, EAR_WIDTH, out, -1);
    });
  }

  /**
   * Runs on to the next moment anything switches, or by `fallback` seconds if nothing is due to.
   * Returns the time covered.
   */
  stepToNext(fallback: number): number {
    this.lookClosely(true);
    const next = this.nextEventTime;
    return this.goOn((next < Infinity ? Math.max(0, next - this.time) : fallback) + 1e-12);
  }

  /** Whether anything changes as time goes by: something charging, or something about to switch. */
  get active(): boolean {
    const net = this.net;
    return !!net && (net.nextEvent() < Infinity || this.nextWake() < this.time + SOON || net.settleTime() > this.time);
  }

  /** When the next thing is due to happen on its own (Infinity if nothing is). */
  get nextEventTime(): number {
    return this.net ? Math.min(this.net.nextEvent(), this.nextWake()) : Infinity;
  }

  /** Sets the contacts of buttons that bounce as they are by now: open and shut by turns, till they've done. */
  private chatter(): void {
    for (const contact of this.contacts.values()) {
      while (contact.edges[0] <= this.time) contact.edges.shift();
      const shut = contact.down !== (contact.edges.length % 2 === 1);
      this.net!.setBranch(contact.branch, shut ? G_CONTACT : 0);
    }
  }

  /** A wave that has come to a corner, a square one's edge or a triangle's top, goes on from there. */
  private turnWaves(): void {
    for (const g of this.generators) {
      if (g.until > this.time) continue;
      const { wave, until } = waveOf(g.doc, g.ground, this.time);
      this.net!.setDrive(g.drive, wave);
      g.until = until;
    }
  }

  /** When a microcontroller (but `except`) next does something by itself, or the network does, for `except`. */
  private nextWake(except?: ChipRun): number {
    let next = except ? Math.min(this.ccWake, this.net?.nextEvent() ?? Infinity) : this.ccWake;
    for (const { edges } of this.contacts.values()) if (edges[0] < next) next = edges[0];
    for (const { until } of this.generators) if (until < next) next = until;
    for (const chip of this.clocked) {
      if (chip === except || (except && this.strangers.get(except)?.has(chip))) continue;
      const { wake = Infinity, slack = 0 } = (chip.powered && chip.state) || {};
      const until = slack && except && this.leads(except, chip) ? wake + slack : wake;
      if (until < next) next = until;
    }
    return next;
  }

  /** Whether `chip` is the one of the two that goes ahead (see `ChipState.slack`). */
  private leads(chip: ChipRun, other: ChipRun): boolean {
    const [a, b] = [chip, other].map((c) => c.state?.spoke);
    if (a === undefined || b === undefined) return false;
    return a > b || (a === b && this.chips.indexOf(chip) < this.chips.indexOf(other));
  }

  /** Presses a Nano's reset button: its sketch starts over at the next update. */
  restart(id: Id): void {
    for (const chip of this.chips) {
      if (chip.part.id !== id || !chip.state) continue;
      chip.state.run = undefined;
      chip.state.avr = undefined;
      chip.state.board?.close();
      chip.state.board = undefined;
      chip.state.said = undefined;
    }
    this.mcuLast.delete(id);
  }

  /** Forgets which pins programs have read with nothing holding them: the wiring has changed. */
  forgetReads(): void {
    for (const { state } of this.clocked) (state?.avr ?? state?.run)?.open.clear();
  }

  /** Text typed into a running Nano's serial monitor. */
  type(id: Id, text: string | Uint8Array): void {
    const state = this.chips.find((c) => c.part.id === id)?.state;
    if (typeof text === 'string') state?.avr?.type(text);
    state?.board?.type(text);
    if (state?.module instanceof UsbSerial) {
      state.module.type(text);
      state.wake = this.time;
    }
  }

  /** The network a board with WiFi is on, while it runs. */
  webOf(id: Id): BoardWeb | null {
    const board = this.chips.find((c) => c.part.id === id)?.state?.board;
    return board instanceof Esp32Run ? board.web : null;
  }

  /** Whether a chip or a board is getting power. */
  isPowered(id: Id): boolean {
    return !!this.net && !!this.chips.find((c) => c.part.id === id)?.powered;
  }

  /** Ends a frame: lights show how bright they were on average since the last one. */
  frame(): void {
    const net = this.net;
    if (!net) return;
    net.advanceTo(this.time);
    const span = this.time - this.windowStart;
    if (span <= 0) return;
    if (!this.average || this.average.length !== this.lights.length)
      this.average = new Float64Array(this.lights.length);
    this.lights.forEach((light, i) => {
      const q = net.dQ[light.diode];
      this.average![i] = (q - this.windowCharge[i]) / span;
      this.windowCharge[i] = q;
    });
    this.windowStart = this.time;
  }

  /** Readings as of now. */
  snapshot(): SimResult {
    const net = this.net;
    net?.advanceTo(this.time);
    this.waits = false;
    const problems = [...this.staticProblems];
    const leds = new Map<Id, LedReading>();
    const segments = new Map<Id, LedReading[]>();
    const chips = new Map<Id, ChipReading>();
    const capacitors = new Map<Id, number>();
    const inductors = new Map<Id, number>();
    const transistors = new Map<Id, TransistorReading>();
    const supplies = new Map<Id, SupplyReading>();
    const mcus = new Map<Id, McuReading>();
    const lcds = new Map<Id, LcdReading>();
    const tfts = new Map<Id, TftState>();
    const amps = new Map<Id, AmpState>();
    const modules = new Map<Id, object>();
    if (net) {
      this.lights.forEach((light, i) => {
        const current = this.average ? this.average[i] : net.diodeCurrent(light.diode);
        const reading = {
          current,
          brightness: Math.min(1, (current / LED_FULL) ** 0.55),
          overCurrent: current > LED_LIMIT,
        };
        if (light.segment < 0) leds.set(light.id, reading);
        else {
          let list = segments.get(light.id);
          if (!list) segments.set(light.id, (list = []));
          list[light.segment] = reading;
        }
      });
      for (const [id, r] of leds) {
        if (r.overCurrent)
          problems.push({
            partId: id,
            message: `Too much current: ${(r.current * 1000).toFixed(0)} mA, limit ${LED_LIMIT * 1000} mA.`,
            keep: r.current,
          });
      }
      const ofModules = new Set(this.chips.flatMap((c) => (c.model.leds ? [c.part.id] : [])));
      for (const [id, list] of segments) {
        const worst = Math.max(...list.map((r) => r.current));
        if (worst > LED_LIMIT)
          problems.push({
            partId: id,
            message: `Too much current in ${ofModules.has(id) ? 'one of its LEDs' : 'a segment'}: ${(worst * 1000).toFixed(0)} mA, limit ${LED_LIMIT * 1000} mA.`,
            keep: worst,
          });
      }
      for (const t of this.transistors) {
        const { base, collector } = net.transistorCurrents(t.index);
        const reading = { base, collector, overCurrent: collector > t.def.maxAmps };
        transistors.set(t.id, reading);
        if (reading.overCurrent) {
          problems.push({
            partId: t.id,
            message: `Too much collector current: ${(collector * 1000).toFixed(0)} mA, limit ${t.def.maxAmps * 1000} mA.`,
            keep: collector,
          });
        }
        if (base > BASE_LIMIT)
          problems.push({
            partId: t.id,
            message: `Too much base current: ${(base * 1000).toFixed(0)} mA. Put a resistor in line with its base, such as 1 kΩ.`,
            keep: base,
          });
      }
      for (const r of this.resistors) {
        const watts = (net.steady[r.a] - net.steady[r.b]) ** 2 / r.ohms;
        if (this.staysHot(r.id, watts > RESISTOR_STANDS * r.watts))
          problems.push({
            partId: r.id,
            message: `Too hot: ${watts.toFixed(1)} W in a resistor made for ${formatWatts(r.watts)}.`,
            keep: watts,
          });
      }
      this.overloads(problems);
      for (const c of this.caps) {
        const v = net.capacitorVolts(c.index);
        capacitors.set(c.id, v);
        if (c.polarised && v < -REVERSE_LIMIT) {
          problems.push({ partId: c.id, message: `Reversed: − is ${(-v).toFixed(1)} V above +.`, keep: -v });
        }
      }
      for (const { id, index, ohms, loose } of this.coils) {
        const amps = net.coilAmps(index);
        inductors.set(id, amps);
        const watts = amps ** 2 * ohms;
        if (this.staysHot(id, watts > COIL_WATTS))
          problems.push({ partId: id, message: `Too hot: ${watts.toFixed(1)} W in its thin wire.`, keep: watts });
        // With nowhere else to go its current makes whatever voltage it takes. A coil that rings with a capacitor
        // has high ones too, but far less for the current in it.
        const peak = net.coilPeak(index);
        if (peak.volts > KICK_VOLTS && peak.volts > 0.3 * loose * peak.amps)
          problems.push({
            partId: id,
            message: `Its current was cut off: that made ${kick(peak.volts)} V. Put a diode across it, stripe to +.`,
            keep: peak.volts,
          });
      }
      for (const chip of this.chips)
        if (!this.boardOf.has(chip.part.id)) chips.set(chip.part.id, { powered: chip.powered, problems: [] });
      for (const chip of this.chips) {
        const vcc = chip.model.passive ? 0 : net.volts[chip.nets[chip.model.vcc]] - chip.gnd;
        const limit = chip.model.maxVcc ?? MAX_VCC[chip.model.family];
        if (chip.powered && vcc > limit) {
          problems.push({
            partId: chip.part.id,
            message: `Supply too high: ${vcc.toFixed(1)} V, limit ${limit} V.`,
            keep: vcc,
          });
        }
      }
      // Some boards' pins aren't 5 V tolerant. Only a real voltage counts: a pin joined to nothing has none.
      for (const chip of this.chips) {
        const board = boardOf(PARTS[chip.part.def]);
        if (!chip.powered || !board?.most) continue;
        let worst = { pin: 0, volts: board.most };
        for (const [i, name] of board.pins.entries()) {
          if (!board.io.test(name) && !board.reset?.test(name)) continue;
          const pin = i + 1;
          const volts = net.volts[chip.nets[pin]] - chip.gnd;
          if (volts > worst.volts) worst = { pin, volts };
        }
        if (worst.pin)
          problems.push({
            partId: chip.part.id,
            message: `Too much voltage: ${worst.volts.toFixed(1)} V on ${pinOf(board, worst.pin)}, limit 3.3 V.`,
            keep: worst.volts,
          });
      }
      for (const s of this.supplies) {
        const held = s.amp >= 0 && net.ampAtLimit(s.amp);
        const volts = held ? Math.max(0, net.volts[s.plus] - net.volts[s.minus]) : s.volts;
        const reading = {
          volts,
          amps: s.shorted ? s.doc.limit : this.givenBy(s),
          cc: s.shorted || held || volts < s.doc.volts - 1e-3,
        };
        supplies.set(s.doc.id, reading);
        // Not harm, but it's why the circuit gets less than the supply is set to. Not while a big capacitor
        // charging is all that holds it there: that's over in a moment. With a coil about there's no telling
        // where it's heading, so while anything moves it has to have lasted.
        const full = reading.cc && this.givenBy(s, true) >= s.doc.limit * (1 - CC_TOLERANCE);
        const moves = held && net.rateAt(s.free === 'minus' ? s.minus : s.plus, this.time) > 0;
        const lasts = this.staysHot(s.doc.id, full && moves);
        if (s.shorted || (full && (lasts || !moves)))
          problems.push({
            partId: s.doc.id,
            message: s.shorted
              ? 'At its current limit: + and − are joined.'
              : `At its current limit: giving ${volts.toFixed(1)} V of the ${s.doc.volts} V set.`,
            keep: s.doc.volts - volts,
          });
      }
      for (const chip of this.clocked) {
        const { board } = chip.state ?? {};
        const run = chip.state?.run ?? chip.state?.avr;
        if (!chip.powered || !(run || board)) continue;
        const cable = !chip.part.unplugged || this.byVin.has(chip.part.id);
        const reading: McuReading = board
          ? {
              serial: board.serial,
              progress: board.progress,
              led: board.led,
              tx: false,
              rx: false,
              error: board.error,
              fault: board.fault,
              unheld: board.unheld,
              keepsUp: board.keepsUp,
            }
          : {
              serial: run!.serial,
              progress: run!.progress,
              led: chip.volts(chip.model.lamp!) > 2.5,
              // Its USB chip lights these for what goes to the computer and what comes from it.
              tx: cable && run!.txUntil > this.time,
              rx: cable && (run!.rxUntil ?? 0) > this.time,
              unheld: run!.open.pins,
              pulled: chip.model.outputs.filter((pin) => chip.pullups[pin] && chip.drives[pin] < 0),
            };
        mcus.set(chip.part.id, reading);
        this.mcuLast.set(chip.part.id, { ...reading, led: false, tx: false, rx: false });
      }
      for (const chip of this.chips) {
        if (!chip.powered) continue;
        if (chip.state?.tft) tfts.set(chip.part.id, chip.state.tft);
        if (chip.state?.amp) amps.set(chip.part.id, chip.state.amp);
        const module = chip.state?.module as ModuleState | undefined;
        if (!module) continue;
        const board = this.boardOf.get(chip.part.id);
        if (!board) modules.set(chip.part.id, module);
        const { heat, ...trouble } = module.trouble?.() ?? { message: '' };
        // Asked every time, so that what has gone away starts again from nothing when it comes back.
        const lasts = this.staysHot(chip.part.id, !!heat);
        if (trouble.message && (lasts || !heat)) problems.push({ partId: board ?? chip.part.id, ...trouble });
      }
      for (const chip of this.chips) {
        const lcd = chip.model === LCD_MODEL && chip.powered ? chip.state?.lcd : undefined;
        if (!lcd) continue;
        const v0 = chip.volts(LCD_V0);
        const reading = lcdReading(lcd, chip.vcc - v0, this.time);
        lcds.set(chip.part.id, reading);
        if (reading.contrast < 0.05)
          problems.push({
            partId: chip.part.id,
            message: `Contrast too low: V0 is at ${v0.toFixed(1)} V.`,
          });
      }
      // Outputs on a rail or fighting each other have a message of their own already.
      const clashes = this.diagnose(chips, problems);
      for (const chip of this.chips) {
        if (!chip.powered) continue;
        const worst = this.outputAmps(chip, clashes);
        const limit = MAX_OUT_AMPS[chip.model.family];
        if (!(worst.amps > limit)) {
          const all = this.amounts(chip, clashes);
          if (all)
            problems.push({
              partId: chip.part.id,
              message: `Too much current through its pins together: ${(all.amps * 1000).toFixed(0)} mA ${all.of.level ? 'from' : 'into'} ${all.of.called}, limit ${all.of.amps * 1000} mA.`,
              keep: all.amps,
            });
          continue;
        }
        const board = boardOf(PARTS[chip.part.def]);
        const pin = board?.named ? pinOf(board, worst.pin) : `pin ${worst.pin}`;
        problems.push({
          partId: chip.part.id,
          message: `Too much output current: ${(worst.amps * 1000).toFixed(0)} mA on ${pin}, limit ${limit * 1000} mA.`,
          keep: worst.amps,
        });
      }
      if (this.tooFast) problems.push({ message: 'Switching too fast to simulate.' });
      else if (this.oscillating) problems.push({ message: 'Doesn’t settle: a logic loop keeps flipping.' });
      this.keepListed(problems);
    }
    const conn = this.conn;
    const index = this.netIndex;
    const volts = net?.volts;
    return {
      live: this.live,
      time: this.time,
      volts: (ref) => {
        const root = conn ? conn.netOf(ref) : -1;
        const i = root < 0 ? undefined : index.get(root);
        return i === undefined ? null : volts ? volts[i] : NaN;
      },
      leds,
      segments,
      chips,
      capacitors,
      inductors,
      transistors,
      supplies,
      mcus: net ? mcus : new Map(this.mcuLast),
      lcds,
      tfts,
      amps,
      modules,
      problems,
      settled: !this.oscillating && !this.tooFast,
      waits: this.waits,
    };
  }

  /**
   * What `regulate` does goes by how much less a circuit draws at a lower voltage. A coil draws the same whatever the
   * voltage, and gets where that takes it by and by. So a supply with a coil on it isn't held at its voltage and moved:
   * it's an amplifier that gives that much and no more than its limit of current, worked out with all that's on it.
   */
  private giveFreely(): void {
    const net = this.net!;
    for (let found = true; found;) {
      found = false;
      for (const s of this.supplies) {
        const [at, other, way] = s.free === 'minus' ? [s.minus, s.plus, -1] : [s.plus, s.minus, 1];
        if (!s.free || s.amp >= 0 || !net.leadsToCoil(at)) continue;
        const level = net.volts[other] + way * s.doc.volts;
        const [source, sink] = way > 0 ? [s.doc.limit, SUPPLY_TAKES] : [SUPPLY_TAKES, s.doc.limit];
        s.volts = s.doc.volts;
        s.amp = net.addAmp(other, other, at, 1, 1 / SUPPLY_OHMS);
        net.setAmp(s.amp, { high: level, low: level, mid: level, source, sink });
        net.addDiode(s.minus, s.plus, SUPPLY_DIODE.vf, 1 / SUPPLY_DIODE.ohms);
        net.letGo(at);
        this.fixed.delete(at);
        for (const chip of this.chips) {
          const [plus, minus] = [chip.nets[chip.model.vcc], chip.nets[chip.model.gnd]];
          if (chip.model.passive || plus === minus || (plus !== at && minus !== at)) continue;
          if (!this.draws.some((d) => d.chip === chip))
            this.draws.push({ chip, branch: net.addBranch(plus, minus, 0), amps: 0 });
        }
        // Another that this one leads to has the coil on it as well now.
        found = true;
      }
    }
  }

  /**
   * Each bench supply over its current limit lowers its voltage until the circuit draws just the limit,
   * and one holding its current raises it back towards the set voltage as the load allows. Tries are
   * solved without the chips reacting (a try far too low mustn't reset them); the chips then settle at
   * the voltage chosen, which can change what they draw, so it's done a few rounds.
   */
  private regulate(): void {
    const net = this.net;
    if (!net || !this.supplies.length) return;
    let holding = false;
    let moved = false;
    for (const s of this.supplies) {
      if (!s.free || s.amp >= 0) continue;
      const set = s.doc.volts;
      const limit = s.doc.limit;
      const high = limit * (1 + CC_TOLERANCE);
      const draw = (v: number): number => {
        this.giveVolts(s, v);
        net.solveDirty(this.time, noop);
        return this.givenBy(s);
      };
      for (let round = 0; round < 4; round++) {
        const now = this.givenBy(s);
        const was = s.volts;
        let lo: number;
        let hi: number;
        if (now > high) [lo, hi] = [0, was];
        else if (was < set && now < limit * (1 - CC_TOLERANCE)) {
          if (draw(set) <= high) [lo, hi] = [set, set];
          else [lo, hi] = [was, set];
        } else break;
        for (let i = 0; i < 40 && hi - lo > 1e-5; i++) {
          const mid = (lo + hi) / 2;
          if (draw(mid) > limit) hi = mid;
          else lo = mid;
        }
        if (Math.abs(lo - was) > 1e-3 * Math.max(1, set)) moved = true;
        this.giveVolts(s, lo);
        // The chips see the new voltage: every one looks again, since tries moved nets they weren't told about.
        for (const chip of this.chips) this.mark(chip);
        if (!this.settle()) this.oscillating = true;
      }
      if (s.volts < set - 1e-3) holding = true;
    }
    if (!holding) {
      this.ccWake = Infinity;
      this.ccGap = CC_RECHECK;
      return;
    }
    // Capacitors charging change what the circuit draws with nothing switching, so keep looking:
    // often while it's moving, less and less once it's steady.
    this.ccGap = moved ? CC_RECHECK : Math.min(CC_RECHECK_MAX, this.ccGap * 2);
    this.ccWake = this.time + this.ccGap;
  }

  /** Moves the free end of a supply so that it gives `volts`. */
  private giveVolts(s: SupplyRun, volts: number): void {
    s.volts = volts;
    const net = this.net!;
    if (s.free === 'plus') net.setFixed(s.plus, net.volts[s.minus] + volts);
    else if (s.free === 'minus') net.setFixed(s.minus, net.volts[s.plus] - volts);
  }

  /** What a supply gives: what goes out of its +, or comes back to its − if its + has another source on it. */
  private givenBy(s: SupplyRun, settled = false): number {
    const net = this.net!;
    if (s.amp >= 0) return Math.max(0, (s.free === 'minus' ? -1 : 1) * net.ampCurrent(s.amp));
    if (s.free !== 'minus') return this.supplyCurrent(s.plus, settled);
    let amps = -net.outflow(s.minus, settled);
    for (const chip of this.chips) {
      if (!chip.powered || chip.model.passive || chip.nets[chip.model.gnd] !== s.minus) continue;
      amps += idleAmps(chip.model);
      for (const slot of chip.slots) if (slot >= 0) amps += Math.max(0, -net.slotCurrent(slot, settled));
      amps += chip.given(settled, -1);
    }
    return Math.max(0, amps);
  }

  /**
   * The output pin carrying the most current, once capacitors have charged: the moment a capacitor on an
   * output charges takes a surge that does a chip no harm.
   */
  private outputAmps(chip: ChipRun, skip: ReadonlySet<number>): { pin: number; amps: number } {
    let worst = { pin: 0, amps: 0 };
    for (let pin = 1; pin < chip.slots.length; pin++) {
      const amps = this.pinAmps(chip, pin, skip);
      if (amps > worst.amps) worst = { pin, amps };
    }
    return worst;
  }

  /** The current an output gives when it's high, or takes when it's low: less than nothing if it's pushed the other way. */
  private pinAmps(chip: ChipRun, pin: number, skip: ReadonlySet<number>): number {
    const { fam } = chip;
    const d = chip.drives[pin];
    if (chip.slots[pin] < 0 || d < 0 || skip.has(chip.nets[pin])) return 0;
    const v = this.net!.steady[chip.nets[pin]];
    return d ? (chip.gnd + fam.voh(chip.vcc) - v) / fam.roh(chip.vcc) : (v - chip.gnd - fam.vol) / fam.rol(chip.vcc);
  }

  /** Those of its outputs that give or take the most over what they may together, if any do. */
  private amounts(chip: ChipRun, skip: ReadonlySet<number>): { of: Together; amps: number } | null {
    let worst: { of: Together; amps: number } | null = null;
    for (const of of chip.model.together ?? []) {
      let amps = 0;
      for (const pin of of.pins) if (chip.drives[pin] === of.level) amps += Math.max(0, this.pinAmps(chip, pin, skip));
      if (amps > of.amps * Math.max(1, worst ? worst.amps / worst.of.amps : 0)) worst = { of, amps };
    }
    return worst;
  }

  private waits = false;

  /** Whether what has gone on since then has gone on for long enough to matter. */
  private lasted(since: number): boolean {
    const enough = this.time - since >= OVERLOAD_AFTER;
    if (!enough) this.waits = true;
    return enough;
  }

  /** Whether something that's `hot` right now has been since long enough ago to matter. */
  private staysHot(id: Id, hot: boolean): boolean {
    if (!hot) {
      this.hotSince.delete(id);
      return false;
    }
    const since = this.hotSince.get(id) ?? this.time;
    this.hotSince.set(id, since);
    return this.lasted(since);
  }

  /** Power pins giving more than their board can, for longer than it takes something to start. */
  private overloads(problems: Problem[]): void {
    const shared = (n: number): boolean =>
      this.feeds.filter((f) => f.net === n).length + this.supplies.filter((s) => s.plus === n).length > 1;
    for (const { partId, net, name, amps } of this.feeds) {
      const now = shared(net) ? 0 : this.supplyCurrent(net, true);
      if (!(now > amps)) {
        this.overSince.delete(net);
        continue;
      }
      const since = this.overSince.get(net) ?? this.time;
      this.overSince.set(net, since);
      if (!this.lasted(since)) continue;
      problems.push({ partId, message: tooMuchFrom(name, now, amps), keep: now });
    }
  }

  /**
   * Current out of a supply's + terminal: what flows through everything wired to it, plus what
   * chips powered from it draw, idle and through their outputs.
   */
  private supplyCurrent(plus: number, settled = false): number {
    const net = this.net!;
    let amps = net.outflow(plus, settled);
    for (const chip of this.chips) {
      if (!chip.powered || chip.model.passive || chip.nets[chip.model.vcc] !== plus) continue;
      amps += idleAmps(chip.model);
      for (const slot of chip.slots) if (slot >= 0) amps += Math.max(0, net.slotCurrent(slot, settled));
      amps += chip.given(settled);
    }
    return Math.max(0, amps);
  }

  /** Updates and reads in one go. */
  run(doc: CircuitDoc, conn: Connectivity, pressed: ReadonlySet<Id> = new Set(), on?: boolean): SimResult {
    this.update(doc, conn, pressed, on);
    return this.snapshot();
  }

  /** EEPROM contents the circuit wrote since the last call, base64, for saving with the document. */
  takeWrites(): Map<Id, string> {
    const out = new Map<Id, string>();
    for (const id of this.written) {
      const entry = this.nvram.get(id);
      if (!entry) continue;
      entry.source = encodeBytes(entry.bytes);
      out.set(id, entry.source);
    }
    this.written.clear();
    return out;
  }

  /** A powered 6502, for showing its registers. */
  cpuOf(part: PartDoc): Cpu65 | null {
    return this.chips.find((c) => c.part.id === part.id)?.state?.cpu ?? null;
  }

  /** What a memory chip holds right now: an EEPROM's contents, or a powered RAM's. */
  memoryOf(part: PartDoc): Uint8Array | null {
    const model = modelOf(part);
    if (model?.nonvolatile) return this.eeprom(part).bytes;
    return this.chips.find((c) => c.part.id === part.id)?.state?.mem ?? null;
  }

  /** A CPU's bus log: a row per clock cycle it has run since it was powered on. */
  busOf(part: PartDoc): readonly BusRecord[] | null {
    const state = this.chips.find((c) => c.part.id === part.id)?.state;
    return state ? readLog(state, this.time) : null;
  }

  // ---- internals ----

  /** The regulators on a board with no USB, as chips of their own on its pins, and its grounds joined on the board. */
  private addRegulators(part: PartDoc, models: readonly ChipModel[], grounds: readonly number[], nets: number[]): void {
    for (const pin of grounds.slice(1)) this.net!.addBranch(nets[grounds[0] - 1], nets[pin - 1], G_CONTACT);
    models.forEach((model, i) => {
      const id = `${part.id}/regulator ${i + 1}`;
      this.boardOf.set(id, part.id);
      this.addChip({ ...part, id }, model, nets);
    });
  }

  private addChip(part: PartDoc, model: ChipModel, nets: number[]): void {
    const net = this.net!;
    const { pressed } = this;
    const chip = new ChipRun(
      part,
      model,
      FAMILIES[model.family],
      Int32Array.from([-1, ...nets]),
      net,
      (id) => this.written.add(id),
      () => this.time,
      this.users,
      this.lookedAt,
      (c) => this.nextWake(c),
      (c, pin) => this.answers(c, pin),
      (control) => pressed.has(`${part.id}:${control}`),
      (pin, other) => this.clockAt(chip.nets[pin], other === undefined ? -1 : chip.nets[other]),
    );
    chip.firstDiode = net.counts.diodes;
    for (const { anode, cathode, vf, ohms } of model.diodes ?? [])
      if (chip.nets[anode] >= 0 && chip.nets[cathode] >= 0)
        net.addDiode(chip.nets[anode], chip.nets[cathode], vf, 1 / ohms);
    model.leds?.forEach(({ anode, cathode, vf, ohms }, segment) =>
      this.lights.push({
        id: part.id,
        diode: net.addDiode(chip.nets[anode], chip.nets[cathode], vf, 1 / ohms),
        segment,
      }),
    );
    const remembered = this.memory.get(part.id);
    if (remembered?.model === model) {
      chip.powered = true;
      chip.state = remembered.state;
      chip.drives.set(remembered.drives);
      chip.levels.set(remembered.levels);
      chip.prev.set(remembered.prev);
      chip.pullups.set(remembered.pullups);
      chip.pulldowns.set(remembered.pulldowns);
      chip.amplifiersDo(remembered.amplifiers);
      if (model.nonvolatile || model.eeprom) chip.state.mem = this.eeprom(part).bytes;
    }
    const watch = (pin: number, threshold: boolean): void => {
      const n = chip.nets[pin];
      if (n < 0) return;
      if (!this.readers[n].includes(chip)) this.readers[n].push(chip);
      if (threshold) this.watched[n].push({ chip, pin });
    };
    for (const pin of model.inputs) watch(pin, true);
    if (!model.passive) {
      watch(model.vcc, true);
      watch(model.gnd, false);
    }
    this.chips.push(chip);
    if (model.clocked) this.clocked.push(chip);
    if (model.hears) this.speakers.push(chip);
    const [plus, minus] = [chip.nets[model.vcc], chip.nets[model.gnd]];
    if (!model.passive && plus !== minus && !this.fixed.has(plus))
      this.draws.push({ chip, branch: net.addBranch(plus, minus, 0), amps: 0 });
    // Start from what it was driving, so the first solve already has its outputs in.
    const gnd = net.volts[chip.nets[model.gnd]];
    const vcc = net.volts[chip.nets[model.vcc]] - gnd;
    this.applySlots(chip, vcc, gnd);
    if (chip.powered && vcc > supplyOf(model).off) {
      chip.gnd = gnd;
      chip.vcc = vcc;
      chip.feed(true);
    }
  }

  /**
   * A part that reads a bus whole, wired only to a microcontroller's pins: the microcontroller hands it
   * words. Its clock and data (and an I2S word select) must each be on a net of just the two pins.
   */
  private linkBuses(): void {
    const watched = this.lookedAt;
    watched.clear();
    for (const ref of this.watching) watched.add(this.netOf(ref));
    for (const chip of this.chips) {
      chip.links = [];
      chip.i2c = [];
      chip.handed = false;
      chip.machine = undefined;
    }
    const at = new Map<number, { chip: ChipRun; pin: number }[]>();
    for (const chip of this.chips)
      chip.nets.forEach((n, pin) => {
        if (n < 0 || pin === 0) return;
        let list = at.get(n);
        if (!list) at.set(n, (list = []));
        list.push({ chip, pin });
      });
    this.linkI2c(at, watched);
    for (const reader of this.chips) {
      const reads = reader.model.reads;
      if (!reads || !reader.model.word) continue;
      const wire = reads.mode === 'wire';
      // The pin on the other end of `pin`'s net, if it's alone there with it; on a wire read by its pulses, also from
      // the far side of a resistor in it, as strips of LEDs are often given.
      const net = (pin: number): number => {
        const n = reader.nets[pin];
        const r = wire && this.users[n] === 2 ? this.resistors.find(({ a, b }) => a === n || b === n) : undefined;
        return r ? (r.a === n ? r.b : r.a) : n;
      };
      const other = (pin: number, way: 'in' | 'out' = 'out'): { chip: ChipRun; pin: number } | null => {
        const n = net(pin);
        if (n < 0 || this.users[n] !== 2) return null;
        const there = at.get(n)?.find((m) => m.chip !== reader);
        const has = there && (way === 'in' ? there.chip.model.inputs : there.chip.model.outputs).includes(there.pin);
        return has && there.chip.model.taps ? there : null;
      };
      const clock = other(reads.clock);
      const data = other(reads.data);
      const select = reads.select ? other(reads.select) : null;
      if (!clock || !data || data.chip !== clock.chip) continue;
      const mcu = clock.chip;
      if (reads.mode === 'i2s' && select?.chip !== mcu) continue;
      const answer = reads.answer ? other(reads.answer, 'in') : null;
      if (reads.answer && (!mcu.model.waits || answer?.chip !== mcu || select?.chip !== mcu)) continue;
      // A chip can follow four buses; a wire read by its pulses takes none of those places, and comes after them.
      const taps = mcu.links.filter((l) => l.mode !== 'wire').length;
      if (!wire && taps >= 4) continue;
      // A Pico's go too fast to follow at all; a Nano's can be, for someone who wants to see them, and any such wire.
      const ends = [reads.clock, reads.data, ...(reads.answer ? [reads.answer] : [])].map((pin) => reader.nets[pin]);
      if (wire) ends.push(net(reads.data));
      if ((!mcu.model.rushes || wire) && ends.some((n) => watched.has(n))) continue;
      // What's high for one is only high for the other if they stand on the same ground.
      const [here, there] = [reader, mcu].map(({ nets, model }) => this.fixed.get(nets[model.gnd]));
      if (wire && (here === undefined || here !== there)) continue;
      reader.handed = true;
      mcu.links.splice(wire ? mcu.links.length : taps, 0, {
        mode: reads.mode,
        clock: clock.pin,
        data: data.pin,
        select: select?.chip === mcu ? select.pin : 0,
        deliver: (value, channel, bits, at) => {
          if (wire) for (const n of ends) this.noteTold(n, value, at);
          if (reader.powered && reader.state) return reader.model.word!(reader, reader.state, value, channel, bits, at);
        },
        ...(answer && { answer: answer.pin }),
        screen: this.screenOn(reader, mcu, reads, select?.chip === mcu ? other : null),
      });
    }
    for (const chip of this.chips)
      for (const pin of chip.model.bares ?? []) {
        const n = chip.nets[pin];
        if (n < 0 || this.users[n] !== 1 || watched.has(n)) continue;
        const deliver = (level: number, _channel: number, _bits: number, at: number): void =>
          this.noteTold(n, level, at);
        chip.links.push({ mode: 'wire', clock: pin, data: pin, select: 0, deliver, bare: true });
      }
    this.joinComputers(at, watched);
    // The circuit counts those itself till it's told again.
    const { told } = this;
    this.told = new Uint8Array(this.users.length);
    this.tallied = new Uint8Array(this.users.length);
    told.forEach((was, n) => {
      if (!was || n >= this.edgeLevel.length) return;
      if (this.edgeLevel[n] === 1) this.highTotal[n] += this.time - this.highFrom[n];
      this.edgeLevel[n] = -1;
      this.noteLevel(n);
    });
  }

  /** Finds the 6502s that can run ahead with all that's round them (see machine.ts), and who needs which clock. */
  private joinComputers(at: ReadonlyMap<number, { chip: ChipRun; pin: number }[]>, watched: ReadonlySet<number>): void {
    for (const chip of this.chips) {
      if (chip.model !== OSCILLATOR_MODEL) continue;
      const n = chip.nets[OSCILLATOR_OUT];
      const on = (at.get(n) ?? []).filter((m) => m.chip !== chip);
      const alone = this.users[n] === on.length + 1 && !watched.has(n);
      chip.unheard = alone && on.every((m) => m.chip.model.times?.includes(m.pin));
      const its = chip.state?.module as Oscillator | undefined;
      if (its) its.kept = false;
    }
    if (this.close) return;
    const around = {
      chips: this.chips,
      users: this.users,
      fixed: this.fixed,
      watched,
      mark: (chip: Fitted) => this.mark(chip as ChipRun),
      tally: (n: number, rises: number, high: number, span: number) => {
        if (n < 0) return;
        this.rises[n] += rises;
        if (rises) [this.lastRise[n], this.tallied[n]] = [this.time, 1];
        // As it stands, the circuit counts it as high the whole time or not at all.
        this.highTotal[n] += high - (this.edgeLevel[n] === 1 ? span : 0);
      },
    };
    for (const chip of this.chips)
      if (chip.model.bus) {
        chip.machine = Computer.round(chip, around) ?? undefined;
        chip.machine?.takeUp();
      }
  }

  /** The clock on net `n`: an oscillator's, or a crystal's between there and net `other`. */
  private clockAt(n: number, other: number): Clock | undefined {
    if (n < 0) return undefined;
    const crystal = this.crystals.find(({ a, b }) => (a === n && b === other) || (b === n && a === other));
    if (crystal) return { hz: crystal.hz, from: Infinity };
    const chip = this.chips.find((c) => c.model === OSCILLATOR_MODEL && c.nets[OSCILLATOR_OUT] === n);
    const its = chip?.powered && (chip.state?.module as Oscillator | undefined);
    return its ? { hz: speedOf(chip!.part), from: its.kept ? Infinity : its.from } : undefined;
  }

  /** Counts net `n` going to `level`, as the chip that hands it over says, which can be a little ahead. */
  private noteTold(n: number, level: number, at: number): void {
    const was = this.edgeLevel[n];
    this.told[n] = 1;
    if (was === level) return;
    if (was === 1) this.highTotal[n] += at - this.highFrom[n];
    else if (was === 0) {
      this.rises[n]++;
      this.lastRise[n] = at;
    }
    if (level) this.highFrom[n] = at;
    this.edgeLevel[n] = level;
  }

  /** Finds the I2C buses a microcontroller can work by itself: see I2cBus. */
  private linkI2c(at: ReadonlyMap<number, { chip: ChipRun; pin: number }[]>, watched: ReadonlySet<number>): void {
    // Pull-ups are all that may be on one besides: resistors from it to a rail, with nothing on the way.
    const pulls = new Map<number, number>();
    this.doc?.parts.forEach((part, k) => {
      const [a, b] = this.partNets[k];
      if (PARTS[part.def]?.kind !== 'resistor' || a < 0 || b < 0) return;
      for (const [n, to] of [
        [a, b],
        [b, a],
      ])
        if ((this.rails.get(to) ?? 0) > LOGIC_HIGH) pulls.set(n, (pulls.get(n) ?? 0) + 1);
    });
    const found = new Set<string>();
    for (const first of this.chips) {
      const port = first.model.i2c;
      if (!port) continue;
      const [sda, scl] = [first.nets[port.sda], first.nets[port.scl]];
      const key = `${sda}|${scl}`;
      if (sda < 0 || scl < 0 || sda === scl || found.has(key) || watched.has(sda) || watched.has(scl)) continue;
      found.add(key);
      const on = [at.get(sda) ?? [], at.get(scl) ?? []];
      const parts = on[0].flatMap(({ chip, pin }) => (chip.model.i2c?.sda === pin ? [chip] : []));
      const mcus = on.map((list) => list.filter(({ chip }) => chip.model.taps));
      const [data, clock] = [mcus[0][0], mcus[1][0]];
      if (!data || data.chip !== clock?.chip || mcus.some((list) => list.length !== 1)) continue;
      // Each part has both its pins on it, does nothing else a bus would have to wait for, and nothing else is there.
      const alone = parts.every(
        ({ model, nets }) =>
          nets[model.i2c!.scl] === scl && model.outputs.every((p) => p === model.i2c!.sda || this.users[nets[p]] < 2),
      );
      const users = (n: number): number => this.users[n] - (pulls.get(n) ?? 0);
      if (!alone || users(sda) !== parts.length + 1 || users(scl) !== parts.length + 1) continue;
      data.chip.i2c.push({
        sda: data.pin,
        scl: clock.pin,
        ports: () => parts.flatMap((p) => (p.powered && p.state ? [p.model.i2c!.port(p.state)] : [])),
        tally: (onSda, onScl) => {
          for (const [n, { rises, low }] of [
            [sda, onSda],
            [scl, onScl],
          ] as const) {
            if (rises) [this.lastRise[n], this.tallied[n]] = [this.time, 1];
            this.rises[n] += rises;
            this.highTotal[n] -= low;
          }
        },
      });
    }
  }

  /** What lets `mcu` run `reader`'s controller: `other` finds the pin at the far end of one that goes only there. */
  private screenOn(
    reader: ChipRun,
    mcu: ChipRun,
    { also }: BusReader,
    other: ((pin: number) => { chip: ChipRun; pin: number } | null) | null,
  ): BusLink['screen'] {
    const { show } = reader.model;
    const [reset, command] = (also ?? []).map((pin) => other?.(pin));
    if (!show || reset?.chip !== mcu || command?.chip !== mcu) return undefined;
    return {
      reset: reset.pin,
      command: command.pin,
      show: (tft) => {
        if (reader.powered && reader.state) show(reader.state, tft);
      },
      get state() {
        return reader.powered ? reader.state : null;
      },
    };
  }

  /** Works out which nets the parts that aren't chips join, and which chip inputs are on each. */
  private joinGroups(doc: CircuitDoc, partNets: readonly number[][]): void {
    const group = (this.group = Int32Array.from({ length: this.users.length }, (_, i) => i));
    const root = (n: number): number => {
      while (group[n] !== n) n = group[n] = group[group[n]];
      return n;
    };
    const chipIds = new Set(this.chips.map((c) => c.part.id));
    for (const chip of this.chips)
      for (const [a, b] of chip.model.joins ?? []) {
        const [x, y] = [chip.nets[a], chip.nets[b]];
        if (x >= 0 && y >= 0 && !this.rails.has(x) && !this.rails.has(y)) group[root(x)] = root(y);
      }
    // What an op-amp's inputs do comes out of it.
    for (const chip of this.chips)
      for (const { plus, minus, out } of chip.model.amplifiers?.units ?? []) {
        const nets = [plus, minus, out].map((pin) => chip.nets[pin]).filter((n) => !this.rails.has(n));
        for (let i = 1; i < nets.length; i++) group[root(nets[i])] = root(nets[0]);
      }
    doc.parts.forEach((part, k) => {
      if (chipIds.has(part.id)) return;
      const nets = partNets[k].filter((n) => n >= 0 && !this.rails.has(n));
      for (let i = 1; i < nets.length; i++) group[root(nets[i])] = root(nets[0]);
    });
    for (let n = 0; n < group.length; n++) group[n] = root(n);
    this.findStrangers();
    const inputs = (this.groupInputs = new Map());
    for (const chip of this.chips)
      for (const pin of chip.model.inputs) {
        const n = chip.nets[pin];
        if (n < 0 || this.rails.has(n)) continue;
        let list = inputs.get(group[n]);
        if (!list) inputs.set(group[n], (list = []));
        list.push({ chip, pin });
      }
  }

  /** Finds the chips running ahead of the circuit that nothing leads from one to the other of, not even through others. */
  private findStrangers(): void {
    this.strangers.clear();
    const ahead = this.chips.filter((c) => c.model.ahead);
    if (ahead.length < 2) return;
    const reach = [...this.group];
    const root = (n: number): number => {
      while (reach[n] !== n) n = reach[n] = reach[reach[n]];
      return n;
    };
    const netsOf = (chip: ChipRun): number[] => [...chip.nets].filter((n, pin) => pin && n >= 0 && !this.rails.has(n));
    for (const chip of this.chips) {
      if (chip.model.ahead) continue;
      const [first, ...rest] = netsOf(chip);
      for (const n of rest) reach[root(n)] = root(first);
    }
    const circles = new Map(ahead.map((chip) => [chip, new Set(netsOf(chip).map(root))]));
    for (const [chip, circle] of circles)
      this.strangers.set(
        chip,
        new Set(ahead.filter((other) => other !== chip && ![...circle].some((n) => circles.get(other)!.has(n)))),
      );
  }

  private answers(chip: ChipRun, pin: number): boolean {
    const n = chip.nets[pin];
    if (n < 0 || this.rails.has(n)) return false;
    // Another input of its own, or a chip that could drive something in answer: a screen that only reads can't.
    return !!this.groupInputs
      .get(this.group[n])
      ?.some((m) => (m.chip === chip ? m.pin !== pin : m.chip.model.outputs.length > 0));
  }

  private eeprom(part: PartDoc): { bytes: Uint8Array; source: string | undefined } {
    let entry = this.nvram.get(part.id);
    const saved = part[memoryField(part)];
    if (!entry || entry.source !== saved) {
      const model = modelOf(part);
      entry = { bytes: decodeBytes(saved, model?.nonvolatile ?? model?.eeprom ?? 0), source: saved };
      this.nvram.set(part.id, entry);
      const chip = this.chips.find((c) => c.part.id === part.id);
      if (chip?.state) chip.state.mem = entry.bytes;
    }
    return entry;
  }

  private keepState(): void {
    const net = this.net;
    if (!net) return;
    net.advanceTo(this.time);
    this.capVolts.clear();
    for (const c of this.caps) this.capVolts.set(c.id, net.capacitorVolts(c.index));
    this.coilAmps.clear();
    for (const c of this.coils) this.coilAmps.set(c.id, net.coilAmps(c.index));
    this.memory.clear();
    for (const chip of this.chips) {
      if (chip.powered && chip.state) {
        this.memory.set(chip.part.id, {
          model: chip.model,
          state: chip.state,
          drives: chip.drives.slice(),
          levels: chip.levels.slice(),
          prev: chip.prev.slice(),
          pullups: chip.pullups.slice(),
          pulldowns: chip.pulldowns.slice(),
          amplifiers: chip.amplifiersDo(),
        });
      }
    }
  }

  private resetWindow(): void {
    this.windowStart = this.time;
    this.windowCharge = new Float64Array(this.lights.length);
    this.average = null;
  }

  private mark(chip: ChipRun): void {
    if (chip.dirty) return;
    chip.dirty = true;
    this.dirty.push(chip);
  }

  private readonly touched = (n: number): void => {
    for (const chip of this.readers[n]) this.mark(chip);
    this.noteLevel(n);
  };

  private resetEdges(count: number): void {
    this.edgeLevel = new Int8Array(count).fill(-1);
    this.edgePeak = new Float64Array(count);
    this.rises = new Float64Array(count);
    this.lastRise = new Float64Array(count).fill(NaN);
    this.highFrom = new Float64Array(count);
    this.highTotal = new Float64Array(count);
    this.generation++;
  }

  /**
   * Counts net `n` going high or low. It goes high by getting to a logic high and a volt or more up from
   * where it was, and low by the same the other way, so a TTL output held down to 1.8 V by an LED counts,
   * and so does a timing capacitor swinging between 1/3 and 2/3 of the supply, but a level that only
   * sags under a load doesn't. Floating changes nothing.
   */
  private noteLevel(n: number, v = this.net!.volts[n], at = this.time): void {
    if (Number.isNaN(v)) return;
    const was = this.edgeLevel[n];
    if (was >= 0 && this.told[n]) return;
    const high = v >= LOGIC_HIGH;
    if (was < 0) {
      this.edgeLevel[n] = high ? 1 : 0;
      this.edgePeak[n] = v;
      this.highFrom[n] = at;
    } else if (was === 1) {
      if (!high && v <= this.edgePeak[n] - EDGE_SWING) {
        this.highTotal[n] += at - this.highFrom[n];
        this.edgeLevel[n] = 0;
        this.edgePeak[n] = v;
      } else if (v > this.edgePeak[n]) this.edgePeak[n] = v;
    } else if (high && v >= this.edgePeak[n] + EDGE_SWING) {
      this.rises[n]++;
      this.lastRise[n] = this.highFrom[n] = at;
      this.edgeLevel[n] = 1;
      this.edgePeak[n] = v;
    } else if (v < this.edgePeak[n]) this.edgePeak[n] = v;
  }

  /** How many nets the edges are counted on (0 with the power off). */
  get edgeNets(): number {
    return this.rises.length;
  }

  /** Net `n`'s edge count so far: times it went high, when it last did (NaN never), seconds spent high. */
  edges(n: number): { rises: number; lastRise: number; high: number } {
    const high = this.highTotal[n] + (this.edgeLevel[n] === 1 ? this.time - this.highFrom[n] : 0);
    return { rises: this.rises[n], lastRise: this.lastRise[n], high };
  }

  /**
   * Whether net `n` has edges that are only counted: the circuit isn't gone through them, so whatever voltage it's at
   * between two of them says nothing.
   */
  onlyCounted(n: number): boolean {
    return !!(this.told[n] || this.tallied[n]);
  }

  /** Lets the chips react, a gate delay at a time, until nothing changes. False if it never stops. */
  private settle(): boolean {
    const net = this.net!;
    let loads = 0;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      net.solveDirty(this.time, this.touched);
      if (!this.dirty.length) {
        if (!this.draws.length || ++loads > 8 || !this.load()) return true;
        continue;
      }
      // Every chip in a pass sees the same voltages, then they all change together.
      const list = this.dirty;
      this.dirty = this.spare;
      this.spare = list;
      for (const chip of list) {
        chip.dirty = false;
        this.step(chip);
      }
      list.length = 0;
    }
    for (const chip of this.dirty) chip.dirty = false;
    this.dirty.length = 0;
    return false;
  }

  /** A CPU's pins on the falling edge of its clock, as one row of its bus log. */
  private logBus(chip: ChipRun, tap: BusTap): void {
    const bit = (pin: number): number => (chip.drives[pin] >= 0 ? chip.drives[pin] : chip.levels[pin]);
    const word = (pins: readonly number[]): number => pins.reduce((acc, p, i) => acc | (bit(p) << i), 0);
    const state = chip.state!;
    if (!state.bus) state.bus = [];
    state.cycles = (state.cycles ?? 0) + 1;
    state.bus.push({
      t: this.time,
      n: state.cycles,
      addr: word(tap.addr),
      data: word(tap.data),
      read: bit(tap.rw) === 1,
      sync: tap.sync !== undefined && bit(tap.sync) === 1,
    });
    if (state.bus.length > BUS_LOG_MAX) state.bus.splice(0, BUS_LOG_MAX / 2);
  }

  /** One gate delay for one chip. */
  private step(chip: ChipRun): void {
    const { model, fam } = chip;
    const net = this.net!;
    const gnd = model.passive ? 0 : net.volts[chip.nets[model.gnd]];
    const vcc = model.passive ? 0 : net.volts[chip.nets[model.vcc]] - gnd;
    if (!model.passive && !(vcc > supplyOf(model).off)) {
      if (chip.powered || chip.state) {
        chip.powered = false;
        chip.state?.board?.close();
        chip.state = null;
        chip.drives.fill(-1);
        chip.feed(false);
        this.applySlots(chip, 0, 0);
        this.rewatch(chip);
      }
      model.joins?.forEach((_, k) => chip.join(k, 0));
      model.rest?.(chip);
      return;
    }
    chip.gnd = gnd;
    chip.vcc = vcc;
    chip.feed(true);
    // A Schmitt input floating in its dead band should read high, like a floating TTL input, so start high.
    if (model.schmitt && !chip.powered) chip.levels.fill(1);
    chip.prev.set(chip.levels);
    const middle = middleOf(chip);
    for (const pin of model.inputs) {
      const v = chip.volts(pin);
      if (Number.isFinite(v)) chip.levels[pin] = v > switchPoint(chip, pin, middle) ? 1 : 0;
      // A floating TTL input reads high; a floating CMOS input is anyone's guess, call it low.
      else if (!chip.powered || !model.holds?.includes(pin)) chip.levels[pin] = fam.input ? 1 : 0;
    }
    if (!chip.powered || !chip.state) {
      chip.powered = true;
      const initial = model.init?.() ?? {};
      // A volatile RAM part may carry a base64 power-on image. This seeds its
      // contents once at power-up; normal writes still change the live RAM.
      if (initial.mem && chip.part.initialMemory && !model.nonvolatile) {
        const mask = chip.part.def === '74LS189' ? 0x0f : 0xff;
        initial.mem = Uint8Array.from(
          decodeBytes(chip.part.initialMemory, initial.mem.length),
          (value) => value & mask,
        );
      }
      chip.state = { q: 0, latch: 0, addr: 0, ...initial };
      if (model.nonvolatile || model.eeprom) chip.state.mem = this.eeprom(chip.part).bytes;
      // Waking up isn't an edge.
      chip.prev.set(chip.levels);
    }
    // Log the cycle that has just ended, before eval lets the CPU advance and drive the next address.
    if (model.bus && chip.fell(model.bus.clock)) this.logBus(chip, model.bus);
    model.eval(chip, chip.state);
    this.applySlots(chip, vcc, gnd);
    this.rewatch(chip);
  }

  /**
   * What each chip takes from a supply that nothing holds, such as a regulator's output, so that what's behind it
   * feels it: a resistance that takes as much. True if any of it has changed enough to matter.
   */
  private load(): boolean {
    let changed = false;
    for (const d of this.draws) {
      const { chip, branch } = d;
      let amps = 0;
      if (chip.powered) {
        amps = idleAmps(chip.model) + chip.given(false);
        for (const slot of chip.slots) if (slot >= 0) amps += Math.max(0, this.net!.slotCurrent(slot));
      }
      if (Math.abs(amps - d.amps) <= Math.max(1e-4, 0.02 * d.amps) && amps > 0 === d.amps > 0) continue;
      d.amps = amps;
      changed = true;
      this.net!.setBranch(branch, amps && amps / chip.vcc);
    }
    return changed;
  }

  /** Its thresholds may have moved (hysteresis, the 555's control voltage): predict again where it's watched. */
  private rewatch(chip: ChipRun): void {
    for (const pin of chip.model.inputs) {
      const n = chip.nets[pin];
      if (n >= 0) this.net!.watchChanged(n);
    }
  }

  /** Chip outputs, TTL inputs and internal pulls, as Thevenin sources on their nets. */
  private applySlots(chip: ChipRun, vcc: number, gnd: number): void {
    const net = this.net!;
    const { fam } = chip;
    const on = chip.powered && Number.isFinite(vcc) && Number.isFinite(gnd);
    for (let pin = 1; pin < chip.slots.length; pin++) {
      const s = chip.slots[pin];
      if (s < 0) continue;
      const d = chip.drives[pin];
      const bias = chip.bias[pin];
      if (!on) net.setSlot(s, 0, 0);
      else if (d === 1) net.setSlot(s, 1 / fam.roh(vcc), gnd + fam.voh(vcc));
      else if (d === 0) net.setSlot(s, 1 / fam.rol(vcc), gnd + fam.vol);
      else if (chip.pullups[pin] || chip.pulldowns[pin]) {
        // Both at once hold the pin where it is.
        const up = chip.pulldowns[pin] ? chip.pullups[pin] && chip.levels[pin] : 1;
        const own = 1 / fam.pull;
        const volts = up ? fam.voh(vcc) : 0;
        if (!bias) net.setSlot(s, own, gnd + volts);
        // What else holds it pulls beside its own.
        else net.setSlot(s, own + bias.g, gnd + (own * volts + bias.g * bias.volts(vcc)) / (own + bias.g));
      } else if (chip.isInput[pin] && fam.input) {
        const knee = gnd + fam.input.volts;
        net.setSlot(s, chip.volts(pin) > knee ? fam.input.leak : fam.input.g, knee);
      } else if (bias) net.setSlot(s, bias.g, gnd + bias.volts(vcc));
      else net.setSlot(s, 0, 0);
    }
  }

  /** Where each watched pin on a net switches, for predicting when a capacitor gets there. */
  private readonly thresholdsOf = (n: number, out: number[]): void => {
    if (this.stops.has(n)) out.push(LOGIC_HIGH, LOGIC_LOW);
    const volts = this.net!.volts;
    for (const { chip, pin } of this.watched[n]) {
      const gnd = chip.model.passive ? 0 : volts[chip.nets[chip.model.gnd]];
      if (!Number.isFinite(gnd) || (chip.model.passive && !chip.model.thresholds)) continue;
      if (pin === chip.model.vcc) {
        out.push(gnd + supplyOf(chip.model).off);
        continue;
      }
      if (!chip.powered) continue;
      if (chip.model.thresholds) for (const v of chip.model.thresholds(pin, chip)) out.push(gnd + v);
      else {
        // Several of a family on one net switch at the same voltage: it's looked for once.
        const at = gnd + switchPoint(chip, pin, middleOf(chip));
        if (!out.includes(at)) out.push(at);
      }
      if (chip.model.crossings && chip.state) for (const v of chip.model.crossings(pin, chip.state)) out.push(gnd + v);
    }
  };

  /**
   * Remembers each problem to keep at its worst and puts back the ones not happening right now, so a
   * problem that comes and goes with a blinking output stays listed instead of flickering.
   */
  private keepListed(problems: Problem[]): void {
    const now = new Set<string>();
    for (let i = 0; i < problems.length; i++) {
      const p = problems[i];
      if (p.keep === undefined) continue;
      // Same part, same kind of problem. A measured one's kind is its message up to the reading.
      const key = `${p.partId ?? ''}|${p.keep > 0 ? p.message.split(':')[0] : p.message}`;
      const kept = this.kept.get(key);
      if (!kept || p.keep > kept.amount) this.kept.set(key, { problem: p, amount: p.keep });
      else problems[i] = kept.problem;
      now.add(key);
    }
    for (const [key, kept] of this.kept) if (!now.has(key)) problems.push(kept.problem);
  }

  /** Whether a chip with power, other than this one, has an output on a net, on now or not. */
  private canDrive(net: number, but: ChipRun): boolean {
    return this.chips.some(
      (chip) => chip !== but && chip.powered && chip.model.outputs.some((pin) => chip.nets[pin] === net),
    );
  }

  /** Finds chips without power, inputs left open and outputs that clash. Returns the nets of the clashes. */
  private diagnose(readings: Map<Id, ChipReading>, problems: Problem[]): Set<number> {
    const clashes = new Set<number>();
    const volts = this.net!.volts;
    const drivers = new Map<number, { chip: ChipRun; pin: number; value: number }[]>();
    for (const chip of this.chips) {
      const def = PARTS[chip.part.def];
      const reading = readings.get(chip.part.id);
      if (!reading) continue;
      const board = boardOf(def);
      if (!chip.powered && chip.part.unplugged && board) {
        // What's wrong with what it's given has been said.
        if (problems.some((p) => p.partId === chip.part.id)) continue;
        // What's wired to it takes more than VIN has to give.
        if (this.byVin.has(chip.part.id)) {
          const got = volts[chip.nets[chip.model.vcc]] - volts[chip.nets[chip.model.gnd]] || 0;
          const msg = `Supply too low: its ${pinOf(board, board.v5)} pin is at ${got.toFixed(1)} V.`;
          reading.problems.push(msg);
          problems.push({ partId: chip.part.id, message: msg });
          continue;
        }
        const { feed, jack, v5 } = board;
        const { gnd } = chip.model;
        const above = (pin: number): number => volts[chip.nets[pin]] - volts[chip.nets[gnd]];
        const wrong = [feed.pin, v5].find((pin) => above(pin) <= -NO_SUPPLY);
        const msg = wrong
          ? `Supply backwards: ${pinAt(board, wrong)} is on − and ${pinAt(board, gnd)} is on +.`
          : `No power: its USB is unplugged. Plug it in, ${jack ? 'use its barrel jack, ' : ''}or wire ${feed.volts} to ${pinAt(board, feed.pin)}.`;
        reading.problems.push(msg);
        // The wrong way round harms it, so that one stays listed.
        problems.push({ partId: chip.part.id, message: msg, ...(wrong ? { keep: -above(wrong) } : {}) });
        continue;
      }
      if (def?.kind !== 'dip' && !isAtmega(def) && def?.kind !== 'lcd' && def?.kind !== 'module') continue;
      if (!chip.powered) {
        const { vcc: plus, gnd: minus } = chip.model;
        const [plusName, minusName] = [plus, minus].map((pin) => def.pinNames[pin - 1]);
        const across = volts[chip.nets[plus]] - volts[chip.nets[minus]];
        const backwards = across <= -NO_SUPPLY;
        // One that a program feeds from a pin is off because the program has it off.
        if (Math.abs(across) < NO_SUPPLY && this.heldLow(chip.nets[plus])) continue;
        const msg = backwards
          ? `Supply backwards: ${plusName} (pin ${plus}) is on − and ${minusName} (pin ${minus}) is on +.`
          : across >= NO_SUPPLY
            ? `Supply too low: ${across.toFixed(1)} V, needs ${supplyOf(chip.model).min} V.`
            : `No power. ${plusName} is pin ${plus}, ${minusName} is pin ${minus}.`;
        reading.problems.push(msg);
        // The wrong way round harms it, so that one stays listed.
        problems.push({ partId: chip.part.id, message: msg, ...(backwards ? { keep: -across } : {}) });
        continue;
      }
      if (def.kind === 'lcd' || def.kind === 'module') continue;
      if (def.kind === 'dip' && !chip.fam.input && chip.model.family !== 'NE555' && !chip.model.passive) {
        // One that another chip can drive is wired: a bus nobody is on just now, as between two clocks.
        const floating = chip.model.inputs.filter(
          (pin) =>
            chip.drives[pin] < 0 &&
            !Number.isFinite(volts[chip.nets[pin]]) &&
            !chip.model.spare?.includes(pin) &&
            !this.canDrive(chip.nets[pin], chip),
        );
        if (floating.length) {
          const msg = `Input${floating.length > 1 ? 's' : ''} not connected: pin${floating.length > 1 ? 's' : ''} ${floating.join(', ')}.`;
          reading.problems.push(msg);
          problems.push({ partId: chip.part.id, message: msg });
        }
      }
      for (const pin of chip.model.outputs) {
        const value = chip.drives[pin];
        if (value < 0) continue;
        const n = chip.nets[pin];
        const list = drivers.get(n);
        if (list) list.push({ chip, pin, value });
        else drivers.set(n, [{ chip, pin, value }]);
      }
    }
    const name = ({ chip, pin }: { chip: ChipRun; pin: number }): string => {
      const board = boardOf(PARTS[chip.part.def]);
      return board?.named ? `${board.name} ${pinOf(board, pin)}` : `${chip.part.def} pin ${pin}`;
    };
    for (const [n, list] of drivers) {
      const supply = this.rails.get(n);
      if (supply !== undefined) {
        // An output wired straight to a rail fights the power supply whenever it disagrees.
        for (const d of list) {
          const plus = supply > d.chip.gnd;
          if ((plus ? 1 : 0) === d.value) continue;
          const msg = `${name(d)} drives ${d.value ? 'high' : 'low'}, wired to ${plus ? '+' : '−'}.`;
          readings.get(d.chip.part.id)!.problems.push(msg);
          problems.push({ partId: d.chip.part.id, message: msg, keep: 0 });
          clashes.add(n);
        }
        continue;
      }
      const high = list.find((d) => d.value === 1);
      const low = list.find((d) => d.value === 0);
      if (!high || !low) continue;
      const msg = `Outputs fighting: ${name(high)} high, ${name(low)} low.`;
      for (const d of [high, low]) readings.get(d.chip.part.id)!.problems.push(msg);
      problems.push({ partId: high.chip.part.id, message: msg, keep: 0 });
      clashes.add(n);
    }
    return clashes;
  }

  /** Whether a microcontroller's pin is what keeps net `n` low. */
  private heldLow(n: number): boolean {
    return this.chips.some(
      ({ part, model, nets, drives, powered }) =>
        powered && !!boardOf(PARTS[part.def]) && model.outputs.some((pin) => nets[pin] === n && drives[pin] === 0),
    );
  }
}
