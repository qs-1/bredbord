// Which holes and parts a step's hint points at, in the circuit as it's been built so far.

import { PITCH, specOf, type BoardSpec, type Hole } from '../engine/breadboard';
import type { BoardDoc, HoleRef, Id } from '../engine/circuit';
import { isHoleName, type Facts } from './facts';
import type { End } from './lesson';

export interface Spots {
  holes: HoleRef[];
  parts: Id[];
}

interface Place {
  board: BoardDoc;
  spec: BoardSpec;
  hole: Hole;
}

/** Whether it's a part by itself that's named, not a leg, a hole or a rail. */
const isPart = (end: End): boolean => !end.includes('.') && !isRail(end) && !isHoleName(end);
const isRail = (end: End): boolean => end === '+' || end === '-';

/** What an end with something to stand in for it ('led.+|c20') is as the circuit is now. */
export function endNow(end: End, facts: Facts): End {
  const ways = end.split('|');
  return ways.find((e) => (isPart(e) ? facts.parts(e).length : facts.at(e).size)) ?? ways[ways.length - 1];
}

/** A free hole for each end, and the parts named by themselves. `free` says whether something can go in a hole. */
export function spotsOf(named: readonly End[], facts: Facts, free: (ref: HoleRef) => boolean): Spots {
  const at = named.map((end) => endNow(end, facts));
  const boards = facts.doc.boards.map((board) => ({ board, spec: specOf(board) }));
  const holes: HoleRef[] = [];
  const parts: Id[] = [];
  /** Nets with a leg that's lit already. */
  const lit = new Set<number>();
  const usable = (p: Place): boolean => {
    const ref = { board: p.board.id, hole: p.hole.name };
    return free(ref) && !holes.some((h) => h.board === ref.board && h.hole === ref.hole);
  };
  /** Whether the next hole along has something in it or over it. */
  const beside = ({ board, spec, hole }: Place): boolean =>
    [-1, 1].some((d) => {
      const next = spec.holeAt(hole.col + d, hole.row);
      return !!next && !free({ board: board.id, hole: next.name });
    });
  const placeOf = (ref: HoleRef): Place | null => {
    const on = boards.find((b) => b.board.id === ref.board);
    const hole = on?.spec.hole(ref.hole);
    return on && hole ? { ...on, hole } : null;
  };
  /** How far a hole is from another, and further still where it'd be hard to see: these are to be found and clicked. */
  const apart = (a: Place, b: Place): number =>
    Math.hypot(a.board.x + a.hole.x - b.board.x - b.hole.x, a.board.z + a.hole.z - b.board.z - b.hole.z) +
    // A rail's holes stand between two columns: the one that a part's leg reaches this column from.
    (a.hole.col === b.hole.col ? 0 : 0.01) +
    // A part stands up from its holes and hides the ones behind it, up the desk.
    (a.hole.kind !== 'rail' && a.board.z + a.hole.z < b.board.z + b.hole.z - PITCH / 2 ? 2.5 * PITCH : 0) +
    (beside(a) ? PITCH / 4 : 0);
  const take = (among: readonly Place[], near: Place | null): Place | null => {
    let best: Place | null = null;
    for (const p of among) if (usable(p) && (!best || (near && apart(p, near) < apart(best, near)))) best = p;
    if (best) holes.push({ board: best.board.id, hole: best.hole.name });
    return best;
  };
  /** The holes of one metal strip. */
  const strip = (p: Place): Place[] =>
    p.spec.holes.filter((hole) => hole.group === p.hole.group).map((hole) => ({ ...p, hole }));

  // The rails last: they're long, and what matters is the hole nearest to what goes there. That's the first end for +
  // and the last one for −, as the current goes.
  let near: Place | null = null;
  let first: Place | null = null;
  for (const [i, end] of at.entries()) {
    if (isRail(end)) continue;
    first ??= near;
    if (isHoleName(end)) {
      const [board] = facts.doc.boards;
      const p = board && placeOf({ board: board.id, hole: end });
      if (p) near = take(usable(p) ? [p] : strip(p), p) ?? near;
    } else if (isPart(end)) parts.push(...facts.parts(end).flatMap((p) => (parts.includes(p.id) ? [] : [p.id])));
    else {
      // Of several, the first leg that nothing has been wired to yet. Named again, it's another one or none.
      const legs = facts.legs(end).flatMap(({ part, leg }) => {
        const net = facts.netOf(part.pins[leg]);
        return lit.has(net) ? [] : [{ ref: part.pins[leg], net }];
      });
      const leg = legs.find((l) => !facts.isWired(l.net)) ?? (at.indexOf(end) < i ? undefined : legs[0]);
      if (!leg) continue;
      lit.add(leg.net);
      const p = placeOf(leg.ref);
      if (p) near = take(strip(p), p) ?? near;
    }
  }
  for (const end of at.filter(isRail)) {
    const nets = facts.at(end);
    const rails = boards.flatMap(({ board, spec }) =>
      spec.holes.flatMap((hole) =>
        hole.kind === 'rail' && nets.has(facts.netOf({ board: board.id, hole: hole.name }))
          ? [{ board, spec, hole }]
          : [],
      ),
    );
    take(rails, (end === '+' ? (first ?? near) : near) ?? middle(boards[0]));
  }
  return { holes, parts };
}

function middle(on: { board: BoardDoc; spec: BoardSpec } | undefined): Place | null {
  const hole = on?.spec.hole('a10') ?? on?.spec.holes[0];
  return on && hole ? { ...on, hole } : null;
}
