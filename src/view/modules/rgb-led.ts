// A 5 mm LED with three in it, on four legs. Its plastic is milky, so what you see lit is the three of them mixed.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { ledDome, ledLensGeometry } from '../components';
import { roundCorners, tube } from '../geometry';
import { haloMaterial, litLens } from '../glow';
import { clearPlastic, tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries } from '../solids';
import { once, pinX, type Live, type ModuleModel } from './kit';

/** The plastic: its foot, its top and how far out it goes, as an LED of one colour's (see components.ts). */
const BODY = { foot: 4.2, top: 11.9, radius: 2.53 };
/** The legs come out of it this far apart. */
const INSIDE = 1.1;

/** A leg from its hole, bent in to where it goes into the plastic. */
function leg(i: number): THREE.BufferGeometry {
  const [hole, x] = [pinX(i, 4), (i - 1.5) * INSIDE];
  const way = [
    [hole, -HOLE_DEPTH],
    [hole, 0.7],
    [x, 3.2],
    [x, BODY.foot + 1.2],
  ].map(([at, y]) => new THREE.Vector3(at, y, 0));
  return tube(roundCorners(way, 0.6, 4), 0.24, 6, false);
}

/** What shows faintly through it: the legs going on up, and the shared one's plate with the three chips on it. */
const inner = (): THREE.BufferGeometry =>
  mergeGeometries([
    ...[0, 2, 3].map((i) => block(0.5, 2.2, 0.5, (i - 1.5) * INSIDE, BODY.foot + 1.7, 0)),
    block(0.5, 2.4, 0.5, -0.5 * INSIDE, BODY.foot + 1.8, 0),
    block(1.9, 0.5, 1.2, -0.2, BODY.foot + 3.1, 0),
  ])!;

function mixed(): Live {
  const at = ledDome(5);
  const lens = litLens(at, 2.2);
  const body = new THREE.Mesh(ledLensGeometry(5), lens.material);
  const plane = new THREE.PlaneGeometry(1, 1);
  const halo = new THREE.InstancedMesh(plane, haloMaterial, 1);
  halo.frustumCulled = false;
  [body.renderOrder, halo.renderOrder] = [6, 7];
  const object = new THREE.Group().add(body, halo);
  object.visible = false;
  const place = new THREE.Matrix4();
  const [color, tint] = [new THREE.Color(0), new THREE.Color()];
  halo.setColorAt(0, tint.setScalar(0));
  const shown = [0, 0, 0];
  let level = 0;
  return {
    object,
    update({ lights }) {
      let changed = false;
      // In steps too small to see, so it isn't drawn again for less.
      for (let i = 0; i < 3; i++) {
        const now = Math.round((lights[i]?.brightness ?? 0) * 128) / 128;
        if (now !== shown[i]) [shown[i], changed] = [now, true];
      }
      if (!changed) return false;
      level = Math.max(...shown);
      object.visible = level > 0;
      if (!object.visible) return true;
      // How bright one looks goes up more slowly than its light does, and it's light that mixes.
      const [r, g, b] = shown.map((v) => (v / level) ** (1 / 0.55));
      color.setRGB(r, g, b);
      lens.shine(color, level);
      const size = 19 * (0.75 + 0.25 * level);
      halo.setMatrixAt(0, place.makeScale(size, size, size).setPosition(at));
      halo.setColorAt(0, tint.copy(color).multiplyScalar(0.38 * level));
      halo.instanceMatrix.needsUpdate = halo.instanceColor!.needsUpdate = true;
      return true;
    },
    lights: () =>
      object.visible ? [{ at: at.clone(), color: color.clone().multiplyScalar(1.5 * level), reach: 76, clear: 3 }] : [],
    dispose() {
      lens.material.dispose();
      plane.dispose();
      halo.dispose();
    },
  };
}

export const RGB_LED: ModuleModel = {
  shapes: [
    { name: 'legs', material: tinMaterial, geometry: () => mergeGeometries([0, 1, 2, 3].map(leg))! },
    { name: 'inner', material: tinMaterial, geometry: inner },
    {
      name: 'body',
      material: once(() =>
        clearPlastic(
          new THREE.MeshStandardMaterial({ color: 0xf0f0ec, roughness: 0.16, transparent: true, opacity: 0.86 }),
        ),
      ),
      geometry: () => ledLensGeometry(5),
    },
  ],
  rooms: [
    { x0: -BODY.radius, x1: BODY.radius, z0: -BODY.radius, z1: BODY.radius, top: BODY.top, bottom: BODY.foot },
    { x0: -1.5 * PITCH - 0.3, x1: 1.5 * PITCH + 0.3, z0: -0.3, z1: 0.3, top: BODY.foot },
  ],
  live: mixed,
};
