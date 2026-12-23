// A 6502 with its memory and its other chips, run as one.
//
// Every edge of a 1 MHz clock on the circuit, with what it does to the address and data buses, is far more than a
// browser can work out in the time. So while a CPU's clock comes from an oscillator, and nobody's looking at its buses
// and nothing but chips is on them, the CPU works through whole instructions by itself, as far ahead as nothing else is
// due to happen (as the Nano and the Pico do). What each address reaches is worked out from the wiring: the gates
// between the CPU and the chips are put through every case that comes up.
//
// Anything it can't do that way goes by on the circuit, a clock at a time as the wires have it: reading or writing a
// part it doesn't know (a screen on the bus, a latch), an EEPROM being written, two chips talking at once. Then it
// goes on ahead again. Both ways have to come to the same: tests/machine.test.ts.

import type { PartDoc } from '../circuit';
import { speedOf } from '../parts';
import {
  FAMILIES,
  LOGIC_HIGH,
  type Bit,
  type BusRecord,
  type ChipIO,
  type ChipModel,
  type ChipState,
  type Drive,
  type Machine,
} from './chips';
import { Fast65, Halt, Look, SYNC, WRITE, type Bus65 } from './fast65';
import { OSCILLATOR_MODEL, OSCILLATOR_OUT, type Oscillator } from './oscillator';

/** How far ahead of the circuit it goes at most, seconds: whatever's pressed or turned is heard that much late. */
const AHEAD = 1e-3;
/** Long enough after an edge for everybody to have seen it, seconds. */
const SETTLED = 1e-10;
/** Once in so many runs, what's on every wire in this many clocks is counted, for showing how busy they are. */
const COUNT_EVERY = 32;
const COUNT_CLOCKS = 48;
/** How long after its bus log was last asked for it's still kept, seconds of circuit time; and rows kept at most. */
const LOG_FOR = 1;
const LOG_MAX = 8192;
/** The W65C02S's pins that matter here. Its buses are its model's `bus`. */
const CPU = { vpb: 1, rdy: 2, phi1Out: 3, mlb: 5, sync: 7, be: 36, phi2: 37, phi2Out: 39 } as const;

/** A chip as the simulator has it. */
export interface Fitted {
  readonly part: PartDoc;
  readonly model: ChipModel;
  /** Net per pin number. */
  readonly nets: Int32Array;
  /** What each input pin reads. */
  readonly levels: Uint8Array;
  readonly state: ChipState | null;
  readonly powered: boolean;
}

/** The circuit it's in. */
export interface Around {
  readonly chips: readonly Fitted[];
  /** Part pins on each net. */
  readonly users: Int32Array;
  /** Nets held by a supply, and at what. */
  readonly fixed: ReadonlyMap<number, number>;
  /** Nets somebody's looking at. */
  readonly watched: ReadonlySet<number>;
  /** Has a chip look at its pins again. */
  mark(chip: Fitted): void;
  /**
   * Net `n` has gone high `rises` times in a while that the circuit knew nothing of, and been high for `high` seconds
   * of the `span` that was.
   */
  tally(n: number, rises: number, high: number, span: number): void;
}

/** Where a CPU that runs ahead has got to. */
export interface Ahead {
  on: boolean;
  /** Clock cycles gone by, since the circuit began; which oscillator they're counted from, and how fast it goes. */
  cycle: number;
  by: string;
  hz: number;
  look: Look;
  /** The address that's on its pins meanwhile. */
  at: number;
  /** Circuit time it may start at; and whether it's to stop, when the circuit has caught up. */
  starts: number;
  stops: boolean;
  /** Held in reset, or just let go of. */
  held: boolean;
  /** Its bus log as `Fast65` keeps it, not yet made into rows: see `readLog`. */
  log: { cycle: number; n: number; of: number[] }[];
  logged: number;
}

export const aheadOf = (s: ChipState): Ahead =>
  (s.module ??= {
    on: false,
    cycle: 0,
    by: '',
    hz: 1,
    look: Look.NotYet,
    at: 0,
    starts: Infinity,
    stops: false,
    held: false,
    log: [],
    logged: 0,
  } satisfies Ahead) as Ahead;

/**
 * For the CPU's model: true if it's ahead of the circuit, and has nothing to do on its pins; otherwise this look at
 * them is an ordinary one.
 */
export function runsAhead(io: ChipIO, s: ChipState): boolean {
  const me = aheadOf(s);
  const { machine } = io;
  if (machine && (!me.on || (machine.by === me.by && machine.hz === me.hz))) return machine.run(io, s);
  s.wake = Infinity;
  if (!me.on) return false;
  // It can't any more: somebody has put a probe on its bus, say. The circuit has to catch up first.
  if (io.now < me.cycle / me.hz - 1e-12) {
    s.wake = me.cycle / me.hz;
    return true;
  }
  goOn(s, me);
  return false;
}

