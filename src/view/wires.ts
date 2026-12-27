// Jumper wires: cut to length, bent down into their holes and lying flat on the board, hopping
// over wires and parts in their way (see routing.ts). A wire can bend through points on its way,
// with rounded corners there. Wires are merged into one mesh per colour to keep draw calls low.
// The wire being drawn shows as a ghost, with the wires around it already making way for it.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BOARD_HEIGHT as H } from '../engine/breadboard';
import type { HoleRef, Id, WireColor, WireDoc } from '../engine/circuit';
import { owned, ribbon, roundCorners, tube } from './geometry';
import { grounded } from './grounding';
import { CLASSIC_BASE_HEIGHT, CLASSIC_WIRE_RADIUS, ClassicRouter } from './classic-routing';
import type { Dresser } from './dress-thread';
import {
  ghostify,
  palette,
  ribbonDepthMaterial,
  setRibbonRadius,
  setWireShade,
  inked,
  tinMaterial,
  wireMaterial,
  WIRE_HEX,
} from './materials';
import { holeTop, isLead, leadRun, Leads, onPost, type Area } from './leads';
import { BASE_HEIGHT, heightAt, markAlong, Router, WIRE_RADIUS, type Obstacle, type Route } from './routing';
import { Swing } from './swing';
import type { WireLook } from './wire-look';

export { WIRE_RADIUS, type Obstacle } from './routing';

/**
 * How wires are laid out. Tidy: thin wires that lie side by side in bundles, one wire high where they
 * cross. Classic: the layout from before bundles, each wire on its own and a little thicker.
 */
export type WireStyle = 'tidy' | 'classic';
const STYLE: Record<WireStyle, { radius: number; base: number; drop: number; most: number }> = {
  tidy: { radius: WIRE_RADIUS, base: BASE_HEIGHT, drop: 0.9, most: 2.2 },
  classic: { radius: CLASSIC_WIRE_RADIUS, base: CLASSIC_BASE_HEIGHT, drop: 1.1, most: 2.4 },
};
let style = STYLE.tidy;

/** The style wires are first laid out in, before the desk is built (so they aren't laid out twice). */
export function startWireStyle(s: WireStyle): void {
  style = STYLE[s];
  setRibbonRadius(style.radius);
  setWireShade(s === 'tidy');
}

type V = THREE.Vector3;

const BARE_RADIUS = 0.3;
/** Insulation is stripped just above the hole. */
const STRIP = 0.3;
const STRIP_AT = H + STRIP;
const HOLE_DEPTH = 3.2;
/** The shortest run (mm) that gets a handle in its middle: about three holes, so it sits clear of the handles at its ends. */
const MID_HANDLE_MIN_RUN = 7;
/** Sides of a wire drawn as a round tube. */
const SIDES = 12;
/**
 * The same with a great many wires, which are seen from further off: a third less to draw. It changes at one
 * count going up and another coming down, so the wires aren't all made again with every one put in and out.
 */
const SIDES_MANY = 8;
const MANY = 300;
const NOT_MANY = 240;
/** And while one swings over between 2D and 3D, drawn anew in every frame. */
const SIDES_SWINGING = 8;

/**
 * How wires are drawn. Smooth: round tubes following the route closely. Fast: flat strips shaded
 * to look round (see ribbon in geometry.ts) on a coarser path, a fraction of the triangles for a
 * big circuit on a laptop's graphics.
 */
export type WireQuality = 'smooth' | 'fast';
const QUALITY: Record<WireQuality, { tolerance: number; steps: number; ribbon: boolean }> = {
  // tolerance: how far (mm) the drawn path may stray from where the wire runs, so straight-ish
  // stretches need few points; steps: points on each bend out of a hole.
  smooth: { tolerance: 0.015, steps: 7, ribbon: false },
  fast: { tolerance: 0.06, steps: 4, ribbon: true },
};
let quality = QUALITY.smooth;

// ---- wire shape ----

interface WireShape {
  insulation: V[];
  bareA: V[];
  bareB: V[];
}

/** Splits a polyline where it first rises above `y`: [the part below, the rest from the crossing on]. */
function cutAbove(points: V[], y: number): [V[], V[]] {
  for (let i = 1; i < points.length; i++) {
    if (points[i].y > y) {
      const p = points[i - 1];
      const q = points[i];
      const c = p.clone().lerp(q, Math.max(0, Math.min(1, (y - p.y) / (q.y - p.y))));
      return [
        [...points.slice(0, i), c],
        [c, ...points.slice(i)],
      ];
    }
  }
  return [points, []];
}

