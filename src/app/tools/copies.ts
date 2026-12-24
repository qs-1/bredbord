// More than one of what's copied, put down at once: a row of them along the board, or a grid. Where each goes, whether
// it fits, how many there can be, and the numbers on the card. One on its own goes as it always has (group.ts).

import * as THREE from 'three';
import { PITCH, specOf } from '../../engine/breadboard';
import { holeKey, sameHole, type HoleRef, type Id } from '../../engine/circuit';
import { partObstacles } from '../../view/components';
import { covers } from '../../view/covered';
import { facingOf } from '../../view/facing';
import { obstaclesMeet, type Obstacle } from '../../view/routing';
import type { Fit } from './fit';
import { bodiesReason, type GroupClip, type PasteTarget } from './group';
import { bendable, twoLegged } from './placement';

/** So many along the board and so many down it, each so many holes from the one before. */
export interface Grid {
  along: number;
  apart: number;
  down: number;
  downApart: number;
}

const ONE: Grid = { along: 1, apart: 1, down: 1, downApart: 1 };
/** A whole breadboard has 63 columns. */
const MOST: Grid = { along: 64, apart: 63, down: 32, downApart: 63 };
/** The most parts and wires put down at once: a few boards full, which a slip of the finger can't make thousands of. */
const THINGS_MOST = 300;

/** How far (holes) from where it would be a leg may go for the next free hole of its power rail. */
const RAIL_REACH = 8;
/** How long is spent looking for a place to show them, ms, and in how many. */
const LOOK_MS = 40;
const LOOK_AT = 200;

const IN_THE_WAY = 'The copies would be in each other’s way';

type Way = 'along' | 'down';
type Point = { readonly x: number; readonly z: number };

/** Where every copy would go, the first one first; those with a `reason` don't fit. */
export interface Copies {
  targets: PasteTarget[];
  /** What to say about the ones that don't fit, or ''. */
  says: string;
}

/** A copy as it would stand: what others have to keep clear of. */
interface Standing {
  legs: Point[];
  solids: Obstacle[];
  /** How far it reaches along the board and down it, mm. */
  x: readonly [number, number];
  z: readonly [number, number];
}

function standing(legs: Point[], solids: Obstacle[]): Standing {
  const reach = (all: number[]): [number, number] => [Math.min(...all), Math.max(...all)];
  return {
    legs,
    solids,
    x: reach([...legs.map((p) => p.x), ...solids.flatMap((o) => [o.minX, o.maxX])]),
    z: reach([...legs.map((p) => p.z), ...solids.flatMap((o) => [o.minZ, o.maxZ])]),
  };
}

/** Whether two copies would share a hole, or one would stand in or over the other; `b` moved `dx`, `dz` first. */
function clash(a: Standing, b: Standing, dx = 0, dz = 0): boolean {
  // Nowhere near each other, as nearly any two of a big grid are.
  const apart = (p: readonly [number, number], q: readonly [number, number], d: number): boolean =>
    p[1] + PITCH < q[0] + d || q[1] + d + PITCH < p[0];
  if (apart(a.x, b.x, dx) || apart(a.z, b.z, dz)) return false;
  const moved = (o: Obstacle): Obstacle =>
    dx || dz
      ? {
          ...o,
          minX: o.minX + dx,
          maxX: o.maxX + dx,
          minZ: o.minZ + dz,
          maxZ: o.maxZ + dz,
          distance: (x, z) => o.distance(x - dx, z - dz),
        }
      : o;
  const near = (p: Point, q: Point): boolean => Math.abs(p.x - q.x) < 0.5 && Math.abs(p.z - q.z) < 0.5;
  const legs = b.legs.map((p) => ({ x: p.x + dx, z: p.z + dz }));
  if (a.legs.some((p) => legs.some((q) => near(p, q)))) return true;
  if (a.solids.some((o) => legs.some((p) => covers(o, p.x, p.z)))) return true;
  return b.solids.some((o) => {
    const it = moved(o);
    return a.legs.some((p) => covers(it, p.x, p.z)) || a.solids.some((other) => obstaclesMeet(it, other));
  });
}

/** Something copied, as it stood where it was copied. */
function asCopied(fit: Fit, clip: GroupClip): Standing {
  const boards = fit.store.doc.boards;
  return standing(
    [...clip.parts.flatMap((p) => p.at), ...clip.wires.flatMap((w) => w.ends).filter(isPlace)],
    clip.parts.flatMap((p) =>
      partObstacles(p.def, p.at, { value: p.doc.value, facing: facingOf(p.def, [], p.at, boards) }),
    ),
  );
}

