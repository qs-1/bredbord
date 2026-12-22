// Dresses the wires on the boards the way a cable harness is dressed, seen from above. A wire is a
// chain of straight runs; each run along the board, or up and down it, gets a lane: one straight line
// it keeps to from end to end. Lanes lie a third of a hole pitch apart, so wires sharing a way touch
// side by side and every third lane is a row of holes. Runs join at corners, and a wire steps from
// its hole to its lane at 45 degrees.
//
// How the lanes are found:
//  1. Each wire's drawn path is cut into runs. One drawn a few degrees off straight may take any lane
//     between its two ends.
//  2. Each run picks the lane that suits it best on its own, clear of parts and other wires' holes.
//  3. Runs that share a way are put in order across it by where they leave it, so wires don't cross
//     inside a bundle, and a bundle turns a corner with its order kept.
//  4. The runs are moved as little as will give each its own lane in that order (see separate.ts),
//     then put on the grid of lanes.
//
// Where there's no room for a lane of its own, a run shares one, and lies on top (see routing.ts).

import { PITCH } from '../engine/breadboard';
import { separate, type Gap, type Item } from './separate';

export interface Point {
  readonly x: number;
  readonly z: number;
}

/** Centre to centre of two wires side by side: a third of a pitch, so lanes line up with the holes. */
export const LANE = PITCH / 3;

/** One wire to dress: its ends with its bends between. */
export interface Drawn {
  readonly path: readonly Point[];
}

