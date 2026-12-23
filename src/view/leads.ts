// Where the leads to the bench instruments run. They're flexible: one comes straight out of its post, drops to
// the desk, goes round whatever instruments are in the way, climbs onto the board and comes down into its hole
// from above, over the jumpers there and over the leads put down before it. Wires on the board are in routing.ts.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../engine/breadboard';
import { planOf, STACK, WIRE_RADIUS, type Obstacle, type Plan, type Route } from './routing';

type V = THREE.Vector3;
/** `bend`: how wide a lead bends there, if not the usual. */
type Spot = { readonly x: number; readonly z: number; readonly bend?: number };

/** An area seen from above. */
export interface Area {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Height of a lead's centre where it lies on the desk, and where it hangs over a board, clear of small parts. */
const ON_DESK = WIRE_RADIUS + 0.05;
const OVER_BOARD = H + 5.5;
/** How far a lead comes straight out of its post before it turns, mm. */
const OUT = 16;
/** Room it leaves going round an instrument, and between it and the next one round the same corner. */
const ROOM = 9;
const LANES = 2.4;
/** How wide it bends by itself, and where it was given a bend, which it stays near. */
const ROUND = 26;
const ROUND_BEND = 7;
/** How far along it has come down from its post to the desk. */
const FALL = 48;
/** The steepest it climbs, rise per mm along it, and how far its climbs are rounded off, mm. */
const SLOPE = 0.75;
const SOFTEN = 7;
/** How far above another wire it goes: more than on the board, as either may be climbing where they cross. */
const OVER = STACK * Math.hypot(1, SLOPE);
/** Nearer than this, centre to centre, two wires touch. */
const TOUCH = 2 * WIRE_RADIUS - 0.06;
/** What stands on the desk and is taller than this, mm, is gone round; anything lower, over. */
const WALL = H + 10;

/** An end on a bench instrument's binding post rather than in a board: posts stand well above the board. */
export const onPost = (p: V): boolean => p.y > H + 2;
/** Whether a wire runs to a bench instrument, so it's drawn as a flexible lead. */
export const isLead = (a: V, b: V): boolean => onPost(a) || onPost(b);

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

/** Whether the straight line from p to q goes through an area with `room` round it. */
function through(p: Spot, q: Spot, a: Area, room: number): boolean {
  let [from, to] = [0, 1];
  for (const [o, d, low, high] of [
    [p.x, q.x - p.x, a.minX - room, a.maxX + room],
    [p.z, q.z - p.z, a.minZ - room, a.maxZ + room],
  ]) {
    if (Math.abs(d) < 1e-9) {
      if (o <= low + 1e-6 || o >= high - 1e-6) return false;
      continue;
    }
    const [s, t] = [(low - o) / d, (high - o) / d];
    from = Math.max(from, Math.min(s, t));
    to = Math.min(to, Math.max(s, t));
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
    .map((a, k) => ({ a, k, room: Math.min(ROOM, outside(p, a) - 0.5, outside(q, a) - 0.5) }))
    .filter((w) => w.room > 0);
  const clear = (s: Spot, t: Spot): boolean => !near.some(({ a, room }) => through(s, t, a, room));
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
  return way;
}

/**
 * Where a lead has come straight out of its post. On the face of an instrument that's lying down (see pose.ts), that's
 * past the bottom edge, so it hangs down off the face and isn't laid across the screen.
 */
function outOf(p: V, walls: readonly Area[]): Spot {
  const on = walls.find((a) => outside(p, a) === 0);
  return { x: p.x, z: Math.max(p.z + OUT, on ? on.maxZ + ROOM : -Infinity) };
}

/** The path with its corners bent as wide as there's room for, as points close together. */
function rounded(path: readonly Spot[]): Spot[] {
  const n = path.length;
  const long = path.slice(1).map((p, i) => Math.hypot(p.x - path[i].x, p.z - path[i].z));
  // How far before and after each corner its bend starts and ends. Where two bends want more than there is between
  // them, each gives up as much of its own.
  const trim = path.map((p, k) => {
    if (k === 0 || k === n - 1) return 0;
    const [a, c] = [path[k - 1], path[k + 1]];
    const turn = Math.abs(
      Math.atan2(
        (p.x - a.x) * (c.z - p.z) - (p.z - a.z) * (c.x - p.x),
        (p.x - a.x) * (c.x - p.x) + (p.z - a.z) * (c.z - p.z),
      ),
    );
    return (p.bend ?? ROUND) * Math.tan(Math.min(turn, 2.4) / 2);
  });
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
    for (let i = 0; i <= 10; i++) {
      const [t, u] = [i / 10, 1 - i / 10];
      out.push({ x: u * u * s.x + 2 * u * t * b.x + t * t * e.x, z: u * u * s.z + 2 * u * t * b.z + t * t * e.z });
    }
  }
  out.push(path[n - 1]);
  return out.filter((p, i) => !i || Math.hypot(p.x - out[i - 1].x, p.z - out[i - 1].z) > 1e-6);
}

// ---- heights ----

/** `v` smoothed, twice, over this many points either way. */
function smooth(v: Float64Array, half: number): Float64Array {
  for (let pass = 0; pass < 2; pass++) {
    const was = v;
    v = was.map((_, i) => {
      let sum = 0;
      for (let j = i - half; j <= i + half; j++) sum += was[Math.max(0, Math.min(was.length - 1, j))];
      return sum / (2 * half + 1);
    });
  }
  return v;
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
  const crossed = meets(plan, leads);
  const half = Math.max(1, Math.round(SOFTEN / (plan.step || 1) / 2));
  const settle = (): Float64Array => {
    // Each climb starts early enough that smoothing it can't take it below what it needs.
    const h = need.map((_, i) => {
      let m = 0;
      for (let j = Math.max(0, i - 2 * half); j <= Math.min(n - 1, i + 2 * half); j++) m = Math.max(m, need[j]);
      return m;
    });
    const fall = SLOPE * plan.step;
    for (let i = 1; i < n; i++) h[i] = Math.max(h[i], h[i - 1] - fall);
    for (let i = n - 2; i >= 0; i--) h[i] = Math.max(h[i], h[i + 1] - fall);
    const lies = smooth(h, half);
    // Level as it leaves a post, then down, but never below what it has to clear once it's out of the post.
    const leave = (p: V, last: boolean): void => {
      for (let i = 0; i < n; i++) {
        const along = i * plan.step;
        const t = Math.min(1, along / Math.min(FALL, plan.length || 1));
        const still = (1 - t) ** 2 * (1 + 2 * t);
        const at = last ? n - 1 - i : i;
        const floor = p.y + (need[at] - p.y) * Math.min(1, along / 4);
        lies[at] = Math.max(p.y * still + lies[at] * (1 - still), need[at] > p.y ? floor : need[at]);
      }
    };
    if (onPost(a)) leave(a, false);
    if (!open && onPost(b)) leave(b, true);
    return lies;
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
      need[i] = to;
      raised = true;
    };
    // Over another lead, or under it where that one is still up in the air.
    for (const [i, height] of crossed) if (h[i] > height - OVER && h[i] < height + OVER) raise(i, height + OVER);
    for (const o of near) {
      const clear = o.top + WIRE_RADIUS + 0.1;
      for (let i = 0; i < n; i++) {
        if (h[i] >= clear || h[i] + WIRE_RADIUS < o.bottom - 0.1) continue;
        if (o.distance(plan.x[i], plan.z[i]) <= WIRE_RADIUS + 0.1) raise(i, clear);
      }
    }
    if (!raised) break;
    h = settle();
  }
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
  private last: Laid[] = [];

  route(leads: readonly LeadInput[], desk: Desk): Route[] {
    const walls = wallsOf(desk.obstacles);
    /** Each lead's stops: what it was given, with a point out in front of each post, and the corners between. */
    const ways = leads.map(({ path, open }) => {
      const [a, b] = [path[0], path[path.length - 1]];
      const stops: Spot[] = path.slice(1, -1).map(({ x, z }) => ({ x, z, bend: ROUND_BEND }));
      if (onPost(a)) stops.unshift(outOf(a, walls));
      else stops.unshift(a);
      if (!open && onPost(b)) stops.push(outOf(b, walls));
      else stops.push(b);
      return stops.flatMap((p, k) => (k ? [...wayRound(stops[k - 1], p, walls), p] : [p]));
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
