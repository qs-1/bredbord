// Where the leads to the bench instruments run. They're flexible: one comes straight out of its post, drops to
// the desk, goes round whatever instruments are in the way, climbs onto the board and comes down into its hole
// from above, over the jumpers there and over the leads put down before it. Wires on the board are in routing.ts.
// A wire to an Uno on the desk is one as well, with its end in one of its sockets, which are higher than a board's holes.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../engine/breadboard';
import { UNO_HEIGHT } from '../engine/uno';
import { planOf, STACK, WIRE_RADIUS, type Obstacle, type Plan, type Route } from './routing';

type V = THREE.Vector3;
/** `bend`: how wide a lead bends there, if not the usual. */
type Spot = { readonly x: number; readonly z: number; readonly bend?: number };

/** Out in front of a post: no nearer to it than `least`, whatever is there. */
type Out = Spot & { readonly least: number };

/** An area seen from above. */
export interface Area {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Height of a lead's centre where it lies on the desk, and where it hangs over a board, clear of small parts. */
const ON_DESK = WIRE_RADIUS + 0.05;
const OVER_BOARD = H + 4.3;
/** How far a lead comes straight out of its post before it turns, mm, and the least where there's no room for that. */
const OUT = 16;
const OUT_LEAST = 4;
/** How far apart two leads on one post are by then, and how far from the post they're still on it together. */
const APART = 6;
const TOGETHER = 7;
/** Room it leaves going round an instrument, and between it and the next one round the same corner. */
const ROOM = 9;
const LANES = 2.4;
/** How wide it bends by itself, and where it was given a bend, which it stays near. */
const ROUND = 26;
/** The same just past the edge of the face its post is on: tighter, so it's still going straight down off that. */
const ROUND_FACE = 20;
const ROUND_BEND = 7;
/**
 * How stiff a lead is for its weight, mm³: from 20 mm up it comes down to the desk in 45, and it's that which makes a
 * lead of it, hanging in one curve wherever nothing holds it up.
 */
const STIFF = 2850;
/** How far apart along it its height is worked out, mm. Between those it's a smooth curve. */
const GRID = 2.8;
/** The steepest it climbs right after its post, for what stands beside it, and how far it takes to turn upwards, mm. */
const STEEPEST = 4;
const TURN_UP = 3;
/** Where it turns down into a hole: how high over it, how far from the hole that starts, and how low it ends. */
const OVER_HOLE = 7.7;
const TURN_DOWN = 8;
const IN_HOLE = 1.4;
/** The steepest that two leads crossing are, for how far apart they have to be. */
const SLOPE = 0.75;
/** How far above another wire it goes: more than on the board, as either may be climbing where they cross. */
const OVER = STACK * Math.hypot(1, SLOPE);
/** Nearer than this, centre to centre, two wires touch. */
const TOUCH = 2 * WIRE_RADIUS - 0.06;
/** What stands on the desk and is taller than this, mm, is gone round; anything lower, over. */
const WALL = H + 10;

/** An end on a bench instrument's binding post rather than in a hole: posts stand well above those. */
export const onPost = (p: V): boolean => p.y > UNO_HEIGHT + 1;
/** Whether a wire runs to a bench instrument or an Uno, so it's drawn as a flexible lead. */
export const isLead = (a: V, b: V): boolean => Math.max(a.y, b.y) > H + 1;
/** How high the hole is that an end goes into: a breadboard's, or an Uno's socket. */
export const holeTop = (p: V): number => (p.y > H + 1 ? p.y : H);

export interface LeadInput {
  /** Its ends with its bends between. */
  readonly path: readonly V[];
  /** It stops in the air at its last point (still being drawn). */
  readonly open?: boolean;
}

/** What leads have to get past: solid things, the boards, and the wires already lying there. */
export interface Desk {
  readonly obstacles: readonly Obstacle[];
  readonly boards: readonly Area[];
  readonly jumpers: readonly Route[];
}

// ---- seen from above ----

/** Instruments' cases as areas to go round. One in slices (a meter lying at an angle) is put together again. */
function wallsOf(obstacles: readonly Obstacle[]): Area[] {
  const walls: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
  for (const { minX, maxX, minZ, maxZ, bottom, top } of obstacles) {
    if (bottom > H - 2 || top < WALL) continue;
    const last = walls.find(
      (w) =>
        Math.abs(w.minX - minX) < 0.1 && Math.abs(w.maxX - maxX) < 0.1 && minZ <= w.maxZ + 0.1 && maxZ >= w.minZ - 0.1,
    );
    if (last) [last.minZ, last.maxZ] = [Math.min(last.minZ, minZ), Math.max(last.maxZ, maxZ)];
    else walls.push({ minX, maxX, minZ, maxZ });
  }
  return walls;
}

const outside = (p: Spot, a: Area): number =>
  Math.hypot(Math.max(a.minX - p.x, 0, p.x - a.maxX), Math.max(a.minZ - p.z, 0, p.z - a.maxZ));

/** How far an area can grow, the same on all sides, before a spot is in it. */
const clearOf = (p: Spot, a: Area): number => Math.max(a.minX - p.x, p.x - a.maxX, a.minZ - p.z, p.z - a.maxZ, 0);

/** Whether the straight line from p to q goes through an area with `room` round it. */
function through(p: Spot, q: Spot, a: Area, room: number): boolean {
  let [from, to] = [0, 1];
  for (let side = 0; side < 2; side++) {
    const o = side ? p.z : p.x;
    const d = (side ? q.z : q.x) - o;
    const low = (side ? a.minZ : a.minX) - room;
    const high = (side ? a.maxZ : a.maxX) + room;
    if (Math.abs(d) < 1e-9) {
      if (o <= low + 1e-6 || o >= high - 1e-6) return false;
      continue;
    }
    from = Math.max(from, Math.min((low - o) / d, (high - o) / d));
    to = Math.min(to, Math.max((low - o) / d, (high - o) / d));
  }
  return to - from > 1e-6;
}

/** A corner a lead turns at to get round an instrument: which one, and which way out from the instrument it is. */
interface Corner extends Spot {
  readonly id: string;
  readonly out: Spot;
}

/** The shortest way from p to q round the walls: the corners it turns at, or none if there's no way or no need. */
function wayRound(p: Spot, q: Spot, walls: readonly Area[]): Corner[] {
  // One with an end of this right beside it has that much less room, and one with an end inside it can't be gone round.
  const near = walls
    .map((a, k) => ({ a, k, room: Math.min(ROOM, clearOf(p, a) - 0.5, clearOf(q, a) - 0.5) }))
    .filter((w) => w.room > 0);
  const clear = (s: Spot, t: Spot, less = 0): boolean =>
    !near.some(({ a, room }) => through(s, t, a, Math.max(room - less, 0.5)));
  if (clear(p, q)) return [];
  const corners: Corner[] = near.flatMap(({ a, k, room }) =>
    [
      [a.minX - room, a.minZ - room, -1, -1],
      [a.maxX + room, a.minZ - room, 1, -1],
      [a.maxX + room, a.maxZ + room, 1, 1],
      [a.minX - room, a.maxZ + room, -1, 1],
    ].map(([x, z, ox, oz], c) => ({
      x,
      z,
      // Not so wide that it cuts the corner off.
      bend: Math.min(ROUND, room * 2.6),
      id: `${k}.${c}`,
      out: { x: ox, z: oz },
    })),
  );
  const spots: Spot[] = [p, ...corners, q];
  const end = spots.length - 1;
  const best = spots.map((_, i) => (i ? Infinity : 0));
  const before = spots.map(() => -1);
  const todo = new Set(spots.keys());
  while (todo.size) {
    let i = -1;
    for (const k of todo) if (i < 0 || best[k] < best[i]) i = k;
    if (i === end || best[i] === Infinity) break;
    todo.delete(i);
    for (const j of todo) {
      const far = best[i] + Math.hypot(spots[j].x - spots[i].x, spots[j].z - spots[i].z);
      if (far < best[j] && clear(spots[i], spots[j])) [best[j], before[j]] = [far, i];
    }
  }
  const way: Corner[] = [];
  for (let i = before[end]; i > 0; i = before[i]) way.unshift(corners[i - 1]);
  // A corner it would only turn at for the sake of a millimetre or two is one bend too many.
  return way.filter((_, i) => !clear(way[i - 1] ?? p, way[i + 1] ?? q, 2.5));
}

/**
 * Where a lead that goes on to `to` has come straight out of its post. On the face of an instrument that's lying down
 * (see pose.ts), that's past the bottom edge, so it hangs down off the face and isn't laid across the screen. Not as
 * far where it would come up against another instrument, or go past what it's on its way to and have to turn back.
 */
function outOf(p: V, to: Spot, walls: readonly Area[]): Out {
  const on = walls.find((a) => outside(p, a) === 0);
  const edge = on ? on.maxZ : p.z;
  let z = Math.max(p.z + OUT, on ? edge + ROOM : -Infinity);
  for (const a of walls)
    if (a !== on && a.minZ >= edge && a.minX < p.x + ROOM && a.maxX > p.x - ROOM) z = Math.min(z, (edge + a.minZ) / 2);
  z = Math.min(z, Math.max(edge, p.z) + 0.6 * Math.hypot(to.x - p.x, to.z - p.z));
  const least = edge + OUT_LEAST;
  return { x: p.x, z: Math.max(z, least), least, bend: on ? ROUND_FACE : ROUND };
}

/**
 * Keeps a lead between two posts off those already laid between two others, where it would run along on top of one: a
 * bit nearer to its posts if it's inside of that one, or else further out.
 */
function sideBySide([p, q]: [Out, Out], others: readonly (readonly [Spot, Spot])[]): [Out, Out] {
  const [left, right] = p.x < q.x ? [p, q] : [q, p];
  const on = (a: Spot, b: Spot, x: number): number => a.z + ((b.z - a.z) * (x - a.x)) / (b.x - a.x || 1);
  const moved = (by: number): [Out, Out] => [
    { ...p, z: Math.max(p.least, p.z + by) },
    { ...q, z: Math.max(q.least, q.z + by) },
  ];
  let by = 0;
  for (let tries = 0; tries < 6; tries++) {
    const hit = others.find(([a, b]) => {
      const [from, to] = [Math.max(left.x, Math.min(a.x, b.x)), Math.min(right.x, Math.max(a.x, b.x))];
      return to > from && [from, to].some((x) => Math.abs(on(left, right, x) + by - on(a, b, x)) < LANES - 0.1);
    });
    if (!hit) break;
    const [a, b] = hit;
    const inside = left.x >= Math.min(a.x, b.x) && right.x <= Math.max(a.x, b.x);
    by += (by || (inside ? -1 : 1)) < 0 ? -LANES : LANES;
  }
  return moved(by);
}

/** The path with its corners bent as wide as there's room for, as points close together. */
function rounded(path: readonly Spot[]): Spot[] {
  const n = path.length;
  const long = path.slice(1).map((p, i) => Math.hypot(p.x - path[i].x, p.z - path[i].z));
  const turns = path.map((p, k) => {
    if (k === 0 || k === n - 1) return 0;
    const [a, c] = [path[k - 1], path[k + 1]];
    return Math.abs(
      Math.atan2(
        (p.x - a.x) * (c.z - p.z) - (p.z - a.z) * (c.x - p.x),
        (p.x - a.x) * (c.x - p.x) + (p.z - a.z) * (c.z - p.z),
      ),
    );
  });
  // How far before and after each corner its bend starts and ends. Where two bends want more than there is between
  // them, each gives up as much of its own.
  const trim = path.map((p, k) => (p.bend ?? ROUND) * Math.tan(Math.min(turns[k], 2.4) / 2));
  const fit = trim.map((t, k) => {
    let share = 1;
    if (k > 0) share = Math.min(share, long[k - 1] / Math.max(trim[k - 1] + t, 1e-9));
    if (k < n - 1) share = Math.min(share, long[k] / Math.max(t + trim[k + 1], 1e-9));
    return t * share;
  });
  const out: Spot[] = [path[0]];
  for (let k = 1; k < n - 1; k++) {
    const [a, b, c] = [path[k - 1], path[k], path[k + 1]];
    if (fit[k] < 0.05) {
      out.push(b);
      continue;
    }
    const s = { x: b.x + ((a.x - b.x) * fit[k]) / long[k - 1], z: b.z + ((a.z - b.z) * fit[k]) / long[k - 1] };
    const e = { x: b.x + ((c.x - b.x) * fit[k]) / long[k], z: b.z + ((c.z - b.z) * fit[k]) / long[k] };
    // Weighted so that it's an arc: by the cosine of half the turn.
    const w = 2 * Math.cos(turns[k] / 2);
    const parts = Math.max(4, Math.ceil(turns[k] / 0.1));
    for (let i = 0; i <= parts; i++) {
      const [t, u] = [i / parts, 1 - i / parts];
      const [p, q, r] = [u * u, u * t * w, t * t];
      const all = p + q + r;
      out.push({ x: (p * s.x + q * b.x + r * e.x) / all, z: (p * s.z + q * b.z + r * e.z) / all });
    }
  }
  out.push(path[n - 1]);
  return out.filter((p, i) => !i || Math.hypot(p.x - out[i - 1].x, p.z - out[i - 1].z) > 1e-6);
}

// ---- heights ----

/**
 * How a lead lies over what's under it (`need`, how high it has to be at each point `step` apart): as something that
 * bends does under its own weight. It leaves each end level, at the height given for it, or where it lies if there's
 * none. That's the least it takes to bend it and lift it, found by holding it up where it's too low and letting go of
 * it where it would have to be held down, till neither is so anywhere. `was`: where it was held the last time.
 */
function lie(
  need: Float64Array,
  step: number,
  from: number | null,
  to: number | null,
  was?: Uint8Array,
): { h: Float64Array; held: Uint8Array } {
  const n = need.length;
  const last = Math.max(2, Math.round(((n - 1) * step) / GRID));
  /** Points of `need` between two of the places its height is worked out at. */
  const per = (n - 1) / last;
  const d = per * step;
  const floor = new Float64Array(last + 1);
  for (let j = 0; j <= last; j++) {
    const end = Math.min(n - 1, Math.ceil((j + 1) * per));
    let most = -Infinity;
    for (let i = Math.max(0, Math.floor((j - 1) * per)); i <= end; i++) if (need[i] > most) most = need[i];
    floor[j] = most;
  }
  // Out of a post it can only climb so fast.
  for (let j = 0; j <= last; j++) {
    const risen = (s: number): number => STEEPEST * (s - TURN_UP * (1 - Math.exp(-s / TURN_UP)));
    if (from !== null) floor[j] = Math.min(floor[j], from + risen(j * d));
    if (to !== null) floor[j] = Math.min(floor[j], to + risen((last - j) * d));
  }
  // What it takes to bend it, as the five diagonals of a matrix the same either side of the middle one: here that and
  // the two after it.
  const k = STIFF / d ** 3;
  const [a0, a1, a2] = [new Float64Array(last + 1), new Float64Array(last + 1), new Float64Array(last + 1)];
  for (let j = 1; j < last; j++) {
    a0[j - 1] += k;
    a0[j] += 4 * k;
    a0[j + 1] += k;
    a1[j - 1] -= 2 * k;
    a1[j] -= 2 * k;
    a2[j - 1] += k;
  }
  for (const [j, i] of [
    [0, 0],
    [last, last - 1],
  ]) {
    a0[j] += 2 * k;
    a0[j ? j - 1 : 1] += 2 * k;
    a1[i] -= 2 * k;
  }
  const HOLD = 1e4 * k;
  const held = was?.slice() ?? new Uint8Array(last + 1).fill(1);
  const h = floor.slice();
  const [p, q, r, y] = [0, 0, 0, 0].map(() => new Float64Array(last + 1));
  for (let pass = 0; pass < 40; pass++) {
    for (let j = 0; j <= last; j++) {
      const end = j === 0 ? from : j === last ? to : null;
      let [diagonal, load] = [a0[j], -d];
      if (end !== null) [diagonal, load] = [diagonal + 1e3 * HOLD, load + 1e3 * HOLD * end];
      else if (held[j]) [diagonal, load] = [diagonal + HOLD, load + HOLD * floor[j]];
      const [q1, r2] = [j > 0 ? q[j - 1] : 0, j > 1 ? r[j - 2] : 0];
      p[j] = diagonal - (j > 0 ? q1 * q1 * p[j - 1] : 0) - (j > 1 ? r2 * r2 * p[j - 2] : 0);
      q[j] = (a1[j] - (j > 0 ? r[j - 1] * q1 * p[j - 1] : 0)) / p[j];
      r[j] = a2[j] / p[j];
      y[j] = load - (j > 0 ? q1 * y[j - 1] : 0) - (j > 1 ? r2 * y[j - 2] : 0);
    }
    let same = true;
    for (let j = last; j >= 0; j--) {
      h[j] = y[j] / p[j] - (j < last ? q[j] * h[j + 1] : 0) - (j < last - 1 ? r[j] * h[j + 2] : 0);
    }
    for (let j = 0; j <= last; j++) {
      // It mostly settles in a few goes. If it's still at it, nothing more is let go of.
      if (held[j] ? h[j] > floor[j] + 1e-6 && pass < 15 : h[j] < floor[j] - 1e-3) {
        held[j] ^= 1;
        same = false;
      }
    }
    if (same) break;
  }
  if (from !== null) h[0] = from;
  if (to !== null) h[last] = to;
  /** How much it bends at each of those places, times d² / 6. */
  const bend = h.map((v, j) => ((j ? h[j - 1] : h[1]) - 2 * v + (j < last ? h[j + 1] : h[last - 1])) / 6);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = Math.min(last - 1, Math.floor(i / per));
    const t = Math.min(1, i / per - j);
    const u = 1 - t;
    out[i] = u * h[j] + t * h[j + 1] + (u * u * u - u) * bend[j] + (t * t * t - t) * bend[j + 1];
  }
  return { h: out, held };
}