/** The CPU has gone on a clock on the circuit, just now: once everybody has seen that, it may be able to go ahead. */
export function mayRunAhead(io: ChipIO, s: ChipState): void {
  if (io.machine && (s.cpu!.between || s.cpu!.resetLow)) aheadOf(s).starts = s.wake = io.now + SETTLED;
}

/** Back to going clock by clock. */
function goOn(s: ChipState, me: Ahead): void {
  if (me.held) s.cpu!.restart();
  else s.cpu!.carryOn(me.look === Look.Nothing);
  me.on = me.stops = me.held = false;
  me.starts = Infinity;
}

/** What an address leads to when it isn't a place in memory. */
const UNKNOWN = -1;
/** Nothing answers: it reads as 0, as inputs with nothing on them do. */
const NOTHING = -2;
/** Something only the circuit can do. */
const CIRCUIT = -3;
/** From here down, 16 for each chip with registers. */
const PORTS = -16;
/** From here down, memories whose data pins aren't in the CPU's order: as for a place in memory, negated. */
const CROSSED = -0x1000000;

/** What a chip's inputs that nothing holds read as. */
const open = (model: ChipModel): Bit => (FAMILIES[model.family].input ? 1 : 0);

interface Memory {
  chip: Fitted;
  /** What the low eight address lines add to the place in it. */
  low: Uint16Array;
  /** For data pins in another order: its byte as the CPU sees it, and the other way about. */
  out: Uint8Array | null;
  in: Uint8Array | null;
}

export class Computer implements Machine, Bus65 {
  readonly reads = new Int32Array(0x10000).fill(UNKNOWN);
  readonly writes = new Int32Array(0x10000).fill(UNKNOWN);
  memories: Uint8Array[] = [];

  private fast: Fast65 | null = null;
  /** How far on the circuit's present state is good for, in cycles. */
  private until = 0;
  /** Why an instruction was undone: to wait till this cycle, or to be done on the circuit. */
  private waits = NaN;
  /** The cycle a chip with registers was last used in. */
  private used = -Infinity;
  /** Chips it has changed since the circuit last caught up with it. */
  private readonly changed = new Set<Fitted>();
  /** What the wires that don't come from the CPU were at when the addresses were worked out, and at rest. */
  private outsideWas: string | null = null;
  private restWas = '';
  /** Whether each write leaves every RAM alone but the one it's for, however long the gates take: null till it's asked. */
  private clean: boolean | null = null;
  /** For an address of a chip with registers, the place in a RAM that hears what's written there too. */
  private readonly heard = new Map<number, number>();
  /** Levels on every wire for each block of addresses: see `levelsAt`. */
  private readonly levels = new Map<number, Int8Array | null>();
  private runs = 0;
  readonly hz: number;
  readonly by: string;

  private constructor(
    private readonly cpu: Fitted,
    readonly oscillator: Fitted,
    private readonly around: Around,
    private readonly address: readonly number[],
    private readonly data: readonly number[],
    private readonly write: number,
    private readonly gates: readonly Fitted[],
    private readonly rams: readonly Memory[],
    private readonly ports: readonly Fitted[],
    private readonly others: readonly Fitted[],
    /** Nets from the gates that something else is on, which has to be left alone. */
    private readonly minded: readonly number[],
    /** Inputs of its chips that something else holds, and so can change what an address leads to. */
    private readonly outside: readonly { chip: Fitted; pin: number }[],
    /** Addresses come in blocks this long that all reach the same chip. */
    private readonly block: number,
  ) {
    this.hz = speedOf(oscillator.part);
    this.by = oscillator.part.id;
  }