const isPlace = (e: THREE.Vector3 | HoleRef): e is THREE.Vector3 => e instanceof THREE.Vector3;

/** Where a pasted leg or end stands: in its hole, or, where there's none, where it would be. */
export const standsAt = (fit: Fit, ref: HoleRef | null, was: THREE.Vector3, t: PasteTarget): THREE.Vector3 =>
  (ref && fit.sync.holeWorld(ref)) ?? new THREE.Vector3(was.x + t.dx, was.y, was.z + t.dz);

/**
 * Every copy, with the first where `first` says. A row that runs along a power rail takes its next free hole each time,
 * as anyone would by hand: the rail's holes come in fives, and at a gap the legs lean over a little.
 * With `strict`, gives up at the first that doesn't fit.
 */
export function copiesAt(fit: Fit, clip: GroupClip, first: PasteTarget, grid: Grid, strict = false): Copies {
  const { sync } = fit;
  const none = new Set<Id>();
  const targets: PasteTarget[] = [];
  const there: Standing[] = [];
  const used = new Set<string>();

  const stand = (t: PasteTarget): Standing => {
    const boards = fit.store.doc.boards;
    const at = clip.parts.map((p, k) => p.at.map((v, i) => standsAt(fit, t.parts[k][i] ?? null, v, t)));
    const ends = clip.wires.flatMap((w, k) =>
      w.ends.flatMap((e, i) => (isPlace(e) ? [standsAt(fit, t.wires[k][i], e, t)] : [])),
    );
    return standing(
      [...at.flat(), ...ends],
      clip.parts.flatMap((p, k) =>
        partObstacles(p.def, at[k], { value: p.doc.value, facing: facingOf(p.def, t.parts[k], at[k], boards) }),
      ),
    );
  };
  const take = (t: PasteTarget): void => {
    targets.push(t);
    if (t.reason) return;
    there.push(stand(t));
    for (const r of [...t.parts.flat(), ...t.wires.flat()]) if (!fit.onBench(r)) used.add(holeKey(r));
  };

  // The holes of a power rail in a line with this one, across all the boards: a row can run on over the next.
  const lines = new Map<string, { ref: HoleRef; x: number }[]>();
  const railLine = (z: number): { ref: HoleRef; x: number }[] => {
    const key = z.toFixed(1);
    let line = lines.get(key);
    if (!line) {
      line = fit.store.doc.boards.flatMap((b) =>
        specOf(b)
          .holes.filter((h) => h.kind === 'rail' && Math.abs(b.z + h.z - z) < 0.5)
          .map((h) => ({ ref: { board: b.id, hole: h.name }, x: b.x + h.x })),
      );
      lines.set(key, line);
    }
    return line;
  };
  /** The free hole nearest to `x` in the rail that the same leg of the copy before is in, further along than that one. */
  const nextInRail = (before: HoleRef, x: number, mine: ReadonlySet<string>): HoleRef | null => {
    const from = sync.holeWorld(before)!;
    let best: { ref: HoleRef; x: number } | null = null;
    for (const h of railLine(from.z)) {
      const off = Math.abs(h.x - x);
      if (h.x < from.x + 0.1 || off > RAIL_REACH * PITCH || (best && off >= Math.abs(best.x - x))) continue;
      const key = holeKey(h.ref);
      if (!used.has(key) && !mine.has(key) && !fit.holesReason([h.ref])) best = h;
    }
    return best?.ref ?? null;
  };

  // A leg in the middle of a board to keep the copies in line by: the rails have gaps.
  const steady = [
    ...clip.parts.flatMap((p, k) => p.at.map((at, i) => ({ at, ref: first.parts[k]?.[i] }))),
    ...clip.wires.flatMap((w, k) => w.ends.map((at, i) => ({ at, ref: first.wires[k]?.[i] }))),
  ].find(({ at, ref }) => ref && isPlace(at) && sync.hole(ref)?.kind === 'terminal')?.at as THREE.Vector3 | undefined;

  const next = (i: number, j: number, before: PasteTarget | null): PasteTarget => {
    let dx = first.dx + i * grid.apart * PITCH;
    let dz = first.dz + j * grid.downApart * PITCH;
    // The next board over needn't be a whole number of holes away.
    const near = steady && sync.holeNear(steady.x + dx, steady.z + dz, 0.75 * PITCH);
    const at = near && sync.holeWorld(near);
    if (steady && at) [dx, dz] = [at.x - steady.x, at.z - steady.z];
    let reason: string | undefined;
    // Where this copy's own legs are so far: with both in a rail, the next free hole is one for the first of them only.
    const mine = new Set<string>();
    const land = (was: THREE.Vector3, bends: boolean, left: HoleRef | undefined): HoleRef | null => {
      const rail = bends && left && sync.hole(left)?.kind === 'rail' ? nextInRail(left, was.x + dx, mine) : null;
      const landed = rail ? { ref: rail } : fit.landing(was, dx, dz, none);
      reason ??= landed.reason;
      if (!landed.ref) return null;
      const key = holeKey(landed.ref);
      if (mine.has(key)) reason ??= 'Two of its legs would be in one hole';
      if (used.has(key)) reason ??= IN_THE_WAY;
      mine.add(key);
      return landed.ref;
    };
    const parts = clip.parts.map((p, k) => {
      const bends = twoLegged(p.def) || bendable(p.def);
      const pins = p.at.map((v, n) => land(v, bends, before?.parts[k]?.[n]));
      if (p.keepRows && pins.some((r, n) => r && sync.rowSeen(r) !== p.rows[n]))
        reason ??= 'Chips have to stay across the centre channel';
      return pins as HoleRef[];
    });
    const wires = clip.wires.map(
      (w, k) => w.ends.map((e, n) => (isPlace(e) ? land(e, true, before?.wires[k]?.[n]) : e)) as [HoleRef, HoleRef],
    );
    if (!reason && wires.some(([a, b]) => sameHole(a, b))) reason = 'A wire would have both ends in one hole';
    reason ??= bodiesReason(fit, clip, parts);
    const t: PasteTarget = { dx, dz, parts, wires, reason };
    if (!reason) {
      const mine = stand(t);
      if (there.some((other) => clash(other, mine))) t.reason = IN_THE_WAY;
    }
    return t;
  };

  for (let j = 0; j < grid.down; j++) {
    let before: PasteTarget | null = null;
    for (let i = 0; i < grid.along; i++) {
      const t: PasteTarget = i || j ? next(i, j, before) : first;
      take(t);
      if (strict && t.reason) return { targets, says: t.reason };
      before = t;
    }
  }
  return { targets, says: whatDoesntFit(targets) };
}

