// Where a jumper wire runs. It lies flat on the board and hops only where it has to: over a wire
// it crosses, over another wire's end coming up out of a hole underneath it, and over parts in its
// way. A part held up on its legs, like an LED's lens, lets wires pass underneath.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../engine/breadboard';
import type { Dresser } from './dress-thread';
import { dress, LANE, type Block, type Dressed, type Post } from './harness';

type V = THREE.Vector3;

/** Radius of a wire's insulation, mm: slim beside the 2.54 mm hole pitch, and three side by side fill it. */
export const WIRE_RADIUS = LANE / 2;
/** Centre to centre of two wires lying side by side in a bundle, touching. */
export const PACK = LANE;
/** Height of a wire's centre where it lies on the board. */
export const BASE_HEIGHT = H + WIRE_RADIUS + 0.04;
/** How much higher a wire's centre goes to clear another wire: one wire's thickness, and a hair. */
export const STACK = WIRE_RADIUS * 2 + 0.04;
/** How round a wire turns at one of its bends. */
export const BEND_RADIUS = 3.2;
/** Spacing of the points along a wire that its height is worked out at, mm. */
const STEP = 0.35;
/** Steepest a wire climbs: rise per mm along it. */
const SLOPE = 0.7;
/** And comes down, where it has to be down in time to get under something. */
const DIVE = 2.5;
/** How far a hop's shoulders are rounded off, mm. Its top is widened by as much first, so the rounding never dips into what it clears. */
const SOFTEN = 1.1;
/**
 * A dip between two hops narrower than this, mm, is filled: a wire across a bundle or a row of
 * wires stays up over all of them in one flat step, rather than going up and down between each.
 */
const BRIDGE = 14;
/** Wires closer than this, centre to centre, would touch: a hair under a wire's thickness, so wires packed side by side don't. */
const TOUCH = 2 * WIRE_RADIUS - 0.06;
/** Room a wire leaves around a part. */
const GAP = 0.1;
/** How far from a part's outline a wire's centre has to be to lie beside it rather than over it. */
const CLEAR = WIRE_RADIUS + GAP;
/** A wire coming up out of its hole right beside a part brushes past it rather than climbing over it: parts only count from this far along. */
const END_CLEAR = 1.2;
/**
 * A wire that crosses another this close (mm along it) to where it comes up out of its hole goes
 * under: it couldn't come out of the hole and over the other wire without standing straight up.
 */
const END_UNDER = 0.9;
/** How far (mm along it) either side of a part's leg a wire bends to go round it. */
const ROUND_LEG = 3.2;
/** A wire that lies this near (mm) to where it lay before hasn't moved. */
const SAME = 1e-3;
/** How far apart (mm along a wire) two crossings can be for the height it's at in one to count in the other. */
const RING = 5;
/** Most times over the wires' heights are worked out. They settle in a few, or about a dozen in the thick of a big circuit. */
const PASSES = 24;
/** Most times over one wire is raised over what it still runs into: often, where tall parts stand close together. */
const CLIMBS = 24;
/** With this many wires or more they're dressed on another thread, where there is one. Fewer take no time to speak of. */
const MANY = 40;
/** How many of the ways the wires were last dressed are kept, for undo and redo to go back to. */
const KEPT = 6;
/** Added to a wire's ranks, puts it over all that aren't. */
const ON_TOP = 10;
/** Points per chunk of a plan, for finding the stretches of two wires that come near each other. */
const CHUNK = 16;

interface Bounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

const overlaps = (a: Bounds, b: Bounds, margin: number): boolean =>
  a.minX - margin <= b.maxX && b.minX - margin <= a.maxX && a.minZ - margin <= b.maxZ && b.minZ - margin <= a.maxZ;

let nearestT = 0;
/** Distance from (x, z) to the segment a–b. Leaves how far along it the nearest point is (0..1) in `nearestT`. */
function nearest(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  nearestT = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
  const ex = x - ax - nearestT * dx;
  const ez = z - az - nearestT * dz;
  return Math.sqrt(ex * ex + ez * ez);
}

// ---- obstacles ----

/**
 * A solid piece of something on the board that wires keep out of: its outline seen from above and
 * the heights it fills. A wire passes under one whose bottom is clear of it, and hops over the rest.
 */
export interface Obstacle extends Bounds {
  readonly bottom: number;
  readonly top: number;
  /** Its shape and place, so a layout that hasn't changed isn't routed again. */
  readonly key: string;
  /** How far (x, z) is outside its outline; 0 inside. */
  distance(x: number, z: number): number;
  /**
   * How close a Classic wire's centre comes before it climbs over, if not the usual. A part's thin legs
   * bend aside, so a wire running beside one doesn't hop over it (and then over the lens above it).
   */
  readonly reach?: number;
  /** Where it stands in a hole (a part's leg), for wires to go round, and never over. */
  readonly post?: Post;
}

/** The reach of a thin leg: a Classic wire climbs over it only when it runs nearly through it. */
export const LEG_REACH = 0.3;

const f2 = (n: number): string => n.toFixed(2);

export function boxObstacle(minX: number, maxX: number, minZ: number, maxZ: number, top: number, bottom = H): Obstacle {
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    top,
    bottom,
    key: `b${[minX, maxX, minZ, maxZ, top, bottom].map(f2).join(',')}`,
    distance: (x, z) => Math.hypot(Math.max(minX - x, 0, x - maxX), Math.max(minZ - z, 0, z - maxZ)),
  };
}

/** A rounded bar from p to q: a lying resistor's body, a bent leg; with p = q, something round. */
export function capsuleObstacle(p: V, q: V, radius: number, top: number, bottom = H): Obstacle {
  return {
    minX: Math.min(p.x, q.x) - radius,
    maxX: Math.max(p.x, q.x) + radius,
    minZ: Math.min(p.z, q.z) - radius,
    maxZ: Math.max(p.z, q.z) + radius,
    top,
    bottom,
    key: `c${[p.x, p.z, q.x, q.z, radius, top, bottom].map(f2).join(',')}`,
    distance: (x, z) => Math.max(0, nearest(x, z, p.x, p.z, q.x, q.z) - radius),
  };
}

/**
 * Whether two solids overlap by more than a hair (a millimetre or so each way), so parts that only
 * touch or brush (chips end to end, resistors leaning side by side) don't count. Checked by sampling
 * where their outlines' boxes meet.
 */
