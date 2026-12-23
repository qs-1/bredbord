import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SCOPE_SIZE, SCOPE_TERMINALS } from '../src/engine/scope';
import { Leads } from '../src/view/leads';
import { pointOn } from '../src/view/pose';
import { scopeObstacle } from '../src/view/scope';
import { Swing } from '../src/view/swing';
import { wireShape } from '../src/view/wires';

const at = { x: 40, z: -160 };
const boards = [{ minX: -80, maxX: 90, minZ: -40, maxZ: 15 }];
const post = (tipped: number): THREE.Vector3 => pointOn(at, SCOPE_SIZE, Object.values(SCOPE_TERMINALS)[0], tipped);
/** A lead from the scope's first socket to a hole, as it runs with the scope standing or lying. */
function lead(tipped: 0 | 1, hole = new THREE.Vector3(-60, 8.5, -20)): THREE.Vector3[] {
  const obstacles = [scopeObstacle(at, !!tipped)];
  const [route] = new Leads().route([{ path: [post(tipped), hole] }], { obstacles, boards, jumpers: [] });
  return wireShape(post(tipped), hole, [], route).insulation;
}

/** How far `p` is from a line. */
function off(p: THREE.Vector3, line: readonly THREE.Vector3[]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++)
    best = Math.min(
      best,
      new THREE.Line3(line[i - 1], line[i]).closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p),
    );
  return best;
}

describe('a lead between 2D and 3D', () => {
  const [stands, lies] = [lead(0), lead(1)];
  const swing = new Swing(stands, lies);

  it('starts out just as it ran, and ends just as it will', () => {
    for (const [k, line] of [
      [0, stands],
      [1, lies],
    ] as const) {
      const drawn = swing.at(k, post(k), null);
      for (const p of drawn) expect(off(p, line)).toBeLessThan(0.02);
      // It's drawn with fewer points on the way, so its tightest turns are cut by a hair.
      for (const p of line) expect(off(p, drawn)).toBeLessThan(0.3);
    }
  });

  it('stays on its socket all the way over, and in its hole', () => {
    for (let k = 0; k <= 1; k += 0.05) {
      const drawn = swing.at(k, post(k), null);
      expect(drawn[0].distanceTo(post(k))).toBeLessThan(0.02);
      expect(drawn[drawn.length - 1].distanceTo(stands[stands.length - 1])).toBeLessThan(0.02);
      for (const p of drawn) {
        expect(Number.isFinite(p.lengthSq())).toBe(true);
        expect(p.y).toBeGreaterThan(0);
      }
    }
  });

  it('never leaps: from one frame to the next no part of it moves far', () => {
    const steps = 32;
    const across = post(0).distanceTo(post(1));
    let before = swing.at(0, post(0), null);
    for (let i = 1; i <= steps; i++) {
      const now = swing.at(i / steps, post(i / steps), null);
      now.forEach((p, j) => expect(p.distanceTo(before[j])).toBeLessThan((3 * across) / steps));
      before = now;
    }
  });

  it('keeps still where it runs the same either way', () => {
    const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
    // The same along the desk and up into its hole, from one post or from another further off.
    const same = [v(0, 1, 40), v(100, 1, 40), v(100, 1, 140), v(100, 14, 150)];
    const over = new Swing([v(0, 60, 0), ...same], [v(0, 20, -50), ...same]);
    const [a, b] = [over.at(0, null, null), over.at(0.5, null, null)];
    const still = a.filter((p, i) => p.distanceTo(b[i]) < 1e-6);
    expect(off(v(20, 1, 40), still)).toBeLessThan(1e-6);
    for (const p of still) expect(p.distanceTo(same[3])).toBeLessThan(160);
  });

  it('copes with lines that are the same, that share nothing, and that are very short', () => {
    const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
    for (const [from, to] of [
      [stands, stands],
      [
        [v(0, 0, 0), v(9, 0, 0)],
        [v(0, 5, 40), v(80, 5, 40), v(80, 5, 90)],
      ],
      [
        [v(0, 0, 0), v(0.1, 0, 0)],
        [v(0, 0, 0), v(0.1, 0.1, 0)],
      ],
    ])
      for (const k of [0, 0.3, 1]) {
        const line = new Swing(from, to).at(k, null, null);
        expect(line.length).toBeGreaterThan(1);
        for (const p of line) expect(Number.isFinite(p.lengthSq())).toBe(true);
      }
  });
});
