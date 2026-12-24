// The parts list as a CSV file, to buy the parts from: one row per kind of part at one value, with the
// reference names the desk gives them (R1, U2), how many, what it is and a few words on it. Resistors,
// capacitors, potentiometers, crystals and oscillators are split by value, as a shop sells them. Breadboards are in it, as
// BB1, BB2: a body and two rails of its size are one breadboard, clipped together or not; what's left
// over is a breadboard with no rails or a power rail on its own. The
// bench instruments aren't: you own those, you don't buy them for a circuit.

import { pieceOf, RAIL_HOLES, railStrip, type BoardType } from '../engine/breadboard';
import type { BoardDoc, CircuitDoc, PartDoc } from '../engine/circuit';
import { formatFarads, formatHenries, formatOhms, formatSpeed, formatWatts, PARTS, speedOf } from '../engine/parts';
import { partName } from '../ui/part-picture';
import { PICTURES } from '../ui/pictures';
import { partRef } from '../ui/refs';

/** A part's value as it's bought and written: 4.7 kΩ, 100 nF, 1 MHz. '' for one that hasn't any. */
export function partValue(p: Pick<PartDoc, 'def' | 'value'>): string {
  const def = PARTS[p.def];
  switch (def?.kind) {
    case 'resistor':
      // Everyone means ¼ W by a resistor; a bigger one has to be asked for.
      return `${formatOhms(p.value ?? 470)}${def.watts > 0.25 ? ` ${formatWatts(def.watts)}` : ''}`;
    case 'network':
      return formatOhms(p.value ?? 1000);
    case 'pot':
      return formatOhms(p.value ?? 1e6);
    case 'capacitor':
      return formatFarads(p.value ?? 1e-6);
    case 'inductor':
      return formatHenries(p.value ?? 10e-3);
    case 'module':
      // An oscillator or a crystal is bought for its frequency; an adapter goes at any speed.
      return def.speed?.unit === 'Hz' ? formatSpeed(speedOf(p), 'Hz') : '';
    default:
      return '';
  }
}

/** What to ask a shop for: the value first where there is one. */
function partLabel(p: PartDoc): string | null {
  const def = PARTS[p.def];
  if (!def) return null;
  const value = partValue(p);
  switch (def.kind) {
    case 'resistor':
      return `${value} resistor`;
    case 'network':
      return `${value} resistor network`;
    case 'pot':
      return `${value} potentiometer`;
    case 'capacitor':
      return `${value} ${def.style === 'electrolytic' ? 'electrolytic' : 'ceramic'} capacitor`;
    case 'inductor':
      return `${value} inductor`;
    default: {
      const name = partName(p.def);
      return value ? `${value} ${name[0].toLowerCase()}${name.slice(1)}` : name;
    }
  }
}

/**
 * The boards on the desk, as the list names them. Boards whose rails clip on and off are counted by
 * size, from their pieces wherever they are: a body and two rails of its size make one breadboard,
 * whether the rails are clipped on or lying loose. What's left over is a breadboard with no rails, or a
 * power rail on its own.
 */
interface BoardItem {
  part: string;
  about: string;
  pic: keyof typeof PICTURES;
  count: number;
}
type Boardish = Pick<BoardDoc, 'type'>;

const KINDS = {
  bb830: { part: 'Full breadboard', holes: 830, rail: 100, pic: 'bb', core: 'core', railPart: 'Full power rail' },
  'bb830-split': {
    part: 'Full breadboard',
    holes: 830,
    rail: 100,
    pic: 'bb',
    core: 'core',
    railPart: 'Full power rail',
  },
  bb400: {
    part: 'Half breadboard',
    holes: 400,
    rail: 50,
    pic: 'half',
    core: 'halfCore',
    railPart: 'Half power rail',
  },
} as const;
type Kind = keyof typeof KINDS;

