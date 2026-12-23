// How the bench instruments that stand up (the supply, the oscilloscope, the signal generator) are seen in 2D. From
// straight above there'd be nothing of them but a grey lid, so there they lie on their backs, faces up: the screen
// can be read and the knobs, keys and posts reached. A case tips back about the bottom edge of its front and most of
// it sinks through the desk, so its face lies where it stood and what's near it is still as far away.

import * as THREE from 'three';
import type { Obstacle } from './routing';
import { boxObstacle } from './routing';

/** How far above the desk a face lies, mm: enough that leads go round the case and not over it (`WALL`, leads.ts). */
export const FACE_UP = 20;

/** An instrument's place on the desk, and its size: `y` its height, `z` how deep it is. */
type At = { readonly x: number; readonly z: number };
type Size = { readonly x: number; readonly y: number; readonly z: number };

/** Puts an instrument's model on the desk, tipped back this far: 0 standing, 1 lying on its back. */
export function setPose(model: THREE.Object3D, at: At, size: Size, tipped: number): void {
  const [turn, front] = [(Math.PI / 2) * tipped, size.z / 2];
  model.rotation.x = -turn;
  model.position.set(at.x, FACE_UP * tipped - front * Math.sin(turn), at.z + front - front * Math.cos(turn));
}

/** Where a point of an instrument is on the desk, measured from under the middle of its case as it stands. */
export function pointOn(at: At, size: Size, p: Size, tipped: number): THREE.Vector3 {
  // Exactly so where it's at rest, for leads to be laid out from.
  if (!tipped) return new THREE.Vector3(at.x + p.x, p.y, at.z + p.z);
  const front = size.z / 2;
  const [cos, sin] = tipped === 1 ? [0, 1] : [Math.cos((Math.PI / 2) * tipped), Math.sin((Math.PI / 2) * tipped)];
  return new THREE.Vector3(
    at.x + p.x,
    FACE_UP * tipped + p.y * cos + (p.z - front) * sin,
    at.z + front - p.y * sin + (p.z - front) * cos,
  );
}

/** The room an instrument takes up: its case with `over` above it, and what stands `out` from its front, mm. */
export function boxOf(at: At, size: Size, tipped: number, over: number, out: number): THREE.Box3 {
  const [half, front] = [size.x / 2, size.z / 2];
  const box = new THREE.Box3().setFromPoints(
    [0, size.y + over].flatMap((y) => [
      pointOn(at, size, { x: -half, y, z: -front }, tipped),
      pointOn(at, size, { x: half, y, z: front + out }, tipped),
    ]),
  );
  box.min.y = 0;
  return box;
}

/** The bit of desk behind an instrument on its back that it needs to stand up again, or null if it needs none. */
export function roomBehind(at: At, size: Size): THREE.Box3 | null {
  if (size.z <= size.y) return null;
  const [half, front] = [size.x / 2, at.z + size.z / 2];
  return new THREE.Box3(
    new THREE.Vector3(at.x - half, 0.05, front - size.z),
    new THREE.Vector3(at.x + half, 0.15, front - size.y),
  );
}

/** What wires keep out of where an instrument lies: its face, with its knobs and keys standing `out` from it. */
export function lyingObstacle(at: At, size: Size, out: number): Obstacle {
  const { min, max } = boxOf(at, size, 1, 0, out);
  return boxObstacle(min.x, max.x, min.z, max.z, max.y, 0);
}

/**
 * Whether the lamp's shadows fall on instruments. Not while they tip over: the map of them has things where they stood,
 * which would leave a face in its own old shadow, and drawing it anew in every frame costs more than the rest of it.
 */
export function shadowsOn(model: THREE.Object3D, on: boolean): void {
  model.traverse((o) => {
    if (on ? o.userData.unshaded : o.receiveShadow) {
      o.userData.unshaded = !on;
      o.receiveShadow = on;
    }
  });
}

const inverse = new THREE.Matrix4();

/** A line of sight as an instrument's own model has it, for finding what of it is there however it lies. */
export function rayOn(model: THREE.Object3D, ray: THREE.Ray): THREE.Ray {
  model.updateWorldMatrix(true, false);
  return ray.clone().applyMatrix4(inverse.copy(model.matrixWorld).invert());
}