/** Where these wires come within touching distance of a plan: at which of its points, and how high the wire is there. */
function meets(plan: Plan, wires: readonly Route[]): [number, number][] {
  const apart = (a: Area, b: Area): boolean =>
    a.minX > b.maxX + TOUCH || a.maxX < b.minX - TOUCH || a.minZ > b.maxZ + TOUCH || a.maxZ < b.minZ - TOUCH;
  const out: [number, number][] = [];
  for (const { plan: q, heights } of wires) {
    if (apart(plan, q)) continue;
    for (const c of plan.chunks)
      for (const d of q.chunks) {
        if (apart(c, d)) continue;
        for (let i = c.from; i <= c.to; i++)
          for (let j = d.from; j <= d.to; j++)
            if ((plan.x[i] - q.x[j]) ** 2 + (plan.z[i] - q.z[j]) ** 2 < TOUCH ** 2) out.push([i, heights[j]]);
      }
  }
  return out;
}

/** How high the lead is along its plan. */
function hang(plan: Plan, a: V, b: V, open: boolean, desk: Desk, leads: readonly Route[]): Float64Array {
  const n = plan.x.length;
  const need = new Float64Array(n).fill(ON_DESK);
  for (const board of desk.boards)
    for (let i = 0; i < n; i++)
      if (outside({ x: plan.x[i], z: plan.z[i] }, board) < 2) need[i] = Math.max(need[i], OVER_BOARD);
  for (const [i, height] of meets(plan, desk.jumpers)) need[i] = Math.max(need[i], height + OVER);
  // Two on one post are together there: neither can be over the other.
  const crossed = leads.flatMap((lead) => {
    const { x, z } = lead.plan;
    const shared = [a, b].filter(
      (p) => onPost(p) && [0, x.length - 1].some((i) => Math.abs(x[i] - p.x) + Math.abs(z[i] - p.z) < 1e-6),
    );
    const there = meets(plan, [lead]);
    if (!shared.length) return there;
    return there.filter(([i]) => !shared.some((p) => Math.hypot(plan.x[i] - p.x, plan.z[i] - p.z) < TOGETHER));
  });
  const posts = [a, ...(open ? [] : [b])].filter(onPost);
  /** How high each end's hole is, for one that's in a hole. */
  const holes = [onPost(a) ? null : holeTop(a), open || onPost(b) ? null : holeTop(b)];
  /** How far (mm) point `i` is from the lead's one end or the other, counting from there. */
  const fromEnd = (i: number, end: number): number => (end ? n - 1 - i : i);
  const solid = need.slice();
  // Up out of a hole before it goes over to anywhere.
  const turn = Math.min(TURN_DOWN, plan.length / 2);
  holes.forEach((hole, end) => {
    for (let k = 0; hole !== null && k < n && k * plan.step <= turn; k++) {
      const i = fromEnd(k, end);
      need[i] = Math.max(need[i], hole + OVER_HOLE);
    }
  });
  const ends = [a, b].map((p, end) => (holes[end] !== null || (end && open) ? null : p.y));
  let held: Uint8Array | undefined;
  const settle = (): Float64Array => {
    const lies = lie(need, plan.step, ends[0], ends[1], held);
    held = lies.held;
    return lies.h;
  };
  let h = settle();
  const near = desk.obstacles.filter(
    (o) =>
      !o.post && o.minX < plan.maxX + 1 && o.maxX > plan.minX - 1 && o.minZ < plan.maxZ + 1 && o.maxZ > plan.minZ - 1,
  );
  // Climbing over one thing can bring it up against another, so it's raised until it's clear of everything.
  for (let pass = 0; pass < 8; pass++) {
    let raised = false;
    const raise = (i: number, to: number): void => {
      if (need[i] >= to - 1e-6) return;
      need[i] = solid[i] = to;
      raised = true;
    };
    // Over another lead, or under it where that one is still up in the air.
    for (const [i, height] of crossed) if (h[i] > height - OVER && h[i] < height + OVER) raise(i, height + OVER);
    for (const o of near) {
      // Off the face of an instrument on its back a lead goes at the height of its own post, between the knobs.
      const top = Math.min(
        o.top,
        ...posts.filter((p) => o.distance(p.x, p.z) === 0).map((p) => p.y - WIRE_RADIUS - 0.2),
      );
      const clear = top + WIRE_RADIUS + 0.1;
      for (let i = 0; i < n; i++) {
        if (h[i] >= clear || h[i] + WIRE_RADIUS < o.bottom - 0.1) continue;
        if (o.distance(plan.x[i], plan.z[i]) <= WIRE_RADIUS + 0.1) raise(i, clear);
      }
    }
    if (!raised) break;
    h = settle();
  }
  holes.forEach((hole, end) => {
    if (hole === null) return;
    const into = hole + IN_HOLE;
    // Round and down into the hole, tighter where something stands so near it that a wide turn would run into that.
    let round = turn;
    for (let k = 1; k < n && k * plan.step < round; k++) {
      const i = fromEnd(k, end);
      const share = (solid[i] - into) / (h[i] - into);
      if (solid[i] > OVER_BOARD && share > 0 && share < 1)
        round = Math.min(round, (k * plan.step) / (1 - Math.sqrt(1 - share * share)));
    }
    for (let k = 0; k < n && k * plan.step < round; k++) {
      const i = fromEnd(k, end);
      h[i] = into + (h[i] - into) * Math.sqrt(1 - (1 - (k * plan.step) / round) ** 2);
    }
  });
  return h;
}

