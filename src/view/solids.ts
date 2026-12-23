// What the 3D models are put together from: blocks with their edges broken, turned parts, geometry shared by
// every copy of a thing, and where a part stands from the holes its pins are in.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries as merge, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { BOARD_HEIGHT as H } from '../engine/breadboard';

type V = THREE.Vector3;

/** How far a leg goes down into its hole, mm. */
export const HOLE_DEPTH = 3.2;

export const centroid = (pins: readonly V[]): V =>
  pins.reduce((acc, p) => acc.add(p), new THREE.Vector3()).divideScalar(pins.length);
export const midpoint = (a: V, b: V): V => a.clone().add(b).multiplyScalar(0.5);

/** Turns local +x towards `to` (seen from `from`) and puts the origin on the board surface at `center`. */
export function placement(from: V, to: V, center: V): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeRotationY(Math.atan2(-(to.z - from.z), to.x - from.x))
    .setPosition(center.x, H, center.z);
}

const cache = new Map<string, THREE.BufferGeometry>();
export function cached(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = cache.get(key);
  if (!g) cache.set(key, (g = make()));
  return g;
}

/**
 * Merges geometries whether or not they share corners between their triangles (bevelled blocks don't).
 * With `groups`, each keeps its own place in the piece's list of materials.
 */
export function mergeGeometries(list: THREE.BufferGeometry[], groups = false): THREE.BufferGeometry | null {
  // Moulded shapes have nowhere for a picture to go, and what's one piece with them has no picture either.
  if (list.some((g) => !g.hasAttribute('uv'))) for (const g of list) g.deleteAttribute('uv');
  const mixed = list.some((g) => g.index) && list.some((g) => !g.index);
  return merge(mixed ? list.map((g) => (g.index ? g.toNonIndexed() : g)) : list, groups);
}

/**
 * A block with its edges just broken, as anything moulded or stamped has: that thin line of light along an
 * edge is most of what makes a small thing look solid. Pins and films are too thin to need it.
 */
export function block(w: number, h: number, d: number, x = 0, y = 0, z = 0, bevel = 0.16): THREE.BufferGeometry {
  const thin = Math.min(w, h, d);
  const g = thin < 0.7 ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, 1, Math.min(bevel, thin / 4));
  return g.translate(x, y, z);
}

/** A turned part: an outline of [radius, height] pairs spun round. */
export const turned = (outline: [number, number][], segments = 32): THREE.BufferGeometry =>
  new THREE.LatheGeometry(
    outline.map(([radius, y]) => new THREE.Vector2(radius, y)),
    segments,
  );

/**
 * Something moulded or pressed: an outline seen from above, carried up through `layers` of [height, how far it's
 * drawn in there], so that its edges are rounded and its seams show. `outline` always has the same number of points.
 */
export function moulded(
  outline: (inset: number) => THREE.Vector2[],
  layers: readonly (readonly [number, number])[],
  crease = 0.6,
): THREE.BufferGeometry {
  const rings = layers.map(([, inset]) => outline(inset));
  const n = rings[0].length;
  const way = THREE.ShapeUtils.isClockWise(rings[0]) ? 1 : -1;
  const at: number[] = [];
  const put = (l: number, i: number): void => void at.push(rings[l][i % n].x, layers[l][0], rings[l][i % n].y);
  for (let l = 0; l + 1 < layers.length; l++)
    for (let i = 0; i < n; i++) {
      const [a, b] = way > 0 ? [i, i + 1] : [i + 1, i];
      for (const [layer, point] of [
        [l, a],
        [l, b],
        [l + 1, b],
        [l, a],
        [l + 1, b],
        [l + 1, a],
      ])
        put(layer, point);
    }
  for (const [l, up] of [
    [0, -1],
    [layers.length - 1, 1],
  ])
    for (const corners of THREE.ShapeUtils.triangulateShape(rings[l], [])) {
      const [a, b, c] = corners.map((i) => rings[l][i]);
      const turns = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0 ? -1 : 1;
      for (const i of turns === up ? corners : [...corners].reverse()) put(l, i);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  return toCreasedNormals(g, crease);
}

/** An outline for `moulded`: a box `w` by `d` with round corners. */
export const roundedBox =
  (w: number, d: number, corner: number, steps = 3) =>
  (inset: number): THREE.Vector2[] => {
    const r = Math.max(corner - inset, 0.02);
    const [x, y] = [w / 2 - inset - r, d / 2 - inset - r];
    return [
      [x, y],
      [-x, y],
      [-x, -y],
      [x, -y],
    ].flatMap(([cx, cy], k) =>
      Array.from({ length: steps + 1 }, (_, i) => {
        const a = (k + i / steps) * (Math.PI / 2);
        return new THREE.Vector2(cx + r * Math.cos(a), cy + r * Math.sin(a));
      }),
    );
  };
