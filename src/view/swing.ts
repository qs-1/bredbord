// How a lead gets from where it ran to where it runs now, as the instrument it's clipped to tips over between 2D and 3D
// (see pose.ts). Any of it that runs as it did, from either end, keeps still.

import * as THREE from 'three';

type V = THREE.Vector3;

/** Nearer than this, mm, the two ways a lead runs are the same there; looked at every so many mm. */
const SAME = 0.25;
const LOOK = 2;
/** How much of a lead goes with the post it's on where that isn't on the straight way between its two places, mm. */
const REACH = 70;
/** What bends is cut into at least this many pieces, so it bends in a curve; none need be shorter than this, mm. */
const PIECES = 28;
const PIECE = 1.5;

interface Line {
  readonly points: readonly V[];
  /** How far along it each point is. */
  readonly far: readonly number[];
  readonly length: number;
}

function lineOf(points: readonly V[]): Line {
  const far = [0];
  for (let i = 1; i < points.length; i++) far.push(far[i - 1] + points[i].distanceTo(points[i - 1]));
  return { points, far, length: far[far.length - 1] };
}

function pointAt({ points, far, length }: Line, s: number): V {
  if (s <= 0) return points[0].clone();
  if (s >= length) return points[points.length - 1].clone();
  let i = 1;
  while (far[i] < s) i++;
  return points[i - 1].clone().lerp(points[i], (s - far[i - 1]) / (far[i] - far[i - 1] || 1));
}

/** How far the two lines run together from their first point, or from their last. */
function together(a: Line, b: Line, fromEnd: boolean): number {
  const at = (l: Line, s: number): V => pointAt(l, fromEnd ? l.length - s : s);
  const most = Math.min(a.length, b.length);
  let s = 0;
  while (s <= most && at(a, s).distanceTo(at(b, s)) < SAME) s += LOOK;
  return Math.max(0, Math.min(most, s) - LOOK);
}

export class Swing {
  private readonly from: V[] = [];
  private readonly to: V[] = [];
  /** How much each point goes with the post at the first end, and at the last. */
  private readonly first: number[] = [];
  private readonly last: number[] = [];

  constructor(from: readonly V[], to: readonly V[]) {
    const [a, b] = [lineOf(from), lineOf(to)];
    const start = together(a, b, false);
    const end = Math.min(together(a, b, true), Math.min(a.length, b.length) - start);
    // A place along either line as one number: 0 to 1 where they start out together, 1 to 2 where they part, 2 to 3
    // where they end together. Whatever has the same number on both turns into the other.
    const number = (l: Line, s: number): number => {
      const parted = l.length - end;
      if (s < start) return s / start;
      if (s <= parted) return 1 + (parted > start ? (s - start) / (parted - start) : 0);
      return 2 + (s - parted) / end;
    };
    const place = (l: Line, n: number): number => {
      const parted = l.length - end;
      if (n < 1) return n * start;
      return n <= 2 ? start + (n - 1) * (parted - start) : parted + (n - 2) * end;
    };
    const stops = [...a.far.map((s) => number(a, s)), ...b.far.map((s) => number(b, s))];
    for (let i = 0; i <= PIECES; i++) stops.push(1 + i / PIECES);
    if (!start) stops.push(1);
    stops.sort((p, q) => p - q);
    const near = (s: number): number => Math.max(0, 1 - s / REACH) ** 2;
    let [before, then] = [-Infinity, -Infinity];
    stops.forEach((n, i) => {
      const [s, t] = [place(a, n), place(b, n)];
      // Where the two part and where they meet again are always among them: what's beyond keeps still.
      const kept = n === 1 || n === 2 || i === stops.length - 1;
      if (kept ? s === before && t === then : s - before < PIECE && t - then < PIECE) return;
      [before, then] = [s, t];
      this.from.push(pointAt(a, s));
      this.to.push(pointAt(b, t));
      this.first.push(near((s + t) / 2));
      this.last.push(near((a.length - s + b.length - t) / 2));
    });
  }

  /** Where it runs `k` of the way there (0 to 1), with its ends on their posts: null for one that isn't on any. */
  at(k: number, first: V | null, last: V | null): V[] {
    const line = this.from.map((p, i) => p.clone().lerp(this.to[i], k));
    // A post goes round with its instrument while the line goes straight across: the end of the lead goes with the post.
    const off = (post: V | null, i: number): V | null => post && post.clone().sub(line[i]);
    const [atFirst, atLast] = [off(first, 0), off(last, line.length - 1)];
    line.forEach((p, i) => {
      if (atFirst && this.first[i]) p.addScaledVector(atFirst, this.first[i]);
      if (atLast && this.last[i]) p.addScaledVector(atLast, this.last[i]);
    });
    return line;
  }
}