/** "2 of 8 copies don’t fit", and why the first of those doesn't. */
function whatDoesntFit(targets: readonly PasteTarget[]): string {
  const bad = targets.filter((t) => t.reason);
  if (!bad.length) return '';
  const n = targets.length;
  if (n === 1) return bad[0].reason!;
  const count =
    bad.length === n
      ? 'None of the copies fit'
      : `${bad.length} of ${n} copies ${bad.length === 1 ? 'doesn’t' : 'don’t'} fit`;
  return `${count}. ${bad[0].reason}`;
}

/** Where something copied would go with the pointer at `at`: what goes there, as it's turned now, and the first one's holes. */
export type Aim = (at: Point) => { clip: GroupClip; first: PasteTarget } | null;

/**
 * How many copies go down, while something copied is on the pointer. The numbers set by hand stay for as long as the page
 * is open; how far apart starts at the nearest they can stand.
 */
export class Copying {
  /** The numbers on the card. */
  grid: Grid = { ...ONE };
  /** Goes up each time something is taken on the pointer, so its card is a fresh one. */
  serial = 0;
  private readonly byHand: Partial<Grid> = {};
  private now: { clip: GroupClip; aim: Aim } | null = null;
  private last: { key: string; clip: GroupClip; copies: Copies } | null = null;
  private shown: { clip: GroupClip; copies: Copies } | null | undefined;

  constructor(private readonly fit: Fit) {}

  /** Something copied is on the pointer. */
  start(clip: GroupClip, aim: Aim): void {
    this.now = { clip, aim };
    this.serial++;
    this.forget();
    const { byHand } = this;
    this.grid = { ...ONE };
    this.grid.along = Math.min(byHand.along ?? 1, this.most.along);
    // So much of it that there's only ever one, there's nothing to work out, and that much would take a while.
    if (this.most.along > 1) this.grid.apart = this.spacing('along', byHand.apart);
    this.grid.down = Math.min(byHand.down ?? 1, this.most.down);
    if (this.grid.down > 1) this.grid.downApart = this.rowsApart();
  }

  stop(): void {
    this.now = null;
    this.forget();
  }

  /** The circuit has changed: what was worked out for it is no use any more. */
  forget(): void {
    this.last = null;
    this.shown = undefined;
  }

  get on(): boolean {
    return !!this.now;
  }

  /** What's being copied. */
  get what(): GroupClip | null {
    return this.now?.clip ?? null;
  }

  /** More than one. */
  get several(): boolean {
    return !!this.now && this.grid.along * this.grid.down > 1;
  }