export function obstaclesMeet(a: Obstacle, b: Obstacle): boolean {
  const slack = 0.5;
  if (a.bottom >= b.top - slack || b.bottom >= a.top - slack) return false;
  const x0 = Math.max(a.minX, b.minX) + slack;
  const x1 = Math.min(a.maxX, b.maxX) - slack;
  const z0 = Math.max(a.minZ, b.minZ) + slack;
  const z1 = Math.min(a.maxZ, b.maxZ) - slack;
  if (x0 > x1 || z0 > z1) return false;
  const nx = Math.ceil((x1 - x0) / 0.2) + 1;
  const nz = Math.ceil((z1 - z0) / 0.2) + 1;
  const both = (x: number, z: number): boolean => a.distance(x, z) === 0 && b.distance(x, z) === 0;
  for (let i = 0; i < nx; i++) {
    const x = nx > 1 ? x0 + ((x1 - x0) * i) / (nx - 1) : x0;
    for (let j = 0; j < nz; j++) {
      const z = nz > 1 ? z0 + ((z1 - z0) * j) / (nz - 1) : z0;
      if (both(x, z) && both(x - slack, z) && both(x + slack, z) && both(x, z - slack) && both(x, z + slack))
        return true;
    }
  }
  return false;
}

export const discObstacle = (c: V, radius: number, top: number, bottom = H): Obstacle =>
  capsuleObstacle(c, c, radius, top, bottom);

// ---- plans ----

/** A wire seen from above: evenly spaced points along it, rounded off at its bends. */
export interface Plan extends Bounds {
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** Distance between neighbouring points, measured along the path through its bends. */
  readonly step: number;
  readonly length: number;
  /** How far along it each corner of its path is: its ends and its bends. */
  readonly corners: readonly number[];
  /** Which of two wires crossing goes over, for each piece between two corners (see harness.ts). */
  readonly ranks?: readonly number[];
  readonly chunks: readonly (Bounds & { from: number; to: number })[];
}

/**
 * The plan of a path. Its bends are rounded off the way roundCorners does it, or, given how round to
 * make each, as arcs of those radii, so wires turning a corner side by side stay side by side.
 */
export function planOf(
  path: readonly V[],
  round?: readonly number[],
  ranks?: readonly number[],
  legs: readonly Post[] = [],
): Plan {
  const n = path.length;
  const corners = [0];
  for (let i = 1; i < n; i++)
    corners.push(corners[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z));
  const length = corners[n - 1];
  const count = Math.max(2, Math.ceil(length / STEP) + 1);
  const step = length / (count - 1);
  // Each bend is rounded off this far either side of it, the way roundCorners does it.
  const trim = (k: number): number => {
    if (!round) return BEND_RADIUS;
    const [a, b, c] = [path[k - 1], path[k], path[k + 1]];
    const turn = Math.abs(
      Math.atan2(
        (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x),
        (b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z),
      ),
    );
    return round[k] * Math.tan(Math.min(turn, 2.6) / 2);
  };
  const radius = path.map((_, k) =>
    k === 0 || k === n - 1
      ? 0
      : Math.min(trim(k), (corners[k] - corners[k - 1]) / 2, (corners[k + 1] - corners[k]) / 2),
  );
  const x = new Float64Array(count);
  const z = new Float64Array(count);
  let seg = 0;
  for (let i = 0; i < count; i++) {
    const s = Math.min(length, i * step);
    while (seg < n - 2 && s > corners[seg + 1]) seg++;
    const k = s - corners[seg] < corners[seg + 1] - s ? seg : seg + 1;
    const r = radius[k];
    if (r > 1e-4 && Math.abs(s - corners[k]) < r) {
      const c = path[k];
      const l1 = corners[k] - corners[k - 1];
      const l2 = corners[k + 1] - corners[k];
      const sx = c.x - (r * (c.x - path[k - 1].x)) / l1;
      const sz = c.z - (r * (c.z - path[k - 1].z)) / l1;
      const ex = c.x + (r * (path[k + 1].x - c.x)) / l2;
      const ez = c.z + (r * (path[k + 1].z - c.z)) / l2;
      const t = (s - corners[k] + r) / (2 * r);
      const u = 1 - t;
      if (round) {
        // Weighted so that the curve is an arc: by the cosine of half the turn.
        const w = Math.hypot(ex - sx, ez - sz) / (2 * r);
        const d = u * u + 2 * u * t * w + t * t;
        x[i] = (u * u * sx + 2 * u * t * w * c.x + t * t * ex) / d;
        z[i] = (u * u * sz + 2 * u * t * w * c.z + t * t * ez) / d;
      } else {
        x[i] = u * u * sx + 2 * u * t * c.x + t * t * ex;
        z[i] = u * u * sz + 2 * u * t * c.z + t * t * ez;
      }
    } else {
      const l = corners[seg + 1] - corners[seg];
      const f = l > 0 ? (s - corners[seg]) / l : 0;
      x[i] = path[seg].x + f * (path[seg + 1].x - path[seg].x);
      z[i] = path[seg].z + f * (path[seg + 1].z - path[seg].z);
    }
  }
  for (const leg of legs) roundLeg(x, z, step, leg);
  const chunks: (Bounds & { from: number; to: number })[] = [];
  for (let from = 0; from < count - 1; from += CHUNK) {
    const to = Math.min(count - 1, from + CHUNK);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = from; i <= to; i++) {
      minX = Math.min(minX, x[i]);
      maxX = Math.max(maxX, x[i]);
      minZ = Math.min(minZ, z[i]);
      maxZ = Math.max(maxZ, z[i]);
    }
    chunks.push({ from, to, minX, maxX, minZ, maxZ });
  }
  return {
    x,
    z,
    step,
    length,
    corners,
    ...(ranks ? { ranks } : {}),
    chunks,
    minX: Math.min(...chunks.map((c) => c.minX)),
    maxX: Math.max(...chunks.map((c) => c.maxX)),
    minZ: Math.min(...chunks.map((c) => c.minZ)),
    maxZ: Math.max(...chunks.map((c) => c.maxZ)),
  };
}

/** How near a wire's centre may come to the middle of a part's leg. */
const besideLeg = (leg: Post): number => leg.r + WIRE_RADIUS + 0.03;

