// The parts list as a CSV file, to buy the parts from: one row per kind of part at one value, with the
// reference names the desk gives them (R1, U2), how many, what it is and a few words on it. Resistors,
// capacitors and potentiometers are split by value, as a shop sells them. Breadboards are in it, as
// BB1, BB2 (a board with a rail taken off is still one board; a rail on its own is a power rail). The
// bench instruments aren't: you own those, you don't buy them for a circuit.

import { pieceOf, railStrip, type BoardType } from '../engine/breadboard';
import type { BoardDoc, CircuitDoc, PartDoc } from '../engine/circuit';
import { formatFarads, formatOhms, PARTS } from '../engine/parts';
import { partName } from '../ui/part-picture';
import { PICTURES } from '../ui/pictures';
import { partRef } from '../ui/refs';

/** What to ask a shop for: the value first where there is one. */
function partLabel(p: PartDoc): string | null {
  const def = PARTS[p.def];
  if (!def) return null;
  switch (def.kind) {
    case 'resistor':
      return `${formatOhms(p.value ?? 470)} resistor`;
    case 'network':
      return `${formatOhms(p.value ?? 1000)} resistor network`;
    case 'pot':
      return `${formatOhms(p.value ?? 1e6)} potentiometer`;
    case 'capacitor':
      return `${formatFarads(p.value ?? 1e-6)} ${def.style === 'electrolytic' ? 'electrolytic' : 'ceramic'} capacitor`;
    default:
      return partName(p.def);
  }
}

/**
 * What to buy for a board on the desk, or null for a piece that's part of another board: a rail clipped
 * to a board, or one taken off a board that's on the desk too (it came with that board).
 */
interface BoardItem {
  part: string;
  about: string;
  pic: keyof typeof PICTURES;
}
function boardItem(b: BoardDoc, doc: CircuitDoc): BoardItem | null {
  const type = b.type as BoardType;
  const piece = pieceOf(type);
  const parent = piece ? piece.parent : type;
  if (piece && piece.piece !== 'core') {
    const core = `core-${piece.parent}`;
    return b.on || doc.boards.some((o) => o.type === core) ? null : RAIL;
  }
  if (railStrip(type) || type === 'power-rail') return b.on ? null : RAIL;
  switch (parent) {
    case 'bb830':
    case 'bb830-split':
      return { part: 'Breadboard', about: '830 holes', pic: 'bb' };
    case 'bb400':
      return { part: 'Half breadboard', about: '400 holes', pic: 'half' };
    case 'mini':
      return { part: 'Mini breadboard', about: '170 holes', pic: 'mini' };
    default:
      return null;
  }
}

const RAIL: BoardItem = { part: 'Power rail', about: '', pic: 'rail' };

/** The boards to buy, for the page's parts list: each kind once with its picture and how many. */
export function boardsOf(doc: CircuitDoc): { name: string; picture: string; count: number }[] {
  const out = new Map<string, { name: string; picture: string; count: number }>();
  for (const b of doc.boards) {
    const item = boardItem(b, doc);
    if (!item) continue;
    const had = out.get(item.part);
    if (had) had.count++;
    else out.set(item.part, { name: item.part, picture: PICTURES[item.pic], count: 1 });
  }
  return [...out.values()];
}

/** The part's few words from the parts panel, where they describe the part (not how to use it). */
const aboutPart = (id: string): string => (PARTS[id].kind === 'pot' ? '' : PARTS[id].subtitle);

/** R2 before R10: by letters, then by number. */
function byRef(a: string, b: string): number {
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
  for (const b of doc.boards) {
    const item = boardItem(b, doc);
    if (!item) continue;
    const key = `board\n${item.part}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { refs: [], part: item.part, about: item.about }));
    g.refs.push(`BB${++boards}`);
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
