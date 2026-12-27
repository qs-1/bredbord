// Why a circuit does nothing. The simulator says when something is being harmed or can't work; this looks for
// the mistakes that harm nothing and leave people staring at a dark LED: one in backwards, a wire one column
// off, both legs in one strip, a resistor a thousand times too big. Each hint says what's wrong and what to do.
//
// A false alarm is worse than silence, so a check only speaks up about what can't be meant. Left alone are a
// capacitor's open leg, gates and outputs nobody uses, open 74LS inputs (they read high), wires brought out
// from a chip for later, parts parked on the board with nothing on them, and anything a probe, a note or an
// instrument is on.
//
// Most of it is in the wiring, looked over once per circuit (the constructor). `hints` adds what only shows as
// it runs. `Hints` decides when they're shown.

import { BATTERIES } from './batteries';
import { BOARDS, boardOf, isAtmega, pinOf } from './boards';
import { boardSpec, describeHole, type Hole, type TerminalRow } from './breadboard';
import { holeKey, type CircuitDoc, type HoleRef, type Id, type PartDoc, type WireDoc } from './circuit';
import { breadboardsOf } from './desk-boards';
import type { Connectivity } from './netlist';
import {
  buttonPairs,
  formatOhms,
  LED_VF,
  type PartDef,
  PARTS,
  powerSideVolts,
  RESISTOR_VALUES,
  SEGMENT_PINS,
  windingOhms,
} from './parts';
import { terminalsOf } from './scope';
import { CHIP_MODELS } from './sim/chips';
import { circuitsOf, levelsOf, onPaper, sourcesOf } from './sources';
import { MODULE_MODELS } from './sim/modules';
import type { Problem, SimResult } from './sim/simulator';
import { isPinAgain } from './uno';

/** Under this an LED is as good as off, amps. */
const DIM_AMPS = 1e-4;
/** What a suggested resistor lets through, amps: bright, and easy on the LED and what drives it. */
const GOOD_AMPS = 0.015;
/** Voltages this close to a rail's count as held there. */
const NEAR_RAIL = 0.3;
/** Pins named in one hint before it says how many more. */
const NAMED_PINS = 3;

interface Pin {
  part: PartDoc;
  def: PartDef;
  /** Index into the part's pins. */
  i: number;
}

/** What's plugged into a strip of holes. */
interface Plug {
  ref: HoleRef;
  part?: PartDoc;
  wire?: WireDoc;
}

/** A leg or a wire's end with nothing else on it. */
interface Loose {
  net: number;
  ref: HoleRef;
  row: TerminalRow;
  col: number;
  part?: PartDoc;
  wire?: WireDoc;
  /** Nothing to speak up about by itself, only when something else that's loose is right beside it. */
  quiet: boolean;
}

/** A way from one net to another through a part that conducts both ways. */
interface Way {
  to: number;
  part: PartDoc | null;
  /** Its resistance, or 0 for a switch's contacts, whichever way the switch is. */
  ohms: number;
}

/** Grounds joined by less than this are one: a meter measuring the current, or a resistor to measure it across. */
const SAME_GROUND = 10;

const isTwoLegged = (def: PartDef): boolean =>
  def.kind === 'resistor' ||
  def.kind === 'led' ||
  def.kind === 'diode' ||
  def.kind === 'capacitor' ||
  def.kind === 'inductor';

/** A two-legged part in a sentence. */
const nameOf = (def: PartDef): string => (def.kind === 'led' ? 'LED' : def.kind);

/** The pins joined inside a part by a resistance, or by contacts that can be closed. */
function waysThrough(part: PartDoc, def: PartDef): [number, number, number][] {
  switch (def.kind) {
    case 'resistor':
      return [[0, 1, part.value ?? 470]];
    case 'inductor':
      return [[0, 1, windingOhms(part.value ?? 10e-3)]];
    case 'network':
      return Array.from({ length: def.pins - 1 }, (_, k) => [0, k + 1, part.value ?? 1000]);
    case 'pot':
      return [
        [0, 1, part.value ?? 1e6],
        [1, 2, part.value ?? 1e6],
      ];
    case 'slide':
      return [
        [1, 0, 0],
        [1, 2, 0],
      ];
    case 'pushswitch':
      return [
        [1, 0, 0],
        [1, 2, 0],
        [4, 3, 0],
        [4, 5, 0],
      ];
    case 'button': {
      const [[a, b], [c, d]] = buttonPairs(part.pins);
      return [
        [a, b, 0],
        [c, d, 0],
        [a, c, 0],
      ];
    }
    case 'dipswitch':
      return Array.from({ length: def.positions }, (_, s) => [s, 2 * def.positions - 1 - s, 0]);
    case 'module':
      if (MODULE_MODELS[def.id]?.powers) return [];
      return (MODULE_MODELS[def.id]?.joins ?? []).map(([a, b]) => [a - 1, b - 1, 0]);
    default:
      return [];
  }
}