/** Bends a plan a little to one side where it would run through a part's leg, as a wire laid against one does. */
function roundLeg(x: Float64Array, z: Float64Array, step: number, leg: Post): void {
  let at = 0;
  let d = Infinity;
  for (let i = 0; i < x.length; i++) {
    const e = Math.hypot(x[i] - leg.x, z[i] - leg.z);
    if (e < d) [d, at] = [e, i];
  }
  const by = besideLeg(leg) - d;
  if (by <= 0 || !(step > 0)) return;
  const [a, b] = [Math.max(0, at - 1), Math.min(x.length - 1, at + 1)];
  const l = Math.hypot(x[b] - x[a], z[b] - z[a]) || 1;
  const nx = -(z[b] - z[a]) / l;
  const nz = (x[b] - x[a]) / l;
  const side = (x[at] - leg.x) * nx + (z[at] - leg.z) * nz >= 0 ? 1 : -1;
  // Its ends stay in their holes, however near the leg.
  const room = Math.min(at, x.length - 1 - at) * step;
  const reach = Math.min(ROUND_LEG, room);
  if (reach < 0.8) return;
  const half = Math.floor(reach / step);
  for (let i = at - half; i <= at + half; i++) {
    const w = side * by * Math.cos((((i - at) * step) / reach) * (Math.PI / 2)) ** 2;
    x[i] += nx * w;
    z[i] += nz * w;
  }
}

/** The legs a dressed wire would run through. */
function legsIn(d: Dressed, posts: readonly Post[]): Post[] {
  const p = d.points;
  return posts.filter((leg) => {
    for (let i = 1; i < p.length; i++)
      if (nearest(leg.x, leg.z, p[i - 1].x, p[i - 1].z, p[i].x, p[i].z) < besideLeg(leg) - 0.01) return true;
    return false;
  });
}

// ---- crossings ----

interface Touching {
  /** For each point that would touch the other wire, how far along the other wire its nearest point is. */
  along: Float64Array;
  /** And how far away that is; Infinity where it doesn't touch. */
  gap: Float64Array;
}

function touching(p: Plan, q: Plan): Touching | null {
  if (!overlaps(p, q, TOUCH)) return null;
  // Only the stretches of each that come anywhere near the other: two long wires' chunks paired
  // up every way is millions of checks across a big circuit, nearly all of them misses.
  const nearQ = p.chunks.filter((c) => overlaps(c, q, TOUCH));
  if (!nearQ.length) return null;
  const nearP = q.chunks.filter((c) => overlaps(c, p, TOUCH));
  let found: Touching | null = null;
  for (const cp of nearQ) {
    for (const cq of nearP) {
      if (!overlaps(cp, cq, TOUCH)) continue;
      for (let i = cp.from; i <= cp.to; i++) {
        const x = p.x[i];
        const z = p.z[i];
        if (x < cq.minX - TOUCH || x > cq.maxX + TOUCH || z < cq.minZ - TOUCH || z > cq.maxZ + TOUCH) continue;
        for (let j = cq.from; j < cq.to; j++) {
          // Most of a chunk's segments are plainly too far off to touch: skip those cheaply.
          const ax = q.x[j];
          const az = q.z[j];
          const bx = q.x[j + 1];
          const bz = q.z[j + 1];
          if (
            (x < ax - TOUCH && x < bx - TOUCH) ||
            (x > ax + TOUCH && x > bx + TOUCH) ||
            (z < az - TOUCH && z < bz - TOUCH) ||
            (z > az + TOUCH && z > bz + TOUCH)
          )
            continue;
          const d = nearest(x, z, ax, az, bx, bz);
          if (d >= TOUCH) continue;
          found ??= { along: new Float64Array(p.x.length).fill(NaN), gap: new Float64Array(p.x.length).fill(Infinity) };
          if (d < found.gap[i]) {
            found.gap[i] = d;
            found.along[i] = (j + nearestT) * q.step;
          }
        }
      }
    }
  }
  return found;
}

/** A stretch of one wire touching another, and its point closest to it. */
interface Crossing {
  from: number;
  to: number;
  at: number;
}

function crossings(t: Touching | null): Crossing[] {
  const out: Crossing[] = [];
  if (!t) return out;
  let from = -1;
  for (let i = 0; i <= t.gap.length; i++) {
    const on = i < t.gap.length && t.gap[i] < TOUCH;
    if (on && from < 0) from = i;
    if (on || from < 0) continue;
    let at = from;
    for (let k = from + 1; k < i; k++) if (t.gap[k] < t.gap[at]) at = k;
    out.push({ from, to: i - 1, at });
    from = -1;
  }
  return out;
}

/** How far a point `s` mm along a wire is from the nearer of its ends that come up out of a hole. */
const fromEnd = (s: number, plan: Plan, open: boolean): number => Math.min(s, open ? Infinity : plan.length - s);

/** How strongly a wire goes over another where it is `s` mm along (see `ranks`). */
function rankAt(plan: Plan, s: number): number {
  const { corners, ranks } = plan;
  if (!ranks) return 2.5;
  let i = 0;
  while (i < ranks.length - 1 && s > corners[i + 1]) i++;
  return ranks[i];
}

/** Whether an end of `q` that comes up out of a hole lies within touching distance of `p`'s points `from`..`to`. */
function endUnder(q: Plan, openQ: boolean, p: Plan, from: number, to: number): boolean {
  for (const e of openQ ? [0] : [0, q.x.length - 1]) {
    for (let i = from; i <= Math.max(from, to - 1); i++) {
      const j = Math.min(i + 1, p.x.length - 1);
      if (nearest(q.x[e], q.z[e], p.x[i], p.z[i], p.x[j], p.z[j]) < TOUCH) return true;
    }
  }
  return false;
}

/**
 * Whether the earlier wire goes on top at a crossing. A wire whose end comes up out of its hole
 * there goes underneath. When both ends are there (wires laid along each other), the one whose end
 * is nearer where they're closest goes underneath.
 */
function earlierOver(
  endE: boolean,
  endL: boolean,
  se: number,
  pe: Plan,
  openE: boolean,
  sl: number,
  pl: Plan,
  openL: boolean,
): boolean {
  if (endE !== endL) return endL;
  return endE && fromEnd(sl, pl, openL) < fromEnd(se, pe, openE);
}

