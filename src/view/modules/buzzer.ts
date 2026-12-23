// The two buzzers: black 12 mm cans with a hole in the lid and a + moulded over the leg it stands for. From above
// they're twins, as real ones are. The active one is a millimetre taller and filled with black resin underneath; the
// passive one is open there, and shows the green board its coil is on.

import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { PITCH } from '../../engine/breadboard';
import { tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries, turned } from '../solids';
import { PCB_COLORS, plain, type ModuleModel, type Shape } from './kit';

const RADIUS = 6;
/** Its legs are three columns apart. */
const LEG = 1.5 * PITCH;
/** The hole in the lid, and how far down the disc is that hums under it. */
const HOLE = { radius: 1.05, deep: 1.3 };
/** The + in its ring: how far out over its leg, and how big. */
const PLUS = { out: 3.75, radius: 1.35, arm: 0.72, wide: 0.3, high: 0.13 };

const PLASTIC = plain(0x26272a, 0.38);
const MARK = plain(0x5d6066, 0.42);
const RESIN = plain(0x17181a, 0.22);
const DISC = plain(0x5b4032, 0.45, 0.6);

/** A turned part with its corners kept sharp. */
const lathe = (outline: [number, number][], segments = 56): THREE.BufferGeometry =>
  toCreasedNormals(turned(outline, segments), 0.5);

/** Part of the rim it stands on, from one angle to another: a wall that's curved with the can. */
function foot(from: number, to: number, height: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.absarc(0, 0, RADIUS - 0.12, from, to, false);
  s.absarc(0, 0, RADIUS - 0.95, to, from, true);
  return new THREE.ExtrudeGeometry(s, { depth: height, bevelEnabled: false, curveSegments: 14 }).rotateX(-Math.PI / 2);
}

interface Can {
  /** Its lid, its seam, and how high its rim is cut away between its feet. */
  top: number;
  seam: number;
  rim: number;
  under: readonly Shape[];
}

const can = ({ top, seam, rim, under }: Can): ModuleModel => ({
  shapes: [
    {
      name: 'can',
      material: PLASTIC,
      geometry: () =>
        mergeGeometries([
          lathe([
            [RADIUS - 0.95, rim],
            [RADIUS - 0.12, rim],
            [RADIUS - 0.08, seam - 0.14],
            // The seam where its two halves are pressed together.
            [RADIUS - 0.3, seam - 0.08],
            [RADIUS - 0.3, seam + 0.08],
            [RADIUS, seam + 0.16],
            [RADIUS, top - 0.3],
            [RADIUS - 0.09, top - 0.09],
            [RADIUS - 0.3, top],
            [HOLE.radius + 0.12, top],
            [HOLE.radius, top - 0.12],
            [HOLE.radius, top - HOLE.deep],
          ]),
          ...[0, 1, 2].map((k) => foot((k + 0.17) * ((2 * Math.PI) / 3), (k + 0.83) * ((2 * Math.PI) / 3), rim + 0.02)),
        ])!,
    },
    {
      name: 'disc',
      material: DISC,
      geometry: () =>
        new THREE.CircleGeometry(HOLE.radius + 0.05, 20).rotateX(-Math.PI / 2).translate(0, top - HOLE.deep + 0.01, 0),
    },
    {
      name: 'plus',
      material: MARK,
      geometry: () => {
        const { radius, arm, wide, high } = PLUS;
        const ring = lathe(
          [
            [radius - wide / 2, 0],
            [radius - wide / 2 + 0.05, high],
            [radius + wide / 2 - 0.05, high],
            [radius + wide / 2, 0],
          ],
          32,
        );
        return mergeGeometries([
          ring,
          block(arm * 2, high, wide, 0, high / 2, 0),
          block(wide, high, arm * 2, 0, high / 2, 0),
        ])!.translate(-PLUS.out, top - 0.01, 0);
      },
    },
    {
      name: 'legs',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          [-LEG, LEG].map((x) =>
            new THREE.CylinderGeometry(0.3, 0.3, HOLE_DEPTH + rim + 0.6, 12).translate(
              x,
              (rim + 0.6 - HOLE_DEPTH) / 2,
              0,
            ),
          ),
        )!,
    },
    ...under,
  ],
  rooms: [{ x0: -RADIUS, x1: RADIUS, z0: -RADIUS, z1: RADIUS, top }],
});

/** What its underside is closed with, `y` up. */
const floor = (y: number): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(RADIUS - 0.9, RADIUS - 0.9, 0.5, 40).translate(0, y + 0.25, 0);

export const ACTIVE_BUZZER: ModuleModel = can({
  top: 9.5,
  seam: 4,
  rim: 0.5,
  under: [{ name: 'resin', material: RESIN, geometry: () => floor(0.45) }],
});

export const PASSIVE_BUZZER: ModuleModel = can({
  top: 8.5,
  seam: 3.2,
  rim: 1,
  under: [
    { name: 'pcb', material: plain(PCB_COLORS.green, 0.4), geometry: () => floor(0.7) },
    {
      name: 'joints',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          [-LEG, LEG].map((x) => new THREE.SphereGeometry(0.95, 14, 8).scale(1, 0.55, 1).translate(x, 0.7, 0)),
        )!,
    },
  ],
});
