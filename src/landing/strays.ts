// Loose parts round the landing page's board: the simulator's own parts, in the board's own scene and
// light. They wait under the board, and the first time it lands face up they burst out from behind it,
// tumbling every which way, and slow, with no bounce, to where they end up, as if in space. There they
// keep drifting and turning, very slowly, for good. Any of them can be picked up and thrown: it slides,
// knocks into the others, the board and the edges of the page by their real outlines, and stays where
// it comes to rest.

import * as THREE from 'three';
import { BOARD_HEIGHT as H, boardSpec } from '../engine/breadboard';
import { dipFootprint, dipPinHoles, PARTS } from '../engine/parts';
import { piecesToGroup } from '../view/batcher';
import { partPieces, type PartOptions } from '../view/components';

const spec = boardSpec('bb830');
const at = (hole: string): THREE.Vector3 => {
  const h = spec.hole(hole)!;
  return new THREE.Vector3(h.x, H, h.z);
};
const holes = (...names: string[]): THREE.Vector3[] => names.map(at);
const dipHoles = (id: string): THREE.Vector3[] =>
  dipPinHoles(dipFootprint(PARTS[id])!, 10, false).map((p) => at(`${p.row}${p.col}`));

/** What lies about, the first ones first. Nothing much longer than the board is thick, so none reaches through it while under it. */
export const LOOSE: { id: string; pins: THREE.Vector3[]; options?: PartOptions }[] = [
  { id: 'led-red', pins: holes('g10', 'g11') },
  { id: 'NE555', pins: dipHoles('NE555') },
  { id: 'resistor', pins: holes('g10', 'g14'), options: { value: 220 } },
  { id: 'cap-electrolytic', pins: holes('g10', 'g11'), options: { value: 100e-6 } },
  { id: 'button', pins: holes('e10', 'f10', 'e12', 'f12') },
  { id: 'led-green', pins: holes('g10', 'g11') },
  { id: 'pot', pins: holes('b12', 'b11', 'b10'), options: { state: 300 } },
  { id: '2N3904', pins: holes('g10', 'g11', 'g12') },
  { id: '7seg-cc', pins: dipHoles('7seg-cc') },
  { id: 'resistor', pins: holes('g10', 'g14'), options: { value: 10_000 } },
  { id: 'led-blue', pins: holes('g10', 'g11') },
  { id: 'cap-ceramic', pins: holes('g10', 'g12'), options: { value: 100e-9 } },
  { id: '74LS00', pins: dipHoles('74LS00') },
  { id: 'led-yellow', pins: holes('g10', 'g11') },
  { id: '1N4007', pins: holes('g10', 'g14') },
  { id: 'slide-switch', pins: holes('g10', 'g11', 'g12') },
];

/** One of them, centred on its middle; `r` is half its size across, mm; `hull`, the points round its outside. */
export function looseMesh(
  l: (typeof LOOSE)[number],
  layer = 0,
): { mesh: THREE.Group; r: number; hull: THREE.Vector3[] } {
  // Contact shadows are for parts sitting on a board.
  const pieces = partPieces(PARTS[l.id], l.pins, l.options).filter(
    (p) => ![p.material].flat().some((m) => m.userData.noShadow),
  );
  const part = piecesToGroup(pieces);
  const box = new THREE.Box3().setFromObject(part);
  part.position.sub(box.getCenter(new THREE.Vector3()));
  const mesh = new THREE.Group();
  mesh.add(part);
  mesh.traverse((o) => o.layers.set(layer));
  return { mesh, r: box.getSize(new THREE.Vector3()).length() / 2, hull: outside(mesh) };
}

/**
 * The points round a part's outside, as it lies: the furthest out every way of many, a close enough
 * hull of every vertex in it. Turned as the part turns and seen from above, they give its outline.
 */
export function outside(root: THREE.Object3D): THREE.Vector3[] {
  const work = outsideBit(root);
  for (let r = work.next(); ; r = work.next()) if (r.done) return r.value;
}

/**
 * The same, a bit at a time between other work: the board and its circuit have some 200,000 vertices,
 * a third of a second's work done at once.
 */
export async function outsideSoon(root: THREE.Object3D): Promise<THREE.Vector3[]> {
  const work = outsideBit(root);
  for (let r = work.next(); ; r = work.next()) {
    if (r.done) return r.value;
    await new Promise((done) => setTimeout(done, 0));
  }
}