  /** How far each number goes, with the others as they are. */
  get most(): Grid {
    const { clip } = this.now ?? {};
    const all = Math.max(1, Math.floor(THINGS_MOST / Math.max(1, clip ? clip.parts.length + clip.wires.length : 1)));
    return {
      ...MOST,
      along: Math.max(1, Math.min(MOST.along, Math.floor(all / this.grid.down))),
      down: Math.max(1, Math.min(MOST.down, Math.floor(all / this.grid.along))),
    };
  }

  /** One of the numbers, set on the card. */
  set(which: keyof Grid, to: number): void {
    if (!this.now || !Number.isFinite(to)) return;
    const rows = this.grid.down;
    const n = Math.max(1, Math.min(this.most[which], Math.round(to)));
    this.byHand[which] = this.grid[which] = n;
    this.forget();
    // The first time there's more than one row, they go as near to each other as they fit.
    if (which === 'down' && rows === 1 && n > 1) this.grid.downApart = this.rowsApart();
  }

  /** Where they'd all go with the pointer at `at`; null if it isn't over anything they can go by. */
  at(at: Point): { clip: GroupClip; copies: Copies } | null {
    const aimed = this.now?.aim(at);
    if (!aimed) return null;
    const { clip, first } = aimed;
    const what = clip.parts.map((p) => p.def.id);
    const key = [first.dx, first.dz, first.reason, ...what, ...first.parts.flat().map((r) => r && holeKey(r))].join();
    if (this.last?.key !== key) this.last = { key, clip, copies: copiesAt(this.fit, clip, first, this.grid) };
    return { clip, copies: this.last.copies };
  }

  /**
   * Somewhere to show them while the pointer is elsewhere, on the card say: where they'd all fit, as near as can be to
   * where what's copied was. Where nowhere is found, the place where most do.
   */
  beside(): { clip: GroupClip; copies: Copies } | null {
    if (this.shown === undefined) this.shown = this.look(this.grid);
    return this.shown;
  }

  private look(grid: Grid): { clip: GroupClip; copies: Copies } | null {
    if (!this.now) return null;
    const { clip, aim } = this.now;
    const { x, z } = clip.anchor;
    // In a line with it and to the right of it, sooner than behind it or in another row.
    const far = (h: Point): number => Math.abs(h.z - z) * 4 + (h.x < x - 0.1 ? 2 * (x - h.x) : h.x - x);
    const holes = this.fit.store.doc.boards
      .flatMap((b) => specOf(b).holes.map((h) => ({ x: b.x + h.x, z: b.z + h.z })))
      .sort((a, b) => far(a) - far(b));
    const until = performance.now() + LOOK_MS;
    let best: { at: Point; fit: number } | null = null;
    for (const at of holes.slice(0, LOOK_AT)) {
      const aimed = aim(at);
      if (!aimed) continue;
      const tried = copiesAt(this.fit, aimed.clip, aimed.first, grid, true);
      if (!tried.says) return { clip: aimed.clip, copies: tried };
      if (!best || tried.targets.length > best.fit) best = { at, fit: tried.targets.length };
      if (performance.now() > until) break;
    }
    const aimed = best && aim(best.at);
    return aimed && { clip: aimed.clip, copies: copiesAt(this.fit, aimed.clip, aimed.first, grid) };
  }

  /** How many holes apart they go: as set by hand, if they can stand so, or the nearest they can. */
  private spacing(way: Way, wanted?: number): number {
    const own = asCopied(this.fit, this.now!.clip);
    const [from, to] = way === 'along' ? own.x : own.z;
    const size = Math.min(MOST.apart, Math.ceil((to - from) / PITCH) + 1);
    const known: (boolean | undefined)[] = [];
    const clear = (holes: number): boolean =>
      (known[holes] ??= way === 'along' ? !clash(own, own, holes * PITCH) : !clash(own, own, 0, holes * PITCH));
    // The one after next has to be clear of it as well, and so on.
    const stands = (holes: number): boolean => {
      for (let k = holes; k <= size; k += holes) if (!clear(k)) return false;
      return true;
    };
    if (wanted && stands(wanted)) return wanted;
    for (let k = 1; k < size; k++) if (stands(k)) return k;
    return size;
  }

  /** How many holes apart rows of them go: the nearest that a second row fits under the first where there's room now. */
  private rowsApart(): number {
    const { downApart } = this.byHand;
    const nearest = this.spacing('down', downApart);
    const one = nearest === downApart ? null : this.look(ONE);
    if (!one) return nearest;
    for (let k = nearest; k <= MOST.downApart; k++)
      if (!copiesAt(this.fit, one.clip, one.copies.targets[0], { ...ONE, down: 2, downApart: k }, true).says) return k;
    return nearest;
  }
}
