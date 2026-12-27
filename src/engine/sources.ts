// What gives a circuit its power, and the voltage each net it's wired to is held at. A source only says how far
// apart its own terminals are: two bench supplies with one's + on the other's − make 24 V, or +12 V and −12 V,
// and where 0 V is among them comes from what else is wired there.

import { BATTERIES } from './batteries';
import type { CircuitDoc, HoleRef, Id, PartDoc } from './circuit';
import type { Connectivity } from './netlist';
import { BOARDS, isBoard, type BoardKind } from './boards';
import { PARTS, powerSideVolts } from './parts';
import { JACK_DIODE } from './sim/board-power';
import { MODULE_MODELS } from './sim/modules';
import { USB_SERIAL_PIN } from './sim/modules/usb-serial';
import { UNO_OFF_USB } from './uno';

/** What a board's 5 V and 3.3 V pins are held at while it's plugged in. */
export const BOARD_VOLTS = { v5: 5, v3: 3.3 } as const;

export interface Source {
  id: Id;
  kind: 'power' | BoardKind | 'serial' | 'supply' | 'generator' | 'battery';
  /** Each hole it holds, and at what, volts above its own ground. A battery only does about that. */
  holds: readonly { at: HoleRef; volts: number }[];
}

/** Whether there's anything in a circuit that could give it power, wired up and switched on or not. */
export const canPower = (doc: CircuitDoc): boolean =>
  !!(doc.supplies?.length || doc.generators?.length) ||
  doc.parts.some(
    ({ def }) => !!BATTERIES[def] || def === 'usb-serial' || PARTS[def]?.kind === 'power' || isBoard(PARTS[def]?.kind),
  );

/**
 * A circuit as its wiring alone is looked at: a board that runs from its barrel jack has its 5V and 3V3 pins at those
 * voltages as surely as one on USB, though when it runs they come from its regulators.
 */
export function onPaper(doc: CircuitDoc): CircuitDoc {
  if (!doc.parts.some((p) => p.unplugged && p.jack)) return doc;
  return { ...doc, parts: doc.parts.map((p) => (p.jack ? { ...p, unplugged: undefined } : p)) };
}

/** Everything in a circuit that gives power, `on` saying which parts count. */
export function sourcesOf(doc: CircuitDoc, conn: Connectivity, on: (part: PartDoc) => boolean): Source[] {
  const out: Source[] = [];
  for (const part of doc.parts) {
    const battery = BATTERIES[part.def];
    const kind = battery ? 'battery' : part.def === 'usb-serial' ? 'serial' : PARTS[part.def]?.kind;
    if (kind !== 'power' && kind !== 'serial' && kind !== 'battery' && !isBoard(kind)) continue;
    if ((part.unplugged && !part.jack) || !on(part)) continue;
    const { pins } = part;
    if (pins.some((ref) => conn.netOf(ref) < 0)) continue;
    const pin = (n: number, volts: number): Source['holds'][number] => ({ at: pins[n - 1], volts });
    const holds = isBoard(kind)
      ? [
          // From its barrel jack its regulators make them.
          ...(part.unplugged ? [] : [pin(BOARDS[kind].v5, BOARD_VOLTS.v5), pin(BOARDS[kind].v3, BOARD_VOLTS.v3)]),
          ...BOARDS[kind].gnd.map((n) => pin(n, 0)),
        ]
      : kind === 'serial'
        ? [pin(USB_SERIAL_PIN.vcc, BOARD_VOLTS.v5), pin(USB_SERIAL_PIN.gnd, 0)]
        : kind === 'battery'
          ? [pin(2, 0), pin(1, battery.volts)]
          : // Each side's jumper picks what its + rail gets, or leaves it unconnected; − is always ground.
            ([0, 1] as const).flatMap((side) => {
              const volts = powerSideVolts(part.state, side);
              return [...(volts === null ? [] : [pin(2 * side + 1, volts)]), pin(2 * side + 2, 0)];
            });
    out.push({ id: part.id, kind, holds });
  }
  for (const s of doc.supplies ?? []) {
    const plus = { board: s.id, hole: '+' };
    const minus = { board: s.id, hole: '-' };
    // One only counts once both its terminals are wired to something.
    if (s.off || conn.members(plus).length < 2 || conn.members(minus).length < 2) continue;
    // Leads joined: a real one just sits at its current limit with nothing across it.
    const joined = conn.netOf(plus) === conn.netOf(minus);
    out.push({
      id: s.id,
      kind: 'supply',
      holds: joined
        ? [{ at: minus, volts: 0 }]
        : [
            { at: minus, volts: 0 },
            { at: plus, volts: s.volts },
          ],
    });
  }
  // A signal generator's wave is above whatever its GND is wired to, which without anything else there is 0 V.
  for (const g of doc.generators ?? []) {
    const [ground, signal] = ['GND', 'OUT'].map((hole) => ({ board: g.id, hole }));
    if (g.off || conn.members(ground).length < 2 || conn.members(signal).length < 2) continue;
    out.push({ id: g.id, kind: 'generator', holds: [{ at: ground, volts: 0 }] });
  }
  return out;
}