function* outsideBit(root: THREE.Object3D): Generator<void, THREE.Vector3[]> {
  root.updateWorldMatrix(true, true);
  const inv = root.matrixWorld.clone().invert();
  const m = new THREE.Matrix4();
  // Every vertex, in one flat list.
  const meshes: THREE.Mesh[] = [];
  let count = 0;
  root.traverse((o) => {
    // Not the LEDs' glow, which reaches well past the parts.
    if (!(o instanceof THREE.Mesh) || [o.material].flat().some((x: THREE.Material) => x.transparent)) return;
    meshes.push(o);
    count += o.geometry.getAttribute('position').count;
  });
  const xyz = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  let k = 0;
  for (const o of meshes) {
    m.multiplyMatrices(inv, o.matrixWorld);
    const p = o.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++, k += 3) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      xyz[k] = v.x;
      xyz[k + 1] = v.y;
      xyz[k + 2] = v.z;
    }
    yield;
  }
  const out = new Set<number>();
  const n = 240;
  for (let i = 0; i < n; i++) {
    // Evenly round a sphere.
    const y = 1 - (2 * (i + 0.5)) / n;
    const a = i * Math.PI * (3 - Math.sqrt(5));
    const r = Math.sqrt(1 - y * y);
    const dx = Math.cos(a) * r;
    const dy = y;
    const dz = Math.sin(a) * r;
    let best = 0;
    let most = -Infinity;
    for (let j = 0; j < xyz.length; j += 3) {
      const t = xyz[j] * dx + xyz[j + 1] * dy + xyz[j + 2] * dz;
      if (t > most) {
        most = t;
        best = j;
      }
    }
    out.add(best);
    if (i % 8 === 7) yield;
  }
  return [...out].map((j) => new THREE.Vector3(xyz[j], xyz[j + 1], xyz[j + 2]));
}

/** A point on the page, mm: x across, z down. */
type P2 = [number, number];

/** The convex outline round some points, anticlockwise as seen from above. */
function hull2(pts: P2[]): P2[] {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: P2, a: P2, b: P2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: P2[] = [];
  const hi: P2[] = [];
  for (const p of pts) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop();
    lo.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop();
    hi.push(p);
  }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}

/**
 * Whether two outlines overlap, and if so the shortest way apart: the direction to move `a` out of
 * `b`, and how far.
 */
function apart(a: P2[], b: P2[]): { nx: number; nz: number; depth: number } | null {
  let depth = Infinity;
  let [nx, nz] = [0, 0];
  for (const poly of [a, b])
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      let [ux, uz] = [p[1] - q[1], q[0] - p[0]];
      const len = Math.hypot(ux, uz);
      if (len < 1e-6) continue;
      ux /= len;
      uz /= len;
      let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const v of a) {
        const t = v[0] * ux + v[1] * uz;
        a0 = Math.min(a0, t);
        a1 = Math.max(a1, t);
      }
      for (const v of b) {
        const t = v[0] * ux + v[1] * uz;
        b0 = Math.min(b0, t);
        b1 = Math.max(b1, t);
      }
      const o = Math.min(a1 - b0, b1 - a0);
      if (o <= 0) return null;
      if (o < depth) {
        depth = o;
        // Pointing from b to a.
        [nx, nz] = a1 - b0 < b1 - a0 ? [-ux, -uz] : [ux, uz];
      }
    }
  return { nx, nz, depth };
}

/** How far a point is outside an anticlockwise outline, mm; 0 inside it. */
function outsideBy(poly: P2[], x: number, z: number): number {
  let inside = true;
  let near = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const [ex, ez] = [q[0] - p[0], q[1] - p[1]];
    if (ex * (z - p[1]) - ez * (x - p[0]) < 0) inside = false;
    const t = Math.max(0, Math.min(1, ((x - p[0]) * ex + (z - p[1]) * ez) / (ex * ex + ez * ez || 1)));
    near = Math.min(near, Math.hypot(x - p[0] - t * ex, z - p[1] - t * ez));
  }
  return inside ? 0 : near;
}

/** How much they bounce off the board, which stays put. */
const BOARD_BOUNCE = 0.45;
/** How much they bounce off each other, and the page's edges. */
const BOUNCE = 0.4;
/** The fastest one spins, rad/s, and while it's held. */
const MAX_SPIN = 20;
const MAX_HELD_SPIN = 14;
/** How heavy one is while it's held, against the others: it shoves them along. */
const HELD_MASS = 6;

/** The height they float at: below the board, so it hides them while they're under it. */
const PLANE = 1;

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const axis = (): THREE.Vector3 => new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize();

