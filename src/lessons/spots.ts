// Which holes and parts a step's hint points at, in the circuit as it's been built so far.

import { specOf, type BoardSpec, type Hole } from '../engine/breadboard';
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

/** A free hole for each end, and the parts named by themselves. `free` says whether something can go in a hole. */
export function spotsOf(at: readonly End[], facts: Facts, free: (ref: HoleRef) => boolean): Spots {
  const boards = facts.doc.boards.map((board) => ({ board, spec: specOf(board) }));
  const holes: HoleRef[] = [];
  const parts: Id[] = [];
  const usable = (p: Place): boolean => {
    const ref = { board: p.board.id, hole: p.hole.name };
    return free(ref) && !holes.some((h) => h.board === ref.board && h.hole === ref.hole);
  };
  const placeOf = (ref: HoleRef): Place | null => {
    const on = boards.find((b) => b.board.id === ref.board);
    const hole = on?.spec.hole(ref.hole);
    return on && hole ? { ...on, hole } : null;
  };
  const apart = (a: Place, b: Place): number =>
    Math.hypot(a.board.x + a.hole.x - b.board.x - b.hole.x, a.board.z + a.hole.z - b.board.z - b.hole.z);
  const take = (among: readonly Place[], near: Place | null): Place | null => {
    let best: Place | null = null;
    for (const p of among) if (usable(p) && (!best || (near && apart(p, near) < apart(best, near)))) best = p;
    if (best) holes.push({ board: best.board.id, hole: best.hole.name });
    return best;
  };
  /** The holes of one metal strip. */
  const strip = (p: Place): Place[] =>
    p.spec.holes.filter((hole) => hole.group === p.hole.group).map((hole) => ({ ...p, hole }));

  // The rails last: they're long, and what matters is the hole nearest to the other ends.
  let near: Place | null = null;
  const isRail = (end: End): boolean => end === '+' || end === '-';
  for (const end of at.filter((e) => !isRail(e))) {
    if (isHoleName(end)) {
      const first = facts.doc.boards[0];
      const p = first && placeOf({ board: first.id, hole: end });
      if (p) near = take(usable(p) ? [p] : strip(p), p) ?? near;
    } else if (!end.includes('.')) parts.push(...facts.parts(end).map((p) => p.id));
    else {
      // Of several, the first leg that nothing has been wired to yet.
      const legs = facts.legs(end);
      const leg = legs.find((l) => !facts.isWired(facts.conn.netOf(l.part.pins[l.leg]))) ?? legs[0];
      const p = leg && placeOf(leg.part.pins[leg.leg]);
      if (p) near = take(strip(p), p) ?? near;
    }
  }
  for (const end of at.filter(isRail)) {
    const nets = facts.at(end);
    const rails = boards.flatMap(({ board, spec }) =>
      spec.holes.flatMap((hole) =>
        hole.kind === 'rail' && nets.has(facts.conn.netOf({ board: board.id, hole: hole.name }))
          ? [{ board, spec, hole }]
          : [],
      ),
    );
    take(rails, near ?? middle(boards[0]));
  }
  return { holes, parts };
}

function middle(on: { board: BoardDoc; spec: BoardSpec } | undefined): Place | null {
  const hole = on?.spec.hole('a10') ?? on?.spec.holes[0];
  return on && hole ? { ...on, hole } : null;
}