/**
 * A stretch of a wire that has to clear another: over these points, above the other wire `along` mm
 * along it, `gap` mm from its centre seen from above.
 */
interface Hop {
  from: number;
  to: number;
  along: Float64Array;
  gap: Float64Array;
}

/**
 * One place two wires cross: the stretch of each that has to clear the other if it goes on top
 * (null where only the other wire's points come close enough to touch), and who does: a wire whose
 * end comes up out of its hole there goes underneath, and elsewhere the way they run settles it.
 */
interface PairCrossing {
  earlier: Hop | null;
  later: Hop | null;
  /** Whether the earlier wire goes on top, or the later one. */
  earlierOver: boolean;
  /** How sure that is: by how much their ranks differ, or no bound where a hole end comes up under the other. */
  sure: number;
}

function pairHops(pe: Plan, openE: boolean, pl: Plan, openL: boolean): PairCrossing[] {
  const te = touching(pe, pl);
  const tl = touching(pl, pe);
  const ce = crossings(te);
  const cl = crossings(tl);
  const hop = (t: Touching, c: Crossing): Hop => ({
    from: c.from,
    to: c.to,
    along: t.along.slice(c.from, c.to + 1),
    gap: t.gap.slice(c.from, c.to + 1),
  });
  const nearEnd = (c: Crossing, p: Plan, open: boolean): boolean =>
    c.from === 0 || (!open && c.to === p.x.length - 1) || fromEnd(c.at * p.step, p, open) <= END_UNDER;
  const ruling = (endE: boolean, endL: boolean, se: number, sl: number): { earlierOver: boolean; sure: number } => {
    if (endE || endL) return { earlierOver: earlierOver(endE, endL, se, pe, openE, sl, pl, openL), sure: Infinity };
    const by = rankAt(pe, se) - rankAt(pl, sl);
    return { earlierOver: by > 1e-6, sure: Math.abs(by) };
  };
  // Who's on top is settled once per crossing, from the earlier wire's side, so both wires agree.
  const fixed = ce.map((c) => {
    const endE = nearEnd(c, pe, openE);
    const endL = endUnder(pl, openL, pe, c.from, c.to) || fromEnd(te!.along[c.at], pl, openL) <= END_UNDER;
    const [se, sl] = [c.at * pe.step, te!.along[c.at]];
    return ruling(endE, endL, se, sl);
  });
  const out: PairCrossing[] = [];
  const matched = new Set<number>();
  for (const c of cl) {
    const s = tl!.along[c.at];
    let match = -1;
    let best = 2 * TOUCH;
    ce.forEach((d, k) => {
      const off = Math.max(d.from * pe.step - s, s - d.to * pe.step, 0);
      if (off < best) {
        best = off;
        match = k;
      }
    });
    let rule: { earlierOver: boolean; sure: number };
    if (match >= 0) {
      rule = fixed[match];
      matched.add(match);
    } else {
      const endE = endUnder(pe, openE, pl, c.from, c.to) || fromEnd(s, pe, openE) <= END_UNDER;
      const endL = nearEnd(c, pl, openL);
      rule = ruling(endE, endL, s, c.at * pl.step);
    }
    out.push({ earlier: match >= 0 ? hop(te!, ce[match]) : null, later: hop(tl!, c), ...rule });
  }
  ce.forEach((c, k) => {
    if (!matched.has(k)) out.push({ earlier: hop(te!, c), later: null, ...fixed[k] });
  });
  return out;
}

// ---- heights ----

/** A wire's route: its plan, and the height of its centre at each point of it. */
export interface Route {
  readonly plan: Plan;
  readonly heights: Float64Array;
  /**
   * Where each point of the path it was given (its ends and bends) is drawn, and how far along it,
   * for a wire moved aside to lie beside others in a bundle. Left out for one that isn't.
   */
  readonly marks?: readonly { x: number; z: number; s: number }[];
}

/** How far along a route the given path's point `k` (0 its first end) is drawn. */
export const markAlong = (route: Route, k: number): number => route.marks?.[k]?.s ?? route.plan.corners[k] ?? 0;

export function heightAt(route: Route, s: number): number {
  const { heights, plan } = route;
  const n = heights.length;
  if (!(plan.step > 0)) return heights[0];
  const f = Math.max(0, Math.min(n - 1, s / plan.step));
  const i = Math.min(n - 2, Math.floor(f));
  const t = f - i;
  return heights[i] * (1 - t) + heights[i + 1] * t;
}

/** The highest a wire gets within `reach` mm either way of `s` along it. */
function peakNear(route: Route, s: number, reach: number): number {
  const { heights, plan } = route;
  let m = Math.max(heightAt(route, s - reach), heightAt(route, s + reach));
  if (plan.step > 0) {
    const to = Math.min(heights.length - 1, Math.floor((s + reach) / plan.step));
    for (let i = Math.max(0, Math.ceil((s - reach) / plan.step)); i <= to; i++) m = Math.max(m, heights[i]);
  }
  return m;
}

/** The lowest a wire gets within `reach` mm either way of `s` along it. */
function lowNear(route: Route, s: number, reach: number): number {
  const { heights, plan } = route;
  let m = Math.min(heightAt(route, s - reach), heightAt(route, s + reach));
  if (plan.step > 0) {
    const to = Math.min(heights.length - 1, Math.floor((s + reach) / plan.step));
    for (let i = Math.max(0, Math.ceil((s - reach) / plan.step)); i <= to; i++) m = Math.min(m, heights[i]);
  }
  return m;
}

function blur(v: Float64Array, half: number): Float64Array {
  const n = v.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = i - half; j <= i + half; j++) sum += v[Math.max(0, Math.min(n - 1, j))];
    out[i] = sum / (2 * half + 1);
  }
  return out;
}

/** The highest of `v` within `half` points either way of each point. */
function widen(v: Float64Array, half: number): Float64Array {
  const n = v.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let m = -Infinity;
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) m = Math.max(m, v[j]);
    out[i] = m;
  }
  return out;
}

/**
 * Fills each dip narrower than `2 * half + 1` points up to where it is that wide, so a wire stays
 * level between hops close together. A dip that reaches an end stays, so the wire still comes down
 * to its hole.
 */