interface Stray {
  mesh: THREE.Group;
  /** The points round its outside, and its outline on the page now. */
  hull: THREE.Vector3[];
  poly: P2[];
  /** Half its size across, mm. */
  r: number;
  /** Where it lives, and the slow wander about it. A throw moves it to where it comes to rest. */
  home: THREE.Vector2;
  wander: { ax: number; az: number; fx: number; fz: number; px: number; pz: number };
  /** Where it is, and how fast it's going, mm and mm/s. */
  pos: THREE.Vector2;
  vel: THREE.Vector2;
  /** Out from under the board, and so free to be knocked about. */
  free: boolean;
  /** When it was let go of from a throw, s; -1 when it isn't sliding from one. */
  thrown: number;
  /** How quickly it slows on its way out, s. */
  tau: number;
  /** Its spin now, and the slow spin it settles to, rad/s. */
  spin: THREE.Vector3;
  drift: THREE.Vector3;
  delay: number;
}

export interface View {
  cam: THREE.PerspectiveCamera;
  /** The canvas's size in CSS pixels. */
  w: number;
  h: number;
  /** The board's size, mm. */
  lx: number;
  lz: number;
  /** How far the page goes on down from the top of the board's screen, CSS px: they can go all the way. */
  below: number;
}

export class Strays {
  readonly group = new THREE.Group();
  private readonly all: { mesh: THREE.Group; r: number; hull: THREE.Vector3[] }[] = [];
  private strays: Stray[] = [];
  private out = false;
  private time = 0;
  /** The board's outline as you see it now, turned and lifted as it is, at the height they float at. */
  private boardPoly: P2[] = [];
  /**
   * The page at the height they float at, mm: they bounce off the screen's sides, the top of the page,
   * and its very bottom, below the Community section, however far they're taken down it.
   */
  private page = { hx: Infinity, top: -Infinity, bottom: Infinity };
  /** The camera, for their outlines and the board's as you see them. */
  private cam: THREE.PerspectiveCamera | null = null;
  /** The one being held, where the pointer holds it from, and where it's being taken. */
  private held: { s: Stray; dx: number; dz: number; to: THREE.Vector2 } | null = null;

  /** `layer`: the camera layer they're drawn on, apart from the board. */
  constructor(layer: number) {
    for (const l of LOOSE) {
      const part = looseMesh(l, layer);
      part.mesh.visible = false;
      this.group.add(part.mesh);
      this.all.push(part);
    }
  }

  /** Shows them all while the scene's shaders are compiled, so they come out without a stall. */
  compiling(on: boolean): void {
    for (const p of this.all) p.mesh.visible = on;
  }

  /** Whether they're out, or waiting to be. */
  get started(): boolean {
    return this.out;
  }

  /** How far down the page the lowest of them reaches, mm at the height they float at. */
  get lowest(): number {
    return this.strays.reduce((z, s) => Math.max(z, s.pos.y + s.r), -Infinity);
  }

  /** The page's edges again, when the window changes size. */
  resize(view: View): void {
    const halfZ = Math.tan(THREE.MathUtils.degToRad(view.cam.fov / 2)) * (view.cam.position.y - PLANE);
    this.page = { hx: halfZ * view.cam.aspect, top: -halfZ, bottom: -halfZ + (view.below * 2 * halfZ) / view.h };
  }

  /**
   * Where a point in the scene shows, on the page at the height they float at: straight along the line
   * from the camera, so a thing nearer it comes out as big as it looks.
   */
  private flat(p: THREE.Vector3): P2 {
    const c = this.cam;
    if (!c) return [p.x, p.z];
    const t = (c.position.y - PLANE) / Math.max(1e-3, c.position.y - p.y);
    return [c.position.x + (p.x - c.position.x) * t, c.position.z + (p.z - c.position.z) * t];
  }

  /** The board as it lies now: the points round the outside of it and the circuit on it, in the scene. */
  boardAt(points: THREE.Vector3[]): void {
    this.boardPoly = hull2(points.map((p) => this.flat(p)));
  }