/** A lead as last laid, and all it was worked out from. */
interface Laid {
  readonly key: string;
  readonly desk: Desk;
  /** The leads laid before it. */
  readonly under: readonly Route[];
  readonly route: Route;
}
const sameList = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a === b || (a.length === b.length && a.every((x, i) => x === b[i]));

/**
 * Lays leads one after another, each over the ones before it. One that nothing has changed for is handed back as
 * it was, so that drawing a wire doesn't work out every lead again at each move.
 */
export class Leads {
  private plans = new Map<string, Plan>();
  /** What was gone round last, and the ways round it. */
  private round: { obstacles: readonly Obstacle[]; walls: Area[]; ways: Map<string, Corner[]> } | null = null;
  private last: Laid[] = [];

  route(leads: readonly LeadInput[], desk: Desk): Route[] {
    const { obstacles } = desk;
    const was = this.round && sameList(this.round.obstacles, obstacles) ? this.round : null;
    const walls = was?.walls ?? wallsOf(obstacles);
    const round = new Map<string, Corner[]>();
    const between = (p: Spot, q: Spot): Corner[] => {
      const key = `${p.x},${p.z};${q.x},${q.z}`;
      const way = round.get(key) ?? was?.ways.get(key) ?? wayRound(p, q, walls);
      round.set(key, way);
      return way;
    };
    this.round = { obstacles, walls, ways: round };
    /** Which way the leads so far go from each post, and how far to the side they come out. */
    const fans = new Map<string, { way: number; by: number }[]>();
    /** Leads on one post come out of it side by side: each next one on the outside, so those before it stay put. */
    const aside = (post: V, to: Spot, out: Out): Out => {
      const key = `${post.x},${post.z}`;
      const way = Math.atan2(to.x - post.x, Math.abs(to.z - out.z) + 1);
      const others = fans.get(key) ?? [];
      const right = !others.length || way >= others.reduce((sum, o) => sum + o.way, 0) / others.length;
      const by = !others.length
        ? 0
        : right
          ? Math.max(...others.map((o) => o.by)) + APART
          : Math.min(...others.map((o) => o.by)) - APART;
      fans.set(key, [...others, { way, by }]);
      return { ...out, x: out.x + by };
    };
    /** Those from one post to another, by where they come out in front of each. */
    const across: [Out, Out][] = [];
    /** Each lead's stops: what it was given, with a point out in front of each post, and the corners between. */
    const ways = leads.map(({ path, open }) => {
      const [a, b] = [path[0], path[path.length - 1]];
      const stops: Spot[] = path.slice(1, -1).map(({ x, z }) => ({ x, z, bend: ROUND_BEND }));
      const [first, last] = [stops[0] ?? b, stops[stops.length - 1] ?? a];
      let from = onPost(a) ? aside(a, first, outOf(a, first, walls)) : null;
      let to = !open && onPost(b) ? aside(b, last, outOf(b, last, walls)) : null;
      if (from && to && !stops.length) across.push(([from, to] = sideBySide([from, to], across)));
      stops.unshift(from ?? a);
      stops.push(to ?? b);
      const way = stops.flatMap((p, k) => (k ? [...between(stops[k - 1], p), p] : [p]));
      // Out no further than the back of something it goes behind next, or it would have to come back to it.
      const upTo = (out: Out, next: Spot): Spot =>
        'id' in next && (next as Corner).out.z < 0 ? { ...out, z: Math.max(out.least, Math.min(out.z, next.z)) } : out;
      if (from) way[0] = upTo(from, way[1]);
      if (to) way[way.length - 1] = upTo(to, way[way.length - 2]);
      return way;
    });
    // Those round the same corner go side by side, the one that starts nearest to it on the inside.
    const at = new Map<string, { corner: Corner; far: number; way: number }[]>();
    ways.forEach((way, k) => {
      let far = 0;
      way.forEach((p, i) => {
        if (i) far += Math.hypot(p.x - way[i - 1].x, p.z - way[i - 1].z);
        if (!('id' in p)) return;
        const corner = p as Corner;
        at.set(corner.id, [...(at.get(corner.id) ?? []), { corner, far, way: k }]);
      });
    });
    for (const there of at.values()) {
      there.sort((p, q) => p.far - q.far || p.way - q.way);
      there.forEach(({ corner, way }, lane) => {
        const by = lane * LANES;
        ways[way] = ways[way].map((p) =>
          p === corner ? { ...corner, x: p.x + corner.out.x * by, z: p.z + corner.out.z * by } : p,
        );
      });
    }
    const plans = new Map<string, Plan>();
    const out: Route[] = [];
    const laid: Laid[] = [];
    leads.forEach(({ path, open }, k) => {
      const [a, b] = [path[0], path[path.length - 1]];
      const way = [...(onPost(a) ? [a] : []), ...ways[k], ...(!open && onPost(b) ? [b] : [])];
      const key = way.map((p) => `${p.x.toFixed(2)},${p.z.toFixed(2)}`).join(';');
      let plan = this.plans.get(key) ?? plans.get(key);
      if (!plan) {
        const points = rounded(way).map((p) => new THREE.Vector3(p.x, 0, p.z));
        if (points.length < 2) points.push(points[0].clone().setX(points[0].x + 1e-3));
        plan = planOf(
          points,
          points.map(() => 0),
        );
      }
      plans.set(key, plan);
      const lead = [key, !!open, ...path.map((p) => `${p.x},${p.y},${p.z}`)].join('|');
      const kept = this.last.find(
        (w) =>
          w.key === lead &&
          sameList(w.desk.obstacles, desk.obstacles) &&
          sameList(w.desk.boards, desk.boards) &&
          sameList(w.desk.jumpers, desk.jumpers) &&
          sameList(w.under, out),
      );
      const route = kept?.route ?? { plan, heights: hang(plan, a, b, !!open, desk, out), marks: marksOf(path, plan) };
      laid.push({ key: lead, desk, under: out.slice(), route });
      out.push(route);
    });
    this.plans = plans;
    this.last = laid;
    return out;
  }
}

/** Where the ends and bends a lead was given are along it: the nearest place, one after another. */
function marksOf(path: readonly V[], plan: Plan): { x: number; z: number; s: number }[] {
  const last = plan.x.length - 1;
  let from = 0;
  return path.map((p, k) => {
    let i = k === 0 ? 0 : last;
    if (k > 0 && k < path.length - 1) {
      let best = Infinity;
      for (let j = from; j <= last; j++) {
        const d = (plan.x[j] - p.x) ** 2 + (plan.z[j] - p.z) ** 2;
        if (d < best - 1e-9) [best, i] = [d, j];
      }
      from = i;
    }
    return { x: plan.x[i], z: plan.z[i], s: i * plan.step };
  });
}

/** A lead's run, as points in space. */
export const leadRun = ({ plan, heights }: Route): V[] =>
  Array.from(heights, (y, i) => new THREE.Vector3(plan.x[i], y, plan.z[i]));