/** Which nets are of one circuit, by a number for each circuit: all that parts lead between, however little gets through. */
export function circuitsOf(doc: CircuitDoc, conn: Connectivity): (net: number) => number {
  const of = new Map<number, number>();
  const find = (n: number): number => {
    for (let to = of.get(n); to !== undefined; to = of.get(n)) n = to;
    return n;
  };
  const join = (nets: readonly number[]): void => {
    for (const n of nets.slice(1)) {
      const [a, b] = [find(n), find(nets[0])];
      if (a !== b) of.set(a, b);
    }
  };
  for (const { def, pins } of doc.parts) {
    const nets = pins.map((ref) => conn.netOf(ref));
    if (!PARTS[def] || nets.some((n) => n < 0)) continue;
    const model = MODULE_MODELS[def];
    if (!model?.passive) join(nets);
    // A relay's coil and its contacts are apart.
    else
      for (const [a, b] of [
        ...(model.joins ?? []),
        ...[...(model.leds ?? []), ...(model.diodes ?? [])].map((d) => [d.anode, d.cathode]),
      ])
        join([nets[a - 1], nets[b - 1]]);
  }
  for (const { id } of doc.supplies ?? []) join(['+', '-'].map((hole) => conn.netOf({ board: id, hole })));
  for (const { id } of doc.generators ?? []) join(['OUT', 'GND'].map((hole) => conn.netOf({ board: id, hole })));
  for (const { id } of doc.meters ?? [])
    for (const hole of ['V', 'mA', 'A'])
      join([conn.netOf({ board: id, hole: 'COM' }), conn.netOf({ board: id, hole })]);
  return find;
}

/** Nets that are so many volts apart, whatever they're at. */
class Ladder {
  /** Each net's volts above another it's held against, on the way to the one that stands for all of them. */
  private readonly up = new Map<number, { to: number; volts: number }>();

  above(n: number): { root: number; volts: number } {
    let volts = 0;
    for (let step = this.up.get(n); step; step = this.up.get(n)) {
      volts += step.volts;
      n = step.to;
    }
    return { root: n, volts };
  }

  /** Puts net `n` so many volts above net `base`; false if they're something else apart already. */
  put(n: number, base: number, volts: number): boolean {
    const [a, b] = [this.above(n), this.above(base)];
    if (a.root === b.root) return Math.abs(a.volts - b.volts - volts) <= 1e-6;
    this.up.set(a.root, { to: b.root, volts: b.volts + volts - a.volts });
    return true;
  }
}

/** Sums of tenths come out a hair off. */
const tidy = (volts: number): number => Math.round(volts * 1e9) / 1e9;

/**
 * The Unos with their USB in that run from VIN or their barrel jack all the same, there being enough there. It's
 * counted from what's wired straight to VIN: with a resistor or a switch between, they're taken to stay on USB.
 */
export function offUsb(doc: CircuitDoc, conn: Connectivity, sources: readonly Source[]): ReadonlySet<Id> {
  const out = new Set<Id>();
  const unos = doc.parts.filter((p) => p.def === 'uno' && !p.unplugged && sources.some((s) => s.id === p.id));
  if (!unos.length) return out;
  const ladder = new Ladder();
  for (const { holds } of sources)
    for (const { at, volts } of holds) ladder.put(conn.netOf(at), conn.netOf(holds[0].at), volts - holds[0].volts);
  const { v5, v3, gnd, feed } = BOARDS.uno;
  for (const { id, pins, jack } of unos) {
    const [vin, ground, ...outs] = [feed.pin, gnd[0], v5, v3].map((n) => conn.netOf(pins[n - 1]));
    // One of its own pins shorted is said of a board on USB.
    if (new Set([ground, ...outs]).size < 3 || vin === ground) continue;
    const [a, b] = [ladder.above(vin), ladder.above(ground)];
    const wired = a.root === b.root ? a.volts - b.volts : 0;
    if (Math.max(wired, (jack ?? 0) - JACK_DIODE.vf) > UNO_OFF_USB) out.add(id);
  }
  return out;
}

