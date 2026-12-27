// A small loudspeaker on two white wires, lying on its magnet beside the board: a steel frame 28 mm across and 4.5 mm
// high, a black paper ring round the top, and a cone of shiny black film pressed into ripples.

import * as THREE from 'three';
import type { Speaker } from '../../engine/sim/modules/speaker';
import { grounded } from '../grounding';
import { tinMaterial, WIRE_HEX } from '../materials';
import { HOLE_DEPTH, mergeGeometries, turned } from '../solids';
import { leadPath, once, pinX, plain, wires, type ModuleModel, type Shape } from './kit';
import { moved } from './smd';

const RADIUS = 14;
const TOP = 4.5;
/** Its middle, away from the board's edge. */
const Z = 27;
/** Where the wires are soldered on, under the rim. */
const TAB = { x: 3.1, y: 1.7, z: Z - RADIUS + 1.6 };
/** How far the cone is drawn to move at as much as it's made for, mm: more than a real one does, or it'd not be seen. */
const REACH = 0.45;

/** How big it is, and where its wires are soldered on: from its middle, up from what it lies on, and in from its rim. */
export const SPEAKER_RADIUS = RADIUS;
export const SPEAKER_TOP = TOP;
export const SPEAKER_TAB = { x: TAB.x, y: TAB.y, in: 1.6 };

/** The film of its cone, pressed into ripples. */
const coneShape = (): THREE.BufferGeometry =>
  turned(
    [
      [11.25, 4.4],
      [10.9, 4.15],
      [10, 3.72],
      [8.6, 3.45],
      [7.3, 3.42],
      [6.8, 3.55],
      [6.4, 3.86],
      [6, 3.98],
      [5.6, 3.86],
      [5.2, 3.56],
      [4.8, 3.5],
      [4.4, 3.64],
      [4.05, 3.92],
      [3.7, 4.02],
      [3.3, 3.9],
      [2.8, 3.66],
      [1.6, 3.54],
      [0, 3.5],
    ],
    64,
  );
const filmOn = (on: 'part' | 'foot'): THREE.MeshStandardMaterial => {
  const film = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.3, envMapIntensity: 0.45 });
  return on === 'foot' ? grounded(film, on) : film;
};
const stillFilm = { part: once(() => filmOn('part')), foot: once(() => filmOn('foot')) };

/** What of it stands still: its frame and the paper round its top. Its middle is at the origin. */
const frameShapes = (on: 'part' | 'foot'): Shape[] => [
  {
    name: 'frame',
    material: plain(0xb4b8bd, 0.32, 0.9, on),
    geometry: () =>
      turned(
        [
          [0, 0],
          [5.5, 0],
          [5.8, 0.3],
          [5.8, 1.7],
          [11.6, 2.1],
          [12.6, 2.6],
          [13.6, 2.7],
          [13.9, 2.95],
          [RADIUS, 3.3],
          [RADIUS, TOP - 0.35],
          [13.85, TOP - 0.1],
          [13.6, TOP],
          [13.1, TOP],
          [13.1, TOP - 0.4],
        ],
        64,
      ),
  },
  {
    name: 'paper',
    material: plain(0x242527, 0.95, 0, on),
    geometry: () =>
      turned(
        [
          [13.15, TOP - 0.4],
          [13.1, TOP - 0.05],
          [12.9, TOP + 0.02],
          [11.4, TOP + 0.02],
          [11.2, TOP - 0.05],
          [11.1, TOP - 0.7],
        ],
        64,
      ),
  },
];
/** One that isn't seen to move, for a part that has a speaker with it. */
export const speakerShapes = (on: 'part' | 'foot'): Shape[] => [
  ...frameShapes(on),
  { name: 'cone', material: stillFilm[on], geometry: coneShape },
];

export const SPEAKER: ModuleModel = {
  shapes: moved(frameShapes('foot'), new THREE.Matrix4().makeTranslation(0, 0, Z)),
  rooms: [{ x0: -RADIUS, x1: RADIUS, z0: Z - RADIUS, z1: Z + RADIUS, top: TOP + 0.4 }],
  lead: {
    rooms: [{ x0: -1.9, x1: 1.9, z0: -0.7, z1: 0.7, top: 4 }],
    shapes: (lie) => {
      const at = [0, 1].map((i) => pinX(lie.crossed ? 1 - i : i, 2));
      return [
        wires('leads-wires', () =>
          at.map((x, i) => {
            const side = i ? 1 : -1;
            return {
              // Both are white; one has yellowed a little.
              color: i ? WIRE_HEX.white : 0xeeece4,
              radius: 0.55,
              path: leadPath(
                lie,
                [x, 1.3, 0],
                [
                  [side * 2.7, 0.8, 5],
                  [side * TAB.x, 0.75, 9.5],
                  [side * TAB.x, TAB.y, TAB.z],
                ],
                // One goes over the other where they cross.
                i ? 0 : 2,
              ),
            };
          }),
        ),
        {
          name: 'leads-ends',
          material: tinMaterial,
          geometry: () =>
            mergeGeometries(
              at.map((x) =>
                new THREE.CylinderGeometry(0.36, 0.36, HOLE_DEPTH + 1.5, 8).translate(x, (1.5 - HOLE_DEPTH) / 2, 0),
              ),
            )!,
        },
      ];
    },
  },
  live() {
    const film = filmOn('foot');
    const cone = coneShape();
    const object = new THREE.Mesh(cone, film);
    object.position.z = Z;
    object.receiveShadow = true;
    return {
      object,
      update({ state }) {
        const now = REACH * ((state as Speaker | null)?.moved ?? 0);
        if (Math.abs(now - object.position.y) < 0.01) return false;
        object.position.y = now;
        return true;
      },
      dispose() {
        cone.dispose();
        film.dispose();
      },
    };
  },
};