function bridge(h: Float64Array, half: number): Float64Array {
  const n = h.length;
  const up = widen(h, half);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // Past the ends the wire is on the board.
    let m = i - half < 0 || i + half > n - 1 ? BASE_HEIGHT : Infinity;
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) m = Math.min(m, up[j]);
    out[i] = Math.max(h[i], m);
  }
  return out;
}

/**
 * A wire's heights from the least it needs at each point: level across hops close together, no
 * steeper than SLOPE, with its shoulders rounded off.
 */
function settle(need: Float64Array, step: number): Float64Array {
  const n = need.length;
  if (need.every((h) => h <= BASE_HEIGHT + 1e-9)) return need.slice();
  const half = step > 0 ? Math.max(1, Math.round(SOFTEN / step / 2)) : 1;
  // Widen every hop by as far as the two blurs reach, so they can't take it below what it needs.
  let h = widen(need, 2 * half);
  if (step > 0) h = bridge(h, Math.round(BRIDGE / step / 2));
  const fall = SLOPE * step;
  for (let i = 1; i < n; i++) h[i] = Math.max(h[i], h[i - 1] - fall);
  for (let i = n - 2; i >= 0; i--) h[i] = Math.max(h[i], h[i + 1] - fall);
  return blur(blur(h, half), half);
}

/** Points `from` to `to` of a wire, where it goes no higher than `lid`: under a part that leaves room for it. */
interface Lid {
  from: number;
  to: number;
  lid: number;
}

/** The highest a wire may be at point `i` to get down under `lid` in time. */
const headroom = ({ from, to, lid }: Lid, i: number, step: number): number =>
  lid + Math.max(0, from - i, i - to) * step * DIVE;

/** Brings a wire that's up over something down again before what it goes under, and rounds off where it starts to. */
function dive(h: Float64Array, need: Float64Array, lids: readonly Lid[], step: number): Float64Array {
  if (!lids.length) return h;
  const half = step > 0 ? Math.max(1, Math.round(SOFTEN / step / 2)) : 1;
  // A little sooner than it has to, so rounded off it's still low enough.
  const low = h.map((v, i) =>
    lids.reduce(
      (at, l) => Math.min(at, Math.max(need[i], headroom({ ...l, from: l.from - half, to: l.to + half }, i, step))),
      v,
    ),
  );
  const soft = blur(low, half);
  return h.map((v, i) => (low[i] === v && soft[i] >= v - 1e-9 ? v : Math.max(need[i], Math.min(v, soft[i]))));
}

/** One wire to route: its ends with its bends between, on the board surface. */
export interface RouteInput {
  path: readonly V[];
  /** It stops in the air at its last point, where it bends next (a wire still being drawn). */
  open?: boolean;
  /**
   * It is being drawn or dragged: it goes over the wires in its way but doesn't join a bundle until
   * it is put down, so moving it doesn't spread every wire in the bundle again at each step.
   */
  loose?: boolean;
}

const pathKey = (w: RouteInput): string => {
  let key = w.open ? '~' : '';
  for (const p of w.path) key += `${Math.round(p.x * 1000)},${Math.round(p.z * 1000)};`;
  return key;
};

/** A lead to a bench instrument, up in the air: it isn't bundled with the wires on the board. */
const inAir = (w: RouteInput): boolean => w.path.some((p) => Math.abs(p.y - H) > 1);

type Mark = { x: number; z: number; s: number };

/** Where the points of the path a wire was given (its ends and bends) are on it as dressed: the nearest place, in order along it. */
function marksOf(path: readonly V[], plan: Plan): Mark[] {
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
    return { x: plan.x[i], z: plan.z[i], s: i === last ? plan.length : i * plan.step };
  });
}

/** A part a wire on the board can't lie under, which wires are dressed clear of. */
const inTheWay = (o: Obstacle): boolean => !o.post && o.bottom - GAP < BASE_HEIGHT + WIRE_RADIUS;

const sameRoute = (a: Route, b: Route): boolean =>
  a.plan === b.plan && a.marks === b.marks && a.heights.every((h, i) => Math.abs(h - b.heights[i]) < SAME);

type Near = readonly { o: Obstacle; points: number[] }[];
type Under = { hop: Hop; under: number };
interface Worked {
  readonly route: Route;
  readonly near: Near;
  readonly hops: Under[];
  readonly unders: (Route | undefined)[];
}

type Stretch = readonly [number, number];
/** Whether two stretches of a wire are near enough for the height it's at in one to count in the other. */
const nearBy = (a: Stretch, b: Stretch): boolean => a[0] - b[1] < RING && b[0] - a[1] < RING;

/** Two wires meeting: which two, where, and who goes over. */
interface Meeting {
  readonly e: number;
  readonly l: number;
  readonly c: PairCrossing;
  /** The stretch of each, from and to (mm along it), that's close enough to the other to touch. */
  readonly onE: Stretch;
  readonly onL: Stretch;
  earlierOver: boolean;
  /** Neither goes over the other. */
  apart?: boolean;
}

function meeting(e: number, l: number, c: PairCrossing, pe: Plan, pl: Plan): Meeting {
  const stretch = (own: Hop | null, other: Hop | null, step: number): Stretch => {
    const at = [...(own ? [own.from * step, own.to * step] : []), ...(other ? other.along : [])];
    return [Math.min(...at), Math.max(...at)];
  };
  return {
    e,
    l,
    c,
    onE: stretch(c.earlier, c.later, pe.step),
    onL: stretch(c.later, c.earlier, pl.step),
    // Where only one of them has a stretch close enough to the other, that one goes on top.
    earlierOver: (c.earlierOver && !!c.earlier) || !c.later,
  };
}

/**
 * Wires that each go over the next, round to the first again, close by each other: there are no
 * heights they could lie at. The crossings in each such ring are settled again one at a time, the
 * surest first, and one that would close a ring is turned the other way. Where that would close one
 * too, neither wire goes over: better one small muddle than a tower.
 */