/** Sensors that are only a resistor, by what to call them: they need another to make a voltage of it. */
const BARE_SENSORS: Readonly<Record<string, string>> = {
  'sensor-light': 'light sensor',
  'sensor-thermistor': 'thermistor',
};

/** The lights in a part, as its anode and cathode pins. */
function lampsOf(def: PartDef): [number, number][] {
  if (def.kind === 'led') return [[0, 1]];
  if (def.kind === 'bargraph') return Array.from({ length: def.segments }, (_, s) => [s, 2 * def.segments - 1 - s]);
  // One that's only LEDs, such as an RGB one.
  if (def.kind === 'module' && MODULE_MODELS[def.id]?.passive)
    return (MODULE_MODELS[def.id].leds ?? []).map(({ anode, cathode }) => [anode - 1, cathode - 1]);
  if (def.kind !== 'display') return [];
  // Both common pins are the same inside; people wire either.
  return SEGMENT_PINS.flatMap((pin) =>
    [2, 7].map((common): [number, number] => (def.common === 'cathode' ? [pin - 1, common] : [common, pin - 1])),
  );
}

/** Whether a pin can drive its net: a chip's output, or a microcontroller's I/O pin. */
function drives({ part, def, i }: Pin): boolean {
  if (def.kind === 'dip') return !!CHIP_MODELS[def.id]?.outputs.includes(i + 1);
  if (def.kind === 'module') return !!MODULE_MODELS[def.id]?.outputs.includes(i + 1);
  const board = boardOf(def);
  if (!board) return false;
  // Its regulators give what comes in at one of its power pins, or at its barrel jack, out at the others.
  if (part.jack && i + 1 === board.feed.pin) return true;
  if (part.unplugged && [board.v5, board.v3].includes(i + 1)) return true;
  return board.io.test(board.pins[i]);
}