  /** The computer round `cpu`, or null if the circuit has to do it. */
  static round(cpu: Fitted, around: Around): Computer | null {
    const { chips, users, fixed, watched } = around;
    const { bus } = cpu.model;
    if (!bus) return null;
    const net = (pin: number): number => cpu.nets[pin];
    const address = bus.addr.map(net);
    const data = bus.data.map(net);
    const write = net(bus.rw);
    const main = [...address, ...data, write];
    if (new Set([...main, net(CPU.phi2)]).size !== 26) return null;
    if ([CPU.vpb, CPU.mlb, CPU.sync].some((pin) => users[net(pin)] > 1)) return null;

    // The gates between them: whatever's reached from the address lines, R/W and the clock through gates alone. A
    // buffer in the data bus is something else.
    const reached = new Set([...address, write, net(CPU.phi2), net(CPU.phi1Out), net(CPU.phi2Out)]);
    const gates: Fitted[] = [];
    const oscillators = chips.filter((c) => c.model === OSCILLATOR_MODEL);
    for (const c of oscillators) reached.add(c.nets[OSCILLATOR_OUT]);
    for (let more = true; more;) {
      more = false;
      for (const chip of chips) {
        const { logic, inputs, outputs } = chip.model;
        if (!logic || gates.includes(chip) || !inputs.some((pin) => reached.has(chip.nets[pin]))) continue;
        if ([...inputs, ...outputs].some((pin) => data.includes(chip.nets[pin]))) continue;
        gates.push(chip);
        for (const pin of outputs) reached.add(chip.nets[pin]);
        more = true;
      }
    }
    const gated = new Set(gates.flatMap((c) => c.model.outputs.map((pin) => c.nets[pin])));

    // Its clock comes from an oscillator, straight or through gates.
    const clocks = oscillators.filter((c) => {
      const n = c.nets[OSCILLATOR_OUT];
      return n === net(CPU.phi2) || gates.some((g) => g.model.inputs.some((pin) => g.nets[pin] === n));
    });
    if (clocks.length !== 1) return null;
    const [oscillator] = clocks;
    const beat = oscillator.nets[OSCILLATOR_OUT];
    if (beat !== net(CPU.phi2) && !gated.has(net(CPU.phi2))) return null;

    // Everybody on its wires.
    const clock = net(CPU.phi2);
    const timed = [beat, clock, net(CPU.phi1Out), net(CPU.phi2Out)];
    const wires = new Set([...main, ...timed, ...gated]);
    const on = chips.filter((c) => c !== cpu && c !== oscillator && c.nets.some((n, pin) => pin > 0 && wires.has(n)));
    const rams = on.filter((c) => c.model.memory);
    const ports = on.filter((c) => c.model.port);
    const others = on.filter((c) => !c.model.memory && !c.model.port && !gates.includes(c));
    const members = [cpu, oscillator, ...gates, ...rams, ...ports];
    // A chip with registers takes what's on the bus as its clock falls: that has to be the CPU's own clock, or the CPU
    // has moved on by then.
    if (ports.some((c) => c.nets[c.model.port!.clock] !== clock)) return null;

    // Nothing but chips may be on the buses, and nothing but its own on the clock, and nobody looking. On a gate's
    // output it's only to be left alone.
    const count = (list: readonly Fitted[]): Map<number, number> => {
      const pins = new Map<number, number>();
      for (const chip of list)
        chip.nets.forEach((n, pin) => {
          if (pin && n >= 0) pins.set(n, (pins.get(n) ?? 0) + 1);
        });
      return pins;
    };
    const mine = count(members);
    const known = count([...members, ...others]);
    if (main.some((n) => fixed.has(n) || watched.has(n) || users[n] !== known.get(n))) return null;
    if (timed.some((n) => fixed.has(n) || watched.has(n) || users[n] !== mine.get(n))) return null;
    const minded = [...gated].filter((n) => !timed.includes(n) && (watched.has(n) || users[n] !== mine.get(n)));

    // They all stand on the same supply, held where it is.
    const [low, high] = [fixed.get(cpu.nets[cpu.model.gnd]), fixed.get(cpu.nets[cpu.model.vcc])];
    if (low === undefined || high === undefined) return null;
    if (members.some((c) => fixed.get(c.nets[c.model.gnd]) !== low || fixed.get(c.nets[c.model.vcc]) !== high))
      return null;

    const outside: { chip: Fitted; pin: number }[] = [];
    const look = (chip: Fitted, pin: number): void => {
      const n = chip.nets[pin];
      if (!wires.has(n) && !fixed.has(n)) outside.push({ chip, pin });
    };
    for (const chip of gates) for (const pin of chip.model.inputs) look(chip, pin);
    for (const chip of rams) {
      const { address: a, ce, oe, we } = chip.model.memory!;
      for (const pin of [...a, ce, oe, we]) look(chip, pin);
    }
    for (const chip of ports) {
      const { select, registers, write: w } = chip.model.port!;
      for (const pin of [...select.map(([p]) => p), ...registers, w]) look(chip, pin);
    }

    // Which address lines say more than where in a chip: the lowest of them is how long a block is.
    const deciding = new Set([
      ...gates.flatMap((c) => c.model.inputs.map((pin) => c.nets[pin])),
      ...rams.flatMap(({ nets, model: { memory: m } }) => [nets[m!.ce], nets[m!.oe], nets[m!.we]]),
      ...ports.flatMap(({ nets, model: { port: p } }) => p!.select.map(([pin]) => nets[pin])),
    ]);
    const lowest = address.findIndex((n) => deciding.has(n));
    const block = 1 << (lowest < 0 ? 8 : Math.min(8, lowest));

    const place = (chip: Fitted): Memory => {
      const { memory: m } = chip.model;
      const line = m!.address.map((pin) => address.indexOf(chip.nets[pin]));
      const low = Uint16Array.from({ length: 256 }, (_, a) =>
        line.reduce((sum, from, k) => sum | (from >= 0 && from < 8 ? ((a >> from) & 1) << k : 0), 0),
      );
      const order = m!.data.map((pin) => data.indexOf(chip.nets[pin]));
      const straight = order.every((from, k) => from === k);
      // Bit k of its byte is bit order[k] of the CPU's.
      const across = (to: (byte: number) => number): Uint8Array | null =>
        straight ? null : Uint8Array.from({ length: 256 }, (_, byte) => to(byte));
      return {
        chip,
        low,
        out: across((byte) => order.reduce((v, from, k) => (from < 0 ? v : v | (((byte >> k) & 1) << from)), 0)),
        in: across((byte) => order.reduce((v, from, k) => (from < 0 ? v : v | (((byte >> from) & 1) << k)), 0)),
      };
    };
    return new Computer(
      cpu,
      oscillator,
      around,
      address,
      data,
      write,
      gates,
      rams.map(place),
      ports,
      others,
      minded,
      outside,
      block,
    );
  }