function breakRings(met: Meeting[]): void {
  /** The meetings each wire goes over another at. */
  const overs = new Map<number, number[]>();
  const put = (i: number): void => {
    const w = met[i].earlierOver ? met[i].e : met[i].l;
    const list = overs.get(w);
    if (list) list.push(i);
    else overs.set(w, [i]);
  };
  const take = (i: number): void => {
    const list = overs.get(met[i].earlierOver ? met[i].e : met[i].l)!;
    list.splice(list.indexOf(i), 1);
  };
  met.forEach((_, i) => put(i));
  /** The meetings that hold up the wire underneath at this one, so that this one has to be higher still. */
  const holds = (i: number): number[] => {
    const m = met[i];
    const [w, at] = m.earlierOver ? [m.l, m.onL] : [m.e, m.onE];
    return (overs.get(w) ?? []).filter((j) => j !== i && nearBy(met[j].e === w ? met[j].onE : met[j].onL, at));
  };
  /** Whether what holds this one up comes round to being held up by it. */
  const closes = (i: number): boolean => {
    const m = met[i];
    const [w, at] = m.earlierOver ? [m.e, m.onE] : [m.l, m.onL];
    const seen = new Set<number>([i]);
    const stack = holds(i);
    while (stack.length) {
      const j = stack.pop()!;
      if (seen.has(j)) continue;
      seen.add(j);
      const q = met[j];
      const [u, there] = q.earlierOver ? [q.l, q.onL] : [q.e, q.onE];
      if (u === w && nearBy(there, at)) return true;
      stack.push(...holds(j));
    }
    return false;
  };
  let look = met.map((_, i) => i);
  while (look.length) {
    const found = rings(look, holds);
    look = [];
    for (const ring of found) {
      ring.forEach(take);
      ring.sort((p, q) => met[q].c.sure - met[p].c.sure || p - q);
      for (const i of ring) {
        const m = met[i];
        if (closes(i)) {
          m.earlierOver = !m.earlierOver;
          if (!m.c.earlier || !m.c.later || m.c.sure === Infinity || closes(i)) {
            m.apart = true;
            continue;
          }
        }
        put(i);
        look.push(i);
      }
    }
  }
}

/** Groups of two or more of these that each lead round to all the others (Tarjan's strongly connected components). */
function rings(from: readonly number[], next: (i: number) => readonly number[]): number[][] {
  const among = new Set(from);
  const index = new Map<number, number>();
  const low = new Map<number, number>();
  const on = new Set<number>();
  const stack: number[] = [];
  const out: number[][] = [];
  for (const start of from) {
    if (index.has(start)) continue;
    const path: { i: number; to: number[]; k: number }[] = [];
    const enter = (i: number): void => {
      index.set(i, index.size);
      low.set(i, index.get(i)!);
      stack.push(i);
      on.add(i);
      path.push({ i, to: next(i).filter((j) => among.has(j)), k: 0 });
    };
    enter(start);
    while (path.length) {
      const p = path[path.length - 1];
      if (p.k < p.to.length) {
        const j = p.to[p.k++];
        if (!index.has(j)) enter(j);
        else if (on.has(j)) low.set(p.i, Math.min(low.get(p.i)!, index.get(j)!));
        continue;
      }
      path.pop();
      const up = path[path.length - 1];
      if (up) low.set(up.i, Math.min(low.get(up.i)!, low.get(p.i)!));
      if (low.get(p.i) !== index.get(p.i)) continue;
      const group = stack.splice(stack.lastIndexOf(p.i));
      for (const i of group) on.delete(i);
      if (group.length > 1) out.push(group);
    }
  }
  return out;
}

/**
 * Routes jumpers given in the order they were put down. They are first dressed into straight lanes
 * side by side (see harness.ts), which also says who goes over whom where two cross. A wire's end
 * coming up out of its hole goes under whatever is there. Then each wire is lifted over the ones it
 * goes over, where they really are.
 * Plans, bundles and crossings are kept between calls, so routing again after a small change is cheap.
 */
export class Router {
  private plans = new Map<string, Plan>();
  /** Crossings between two plans, the earlier one first. Plans are kept while in use, so these go with them. */
  private pairs = new WeakMap<Plan, WeakMap<Plan, PairCrossing[]>>();
  private parts = '';
  private near = new Map<string, Near>();
  /**
   * Each wire's routes last time, with what each was worked out from, to hand back while none of
   * that changes. A wire routed twice (in a ring of wires under each other) keeps both.
   */
  private last = new Map<string, Worked[]>();
  /** The wires on the board as last dressed. */
  private dressed: Dressing = { key: '', parts: '', given: [], wires: [] };
  /** That one and those before it, the last one first. */
  private lately: Dressing[] = [];
  /** What the wires are being dressed for on another thread; '' for nothing. */
  private asked = '';
  private marks = new Map<string, Mark[]>();
  /** The legs each dressed wire goes round, with the parts as `legsOf` says. */
  private legs = new WeakMap<Dressed, Post[]>();
  private legsOf = '';

  /**
   * With a `dresser`, many wires are dressed in its time: they lie where they lay till then, and `again` is called for
   * them to be routed again. Without one they're dressed there and then.
   */
  constructor(
    private readonly dresser: Dresser | null = null,
    private readonly again: () => void = () => undefined,
  ) {}

