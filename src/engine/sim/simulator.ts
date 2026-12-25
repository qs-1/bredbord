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
  formatWatts,
  LED_VF,
  PARTS,
  powerSideVolts,
  SEGMENT_PINS,
  speedOf,
  TFT_PINS,
  type DiodeDef,
  type PartDef,
  type TransistorDef,
  windingOhms,
} from '../parts';
import { burntText, isDead, pinIsDead, shortedLegs, tooMuch, type Death } from '../burnt';
import {
  BACKWARDS_LIMIT,
  BASE_LIMIT,
  COIL_WATTS,
  KICK_VOLTS,
  LED_LIMIT,
  LED_MADE,
  MAX_OUT_AMPS,
  MAX_VCC,
  PIN_BEARS,
  RAIL_AMPS,
  RESISTOR_STANDS,
  REVERSE_LIMIT,
  SLOWLY,
  TAKES,
  wear,
  type Strain,
} from '../limits';
import { decodeBytes, encodeBytes } from '../roms';
import { soundKey } from '../sounds';
import { levelsOf, sourcesOf, type Source } from '../sources';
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
} from './chips';
import { Ear, EAR_WIDTH } from './ear';
import { Network, type NetCurve } from './electrical';
import { Computer, readLog, type Fitted } from './machine';
import { OSCILLATOR_MODEL, OSCILLATOR_OUT, type Oscillator } from './oscillator';
import { AMP_MODEL, type AmpState } from './amp';
import { boardOf, BOARDS, isBoard, pinOf } from '../boards';
import { BOARD_REGULATORS } from './board-power';
import { ESP32_MODEL, Esp32Run } from './esp32/chip';
import type { BoardWeb } from './esp32/web';
import { NANO_LED_HEADER, NANO_MODEL } from './nano';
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
/** Current at which an LED looks fully bright. */
const LED_FULL = 0.012;
/** What's left of a part that's a short circuit now, siemens. */
const G_SHORTED = 10;
/**
 * How often what's getting too much is looked at, seconds of circuit time. Each look comes a bit sooner or later than
 * that, so that one in step with a fast PWM doesn't take it for always on or always off.
 */
