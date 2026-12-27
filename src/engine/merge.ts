// Putting one circuit into another: a saved file added to the desk, or a board copied with everything
// on it. Everything gets a fresh id, so nothing clashes with what's already there.

import { isUno } from './breadboard';
import { allocId, holeKey, occupancy, type CircuitDoc, type HoleRef, type Id } from './circuit';
import { isPlace, tooMany } from './document';

/** The instruments in a circuit, by kind. */
export const INSTRUMENTS = ['supplies', 'meters', 'scopes', 'generators'] as const;

/** What a merge put on the desk, by kind, with their new ids. */
export interface Merged {
  boards: Id[];
  parts: Id[];
  wires: Id[];
  /** Bench supplies, meters and scopes. */
  instruments: Id[];
}

/** The letters an id starts with ('b' for 'b12'), so a copy is named like the original. */
const prefixOf = (id: Id): string => /^[a-z]+/i.exec(id)?.[0] ?? 'x';

/**
 * Why `from` can't go in `doc`, moved `dx`, `dz` mm (mergeInto), to tell the user, or null: some of it would be left out
 * when the circuit is next opened.
 */
export function whyNotMerge(doc: CircuitDoc, from: CircuitDoc, dx: number, dz: number): string | null {
  const stand = [
    ...from.boards,
    ...INSTRUMENTS.flatMap((kind): { x: number; z: number }[] => from[kind] ?? []),
    ...from.wires.flatMap((w) => w.points ?? []),
  ];
  if (!stand.every((o) => isPlace(o.x + dx) && isPlace(o.z + dz)))
    return 'There’s no room for it beside what’s on the desk';
  return tooMany(doc, from);
}

/**
 * Adds a copy of everything in `from` to `doc`, moved `dx`, `dz` mm on the desk. Ids are new, and
 * every reference (a pin's board, a rail clipped to its board, a wire's ends) follows its renamed
 * object. The name and memory of `doc` stay as they are. Ask whyNotMerge first.
 */
export function mergeInto(doc: CircuitDoc, from: CircuitDoc, dx: number, dz: number): Merged {
  const src = structuredClone(from);
  const rename = new Map<Id, Id>();
  const fresh = (id: Id): Id => {
    const to = allocId(doc, prefixOf(id));
    rename.set(id, to);
    return to;
  };
  const out: Merged = { boards: [], parts: [], wires: [], instruments: [] };
  // Desk objects first, so holes on them can be renamed.
  for (const b of src.boards) out.boards.push((b.id = fresh(b.id)));
  for (const list of [src.supplies, src.meters, src.scopes, src.generators])
    for (const o of list ?? []) out.instruments.push((o.id = fresh(o.id)));
  const hole = (r: HoleRef): HoleRef => ({ board: rename.get(r.board) ?? r.board, hole: r.hole });
  for (const b of src.boards) {
    b.x += dx;
    b.z += dz;
    if (b.on) b.on = rename.get(b.on);
    if (!b.on) delete b.on;
    doc.boards.push(b);
  }
  for (const [list, into] of [
    [src.supplies, (doc.supplies ??= [])],
    [src.meters, (doc.meters ??= [])],
    [src.scopes, (doc.scopes ??= [])],
    [src.generators, (doc.generators ??= [])],
  ] as const) {
    for (const o of list ?? []) {
      o.x += dx;
      o.z += dz;
      (into as (typeof o)[]).push(o);
    }
  }
  for (const p of src.parts) {
    p.id = fresh(p.id);
    p.pins = p.pins.map(hole);
    out.parts.push(p.id);
    doc.parts.push(p);
  }
  for (const w of src.wires) {
    w.id = fresh(w.id);
    w.a = hole(w.a);
    w.b = hole(w.b);
    if (w.points) w.points = w.points.map((p) => ({ x: p.x + dx, z: p.z + dz }));
    out.wires.push(w.id);
    doc.wires.push(w);
  }
  for (const p of src.probes ?? []) {
    p.id = fresh(p.id);
    p.at = hole(p.at);
    (doc.probes ??= []).push(p);
  }
  for (const n of src.notes ?? []) {
    n.id = fresh(n.id);
    n.at = hole(n.at);
    (doc.notes ??= []).push(n);
  }
  // Tidy: no empty lists left behind for kinds neither circuit has.
  for (const key of ['supplies', 'meters', 'scopes', 'generators', 'probes', 'notes'] as const)
    if (doc[key]?.length === 0) delete doc[key];
  return out;
}