/** Something standing on the board that a wire can't lie through, seen from above. */
export interface Block {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Something thin standing in a hole: a part's leg. */
export interface Post extends Point {
  readonly r: number;
}

/** A wire as dressed: its corners, and how round it turns at each (0 at its ends). */
export interface Dressed {
  readonly points: readonly Point[];
  readonly radii: readonly number[];
  /** For each piece between two corners: of two wires crossing, the one whose piece has the more goes over. */
  readonly ranks: readonly number[];
}

/** A run drawn no further off an axis than this is put straight along it. */
const NEAR_AXIS = Math.tan((22 * Math.PI) / 180);
/** One drawn this near to 45 degrees runs at 45 degrees: in a wire with bends, every one that isn't put along an axis. */
const NEAR_DIAGONAL = Math.tan((12 * Math.PI) / 180);
/** A wire with no bends and shorter than this goes straight from hole to hole, whatever its slant. */
const DIRECT = 6.5 * PITCH;
/** A slanted piece no longer than this between two runs is only the way from one to the other. */
const CONNECTOR = 3 * PITCH;
/** A first or last piece no longer than this is the step from the hole to the lane. */
const STUB = 1.3 * PITCH;
/** Pieces along one way whose lines are no further apart than this are one run. */
const MERGE = 2.7 * PITCH;
/** Room between a wire's centre and the side of a part it lies beside. */
const BESIDE = 0.5;
/** A step sideways smaller than this isn't worth a corner: the hole is wide enough to hide it. */
const SLIGHT = 0.2;
/** How far apart, at most, two runs' lines can be for them to end up side by side. */
const REACH = 5 * PITCH;
/** Radius of a wire's centre line at a corner, on the inside of a bundle. Each wire outside it turns a lane wider. */
const TURN = 1.3;
/** The same, for the shallow corners of a step from a hole to a lane. */
const STEP_TURN = 1.5;

/** How much it takes to lay a run on a part, on a part's leg, or on another wire's hole, beside moving a run (1). */
const HOLD = { block: 1e4, leg: 1e3, hole: 3 };
/** Parts and holes further than this from where a run has come to are left out of the working, until it comes nearer. */
const FAR = 2.5 * LANE;
/** How much a run stays put that isn't to be moved. */
const FIXED = 1e6;
/** Times over the lanes are worked out: the first finds which side of legs and holes each run comes to. */
const ROUNDS = 6;
/** And at most this many more when it's gone back to. */
const AGAIN = 3;

/** Which way a run goes: along the board, up and down it, along either diagonal, or some way of its own. */
type Way = 0 | 1 | 2 | 3 | 4;
const Way = { Across: 0, Up: 1, Down45: 2, Up45: 3, Free: 4 } as const;

/** Directions a run is measured along; its line is `v = z·cos − x·sin`, `u` how far along it. */
interface Frame {
  readonly c: number;
  readonly s: number;
}
const D = Math.SQRT1_2;
const FRAMES: readonly Frame[] = [
  { c: 1, s: 0 },
  { c: 0, s: 1 },
  { c: D, s: D },
  { c: D, s: -D },
];
const uOf = (f: Frame, p: Point): number => p.x * f.c + p.z * f.s;
const vOf = (f: Frame, p: Point): number => p.z * f.c - p.x * f.s;
const at = (f: Frame, u: number, v: number): Point => ({ x: u * f.c - v * f.s, z: u * f.s + v * f.c });

interface Run {
  wire: number;
  way: Way;
  frame: Frame;
  /** Whether the wire goes along the frame's direction (1) or against it (-1). */
  head: 1 | -1;
  /** The line as drawn, from the wire's first end to its last. */
  du: number[];
  dv: number[];
  /** Its line can lie anywhere between these with no more steps than it was drawn with. */
  lo: number;
  hi: number;
  /** Where most of it was drawn, and whether it was bent to go there. */
  drawn: number;
  bent: boolean;
  /** The holes it starts and ends at, across its way; null at a bend. */
  start: number | null;
  end: number | null;
  /** Its lane. */
  at: number;
  /** The lane it would have with no other wires about, and how hard it holds to it. */
  want: number;
  weight: number;
  /** It stays put: a short wire straight from hole to hole. */
  fixed: boolean;
  /** How far to either side of its line it reaches: a slanted fixed wire takes up more than a lane. */
  half: number;
  /** How far along its way it reaches. */
  from: number;
  to: number;
  /** Squeezed out by its neighbours: the wire goes from the run before it to the one after. */
  dead: boolean;
}

interface Wire {
  path: Point[];
  runs: Run[];
  /** Its ends and corners, and the run each piece between two of them belongs to (null: a step). */
  points: Point[];
  pieces: (Run | null)[];
}

// ---- cutting a path into runs ----

interface Piece {
  way: Way;
  frame: Frame;
  head: 1 | -1;
  length: number;
  points: Point[];
}

function pieceOf(p: Point, q: Point, bent: boolean): Piece {
  const dx = q.x - p.x;
  const dz = q.z - p.z;
  const ax = Math.abs(dx);
  const az = Math.abs(dz);
  const length = Math.hypot(dx, dz);
  const minor = Math.min(ax, az);
  const major = Math.max(ax, az);
  const points = [p, q];
  if (minor <= major * (bent ? Math.tan(Math.PI / 4 - Math.atan(NEAR_DIAGONAL)) : NEAR_AXIS)) {
    const way = ax >= az ? Way.Across : Way.Up;
    return { way, frame: FRAMES[way], head: (way === Way.Across ? dx : dz) >= 0 ? 1 : -1, length, points };
  }
  if (major - minor <= (major + minor) * NEAR_DIAGONAL) {
    const way = dx * dz > 0 ? Way.Down45 : Way.Up45;
    return { way, frame: FRAMES[way], head: dx >= 0 ? 1 : -1, length, points };
  }
  const flip = dx < 0 ? -1 : 1;
  return { way: Way.Free, frame: { c: (flip * dx) / length, s: (flip * dz) / length }, head: flip, length, points };
}

const onAxis = (p: Piece | undefined): boolean => !!p && p.way <= Way.Up;

/** The line most of a run was drawn along: half its length lies to either side. */
function along(du: readonly number[], dv: readonly number[]): number {
  const parts = du
    .slice(1)
    .map((u, i) => ({ length: Math.abs(u - du[i]), v: (dv[i] + dv[i + 1]) / 2 }))
    .sort((p, q) => p.v - q.v);
  let left = parts.reduce((sum, p) => sum + p.length, 0) / 2;
  for (const p of parts) if ((left -= p.length) <= 0) return p.v;
  return parts[parts.length - 1].v;
}

function runFrom(wire: number, p: Piece, start: Point | null, end: Point | null): Run {
  const du = p.points.map((q) => uOf(p.frame, q));
  const dv = p.points.map((q) => vOf(p.frame, q));
  const s = start && vOf(p.frame, start);
  const e = end && vOf(p.frame, end);
  let lo = Math.min(...dv);
  let hi = Math.max(...dv);
  // A run at a slant keeps to its hole: only runs along the board step aside to a lane.
  const slanted = p.way > Way.Up;
  if (slanted && (s !== null || e !== null)) lo = hi = (s ?? e)!;
  const mid = (lo + hi) / 2;
  return {
    wire,
    way: p.way,
    frame: p.frame,
    head: p.head,
    du,
    dv,
    lo,
    hi,
    drawn: du.length > 2 ? along(du, dv) : mid,
    bent: du.length > 2,
    start: s,
    end: e,
    at: mid,
    want: mid,
    weight: 1,
    fixed: slanted && (s !== null || e !== null),
    half: LANE / 2,
    from: Math.min(...du),
    to: Math.max(...du),
    dead: false,
  };
}

/** Cuts a wire's drawn path into runs. */
function cut(index: number, drawn: Drawn): Wire {
  const path: Point[] = [];
  for (const p of drawn.path) {
    const last = path[path.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 0.05) path.push({ x: p.x, z: p.z });
  }
  const wire: Wire = { path, runs: [], points: path, pieces: [] };
  if (path.length < 2) return wire;
  const a = path[0];
  const b = path[path.length - 1];
  let pieces = path.slice(1).map((q, i) => pieceOf(path[i], q, path.length > 2));

  if (pieces.length === 1) {
    const [p] = pieces;
    const run = runFrom(index, p, a, b);
    if (p.way > Way.Up || (run.hi - run.lo > SLIGHT && p.length < DIRECT)) {
      run.fixed = true;
      run.half = (run.hi - run.lo) / 2 + LANE / 2;
    }
    wire.runs = [run];
    return wire;
  }

  // The first piece out of a hole, or the last one into one, is often only the step to the lane.
  if (pieces.length > 1 && pieces[0].length <= STUB && onAxis(pieces[1]) && pieces[1].length > pieces[0].length)
    pieces.shift();
  let n = pieces.length;
  if (n > 1 && pieces[n - 1].length <= STUB && onAxis(pieces[n - 2]) && pieces[n - 2].length > pieces[n - 1].length)
    pieces.pop();
  // So is a short slanted one between two runs.
  n = pieces.length;
  const kept = pieces.filter((p, i) => {
    if (n === 1) return true;
    if (p.length < 0.5 * PITCH) return false;
    if (onAxis(p) || p.length > CONNECTOR) return true;
    const before = i === 0 || onAxis(pieces[i - 1]);
    const after = i === n - 1 || onAxis(pieces[i + 1]);
    return !(before && after);
  });
  if (kept.length) pieces = kept;

  const joined: Piece[] = [];
  for (const p of pieces) {
    const q = joined[joined.length - 1];
    if (q && q.way === p.way && q.way !== Way.Free && q.head === p.head) {
      const v = [...q.points, ...p.points].map((r) => vOf(q.frame, r));
      if (Math.max(...v) - Math.min(...v) <= MERGE) {
        q.points = [...q.points, ...p.points];
        q.length += p.length;
        continue;
      }
    }
    joined.push({ ...p, points: [...p.points] });
  }
  wire.runs = joined.map((p, i) => runFrom(index, p, i === 0 ? a : null, i === joined.length - 1 ? b : null));
  return wire;
}

// ---- from lanes back to a path ----

const middle = (a: number, b: number): number => (a + b) / 2;

/** Where the wire goes from one run to the next, given their lanes. */
function join(p: Run, q: Run): Point[] {
  const { frame: f } = p;
  const cross = f.c * q.frame.s - f.s * q.frame.c;
  const pu = p.du[p.du.length - 1];
  const pv = p.dv[p.dv.length - 1];
  const bend = at(f, pu, pv);
  const next = at(q.frame, q.du[0], q.dv[0]);
  if (Math.abs(cross) > 0.3) {
    // The corner is where the two lines meet: p's line, at the u that puts it on q's.
    const u = (vOf(q.frame, at(f, 0, p.at)) - q.at) / cross;
    return [at(f, u, p.at)];
  }
  const ub = middle(pu, uOf(f, next));
  if (q.way !== p.way) return [at(f, ub, p.at)];
  const step = q.at - p.at;
  if (p.head !== q.head) return [at(f, ub, p.at), at(f, ub, q.at)];
  if (Math.abs(step) <= SLIGHT) return [];
  // A 45 degree step, moved along by its lane so that steps side by side stay a lane apart.
  const drawn = middle(vOf(f, bend), vOf(f, next));
  const shift = -Math.sign(step) * p.head * (Math.SQRT2 - 1) * (middle(p.at, q.at) - drawn);
  const reach = Math.max(-CONNECTOR, Math.min(CONNECTOR, shift));
  const half = (Math.abs(step) / 2) * p.head;
  return [at(f, ub + reach - half, p.at), at(f, ub + reach + half, q.at)];
}

/** Works out a wire's corners from its runs' lanes, leaving out runs that have been squeezed to nothing. */
function build(w: Wire): void {
  if (!w.runs.length) return;
  const a = w.path[0];
  const b = w.path[w.path.length - 1];
  for (const r of w.runs) r.dead = false;
  for (;;) {
    const runs = w.runs.filter((r) => !r.dead);
    const joints = runs.slice(1).map((r, i) => join(runs[i], r));
    const first = runs[0];
    const last = runs[runs.length - 1];
    // Straight from hole to hole: a short wire, or one that only goes out and comes back.
    if (runs.length === 1 && (first.fixed || first.head * (uOf(first.frame, b) - uOf(first.frame, a)) < LANE)) {
      w.points = [a, b];
      w.pieces = [first];
      extent(first, a, b);
      return;
    }
    // Along each run, from the corner it starts at to the one it ends at (its hole, at the ends).
    const starts = runs.map((r, i) =>
      i ? (joints[i - 1].length ? uOf(r.frame, joints[i - 1][joints[i - 1].length - 1]) : r.du[0]) : uOf(r.frame, a),
    );
    const ends = runs.map((r, i) =>
      i < joints.length ? (joints[i].length ? uOf(r.frame, joints[i][0]) : r.du[r.du.length - 1]) : uOf(r.frame, b),
    );
    let squeezed: Run | null = null;
    let least = 0.05;
    runs.forEach((r, i) => {
      if ((i && !joints[i - 1].length) || (i < joints.length && !joints[i].length)) return;
      const length = r.head * (ends[i] - starts[i]);
      if (length < least) {
        least = length;
        squeezed = r;
      }
    });
    if (squeezed && runs.length > 1) {
      const r = squeezed as Run;
      r.dead = true;
      r.from = Infinity;
      r.to = -Infinity;
      continue;
    }
    // Steps from the holes to the first and last lanes.
    const stepA = first.at - vOf(first.frame, a);
    const stepB = last.at - vOf(last.frame, b);
    const roomA = first.head * (ends[0] - starts[0]);
    const roomB = last.head * (ends[runs.length - 1] - starts[runs.length - 1]);
    let inA = Math.abs(stepA) > SLIGHT ? Math.abs(stepA) : 0;
    let inB = Math.abs(stepB) > SLIGHT ? Math.abs(stepB) : 0;
    const room = runs.length === 1 ? roomA : 0;
    if (runs.length === 1 && inA + inB > room * 0.9) {
      const k = (room * 0.9) / (inA + inB);
      inA *= k;
      inB *= k;
    } else if (runs.length > 1) {
      inA = Math.min(inA, roomA * 0.9);
      inB = Math.min(inB, roomB * 0.9);
    }
    const points: Point[] = [a];
    const pieces: (Run | null)[] = [];
    if (inA) {
      pieces.push(null);
      points.push(at(first.frame, uOf(first.frame, a) + first.head * inA, first.at));
    }
    runs.forEach((r, i) => {
      if (i === joints.length) return;
      joints[i].forEach((p, k) => {
        pieces.push(k ? null : r);
        points.push(p);
      });
    });
    pieces.push(last);
    if (inB) {
      points.push(at(last.frame, uOf(last.frame, b) - last.head * inB, last.at));
      pieces.push(null);
    }
    points.push(b);
    w.points = points;
    w.pieces = pieces;
    runs.forEach((r, i) => {
      r.from = Math.min(starts[i], ends[i]);
      r.to = Math.max(starts[i], ends[i]);
    });
    return;
  }
}

function extent(r: Run, a: Point, b: Point): void {
  const ua = uOf(r.frame, a);
  const ub = uOf(r.frame, b);
  r.from = Math.min(ua, ub);
  r.to = Math.max(ua, ub);
}

// ---- who goes on which side of whom ----

/** Where a run's line was drawn, `u` along it. */
function drawnAt(r: Run, u: number): number {
  const { du, dv, head } = r;
  const n = du.length;
  if (head * (u - du[0]) <= 0) return dv[0];
  for (let i = 1; i < n; i++) {
    if (head * (u - du[i]) <= 0) {
      const l = du[i] - du[i - 1];
      return Math.abs(l) < 1e-9 ? dv[i] : dv[i - 1] + ((dv[i] - dv[i - 1]) * (u - du[i - 1])) / l;
    }
  }
  return dv[n - 1];
}

const sign = (x: number, slack: number): number => (x > slack ? 1 : x < -slack ? -1 : 0);

/**
 * Which side of run `q` run `p` has to lie on so that they don't cross where they part, going along
 * `p`'s way as `heading` says: 1 for the greater `v`, -1 for the less, 0 if it makes no odds. Where
 * both turn the same way together, it's settled by where they part further on.
 */
function sideAhead(p: Run, q: Run, heading: 1 | -1, wires: readonly Wire[], depth = 0): number {
  const next = (r: Run): Run | null => {
    const runs = wires[r.wire].runs;
    return runs[runs.indexOf(r) + (r.head === heading ? 1 : -1)] ?? null;
  };
  const hole = (r: Run): number | null => (r.head === heading ? r.end : r.start);
  const stop = (r: Run): number => (heading > 0 ? r.to : r.from);
  const np = next(p);
  const nq = next(q);
  /** Which way a wire turns off this run's line. */
  const turn = (r: Run, n: Run): number => {
    const out = n.head * (r.head === heading ? 1 : -1);
    const across = (n.frame.s * r.frame.c - n.frame.c * r.frame.s) * out;
    return Math.abs(across) > 0.2 ? Math.sign(across) : sign(middle(n.lo, n.hi) - middle(r.lo, r.hi), 0.1);
  };
  const tp = np ? turn(p, np) : 0;
  const tq = nq ? turn(q, nq) : 0;
  if (np && nq && tp === tq && np.way === nq.way && np.way < Way.Free && depth < 8) {
    const hp = np.head * (p.head === heading ? 1 : -1);
    const hq = nq.head * (q.head === heading ? 1 : -1);
    const near = Math.abs(middle(np.lo, np.hi) - middle(nq.lo, nq.hi)) < REACH;
    if (hp === hq && near && Math.min(np.to, nq.to) - Math.max(np.from, nq.from) > 0.5) {
      const beyond = sideAhead(np, nq, hp as 1 | -1, wires, depth + 1);
      // Left of the way they go stays left round the corner.
      return beyond * hp * heading;
    }
  }
  const gap = heading * (stop(p) - stop(q));
  const vp = hole(p);
  const vq = hole(q);
  if (Math.abs(gap) < 0.6 * PITCH) {
    if (np && nq) return tp !== tq ? Math.sign(tp - tq) : 0;
    if (np) return tp;
    if (nq) return -tq;
    return sign(vp! - vq!, 0.3);
  }
  if (gap < 0) return np ? tp : sign(vp! - drawnAt(q, stop(p)), 0.3);
  return nq ? -tq : -sign(vq! - drawnAt(p, stop(q)), 0.3);
}

/** `low` lies at a lesser `v` than `high`, a lane or more apart. */
interface Order {
  low: Run;
  high: Run;
  sure: number;
}

const overlap = (p: Run, q: Run): number => Math.min(p.to, q.to) - Math.max(p.from, q.from);

/** Puts runs that share a way in order across it, surest first. Leaves out orders that the rest already give. */
function ordered(runs: readonly Run[], wires: readonly Wire[], closeTo: (r: Run) => readonly Keepout[]): Order[] {
  /** Whether a part lies between where two runs would like to be: each stays on its own side of it. */
  const between = (p: Run, q: Run): boolean => {
    const [low, high] = p.want < q.want ? [p, q] : [q, p];
    return [p, q].some((r) =>
      closeTo(r).some((k) => k.kind === 'block' && k.lo > low.want - LANE && k.hi < high.want + LANE),
    );
  };
  const found: Order[] = [];
  const byFrom = [...runs].sort((p, q) => p.from - q.from);
  for (let i = 0; i < byFrom.length; i++) {
    const p = byFrom[i];
    for (let j = i + 1; j < byFrom.length && byFrom[j].from < p.to - 0.3; j++) {
      const q = byFrom[j];
      if (p.fixed && q.fixed) continue;
      if (p.wire === q.wire) {
        // A wire that goes out and comes back lies beside itself.
        if (p.head !== q.head)
          found.push(p.drawn < q.drawn ? { low: p, high: q, sure: 3 } : { low: q, high: p, sure: 3 });
        continue;
      }
      const apart = Math.abs(p.want - q.want);
      const ranges = Math.max(p.lo - q.hi, q.lo - p.hi);
      if (apart > REACH && ranges > REACH) continue;
      let side: number;
      let sure: number;
      if (apart > PITCH * 1.6 && (ranges > 0 || between(p, q))) {
        side = p.want > q.want ? 1 : -1;
        sure = 4;
      } else {
        const [e, l] = p.wire < q.wire ? [p, q] : [q, p];
        // Which side of `l` run `e` belongs on, by where they part at either end. Where the two ends
        // don't agree they cross once whatever is done, and the end `e` runs to settles it.
        const fore = sideAhead(e, l, e.head, wires);
        const back = sideAhead(e, l, -e.head as 1 | -1, wires);
        let s: number;
        if (fore && fore === back) [s, sure] = [fore, 3];
        else if (fore || back) [s, sure] = fore && back ? [fore, 1] : [fore || back, 2];
        else {
          const u = middle(Math.max(e.from, l.from), Math.min(e.to, l.to));
          const d = sign(drawnAt(e, u) - drawnAt(l, u), 0.15);
          [s, sure] = d ? [d, 1.5] : [e.head, 0.5];
        }
        side = e === p ? s : -s;
      }
      found.push(side > 0 ? { low: q, high: p, sure } : { low: p, high: q, sure });
    }
  }
  // Nearest first of those as sure as each other, so that an order the ones between already give is left out.
  const apart = (o: Order): number => Math.abs(o.high.want - o.low.want);
  found.sort((a, b) => b.sure - a.sure || apart(a) - apart(b));
  const n = runs.length;
  const words = (n >> 5) + 1;
  const place = new Map(runs.map((r, i) => [r, i]));
  /** Bit `j` of row `i`: run j is somewhere above run i. */
  const above = new Uint32Array(n * words);
  const isAbove = (i: number, j: number): boolean => ((above[i * words + (j >> 5)] >>> (j & 31)) & 1) === 1;
  const out: Order[] = [];
  for (const o of found) {
    const i = place.get(o.low)!;
    const j = place.get(o.high)!;
    // Given already, or it would make a ring, and the surer ones have it the other way round.
    if (isAbove(i, j) || isAbove(j, i)) continue;
    out.push(o);
    for (let k = 0; k < n; k++) {
      if (k !== i && !isAbove(k, i)) continue;
      if (isAbove(k, j)) continue;
      for (let w = 0; w < words; w++) above[k * words + w] |= above[j * words + w];
      above[k * words + (j >> 5)] |= 1 << (j & 31);
    }
  }
  return out;
}

// ---- parts and holes in the way ----

/** What a run mustn't lie on: `from`..`to` along its way, `lo`..`hi` across it. */
interface Keepout {
  from: number;
  to: number;
  lo: number;
  hi: number;
  /** The wire whose hole it is; -1 for a part. */
  wire: number;
  kind: 'block' | 'leg' | 'hole';
}

function keepouts(way: Way, wires: readonly Wire[], blocks: readonly Block[], posts: readonly Post[]): Keepout[] {
  const f = FRAMES[way];
  const out: Keepout[] = [];
  for (const b of blocks) {
    const [u0, v0, u1, v1] = way === Way.Across ? [b.minX, b.minZ, b.maxX, b.maxZ] : [b.minZ, -b.maxX, b.maxZ, -b.minX];
    out.push({ from: u0, to: u1, lo: v0 - BESIDE, hi: v1 + BESIDE, wire: -1, kind: 'block' });
  }
  for (const p of posts) {
    const u = uOf(f, p);
    const v = vOf(f, p);
    const r = p.r + BESIDE;
    out.push({ from: u - p.r, to: u + p.r, lo: v - r, hi: v + r, wire: -1, kind: 'leg' });
  }
  wires.forEach((w, wire) => {
    if (!w.runs.length) return;
    for (const p of [w.path[0], w.path[w.path.length - 1]]) {
      const u = uOf(f, p);
      const v = vOf(f, p);
      out.push({ from: u - 0.4, to: u + 0.4, lo: v - LANE + 0.02, hi: v + LANE - 0.02, wire, kind: 'hole' });
    }
  });
  return out.sort((a, b) => a.from - b.from);
}

/** The keepouts beside or under a run. */
function near(r: Run, all: readonly Keepout[]): Keepout[] {
  const out: Keepout[] = [];
  for (const k of all) {
    if (k.from > r.to) break;
    if (k.to < r.from || k.wire === r.wire) continue;
    if (k.lo > r.hi + REACH || k.hi < r.lo - REACH) continue;
    out.push(k);
  }
  return out;
}

/** The lane a run would take with no other runs about: fewest steps, clear of parts and holes. */
function choose(r: Run, blocked: readonly Keepout[]): void {
  const holes = [r.start, r.end].filter((v) => v !== null);
  const { drawn } = r;
  const bases = [...new Set([...holes, ...(holes.length ? [] : [drawn])])];
  let best = Infinity;
  r.want = drawn;
  for (const base of bases) {
    const from = Math.floor((r.lo - 4 * LANE - base) / LANE);
    const to = Math.ceil((r.hi + 4 * LANE - base) / LANE);
    for (let k = from; k <= to; k++) {
      const v = base + k * LANE;
      let cost = 1.2 * Math.max(0, r.lo - v, v - r.hi) + (r.bent ? 0.8 : 0.02) * Math.abs(v - drawn);
      for (const h of holes) if (Math.abs(v - h) > SLIGHT) cost += 0.6 + 0.05 * Math.abs(v - h);
      for (const b of blocked) if (v > b.lo && v < b.hi) cost += b.kind === 'block' ? 40 : b.kind === 'leg' ? 8 : 3;
      if (cost < best - 1e-9) {
        best = cost;
        r.want = v;
      }
    }
  }
  r.at = r.want;
  r.weight = holes.length === 2 ? (r.hi - r.lo < SLIGHT ? 1 : 0.4) : holes.length ? 0.5 : 0.12;
}

// ---- moving runs apart ----

/** Between what a run has come to lie: parts it must stay off, and those and holes it does better to. */
interface Room {
  floor: number;
  roof: number;
  wallBelow: number;
  wallAbove: number;
}

/** The first lane at or above `v`, and at or below it, of the grid that has one at `g`. */
const up = (g: number, v: number): number => g + Math.ceil((v - 0.06 - g) / LANE) * LANE;
const down = (g: number, v: number): number => g + Math.floor((v + 0.06 - g) / LANE) * LANE;

/** The grid of lanes each run is to lie on: that of the hole it goes in. */
function gridOf(runs: readonly Run[]): (r: Run) => number {
  // The grid of a run in no hole is the one most holes about it lie on.
  const part = (v: number): number => (((v / LANE) % 1) + 1) % 1;
  const bins = new Float64Array(20);
  for (const r of runs) for (const h of [r.start, r.end]) if (h !== null) bins[Math.floor(part(h) * 20) % 20]++;
  const common = (bins.indexOf(Math.max(...bins)) + 0.5) / 20;
  let base = common;
  let off = Infinity;
  for (const r of runs)
    for (const h of [r.start, r.end]) {
      if (h === null) continue;
      const d = Math.abs(part(h) - common);
      if (d < off) {
        off = d;
        base = part(h);
      }
    }
  return (r) => {
    const holes = [r.start, r.end].filter((v) => v !== null);
    if (!holes.length) return base * LANE;
    return holes.reduce((p, q) => (Math.abs(q - r.want) < Math.abs(p - r.want) ? q : p));
  };
}

/** Puts solved runs on the grid of lanes, keeping their order and staying off parts. */
function snap(
  runs: readonly Run[],
  orders: readonly Order[],
  room: ReadonlyMap<Run, Room>,
  grid: (r: Run) => number,
): void {
  const below = new Map<Run, Order[]>();
  const above = new Map<Run, Order[]>();
  for (const o of orders) {
    if (overlap(o.low, o.high) <= 0.3) continue;
    (below.get(o.high) ?? below.set(o.high, []).get(o.high)!).push(o);
    (above.get(o.low) ?? above.set(o.low, []).get(o.low)!).push(o);
  }
  const gap = (o: Order): number => o.low.half + o.high.half;
  // From the lowest up, each after all it lies above.
  const waiting = new Map<Run, number>();
  for (const r of runs) waiting.set(r, below.get(r)?.length ?? 0);
  const ready = runs.filter((r) => !waiting.get(r));
  const list: Run[] = [];
  while (list.length < runs.length) {
    // A ring (there are hardly any) is broken at the lowest of it.
    if (!ready.length) {
      const r = runs.filter((q) => waiting.get(q)! > 0).reduce((p, q) => (q.at < p.at ? q : p));
      waiting.set(r, 0);
      ready.push(r);
    }
    const r = ready.pop()!;
    list.push(r);
    for (const o of above.get(r) ?? []) {
      const left = waiting.get(o.high)! - 1;
      waiting.set(o.high, left);
      if (left === 0) ready.push(o.high);
    }
  }
  for (const r of list) {
    if (r.fixed) continue;
    const g = grid(r);
    const { floor, roof } = room.get(r) ?? { floor: -Infinity, roof: Infinity };
    let v = g + Math.round((r.at - g) / LANE) * LANE;
    if (v > roof + 0.06) v = down(g, roof);
    if (v < floor - 0.06) v = up(g, floor);
    for (const o of below.get(r) ?? []) if (v < o.low.at + gap(o) - 0.06) v = up(g, o.low.at + gap(o));
    r.at = v;
  }
  for (const r of list.reverse()) {
    if (r.fixed) continue;
    const g = grid(r);
    for (const o of above.get(r) ?? []) if (r.at > o.high.at - gap(o) + 0.06) r.at = down(g, o.high.at - gap(o));
    // With no room left it shares a lane rather than lie on a part.
    const { wallBelow, wallAbove } = room.get(r) ?? { wallBelow: -Infinity, wallAbove: Infinity };
    if (r.at > wallAbove + 0.06) r.at = down(g, wallAbove);
    if (r.at < wallBelow - 0.06) r.at = up(g, wallBelow);
  }
}

/** Works out where runs go a group at a time: runs that nothing joins have no say in each other's lanes. */
function apart(items: readonly Item[], gaps: readonly Gap[]): Float64Array {
  const root = Int32Array.from(items, (_, i) => i);
  const find = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  for (const g of gaps) root[find(g.low)] = find(g.high);
  const groups = new Map<number, { items: number[]; gaps: Gap[] }>();
  const local = new Int32Array(items.length);
  items.forEach((_, i) => {
    const r = find(i);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = { items: [], gaps: [] }));
    local[i] = g.items.push(i) - 1;
  });
  for (const g of gaps) groups.get(find(g.low))!.gaps.push({ low: local[g.low], high: local[g.high], gap: g.gap });
  const out = Float64Array.from(items, (v) => v.want);
  for (const g of groups.values()) {
    if (!g.gaps.length) continue;
    const at = separate(
      g.items.map((i) => items[i]),
      g.gaps,
    );
    g.items.forEach((i, k) => (out[i] = at[k]));
  }
  return out;
}

