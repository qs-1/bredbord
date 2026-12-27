// Everything on the desk as a list, for the parts panel's "On this desk" and the app's: each part, instrument and
// breadboard by its reference name, and the wires together.

import { isRailStrip, type BoardType } from '../engine/breadboard';
import type { CircuitDoc, Id } from '../engine/circuit';
import { breadboardsNumbered, breadboardsOf } from '../engine/desk-boards';
import { WAVE_NAMES } from '../engine/generator';
import { MODE_NAMES } from '../engine/meter';
import { formatVolts, scopeName } from '../engine/scope';
import { PARTS } from '../engine/parts';
import type { Problem } from '../engine/sim/simulator';
import { partName } from '../ui/part-picture';
import { searchAll } from '../ui/part-search';
import { allRefs } from '../ui/refs';
import { byRef, partValue } from './bom';

/** What a whole breadboard is called. */
export const BOARD_TITLE: Partial<Record<BoardType, string>> = {
  bb830: 'Full breadboard',
  'core-bb830': 'Full breadboard, no rails',
  bb400: 'Half breadboard',
  'core-bb400': 'Half breadboard, no rails',
  mini: 'Mini breadboard',
};

export type DeskSection = 'Parts' | 'Instruments' | 'Breadboards' | 'Wires';

export interface DeskLine {
  /** 'wires' is all of them. */
  kind: 'part' | 'supply' | 'meter' | 'scope' | 'generator' | 'board' | 'wire' | 'wires';
  id: Id;
  section: DeskSection;
  /** R1, U3, OS1, or ''. */
  ref: string;
  name: string;
  /** Its value or what it's set to, or ''. */
  value: string;
  /** What's wrong with it, as the problems list has it. */
  problems: string[];
  /** What it's searched by besides. */
  sub: string;
  keywords: string;
}

/** Everything on the desk but its wires one by one: parts first, each kind in the order of its numbers. */
export function deskLines(doc: CircuitDoc): DeskLine[] {
  const refs = allRefs(doc);
  const lines: DeskLine[] = [];
  const add = (
    section: DeskSection,
    kind: DeskLine['kind'],
    id: Id,
    name: string,
    value = '',
    sub = '',
    ref = refs.get(id) ?? '',
  ): void => {
    // Typed as it's printed: 10k, 100n, 4.7u.
    const keywords = `${ref} ${value} ${value.replace(/\s/g, '').replace('µ', 'u')}`;
    lines.push({ section, kind, id, ref, name, value, sub, keywords, problems: [] });
  };
  for (const p of doc.parts) {
    const def = PARTS[p.def];
    if (!def) continue;
    const name = partName(p.def);
    // "1 W resistor" says its watts already.
    const watts = /^\S+ W /.exec(name)?.[0].trim();
    const value = partValue(p);
    add('Parts', 'part', p.id, name, watts ? value.replace(` ${watts}`, '') : value, def.subtitle);
  }
  for (const s of doc.supplies ?? []) add('Instruments', 'supply', s.id, 'Bench supply', formatVolts(s.volts));
  for (const m of doc.meters ?? []) add('Instruments', 'meter', m.id, 'Multimeter', MODE_NAMES[m.mode]);
  for (const s of doc.scopes ?? []) add('Instruments', 'scope', s.id, scopeName(s));
  for (const g of doc.generators ?? [])
    add('Instruments', 'generator', g.id, 'Signal generator', g.soundName || WAVE_NAMES[g.wave]);
  const order: DeskSection[] = ['Parts', 'Instruments'];
  lines.sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section) || byRef(a.ref, b.ref));
  // Rails clipped to a board are part of it.
  const several = breadboardsNumbered(doc);
  breadboardsOf(doc).forEach((b, i) => {
    if (b.on && doc.boards.some((x) => x.id === b.on)) return;
    const rail = isRailStrip(b.type);
    const railed = doc.boards.some((x) => x.on === b.id);
    const title = rail ? 'Power rail' : (BOARD_TITLE[b.type] ?? 'Breadboard');
    const name = railed ? title.replace(', no rails', '') : title;
    add('Breadboards', 'board', b.id, several && !rail ? `${name} ${i + 1}` : name);
  });
  const n = doc.wires.length;
  if (n) add('Wires', 'wires', 'wires', 'All wires', String(n), 'jumper lead', '');
  return lines;
}

/** What a line stands for on the desk. */
export const itemsOf = (
  doc: CircuitDoc,
  { kind, id }: DeskLine,
): { kind: Exclude<DeskLine['kind'], 'wires'>; id: Id }[] =>
  kind === 'wires' ? doc.wires.map((w) => ({ kind: 'wire', id: w.id })) : [{ kind, id }];

/** One wire of the circuit, as a line of its own: it has a problem, or it was looked for by name. */
function wireLine(doc: CircuitDoc, id: Id, refs: ReadonlyMap<string, string>): DeskLine | null {
  const wire = doc.wires.find((w) => w.id === id);
  const ref = refs.get(id);
  if (!wire || !ref) return null;
  const value = `${wire.color[0].toUpperCase()}${wire.color.slice(1)}`;
  return { section: 'Wires', kind: 'wire', id, ref, name: 'Wire', value, sub: '', keywords: '', problems: [] };
}

/**
 * The lines to show: all of them, or those that fit what's typed, with what's wrong said on them. A wire gets a line of
 * its own while something is wrong with it, or when it's looked for: W12.
 */
export function shownLines(
  doc: CircuitDoc,
  lines: readonly DeskLine[],
  query: string,
  problems: readonly Problem[],
): DeskLine[] {
  const wrong = new Map<Id, string[]>();
  for (const p of problems) {
    const id = p.wireId ?? p.partId;
    if (id) wrong.set(id, [...(wrong.get(id) ?? []), p.message]);
  }
  const q = query.trim();
  const wireNo = Number(/^w(\d+)$/i.exec(q)?.[1] ?? 0);
  const wires: DeskLine[] = [];
  if (wireNo || [...wrong.keys()].some((id) => doc.wires.some((w) => w.id === id))) {
    const refs = allRefs(doc);
    const looked = doc.wires[wireNo - 1]?.id;
    for (const w of doc.wires) {
      const line = w.id === looked || wrong.has(w.id) ? wireLine(doc, w.id, refs) : null;
      if (line) wires.push({ ...line, keywords: `${line.ref} jumper lead` });
    }
  }
  const all = [...lines, ...wires];
  const found = q ? searchAll(all, q) : all;
  // R1 is R1 before it's the start of R10.
  const exact = found.findIndex((l) => l.ref.toLowerCase() === q.toLowerCase());
  if (q && exact > 0) found.unshift(...found.splice(exact, 1));
  return found.map((l) => (wrong.has(l.id) ? { ...l, problems: wrong.get(l.id)! } : l));
}
