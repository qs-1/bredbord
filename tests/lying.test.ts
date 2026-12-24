import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BOARD_HEIGHT as H } from '../src/engine/breadboard';
import { GENERATOR_SIZE, GENERATOR_TERMINALS } from '../src/engine/generator';
import { SCOPE4_TERMINALS, SCOPE_SIZE, SCOPE_TERMINALS } from '../src/engine/scope';
import { SUPPLY_SIZE, SUPPLY_TERMINALS } from '../src/engine/supply';
import { generatorObstacles } from '../src/view/generator';
import { Leads, onPost } from '../src/view/leads';
import { boxOf, FACE_UP, pointOn, setPose } from '../src/view/pose';
import { scopeObstacle } from '../src/view/scope';
import { supplyObstacles } from '../src/view/supply';
import { wireShape } from '../src/view/wires';

const at = { x: 40, z: -120 };
const KINDS = [
  { name: 'scope', size: SCOPE_SIZE, posts: SCOPE_TERMINALS, solid: () => [scopeObstacle(at, true)] },
  { name: 'scope with four', size: SCOPE_SIZE, posts: SCOPE4_TERMINALS, solid: () => [scopeObstacle(at, true)] },
  { name: 'supply', size: SUPPLY_SIZE, posts: SUPPLY_TERMINALS, solid: () => supplyObstacles(at, true) },
  { name: 'generator', size: GENERATOR_SIZE, posts: GENERATOR_TERMINALS, solid: () => generatorObstacles(at, true) },
];

describe.each(KINDS)('a $name on its back in 2D', ({ size, posts, solid }) => {
  const front = at.z + size.z / 2;

  it('is drawn where its posts are said to be, standing, lying and on the way over', () => {
    const model = new THREE.Group();
    for (const tipped of [0, 0.2, 0.55, 0.9, 1]) {
      setPose(model, at, size, tipped);
      model.updateMatrixWorld(true);
      for (const p of Object.values(posts)) {
        const drawn = new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(model.matrixWorld);
        expect(drawn.distanceTo(pointOn(at, size, p, tipped))).toBeLessThan(1e-9);
      }
    }
  });

  it('has its face up, the top of it away from you and its foot where it stood', () => {
    const foot = pointOn(at, size, { x: 0, y: 0, z: size.z / 2 }, 1);
    const top = pointOn(at, size, { x: 0, y: size.y, z: size.z / 2 }, 1);
    expect(foot.z).toBeCloseTo(front, 9);
    expect(top.z).toBeCloseTo(front - size.y, 9);
    expect(foot.y).toBeCloseTo(FACE_UP, 9);
    expect(top.y).toBeCloseTo(FACE_UP, 9);
  });

  it('takes up no more of the desk than it does standing, so nothing can be in its way', () => {
    const lies = boxOf(at, size, 1, 0, 0);
    const stands = boxOf(at, size, 0, 0, 0);
    expect(lies.min.z).toBeGreaterThanOrEqual(stands.min.z - 1e-9);
    expect(lies.max.z).toBeLessThanOrEqual(stands.max.z + 1e-9);
    expect([lies.min.x, lies.max.x]).toEqual([stands.min.x, stands.max.x]);
  });

  it('has leads leave by its bottom edge, never across its face', () => {
    const obstacles = solid();
    const boards = [{ minX: -80, maxX: 90, minZ: -40, maxZ: 15 }];
    for (const p of Object.values(posts)) {
      const post = pointOn(at, size, p, 1);
      expect(onPost(post)).toBe(true);
      for (const [x, z] of [
        [-60, -20],
        [80, 0],
        [40, -30],
        [-160, 60],
        [200, 40],
      ]) {
        const hole = new THREE.Vector3(x, H, z);
        for (const path of [
          [post, hole],
          [hole, post],
        ]) {
          const [route] = new Leads().route([{ path }], { obstacles, boards, jumpers: [] });
          const over = wireShape(path[0], path[1], [], route).insulation.filter((q) => q.z < front - 0.5);
          // Whatever of it is over the face goes straight down from its post.
          for (const q of over) expect(Math.abs(q.x - post.x)).toBeLessThan(2);
          expect(Math.min(...over.map((q) => q.z), post.z)).toBeGreaterThan(post.z - 0.5);
        }
      }
    }
  });
});
