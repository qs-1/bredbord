// What a circuit is, whether it's running or not, in the words lessons use: which parts are on the board, and
// which nets a leg, a rail or a part's name stands for. Made afresh when the circuit changes.

import type { CircuitDoc, HoleRef, PartDoc } from '../engine/circuit';
import type { Connectivity } from '../engine/netlist';
import { buttonPairs, defaultValue, formatFarads, formatOhms, PARTS } from '../engine/parts';
import { levelsOf, sourcesOf } from '../engine/sources';
import type { End } from './lesson';

/** Kinds whose legs have no names of their own. */
const LEGS: Readonly<Record<string, readonly string[]>> = {
  led: ['+', '-'],
  capacitor: ['+', '-'],
  pot: ['1', '2', '3'],
  slide: ['1', '2', '3'],
  // All alike: what matters is which side of it one is on.
  button: ['side', 'side', 'side', 'side'],
};

const NAMES: Readonly<Record<string, readonly [one: string, several: string]>> = {
  led: ['LED', 'LEDs'],
  resistor: ['resistor', 'resistors'],
  capacitor: ['capacitor', 'capacitors'],
  pot: ['potentiometer', 'potentiometers'],
  button: ['button', 'buttons'],
  slide: ['slide switch', 'slide switches'],
  transistor: ['transistor', 'transistors'],
  nano: ['Nano', 'Nanos'],
  NE555: ['555', '555s'],
};

const LEG_NAMES: Readonly<Record<string, string>> = {
  'led.+': 'the LED’s + leg',
  'led.-': 'the LED’s − leg',
  'capacitor.+': 'the capacitor’s + leg',
  'capacitor.-': 'the capacitor’s − leg',
  'pot.2': 'the potentiometer’s middle leg',
  'transistor.E': 'the transistor’s E leg',
  'transistor.B': 'the transistor’s B leg',
  'transistor.C': 'the transistor’s C leg',
};

export const capitalise = (s: string): string => s[0].toUpperCase() + s.slice(1);

const HOLE = /^([a-j]\d+|[TB][+-]\d+)$/;
export const isHoleName = (end: End): boolean => HOLE.test(end);

/** What a part is called in a sentence: "LED", "2 LEDs". */
export const partName = (part: string, count = 1): string =>
  count === 1 ? (NAMES[part]?.[0] ?? part) : `${count} ${NAMES[part]?.[1] ?? part}`;

/** What an end is called in a sentence. */
export function endName(end: End): string {
  if (end === '+') return '+';
  if (end === '-') return '−';
  if (LEG_NAMES[end]) return LEG_NAMES[end];
  if (isHoleName(end)) return `the strip of ${end}`;
  const [part, leg] = end.split('.');
  return leg ? `the ${partName(part)}’s ${leg} pin` : `the ${partName(part)}`;
}

export const isKind = (p: PartDoc, name: string): boolean => p.def === name || PARTS[p.def]?.kind === name;

export const valueOf = (p: PartDoc): number => p.value ?? defaultValue(PARTS[p.def]) ?? 0;

export const formatValue = (part: string, value: number): string =>
  part === 'capacitor' ? formatFarads(value) : formatOhms(value);

/** The numbers of a part's legs (from 0) that go by a name: a Nano has two called GND. */
function legsCalled(p: PartDoc, name: string): number[] {
  const def = PARTS[p.def];
  if (def?.kind === 'transistor') return [def.legs.indexOf(name)].filter((i) => i >= 0);
  const names = def ? (LEGS[def.kind] ?? ('pinNames' in def ? def.pinNames : [])) : [];
  return names.flatMap((n, i) => (n === name ? [i] : []));
}

/** Resistance to somewhere, and the resistors it's made of. */
export interface Reach {
  ohms: number;
  through: readonly string[];
}

