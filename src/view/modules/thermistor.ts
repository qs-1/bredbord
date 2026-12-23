// A thermistor: a drop of black epoxy that has run a little way down its two legs, thinner from front to back.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { roundCorners, tube } from '../geometry';
import { tinMaterial } from '../materials';
import { HOLE_DEPTH, mergeGeometries, turned } from '../solids';
import { plain, type ModuleModel } from './kit';

const BEAD = { foot: 7.2, top: 11.2, radius: 1.62, thin: 0.8 };
/** The legs go into it this far from its middle. */
const LEG = 0.95;

function leg(side: -1 | 1): THREE.BufferGeometry {
  const way = [
    [(side * PITCH) / 2, -HOLE_DEPTH],
    [(side * PITCH) / 2, 4.6],
    [side * LEG, 6.6],
    [side * LEG * 0.8, BEAD.foot + 1],
  ].map(([x, y]) => new THREE.Vector3(x, y, 0));
  return tube(roundCorners(way, 0.9, 4), 0.19, 6, false);
}

/** The drop: round on top, and longer below its widest. */
const drop = (): THREE.BufferGeometry => {
  const wide = BEAD.foot + 2.3;
  const side = Array.from({ length: 21 }, (_, i): [number, number] => {
    const a = (i / 20 - 0.5) * Math.PI;
    return [BEAD.radius * Math.cos(a), wide + Math.sin(a) * (a < 0 ? wide - BEAD.foot : BEAD.top - wide)];
  });
  return turned(side, 28).scale(1, 1, BEAD.thin);
};

/** What has run down each leg. */
const run = (side: -1 | 1): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(0.62, 0.24, 2, 14).rotateZ(side * 0.16).translate(side * 0.84, BEAD.foot + 0.35, 0);

export const THERMISTOR: ModuleModel = {
  shapes: [
    { name: 'legs', material: tinMaterial, geometry: () => mergeGeometries([leg(-1), leg(1)])! },
    {
      name: 'bead',
      material: () => plain('#1d1e21', 0.2),
      geometry: () => mergeGeometries([drop(), run(-1), run(1)])!,
    },
  ],
  rooms: [
    { x0: -BEAD.radius, x1: BEAD.radius, z0: -1.3, z1: 1.3, top: BEAD.top, bottom: BEAD.foot - 0.8 },
    { x0: -PITCH / 2 - 0.3, x1: PITCH / 2 + 0.3, z0: -0.3, z1: 0.3, top: BEAD.foot },
  ],
};
