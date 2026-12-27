// Several parts and wires handled together: moved by whole holes (dragged, or nudged with the arrow
// keys), copied, and pasted somewhere else. Wire ends on a bench instrument stay on it, and those in an Uno's sockets.

import * as THREE from 'three';
import { BOARD_HEIGHT as H, PITCH, holeOnDesk, isUno, specOf } from '../../engine/breadboard';
import {
  allocId,
  holeKey,
  sameHole,
  type CircuitDoc,
  type DeskPoint,
  type HoleRef,
  type Id,
  type PartDoc,
  type WireColor,
} from '../../engine/circuit';
import { PARTS, type PartDef } from '../../engine/parts';
import type { ItemRef } from '../scene-sync';
import { MISSES_BOARD, type Fit } from './fit';
import { bendable, straddles, twoLegged } from './placement';

const round1 = (v: number): number => Math.round(v * 10) / 10;

/** How far a pasted lead goes for a hole of its power rail: along the board past a gap, and across it. */
const RAIL_ALONG = 3.5 * PITCH;
const RAIL_ACROSS = 9 * PITCH;

/** Parts and wires as they were when picked up: every leg's hole, every wire's ends and bends. */
export interface GroupAsIs {
  parts: Map<Id, HoleRef[]>;
  wires: Map<Id, { a: HoleRef; b: HoleRef; points?: DeskPoint[] }>;
}

/** Parts and wires moved by so many holes: their new holes, and why that won't do if it won't. */
export interface Shifted {
  parts: Map<Id, HoleRef[]>;
  wires: Map<Id, { a: HoleRef; b: HoleRef }>;
  reason?: string;
}

/** Which of a power rail's two rows a leg is in, if it's in one. */
export type Sign = '+' | '-' | undefined;

/** Copied parts and wires, where they were on the desk, for pasting somewhere else. */
export interface GroupClip {
  parts: {
    doc: Omit<PartDoc, 'id' | 'pins'>;
    def: PartDef;
    at: THREE.Vector3[];
    rows: (number | undefined)[];
    keepRows: boolean;
    /** For each leg in a power rail, whether it's a + or a −. */
    rails?: Sign[];
  }[];
  /** Ends in holes are where they were; ends on a bench supply's terminals stay on them. */
  wires: { color: WireColor; ends: (THREE.Vector3 | HoleRef)[]; points?: DeskPoint[]; rails?: Sign[] }[];
  /** The point that goes to the hole under the pointer. */
  anchor: THREE.Vector3;
  /** It's in a power rail itself, so what's copied goes where it's pointed, + or −. */
  byRail?: boolean;
}

/** Where a paste would land with its anchor moved `dx`, `dz`. */
export interface PasteTarget {
  dx: number;
  dz: number;
  parts: HoleRef[][];
  wires: [HoleRef, HoleRef][];
  reason?: string;
}

/** The parts and wires named, as they are now, ready to be shifted. */
export function groupAsIs(doc: CircuitDoc, ids: ReadonlySet<Id>): GroupAsIs {
  return {
    parts: new Map(doc.parts.filter((p) => ids.has(p.id)).map((p) => [p.id, p.pins.map((r) => ({ ...r }))])),
    wires: new Map(
      doc.wires
        .filter((w) => ids.has(w.id))
        .map((w) => [w.id, { a: { ...w.a }, b: { ...w.b }, points: w.points?.map((p) => ({ ...p })) }]),
    ),
  };
}

/** Whether a wire's end stays where it is when the wire's moved along with other things. */
const stays = (fit: Fit, r: HoleRef): boolean => fit.onBench(r) || fit.onUno(r);

/** The first leg or wire end in a board, which the group's moves are measured from. */
export function groupAnchor(fit: Fit, from: GroupAsIs): HoleRef | undefined {
  const ends = [...from.wires.values()].flatMap((w) => [w.a, w.b]);
  return [...from.parts.values()][0]?.[0] ?? ends.find((r) => !stays(fit, r));
}