/**
 * Where runs that go in no hole, and so can lie anywhere, would lie right beside a neighbour that
 * shares their way: wires drawn near each other close up into a bundle.
 */
function partners(orders: readonly Order[], solved: ReadonlyMap<Run, number>): Map<Run, number> {
  const best = new Map<Run, number>();
  const out = new Map<Run, number>();
  const free = (r: Run): boolean => r.start === null && r.end === null && !r.fixed;
  for (const { low, high } of orders) {
    if (overlap(low, high) < 0.4 * Math.min(low.to - low.from, high.to - high.from)) continue;
    const off = (solved.get(high) ?? high.at) - (solved.get(low) ?? low.at);
    if (off > 1.6 * PITCH) continue;
    // Of two that could both move, the later one goes to the earlier.
    const mover = !free(low) ? high : !free(high) ? low : low.wire > high.wire ? low : high;
    if (!free(mover) || off >= (best.get(mover) ?? Infinity)) continue;
    best.set(mover, off);
    const gap = low.half + high.half;
    out.set(mover, mover === low ? (solved.get(high) ?? high.at) - gap : (solved.get(low) ?? low.at) + gap);
  }
  return out;
}

/**
 * Gives the runs going one way their lanes, and builds their wires again on them. Called again once
 * the runs going other ways have moved, it goes on from where it had got to.
 */