  /** Where a ray from the camera meets the height they float at. */
  private on(ray: THREE.Ray): THREE.Vector2 | null {
    const hit = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -PLANE), new THREE.Vector3());
    return hit ? new THREE.Vector2(hit.x, hit.z) : null;
  }

  /** The one under the pointer, within `reach` mm of its outline, if any. */
  private under(ray: THREE.Ray, reach: number): Stray | null {
    const p = this.on(ray);
    if (!p) return null;
    let best: Stray | null = null;
    let near = reach;
    for (const s of this.strays) {
      if (!s.free || !s.poly.length) continue;
      const d = outsideBy(s.poly, p.x, p.y);
      if (d <= near) [best, near] = [s, d];
    }
    return best;
  }

  /** Whether there's one under the pointer to pick up. */
  over(ray: THREE.Ray): boolean {
    return !!this.under(ray, 1);
  }

  /** Whether one is being held. */
  get holding(): boolean {
    return !!this.held;
  }

  /** Picks up the one under the pointer, if any; true if it did. */
  grab(ray: THREE.Ray, reach: number): boolean {
    const s = this.under(ray, reach);
    const p = this.on(ray);
    if (!s || !p) return false;
    this.held = { s, dx: s.pos.x - p.x, dz: s.pos.y - p.y, to: s.pos.clone() };
    s.thrown = -1;
    return true;
  }

  /** Takes the one held along with the pointer. */
  drag(ray: THREE.Ray): void {
    const p = this.on(ray);
    if (this.held && p) this.held.to.set(p.x + this.held.dx, p.y + this.held.dz);
  }

  /** Lets go: it flies on as fast as it was going, and slides to a stop. */
  release(): void {
    if (!this.held) return;
    this.held.s.thrown = this.time;
    this.held = null;
  }

  /** Brings them all out from under the board, each to a spot of its own round it. Once only. */
  burst(view: View): void {
    if (this.out) return;
    this.out = true;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const { cam, w, h, lx, lz } = view;
    // The page at the height they float at, mm, and how many mm a CSS pixel is there.
    const halfZ = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * (cam.position.y - PLANE);
    const halfX = halfZ * cam.aspect;
    const mm = (2 * halfZ) / h;
    this.resize(view);
    this.cam = cam;
    // Kept clear: the links at the top right, and the Try it button at the bottom.
    const zones = [
      { x0: w - 250, z0: 0, x1: w, z1: 76 },
      { x0: w / 2 - 140, z0: h - Math.max(h * 0.11, 28) - 90, x1: w / 2 + 140, z1: h },
    ].map((z) => ({ x0: z.x0 * mm - halfX, x1: z.x1 * mm - halfX, z0: z.z0 * mm - halfZ, z1: z.z1 * mm - halfZ }));
    const blocked = (x: number, z: number, r: number): boolean =>
      zones.some((q) => {
        const cx = Math.max(q.x0, Math.min(x, q.x1));
        const cz = Math.max(q.z0, Math.min(z, q.z1));
        return Math.hypot(x - cx, z - cz) < r * 0.8;
      });
    /** How far the box (half sizes hx, hz) goes out from its middle at angle a. */
    const edge = (hx: number, hz: number, a: number): number => {
      const [dx, dz] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
      return Math.min(dx ? hx / dx : Infinity, dz ? hz / dz : Infinity);
    };
    const room = 4 * halfX * halfZ - lx * lz;
    const count = Math.max(4, Math.min(10, Math.round(room / 26 ** 2)));
    const placed: { x: number; z: number; r: number }[] = [];
    for (const part of this.all) {
      if (placed.length >= count) break;
      const r = part.r * 0.85;
      let best: { x: number; z: number; a: number; score: number } | null = null;
      for (let i = 0; i < 50; i++) {
        const a = rnd(0, Math.PI * 2);
        const out = edge(lx / 2, lz / 2, a);
        const page = edge(halfX, halfZ, a);
        // Far enough out that none of it reaches back under the board.
        const gap = rnd(1.3 * r + 5, Math.max(1.5 * r + 6, page - out - r));
        const x = Math.cos(a) * (out + gap);
        const z = Math.sin(a) * (out + gap);
        if (Math.abs(x) > halfX - r * 0.8 || Math.abs(z) > halfZ - r * 0.8 || blocked(x, z, r)) continue;
        let near = Infinity;
        for (const p of placed) near = Math.min(near, Math.hypot(p.x - x, p.z - z) - p.r - r);
        if (near < 1.5) continue;
        const score = Math.min(near, 3 * r) + rnd(0, r * 0.5);
        if (!best || score > best.score) best = { x, z, a, score };
      }
      if (!best) continue;
      placed.push({ x: best.x, z: best.z, r });
      // From somewhere under the board, out along the line to its spot.
      const start = edge(lx / 2, lz / 2, best.a) * rnd(0.2, 0.55);
      const at = new THREE.Vector3(Math.cos(best.a) * start, PLANE, Math.sin(best.a) * start);
      part.mesh.position.copy(at);
      part.mesh.quaternion.setFromAxisAngle(axis(), rnd(0, Math.PI * 2));
      part.mesh.visible = true;
      this.strays.push({
        mesh: part.mesh,
        hull: part.hull,
        poly: [],
        r,
        home: new THREE.Vector2(best.x, best.z),
        pos: new THREE.Vector2(at.x, at.z),
        vel: new THREE.Vector2(),
        free: false,
        thrown: -1,
        wander: {
          ax: rnd(0.6, 1.6),
          az: rnd(0.6, 1.6),
          fx: rnd(0.05, 0.11),
          fz: rnd(0.05, 0.11),
          px: rnd(0, Math.PI * 2),
          pz: rnd(0, Math.PI * 2),
        },
        tau: rnd(0.28, 0.45),
        spin: axis().multiplyScalar(rnd(7, 13)),
        drift: axis().multiplyScalar(rnd(0.12, 0.35)),
        delay: rnd(0, 0.12),
      });
    }
    if (still) {
      for (const s of this.strays) {
        s.pos.copy(s.home);
        s.free = true;
        s.mesh.position.set(s.home.x, PLANE, s.home.y);
        s.spin.set(0, 0, 0);
        s.drift.set(0, 0, 0);
      }
    }
  }

  /** The wander about its home, now, mm. */
  private wanderAt(s: Stray, t: number): [number, number] {
    const v = s.wander;
    const settled = Math.min(1, (t - s.delay) / 3);
    return [
      settled * v.ax * Math.sin(t * v.fx * Math.PI * 2 + v.px),
      settled * v.az * Math.sin(t * v.fz * Math.PI * 2 + v.pz),
    ];
  }

  /** Its outline on the page, as it's turned now and where it is. */
  private outline(s: Stray): void {
    const q = s.mesh.quaternion;
    const v = new THREE.Vector3();
    s.poly = hull2(
      s.hull.map((h) => {
        v.copy(h).applyQuaternion(q);
        return this.flat(v.set(v.x + s.pos.x, v.y + PLANE, v.z + s.pos.y));
      }),
    );
  }

  private mass(s: Stray): number {
    return this.held?.s === s ? HELD_MASS : 1;
  }

  /** Moves one out by (dx, dz), outline and all. */
  private shift(s: Stray, dx: number, dz: number): void {
    s.pos.x += dx;
    s.pos.y += dz;
    for (const p of s.poly) {
      p[0] += dx;
      p[1] += dz;
    }
  }

  /** Two knocking together, by their real outlines: they part, and bounce a little. */
  private hit(a: Stray, b: Stray): void {
    const m = apart(a.poly, b.poly);
    if (!m) return;
    const [wa, wb] = [1 / this.mass(a), 1 / this.mass(b)];
    const share = wa / (wa + wb);
    this.shift(a, m.nx * m.depth * share, m.nz * m.depth * share);
    this.shift(b, -m.nx * m.depth * (1 - share), -m.nz * m.depth * (1 - share));
    const closing = (a.vel.x - b.vel.x) * m.nx + (a.vel.y - b.vel.y) * m.nz;
    if (closing >= 0) return;
    const j = (-(1 + BOUNCE) * closing) / (wa + wb);
    a.vel.x += j * wa * m.nx;
    a.vel.y += j * wa * m.nz;
    b.vel.x -= j * wb * m.nx;
    b.vel.y -= j * wb * m.nz;
    // Each rolls off the way it's sent.
    const w = new THREE.Vector3(m.nz, 0, -m.nx).multiplyScalar(j * 0.05);
    a.spin.addScaledVector(w, wa);
    b.spin.addScaledVector(w, -wb);
  }

  /** One against the board, by both outlines as you see them: it's put back outside it, and bounces off. */
  private hitBoard(s: Stray): void {
    if (this.boardPoly.length < 3) return;
    const m = apart(s.poly, this.boardPoly);
    if (!m) return;
    this.shift(s, m.nx * m.depth, m.nz * m.depth);
    const closing = s.vel.x * m.nx + s.vel.y * m.nz;
    if (closing >= 0) return;
    const j = -(1 + BOARD_BOUNCE) * closing;
    s.vel.x += j * m.nx;
    s.vel.y += j * m.nz;
    // It rolls off the way it's sent.
    s.spin.add(new THREE.Vector3(m.nz, 0, -m.nx).multiplyScalar(j * 0.05));
  }

  /** One against the page's edges: kept on the page, bouncing back off them. */
  private hitEdges(s: Stray): void {
    const { hx, top, bottom } = this.page;
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of s.poly) {
      x0 = Math.min(x0, p[0]);
      x1 = Math.max(x1, p[0]);
      z0 = Math.min(z0, p[1]);
      z1 = Math.max(z1, p[1]);
    }
    const dx = x0 < -hx ? -hx - x0 : x1 > hx ? hx - x1 : 0;
    const dz = z0 < top ? top - z0 : z1 > bottom ? bottom - z1 : 0;
    if (dx) {
      this.shift(s, dx, 0);
      if (s.vel.x * dx < 0) s.vel.x *= -BOUNCE;
    }
    if (dz) {
      this.shift(s, 0, dz);
      if (s.vel.y * dz < 0) s.vel.y *= -BOUNCE;
    }
  }

  /** Moves them on by `dt` seconds. True if any is out, and so the scene needs drawing again. */
  step(dt: number): boolean {
    if (!this.strays.length) return false;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const t = this.time;
    const q = new THREE.Quaternion();
    const w = new THREE.Vector3();
    for (const s of this.strays) {
      if (t < s.delay) continue;
      const held = this.held?.s === s;
      if (!s.free) {
        // On its way out: heading for its spot, ever slower, never past it.
        const [ox, oz] = this.wanderAt(s, t);
        const k = 1 - Math.exp(-dt / s.tau);
        const [px, pz] = [s.pos.x, s.pos.y];
        s.pos.x += (s.home.x + ox - s.pos.x) * k;
        s.pos.y += (s.home.y + oz - s.pos.y) * k;
        s.vel.set((s.pos.x - px) / dt, (s.pos.y - pz) / dt);
        // Clear of the board, it's out, and solid.
        if (t - s.delay > 1.2) s.free = true;
      } else if (held) {
        // Close behind the pointer, so a quick flick throws it.
        const to = this.held!.to;
        s.vel.set((to.x - s.pos.x) * 22, (to.y - s.pos.y) * 22).clampLength(0, 1500);
        s.pos.addScaledVector(s.vel, dt);
      } else if (s.thrown >= 0) {
        // Sliding from a throw, slowing; where it stops is home now.
        s.vel.multiplyScalar(Math.exp(-1.5 * dt));
        s.pos.addScaledVector(s.vel, dt);
        if (s.vel.length() < 3 && t - s.thrown > 0.3) {
          const [ox, oz] = this.wanderAt(s, t);
          s.home.set(s.pos.x - ox, s.pos.y - oz);
          s.thrown = -1;
        }
      } else {
        // At home: knocked off it, a soft spring brings it back, with no bounce; then the slow wander.
        const [ox, oz] = this.wanderAt(s, t);
        s.vel.x += (4 * (s.home.x + ox - s.pos.x) - 4.5 * s.vel.x) * dt;
        s.vel.y += (4 * (s.home.y + oz - s.pos.y) - 4.5 * s.vel.y) * dt;
        s.pos.addScaledVector(s.vel, dt);
      }
      // Held or thrown, it rolls the way it's going; the tumble dies away to the slow turn.
      // Held, it rolls the way it's dragged; dragged hard against something, it spins, but not wildly.
      if (held)
        s.spin.lerp(
          w.set(s.vel.y, 0, -s.vel.x).multiplyScalar(0.04).clampLength(0, MAX_HELD_SPIN).add(s.drift),
          1 - Math.exp(-dt / 0.15),
        );
      else s.spin.lerp(s.drift, 1 - Math.exp(-dt / (s.thrown >= 0 ? 1.2 : s.tau * 1.6)));
      const angle = s.spin.length() * dt;
      if (angle > 0) {
        q.setFromAxisAngle(w.copy(s.spin).normalize(), angle);
        s.mesh.quaternion.premultiply(q);
      }
    }
    // Knocks, by their real outlines: a few passes, so a shove carries through a row of them.
    const live = this.strays.filter((s) => s.free);
    for (const s of live) this.outline(s);
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) this.hit(live[i], live[j]);
      for (const s of live) this.hitBoard(s);
      for (const s of live) this.hitEdges(s);
    }
    // Knocked, or dragged hard against something, it spins, but never wildly.
    for (const s of live) s.spin.clampLength(0, this.held?.s === s ? MAX_HELD_SPIN : MAX_SPIN);
    for (const s of this.strays) s.mesh.position.set(s.pos.x, PLANE, s.pos.y);
    return true;
  }
}