  route(wires: readonly RouteInput[], obstacles: readonly Obstacle[]): Route[] {
    const n = wires.length;
    const plans = new Map<string, Plan>();
    const planFor = (
      key: string,
      path: readonly V[],
      round?: readonly number[],
      ranks?: readonly number[],
      legs?: readonly Post[],
    ): Plan => {
      const p = plans.get(key) ?? this.plans.get(key) ?? planOf(path, round, ranks, legs);
      plans.set(key, p);
      return p;
    };
    const given = wires.map(pathKey);
    const posts = obstacles.flatMap((o) => (o.post ? [o.post] : []));
    const dressed = this.dress(wires, given, obstacles, posts);
    const keys = given.slice();
    const marks: (Mark[] | undefined)[] = new Array(n);
    const markCache = new Map<string, Mark[]>();
    const plan = wires.map((w, k) => {
      const d = dressed[k];
      if (!d) return planFor(given[k], w.path);
      // One being drawn or dragged goes over all the rest.
      const ranks = w.loose || w.open ? d.ranks.map((r) => r + ON_TOP) : d.ranks;
      let legs = this.legs.get(d);
      if (!legs) this.legs.set(d, (legs = legsIn(d, posts)));
      let key = `${given[k]}>${ranks.join()}>${legs.map((p) => `${f2(p.x)},${f2(p.z)}`).join()}>`;
      d.points.forEach((p, i) => {
        key += `${Math.round(p.x * 1000)},${Math.round(p.z * 1000)},${Math.round(d.radii[i] * 100)};`;
      });
      keys[k] = key;
      const p = planFor(
        key,
        d.points.map((q) => new THREE.Vector3(q.x, H, q.z)),
        d.radii,
        ranks,
        legs,
      );
      // The same list for the same route, so the route isn't worked out again.
      const mk = markCache.get(key) ?? this.marks.get(key) ?? marksOf(w.path, p);
      markCache.set(key, mk);
      marks[k] = mk;
      return p;
    });
    this.marks = markCache;
    this.plans = plans;

    // Only wires whose bounds overlap can cross: sweep along x to find them.
    const met: Meeting[] = [];
    const byX = plan.map((_, k) => k).sort((a, b) => plan[a].minX - plan[b].minX || a - b);
    for (let a = 0; a < n; a++) {
      const i = byX[a];
      for (let b = a + 1; b < n && plan[byX[b]].minX - TOUCH <= plan[i].maxX; b++) {
        const j = byX[b];
        if (!overlaps(plan[i], plan[j], TOUCH)) continue;
        const e = Math.min(i, j);
        const l = Math.max(i, j);
        let row = this.pairs.get(plan[e]);
        if (!row) this.pairs.set(plan[e], (row = new WeakMap()));
        let pair = row.get(plan[l]);
        if (!pair) row.set(plan[l], (pair = pairHops(plan[e], !!wires[e].open, plan[l], !!wires[l].open)));
        for (const c of pair) met.push(meeting(e, l, c, plan[e], plan[l]));
      }
    }

    const hops: Under[][] = wires.map(() => []);
    breakRings(met);
    for (const { e, l, c, earlierOver, apart } of met) {
      if (apart) continue;
      if (earlierOver) hops[e].push({ hop: c.earlier!, under: l });
      else hops[l].push({ hop: c.later!, under: e });
    }

    const parts = obstacles.map((o) => o.key).join('|');
    const oldNear = parts === this.parts ? this.near : new Map<string, Near>();
    const nearMap = new Map<string, Near>();
    const near = plan.map((p, k) => {
      const found = nearMap.get(keys[k]) ?? oldNear.get(keys[k]) ?? blockers(p, obstacles, !!wires[k].open);
      nearMap.set(keys[k], found);
      return found;
    });
    this.parts = parts;
    this.near = nearMap;

    // Each wire is worked out from the ones it goes over as they lie so far (on the board, to begin
    // with), and again while any of those has changed since.
    const routes: (Route | undefined)[] = new Array(n);
    const last = new Map<string, Worked[]>();
    const used = new Array<Worked>(n);
    const place = (k: number): void => {
      const unders = hops[k].map((h) => routes[h.under]);
      const same = (w: Worked): boolean =>
        w.route.plan === plan[k] &&
        w.route.marks === marks[k] &&
        w.near === near[k] &&
        w.hops.length === hops[k].length &&
        w.hops.every((h, i) => h.hop === hops[k][i].hop && w.unders[i] === unders[i]);
      const now = last.get(keys[k]) ?? [];
      let found = now.find(same) ?? this.last.get(keys[k])?.find(same);
      if (!found) {
        const lie = heights(plan[k], hops[k], unders, near[k]);
        const worked: Route = marks[k] ? { ...lie, marks: marks[k] } : lie;
        // Where it comes to lie as it did before, it's handed back as it was: then the wires over it
        // needn't be worked out again, and theirs, and so on across the desk.
        const alike = [...now, ...(this.last.get(keys[k]) ?? [])].find((w) => sameRoute(w.route, worked));
        const route = alike?.route ?? worked;
        found = { route, near: near[k], hops: hops[k], unders };
      }
      if (!now.includes(found)) now.push(found);
      last.set(keys[k], now);
      used[k] = found;
      routes[k] = found.route;
    };
    for (let k = 0; k < n; k++) place(k);
    for (let pass = 1; pass < PASSES; pass++) {
      let changed = false;
      for (let k = 0; k < n; k++) {
        if (!hops[k].some((h, i) => used[k].unders[i] !== routes[h.under])) continue;
        place(k);
        changed = true;
      }
      if (!changed) break;
    }
    this.last = last;
    return routes as Route[];
  }

  /**
   * Dresses the wires (null for a lead up in the air). One being drawn or dragged is dressed by
   * itself and laid over the others. They keep the lanes they had, the one it left among them still
   * free, until it is put down.
   */
  private dress(
    wires: readonly RouteInput[],
    given: readonly string[],
    obstacles: readonly Obstacle[],
    posts: readonly Post[],
  ): (Dressed | null)[] {
    const settled: number[] = [];
    const out: (Dressed | null)[] = wires.map((w, k) => {
      if (inAir(w)) return null;
      if (w.loose || w.open) return dress([w], [], [])[0];
      settled.push(k);
      return null;
    });
    const blocks: Block[] = obstacles.filter(inTheWay);
    const at = settled.map((k) => given[k]);
    const parts = obstacles.map((o) => (o.post || inTheWay(o) ? o.key : '')).join('|');
    const key = `${at.join('|')}#${parts}`;
    if (parts !== this.legsOf) {
      this.legsOf = parts;
      this.legs = new WeakMap();
    }
    const lay = (lanes: readonly (Dressed | null)[]): (Dressed | null)[] => {
      settled.forEach((k, i) => (out[k] = lanes[i]));
      return out;
    };
    const kept = this.keep(at);
    const fresh = kept.filter((d) => d === undefined).length;
    // Before looking at those from lately: without the one that's held, they may have been laid out some other way.
    if (!fresh && settled.length < wires.length && parts === this.dressed.parts) return lay(kept as (Dressed | null)[]);
    const before = this.lately.find((d) => d.key === key);
    if (before) {
      this.asked = '';
      this.dressed = before;
      return lay(before.wires);
    }
    const drawn = settled.map((k) => wires[k]);
    const done = (now: (Dressed | null)[]): void => {
      this.asked = '';
      this.dressed = { key, parts, given: at, wires: now };
      this.lately = [this.dressed, ...this.lately].slice(0, KEPT);
    };
    // Mostly wires that weren't there is another circuit, which has no lanes to lie in meanwhile.
    if (this.dresser && settled.length >= MANY && fresh <= settled.length / 2) {
      if (this.asked !== key) {
        this.asked = key;
        this.dresser.dress(drawn, blocks, posts, (now) => {
          if (this.asked !== key) return;
          done(now);
          this.again();
        });
      }
      return lay(kept.map((d, i) => (d === undefined ? onTop(drawn[i]) : d)));
    }
    done(dress(drawn, blocks, posts));
    return lay(this.dressed.wires);
  }