  // ---- what an address leads to ----

  /** The level of every net from what isn't the gates': -1 for one that nothing drives. */
  private held(address: number, write: boolean, phi2: Bit): Int8Array {
    const { fixed, users } = this.around;
    const wires = new Int8Array(users.length).fill(-1);
    const ground = fixed.get(this.cpu.nets[this.cpu.model.gnd])!;
    for (const [n, volts] of fixed) if (n >= 0) wires[n] = volts - ground >= LOGIC_HIGH ? 1 : 0;
    for (const { chip, pin } of this.outside) if (chip.nets[pin] >= 0) wires[chip.nets[pin]] = chip.levels[pin];
    this.address.forEach((n, i) => (wires[n] = (address >> i) & 1));
    wires[this.write] = write ? 0 : 1;
    wires[this.oscillator.nets[OSCILLATOR_OUT]] = phi2;
    wires[this.cpu.nets[CPU.phi2Out]] = phi2;
    wires[this.cpu.nets[CPU.phi1Out]] = phi2 ? 0 : 1;
    return wires;
  }

  /** What the gates make of `now` one delay on, from `held`; null if two of them drive one wire apart. */
  private delay(now: Int8Array, held: Int8Array): Int8Array | null {
    const next = held.slice();
    let fight = false;
    for (const { nets, model } of this.gates) {
      const unheld = open(model);
      const io = {
        get: (pin: number): Bit => (now[nets[pin]] < 0 ? unheld : (now[nets[pin]] as Bit)),
        set: (pin: number, v: Drive): void => {
          const n = nets[pin];
          if (v === null || n < 0) return;
          if (next[n] >= 0 && next[n] !== v) fight = true;
          next[n] = v;
        },
      };
      model.eval(io as ChipIO, { q: 0, latch: 0, addr: 0 });
    }
    return fight ? null : next;
  }

  /** The level of every net in one half of a clock cycle, once the gates have come to rest; null if they don't. */
  private wiresAt(address: number, write: boolean, phi2: Bit): Int8Array | null {
    const held = this.held(address, write, phi2);
    let now = held;
    for (let pass = 0; pass <= this.gates.length * 6 + 1; pass++) {
      const next = this.delay(now, held);
      if (!next) return null;
      if (next.every((v, n) => v === now[n])) return now;
      now = next;
    }
    return null;
  }

  /** The same, kept, for the block of addresses that `address` is in. */
  private levelsAt(address: number, write: boolean, phi2: Bit): Int8Array | null {
    const from = address & ~(this.block - 1);
    const key = from * 4 + (write ? 2 : 0) + phi2;
    let found = this.levels.get(key);
    if (found === undefined) this.levels.set(key, (found = this.wiresAt(from, write, phi2)));
    return found;
  }

  /** Whether a memory is being written to. */
  private hears({ chip }: Memory, wires: Int8Array): boolean {
    const { ce, we } = chip.model.memory!;
    return !this.level(wires, chip, ce) && !this.level(wires, chip, we);
  }