/** Where parts and wires (at the holes in `from`) would go moved `dx`, `dz` mm, and why they can't if they can't. */
export function shiftedGroup(fit: Fit, from: GroupAsIs, dx: number, dz: number): Shifted {
  const sync = fit.sync;
  const ids = new Set([...from.parts.keys(), ...from.wires.keys()]);
  let reason: string | undefined;
  const shift = (r: HoleRef): HoleRef | null => {
    if (stays(fit, r)) return r;
    const w = sync.holeWorld(r);
    const landed = w ? fit.landing(w, dx, dz, ids) : { ref: null, reason: MISSES_BOARD };
    reason ??= landed.reason;
    return landed.ref;
  };
  const parts = new Map<Id, HoleRef[]>();
  for (const [id, pins] of from.parts) {
    const moved = pins.map(shift);
    const def = fit.partDef(id);
    // Chips and buttons straddle the channel: they keep their rows.
    if (straddles(def) && moved.some((m, i) => m && sync.rowSeen(m) !== sync.rowSeen(pins[i])))
      reason ??= 'Chips have to stay across the centre channel';
    parts.set(id, moved as HoleRef[]);
    const world = moved.map((m) => m && sync.holeWorld(m));
    if (def && !reason && world.every((w) => w))
      reason = fit.bodyReason(def, world as THREE.Vector3[], ids, fit.part(id)?.value, moved as HoleRef[]);
  }
  const wires = new Map<Id, { a: HoleRef; b: HoleRef }>();
  for (const [id, w] of from.wires) {
    const a = shift(w.a);
    const b = shift(w.b);
    if (a && b && sameHole(a, b)) reason ??= 'A wire would have both ends in one hole';
    wires.set(id, { a: a!, b: b! });
  }
  return { parts, wires, reason };
}

/** Puts parts and wires where shiftedGroup() worked out, their wires' bends moved `dx`, `dz` from where they were. */
export function applyShift(doc: CircuitDoc, from: GroupAsIs, to: Shifted, dx: number, dz: number): void {
  for (const p of doc.parts) {
    const pins = to.parts.get(p.id);
    if (pins) p.pins = pins;
  }
  for (const w of doc.wires) {
    const moved = to.wires.get(w.id);
    if (!moved) continue;
    w.a = moved.a;
    w.b = moved.b;
    const points = from.wires.get(w.id)?.points;
    if (points) w.points = points.map((p) => ({ x: round1(p.x + dx), z: round1(p.z + dz) }));
  }
}

/** Copied parts and wires (partsAlone), from this circuit or another, ready to paste; null if none of them can be. */
export function clipOf(copied: CircuitDoc): GroupClip | null {
  // What's in an Uno goes back in it, as a lead to an instrument does.
  const boards = new Map(copied.boards.filter((b) => !isUno(b.type)).map((b) => [b.id, b]));
  const place = (r: HoleRef): THREE.Vector3 | null => {
    const board = boards.get(r.board);
    const at = board && holeOnDesk(board, r.hole);
    return at ? new THREE.Vector3(at.x, H, at.z) : null;
  };
  const sign = (r: HoleRef): Sign => {
    const board = boards.get(r.board);
    return board && (specOf(board).hole(r.hole)?.rail?.slice(1) as Sign);
  };
  const parts: GroupClip['parts'] = [];
  for (const p of copied.parts) {
    const def = PARTS[p.def];
    const at = p.pins.map(place);
    if (!def || at.some((v) => !v)) continue;
    const { id: _id, pins: _pins, ...rest } = structuredClone(p);
    parts.push({
      doc: rest,
      def,
      at: at as THREE.Vector3[],
      rows: p.pins.map((r) => holeOnDesk(boards.get(r.board)!, r.hole)!.row),
      keepRows: straddles(def),
      rails: p.pins.map(sign),
    });
  }
  const wires: GroupClip['wires'] = copied.wires.map((w) => ({
    color: w.color,
    ends: [w.a, w.b].map((r) => place(r) ?? { ...r }),
    points: w.points?.map((p) => ({ ...p })),
    rails: [w.a, w.b].map(sign),
  }));
  const anchor =
    parts[0]?.at[0] ?? wires.flatMap((w) => w.ends).find((e): e is THREE.Vector3 => e instanceof THREE.Vector3);
  if (!anchor) return null;
  const byRail = [...parts.map((p) => [p.at, p.rails]), ...wires.map((w) => [w.ends, w.rails])].some(
    ([at, rails]) => !!rails![at!.indexOf(anchor as never)],
  );
  return { parts, wires, anchor: anchor.clone(), byRail };
}