  /** The lanes these wires had when last dressed: undefined for one that wasn't there. */
  private keep(given: readonly string[]): (Dressed | null | undefined)[] {
    const had = new Map<string, (Dressed | null)[]>();
    this.dressed.given.forEach((g, i) => {
      const list = had.get(g);
      if (list) list.push(this.dressed.wires[i]);
      else had.set(g, [this.dressed.wires[i]]);
    });
    return given.map((g) => had.get(g)?.shift());
  }
}

/** The wires on the board as dressed once, and all that was worked out from. */
interface Dressing {
  key: string;
  parts: string;
  given: string[];
  wires: (Dressed | null)[];
}

/** A wire dressed by itself, to lie over the rest till it has a lane among them. */
function onTop(w: RouteInput): Dressed | null {
  const d = dress([w], [], [])[0];
  return d && { ...d, ranks: d.ranks.map((r) => r + ON_TOP) };
}

/** The parts near a wire, each with the points of it that come within a wire's thickness of it. */
function blockers(plan: Plan, obstacles: readonly Obstacle[], open: boolean): Near {
  const first = Math.ceil(END_CLEAR / (plan.step || 1));
  const last = plan.x.length - 1 - (open ? 0 : first);
  const near: { o: Obstacle; points: number[] }[] = [];
  for (const o of obstacles) {
    // It goes round a leg, and under where it's bent, but never over.
    if (o.post) continue;
    const r = CLEAR;
    if (!overlaps(plan, o, r)) continue;
    const points: number[] = [];
    for (const c of plan.chunks) {
      if (!overlaps(c, o, r)) continue;
      for (let i = Math.max(c.from, first); i <= Math.min(c.to, last); i++) {
        if (points[points.length - 1] !== i && o.distance(plan.x[i], plan.z[i]) < r) points.push(i);
      }
    }
    if (points.length) near.push({ o, points });
  }
  return near;
}

/**
 * A wire's heights: over the wires it has to clear, where they really are, and over the parts in its
 * way. It hugs what it goes over: over a wire's side, or a part's edge, its underside only has to
 * clear the round of it, so it comes down beside it.
 */
function heights(plan: Plan, hops: readonly Under[], unders: readonly (Route | undefined)[], near: Near): Route {
  const n = plan.x.length;
  // A wire it would go over that is already up in the air there (over a part, or over other wires)
  // with room under it, it passes under instead, unless it has to be up there itself.
  const under = hops.map((_, k) => {
    const route = unders[k];
    if (!route) return false;
    const { hop } = hops[k];
    for (let i = hop.from; i <= hop.to; i++) {
      if (lowNear(route, hop.along[i - hop.from], TOUCH) < BASE_HEIGHT + STACK - 1e-6) return false;
    }
    return true;
  });
  const need = new Float64Array(n).fill(BASE_HEIGHT);
  const over = (k: number): void => {
    const { hop } = hops[k];
    const route = unders[k];
    for (let i = hop.from; i <= hop.to; i++) {
      // The highest it gets anywhere close by, in case it's climbing there.
      const below = route ? peakNear(route, hop.along[i - hop.from], TOUCH) : BASE_HEIGHT;
      const d = Math.min(hop.gap[i - hop.from], STACK);
      need[i] = Math.max(need[i], below + Math.sqrt(STACK * STACK - d * d));
    }
  };
  for (let k = 0; k < hops.length; k++) if (!under[k]) over(k);
  /** Whether it fits under each wire it passes under, as it lies now; goes over those it doesn't. */
  const fits = (h: Float64Array): boolean => {
    let ok = true;
    for (let k = 0; k < hops.length; k++) {
      if (!under[k]) continue;
      const { hop } = hops[k];
      for (let i = hop.from; i <= hop.to; i++) {
        const d = Math.min(hop.gap[i - hop.from], STACK);
        if (h[i] + Math.sqrt(STACK * STACK - d * d) > lowNear(unders[k]!, hop.along[i - hop.from], TOUCH) + 1e-6) {
          under[k] = false;
          over(k);
          ok = false;
          break;
        }
      }
    }
    return ok;
  };
  // Climbing over one thing can bring it up against another, so keep raising it until it's clear
  // of everything.
  let lids: Lid[] = [];
  let h = settle(need, plan.step);
  for (let pass = 0; pass < CLIMBS; pass++) {
    let raised = false;
    for (const { o, points } of near) {
      const lid = o.bottom - GAP - WIRE_RADIUS;
      if (lid >= BASE_HEIGHT && !lids.some((l) => l.lid === lid && l.from <= points[0] && l.to >= points.at(-1)!)) {
        // Up in the air where there's room under: down it comes, unless something else holds it up there.
        const under: Lid = { from: points[0], to: points.at(-1)!, lid };
        if (points.some((i) => h[i] > lid) && need.every((v, i) => v <= headroom(under, i, plan.step))) {
          lids.push(under);
          raised = true;
        }
      }
      for (const i of points) {
        if (lids.some((l) => l.lid <= lid && i >= l.from && i <= l.to)) continue;
        const d = o.distance(plan.x[i], plan.z[i]);
        if (d >= CLEAR) continue;
        const clear = o.top + Math.sqrt(CLEAR * CLEAR - d * d);
        if (h[i] + WIRE_RADIUS > o.bottom - GAP && h[i] < clear - 1e-6 && need[i] < clear - 1e-6) {
          need[i] = clear;
          raised = true;
        }
      }
    }
    if (!fits(h)) raised = true;
    if (!raised) break;
    // Raised over something else since, it may not get down in time any more.
    lids = lids.filter((l) => need.every((v, i) => v <= headroom(l, i, plan.step)));
    h = dive(settle(need, plan.step), need, lids, plan.step);
  }
  return { plan, heights: h };
}