export class Facts {
  /** Nets held at the supply's two ends, whether the power's on or not. */
  readonly plus = new Set<number>();
  readonly minus = new Set<number>();
  /**
   * What the circuit is made of: a knob turned or a switch moved leaves it the same, so what has been seen of it
   * running still counts.
   */
  readonly wiring: string;
  private readonly ends = new Map<End, ReadonlySet<number>>();
  /** Nets that a button joins whether it's pressed or not, each to the one that stands for both. */
  private readonly inside = new Map<number, number>();

  constructor(
    readonly doc: CircuitDoc,
    readonly conn: Connectivity,
  ) {
    for (const { pins } of this.parts('button'))
      for (const [a, b] of buttonPairs(pins)) {
        const [from, to] = [this.netOf(pins[a]), this.netOf(pins[b])];
        if (from !== to) this.inside.set(from, to);
      }
    const sources = sourcesOf(doc, conn, () => true);
    for (const [held, volts] of levelsOf(sources, doc, conn).near) {
      const net = this.whole(held);
      if (volts >= 3) this.plus.add(net);
      else if (Math.abs(volts) < 0.1) this.minus.add(net);
    }
    this.wiring = JSON.stringify([
      doc.parts.map((p) => [p.id, p.def, p.pins, p.value]),
      doc.wires.map((w) => [w.a, w.b]),
    ]);
  }

  parts(name: string): PartDoc[] {
    return this.doc.parts.filter((p) => isKind(p, name));
  }

  /** The net a hole is in, with what a button on it always joins to it. */
  netOf(ref: HoleRef): number {
    return this.whole(this.conn.netOf(ref));
  }

  private whole(net: number): number {
    for (let to = this.inside.get(net); to !== undefined; to = this.inside.get(net)) net = to;
    return net;
  }

  /** The nets a part's legs are in, leg by leg. */
  nets(p: PartDoc): number[] {
    return p.pins.map((ref) => this.netOf(ref));
  }

  /** The legs an end stands for, or every leg of the parts it names. */
  legs(end: End): { part: PartDoc; leg: number }[] {
    const dot = end.indexOf('.');
    const name = dot < 0 ? end : end.slice(0, dot);
    return this.parts(name).flatMap((part) =>
      (dot < 0 ? part.pins.map((_, i) => i) : legsCalled(part, end.slice(dot + 1))).map((leg) => ({ part, leg })),
    );
  }

  /** The nets an end stands for. */
  at(end: End): ReadonlySet<number> {
    if (end === '+') return this.plus;
    if (end === '-') return this.minus;
    let nets = this.ends.get(end);
    if (!nets) {
      nets = isHoleName(end)
        ? new Set(this.doc.boards.slice(0, 1).map((b) => this.netOf({ board: b.id, hole: end })))
        : new Set(this.legs(end).map(({ part, leg }) => this.netOf(part.pins[leg])));
      this.ends.set(end, nets);
    }
    return nets;
  }

  /** Whether anything but the one part is on a net. */
  isWired(net: number): boolean {
    const on = (ref: HoleRef): boolean => this.netOf(ref) === net;
    return this.doc.wires.some((w) => on(w.a)) || this.doc.parts.filter((p) => p.pins.some(on)).length > 1;
  }

  /** Everywhere that's only resistors away from a net, and how much resistance: 0 for the net itself. The supply is as far as it goes. */
  reach(from: number): ReadonlyMap<number, Reach> {
    const out = new Map<number, Reach>([[from, { ohms: 0, through: [] }]]);
    const resistors = this.parts('resistor').map((p) => ({ p, nets: this.nets(p) }));
    const next = [from];
    for (let net = next.shift(); net !== undefined; net = next.shift()) {
      if (net !== from && (this.plus.has(net) || this.minus.has(net))) continue;
      const here = out.get(net)!;
      for (const { p, nets } of resistors) {
        const side = nets.indexOf(net);
        if (side < 0 || nets[0] === nets[1]) continue;
        const to = nets[1 - side];
        const ohms = here.ohms + valueOf(p);
        if (ohms >= (out.get(to)?.ohms ?? Infinity)) continue;
        out.set(to, { ohms, through: [...here.through, p.id] });
        next.push(to);
      }
    }
    return out;
  }
}
