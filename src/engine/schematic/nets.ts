// The schematic's nets: which part pins are joined. Built from the desk's netlist, with the joins a
// part makes inside itself (a push button's paired legs, a display's two commons) added, the supply
// nets found and named by their voltage, and a note on any hole of a net taken as that net's name.

import { specOf } from '../breadboard';
import type { CircuitDoc, HoleRef } from '../circuit';
import { Connectivity } from '../netlist';
import { BOARDS } from '../boards';
import { buttonPairs, PARTS, SEGMENT_NAMES, SEGMENT_PINS, type PartDef } from '../parts';
import { CHIP_MODELS } from '../sim/chips';
import { NANO_POWER } from '../sim/nano';
import { levelsOf, onPaper, sourcesOf } from '../sources';
import { isPinAgain } from '../uno';
import { splitBars } from './text';

export interface SchNet {
  id: number;
  /** What the net is called on the sheet: a note's words, a supply ("+5V", "GND", "GND_2"), or a pin ("U2_1Q"). */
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
    case 'uno':
    case 'lcd':
    case 'pico':
    case 'esp32':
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
      return [...def.legs];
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
    case 'inductor':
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
    case 'esp32': {
      // Every GND pin is the one ground.
      const [first, ...rest] = BOARDS[def.kind].gnd;
      return rest.map((pin) => [first - 1, pin - 1]);
    }
    case 'power':
      // The module's two − pins are one ground.
      return [[1, 3]];
    default:
      return [];
  }
}

/** "+5V", "+3.3V", "GND". */
export function supplyName(volts: number): string {
  return volts === 0 ? 'GND' : `${volts < 0 ? '−' : '+'}${Number(Math.abs(volts).toFixed(2))}V`;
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
  const paper = onPaper(doc);
  const sources = sourcesOf(paper, conn, () => true);
  for (const [root, v] of levelsOf(sources, paper, conn).near) fix(node(root), v);
  // Nets that one source has at the same voltage, as a power module has its two sides, are one supply. Those of two
  // batteries aren't, till they're wired together.
  const lots = new Map<number, number>();
  const lotOf = (n: number): number => {
    let lot = find(n);
    for (let up = lots.get(lot); up !== undefined; up = lots.get(lot)) lot = up;
    return lot;
  };
  for (const { holds } of sources) {
    const first = new Map<number, number>();
    for (const { at, volts } of holds) {
      const root = conn.netOf(at);
      if (root < 0) continue;
      const [lot, one] = [lotOf(node(root)), first.get(volts)];
      if (one === undefined) first.set(volts, lot);
      else if (lot !== lotOf(one)) lots.set(lot, lotOf(one));
    }
  }
  // Bench supplies and signal generators: their terminals are holes, so a net reaches them through wires.
  const sourceNodes: { id: string; ends: (number | undefined)[] }[] = [];
  for (const [all, holes] of [
    [doc.supplies, ['+', '-']],
    [doc.generators, ['OUT', 'GND']],
  ] as const)
    for (const { id } of all ?? []) {
      const ends = holes.map((hole) => conn.netOf({ board: id, hole }));
      sourceNodes.push({ id, ends: ends.map((n) => (n >= 0 ? node(n) : undefined)) });
    }

  // Number the nets that have pins, in the order their first pin comes.
  const nets: SchNet[] = [];
  const netByRoot = new Map<number, SchNet>();
  const netOfKey = new Map<string, number>();
  const take = (n: number, part: string, pin: number, again = false): void => {
    const r = find(n);
    let net = netByRoot.get(r);
    if (!net) {
      const v = volts.get(r);
      net = { id: nets.length, name: '', volts: v ?? null, noted: false, pins: [] };
      nets.push(net);
      netByRoot.set(r, net);
    }
    if (!again) net.pins.push({ part, pin });
    netOfKey.set(key(part, pin), net.id);
  };
  for (const p of doc.parts) {
    if (!PARTS[p.def]) continue;
    p.pins.forEach((_, i) => {
      const n = pinNode.get(key(p.id, i));
      if (n !== undefined) take(n, p.id, i, isPinAgain(p.def, i));
    });
  }
  // Their terminals are pins of their symbols: pin 0 is + or OUT, pin 1 is − or GND.
  for (const { id, ends } of sourceNodes) ends.forEach((n, pin) => n !== undefined && take(n, id, pin));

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
  /** How many pins are on each supply, by its name and then its lot: the one with the most is the plain one. */
  const supplies = new Map<string, Map<number, number>>();
  for (const [root, { volts, pins }] of netByRoot) {
    if (volts === null) continue;
    const theirs = supplies.get(supplyName(volts)) ?? new Map<number, number>();
    supplies.set(supplyName(volts), theirs.set(lotOf(root), (theirs.get(lotOf(root)) ?? 0) + pins.length));
  }
  for (const [root, net] of netByRoot) {
    if (net.volts !== null) {
      const name = supplyName(net.volts);
      const [...theirs] = supplies.get(name)!;
      const k = theirs.sort((a, b) => b[1] - a[1]).findIndex(([lot]) => lot === lotOf(root));
      net.name = k ? `${name}_${k + 1}` : name;
    } else if (!net.noted) net.name = pinNetName(doc, net, refOf);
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