function lanes(
  way: Way,
  wires: readonly Wire[],
  runs: Run[],
  blocks: readonly Block[],
  posts: readonly Post[],
): () => void {
  const axis = way <= Way.Up;
  const all = axis ? keepouts(way, wires, blocks, posts) : [];
  /** What's beside each run, looked up again when it comes to reach elsewhere. */
  const close = new Map<Run, { from: number; to: number; list: Keepout[] }>();
  const closeTo = (r: Run): Keepout[] => {
    let c = close.get(r);
    if (!c || c.from !== r.from || c.to !== r.to)
      close.set(r, (c = { from: r.from, to: r.to, list: axis ? near(r, all) : [] }));
    return c.list;
  };
  const pick = (): void => {
    for (const r of runs) {
      if (r.fixed) continue;
      if (axis) choose(r, closeTo(r));
      else r.weight = 0.3;
    }
  };
  pick();
  // A short wire straight from hole to hole stays straight if its line is clear, and the rest go round it.
  const straight: Run[] = [];
  for (const r of runs) {
    if (r.fixed || r.start === null || r.end === null || Math.abs(r.start - r.end) > SLIGHT) continue;
    const length = r.to - r.from;
    if (length > DIRECT) continue;
    const v = r.start;
    const clear =
      !closeTo(r).some((k) => v > k.lo && v < k.hi) &&
      !straight.some((q) => overlap(q, r) > 0.3 && Math.abs(q.at - v) < LANE - 0.05);
    if (!clear && length > 1.5 * PITCH) continue;
    r.at = r.want = v;
    r.fixed = true;
    straight.push(r);
  }
  const gridAt = new Map<Run, number>();
  const gridFor = gridOf(runs);
  for (const r of runs) gridAt.set(r, gridFor(r));
  const grid = (r: Run): number => gridAt.get(r)!;
  const solved = new Map<Run, number>();
  /** Which side of each leg and hole each run has been given: above (true) or below. */
  const sides = new Map<Run, Map<Keepout, boolean>>();
  for (const r of runs) sides.set(r, new Map());
  const turned = new Map<Run, Set<Keepout>>();
  const spans = new Float64Array(2 * runs.length).fill(NaN);
  let orders: Order[] = [];
  const wiresHere = [...new Set(runs.map((r) => r.wire))].map((w) => wires[w]);
  const place = new Map(runs.map((r, i) => [r, i]));
  let round = 0;
  return () => {
    if (round) pick();
    const last = round + (round ? AGAIN : ROUNDS);
    const least = round ? round : 2;
    let settled = false;
    for (; round < last && !settled; round++) {
      settled = round >= least;
      // Their order only changes when runs come to reach further along or less far.
      const still = (v: number, was: number): boolean => v === was || Math.abs(v - was) < 1;
      if (runs.some((r, i) => !still(r.from, spans[2 * i]) || !still(r.to, spans[2 * i + 1]))) {
        runs.forEach((r, i) => spans.set([r.from, r.to], 2 * i));
        orders = ordered(runs, wires, closeTo);
      }
      const beside = round ? partners(orders, solved) : null;
      const room = new Map<Run, Room>();
      const items: Item[] = runs.map((r) => ({ want: r.want, weight: r.fixed ? FIXED : r.weight }));
      const gaps: Gap[] = orders.map((o) => ({
        low: place.get(o.low)!,
        high: place.get(o.high)!,
        gap: o.low.half + o.high.half,
      }));
      runs.forEach((r, i) => {
        if (r.fixed || !axis) return;
        const list = closeTo(r);
        const g = grid(r);
        // It lies up against its neighbour in a bundle rather than a little way off.
        const by = beside?.get(r);
        if (by !== undefined && !list.some((k) => by > k.lo && by < k.hi)) items[i].want = by;
        // Pushed past a leg or a hole by its neighbours, it stays on the side it came to.
        const came = solved.get(r) ?? r.want;
        const side = sides.get(r)!;
        const q: Room = { floor: -Infinity, roof: Infinity, wallBelow: -Infinity, wallAbove: Infinity };
        const [low, high] = [
          { block: -Infinity, leg: -Infinity, hole: -Infinity },
          { block: Infinity, leg: Infinity, hole: Infinity },
        ];
        for (const k of list) {
          if (!round && k.kind !== 'block') continue;
          const clear = r.want >= k.hi - 1e-6 || r.want <= k.lo + 1e-6;
          // Nothing for it but to cross a part it was drawn over from end to end.
          if (k.kind === 'block' && !clear) continue;
          let over: boolean;
          if (k.kind === 'block') over = r.want >= (k.lo + k.hi) / 2;
          else {
            const last = side.get(k);
            over = last ?? came >= (k.lo + k.hi) / 2;
            // Pressed back onto it, there's no room for it on that side: it goes to the other, once.
            if (last !== undefined && !turned.get(r)?.has(k) && (last ? came < k.hi - 0.3 : came > k.lo + 0.3)) {
              over = !last;
              (turned.get(r) ?? turned.set(r, new Set()).get(r)!).add(k);
              settled = false;
            }
            side.set(k, over);
          }
          if (over) low[k.kind] = Math.max(low[k.kind], up(g, k.hi));
          else high[k.kind] = Math.min(high[k.kind], down(g, k.lo));
        }
        // Only those near enough for it to come up against, and no lesser one behind a greater.
        let [floor, roof] = [came - FAR, came + FAR];
        for (const kind of ['block', 'leg', 'hole'] as const) {
          if (low[kind] > floor) {
            gaps.push({ low: items.length, high: i, gap: 0 });
            items.push({ want: (floor = low[kind]), weight: HOLD[kind] });
          }
          if (high[kind] < roof) {
            gaps.push({ low: i, high: items.length, gap: 0 });
            items.push({ want: (roof = high[kind]), weight: HOLD[kind] });
          }
        }
        q.wallBelow = Math.max(low.block, low.leg);
        q.wallAbove = Math.min(high.block, high.leg);
        q.floor = Math.max(q.wallBelow, low.hole);
        q.roof = Math.min(q.wallAbove, high.hole);
        room.set(r, q);
      });
      const at = apart(items, gaps);
      runs.forEach((r, i) => {
        if (r.fixed) return;
        if (Math.abs(at[i] - (solved.get(r) ?? r.want)) > FAR / 2) settled = false;
        r.at = at[i];
        solved.set(r, r.at);
        // What it came to lie clear of it stays clear of on the grid, if there's room.
        const q = room.get(r);
        if (q && r.at < q.floor - 0.05) q.floor = q.wallBelow;
        if (q && r.at > q.roof + 0.05) q.roof = q.wallAbove;
      });
      if (axis) snap(runs, orders, room, grid);
      for (const w of wiresHere) build(w);
    }
  };
}

