// Two metal cans with a slice of quartz in them. The oscillator is the size of a 14-pin chip, with legs at its corners
// only and one corner of its foot left square, by pin 1. The crystal stands on two legs, as flat as a lozenge.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { canvasFont } from '../../fonts';
import { tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries, moulded } from '../solids';
import { canvas2d, toTexture } from '../textures';
import { forEach, once, plain, type ModuleModel, type Shape } from './kit';

const PX = 40;
/** Nickel, duller than the legs are. */
const NICKEL = once(() => plain(0xc6c4bd, 0.34, 0.92));
const INK = '#2f2e2c';
/** How a maker prints it: four places, whatever they are. */
const printed = (hz: number): string => (hz / 1e6).toFixed(4);

/** Lettering with nothing round it, for a face `w` × `d` mm: `draw` works in mm from its middle. */
function lettering(w: number, d: number, draw: (g: CanvasRenderingContext2D) => void): THREE.Material {
  const [canvas, g] = canvas2d(w * PX, d * PX);
  g.scale(PX, PX);
  g.translate(w / 2, d / 2);
  g.fillStyle = INK;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  draw(g);
  return new THREE.MeshStandardMaterial({
    map: toTexture(canvas),
    roughness: 0.6,
    transparent: true,
    depthWrite: false,
  });
}

const write = (g: CanvasRenderingContext2D, words: string, y: number, size: number, width: number): void => {
  g.font = canvasFont('label', 600, size * 1.35);
  g.fillText(words, 0, y, width);
};

/** A box with round corners, seen from above, but for the front left one, which is `square`. */
const cornered =
  (w: number, d: number, corner: number, square = corner) =>
  (inset: number): THREE.Vector2[] => {
    const at = (x: number, z: number, r: number, from: number): THREE.Vector2[] =>
      Array.from({ length: 6 }, (_, i) => {
        const a = from + (i / 5) * (Math.PI / 2);
        const round = Math.max(0.02, r - inset);
        const [cx, cz] = [x * (w / 2 - inset - round), z * (d / 2 - inset - round)];
        return new THREE.Vector2(cx + round * Math.cos(a), cz + round * Math.sin(a));
      });
    return [
      ...at(1, 1, corner, 0),
      ...at(-1, 1, square, Math.PI / 2),
      ...at(-1, -1, corner, Math.PI),
      ...at(1, -1, corner, 1.5 * Math.PI),
    ];
  };

// ---- the oscillator ----

const CAN = { width: 20.4, depth: 12.9, seat: 0.7, foot: 1.5, top: 5.9 };
const LEG = { x: 3 * PITCH, z: 1.5 * PITCH };

export const OSCILLATOR: ModuleModel = {
  shapes: [
    {
      name: 'can',
      material: NICKEL,
      geometry: () =>
        mergeGeometries([
          // The foot it's welded to, a step wider than the can.
          moulded(cornered(CAN.width, CAN.depth, 2.4, 0.3), [
            [CAN.seat, 0.1],
            [CAN.seat + 0.1, 0],
            [CAN.foot - 0.15, 0],
            [CAN.foot, 0.15],
          ]),
          moulded(cornered(CAN.width - 1.9, CAN.depth - 1.9, 1.9), [
            [CAN.foot - 0.05, 0],
            [CAN.foot + 0.2, 0.25],
            [CAN.top - 0.6, 0.3],
            [CAN.top - 0.2, 0.42],
            [CAN.top, 0.85],
          ]),
        ])!,
    },
    {
      name: 'legs',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          [-1, 1].flatMap((x) =>
            [-1, 1].map((z) =>
              new THREE.CylinderGeometry(0.24, 0.24, HOLE_DEPTH + CAN.seat, 10).translate(
                x * LEG.x,
                (CAN.seat - HOLE_DEPTH) / 2,
                z * LEG.z,
              ),
            ),
          ),
        )!,
    },
    {
      // The beads of glass its legs come through.
      name: 'glass',
      material: () => plain('#1c2a2c', 0.25),
      geometry: () =>
        mergeGeometries(
          [-1, 1].flatMap((x) =>
            [-1, 1].map((z) => new THREE.CylinderGeometry(0.8, 0.8, 0.3, 14).translate(x * LEG.x, 0.6, z * LEG.z)),
          ),
        )!,
    },
  ],
  marked: forEach((hz): Shape[] => {
    const [w, d] = [17, 9.4];
    return [
      {
        name: 'print',
        material: once(() =>
          lettering(w, d, (g) => {
            write(g, `${printed(hz)} MHz`, -1.3, 2.5, w - 0.6);
            write(g, '5 V TTL', 2.2, 1.6, w);
            g.beginPath();
            g.arc(-w / 2 + 0.9, d / 2 - 0.9, 0.5, 0, Math.PI * 2);
            g.fill();
          }),
        ),
        geometry: () => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(0, CAN.top + 0.012, 0),
      },
    ];
  }),
  rooms: [{ x0: -CAN.width / 2, x1: CAN.width / 2, z0: -CAN.depth / 2, z1: CAN.depth / 2, top: CAN.top }],
};

// ---- the crystal ----

const CASE = { width: 11, depth: 4.6, seat: 0.8, foot: 1.7, top: 14.2 };
const FACE = CASE.depth / 2 - 0.62;

export const CRYSTAL: ModuleModel = {
  shapes: [
    {
      name: 'case',
      material: NICKEL,
      geometry: () =>
        mergeGeometries([
          moulded(cornered(CASE.width, CASE.depth, CASE.depth / 2 - 0.02), [
            [CASE.seat, 0.12],
            [CASE.seat + 0.12, 0],
            [CASE.foot - 0.12, 0],
            [CASE.foot, 0.12],
          ]),
          moulded(cornered(CASE.width - 1, CASE.depth - 1, CASE.depth / 2 - 0.52), [
            [CASE.foot - 0.05, 0],
            [CASE.foot + 0.2, 0.12],
            [CASE.top - 0.5, 0.12],
            [CASE.top - 0.15, 0.3],
            [CASE.top, 0.7],
          ]),
        ])!,
    },
    {
      name: 'legs',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          [-1, 1].map((side) =>
            block(0.43, HOLE_DEPTH + CASE.seat + 0.2, 0.43, side * PITCH, (CASE.seat + 0.2 - HOLE_DEPTH) / 2, 0),
          ),
        )!,
    },
  ],
  marked: forEach((hz): Shape[] => {
    const [w, h] = [6.4, 10];
    const material = once(() =>
      // Up its side, as the narrow way across has no room.
      lettering(w, h, (g) => {
        g.rotate(-Math.PI / 2);
        write(g, printed(hz), -0.9, 2.5, h - 0.4);
        write(g, 'MHz', 1.9, 1.5, h);
      }),
    );
    const face = (): THREE.BufferGeometry =>
      new THREE.PlaneGeometry(w, h).translate(0, (CASE.foot + CASE.top) / 2, FACE + 0.012);
    return [{ name: 'print', material, geometry: () => mergeGeometries([face(), face().rotateY(Math.PI)])! }];
  }),
  rooms: [{ x0: -CASE.width / 2, x1: CASE.width / 2, z0: -CASE.depth / 2, z1: CASE.depth / 2, top: CASE.top }],
};
