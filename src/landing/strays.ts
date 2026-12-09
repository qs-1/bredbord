// Loose parts round the landing page's board: the simulator's own parts, in the board's own scene and
// light. They wait under the board, and the first time it lands face up they burst out from behind it,
// tumbling every which way, and slow, with no bounce, to where they end up, as if in space. There they
// keep drifting and turning, very slowly, for good.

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
const LOOSE: { id: string; pins: THREE.Vector3[]; options?: PartOptions }[] = [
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

/** The height they float at: below the board, so it hides them while they're under it. */
const PLANE = 1;

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const axis = (): THREE.Vector3 => new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize();

interface Stray {
  mesh: THREE.Group;
  /** Half its size across, mm. */
  r: number;
  /** Where it heads for, and the slow wander about it. */
  goal: THREE.Vector3;
  wander: { ax: number; az: number; fx: number; fz: number; px: number; pz: number };
  /** How quickly it slows, s. */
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
}

export class Strays {
  readonly group = new THREE.Group();
  private readonly all: { mesh: THREE.Group; r: number }[] = [];
  private strays: Stray[] = [];
  private out = false;
  private time = 0;

  /** `layer`: the camera layer they're drawn on, apart from the board. */
  constructor(layer: number) {
    for (const l of LOOSE) {
      // Contact shadows are for parts sitting on a board.
      const pieces = partPieces(PARTS[l.id], l.pins, l.options).filter(
        (p) => ![p.material].flat().some((m) => m.userData.noShadow),
      );
      const part = piecesToGroup(pieces);
      const box = new THREE.Box3().setFromObject(part);
      part.position.sub(box.getCenter(new THREE.Vector3()));
      const mesh = new THREE.Group();
      mesh.add(part);
      mesh.visible = false;
      mesh.traverse((o) => o.layers.set(layer));
      this.group.add(mesh);
      this.all.push({ mesh, r: box.getSize(new THREE.Vector3()).length() / 2 });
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
        const gap = rnd(0.3 * r, Math.max(0.5 * r, page - out - r));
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
      part.mesh.position.set(Math.cos(best.a) * start, PLANE, Math.sin(best.a) * start);
      part.mesh.quaternion.setFromAxisAngle(axis(), rnd(0, Math.PI * 2));
      part.mesh.visible = true;
      this.strays.push({
        mesh: part.mesh,
        r,
        goal: new THREE.Vector3(best.x, PLANE, best.z),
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
        s.mesh.position.copy(s.goal);
        s.spin.set(0, 0, 0);
        s.drift.set(0, 0, 0);
      }
    }
  }

  /** Moves them on by `dt` seconds. True if any is out, and so the scene needs drawing again. */
  step(dt: number): boolean {
    if (!this.strays.length) return false;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const q = new THREE.Quaternion();
    const w = new THREE.Vector3();
    for (const s of this.strays) {
      if (this.time < s.delay) continue;
      const t = this.time;
      const v = s.wander;
      // Heading for its spot, ever slower, never past it: then only the slow wander about it.
      const settled = Math.min(1, (t - s.delay) / 3);
      const gx = s.goal.x + settled * v.ax * Math.sin(t * v.fx * Math.PI * 2 + v.px);
      const gz = s.goal.z + settled * v.az * Math.sin(t * v.fz * Math.PI * 2 + v.pz);
      const k = 1 - Math.exp(-dt / s.tau);
      s.mesh.position.x += (gx - s.mesh.position.x) * k;
      s.mesh.position.z += (gz - s.mesh.position.z) * k;
      // The tumble dies away to a slow turn.
      s.spin.lerp(s.drift, 1 - Math.exp(-dt / (s.tau * 1.6)));
      const angle = s.spin.length() * dt;
      if (angle > 0) {
        q.setFromAxisAngle(w.copy(s.spin).normalize(), angle);
        s.mesh.quaternion.premultiply(q);
      }
    }
    return true;
  }
}