// ---- corners ----

/**
 * How round each wire turns at each corner. In a bundle turning together, the innermost wire turns
 * tightest and each one outside it a lane wider, so they stay side by side round the corner.
 */
function radiiOf(wires: readonly Wire[]): number[][] {
  interface Corner {
    x: number;
    z: number;
    /** Towards the inside of the turn. */
    ix: number;
    iz: number;
    p: Run;
    q: Run;
    r: number;
  }
  const buckets = new Map<string, Corner[]>();
  const corners: (Corner | null)[][] = wires.map((w) =>
    w.points.map((c, i) => {
      if (i === 0 || i === w.points.length - 1) return null;
      const p = w.pieces[i - 1];
      const q = w.pieces[i];
      if (!p || !q || p.way > Way.Up45 || q.way > Way.Up45) return null;
      const a = w.points[i - 1];
      const b = w.points[i + 1];
      const la = Math.hypot(a.x - c.x, a.z - c.z) || 1;
      const lb = Math.hypot(b.x - c.x, b.z - c.z) || 1;
      const ix = (a.x - c.x) / la + (b.x - c.x) / lb;
      const iz = (a.z - c.z) / la + (b.z - c.z) / lb;
      const corner: Corner = { x: c.x, z: c.z, ix, iz, p, q, r: TURN };
      const key = `${Math.min(p.way, q.way)}${Math.max(p.way, q.way)}${ix > 0 ? '+' : '-'}${iz > 0 ? '+' : '-'}`;
      const list = buckets.get(key);
      if (list) list.push(corner);
      else buckets.set(key, [corner]);
      return corner;
    }),
  );
  for (const list of buckets.values()) {
    // From the inside out.
    const depth = (c: Corner): number => c.x * c.ix + c.z * c.iz;
    list.sort((a, b) => depth(b) - depth(a));
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      for (let j = i - 1; j >= 0; j--) {
        const d = list[j];
        const dx = d.x - c.x;
        const dz = d.z - c.z;
        if (Math.abs(dx) > 3 * LANE || Math.abs(dz) > 3 * LANE) continue;
        const l = Math.hypot(c.ix, c.iz) || 1;
        // How far apart the two wires run, from how far apart their corners are towards the inside.
        const inward = (dx * c.ix + dz * c.iz) / l;
        const aside = Math.abs(dx * c.iz - dz * c.ix) / l;
        const between = inward * Math.sqrt(Math.max(0, 1 - (l * l) / 4));
        if (between > 0.8 * LANE && between < 1.45 * LANE && aside < 0.5 * LANE) c.r = Math.max(c.r, d.r + between);
      }
    }
  }
  return wires.map((w, k) =>
    w.points.map((_, i) => {
      if (i === 0 || i === w.points.length - 1) return 0;
      return corners[k][i]?.r ?? STEP_TURN;
    }),
  );
}