function boardItems(boards: readonly Boardish[]): BoardItem[] {
  const whole = new Map<Kind, number>();
  const cores = new Map<Kind, number>();
  const rails = new Map<Kind, number>();
  const other: Omit<BoardItem, 'count'>[] = [];
  const add = (m: Map<Kind, number>, k: Kind): void => void m.set(k, (m.get(k) ?? 0) + 1);
  for (const b of boards) {
    const type = b.type as BoardType;
    const piece = pieceOf(type);
    const strip = railStrip(type);
    if (piece) add(piece.piece === 'core' ? cores : rails, piece.parent);
    else if (type in KINDS) add(whole, type as Kind);
    // A rail on its own as long as a BB830's is one of its rails.
    else if (strip?.holes === RAIL_HOLES.normal || type === 'power-rail') add(rails, 'bb830');
    else if (strip)
      other.push({ part: `Power rail, ${strip.holes} holes a row`, about: `${strip.holes * 2} holes`, pic: 'rail' });
    else if (type === 'mini') other.push({ part: 'Mini breadboard', about: '170 holes', pic: 'mini' });
  }
  const out: BoardItem[] = [];
  for (const k of Object.keys(KINDS) as Kind[]) {
    const kind = KINDS[k];
    let c = cores.get(k) ?? 0;
    let r = rails.get(k) ?? 0;
    const paired = Math.min(c, Math.floor(r / 2));
    c -= paired;
    r -= paired * 2;
    const full = (whole.get(k) ?? 0) + paired;
    if (full) out.push({ part: kind.part, about: `${kind.holes} holes`, pic: kind.pic, count: full });
    if (c)
      out.push({
        part: `${kind.part}, no rails`,
        about: `${kind.holes - 2 * kind.rail} holes`,
        pic: kind.core,
        count: c,
      });
    if (r) out.push({ part: kind.railPart, about: `${kind.rail} holes`, pic: 'rail', count: r });
  }
  for (const o of other) out.push({ ...o, count: 1 });
  // One row per name: a split board and a whole one are both breadboards.
  const byName = new Map<string, BoardItem>();
  for (const o of out) {
    const had = byName.get(o.part);
    if (had) had.count += o.count;
    else byName.set(o.part, { ...o });
  }
  return [...byName.values()];
}

/**
 * The boards on the desk, for the page's parts list: each kind once with its picture and how many.
 * Takes the circuit's boards alone, which a list's row carries without the rest of the document.
 */
export function boardsOf(boards: readonly Boardish[]): { name: string; picture: string; count: number }[] {
  return boardItems(boards).map((b) => ({ name: b.part, picture: PICTURES[b.pic], count: b.count }));
}

/** The part's few words from the parts panel, where they describe the part (not how to use it). */
const aboutPart = (id: string): string => (PARTS[id].kind === 'pot' ? '' : PARTS[id].subtitle);

/** R2 before R10: by letters, then by number. */
export function byRef(a: string, b: string): number {
  const [, pa, na] = /^([A-Z]+)(\d+)$/.exec(a) ?? ['', a, '0'];
  const [, pb, nb] = /^([A-Z]+)(\d+)$/.exec(b) ?? ['', b, '0'];
  return pa.localeCompare(pb) || Number(na) - Number(nb);
}

const cell = (v: string | number): string => {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function partsCsv(doc: CircuitDoc): string {
  const groups = new Map<string, { refs: string[]; part: string; about: string }>();
  let boards = 0;
  for (const item of boardItems(doc.boards)) {
    const refs: string[] = [];
    for (let i = 0; i < item.count; i++) refs.push(`BB${++boards}`);
    groups.set(`board\n${item.part}`, { refs, part: item.part, about: item.about });
  }
  for (const p of doc.parts) {
    const part = partLabel(p);
    const ref = partRef(doc, p.id);
    if (!part || !ref) continue;
    const key = `${p.def}\n${part}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { refs: [], part, about: aboutPart(p.def) }));
    g.refs.push(ref);
  }
  const rows = [...groups.values()].map((g) => ({ ...g, refs: g.refs.sort(byRef) }));
  rows.sort((a, b) => byRef(a.refs[0], b.refs[0]));
  const lines = [
    ['References', 'Quantity', 'Part', 'Description'],
    ...rows.map((g) => [g.refs.join(', '), g.refs.length, g.part, g.about]),
  ];
  // The byte-order mark lets Excel read Ω and µ correctly.
  return `﻿${lines.map((l) => l.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** Saves the CSV as "<title> parts.csv". */
export function downloadPartsCsv(doc: CircuitDoc, title: string): void {
  const name = `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Circuit'} parts.csv`;
  const url = URL.createObjectURL(new Blob([partsCsv(doc)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