  /**
   * Whether a memory is only ever written where it's meant to be. That's so if what picks it comes straight from the
   * CPU, and so moves with the address. Through gates it comes later, and can catch the end of one address or the
   * beginning of the next, unless the clock keeps it off meanwhile.
   */
  private keeps(m: Memory): boolean {
    const { nets, model } = m.chip;
    const gated = [model.memory!.ce, model.memory!.we].some((pin) =>
      this.gates.some((g) => g.model.outputs.some((out) => g.nets[out] === nets[pin])),
    );
    if (!gated) return true;
    const clock = this.cpu.nets[CPU.phi2];
    for (let from = 0; from < 0x10000; from += this.block) {
      const early = this.levelsAt(from, true, 0);
      const late = this.levelsAt(from, true, 1);
      if (!early || !late || this.hears(m, early)) return false;
      if (!this.hears(m, late)) continue;
      // The clock falls; the CPU moves on one delay after it has seen that.
      const held = this.held(from, true, 0);
      let wires: Int8Array | null = late.slice();
      for (const [n, v] of held.entries()) if (v >= 0) wires[n] = v;
      for (let pass = 0; wires && pass < 8 && wires[clock]; pass++) wires = this.delay(wires, held);
      wires = wires && this.delay(wires, held);
      if (!wires || this.hears(m, wires)) return false;
    }
    return true;
  }

  private level(wires: Int8Array, chip: Fitted, pin: number): Bit {
    const v = wires[chip.nets[pin]];
    return v < 0 ? open(chip.model) : (v as Bit);
  }

  /** Works out where the block of addresses round `address` leads, for reading or for writing. */
  private resolve(address: number, write: boolean): void {
    const from = address & ~(this.block - 1);
    const table = write ? this.writes : this.reads;
    const found = this.decide(from, write);
    for (let a = from; a < from + this.block; a++) table[a] = typeof found === 'number' ? found : found(a);
  }

  private decide(from: number, write: boolean): number | ((address: number) => number) {
    const first = this.levelsAt(from, write, 0);
    const second = this.levelsAt(from, write, 1);
    if (!first || !second) return CIRCUIT;
    for (const [k, wires] of [first, second].entries()) {
      // The CPU's clock has to follow the oscillator's, and what isn't ours to stay as it was.
      if (this.level(wires, this.cpu, CPU.phi2) !== k) return CIRCUIT;
      if (this.minded.map((n) => wires[n]).join() !== this.restWas) return CIRCUIT;
    }
    const hears = this.rams.filter((m) => this.hears(m, second));
    const talks = this.rams.filter((m) => {
      const { ce, oe } = m.chip.model.memory!;
      return !hears.includes(m) && !this.level(second, m.chip, ce) && !this.level(second, m.chip, oe);
    });
    const ports = this.ports.filter((c) =>
      c.model.port!.select.every(([pin, level]) => this.level(second, c, pin) === level),
    );
    if (ports.some((c) => this.level(second, c, c.model.port!.write) !== (write ? 0 : 1))) return CIRCUIT;
    if (ports.some((c) => c.model.port!.data.some((pin, i) => c.nets[pin] !== this.data[i]))) return CIRCUIT;
    if (!write && this.rams.some((m) => this.hears(m, first) || this.hears(m, second))) return CIRCUIT;
    if (write && !(this.clean ??= this.rams.every((m) => this.keeps(m)))) return CIRCUIT;
    const answers = write ? hears : talks;
    if (answers.length > 1 || ports.length > 1) return CIRCUIT;
    const place = answers.length ? this.place(answers[0], from, second) : null;
    if (write && answers[0]?.chip.model.nonvolatile) return CIRCUIT;
    if (ports.length && place) {
      // Two would answer at once; but two can listen: a RAM often hears what's written to other chips as well.
      if (!write) return CIRCUIT;
      for (let a = from; a < from + this.block; a++) this.heard.set(a, place(a));
    }
    if (ports.length) {
      const [chip] = ports;
      const { registers } = chip.model.port!;
      const lines = registers.map((pin) => this.address.indexOf(chip.nets[pin]));
      const held = registers.map((pin) => this.level(second, chip, pin));
      const base = PORTS - this.ports.indexOf(chip) * 16;
      return (a) => base - lines.reduce((r, line, k) => r | ((line >= 0 ? (a >> line) & 1 : held[k]) << k), 0);
    }
    return place ?? NOTHING;
  }

  /** Where in `memory` each address of the block at `from` is. */
  private place(memory: Memory, from: number, wires: Int8Array): (address: number) => number {
    const number = this.rams.indexOf(memory) << 16;
    const { address: lines } = memory.chip.model.memory!;
    const place = lines.reduce((sum, pin, k) => sum | (this.level(wires, memory.chip, pin) << k), 0);
    // `from` has zeros in the lines the block goes over, but for ones below it.
    const high = place & ~memory.low[from & 0xff];
    return (a) => {
      const at = number | high | memory.low[a & 0xff];
      return memory.out ? CROSSED - at : at;
    };
  }

  // ---- the bus, for Fast65 ----