export interface Levels {
  /** Volts on each net that's held where it is, by the connectivity's number for it. */
  volts: Map<number, number>;
  /** Those, and about what each net is at that a battery gives its voltage to: by what's printed on the battery. */
  near: Map<number, number>;
  /** Batteries that something else in their circuit holds, if anything does: a net of each, for when nothing does. */
  loose: number[];
  /** A source at odds with itself or with those before it, which is a short circuit. */
  clash: Source | null;
}

/**
 * The voltage of every net the sources hold. 0 V is a board's ground if there's one among those wired together;
 * without one it's where two supplies meet, if anything else is on there too, as with +12 V and −12 V; or else
 * the lowest there is.
 *
 * A battery holds nothing at a voltage, since what it gives sags. In a circuit with nothing but batteries one net of
 * theirs is 0 V all the same, found the same way.
 */
export function levelsOf(sources: readonly Source[], doc: CircuitDoc, conn: Connectivity): Levels {
  const batteries = sources.filter((s) => s.kind === 'battery');
  const firm = sources.filter((s) => s.kind !== 'battery');
  const ladder = new Ladder();
  const nets = new Set<number>();
  let clash: Source | null = null;
  for (const source of firm) {
    const [base] = source.holds;
    for (const { at, volts } of source.holds) {
      nets.add(conn.netOf(at));
      if (!ladder.put(conn.netOf(at), conn.netOf(base.at), volts - base.volts)) clash ??= source;
    }
  }
  const users = new Set(doc.parts.flatMap((p) => (BATTERIES[p.def] ? [] : p.pins.map((ref) => conn.netOf(ref)))));
  /** Where 0 V is in each lot of nets, by its root, and how good a reason there is for it. */
  const zero = new Map<number, { net: number; volts: number; why: number }>();
  const ground = (n: number, why: number): void => {
    const { root, volts } = ladder.above(n);
    const best = zero.get(root);
    if (!best || why > best.why || (why === best.why && why < 3 && volts < best.volts))
      zero.set(root, { net: n, volts, why });
  };
  /** The lowest net of each lot, or where one of `list` stands on another. */
  const stand = (among: Iterable<number>, list: readonly Source[]): void => {
    const [minuses, pluses] = ([0, 1] as const).map(
      (end) => new Set(list.flatMap((s) => (s.holds[end] ? [conn.netOf(s.holds[end].at)] : []))),
    );
    for (const n of among) ground(n, minuses.has(n) && pluses.has(n) && users.has(n) ? 2 : 1);
  };
  stand(
    nets,
    firm.filter((s) => s.kind === 'supply'),
  );
  for (const s of firm) {
    if (s.kind === 'supply' || s.kind === 'generator') continue;
    const at = s.holds.find((h) => h.volts === 0);
    if (at) ground(conn.netOf(at.at), 3);
  }
  const volts = new Map<number, number>();
  for (const n of nets) {
    const { root, volts: v } = ladder.above(n);
    volts.set(n, tidy(v - zero.get(root)!.volts));
  }
  const near = new Map(volts);
  const loose: number[] = [];
  if (!batteries.length) return { volts, near, loose, clash };

  // What's held stays put, all of it against one 0 V, and the batteries stand on that or on each other.
  const [first] = nets;
  for (const [n, v] of volts) ladder.put(n, first, v - volts.get(first)!);
  const theirs = new Set<number>();
  for (const { holds } of batteries) {
    const [minus, plus = minus] = holds.map(({ at }) => conn.netOf(at));
    if (plus !== minus) ladder.put(plus, minus, holds[1].volts);
    theirs.add(plus).add(minus);
  }
  zero.clear();
  if (nets.size) {
    const { root, volts: v } = ladder.above(first);
    zero.set(root, { net: first, volts: v - volts.get(first)!, why: 3 });
  }
  stand(theirs, batteries);
  const circuit = circuitsOf(doc, conn);
  const held = new Set([...nets].map(circuit));
  for (const [root, { net }] of zero) {
    if (nets.size && root === ladder.above(first).root) continue;
    if (held.has(circuit(net))) loose.push(net);
    else {
      held.add(circuit(net));
      volts.set(net, 0);
    }
  }
  for (const n of theirs) {
    const { root, volts: v } = ladder.above(n);
    if (!near.has(n)) near.set(n, tidy(v - zero.get(root)!.volts));
  }
  return { volts, near, loose, clash };
}
