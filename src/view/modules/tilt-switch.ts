// The SW-520D: a can in a black sleeve, standing on its two legs. It leans over them, towards the front, as far as it's
// set to.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { tube } from '../geometry';
import { HOLE_DEPTH, mergeGeometries, turned } from '../solids';
import { plain, type Live, type ModuleModel } from './kit';

/** Its sleeve, and how high up its legs they bend, mm. */
const CAN = { radius: 2.6, length: 12.5 };
const BEND = 2.6;
/** From the bend to its foot. */
const FOOT = 1;
/** Its legs come out of it this far from its middle, a little closer than the holes. */
const LEG = 1.2;
const WIRE = 0.3;
const SLEEVE = plain('#26272a', 0.62);
const GOLD = plain('#d8b569', 0.3, 1);

const legs = (from: readonly [number, number], to: readonly [number, number]): THREE.BufferGeometry =>
  mergeGeometries(
    [-1, 1].map((side) =>
      tube(
        [from, to].map(([x, y]) => new THREE.Vector3(side * x, y, 0)),
        WIRE,
        8,
        false,
      ),
    ),
  )!;

/** The can, about where its legs bend: the sleeve shrunk tight over the edges of what's in it, which shows at the ends. */
const sleeve = (): THREE.BufferGeometry =>
  turned(
    [
      [2.05, 0.05],
      [2.4, 0],
      [CAN.radius, 0.25],
      [CAN.radius, CAN.length - 0.45],
      [2.45, CAN.length - 0.1],
      [2.05, CAN.length],
      [1.95, CAN.length - 0.12],
    ],
    28,
  ).translate(0, FOOT, 0);
const metal = (): THREE.BufferGeometry =>
  mergeGeometries([
    new THREE.CylinderGeometry(2.1, 2.1, CAN.length - 0.4, 24).translate(0, FOOT + CAN.length / 2, 0),
    legs([LEG, -0.1], [LEG, FOOT + 0.4]),
  ])!;

function leaning(): Live {
  const [outside, inside] = [sleeve(), metal()];
  const object = new THREE.Group();
  object.add(new THREE.Mesh(outside, SLEEVE), new THREE.Mesh(inside, GOLD));
  for (const mesh of object.children) mesh.castShadow = mesh.receiveShadow = true;
  object.position.y = BEND;
  let shown = 0;
  return {
    object: new THREE.Group().add(object),
    update({ around }) {
      const lean = around.lean ?? 0;
      if (lean === shown) return false;
      shown = lean;
      object.rotation.x = THREE.MathUtils.degToRad(lean);
      return 'moved';
    },
    dispose() {
      outside.dispose();
      inside.dispose();
    },
  };
}

export const TILT_SWITCH: ModuleModel = {
  shapes: [
    {
      name: 'legs',
      material: GOLD,
      geometry: () =>
        mergeGeometries([legs([PITCH / 2, -HOLE_DEPTH], [PITCH / 2, 0.6]), legs([PITCH / 2, 0.5], [LEG, BEND])])!,
    },
  ],
  rooms: [
    {
      x0: -CAN.radius,
      x1: CAN.radius,
      z0: -CAN.radius,
      z1: CAN.radius,
      top: BEND + FOOT + CAN.length,
      bottom: BEND + FOOT,
    },
    { x0: -PITCH / 2 - WIRE, x1: PITCH / 2 + WIRE, z0: -WIRE, z1: WIRE, top: BEND + FOOT },
  ],
  live: leaning,
  solid: true,
};