/**
 * Which pieces go over which. As on a circuit board with two sides, wires up and down the board all go
 * over the ones along it, so a bundle crossing others stays flat and level as one. The step from a
 * lane to a hole goes over the other lanes of its bundle.
 */
function ranksOf(w: Wire): number[] {
  const rank = (r: Run): number => (r.way === Way.Across ? 1 : r.way === Way.Up ? 3 : 2.5);
  return w.pieces.map((r, i) => {
    if (r) return rank(r);
    const by = w.pieces[i - 1] ?? w.pieces[i + 1];
    return by ? rank(by) + (by.way > Way.Up ? 0 : 1) : 2.5;
  });
}

/** Dresses wires given in the order they were put down. Null for one with no length. */
export function dress(drawn: readonly Drawn[], blocks: readonly Block[], posts: readonly Post[]): (Dressed | null)[] {
  const wires = drawn.map((d, i) => cut(i, d));
  for (const w of wires) build(w);
  const byWay: Run[][] = [[], [], [], []];
  for (const w of wires) for (const r of w.runs) if (r.way < Way.Free) byWay[r.way].push(r);
  // Along the boards first, then up and down them, and then along them again, now that it's known how
  // far each of those runs reaches.
  const [across, up, down45, up45] = byWay.map((runs, way) =>
    runs.length ? lanes(way as Way, wires, runs, blocks, posts) : () => {},
  );
  for (const go of [across, up, down45, up45, across]) go();
  const radii = radiiOf(wires);
  return wires.map((w, i) => (w.runs.length ? { points: w.points, radii: radii[i], ranks: ranksOf(w) } : null));
}