/** Why the bodies of pasted parts, their legs in the holes `pins`, can't go there: something stands in the way. */
function bodiesReason(fit: Fit, clip: GroupClip, pins: readonly HoleRef[][]): string | undefined {
  const none = new Set<Id>();
  for (const [k, p] of clip.parts.entries()) {
    const world = pins[k].map((r) => fit.sync.holeWorld(r)!);
    const reason = fit.bodyReason(p.def, world, none, p.doc.value, pins[k]);
    if (reason) return reason;
  }
  return undefined;
}

/** The free hole nearest to `x`, `z` in a power rail's + or − row. */
function nearestInRail(fit: Fit, sign: Sign, x: number, z: number, taken: (key: string) => boolean): HoleRef | null {
  let best: { ref: HoleRef; far: number } | null = null;
  for (const board of fit.store.doc.boards)
    for (const h of specOf(board).holes) {
      if (h.rail?.slice(1) !== sign) continue;
      const along = Math.abs(board.x + h.x - x);
      const across = Math.abs(board.z + h.z - z);
      if (along > RAIL_ALONG || across > RAIL_ACROSS || (best && along + across >= best.far)) continue;
      const ref = { board: board.id, hole: h.name };
      if (!taken(holeKey(ref)) && !fit.holesReason([ref])) best = { ref, far: along + across };
    }
  return best?.ref ?? null;
}

/**
 * The hole for a pasted leg or wire end that was at `was`, everything moved `dx`, `dz`. One that `bends` and was in a
 * power rail stays in one, + in + and − in −, as anyone would put it by hand: a row further down the board it would
 * otherwise be in the other one, and the rails have gaps.
 */
function landLead(
  fit: Fit,
  clip: GroupClip,
  was: THREE.Vector3,
  sign: Sign,
  dx: number,
  dz: number,
  taken: (key: string) => boolean,
): { ref: HoleRef | null; reason?: string } {
  const landed = fit.landing(was, dx, dz, new Set());
  if (!sign || (landed.ref && (clip.byRail || fit.sync.hole(landed.ref)?.rail?.slice(1) === sign))) return landed;
  const ref = nearestInRail(fit, sign, was.x + dx, was.z + dz, taken);
  return ref ? { ref } : landed;
}

/** Where a pasted group goes with its anchor in the hole at `to`. */
export function pasteTarget(fit: Fit, clip: GroupClip, to: THREE.Vector3): PasteTarget {
  const dx = to.x - clip.anchor.x;
  const dz = to.z - clip.anchor.z;
  let reason: string | undefined;
  const mine = new Set<string>();
  const land = (world: THREE.Vector3, sign: Sign): HoleRef | null => {
    const landed = landLead(fit, clip, world, sign, dx, dz, (key) => mine.has(key));
    if (landed.ref) mine.add(holeKey(landed.ref));
    reason ??= landed.reason;
    return landed.ref;
  };
  const parts = clip.parts.map((p) => {
    const bends = twoLegged(p.def) || bendable(p.def);
    const pins = p.at.map((v, i) => land(v, bends ? p.rails?.[i] : undefined));
    if (p.keepRows && pins.some((r, i) => r && fit.sync.rowSeen(r) !== p.rows[i]))
      reason ??= 'Chips have to stay across the centre channel';
    return pins as HoleRef[];
  });
  const wires = clip.wires.map(
    (w) => w.ends.map((e, i) => (e instanceof THREE.Vector3 ? land(e, w.rails?.[i]) : e)) as [HoleRef, HoleRef],
  );
  if (!reason && wires.some(([a, b]) => sameHole(a, b))) reason = 'A wire would have both ends in one hole';
  reason ??= bodiesReason(fit, clip, parts);
  return { dx, dz, parts, wires, reason };
}

/** Adds the pasted parts and wires to the document. Returns them, to select. */
export function pasteInto(doc: CircuitDoc, clip: GroupClip, t: PasteTarget): ItemRef[] {
  const items: ItemRef[] = [];
  clip.parts.forEach((p, i) => {
    const id = allocId(doc, 'p');
    doc.parts.push({ id, ...structuredClone(p.doc), pins: t.parts[i] });
    items.push({ kind: 'part', id });
  });
  clip.wires.forEach((w, i) => {
    const id = allocId(doc, 'w');
    const points = w.points?.map((p) => ({ x: round1(p.x + t.dx), z: round1(p.z + t.dz) }));
    doc.wires.push({ id, a: t.wires[i][0], b: t.wires[i][1], color: w.color, ...(points ? { points } : {}) });
    items.push({ kind: 'wire', id });
  });
  return items;
}