/**
 * A flexible lead to a bench instrument or an Uno: out of its post (or up out of its hole with a bare tip), along its
 * route, and into the post or hole at the other end. One still being drawn stops in the air at its last point.
 * Only the turns at its holes are rounded off: rounding the hops would sink them into the wires they clear.
 */
function leadShape(a: V, b: V, bends: readonly V[], route: Route | null, open: boolean): WireShape {
  const tip = (p: V): V => new THREE.Vector3(p.x, holeTop(p) + STRIP + 0.6, p.z);
  const pin = (p: V): V[] => [tip(p), new THREE.Vector3(p.x, holeTop(p) - HOLE_DEPTH, p.z)];
  const [holeA, holeB] = [!onPost(a), !open && !onPost(b)];
  const run = route ? simplify(leadRun(route), quality.tolerance) : [a, ...bends, b].map((p) => p.clone());
  const points = [...(holeA ? [tip(a)] : []), ...run, ...(holeB ? [tip(b)] : [])];
  const last = holeB ? points.length - 2 : -1;
  return {
    insulation: roundCorners(points, (i) => ((holeA && i === 1) || i === last ? 3.2 : 0), 5),
    bareA: holeA ? pin(a) : [],
    bareB: holeB ? pin(b) : [],
  };
}

/** A quadratic curve from p to q, turning at c: how a wire rounds the corner out of its hole. */
function turn(out: V[], p: V, c: V, q: V, steps = quality.steps): void {
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const u = 1 - t;
    out.push(
      new THREE.Vector3()
        .addScaledVector(p, u * u)
        .addScaledVector(c, 2 * u * t)
        .addScaledVector(q, t * t),
    );
  }
}

/** Leaves out points lying (within `tolerance`) on the line between their neighbours: a flat run needs only its ends. */
function simplify(points: V[], tolerance: number): V[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const line = new THREE.Line3();
  const on = new THREE.Vector3();
  const todo: [number, number][] = [[0, points.length - 1]];
  while (todo.length) {
    const [i, j] = todo.pop()!;
    line.set(points[i], points[j]);
    let worst = -1;
    let far = tolerance;
    for (let k = i + 1; k < j; k++) {
      const d = line.closestPointToPoint(points[k], true, on).distanceTo(points[k]);
      if (d > far) {
        far = d;
        worst = k;
      }
    }
    if (worst < 0) continue;
    keep[worst] = 1;
    todo.push([i, worst], [worst, j]);
  }
  return points.filter((_, k) => keep[k]);
}

/** A jumper along its route: up out of hole a, along, and down into hole b, unless it's still being drawn and stops in the air. */
function jumperShape(a: V, b: V, route: Route, open: boolean): WireShape {
  const { plan, heights } = route;
  const n = heights.length;
  const length = plan.length;
  const at = (s: number): V => {
    const f = plan.step > 0 ? Math.max(0, Math.min(n - 1, s / plan.step)) : 0;
    const i = Math.min(n - 2, Math.floor(f));
    const t = f - i;
    return new THREE.Vector3(
      plan.x[i] + (plan.x[i + 1] - plan.x[i]) * t,
      heightAt(route, s),
      plan.z[i] + (plan.z[i + 1] - plan.z[i]) * t,
    );
  };
  // Tight bends where it comes out of its holes, a little wider the higher it has to climb.
  const drop = (h: number): number =>
    Math.min(style.drop + (h - style.base) * 0.25, style.most, open ? length : length / 2);
  const first = heights[0];
  const last = heights[n - 1];
  const dropA = drop(first);
  const dropB = open ? 0 : drop(last);
  const line = [new THREE.Vector3(a.x, H - HOLE_DEPTH, a.z)];
  turn(line, new THREE.Vector3(a.x, first - dropA, a.z), new THREE.Vector3(a.x, first, a.z), at(dropA));
  for (let i = 1; i < n - 1; i++) {
    const s = i * plan.step;
    if (s > dropA && s < length - dropB) line.push(new THREE.Vector3(plan.x[i], heights[i], plan.z[i]));
  }
  if (open) line.push(at(length));
  else {
    turn(line, at(length - dropB), new THREE.Vector3(b.x, last, b.z), new THREE.Vector3(b.x, last - dropB, b.z));
    line.push(new THREE.Vector3(b.x, H - HOLE_DEPTH, b.z));
  }
  const path = simplify(line, quality.tolerance);
  const [bareA, rest] = cutAbove(path, STRIP_AT);
  if (open) return { insulation: rest, bareA, bareB: [] };
  const [bareB, insulation] = cutAbove(rest.slice().reverse(), STRIP_AT);
  return { insulation: insulation.reverse(), bareA, bareB };
}