  readOther(address: number, clock: number): number {
    const e = this.reads[address];
    if (e === UNKNOWN) {
      this.resolve(address, false);
      const now = this.reads[address];
      return now >= 0 ? this.memories[now >>> 16][now & 0xffff] : this.readOther(address, clock);
    }
    if (e === NOTHING) return 0;
    if (e <= CROSSED) {
      const at = CROSSED - e;
      return this.rams[at >>> 16].out![this.memories[at >>> 16][at & 0xffff]];
    }
    return this.reach(e, false, 0, clock);
  }

  writeOther(address: number, value: number, clock: number): void {
    const e = this.writes[address];
    if (e === UNKNOWN) {
      this.resolve(address, true);
      const now = this.writes[address];
      if (now >= 0) this.memories[now >>> 16][now & 0xffff] = value;
      else this.writeOther(address, value, clock);
    } else if (e <= CROSSED) {
      const at = CROSSED - e;
      this.memories[at >>> 16][at & 0xffff] = this.rams[at >>> 16].in![value];
    } else if (e !== NOTHING) {
      this.reach(e, true, value, clock);
      const also = this.heard.get(address);
      if (also === undefined || this.fast!.halt === Halt.Undo) return;
      const at = also <= CROSSED ? CROSSED - also : also;
      const its = also <= CROSSED ? this.rams[at >>> 16].in![value] : value;
      this.memories[at >>> 16][at & 0xffff] = its;
    }
  }

  /** A clock cycle on a chip with registers, if the circuit is known to stay as it is till its end. */
  private reach(e: number, write: boolean, value: number, clock: number): number {
    const fast = this.fast!;
    if (fast.halt === Halt.Undo) return 0;
    const cycle = aheadOf(this.cpu.state!).cycle + clock;
    if (e === CIRCUIT) this.waits = NaN;
    // The whole of the instruction has to fit, so for INC and its like it's settled when it first reads.
    else if (cycle + 1 + fast.after > this.until && cycle - this.used > 2) this.waits = cycle + 1 + fast.after;
    else {
      this.used = cycle;
      const k = PORTS - e;
      const chip = this.ports[k >> 4];
      const done = chip.model.port!.access(chip.state!, k & 15, write, value, cycle, this.hz);
      if (done.changed) {
        this.changed.add(chip);
        fast.halt = Halt.After;
      }
      return done.value;
    }
    fast.halt = Halt.Undo;
    return 0;
  }

  // ---- running ----

  run(io: ChipIO, s: ChipState): boolean {
    const me = aheadOf(s);
    const cpu = s.cpu!;
    if (!me.on) {
      if ((this.oscillator.state?.module as Oscillator | undefined)?.kept) this.keep(false);
      return io.now >= me.starts && this.start(io, s, me);
    }
    const cycles = io.now * this.hz;
    if (me.held && !me.stops) {
      if (cpu.resetLow) return true;
      // It comes out of it as the clock next falls.
      me.cycle = Math.floor(cycles + 1e-6) + 1;
      me.stops = true;
      this.told(me);
    }
    // Something has changed on its pins while it was ahead: it'll see to it when the circuit has caught up.
    if (cycles < me.cycle - 1e-4) {
      s.wake = me.cycle / this.hz;
      return true;
    }
    if (cpu.resetLow && !me.stops) {
      // Nothing happens till that's let go of, but that everything else goes on.
      me.held = true;
      s.wake = Infinity;
      return true;
    }
    // Something changed at this very moment: whoever else that's for has to see it first.
    if (!((s.wake ?? Infinity) <= io.now)) {
      s.wake = io.now + SETTLED;
      return true;
    }
    if (me.stops || !io.get(CPU.rdy) || !io.get(CPU.be) || !this.sound() || !this.same(me)) {
      this.stop(s, me);
      return false;
    }
    if (this.changed.size) {
      // They show what it did to them now, and it goes on when they have.
      for (const chip of this.changed) this.around.mark(chip);
      this.changed.clear();
      s.wake = io.now + SETTLED;
      return true;
    }
    this.go(io, s, me, cycles);
    return true;
  }

  private start(io: ChipIO, s: ChipState, me: Ahead): boolean {
    const cpu = s.cpu!;
    me.starts = s.wake = Infinity;
    const cycle = Math.round(io.now * this.hz);
    const steady = Math.abs(io.now * this.hz - cycle) < 0.01 && !io.get(CPU.phi2) && io.get(CPU.rdy) && io.get(CPU.be);
    if (!steady || !(cpu.between || cpu.resetLow) || !this.sound() || !this.rests(cpu.pc)) return false;
    if (!cpu.resetLow) {
      if (this.reads[cpu.pc] === UNKNOWN) this.resolve(cpu.pc, false);
      if (this.reads[cpu.pc] === CIRCUIT) return false;
    }
    Object.assign(me, { on: true, held: false, stops: false, cycle, by: this.by, hz: this.hz, at: cpu.pc });
    // The clock that has just ended was an ordinary one: it has looked at what comes after it.
    me.look = Look.Nothing;
    this.told(me);
    this.keep(true);
    s.wake = io.now;
    return true;
  }

