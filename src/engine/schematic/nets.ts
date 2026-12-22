// The schematic's nets: which part pins are joined. Built from the desk's netlist, with the joins a
// part makes inside itself (a push button's paired legs, a display's two commons) added, the supply
// nets found and named by their voltage, and a note on any hole of a net taken as that net's name.

import { specOf } from '../breadboard';
import type { CircuitDoc, HoleRef } from '../circuit';
import { Connectivity } from '../netlist';
import { buttonPairs, PARTS, PICO_POWER, powerSideVolts, SEGMENT_NAMES, SEGMENT_PINS, type PartDef } from '../parts';
import { CHIP_MODELS } from '../sim/chips';
import { NANO_POWER } from '../sim/nano';
import { splitBars } from './text';

export interface SchNet {
  id: number;
  /** What the net is called on the sheet: a note's words, a supply ("+5V", "GND"), or a pin ("U2_1Q"). */
  name: string;
  /** Set for a supply net: its voltage (0 for ground). */
  volts: number | null;
  /** Named by a note on the desk. */
  noted: boolean;
  pins: { part: string; pin: number }[];
}

export interface SchNetlist {
  nets: SchNet[];
  /** The net of a part's pin, or -1 for a pin in no hole. */
  netOf(part: string, pin: number): number;
}

/** What a part's pins are called on its symbol. */
export function pinNames(def: PartDef): string[] {
  switch (def.kind) {
    case 'dip':
    case 'nano':
    case 'lcd':
    case 'pico':
    case 'tft':
    case 'amp':
    case 'module':
      return [...def.pinNames];
    case 'display': {
      const names: string[] = Array.from({ length: 10 }, () => (def.common === 'cathode' ? 'CC' : 'CA'));
      SEGMENT_PINS.forEach((pin, s) => (names[pin - 1] = SEGMENT_NAMES[s]));
      return names;
    }
    case 'bargraph':
      return Array.from({ length: def.segments * 2 }, (_, i) =>
        i < def.segments ? `A${i + 1}` : `K${2 * def.segments - i}`,
      );
    case 'network':
      return Array.from({ length: def.pins }, (_, i) => (i === 0 ? 'COM' : String(i + 1)));
    case 'led':
    case 'diode':
      return ['A', 'K'];
    case 'transistor':
      return ['E', 'B', 'C'];
    case 'capacitor':
      return def.style === 'electrolytic' ? ['+', '-'] : ['1', '2'];
    case 'slide':
      return ['1', 'COM', '2'];
    case 'power':
      return ['+', '-', '+', '-'];
    case 'pot':
      return ['1', 'W', '3'];
    case 'dipswitch':
      return Array.from({ length: def.positions * 2 }, (_, i) => String(i + 1));
    case 'pushswitch':
      return ['1', '2', '3', '4', '5', '6'];
    case 'button':
      return ['1', '2', '3', '4'];
    case 'resistor':
      return ['1', '2'];
  }
}

/** Pins a part joins inside itself, by index. */
function insideJoins(def: PartDef, pins: readonly HoleRef[]): [number, number][] {
  switch (def.kind) {
    case 'button':
      return buttonPairs(pins).map(([a, b]) => [a, b]);
    case 'display':
      return [[2, 7]];
    case 'nano':
      return [
        [NANO_POWER.gnd[0] - 1, NANO_POWER.gnd[1] - 1],
        [2, 27],
      ];
    case 'pico':
      // Every GND pin is the one ground.
      return PICO_POWER.gnd.slice(1).map((pin) => [PICO_POWER.gnd[0] - 1, pin - 1]);
    case 'power':
      // The module's two − pins are one ground.
      return [[1, 3]];
    default:
      return [];
  }
}

/** "+5V", "+3.3V", "GND". */
export function supplyName(volts: number): string {
  return volts === 0 ? 'GND' : `+${Number(volts.toFixed(2))}V`;
}

/** Words fit for a label: a note's first line, trimmed. */
function labelText(text: string): string {
  const line = text.split('\n')[0].trim().replace(/\s+/g, ' ');
  return line.length > 24 ? `${line.slice(0, 23)}…` : line;
}