/** A jumper along its route, or a lead to a bench instrument or an Uno. */
export function wireShape(a: V, b: V, bends: readonly V[], route: Route | null, open = false): WireShape {
  if (isLead(a, b)) return leadShape(a, b, bends, route, open);
  return route ? jumperShape(a, b, route, open) : { insulation: [], bareA: [], bareB: [] };
}

/** The stripped ends; a lead has only the one at the board. */
function bareGeometry(shape: WireShape): THREE.BufferGeometry {
  const ends = [shape.bareA, shape.bareB].filter((p) => p.length > 1).map((p) => tube(p, BARE_RADIUS, 6, false));
  return (ends.length && mergeGeometries(ends)) || new THREE.BufferGeometry();
}

/** The bends of a wire as points on the board surface. */
export const bendPoints = (w: WireDoc): V[] => (w.points ?? []).map((p) => new THREE.Vector3(p.x, H, p.z));

const pathKey = (path: readonly V[]): string =>
  path.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`).join(';');

/** A wire being drawn or dragged, shown as a ghost of what it'll look like put down. */
export interface PendingWire {
  /** Its ends with its bends between. */
  path: readonly V[];
  color: WireColor;
  /** It stops at its last point, where it'll bend next, rather than going into a hole there. */
  open?: boolean;
  /** Drawn red when it can't go there. */
  valid?: boolean;
  /** Its place among the wires, which settles who goes over whom where it crosses one; last if left out. */
  index?: number;
}

const ghostMaterials = new Map<WireColor, THREE.Material>();
function ghostInsulation(color: WireColor): THREE.Material {
  let m = ghostMaterials.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color: WIRE_HEX[color],
      roughness: 0.5,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    ghostMaterials.set(color, m);
  }
  return m;
}
const ghostTin = new THREE.MeshStandardMaterial({
  color: 0xc4c8ce,
  metalness: 0.6,
  roughness: 0.4,
  transparent: true,
  opacity: 0.5,
  depthWrite: false,
});
/** How far (mm) a selected wire's halo stands out from it. */
const HALO = 0.16;

// Where a click puts the next bend: a dot like the bend handles on a selected wire.
const markGeometry = new THREE.SphereGeometry(0.95, 16, 10);
const markRing = inked(new THREE.MeshBasicMaterial({ depthTest: false }), 'mark');
const markFill = inked(new THREE.MeshBasicMaterial({ depthTest: false }), 'accent');

interface Placed {
  doc: WireDoc;
  a: V;
  b: V;
  bends: V[];
}

interface Entry extends Placed {
  /** Where it runs. */
  route: Route | null;
  /**
   * The colour its insulation was merged under. Kept apart from doc.color: a recolour changes the
   * doc in place, and the old colour's mesh still has to be told to drop it.
   */
  color: WireColor;
  shape: WireShape;
  insulation: THREE.BufferGeometry;
  bare: THREE.BufferGeometry;
  /** Round its insulation with room to pick it: a ray that misses this misses the wire. */
  box: THREE.Box3;
}

/** The dot marking a hidden wire's hole: about as wide as the wire, lying flat. */
const endDot = new THREE.CircleGeometry(0.75, 20).rotateX(-Math.PI / 2);
const endMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });

/** How near (mm) a ray has to pass a wire's centre line to pick it. */
const pickReach = (): number => style.radius + 0.35;

function buildEntry(w: Placed, route: Route | null, sides: number): Entry {
  const shape = wireShape(w.a, w.b, w.bends, route);
  return {
    ...w,
    route,
    color: w.doc.color,
    shape,
    insulation: quality.ribbon ? ribbon(shape.insulation) : tube(shape.insulation, style.radius, sides),
    bare: bareGeometry(shape),
    box: new THREE.Box3().setFromPoints(shape.insulation).expandByScalar(pickReach()),
  };
}

function disposeEntry(e: Entry): void {
  e.insulation.dispose();
  e.bare.dispose();
}

const sameRoute = (r: Route | null, s: Route | null): boolean =>
  r === s ||
  (!!r &&
    !!s &&
    r.plan === s.plan &&
    r.heights.length === s.heights.length &&
    r.heights.every((h, i) => Math.abs(h - s.heights[i]) < 1e-6));

/** A mesh of wires' insulation; ribbons turn to face the light when they cast their shadows. */
function insulationMesh(geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  if (quality.ribbon) {
    mesh.customDepthMaterial = ribbonDepthMaterial;
    // Its bounds are worked out from the centre lines, a wire's radius short of its edges.
    mesh.frustumCulled = false;
  }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // LEDs' light gets round a wire (see grounding.ts).
  mesh.userData.thin = true;
  return mesh;
}

export class WireLayer {
  readonly group = new THREE.Group();
  /** Every wire, stripped ends and all: hidden while wires are out of sight (Hide wires, or H held). */
  private readonly body = new THREE.Group();
  /** While wires are hidden, a dot in each wire's colour on the holes it uses. */
  private ends: THREE.InstancedMesh | null = null;
  private entries = new Map<Id, Entry>();
  private dresser: Dresser | null = null;
  private settled: () => void = () => undefined;
  private router: Router | ClassicRouter = this.makeRouter();
  private placed: Placed[] = [];
  private readonly leads = new Leads();
  /** What the wires on the boards have to clear, and what the leads do. */
  private obstacles: readonly Obstacle[] = [];
  private forLeads: readonly Obstacle[] = [];
  private boards: readonly Area[] = [];
  private pending: PendingWire | null = null;
  private pendingKey = '';
  private ghost: THREE.Group | null = null;
  /** Every wire of a colour; everyone's stripped ends; or, with their electricity showing, every wire there is. */
  private merged = new Map<WireColor | 'bare' | 'look', THREE.Mesh>();
  private look: WireLook | null = null;
  private hoverId: Id | null = null;
  private selected = new Set<Id>();
  /** The wire with a bend being dragged. */
  private held: Id | null = null;
  private sleeves: THREE.Mesh[] = [];
  /** What the wires were last laid out from: their ends, bends and colours in order, and the parts in their way. */
  private signature = '';
  /** How round the wires are drawn just now. */
  private sides = SIDES;
  /** The wires as they were when the view set off to 2D or 3D, and those that run another way now, on their way there. */
  private before: Map<Id, Entry> | null = null;
  private swinging = new Map<Id, { swing: Swing; line: V[]; mesh: THREE.Mesh | null }>();

  constructor() {
    this.group.add(this.body);
  }

  /**
   * Has many wires dressed by `dresser`, in its own time, so an edit needn't wait for it. `settled` is called each time
   * they've come to lie where they belong.
   */
  dressWith(dresser: Dresser, settled: () => void): void {
    this.dresser = dresser;
    this.settled = settled;
    this.router = this.makeRouter();
  }

  private makeRouter(): Router | ClassicRouter {
    if (style === STYLE.classic) return new ClassicRouter();
    const router = new Router(this.dresser, () => {
      // The style may have changed since it was asked.
      if (this.router !== router) return;
      this.reroute();
      this.settled();
    });
    return router;
  }

  /** Hides every wire, leaving a dot in its colour on each hole it uses, or shows them again. True if that changed anything. */
  setHidden(on: boolean): boolean {
    if (this.body.visible === !on) return false;
    this.body.visible = !on;
    this.markEnds();
    return true;
  }

  /** Puts a dot on both ends of every wire while they're hidden, or takes the dots away. */
  private markEnds(): void {
    if (this.ends) {
      this.group.remove(this.ends);
      this.ends.dispose();
      this.ends = null;
    }
    if (!this.hidden || !this.entries.size) return;
    const mesh = new THREE.InstancedMesh(endDot, endMaterial, this.entries.size * 2);
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    let i = 0;
    for (const e of this.entries.values()) {
      c.setHex(WIRE_HEX[e.color]);
      for (const p of [e.a, e.b]) {
        mesh.setMatrixAt(i, m.makeTranslation(p.x, p.y + 0.04, p.z));
        mesh.setColorAt(i++, c);
      }
    }
    mesh.renderOrder = 2;
    this.ends = mesh;
    this.group.add(mesh);
  }

  /** Draws every wire as `look` has it, or in its own colour (null). */
  see(look: WireLook | null): void {
    if (look === this.look) return;
    this.look = look;
    look?.place(this.entries.keys());
    this.redraw(new Set([...this.entries.values()].map((e) => e.color)));
    this.drawSwinging();
  }

  /** What one wire is drawn with. */
  private materialOf(color: WireColor): THREE.Material {
    return this.look?.material(quality.ribbon) ?? grounded(wireMaterial(color, quality.ribbon));
  }

  /** Merges wires again after a change to some of these colours, or ('bare') to stripped ends. */
  private redraw(dirty: ReadonlySet<WireColor | 'bare'>): void {
    const { look } = this;
    for (const key of [...this.merged.keys()]) if (key !== 'bare' && (key === 'look') !== !!look) this.drop(key);
    if (look && [...dirty].some((key) => key !== 'bare')) this.rebuild('look');
    for (const key of dirty) if (key === 'bare' || !look) this.rebuild(key);
  }

  get hidden(): boolean {
    return !this.body.visible;
  }

  /** Lays every wire out again in the given style. */
  setStyle(s: WireStyle): void {
    if (style === STYLE[s]) return;
    startWireStyle(s);
    this.router = this.makeRouter();
    this.remake();
    this.signature = '';
    this.reroute();
  }

  /** Lets go of every wire drawn, so the next reroute makes them all again. */
  private remake(): void {
    this.endSwing();
    for (const e of this.entries.values()) disposeEntry(e);
    this.entries.clear();
    for (const key of [...this.merged.keys()]) this.drop(key);
  }

  /** Redraws every wire in the given quality. */
  setQuality(q: WireQuality): void {
    if (quality === QUALITY[q]) return;
    quality = QUALITY[q];
    this.remake();
    this.reroute();
  }

  /**
   * `boards`: where the breadboards are, for the leads to climb onto. `forLeads`: what's in the way of those, if not
   * the same as for the wires on the boards. Returns whether they had to be laid out again.
   */
  update(
    wires: readonly WireDoc[],
    resolve: (r: HoleRef) => V | null,
    obstacles: readonly Obstacle[],
    boards: readonly Area[] = [],
    forLeads = obstacles,
  ): boolean {
    this.placed = [];
    for (const doc of wires) {
      const a = resolve(doc.a);
      const b = resolve(doc.b);
      if (a && b) this.placed.push({ doc, a, b, bends: bendPoints(doc) });
    }
    this.obstacles = obstacles;
    this.forLeads = forLeads;
    this.boards = boards;
    // Most edits leave the wiring alone (a part's value, a switch flipped): then nothing needs routing again.
    const at = (p: V): string => `${p.x},${p.y},${p.z}`;
    const signature =
      this.placed
        .map((w) => `${w.doc.id}:${w.doc.color}:${at(w.a)}:${at(w.b)}:${w.bends.map(at).join(';')}`)
        .join('|') +
      '#' +
      obstacles.map((o) => o.key).join('|') +
      '#' +
      (forLeads === obstacles ? '' : forLeads.map((o) => o.key).join('|')) +
      '#' +
      boards.map((b) => `${b.minX},${b.maxX},${b.minZ},${b.maxZ}`).join('|');
    if (signature === this.signature && !this.before) {
      for (const w of this.placed) {
        const e = this.entries.get(w.doc.id);
        if (e) e.doc = w.doc;
      }
      return false;
    }
    this.signature = signature;
    const count = this.placed.length;
    const sides = count > MANY ? SIDES_MANY : count < NOT_MANY ? SIDES : this.sides;
    if (sides !== this.sides) {
      this.sides = sides;
      this.remake();
    }
    this.reroute();
    return true;
  }

  /** Shows a wire being drawn or dragged as a ghost (null for none), with the wires it would make hop doing so already. */
  setPending(wire: PendingWire | null): void {
    const key =
      wire && wire.path.length >= 2
        ? `${pathKey(wire.path)}|${wire.color}|${!!wire.open}|${wire.valid !== false}|${wire.index ?? ''}`
        : '';
    if (key === this.pendingKey) return;
    this.pendingKey = key;
    this.pending = key ? wire : null;
    this.reroute();
  }

  /** Takes a wire in hand while one of its bends is dragged: the others keep still till it's let go of (null). */
  hold(id: Id | null): void {
    if (id === this.held) return;
    this.held = id;
    // Taken in hand, it's laid out again as it first moves.
    if (!id) this.reroute();
  }

  private reroute(): void {
    const pending = this.pending;
    const list: (Placed | PendingWire)[] = [...this.placed];
    if (pending) list.splice(Math.max(0, Math.min(list.length, pending.index ?? list.length)), 0, pending);
    const ends = (w: Placed | PendingWire): [V, V, V[]] =>
      'doc' in w ? [w.a, w.b, w.bends] : [w.path[0], w.path[w.path.length - 1], w.path.slice(1, -1)];
    const inputs = list.map((w) => {
      const [a, b, bends] = ends(w);
      const drawn = pending !== null && w === pending;
      const loose = drawn || ('doc' in w && w.doc.id === this.held);
      return { w, path: [a, ...bends, b], open: drawn && !!pending.open, loose, lead: isLead(a, b) };
    });
    // The jumpers first, then the leads over them.
    const jumpers = inputs.filter((i) => !i.lead);
    const leads = inputs.filter((i) => i.lead);
    const jumperRoutes = this.router.route(jumpers, this.obstacles);
    const leadRoutes = this.leads.route(leads, {
      obstacles: this.forLeads,
      boards: this.boards,
      jumpers: jumperRoutes,
    });
    const routes = new Map<Placed | PendingWire, Route>();
    jumpers.forEach(({ w }, k) => routes.set(w, jumperRoutes[k]));
    leads.forEach(({ w }, k) => routes.set(w, leadRoutes[k]));

    const next = new Map<Id, Entry>();
    const dirty = new Set<WireColor | 'bare'>();
    for (const w of this.placed) {
      const route = routes.get(w) ?? null;
      const old = this.entries.get(w.doc.id);
      const same =
        old &&
        old.color === w.doc.color &&
        old.a.equals(w.a) &&
        old.b.equals(w.b) &&
        old.bends.length === w.bends.length &&
        old.bends.every((p, i) => p.equals(w.bends[i])) &&
        sameRoute(old.route, route);
      if (old && same) {
        old.doc = w.doc;
        next.set(w.doc.id, old);
        continue;
      }
      if (old) {
        dirty.add(old.color);
        disposeEntry(old);
      }
      dirty.add(w.doc.color).add('bare');
      next.set(w.doc.id, buildEntry(w, route, this.sides));
    }
    for (const [id, e] of this.entries) {
      if (next.has(id)) continue;
      dirty.add(e.color).add('bare');
      disposeEntry(e);
    }
    this.entries = next;
    if (dirty.size) this.look?.place(next.keys());
    if (this.before) this.findSwinging(this.before, dirty);
    this.redraw(dirty);
    this.showGhost(pending, pending ? (routes.get(pending) ?? null) : null);
    if (this.hidden) this.markEnds();
    if (this.hoverId && !next.has(this.hoverId)) this.hoverId = null;
    for (const id of this.selected) if (!next.has(id)) this.selected.delete(id);
    this.refreshSleeves();
  }

  // ---- between 2D and 3D ----

  /** The instruments are about to tip over: wires laid out anew from now on swing over from where they run. */
  startSwing(): void {
    this.before = new Map(this.entries);
  }

  /** Sorts out which wires run another way than they did, for `swing` to draw instead of the merged meshes. */
  private findSwinging(before: ReadonlyMap<Id, Entry>, dirty: Set<WireColor | 'bare'>): void {
    for (const id of this.swinging.keys()) {
      const e = this.entries.get(id);
      if (e) dirty.add(e.color);
    }
    this.clearSwinging();
    for (const [id, e] of this.entries) {
      const was = before.get(id);
      if (!was || was === e || was.shape.insulation.length < 2 || e.shape.insulation.length < 2) continue;
      const swing = new Swing(was.shape.insulation, e.shape.insulation);
      this.swinging.set(id, { swing, line: was.shape.insulation, mesh: null });
      dirty.add(e.color);
    }
  }

  private clearSwinging(): void {
    for (const { mesh } of this.swinging.values()) {
      mesh?.removeFromParent();
      mesh?.geometry.dispose();
    }
    this.swinging.clear();
  }

  /** Draws the wires that are swinging over `k` of the way there, their ends on the posts where those are just now. */
  swing(k: number, post: (r: HoleRef) => V | null): void {
    for (const [id, s] of this.swinging) {
      const e = this.entries.get(id);
      if (!e) continue;
      s.line = s.swing.at(k, onPost(e.a) ? post(e.doc.a) : null, onPost(e.b) ? post(e.doc.b) : null);
    }
    this.drawSwinging();
    if ([...this.selected, this.hoverId].some((id) => id && this.swinging.has(id))) this.refreshSleeves();
  }

  /** Draws each wire that's swinging where it is just now. */
  private drawSwinging(): void {
    for (const [id, s] of this.swinging) {
      const e = this.entries.get(id);
      if (!e) continue;
      const geometry = quality.ribbon ? ribbon(s.line) : tube(s.line, style.radius, SIDES_SWINGING, false);
      this.look?.mark(geometry, s.line, SIDES_SWINGING, id);
      s.mesh?.removeFromParent();
      s.mesh?.geometry.dispose();
      s.mesh = insulationMesh(geometry, this.materialOf(e.color));
      this.body.add(s.mesh);
    }
  }

  /** They're all where they're going. */
  endSwing(): void {
    this.before = null;
    if (!this.swinging.size) return;
    const colors = new Set([...this.swinging.keys()].flatMap((id) => this.entries.get(id)?.color ?? []));
    this.clearSwinging();
    this.redraw(colors);
    this.refreshSleeves();
  }

  /** Nearest wire under the ray, if any. Hidden wires can't be picked: clicks go through to what's under them. */
  pick(ray: THREE.Ray): { id: Id; distance: number } | null {
    if (!this.group.visible || this.hidden) return null;
    let best: { id: Id; distance: number } | null = null;
    const onRay = new THREE.Vector3();
    const reach = pickReach() ** 2;
    for (const e of this.entries.values()) {
      if (!ray.intersectsBox(e.box)) continue;
      const pts = e.shape.insulation;
      for (let i = 0; i < pts.length - 1; i++) {
        if (ray.distanceSqToSegment(pts[i], pts[i + 1], onRay) > reach) continue;
        const distance = onRay.distanceTo(ray.origin);
        if (!best || distance < best.distance) best = { id: e.doc.id, distance };
      }
    }
    return best;
  }

  /** Where a wire's bends are drawn: on top of it, where handles for them go. */
  bendHandles(id: Id): V[] {
    const e = this.entries.get(id);
    if (!e) return [];
    const route = e.route;
    return e.bends.map((p, k) => {
      // A wire in a bundle is drawn a little aside from where its bends were put.
      const shown = route?.marks?.[k + 1];
      const y = route ? heightAt(route, markAlong(route, k + 1)) : BASE_HEIGHT;
      return new THREE.Vector3(shown?.x ?? p.x, y, shown?.z ?? p.z);
    });
  }

  /**
   * The middle of each straight run of a wire, where a handle to pull a new bend out of it goes.
   * `run` counts from the first end: a bend pulled out of run k goes in as the wire's bend k.
   * Runs too short to take one between their handles get none.
   */
  midHandles(id: Id): { at: V; run: number; from: V; to: V }[] {
    const e = this.entries.get(id);
    if (!e) return [];
    const route = e.route;
    const path = [e.a, ...e.bends, e.b];
    const out: { at: V; run: number; from: V; to: V }[] = [];
    for (let k = 0; k < path.length - 1; k++) {
      const p = path[k];
      const q = path[k + 1];
      if (Math.hypot(q.x - p.x, q.z - p.z) < MID_HANDLE_MIN_RUN) continue;
      const s = route ? (markAlong(route, k) + markAlong(route, k + 1)) / 2 : 0;
      const y = route ? heightAt(route, s) : BASE_HEIGHT;
      // On the wire itself: one in a bundle lies a little aside from the line between its bends.
      const plan = route?.marks ? route.plan : null;
      const i = plan && plan.step > 0 ? Math.min(plan.x.length - 1, Math.round(s / plan.step)) : -1;
      const x = plan && i >= 0 ? plan.x[i] : (p.x + q.x) / 2;
      const z = plan && i >= 0 ? plan.z[i] : (p.z + q.z) / 2;
      out.push({ at: new THREE.Vector3(x, y, z), run: k, from: p, to: q });
    }
    return out;
  }

  setHover(id: Id | null): void {
    if (id === this.hoverId) return;
    this.hoverId = id;
    this.refreshSleeves();
  }

  setSelected(ids: readonly Id[]): void {
    if (ids.length === this.selected.size && ids.every((id) => this.selected.has(id))) return;
    this.selected = new Set(ids);
    this.refreshSleeves();
  }

  /** Takes what's merged under `key` away. */
  private drop(key: WireColor | 'bare' | 'look'): void {
    const old = this.merged.get(key);
    if (!old) return;
    old.geometry.dispose();
    old.removeFromParent();
    this.merged.delete(key);
  }

  /** Remerges one colour's wires, or ('bare') everyone's stripped ends, or ('look') every wire. */
  private rebuild(key: WireColor | 'bare' | 'look'): void {
    this.drop(key);
    const geoms: THREE.BufferGeometry[] = [];
    for (const e of this.entries.values()) {
      const all = key === 'look' || e.color === key;
      const g = key === 'bare' ? e.bare : all && !this.swinging.has(e.doc.id) ? e.insulation : null;
      if (!g?.attributes.position) continue;
      if (key === 'look') this.look!.mark(g, e.shape.insulation, this.sides, e.doc.id);
      geoms.push(g);
    }
    const geometry = geoms.length ? mergeGeometries(geoms) : null;
    // It's only wanted merged: among wires without it, one that still had it couldn't be.
    if (key === 'look') for (const g of geoms) g.deleteAttribute('aWire');
    if (!geometry) return;
    let mesh: THREE.Mesh;
    if (key === 'bare') {
      mesh = new THREE.Mesh(geometry, grounded(tinMaterial));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    } else mesh = insulationMesh(geometry, key === 'look' ? this.look!.material(quality.ribbon) : this.materialOf(key));
    this.body.add(mesh);
    this.merged.set(key, mesh);
  }

  private showGhost(wire: PendingWire | null, route: Route | null): void {
    if (this.ghost) {
      this.group.remove(this.ghost);
      this.ghost.traverse((o) => {
        if (o instanceof THREE.Mesh && o.geometry.userData.owned) o.geometry.dispose();
      });
      this.ghost = null;
    }
    if (!wire) return;
    const a = wire.path[0];
    const b = wire.path[wire.path.length - 1];
    const shape = wireShape(a, b, wire.path.slice(1, -1), route, !!wire.open);
    const group = new THREE.Group();
    group.add(new THREE.Mesh(owned(tube(shape.insulation, style.radius, SIDES)), ghostInsulation(wire.color)));
    const bare = owned(bareGeometry(shape));
    if (bare.attributes.position) group.add(new THREE.Mesh(bare, ghostTin));
    else bare.dispose();
    if (wire.valid === false) ghostify(group, false);
    else group.traverse((o) => void (o.renderOrder = 2));
    const end = shape.insulation[shape.insulation.length - 1];
    if (wire.open && end) {
      const ring = new THREE.Mesh(markGeometry, markRing);
      ring.scale.setScalar(1.25);
      const fill = new THREE.Mesh(markGeometry, markFill);
      ring.position.copy(end);
      fill.position.copy(end);
      ring.renderOrder = 8;
      fill.renderOrder = 9;
      group.add(ring, fill);
    }
    this.ghost = group;
    this.group.add(group);
  }

  /**
   * A halo round the selected wires, and a fainter one round the wire under the pointer: sleeves a
   * little wider than the wire, drawn from the inside only, so what shows is a ring along the wire's
   * edges, in the selection box's ink.
   */
  private refreshSleeves(): void {
    for (const s of this.sleeves) {
      this.body.remove(s);
      s.geometry.dispose();
      (s.material as THREE.Material).dispose();
    }
    this.sleeves = [];
    // However many are selected, their halos are one mesh.
    const add = (
      ids: Iterable<Id>,
      width: number,
      color: THREE.ColorRepresentation,
      opacity: number,
      order: number,
    ): void => {
      const tubes: THREE.BufferGeometry[] = [];
      for (const id of ids) {
        const e = this.entries.get(id);
        const line = this.swinging.get(id)?.line ?? e?.shape.insulation;
        if (line) tubes.push(tube(line, style.radius + width, 12));
      }
      const geometry = tubes.length > 1 ? mergeGeometries(tubes) : tubes[0];
      if (tubes.length > 1) for (const t of tubes) t.dispose();
      if (!geometry) return;
      const sleeve = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, transparent: true, opacity, depthWrite: false }),
      );
      sleeve.renderOrder = order;
      this.body.add(sleeve);
      this.sleeves.push(sleeve);
    };
    // Ink outside, a light ring inside it, so it shows on a black wire as well as a white one.
    add(this.selected, HALO * 2, palette.mark, 0.9, 3);
    add(this.selected, HALO, 0xffffff, 1, 4);
    if (this.hoverId && !this.selected.has(this.hoverId)) add([this.hoverId], HALO, palette.mark, 0.35, 3);
  }
}