  /** Goes on where another left off, after a change to the circuit. */
  takeUp(): void {
    const me = this.cpu.state && aheadOf(this.cpu.state);
    if (me?.on && me.by === this.by && me.hz === this.hz) this.keep(true);
  }

  private stop(s: ChipState, me: Ahead): void {
    this.told(me);
    this.keep(false);
    s.wake = Infinity;
    goOn(s, me);
  }

  /** Where the oscillator is to go on from, whenever it has to. */
  private told(me: Ahead): void {
    (this.oscillator.state!.module as Oscillator).from = me.cycle / this.hz;
  }

  /** Has the oscillator hold still, or go on. */
  keep(kept: boolean): void {
    const its = this.oscillator.state?.module as Oscillator | undefined;
    if (!its || its.kept === kept) return;
    its.kept = kept;
    this.around.mark(this.oscillator);
    for (const chip of this.ports) this.around.mark(chip);
  }

  /** Whether all of it has power. */
  private sound(): boolean {
    const powered = (c: Fitted): boolean => c.powered;
    return [this.oscillator, ...this.gates, ...this.ports, ...this.rams.map((m) => m.chip)].every(powered);
  }

  /** Whether what comes from outside is as it was when the addresses were worked out, or it can go on all the same. */
  private same(me: Ahead): boolean {
    return this.outsideNow() === this.outsideWas || this.rests(me.at);
  }

  private outsideNow(): string {
    let now = '';
    for (const { chip, pin } of this.outside) now += chip.levels[pin];
    return now;
  }

  /**
   * Whether the circuit can be left as it is now, with the clock low and the CPU about to read from `address`: what
   * else is on the wires has to take no notice of what goes by on the address and data buses.
   */
  private rests(address: number): boolean {
    const wires = this.wiresAt(address, false, 0);
    if (!wires) return false;
    const outside = this.outsideNow();
    const rest = this.minded.map((n) => wires[n]).join();
    if (outside !== this.outsideWas || rest !== this.restWas) this.forget();
    this.outsideWas = outside;
    this.restWas = rest;
    return this.others.every((chip) => this.minds(chip, wires));
  }

  /** What the addresses lead to has to be worked out again. */
  private forget(): void {
    this.reads.fill(UNKNOWN);
    this.writes.fill(UNKNOWN);
    this.levels.clear();
    this.heard.clear();
    this.clean = null;
  }

  /** Whether `chip` stays as it is whatever's on the buses, as long as the rest of its pins do. */
  private minds(chip: Fitted, wires: Int8Array): boolean {
    const { model, nets, levels, state } = chip;
    if (!chip.powered || !state) return true;
    if (model.still) return this.level(wires, chip, model.still.pin) === model.still.level;
    if (state.module || state.lcd || state.tft || model.clocked || (state.mem?.length ?? 0) > 64) return false;
    const bus = new Set([...this.address, ...this.data, this.write]);
    const after = (seed: number): string => {
      const s = { q: state.q, latch: state.latch, addr: state.addr, mem: state.mem?.slice() };
      const drives: Drive[] = [];
      const io = {
        vcc: 5,
        now: 0,
        part: chip.part,
        get: (pin: number): Bit =>
          bus.has(nets[pin]) ? (((seed >> (nets[pin] % 13)) & 1) as Bit) : (levels[pin] as Bit),
        rose: () => false,
        fell: () => false,
        set: (pin: number, v: Drive): void => void (drives[pin] = v),
        wrote: () => {},
      };
      model.eval(io as unknown as ChipIO, s);
      // Nor may it have anything to say on the buses itself.
      if (drives.some((v, pin) => v !== null && bus.has(nets[pin]))) return '';
      return JSON.stringify([s.q, s.latch, s.addr, s.mem ? [...s.mem] : 0, drives]);
    };
    const as = after(0);
    return !!as && [0x1fff, 0x0aaa, 0x1555, 0x0c31, 0x13ce].every((seed) => after(seed) === as);
  }