/**
 * A board with everything on it, or several, as a circuit of its own: the rails clipped to them, the parts with
 * every leg in them, the wires with both ends in them, and their probes and notes. Wires off to other boards stay behind.
 */
export function boardWithParts(doc: CircuitDoc, ...which: Id[]): CircuitDoc | null {
  const boards = doc.boards.filter((b) => which.includes(b.id) || (b.on && which.includes(b.on)));
  if (!boards.length) return null;
  const ids = new Set(boards.map((b) => b.id));
  const on = (r: HoleRef): boolean => ids.has(r.board);
  return structuredClone({
    version: doc.version,
    boards,
    parts: doc.parts.filter((p) => p.pins.length > 0 && p.pins.every(on)),
    wires: doc.wires.filter((w) => on(w.a) && on(w.b)),
    ...(doc.probes?.some((p) => on(p.at)) ? { probes: doc.probes.filter((p) => on(p.at)) } : {}),
    ...(doc.notes?.some((n) => on(n.at)) ? { notes: doc.notes.filter((n) => on(n.at)) } : {}),
    nextId: 1,
  });
}

/**
 * Some parts and wires as a circuit of their own. The boards and instruments they're plugged into come with them, only
 * to say where they were.
 */
export function partsAlone(doc: CircuitDoc, ids: ReadonlySet<Id>): CircuitDoc {
  const parts = doc.parts.filter((p) => ids.has(p.id));
  const wires = doc.wires.filter((w) => ids.has(w.id));
  const on = new Set([...parts.flatMap((p) => p.pins), ...wires.flatMap((w) => [w.a, w.b])].map((r) => r.board));
  const out: CircuitDoc = {
    version: doc.version,
    boards: doc.boards.filter((b) => on.has(b.id)).map(({ on: _on, ...b }) => b),
    parts,
    wires,
    nextId: 1,
  };
  for (const kind of INSTRUMENTS) {
    const used = (doc[kind] ?? []).filter((o) => on.has(o.id));
    // A sound a generator plays is far bigger than all the rest, and says nothing about where it stands.
    if (used.length) Object.assign(out, { [kind]: used.map((o) => ({ ...o, sound: undefined })) });
  }
  return structuredClone(out);
}

/** Another circuit's may go by the same id, and with other sockets it can't be the same one. */
const sameInstrument = (a: { id: Id; channels?: 4 }, b: { id: Id; channels?: 4 }): boolean =>
  a.id === b.id && a.channels === b.channels;

/**
 * Copied parts and wires (partsAlone) without the wires that have nowhere to go in `doc`, and how many those were:
 * `lost`, to an instrument or an Uno that isn't there, as they may have been copied from another circuit; and `taken`,
 * to an Uno's socket with a wire in it, which after copying is the one that was copied. After cutting it's free again.
 */
export function withoutLostLeads(
  copied: CircuitDoc,
  doc: CircuitDoc,
): { doc: CircuitDoc; lost: number; taken: number } {
  const unos = copied.boards.filter((b) => isUno(b.type)).map((b) => b.id);
  const gone = new Set([
    ...INSTRUMENTS.flatMap((kind) =>
      (copied[kind] ?? []).filter((o) => !doc[kind]?.some((x) => sameInstrument(x, o))).map((o) => o.id),
    ),
    ...unos.filter((id) => !doc.boards.some((b) => b.id === id && isUno(b.type))),
  ]);
  const inUse = unos.length ? occupancy(doc) : null;
  let [lost, taken] = [0, 0];
  const wires = copied.wires.filter(({ a, b }) => {
    const ends = [a, b];
    if (ends.some((r) => gone.has(r.board))) lost++;
    else if (ends.some((r) => unos.includes(r.board) && inUse?.has(holeKey(r)))) taken++;
    else return true;
    return false;
  });
  return { doc: { ...copied, wires }, lost, taken };
}