const WEAR_EVERY = 0.05;
/** Logic inputs switch this far either side of their threshold, so a slow edge can't chatter. */
const HYSTERESIS = 0.02;
/** Halfway between high and low for a chip's inputs, volts above its ground: the same for all of them. */
const middleOf = (chip: ChipRun): number => (chip.model.schmitt ? NaN : chip.fam.threshold(chip.vcc));
/** Volts above the chip's ground at which an input reading `chip.levels[pin]` flips; `middle` as `middleOf` has it. */
function switchPoint(chip: ChipRun, pin: number, middle: number): number {
  const { schmitt } = chip.model;
  if (schmitt) return chip.levels[pin] ? schmitt.fall : schmitt.rise;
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

/** Adds a diode; returns its index in the network, and that of what conducts backwards in a Zener. */
function addDiode(net: Network, def: DiodeDef, nets: readonly number[]): { forward: number; back: number } {
  const forward = net.addDiode(nets[0], nets[1], def.vf, 1 / def.ohms, def.curve && { ...def.curve, volts: 0 });
  return { forward, back: def.zener ? net.addDiode(nets[1], nets[0], def.zener, 1 / ZENER_OHMS) : -1 };
}

/** How many of a part's pins lead nowhere inside it any more. */
const lostPins = (part: PartDoc): number => (isDead(part) ? 0 : (part.burnt?.length ?? 0));

/** The nets of a part's legs, but for those burnt out on their own: each leads to `nowhere`, a net with nothing else on it. */
const livePins = (part: PartDoc, nets: number[], nowhere: () => number): number[] =>
  part.burnt ? nets.map((n, i) => (n >= 0 && pinIsDead(part, i + 1) ? nowhere() : n)) : nets;

/** What's left of a dead part: nothing, or a short circuit between two of its legs. */
function addDead(net: Network, def: PartDef, nets: readonly number[]): void {
  const legs = shortedLegs(def);
  if (legs) net.addBranch(nets[legs[0]], nets[legs[1]], G_SHORTED);
}

/** Adds a transistor (legs emitter, base, collector); returns its index in the network. */
function addTransistor(net: Network, def: TransistorDef, nets: readonly number[]): number {
  return net.addTransistor(nets[2], nets[1], nets[0], {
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
      addDiode(net, def, nets);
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
  let count = src + 1;
  const [first, lost] = [count, doc.parts.reduce((n, p) => n + lostPins(p), 0)];
  const net = new Network(
    first + lost,
    new Map([
      [com, 0],
      [src, source.volts],
    ]),
  );
  net.addBranch(src, v, 1 / source.ohms);
  doc.parts.forEach((part, k) => {
    const def = PARTS[part.def];
    if (!def || partNets[k].some((n) => n < 0)) return;
    if (isDead(part)) return addDead(net, def, partNets[k]);
    const nets = livePins(part, partNets[k], () => count++);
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
 * What there is across a coil besides: the little its turns and its core leak, as one resistance. It's all that's in
 * the way of the current when a switch opens, so it says how high the voltage goes. A real one is held back about as
 * much by the capacitance between its turns, some 20 pF.
 */
const looseOhms = (henries: number): number => Math.sqrt(henries / 20e-12);
const kick = (volts: number): string => Number(volts.toPrecision(2)).toLocaleString('en-US');
const milliamps = (amps: number): string => `${(amps * 1000).toFixed(0)} mA`;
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
  ANALOG: 0.001,
};
/** More events than this within a microsecond of circuit time means it's switching too fast to follow. */
const ZENO_EVENTS = 20000;
const noop = (): void => {};
/** How close (as a fraction of the limit) a bench supply holds its current before it counts as at the limit. */
const CC_TOLERANCE = 0.002;
/** While a supply holds its current, how soon it looks again (seconds), and the longest it waits once steady. */
const CC_RECHECK = 1e-4;
const CC_RECHECK_MAX = 0.05;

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
  /** It's too late for this one: it has burnt out and needs replacing, or it has cut out till the power has been off. */
  gone?: 'burnt' | 'cut';
}

/** Something in a part that's getting more than it stands, and what to say of it. */
interface Harm extends Strain {
  id: Id;
  message: string;
  /** It only counts once it has lasted. */
  lasts?: true;
  /** It's worth saying, but the part bears it. */
  bears?: boolean;
}
const keyOf = ({ id, by, pin }: { id: Id; by: string; pin?: number }): string => `${id}|${by}|${pin ?? ''}`;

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
  /** The L LED (pin 13) and the TX LED; a Pico's LED (GP25). */
  led: boolean;
  tx: boolean;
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
    const spec = model.amplifiers;
    this.amplifiers = (spec?.units ?? []).map(({ plus, minus, out }) => ({
      index: network.addAmp(nets[plus], nets[minus], nets[out], spec!.gain, 1 / spec!.ohms, spec!),
      bias: [nets[plus], nets[minus]].map((n) => network.addSlot(n)),
    }));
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

  gives(k: number): number {
    return this.network.ampCurrent(this.amplifiers[k].index, this.network.steady);
  }

  /** Gives its amplifiers their supply as it is now, or none. */
  feed(on: boolean): void {
    const spec = this.model.amplifiers;
    if (!spec) return;
    const { gnd, vcc } = this;
    const { high, low, mid, source, sink } = spec.limits(vcc);
    for (const { index, bias } of this.amplifiers) {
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

  wrote(): void {
    this.onWrite(this.part.id);
  }
}

interface Remembered {
  /** What kind of chip it was: another kind with the same id (a different circuit, put on a desk that's on) starts afresh. */
  model: ChipModel;
  /** And one put in for a dead one starts afresh too. */
  renewed: number | undefined;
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
  /** The pin that's its alone, if it's one of several. */
  pin?: number;
}

/** Where a part keeps what its memory holds with the power off. */
/** How a part that's a chip behaves: a DIP's, or a Nano's, which is a board with a chip on it. */
/** Boards and modules with a chip on them, by kind. */
const BOARD_MODELS: Partial<Record<PartDef['kind'], ChipModel>> = {
  nano: NANO_MODEL,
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
  private rectifiers: { id: Id; def: DiodeDef; forward: number; back: number }[] = [];
  /** Every diode whose current is averaged over time: the lights' first, then both ways of each of those. */
  private measured: readonly number[] = [];
  private staticProblems: Problem[] = [];
  private resistors: { id: Id; a: number; b: number; ohms: number; watts: number }[] = [];
  private crystals: { a: number; b: number; hz: number }[] = [];
  /** Whether everything is to go by on its wires, for looking at it a moment at a time. */
  private close = false;
  /** Power pins of boards that give only so much, and since when each has given more. */
  private feeds: { partId: Id; pin: number; net: number; name: string; amps: number; cuts: string }[] = [];
  /** Since when each part has had more than it can take for good. One switched on for a moment at a time isn't hot. */
  private hotSince = new Map<string, number>();

  // ---- what burns out ----

  /** How much of its life each thing that's getting too much has used up, 0 to 1. */
  private readonly worn = new Map<string, number>();
  /** What each of those got when it was last looked at. */
  private strained = new Map<string, number>();
  /** What has cut out, by part and pin, and what's said of it, till the power has been off. */
  private readonly trips = new Map<string, { id: Id; message: string; at: number }>();
  /** What has gone since somebody last asked. */
  private gone: { dead: Death[]; cut: boolean } = { dead: [], cut: false };
  private burns = false;
  private wornAt = 0;
  private wornCharge = new Float64Array(0);
  private looksAt = Infinity;
  private looks = 0;
  /** Problems to keep listed, seen since the last rebuild, by part and kind, each at its worst. */
  private kept = new Map<string, { problem: Problem; amount: number }>();
  /**
   * Bench supplies in use. Each holds its + at the set voltage until the circuit would draw more than
   * the limit, then lowers it to hold the current at the limit (`volts` is what it's giving now).
   * `shorted`: its leads are joined.
   */
  private supplies: SupplyRun[] = [];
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
    this.worn.clear();
    this.strained.clear();
    this.trips.clear();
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

  private build(doc: CircuitDoc, conn: Connectivity, pressed: ReadonlySet<Id>, on?: boolean): void {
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
    for (const nets of partNets) for (const n of nets) if (n >= 0) users[n]++;
    // A supply's, a meter's or a generator's lead counts too.
    for (const id of [...(doc.supplies ?? []), ...(doc.meters ?? []), ...(doc.generators ?? [])].map((x) => x.id))
      for (const hole of ['+', '-', 'COM', 'V', 'mA', 'A', 'OUT', 'GND']) {
        const n = netOf({ board: id, hole });
        if (n >= 0 && n < users.length) users[n]++;
      }

    if (on === false) this.trips.clear();
    for (const [key, { id }] of this.trips) {
      const part = doc.parts.find((p) => p.id === id);
      // Its USB is good again once it has been unplugged, and its regulator once the board is back on its USB.
      const ofBoard = isBoard(PARTS[part?.def ?? '']?.kind);
      if (!part || (ofBoard && !!part.unplugged !== key.includes('/'))) this.trips.delete(key);
    }
    const problems: Problem[] = doc.parts.flatMap((part) =>
      (part.burnt ?? []).map((b) => ({
        partId: part.id,
        message: burntText(part, b),
        keep: b.at,
        gone: 'burnt' as const,
      })),
    );
    for (const { id, message, at } of this.trips.values())
      problems.push({ partId: id, message, keep: at, gone: 'cut' });
    const runs = (part: PartDoc): boolean =>
      !isDead(part) &&
      !this.usbHasCut(part) &&
      (PARTS[part.def]?.kind === 'power' ? !!(on ?? (part.state ?? 0) & 1) : on !== false);
    // A Nano and a Pico are powered over USB whenever the simulation runs, and their pins power the board.
    const sources = sourcesOf(doc, conn, runs)
      .filter((s) => (s.kind !== 'supply' && s.kind !== 'generator') || on !== false)
      .map((s) => this.lessCut(s, doc));
    const levels = levelsOf(sources, doc, conn);
    const fixed = new Map([...levels.volts].map(([root, volts]) => [netIndex.get(root)!, volts]));
    this.rails = new Map([...levels.near].map(([root, volts]) => [netIndex.get(root)!, volts]));
    const before = this.supplies;
    this.supplies = [];
    this.generators = [];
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
    this.rectifiers = [];
    this.measured = [];
    this.resistors = [];
    this.crystals = [];
    this.feeds = [];
    this.draws = [];
    this.boardOf.clear();
    this.hotSince.clear();
    for (const id of this.nvram.keys()) if (!doc.parts.some((p) => p.id === id)) this.nvram.delete(id);

    if (!live) {
      // Without power every chip forgets, and capacitors drain away.
      this.net = null;
      this.memory.clear();
      this.capVolts.clear();
      this.coilAmps.clear();
      this.worn.clear();
      this.strained.clear();
      this.resetWindow();
      this.resetEdges(0);
      return;
    }

    // Each pin that's burnt out has a net of its own, with nothing but that pin on it.
    let nowhere = netIndex.size;
    const lost = doc.parts.reduce((n, p) => n + lostPins(p), 0);
    if (lost) {
      this.users = new Int32Array(nowhere + lost + 1).fill(1, nowhere, nowhere + lost);
      this.users.set(users.subarray(0, nowhere));
    }
    // Each inductor has a net of its own inside it, between its winding and that wire's resistance.
    let inside = nowhere + lost;
    const count = inside + doc.parts.filter((p) => PARTS[p.def]?.kind === 'inductor').length;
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
      if (!def || partNets[k].some((n) => n < 0)) return;
      if (isDead(part)) return addDead(net, def, partNets[k]);
      const nets = livePins(part, partNets[k], () => nowhere++);
      const feed = (pin: number, name: string, amps: number, cuts: string): void => {
        if (runs(part) && !this.hasCut(part.id, pin))
          this.feeds.push({ partId: part.id, pin, net: nets[pin - 1], name, amps, cuts });
      };
      switch (def.kind) {
        case 'resistor':
          this.resistors.push({ id: part.id, a: nets[0], b: nets[1], ohms: part.value ?? 470, watts: def.watts });
          addPassive(net, part, def, nets, pressed);
          break;
        case 'power':
          for (const side of [0, 1] as const)
            if (powerSideVolts(part.state, side) !== null)
              feed(side * 2 + 1, 'the power module', RAIL_AMPS.module, side ? 'Its bottom side' : 'Its top side');
          break;
        case 'diode':
          this.rectifiers.push({ id: part.id, def, ...addDiode(net, def, nets) });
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
          if (model) this.addChip(part, model, nets);
          break;
        }
        case 'nano':
        case 'pico':
        case 'esp32': {
          const board = BOARDS[def.kind];
          if (part.unplugged) this.addRegulators(part, BOARD_REGULATORS[def.kind], board.gnd, nets);
          else {
            const [v5, v3] = [pinOf(board, board.v5), pinOf(board, board.v3)];
            feed(board.v5, `the ${board.name}’s ${v5} pin`, RAIL_AMPS.usb, 'Its USB');
            feed(board.v3, `the ${board.name}’s ${v3} pin`, board.amps3, `Its ${v3} pin`);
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
          if (def.id === 'usb-serial')
            feed(USB_SERIAL_PIN.vcc, 'the serial adapter’s VCC pin', RAIL_AMPS.usb, 'Its USB');
          if (model && !this.hasCut(part.id)) this.addChip(part, model, nets);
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
            pin: anode,
          });
          break;
        }
        case 'tft': {
          const { vf, ohms } = TFT_BACKLIGHT;
          this.lights.push({
            id: part.id,
            diode: net.addDiode(nets[TFT_PINS.led - 1], nets[TFT_PINS.gnd - 1], vf, 1 / ohms),
            segment: 0,
            pin: TFT_PINS.led,
          });
          this.addChip(part, TFT_MODEL, nets);
          break;
        }
        default:
          addPassive(net, part, def, nets, pressed, (diode, segment) =>
            this.lights.push({
              ...{ id: part.id, diode, segment },
              ...(segment < 0 ? {} : { pin: def.kind === 'display' ? SEGMENT_PINS[segment] : segment + 1 }),
            }),
          );
      }
    });
    this.measured = [
      ...this.lights.map((l) => l.diode),
      ...this.rectifiers.flatMap(({ forward, back }) => (back < 0 ? [forward] : [forward, back])),
    ];
    this.contacts = contacts;
    this.chatter();
    // Each meter's current jacks are joined to COM through its shunts, whatever its dial says, and its V jack lets a
    // little through.
    for (const meter of doc.meters ?? []) {
      const com = netOf({ board: meter.id, hole: 'COM' });
      const volts = netOf({ board: meter.id, hole: 'V' });
      if (com >= 0 && volts >= 0 && volts !== com) net.addLoad(volts, com, 1 / METER_OHMS);
      for (const [hole, ohms] of [
        ['mA', SHUNT_MA],
        ['A', SHUNT_A],
      ] as const) {
        const n = netOf({ board: meter.id, hole });
        if (com >= 0 && n >= 0 && n !== com) net.addBranch(n, com, 1 / ohms);
      }
    }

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
    this.startWear();
    this.watcher?.();
  }

  /** Whether parts burn out from getting too much, rather than only being warned about. */
  get burning(): boolean {
    return this.burns;
  }
  set burning(on: boolean) {
    if (on === this.burns) return;
    this.burns = on;
    this.worn.clear();
    this.strained.clear();
    if (!on) this.trips.clear();
    this.startWear();
  }

  /**
   * What has burnt out since this was last asked, for the document (`burn`), and whether something has cut out. After
   * either the circuit is to be put together again.
   */
  takeGone(): { dead: Death[]; cut: boolean } {
    const { gone } = this;
    this.gone = { dead: [], cut: false };
    return gone;
  }

  /** Counts from here on what each part gets. */
  private startWear(): void {
    const { net } = this;
    this.wornAt = this.time;
    this.wornCharge = net ? Float64Array.from(this.measured, (d) => net.dQ[d]) : new Float64Array(0);
    this.looks++;
    this.looksAt = this.time + WEAR_EVERY * (0.5 + ((this.looks * 0.618034) % 1));
  }

  /** Adds up what the time since the last look has done to what's getting too much. True if something has gone. */
  private wearOut(): boolean {
    const net = this.net!;
    net.advanceTo(this.time);
    const lasted = this.time - this.wornAt;
    const amps = (i: number): number => (net.dQ[this.measured[i]] - this.wornCharge[i]) / lasted;
    const before = this.strained;
    const worse = (this.strained = new Map<string, number>());
    let gone = false;
    if (lasted > 0)
      for (const strain of this.wearing(amps)) {
        const key = keyOf(strain);
        worse.set(key, strain.at);
        // Most of it is only looked at for a moment. What was less the last time may be a spike that's over at once, as
        // from a capacitor let go through a transistor, so it counts for no more than it was then.
        const at = Math.min(strain.at, before.get(key) ?? 0);
        if (!(at > strain.most)) continue;
        const worn = (this.worn.get(key) ?? 0) + wear({ ...strain, at }) * lasted;
        this.worn.set(key, worn);
        if (worn < 1) continue;
        this.worn.delete(key);
        gone = true;
        const { id, by, pin, cuts } = strain;
        const burnt = { by, at: Number(at.toPrecision(3)), made: strain.made ?? strain.most };
        if (cuts) {
          this.trips.set(`${id}|${pin ?? ''}`, {
            id: this.boardOf.get(id) ?? id,
            message: `${cuts} has cut out: ${tooMuch(burnt)}. Take something off it, then turn the power off and on.`,
            at: burnt.at,
          });
          this.gone.cut = true;
        } else
          this.gone.dead.push({
            id: this.boardOf.get(id) ?? id,
            burnt: { ...burnt, ...(pin === undefined ? {} : { pin }) },
          });
      }
    // What has had a rest since cools down again.
    for (const [key, worn] of this.worn) {
      if (worse.has(key)) continue;
      const left = worn - lasted / TAKES;
      if (left > 0) this.worn.set(key, left);
      else this.worn.delete(key);
    }
    this.startWear();
    return gone;
  }

  private hasCut(id: Id, pin?: number): boolean {
    return this.trips.has(`${id}|${pin ?? ''}`);
  }

  /** Whether the USB that gives a board or a serial adapter its power has cut out. */
  private usbHasCut(part: PartDoc): boolean {
    if (!this.trips.size) return false;
    const kind = PARTS[part.def]?.kind;
    if (part.def === 'usb-serial') return this.hasCut(part.id, USB_SERIAL_PIN.vcc);
    return isBoard(kind) && this.hasCut(part.id, BOARDS[kind].v5);
  }

  /** A source without those of its pins that have cut out. */
  private lessCut(source: Source, doc: CircuitDoc): Source {
    const pins = this.trips.size ? doc.parts.find((p) => p.id === source.id)?.pins : undefined;
    if (!pins) return source;
    return { ...source, holds: source.holds.filter(({ at }) => !this.hasCut(source.id, pins.indexOf(at) + 1)) };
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
    if (!this.burns || !this.net || !(seconds >= 0)) return this.goOn(seconds, budget);
    // As far as the next look at what's getting too much, and on from there. What has gone comes out of the circuit
    // before it goes any further.
    let done = 0;
    while (seconds - done > 1e-12) {
      const some = Math.min(seconds - done, Math.max(0, this.looksAt - this.time));
      const ran = this.goOn(some, budget);
      done += ran;
      if (ran < some || budget.stop?.()) return done;
      if (this.time < this.looksAt - 1e-9) continue;
      if (this.wearOut()) return done;
      if (budget.deadline !== undefined && performance.now() > budget.deadline) return done;
    }
    // The last bit, however small: whoever counts on getting to a moment gets there.
    return done + this.goOn(seconds - done, budget);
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
    const ran = this.goOn((next < Infinity ? Math.max(0, next - this.time) : fallback) + 1e-12);
    if (this.burns && this.net && this.time >= this.looksAt) this.wearOut();
    return ran;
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

  /** Ends a frame: lights show how bright they were on average since the last one. */
  frame(): void {
    const net = this.net;
    if (!net) return;
    net.advanceTo(this.time);
    const span = this.time - this.windowStart;
    if (span <= 0) return;
    if (!this.average || this.average.length !== this.measured.length)
      this.average = new Float64Array(this.measured.length);
    this.measured.forEach((diode, i) => {
      const q = net.dQ[diode];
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
      const through = (i: number): number => this.average?.[i] ?? net.diodeCurrent(this.measured[i]);
      this.lights.forEach((light, i) => {
        const current = through(i);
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
      for (const t of this.transistors) {
        const { base, collector } = net.transistorCurrents(t.index);
        transistors.set(t.id, { base, collector, overCurrent: collector > t.def.maxAmps });
      }
      for (const c of this.caps) capacitors.set(c.id, net.capacitorVolts(c.index));
      const hot = this.tell(this.harms(through), problems);
      for (const key of this.hotSince.keys()) if (key[0] === '~' && !hot.has(key)) this.hotSince.delete(key);
      for (const { id, index, loose } of this.coils) {
        inductors.set(id, net.coilAmps(index));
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
      for (const s of this.supplies) {
        const reading = {
          volts: s.volts,
          amps: s.shorted ? s.doc.limit : this.givenBy(s),
          cc: s.shorted || s.volts < s.doc.volts - 1e-3,
        };
        supplies.set(s.doc.id, reading);
        // Not harm, but it's why the circuit gets less than the supply is set to. Not while a big capacitor
        // charging is all that holds it there: that's over in a moment.
        if (s.shorted || (reading.cc && this.givenBy(s, true) >= s.doc.limit * (1 - CC_TOLERANCE)))
          problems.push({
            partId: s.doc.id,
            message: s.shorted
              ? 'At its current limit: + and − are joined.'
              : `At its current limit: giving ${s.volts.toFixed(1)} V of the ${s.doc.volts} V set.`,
            keep: s.doc.volts - s.volts,
          });
      }
      for (const chip of this.clocked) {
        const { board } = chip.state ?? {};
        const run = chip.state?.run ?? chip.state?.avr;
        if (!chip.powered || !(run || board)) continue;
        const reading: McuReading = board
          ? {
              serial: board.serial,
              progress: board.progress,
              led: board.led,
              tx: false,
              error: board.error,
              fault: board.fault,
              unheld: board.unheld,
              keepsUp: board.keepsUp,
            }
          : {
              serial: run!.serial,
              progress: run!.progress,
              led: chip.volts(NANO_LED_HEADER) > 2.5,
              tx: run!.txUntil > this.time,
              unheld: run!.open.pins,
              pulled: chip.model.outputs.filter((pin) => chip.pullups[pin] && chip.drives[pin] < 0),
            };
        mcus.set(chip.part.id, reading);
        this.mcuLast.set(chip.part.id, { ...reading, led: false, tx: false });
      }
      for (const chip of this.chips) {
        if (!chip.powered) continue;
        if (chip.state?.tft) tfts.set(chip.part.id, chip.state.tft);
        if (chip.state?.amp) amps.set(chip.part.id, chip.state.amp);
        const module = chip.state?.module as ModuleState | undefined;
        if (!module) continue;
        const board = this.boardOf.get(chip.part.id);
        if (!board) modules.set(chip.part.id, module);
        const { heat, strain: _strain, ...trouble } = module.trouble?.() ?? { message: '' };
        if (trouble.message && (this.staysHot(chip.part.id, !!heat) || !heat))
          problems.push({ partId: board ?? chip.part.id, ...trouble });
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
      this.tell(this.outputs(this.diagnose(chips, problems)), problems);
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
      if (!s.free) continue;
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
    if (s.free !== 'minus') return this.supplyCurrent(s.plus, settled);
    const net = this.net!;
    let amps = -net.outflow(s.minus, settled);
    for (const chip of this.chips) {
      if (!chip.powered || chip.model.passive || chip.nets[chip.model.gnd] !== s.minus) continue;
      amps += IDLE_AMPS[chip.model.family];
      for (const slot of chip.slots) if (slot >= 0) amps += Math.max(0, -net.slotCurrent(slot, settled));
      amps += chip.given(settled, -1);
    }
    return Math.max(0, amps);
  }

  /**
   * Lists what's getting too much: of each part and kind of trouble the worst, and heat once it has lasted. Returns what's
   * hot, by its key in `hotSince`.
   */
  private tell(harms: Iterable<Harm>, problems: Problem[]): Set<string> {
    const worst = new Map<string, Harm>();
    const hot = new Set<string>();
    for (const harm of harms) {
      if (harm.lasts) {
        hot.add(`~${keyOf(harm)}`);
        if (!this.staysHot(`~${keyOf(harm)}`, true)) continue;
      }
      const kind = `${harm.id}|${harm.message.split(':')[0]}`;
      if (!(harm.at <= (worst.get(kind)?.at ?? 0))) worst.set(kind, harm);
    }
    for (const { id, message, at } of worst.values()) problems.push({ partId: id, message, keep: at });
    return hot;
  }

  /**
   * Everything getting more than it stands (see limits.ts), but for what a module says of itself. `through` gives the
   * current in each diode of `measured`, averaged over as long as there's been to look at it.
   */
  private *harms(through: (i: number) => number): Generator<Harm> {
    const net = this.net!;
    const ofModules = new Set(this.chips.flatMap((c) => (c.model.leds ? [c.part.id] : [])));
    for (const [i, { id, segment, pin }] of this.lights.entries()) {
      const at = through(i);
      if (!(at > LED_LIMIT)) continue;
      const which = segment < 0 ? '' : ofModules.has(id) ? ' in one of its LEDs' : ' in a segment';
      const message = `Too much current${which}: ${milliamps(at)}, limit ${milliamps(LED_LIMIT)}.`;
      yield { id, by: 'amps', at, most: LED_LIMIT, made: LED_MADE, pin, message };
    }
    let next = this.lights.length;
    for (const { id, def, back } of this.rectifiers) {
      const [amps, most] = [through(next++), def.maxAmps];
      if (amps > most) {
        const shown = amps < 1 ? milliamps(amps) : `${amps.toFixed(1)} A`;
        const message = `Too much current: ${shown}, limit ${most < 1 ? milliamps(most) : `${most} A`}.`;
        yield { id, by: 'amps', at: amps, most, lasts: true, message };
      }
      if (back < 0) continue;
      const watts = through(next++) * def.zener!;
      if (watts > def.watts!) {
        const message = `Too hot: ${watts.toFixed(1)} W, limit ${def.watts} W. Put more resistance in line.`;
        yield { id, by: 'watts', at: watts, most: def.watts!, lasts: true, message };
      }
    }
    for (const { id, def, index } of this.transistors) {
      const { base, collector } = net.transistorCurrents(index);
      if (collector > def.maxAmps) {
        const message = `Too much collector current: ${milliamps(collector)}, limit ${milliamps(def.maxAmps)}.`;
        yield { id, by: 'amps', at: collector, most: def.maxAmps, message };
      }
      if (base > BASE_LIMIT) {
        const message = `Too much base current: ${milliamps(base)}. Put a resistor in line with its base, such as 1 kΩ.`;
        yield { id, by: 'amps', at: base, most: BASE_LIMIT, pin: 2, message };
      }
    }
    for (const { id, a, b, ohms, watts: made } of this.resistors) {
      const at = (net.steady[a] - net.steady[b]) ** 2 / ohms;
      if (!(at > RESISTOR_STANDS * made)) continue;
      const message = `Too hot: ${at.toFixed(1)} W in a resistor made for ${formatWatts(made)}.`;
      yield { id, by: 'watts', at, most: RESISTOR_STANDS * made, made, lasts: true, message };
    }
    yield* this.overloads();
    for (const { id, index, polarised } of this.caps) {
      const at = polarised ? -net.capacitorVolts(index) : 0;
      if (!(at > REVERSE_LIMIT)) continue;
      const message = `Reversed: − is ${at.toFixed(1)} V above +.`;
      yield { id, by: 'reversed', at, most: REVERSE_LIMIT, made: 0, takes: SLOWLY, message };
    }
    for (const { id, index, ohms } of this.coils) {
      const at = net.coilAmps(index) ** 2 * ohms;
      if (at > COIL_WATTS)
        yield {
          id,
          by: 'watts',
          at,
          most: COIL_WATTS,
          lasts: true,
          message: `Too hot: ${at.toFixed(1)} W in its thin wire.`,
        };
    }
    for (const chip of this.chips) {
      if (!chip.powered || chip.model.passive) continue;
      const { id } = chip.part;
      const vcc = net.volts[chip.nets[chip.model.vcc]] - chip.gnd;
      const most = chip.model.maxVcc ?? MAX_VCC[chip.model.family];
      if (vcc > most)
        yield { id, by: 'volts', at: vcc, most, message: `Supply too high: ${vcc.toFixed(1)} V, limit ${most} V.` };
      // Some boards' pins aren't 5 V tolerant. Only a real voltage counts: a pin joined to nothing has none.
      const board = boardOf(PARTS[chip.part.def]);
      if (!board?.most) continue;
      for (const [i, name] of board.pins.entries()) {
        if (!board.io.test(name) && !board.reset?.test(name)) continue;
        const at = net.volts[chip.nets[i + 1]] - chip.gnd;
        if (!(at > board.most)) continue;
        const message = `Too much voltage: ${at.toFixed(1)} V on ${pinOf(board, i + 1)}, limit 3.3 V.`;
        const bears = net.pushes(chip.nets[i + 1], chip.gnd + board.most) < PIN_BEARS;
        yield { id, by: 'volts', at, most: board.most, made: 3.3, pin: i + 1, bears, message };
      }
    }
  }

  /**
   * Output pins giving more than they can, once capacitors have charged: the moment a capacitor on an output charges
   * takes a surge that does a chip no harm. Those on the nets in `skip` are left out.
   */
  private *outputs(skip?: ReadonlySet<number>): Generator<Harm> {
    const steady = this.net!.steady;
    for (const chip of this.chips) {
      if (!chip.powered) continue;
      const { fam, part, model } = chip;
      const most = MAX_OUT_AMPS[model.family];
      for (let pin = 1; pin < chip.slots.length; pin++) {
        const d = chip.drives[pin];
        if (chip.slots[pin] < 0 || d < 0 || skip?.has(chip.nets[pin])) continue;
        const v = steady[chip.nets[pin]];
        const at = d ? (chip.gnd + fam.voh(chip.vcc) - v) / fam.roh : (v - chip.gnd - fam.vol) / fam.rol;
        if (!(at > most)) continue;
        const message = `Too much output current: ${milliamps(at)} on pin ${pin}, limit ${milliamps(most)}.`;
        yield { id: part.id, by: 'amps', at, most, pin, takes: SLOWLY, message };
      }
    }
  }

  /** Everything that's being worn out just now. */
  private *wearing(through: (i: number) => number): Generator<Strain & { id: Id }> {
    for (const harm of this.harms(through)) if (!harm.bears) yield harm;
    yield* this.outputs();
    for (const chip of this.chips) {
      const { id } = chip.part;
      const module = chip.powered ? (chip.state?.module as ModuleState | undefined) : undefined;
      const strain = module?.trouble?.()?.strain;
      if (strain) yield { id, ...strain };
      const at = this.backwards(chip);
      if (at > BACKWARDS_LIMIT) yield { id, by: 'reversed', at, most: BACKWARDS_LIMIT, made: 0 };
    }
  }

  /** How far a chip's ground is above its supply, volts: more than nothing is the wrong way round. */
  private backwards(chip: ChipRun): number {
    if (chip.powered || chip.model.passive) return 0;
    const { volts } = this.net!;
    return volts[chip.nets[chip.model.gnd]] - volts[chip.nets[chip.model.vcc]] || 0;
  }

  private waits = false;

  /** Whether what has gone on since then has gone on for long enough to matter. */
  private lasted(since: number): boolean {
    const enough = this.time - since >= OVERLOAD_AFTER;
    if (!enough) this.waits = true;
    return enough;
  }

  /** Whether something that's `hot` right now has been since long enough ago to matter. */
  private staysHot(id: string, hot: boolean): boolean {
    if (!hot) {
      this.hotSince.delete(id);
      return false;
    }
    const since = this.hotSince.get(id) ?? this.time;
    this.hotSince.set(id, since);
    return this.lasted(since);
  }

  /** Power pins giving more than their board can, which only counts once it's longer than it takes something to start. */
  private *overloads(): Generator<Harm> {
    const shared = (n: number): boolean =>
      this.feeds.filter((f) => f.net === n).length + this.supplies.filter((s) => s.plus === n).length > 1;
    for (const { partId: id, pin, net, name, amps: most, cuts } of this.feeds) {
      const at = shared(net) ? 0 : this.supplyCurrent(net, true);
      if (!(at > most)) continue;
      const shown = at < 1 ? milliamps(at) : `${at.toFixed(1)} A`;
      const message = `Too much current from ${name}: ${shown}, limit ${most * 1000} mA.`;
      yield { id, by: 'amps', at, most, pin, cuts, lasts: true, message };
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
      amps += IDLE_AMPS[chip.model.family];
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
      if (this.hasCut(id)) return;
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
    for (const { anode, cathode, vf, ohms } of model.diodes ?? [])
      if (chip.nets[anode] >= 0 && chip.nets[cathode] >= 0)
        net.addDiode(chip.nets[anode], chip.nets[cathode], vf, 1 / ohms);
    model.leds?.forEach(({ anode, cathode, vf, ohms }, segment) =>
      this.lights.push({
        id: part.id,
        diode: net.addDiode(chip.nets[anode], chip.nets[cathode], vf, 1 / ohms),
        segment,
        pin: model.leds!.every((l) => l.anode === anode) ? cathode : anode,
      }),
    );
    const remembered = this.memory.get(part.id);
    if (remembered?.model === model && remembered.renewed === part.renewed) {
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
      const other = (pin: number): { chip: ChipRun; pin: number } | null => {
        const n = net(pin);
        if (n < 0 || this.users[n] !== 2) return null;
        const there = at.get(n)?.find((m) => m.chip !== reader);
        return there?.chip.model.taps && there.chip.model.outputs.includes(there.pin) ? there : null;
      };
      const clock = other(reads.clock);
      const data = other(reads.data);
      const select = reads.select ? other(reads.select) : null;
      if (!clock || !data || data.chip !== clock.chip) continue;
      const mcu = clock.chip;
      if (reads.mode === 'i2s' && select?.chip !== mcu) continue;
      // A chip can follow four buses; a wire read by its pulses takes none of those places, and comes after them.
      const taps = mcu.links.filter((l) => l.mode !== 'wire').length;
      if (!wire && taps >= 4) continue;
      // A Pico's go too fast to follow at all; a Nano's can be, for someone who wants to see them, and any such wire.
      const ends = [reader.nets[reads.clock], reader.nets[reads.data], net(reads.data)];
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
          if (reader.powered && reader.state) reader.model.word!(reader, reader.state, value, channel, bits, at);
        },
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
        if (rises) this.lastRise[n] = this.time;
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
            if (rises) this.lastRise[n] = this.time;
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
          renewed: chip.part.renewed,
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
    this.windowCharge = new Float64Array(this.measured.length);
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
        amps = IDLE_AMPS[chip.model.family] + chip.given(false);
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
      else if (d === 1) net.setSlot(s, 1 / fam.roh, gnd + fam.voh(vcc));
      else if (d === 0) net.setSlot(s, 1 / fam.rol, gnd + fam.vol);
      else if (chip.pullups[pin] || chip.pulldowns[pin]) {
        // Both at once hold the pin where it is.
        const up = chip.pulldowns[pin] ? chip.pullups[pin] && chip.levels[pin] : 1;
        net.setSlot(s, 1 / fam.pull, up ? gnd + fam.voh(vcc) : gnd);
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
      // Its USB has cut out, which has been said.
      if (!chip.powered && problems.some((p) => p.partId === chip.part.id && p.gone === 'cut')) continue;
      if (!chip.powered && chip.part.unplugged && board) {
        // What's wrong with what it's given has been said.
        if (problems.some((p) => p.partId === chip.part.id)) continue;
        const { pin, volts } = board.feed;
        const msg = `No power: its USB is unplugged. Plug it in, or wire ${volts} to ${pinOf(board, pin)} (pin ${pin}).`;
        reading.problems.push(msg);
        problems.push({ partId: chip.part.id, message: msg });
        continue;
      }
      if (def?.kind !== 'dip' && def?.kind !== 'nano' && def?.kind !== 'lcd' && def?.kind !== 'module') continue;
      if (!chip.powered) {
        const { vcc: plus, gnd: minus } = chip.model;
        const [plusName, minusName] = [plus, minus].map((pin) => def.pinNames[pin - 1]);
        const across = volts[chip.nets[plus]] - volts[chip.nets[minus]];
        const backwards = across <= -NO_SUPPLY;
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
            !pinIsDead(chip.part, pin) &&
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
    const name = (d: { chip: ChipRun; pin: number }): string => `${d.chip.part.def} pin ${d.pin}`;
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
}