export function buildNets(doc: CircuitDoc, refOf: (id: string) => string): SchNetlist {
  const conn = new Connectivity(doc);
  // Desk nets to schematic nets, joined further by what parts join inside.
  const parent: number[] = [];
  const byRoot = new Map<number, number>();
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const node = (root: number): number => {
    let n = byRoot.get(root);
    if (n === undefined) {
      n = parent.length;
      parent.push(n);
      byRoot.set(root, n);
    }
    return n;
  };
  const pinNode = new Map<string, number>();
  const key = (part: string, pin: number): string => `${part}#${pin}`;
  for (const p of doc.parts) {
    const def = PARTS[p.def];
    if (!def) continue;
    p.pins.forEach((ref, i) => {
      const root = conn.netOf(ref);
      if (root >= 0) pinNode.set(key(p.id, i), node(root));
    });
    for (const [a, b] of insideJoins(def, p.pins)) {
      const na = pinNode.get(key(p.id, a));
      const nb = pinNode.get(key(p.id, b));
      if (na !== undefined && nb !== undefined) parent[find(na)] = find(nb);
    }
  }

  // Supplies: what fixes each net's voltage.
  const volts = new Map<number, number>();
  const fix = (n: number | undefined, v: number | null): void => {
    if (n === undefined || v === null) return;
    const r = find(n);
    if (!volts.has(r)) volts.set(r, v);
  };
  for (const p of doc.parts) {
    const def = PARTS[p.def];
    if (def?.kind === 'power') {
      const plus = ([0, 1] as const).map((side) => powerSideVolts(p.state, side));
      fix(pinNode.get(key(p.id, 0)), plus[0]);
      fix(pinNode.get(key(p.id, 2)), plus[1]);
      fix(pinNode.get(key(p.id, 1)), 0);
      fix(pinNode.get(key(p.id, 3)), 0);
    } else if (def?.kind === 'nano') {
      fix(pinNode.get(key(p.id, NANO_POWER.v5 - 1)), 5);
      fix(pinNode.get(key(p.id, NANO_POWER.v3 - 1)), 3.3);
      for (const g of NANO_POWER.gnd) fix(pinNode.get(key(p.id, g - 1)), 0);
    } else if (def?.kind === 'pico') {
      fix(pinNode.get(key(p.id, PICO_POWER.vbus - 1)), 5);
      fix(pinNode.get(key(p.id, PICO_POWER.v3 - 1)), 3.3);
      for (const g of PICO_POWER.gnd) fix(pinNode.get(key(p.id, g - 1)), 0);
    }
  }
  // Bench supplies: their terminals are holes, so a net reaches them through wires.
  const supplyNodes: { id: string; plus?: number; minus?: number }[] = [];
  for (const s of doc.supplies ?? []) {
    const plus = conn.netOf({ board: s.id, hole: '+' });
    const minus = conn.netOf({ board: s.id, hole: '-' });
    const entry = {
      id: s.id,
      plus: plus >= 0 ? node(plus) : undefined,
      minus: minus >= 0 ? node(minus) : undefined,
    };
    supplyNodes.push(entry);
    fix(entry.plus, s.volts);
    fix(entry.minus, 0);
  }

  // Number the nets that have pins, in the order their first pin comes.
  const nets: SchNet[] = [];
  const netByRoot = new Map<number, SchNet>();
  const netOfKey = new Map<string, number>();
  const take = (n: number, part: string, pin: number): void => {
    const r = find(n);
    let net = netByRoot.get(r);
    if (!net) {
      const v = volts.get(r);
      net = { id: nets.length, name: '', volts: v ?? null, noted: false, pins: [] };
      nets.push(net);
      netByRoot.set(r, net);
    }
    net.pins.push({ part, pin });
    netOfKey.set(key(part, pin), net.id);
  };
  for (const p of doc.parts) {
    if (!PARTS[p.def]) continue;
    p.pins.forEach((_, i) => {
      const n = pinNode.get(key(p.id, i));
      if (n !== undefined) take(n, p.id, i);
    });
  }
  // A bench supply's terminals are pins of its symbol: pin 0 is +, pin 1 is −.
  for (const s of supplyNodes) {
    if (s.plus !== undefined) take(s.plus, s.id, 0);
    if (s.minus !== undefined) take(s.minus, s.id, 1);
  }

  // Names: a note, a supply, or the most telling pin on the net.
  for (const note of doc.notes ?? []) {
    const root = conn.netOf(note.at);
    const n = root >= 0 ? byRoot.get(root) : undefined;
    const net = n === undefined ? undefined : netByRoot.get(find(n));
    if (net && !net.noted && net.volts === null && labelText(note.text)) {
      net.name = labelText(note.text);
      net.noted = true;
    }
  }
  const used = new Set<string>();
  for (const net of nets) {
    if (net.volts !== null) net.name = supplyName(net.volts);
    else if (!net.noted) net.name = pinNetName(doc, net, refOf);
    // Two nets mustn't share a name: they'd read as joined.
    if (net.volts === null) {
      let name = net.name;
      for (let k = 2; used.has(name); k++) name = `${net.name}_${k}`;
      net.name = name;
      used.add(name);
    }
  }
  return { nets, netOf: (part, pin) => netOfKey.get(key(part, pin)) ?? -1 };
}

/** A net named for one of its pins, as "U2_1Q": a chip's output if it has one, else a chip pin, else any. */
function pinNetName(doc: CircuitDoc, net: SchNet, refOf: (id: string) => string): string {
  let best: { score: number; name: string } | null = null;
  for (const { part, pin } of net.pins) {
    const p = doc.parts.find((x) => x.id === part);
    const def = p && PARTS[p.def];
    if (!def) continue;
    const names = pinNames(def);
    const model = def.kind === 'dip' ? CHIP_MODELS[def.id] : undefined;
    const chip = 'pinNames' in def;
    const output = model ? model.outputs.includes(pin + 1) && !model.inputs.includes(pin + 1) : false;
    const score = (output ? 4 : 0) + (chip ? 2 : 0);
    const name = `${refOf(part)}_${splitBars(names[pin]).text.replace(/\//g, '_')}${splitBars(names[pin]).barred.some(Boolean) ? 'N' : ''}`;
    if (!best || score > best.score) best = { score, name };
  }
  return best?.name ?? `N${net.id + 1}`;
}

/** Where a pin sits on the desk, mm, for laying the sheet out like the boards. */
export function deskPoint(doc: CircuitDoc, ref: HoleRef): { x: number; z: number } | null {
  const board = doc.boards.find((b) => b.id === ref.board);
  if (!board) return null;
  const hole = specOf(board).hole(ref.hole);
  return hole ? { x: board.x + hole.x, z: board.z + hole.z } : null;
}