const list = (names: readonly string[]): string => {
  const more = names.length - NAMED_PINS;
  if (more > 1) return `${names.slice(0, NAMED_PINS).join(', ')} and ${more} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
};

export class Checker {
  private readonly pins = new Map<number, Pin[]>();
  /** Nets with a lead of an instrument, a supply, a probe or a note on them: somebody means them. */
  private readonly meant = new Set<number>();
  private readonly ways = new Map<number, Way[]>();
  /** Nets held at a voltage by what powers the circuit, with a hole on each. */
  private readonly rails = new Map<number, { volts: number; at: HoleRef }>();
  /** Nets of a power module's side whose jumper is off, and the module. */
  private readonly off = new Map<number, Id>();
  private readonly plugs = new Map<string, Plug[]>();
  private readonly taken = new Set<string>();
  /** The highest voltage there is. */
  private readonly top: number;
  /** And the lowest: 0 V, or below it with a negative supply. */
  private readonly bottom: number;
  /** Nets with a power rail on them. */
  private readonly railed = new Set<number>();
  /** Nets with a wire that a hint says goes nowhere: what's on them needs no hint of its own. */
  private readonly dangling = new Set<number>();
  private readonly found: Problem[] = [];

  constructor(
    private readonly doc: CircuitDoc,
    private readonly conn: Connectivity,
  ) {
    for (const part of doc.parts) {
      const def = PARTS[part.def];
      if (!def) continue;
      const nets = part.pins.map((ref) => conn.netOf(ref));
      part.pins.forEach((ref, i) => {
        if (nets[i] < 0) return;
        if (!isPinAgain(part.def, i)) this.push(this.pins, nets[i], { part, def, i });
        this.plug({ ref, part });
      });
      for (const [a, b, ohms] of waysThrough(part, def)) this.join(nets[a], nets[b], part, ohms);
    }
    for (const wire of doc.wires) for (const ref of [wire.a, wire.b]) this.plug({ ref, wire });
    for (const { at } of [...(doc.probes ?? []), ...(doc.notes ?? [])]) this.meant.add(conn.netOf(at));
    for (const meter of doc.meters ?? []) {
      const [com, volts, ma, a] = ['COM', 'V', 'mA', 'A'].map((hole) => conn.netOf({ board: meter.id, hole }));
      for (const n of [com, volts, ma, a]) this.meant.add(n);
      this.join(com, ma, null, 0);
      this.join(com, a, null, 0);
    }
    for (const scope of doc.scopes ?? [])
      for (const hole of Object.keys(terminalsOf(scope))) this.meant.add(conn.netOf({ board: scope.id, hole }));
    // A bench supply's leads feed whatever column they're in, with no rail in between.
    for (const generator of doc.generators ?? [])
      for (const hole of ['OUT', 'GND']) this.meant.add(conn.netOf({ board: generator.id, hole }));
    for (const supply of doc.supplies ?? [])
      for (const hole of ['+', '-']) this.meant.add(conn.netOf({ board: supply.id, hole }));
    this.findRails();
    this.top = Math.max(0, ...[...this.rails.values()].map((r) => r.volts));
    this.bottom = Math.min(0, ...[...this.rails.values()].map((r) => r.volts));

    if (!this.rails.size) this.nothingOn();
    else {
      this.unpoweredRails();
      this.sameStrip();
      this.backwards();
      this.looseEnds();
      this.grounds();
    }
  }

  /** Everything worth saying now, given how the circuit is running. */
  hints(result: SimResult): Problem[] {
    if (!result.live) return this.rails.size || result.problems.length ? [] : this.found;
    // A part that has a problem of its own needs no hint too.
    const told = new Set(result.problems.map((p) => p.partId));
    const found = this.found.filter((p) => !p.partId || !told.has(p.partId));
    if (this.rails.size)
      found.push(...this.dimLeds(result, told), ...this.unheldInputs(result), ...this.noDivider(result));
    return found;
  }

  // ---- the circuit ----

  private push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  }

  private join(a: number, b: number, part: PartDoc | null, ohms: number): void {
    if (a < 0 || b < 0 || a === b) return;
    this.push(this.ways, a, { to: b, part, ohms });
    this.push(this.ways, b, { to: a, part, ohms });
  }

  private plug(plug: Plug): void {
    this.taken.add(holeKey(plug.ref));
    const strip = this.strip(plug.ref);
    if (strip) this.push(this.plugs, strip, plug);
  }

  private hole(ref: HoleRef): Hole | undefined {
    const board = this.doc.boards.find((b) => b.id === ref.board);
    return board && boardSpec(board.type).hole(ref.hole);
  }

  /** The strip of joined holes a hole is in, or null for an instrument's terminal. */
  private strip(ref: HoleRef): string | null {
    const hole = this.hole(ref);
    return hole ? `${ref.board}:${hole.group}` : null;
  }

  private findRails(): void {
    const { conn } = this;
    const doc = onPaper(this.doc);
    const sources = sourcesOf(doc, conn, () => true);
    const { near } = levelsOf(sources, doc, conn);
    for (const { at } of sources.flatMap((s) => s.holds)) {
      const n = conn.netOf(at);
      this.rails.set(n, { volts: near.get(n)!, at });
    }
    for (const { id, def, pins, state } of doc.parts)
      if (PARTS[def]?.kind === 'power')
        for (const side of [0, 1] as const)
          if (powerSideVolts(state, side) === null) this.off.set(conn.netOf(pins[side * 2]), id);
    // With every jumper off there's a ground and nothing else: that isn't power.
    const held = [...this.rails.values()].map((r) => r.volts);
    if (!held.some((v) => v !== 0)) this.rails.clear();
  }

  // ---- words ----

  /** Which board, when there's more than one. */
  private on(ref: HoleRef): string {
    const boards = breadboardsOf(this.doc);
    return boards.filter((b) => !b.on).length > 1 ? ` on board ${boards.findIndex((b) => b.id === ref.board) + 1}` : '';
  }

  private at(ref: HoleRef): string {
    return `${ref.hole}${this.on(ref)}`;
  }

  /** "top + rail". */
  private railName(ref: HoleRef): string {
    const name = describeHole(this.hole(ref)!);
    return `${name[0].toLowerCase()}${name.slice(1)}${this.on(ref)}`;
  }

  private say(message: string, about: { partId?: Id; wireId?: Id } = {}): void {
    this.found.push({ message, ...about, hint: true });
  }

  // ---- in the wiring ----

  /** The power's on and nothing gives any. */
  private nothingOn(): void {
    const module = this.doc.parts.find((p) => PARTS[p.def]?.kind === 'power');
    if (module)
      return this.say('Both of the power module’s jumpers are off, so nothing gets power. Set one to 5 V.', {
        partId: module.id,
      });
    const supply = this.doc.supplies?.[0];
    const board = this.doc.parts.find((p) => p.unplugged && !p.jack);
    if (board && !supply) {
      const facts = boardOf(PARTS[board.def])!;
      return this.say(
        `The ${facts.name}’s USB is unplugged, so nothing gets power. Plug it in, ${facts.jack ? 'use its barrel jack, ' : ''}or wire a bench supply to its ${pinOf(facts, facts.feed.pin)} and GND.`,
        { partId: board.id },
      );
    }
    if (!supply) return;
    const leads = ['+', '-'].map((hole) => this.conn.members({ board: supply.id, hole }).length > 1);
    this.say(
      supply.off
        ? 'The bench supply’s output is off, so nothing gets power. Switch it on.'
        : leads[0] && leads[1]
          ? 'The bench supply is set to 0 V. Turn its voltage up.'
          : 'The bench supply isn’t wired up, so nothing gets power. Run a wire from its + to a + rail and from its − to a − rail.',
      { partId: supply.id },
    );
  }

  /** Whether a net can get power through the resistors and switches on it, or through something that isn't for sure. */
  private fed(from: number, plus: boolean): boolean {
    const seen = new Set([from]);
    for (const n of seen) {
      const rail = this.rails.get(n);
      if (rail) {
        if (rail.volts > 0 === plus) return true;
        continue;
      }
      if (this.pins.get(n)?.some((p) => drives(p) || p.def.kind === 'transistor' || p.def.kind === 'diode'))
        return true;
      for (const way of this.ways.get(n) ?? []) seen.add(way.to);
    }
    return false;
  }

  /** Power rails with parts on them and no power: the other side of the board forgotten, or a Nano's 5V never wired. */
  private unpoweredRails(): void {
    for (const plugs of this.plugs.values()) {
      const { ref } = plugs[0];
      const hole = this.hole(ref)!;
      const n = this.conn.netOf(ref);
      if (!hole.rail || this.railed.has(n)) continue;
      this.railed.add(n);
      const plus = hole.rail[1] === '+';
      const users = this.pins.get(n)?.filter((p) => p.def.kind !== 'capacitor' && p.def.kind !== 'power');
      if (!users?.length || this.rails.has(n) || this.fed(n, plus)) continue;
      const module = this.off.get(n);
      const name = this.railName(ref);
      if (module)
        this.say(`The ${name} is switched off at the power module. Set that side’s jumper to 5 V.`, {
          partId: module,
        });
      else this.say(`The ${name} isn’t connected to power. ${this.wireItTo(ref, plus)}`);
    }
  }

  /** Where a rail can get its power from. */
  private wireItTo(ref: HoleRef, plus: boolean): string {
    const boards = [...this.doc.boards].sort((a, b) => Number(b.id === ref.board) - Number(a.id === ref.board));
    for (const board of boards)
      for (const hole of boardSpec(board.type).holes) {
        const at = { board: board.id, hole: hole.name };
        const rail = hole.rail && this.rails.get(this.conn.netOf(at));
        if (rail && (hole.rail![1] === '+') === plus && rail.volts > 0 === plus)
          return `Join it to the ${this.railName(at)} with a wire.`;
      }
    for (const [kind, board] of Object.entries(BOARDS))
      if (this.doc.parts.some((p) => PARTS[p.def]?.kind === kind))
        return `Wire it to the ${board.name}’s ${plus ? pinOf(board, board.plus) : 'GND'} pin.`;
    const battery = BATTERIES[this.doc.parts.find((p) => BATTERIES[p.def])?.def ?? ''];
    if (battery && !this.doc.supplies?.length)
      return `Put the ${battery.name.endsWith('s') ? 'batteries’' : `${battery.name}’s`} ${plus ? '+' : '−'} lead on it.`;
    return `Wire it to the bench supply’s ${plus ? '+' : '−'}.`;
  }

  /** Two-legged parts with both legs in one strip, which joins them. */
  private sameStrip(): void {
    for (const part of this.doc.parts) {
      const def = PARTS[part.def];
      if (!def || !isTwoLegged(def)) continue;
      const [a, b] = part.pins;
      const strip = this.strip(a);
      // On its own there it's only parked.
      if (!strip || strip !== this.strip(b) || this.plugs.get(strip)!.length < 3) continue;
      const hole = this.hole(a)!;
      const where = hole.rail ? `the ${this.railName(a)}` : `column ${a.hole.slice(1)}${this.on(a)}`;
      this.say(
        `Both legs of the ${nameOf(def)} are in ${where}, which joins them. Move one leg to another ${hole.rail ? 'strip' : 'column'}.`,
        { partId: part.id },
      );
    }
  }

  /**
   * The rails a light's leg gets to through resistors and switches, however they're set, or null if anything
   * else is on the way (a chip, a transistor, another light), which could take it anywhere.
   */
  private rests(from: number, light: PartDoc): number[] | null {
    const volts: number[] = [];
    const seen = new Set([from]);
    for (const n of seen) {
      const rail = this.rails.get(n);
      if (rail) {
        volts.push(rail.volts);
        continue;
      }
      if (this.pins.get(n)?.some((p) => p.part !== light && (drives(p) || !waysThrough(p.part, p.def).length)))
        return null;
      for (const way of this.ways.get(n) ?? []) seen.add(way.to);
    }
    return volts;
  }

  /** Whether a light's leg gets to a rail that `counts`, or to something that drives it, through anything at all. */
  private leads(from: number, light: PartDoc, counts: (volts: number) => boolean): boolean {
    const seen = new Set([from]);
    for (const n of seen) {
      const rail = this.rails.get(n);
      if (rail) {
        if (counts(rail.volts)) return true;
        continue;
      }
      for (const p of this.pins.get(n) ?? []) {
        if (p.part === light) continue;
        if (drives(p)) return true;
        if (['led', 'diode', 'transistor'].includes(p.def.kind))
          for (const ref of p.part.pins) seen.add(this.conn.netOf(ref));
      }
      for (const way of this.ways.get(n) ?? []) seen.add(way.to);
    }
    return false;
  }

  /**
   * Lights that can never light the way they're in: the anode has only ground to go to, or the cathode only
   * the top rail. That's so whatever the rest of the circuit does, which a reverse voltage alone isn't.
   */
  private backwards(): void {
    for (const part of this.doc.parts) {
      const def = PARTS[part.def];
      if (!def) continue;
      const nets = part.pins.map((ref) => this.conn.netOf(ref));
      const wired = lampsOf(def).filter(([a, k]) => nets[a] !== nets[k]);
      let wrong = 0;
      for (const [a, k] of wired) {
        const [anode, cathode] = [this.rests(nets[a], part), this.rests(nets[k], part)];
        const grounded = !!anode?.length && anode.every((v) => v === this.bottom);
        const topped = !!cathode?.length && cathode.every((v) => v === this.top);
        if (grounded && this.leads(nets[k], part, (v) => v > this.bottom)) wrong++;
        else if (topped && this.leads(nets[a], part, (v) => v < this.top)) wrong++;
        // One that has somewhere to go at both ends may light, for all the wiring says.
        else if (anode?.length !== 0 && cathode?.length !== 0) wrong = -Infinity;
      }
      if (wrong <= 0) continue;
      const about = { partId: part.id };
      if (def.kind === 'led') {
        // Two lights the opposite ways round across the same nets are one that shows which way current goes.
        const pair = this.pins
          .get(nets[0])
          ?.some((p) => p.def.kind === 'led' && p.i === 1 && this.conn.netOf(p.part.pins[0]) === nets[1]);
        if (!pair) this.say('LED is in backwards. Turn it round with Rotate.', about);
      } else if (def.kind === 'bargraph') this.say('The bar graph is in backwards. Turn it round with Rotate.', about);
      else if (def.kind === 'display')
        this.say(
          def.common === 'cathode'
            ? 'This display is common cathode: its common pins go to −, not +. Rewire it, or use a common anode one.'
            : 'This display is common anode: its common pins go to +, not −. Rewire it, or use a common cathode one.',
          about,
        );
      else if (def.id === 'rgb-led')
        this.say('This RGB LED is common cathode: its − leg goes to −. Rewire it, or use a common anode one.', about);
      else if (def.id === 'rgb-led-ca')
        this.say('This RGB LED is common anode: its + leg goes to +. Rewire it, or use a common cathode one.', about);
      else if (def.id === 'digits-4-cc')
        this.say('This display is common cathode: its DIG pins go to −. Rewire it, or use a common anode one.', about);
      else if (def.id === 'digits-4-ca')
        this.say('This display is common anode: its DIG pins go to +. Rewire it, or use a common cathode one.', about);
    }
  }

  /** Legs and wires that end where nothing else is, and what they were probably meant to meet. */
  private looseEnds(): void {
    const loose: Loose[] = [];
    const add = (ref: HoleRef, rest: Omit<Loose, 'ref' | 'net' | 'row' | 'col'>): void => {
      const hole = this.hole(ref);
      // Only the numbered columns: a rail with nothing on it is for later, or `unpoweredRails` says so.
      if (hole?.terminalRow)
        loose.push({ net: this.conn.netOf(ref), ref, row: hole.terminalRow, col: hole.col, ...rest });
    };
    for (const wire of this.doc.wires)
      for (const ref of [wire.a, wire.b]) {
        const strip = this.strip(ref);
        if (!strip || this.plugs.get(strip)!.length > 1 || this.marked(strip)) continue;
        const pins = this.pins.get(this.conn.netOf(ref)) ?? [];
        // Brought out from a chip it's for later; with nothing at its other end either, it's only lying there.
        const later = pins.some((p) => p.def.kind === 'dip') || (!pins.length && !this.rails.has(this.conn.netOf(ref)));
        add(ref, { wire, quiet: later });
      }
    const wires = new Set(loose.map((l) => l.net));
    for (const part of this.doc.parts) {
      const def = PARTS[part.def];
      if (!def || !isTwoLegged(def)) continue;
      const nets = part.pins.map((ref) => this.conn.netOf(ref));
      const alone = nets.map((n) => this.pins.get(n)?.length === 1 && !this.meant.has(n) && !this.railed.has(n));
      part.pins.forEach((ref, i) => {
        // Parts parked on the board have both legs loose. One with a wire to nowhere on it: the wire says so.
        if (alone[i])
          add(ref, { part, quiet: def.kind === 'capacitor' || (alone[0] && alone[1]) || wires.has(nets[i]) });
      });
    }

    const done = new Set<number>();
    const beside = (a: Loose, b: Loose): boolean => a.row <= 'e' === b.row <= 'e' && Math.abs(a.col - b.col) === 1;
    const across = (a: Loose, b: Loose): boolean => a.row <= 'e' !== b.row <= 'e' && a.col === b.col;
    for (const [near, tell] of [
      [beside, (a: Loose, b: Loose) => this.oneColumnOff(a, b)],
      [across, (a: Loose, b: Loose) => this.acrossChannel(a, b)],
    ] as const)
      loose.forEach((a, i) => {
        for (const b of loose.slice(i + 1)) {
          if (done.has(a.net) || done.has(b.net) || a.net === b.net || (a.quiet && b.quiet)) continue;
          if (a.ref.board !== b.ref.board || (a.part && a.part === b.part) || !near(a, b)) continue;
          tell(a, b);
          done.add(a.net).add(b.net);
        }
      });
    for (const end of loose) {
      if (end.quiet || done.has(end.net)) continue;
      done.add(end.net);
      if (end.wire)
        this.say(
          `The wire ends at ${this.at(end.ref)}, where nothing else is connected. Move that end to the column you meant, or delete it.`,
          { wireId: end.wire.id },
        );
      else
        this.say(
          `The ${this.legOf(end)} isn’t connected to anything. Put a wire or another part in column ${end.col + 1}, rows ${end.row <= 'e' ? 'a to e' : 'f to j'}.`,
          { partId: end.part!.id },
        );
    }
    for (const end of loose) if (end.wire && done.has(end.net)) this.dangling.add(end.net);
  }

  /**
   * Two things that give power, parts of one circuit, and no ground they share: a Nano switching a motor that has
   * a supply of its own. On a real board nothing would come of it, since a voltage is only one against a ground.
   */
  private grounds(): void {
    const { doc, conn } = this;
    // What each is called, how its ground is, and the nets it holds a set voltage apart.
    const given: { name: string; ground: string; nets: number[]; at: { partId: Id } }[] = [];
    for (const { id, kind, holds } of sourcesOf(doc, conn, () => true)) {
      const def = PARTS[doc.parts.find((p) => p.id === id)?.def ?? ''];
      const board = boardOf(def);
      const all = holds.map(({ at }) => conn.netOf(at));
      const add = (name: string, ground: string, nets = all): void =>
        void given.push({ name, ground, nets, at: { partId: id } });
      const grounds = all.filter((_, i) => holds[i].volts === 0);
      if (board) add(`the ${board.name}`, `the ${board.name}’s GND`, grounds);
      else if (kind === 'power') add('the power module', 'the − rail', grounds);
      else if (kind === 'battery') {
        const { name } = BATTERIES[def.id];
        add(`the ${name}`, `the ${name}’${name.endsWith('s') ? '' : 's'} −`);
      } else if (kind === 'supply') add('the bench supply', 'the bench supply’s −');
    }
    if (given.length < 2) return;
    const circuit = circuitsOf(doc, conn);
    const ground = new Map<number, number>();
    const same = (n: number): number => (ground.has(n) ? same(ground.get(n)!) : n);
    const join = (a: number, b: number): void => {
      if (same(a) !== same(b)) ground.set(same(a), same(b));
    };
    // Two that stand on each other needn't share more than the net they meet at.
    for (const { nets } of given) for (const n of nets) join(n, nets[0]);
    for (const [n, ways] of this.ways) for (const { to, ohms } of ways) if (ohms <= SAME_GROUND) join(to, n);
    const [first, ...rest] = given;
    const other = rest.find(
      (s) => circuit(s.nets[0]) === circuit(first.nets[0]) && same(s.nets[0]) !== same(first.nets[0]),
    );
    if (!other) return;
    this.say(
      `${first.name[0].toUpperCase()}${first.name.slice(1)} and ${other.name} have no ground in common. Join ${other.ground} to ${first.ground} with a wire.`,
      other.at,
    );
  }

  /** Whether a probe or a note is on a strip: somebody means it to be there. */
  private marked(strip: string): boolean {
    return [...(this.doc.probes ?? []), ...(this.doc.notes ?? [])].some(({ at }) => this.strip(at) === strip);
  }

  private legOf({ part, ref }: Loose): string {
    return `${nameOf(PARTS[part!.def])}’s leg at ${this.at(ref)}`;
  }

  private oneColumnOff(a: Loose, b: Loose): void {
    // The wire is the easier one to move.
    if (b.wire && !a.wire) [a, b] = [b, a];
    if (a.wire && b.wire)
      this.say(
        `Two wires end side by side, at ${a.ref.hole} and ${this.at(b.ref)}, and don’t meet. Put both in one column.`,
        {
          wireId: a.wire.id,
        },
      );
    else if (a.wire)
      this.say(
        `The wire ends at ${this.at(a.ref)}, where nothing else is connected. Move that end to column ${b.col + 1}, to meet the ${nameOf(PARTS[b.part!.def])}’s leg.`,
        { wireId: a.wire.id },
      );
    else
      this.say(
        `The ${this.legOf(a)} and the ${nameOf(PARTS[b.part!.def])}’s at ${b.ref.hole} don’t meet. Put both in one column.`,
        { partId: (a.quiet ? b : a).part!.id },
      );
  }

  private acrossChannel(a: Loose, b: Loose): void {
    if (a.row > b.row) [a, b] = [b, a];
    // The free holes nearest the channel, for a wire over it.
    const free = (rows: string): string | undefined =>
      [...rows]
        .map((row) => `${row}${a.col + 1}`)
        .find((hole) => !this.taken.has(holeKey({ board: a.ref.board, hole })));
    const [from, to] = [free('edcba'), free('fghij')];
    const about = a.part ?? b.part;
    this.say(
      `${a.ref.hole} and ${this.at(b.ref)} aren’t joined: the centre channel splits each column in two. ` +
        (from && to ? `Add a wire from ${from} to ${to}.` : 'Join the two halves with a wire.'),
      about ? { partId: about.id } : { wireId: a.wire!.id },
    );
  }

  // ---- as it runs ----

  /** LEDs that are the right way round and on, with a resistor that lets nearly nothing through to them. */
  private dimLeds(result: SimResult, told: ReadonlySet<Id | undefined>): Problem[] {
    const out: Problem[] = [];
    const named = new Set<Id>();
    const holds = [...this.rails.values()].map((r) => result.volts(r.at) ?? NaN);
    const near = (v: number): boolean => holds.some((r) => Math.abs(r - v) < NEAR_RAIL);
    for (const part of this.doc.parts) {
      const def = PARTS[part.def];
      if (def?.kind !== 'led' || told.has(part.id)) continue;
      if (!((result.leds.get(part.id)?.current ?? 1) < DIM_AMPS)) continue;
      const volts = part.pins.map((ref) => result.volts(ref) ?? NaN);
      if (!(volts[0] - volts[1] > LED_VF[def.color] - 0.02)) continue;
      const culprit = this.limiter(part, result, near);
      if (!culprit) {
        const said = this.neverSetAsOutput(part, result);
        if (said) out.push(said);
        continue;
      }
      if (told.has(culprit.part.id) || named.has(culprit.part.id)) continue;
      named.add(culprit.part.id);
      const ohms = culprit.part.value ?? 470;
      const better = RESISTOR_VALUES.find((r) => r >= culprit.drop / GOOD_AMPS);
      if (!better || better >= ohms) continue;
      out.push({
        partId: culprit.part.id,
        message: `Almost no current gets to the LED: the ${formatOhms(ohms)} resistor is too big. Use about ${formatOhms(better)}.`,
        hint: true,
      });
    }
    return out;
  }

  /** An LED lit only by the pull-up of an Arduino's pin: digitalWrite(pin, HIGH) with no pinMode before it does that. */
  private neverSetAsOutput(led: PartDoc, result: SimResult): Problem | null {
    const anode = this.conn.netOf(led.pins[0]);
    const nets = [anode, ...(this.ways.get(anode) ?? []).map((way) => way.to)];
    for (const n of nets)
      for (const { part, i } of this.pins.get(n) ?? []) {
        if (!result.mcus.get(part.id)?.pulled?.includes(i + 1)) continue;
        const pin = pinOf(boardOf(PARTS[part.def])!, i + 1);
        return {
          partId: part.id,
          message: `The LED on ${pin} barely glows: the code has ${pin} as an input. Add pinMode(${pin.replace('D', '')}, OUTPUT) to setup.`,
          hint: true,
        };
      }
    return null;
  }

  /**
   * The resistor in line with an LED that takes nearly all of the voltage there is for it, if one does: from
   * the LED (and the lights and closed switches in line with it) to a rail, or to a chip's output, in one go.
   * Nothing else may be on the way, or the resistor could be a pull-up and the LED be waiting for a chip.
   */
  private limiter(
    led: PartDoc,
    result: SimResult,
    near: (v: number) => boolean,
  ): { part: PartDoc; drop: number } | null {
    const voltsAt = (p: PartDoc, i: number): number => result.volts(p.pins[i]) ?? NaN;
    const seen = new Set(led.pins.map((ref) => this.conn.netOf(ref)));
    let best: { part: PartDoc; drop: number } | null = null;
    for (const n of seen) {
      if (this.rails.has(n)) continue;
      const pins = this.pins.get(n) ?? [];
      const plain = pins.every(
        (p) => ['led', 'diode', 'resistor'].includes(p.def.kind) || waysThrough(p.part, p.def).some(([, , r]) => !r),
      );
      if (!plain) continue;
      for (const p of pins) {
        if (p.def.kind === 'resistor') {
          const far = p.part.pins[1 - p.i];
          const v = voltsAt(p.part, 1 - p.i);
          const drop = Math.abs(v - voltsAt(p.part, p.i));
          const held = near(v) || this.pins.get(this.conn.netOf(far))?.some((q) => q.def.kind === 'dip' && drives(q));
          if (held && drop / (p.part.value ?? 470) < 3 * DIM_AMPS && drop > (best?.drop ?? 0.2))
            best = { part: p.part, drop };
        } else if (p.def.kind === 'led' || p.def.kind === 'diode') seen.add(this.conn.netOf(p.part.pins[1 - p.i]));
      }
      const here = result.volts(pins[0].part.pins[pins[0].i]) ?? NaN;
      for (const way of this.ways.get(n) ?? []) {
        if (way.ohms || !way.part) continue;
        const there = way.part.pins.find((ref) => this.conn.netOf(ref) === way.to);
        // Closed contacts have the same voltage on both sides.
        if (there && Math.abs((result.volts(there) ?? NaN) - here) < 0.01) seen.add(way.to);
      }
    }
    return best;
  }

  /**
   * A light sensor or thermistor from a rail straight to an analog pin. Each is only a resistor: with no second one
   * to share the voltage with, the pin is at the rail whatever the sensor feels, and the reading never moves.
   */
  private noDivider(result: SimResult): Problem[] {
    const out: Problem[] = [];
    for (const part of this.doc.parts) {
      const name = BARE_SENSORS[part.def];
      if (!name) continue;
      const nets = part.pins.map((ref) => this.conn.netOf(ref));
      for (const i of [0, 1]) {
        const rail = this.rails.get(nets[1 - i]);
        const others = (this.pins.get(nets[i]) ?? []).filter((p) => p.part !== part && p.def.kind !== 'capacitor');
        const [mcu] = others;
        if (!rail || this.rails.has(nets[i]) || others.length !== 1) continue;
        const board = boardOf(mcu.def);
        if (!board?.analog.test(board.pins[mcu.i])) continue;
        const pin = pinOf(board, mcu.i + 1);
        // A pin's own pull-up, or one it drives, isn't at the rail.
        const off = (result.volts(part.pins[i]) ?? NaN) - rail.volts;
        if (!(Math.abs(off) < 0.005)) continue;
        const to = rail.volts > 0 ? 'GND' : pinOf(board, board.plus);
        out.push({
          partId: part.id,
          message: `${pin} has only the ${name} on it, so it reads the same whatever happens. Add a 10 kΩ resistor from ${pin} to ${to}.`,
          hint: true,
        });
      }
    }
    return out;
  }

  /** Inputs a microcontroller's program reads with nothing holding them: a button with no pull-up, mostly. */
  private unheldInputs(result: SimResult): Problem[] {
    const out: Problem[] = [];
    for (const [id, { unheld }] of result.mcus) {
      const part = this.doc.parts.find((p) => p.id === id);
      const board = part && boardOf(PARTS[part.def]);
      if (!board || !unheld?.length) continue;
      const pins = unheld.filter((pin) => !this.dangling.has(this.conn.netOf(part.pins[pin - 1])));
      const tell = (names: string[], what: (names: string, it: string) => string): void => {
        if (names.length)
          out.push({ partId: id, message: what(list(names), names.length > 1 ? 'them' : 'it'), hint: true });
      };
      if (!isAtmega(PARTS[part.def]))
        tell(
          pins.map((pin) => pinOf(board, pin)),
          (names, it) =>
            `The code has ${names} as ${it === 'it' ? 'an input' : 'inputs'}, but nothing holds ${it} high or low. Use Pin.PULL_UP in the code, or a 10 kΩ resistor to 3V3 or GND.`,
        );
      else {
        const names = pins.map((pin) => board.pins[pin - 1]);
        tell(
          names.filter((name) => !/^A\d/.test(name)),
          (names, it) =>
            `The code reads ${names}, but nothing holds ${it} high or low. Use INPUT_PULLUP in the code, or a 10 kΩ resistor to 5V or GND.`,
        );
        tell(
          names.filter((name) => /^A\d/.test(name)),
          (names, it) =>
            `The code reads ${names}, but nothing gives ${it} a voltage. Wire up what it’s meant to read, such as a potentiometer’s middle leg.`,
        );
      }
    }
    return out;
  }
}

/** How long a hint has to have held before it's shown, milliseconds. */
export const HINT_AFTER = 2000;

/**
 * Which hints are shown: ones that have held for a while without a break, so none come up for a circuit half
 * way through being wired or an LED half way through a blink.
 */
export class Hints {
  private readonly since = new Map<string, number>();

  /** The power has gone off. */
  reset(): void {
    this.since.clear();
  }

  /** What there is to show of what's been `found`, at `now` milliseconds, and when to look again (Infinity: no need). */
  shown(found: readonly Problem[], now: number): { hints: Problem[]; next: number } {
    const key = (p: Problem): string => `${p.partId ?? p.wireId ?? ''}|${p.message}`;
    const keys = new Set(found.map(key));
    for (const k of this.since.keys()) if (!keys.has(k)) this.since.delete(k);
    for (const k of keys) if (!this.since.has(k)) this.since.set(k, now);
    const due = (p: Problem): number => this.since.get(key(p))! + HINT_AFTER;
    return {
      hints: found.filter((p) => due(p) <= now),
      next: Math.min(Infinity, ...found.map(due).filter((t) => t > now)),
    };
  }
}