  private go(io: ChipIO, s: ChipState, me: Ahead, cycles: number): void {
    const cpu = s.cpu!;
    if (this.fast === null) this.fast = new Fast65(cpu, this);
    const { fast } = this;
    this.memories = this.rams.map((m) => m.chip.state!.mem!);
    // How long the circuit is known to stay as it is.
    const due = (io.horizon?.() ?? Infinity) * this.hz;
    this.until = Math.max(cycles + 1e-4, Math.min(due, cycles + AHEAD * this.hz));
    this.waits = NaN;
    fast.look = me.look;
    const logs = io.now - (s.asked ?? -Infinity) < LOG_FOR;
    const counts = this.runs++ % COUNT_EVERY === 0;
    if (!logs && !counts) fast.log = null;
    else if (!fast.log || logs) fast.log = [];
    fast.run(this.until - me.cycle);
    if (counts) this.count(fast.log!);
    this.tally(fast.clock);
    if (logs) keepLog(s, me, fast.log!);
    else {
      me.log = [];
      s.cycles = (s.cycles ?? 0) + fast.clock;
    }
    me.cycle += fast.clock;
    me.look = fast.look;
    this.told(me);
    Object.assign(cpu.bus, { addr: cpu.pc, write: false, sync: true, vectorPull: false, memoryLock: false });
    s.wake = me.cycle / this.hz;
    if (fast.halt !== Halt.Undo) return;
    if (this.waits > 0) s.wake = this.waits / this.hz;
    else me.stops = true;
  }

  // ---- for showing how busy the wires are ----

  /** For each wire of the buses and from the gates, how many times it went high in a clock when last counted, and for how much of it. */
  private busy: { n: number; rises: number; high: number }[] = [];

  /** Goes through the first of a run's clocks to see what each wire did. */
  private count(log: readonly number[]): void {
    const clocks = Math.min(log.length, COUNT_CLOCKS);
    if (clocks < 8) return;
    const nets = [...new Set([...this.gates.flatMap((g) => g.model.outputs.map((pin) => g.nets[pin])), this.write])];
    const counted = [...this.address, ...this.data, ...nets];
    const was = new Int8Array(counted.length).fill(-1);
    const busy = counted.map((n) => ({ n, rises: 0, high: 0 }));
    const see = (k: number, level: number): void => {
      if (level > 0) busy[k].high += 0.5 / clocks;
      if (level === 1 && was[k] === 0) busy[k].rises += 1 / clocks;
      if (level >= 0) was[k] = level;
    };
    const { length: bits } = this.address;
    for (let i = 0; i < clocks; i++) {
      const c = log[i];
      const write = !!(c & WRITE);
      for (const phi2 of [0, 1] as const) {
        const wires = this.levelsAt(c & 0xffff, write, phi2);
        for (let k = 0; k < bits; k++) see(k, (c >> k) & 1);
        for (let k = 0; k < 8; k++) see(bits + k, phi2 ? (c >> (16 + k)) & 1 : -1);
        if (wires) nets.forEach((n, k) => see(bits + 8 + k, wires[n]));
      }
    }
    this.busy = busy;
  }

  /** Has the circuit know of what went by on the wires in a run of `clocks`. */
  private tally(clocks: number): void {
    const { around, cpu, oscillator } = this;
    const span = clocks / this.hz;
    const timed = new Set([
      oscillator.nets[OSCILLATOR_OUT],
      ...[CPU.phi1Out, CPU.phi2, CPU.phi2Out].map((pin) => cpu.nets[pin]),
    ]);
    for (const n of timed) around.tally(n, clocks, span / 2, span);
    for (const { n, rises, high } of this.busy) if (!timed.has(n)) around.tally(n, rises * clocks, high * span, span);
  }
}

/** Keeps what a run put on the bus, for `readLog`. */
function keepLog(s: ChipState, me: Ahead, log: number[]): void {
  const n = s.cycles ?? 0;
  me.log.push({ cycle: me.cycle, n, of: log.length > LOG_MAX ? log.slice(-LOG_MAX) : log });
  s.cycles = n + log.length;
  if (log.length > LOG_MAX)
    Object.assign(me.log[me.log.length - 1], { cycle: me.cycle + log.length - LOG_MAX, n: s.cycles - LOG_MAX });
  me.logged += log.length;
  while (me.logged - me.log[0].of.length > LOG_MAX) me.logged -= me.log.shift()!.of.length;
}

/** A CPU's bus log, as rows, with what it has done ahead of the circuit by now. */
export function readLog(s: ChipState, now: number): readonly BusRecord[] | null {
  s.asked = now;
  const me = s.module as Ahead | undefined;
  if (!me?.log.length) return s.bus ?? null;
  const rows = (s.bus ??= []);
  // Rows it wasn't asked for are missing: it starts over after them.
  if (rows.length && rows[rows.length - 1].n !== me.log[0].n) rows.length = 0;
  for (const { cycle, n, of } of me.log)
    of.forEach((c, i) =>
      rows.push({
        t: (cycle + i + 1) / me.hz,
        n: n + i + 1,
        addr: c & 0xffff,
        data: (c >> 16) & 0xff,
        read: !(c & WRITE),
        sync: !!(c & SYNC),
      }),
    );
  me.log = [];
  me.logged = 0;
  if (rows.length > LOG_MAX) rows.splice(0, rows.length - LOG_MAX / 2);
  return rows;
}
