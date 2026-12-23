// A small sealed relay in the outline of a 16-pin DIP: a black box as tall as it's wide, with how its contacts are
// joined printed on top. It lies across the centre channel, pin 1 at its front left corner and the step in its lid
// at that end.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { canvasFont } from '../../fonts';
import { epoxyMaterial, tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries, moulded, roundedBox } from '../solids';
import { canvas2d, speckle, toTexture } from '../textures';
import { once, type ModuleModel } from './kit';

/** The box: it stands on little feet, `seat` up. */
const BOX = { width: 20.4, depth: 10, seat: 0.45, top: 11.5, corner: 0.35 };
/** The step cut into the lid at the coil's end: how far in, how wide, how deep. */
const STEP = { x: 1.5, z: 2.3, deep: 0.65 };
/** How far in the flat of the lid starts from its sides. */
const EDGE = 0.22;
/** Its legs, by the columns they're in, and how far they are from its middle. */
const COLUMNS = [0, 3, 5, 7];
const ROW = 3.81;
const PX = 40;
/** The box's own colour, for what's printed on it. */
const BLACK = '#2b2c2f';
const WHITE = '#cfd1d5';

const legX = (column: number): number => (column - 3.5) * PITCH;

/** The lid's outline, with the step cut into its left end. */
const lid = (inset: number): THREE.Vector2[] => {
  const box = roundedBox(BOX.width, BOX.depth, BOX.corner)(inset);
  const [x, z] = [-BOX.width / 2 + inset, STEP.z / 2 + inset];
  // The corners come round from the front right; the left end's side is between the second and the third.
  const half = box.length / 2;
  return [
    ...box.slice(0, half),
    new THREE.Vector2(x, z),
    new THREE.Vector2(x + STEP.x, z),
    new THREE.Vector2(x + STEP.x, -z),
    new THREE.Vector2(x, -z),
    ...box.slice(half),
  ];
};

/** A flat picture of `w` × `d` mm of the box's plastic: `paint` draws on it in mm, from its middle. */
function printed(w: number, d: number, paint: (g: CanvasRenderingContext2D) => void): THREE.Material {
  const [canvas, g] = canvas2d(w * PX, d * PX);
  g.fillStyle = BLACK;
  g.fillRect(0, 0, canvas.width, canvas.height);
  speckle(g, canvas.width, canvas.height, w * d * 9, 'rgba(0, 0, 0, 0.22)', 'rgba(255, 255, 255, 0.03)');
  g.scale(PX, PX);
  g.translate(w / 2, d / 2);
  g.fillStyle = g.strokeStyle = WHITE;
  g.lineCap = g.lineJoin = 'round';
  paint(g);
  return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.44 });
}

const write = (g: CanvasRenderingContext2D, words: string, x: number, y: number, size: number, weight = 600): void => {
  g.font = canvasFont('label', weight, size * 1.35);
  g.textBaseline = 'middle';
  g.fillText(words, x, y);
};

/** What's on top: its coil's voltage, what its contacts carry, and how they go, each number on its pin's side. */
function top(g: CanvasRenderingContext2D): void {
  g.textAlign = 'left';
  write(g, '5VDC', -9.1, -3, 2, 700);
  write(g, '2A 30VDC', -9.1, 2.05, 1.15);
  write(g, '0.6A 125VAC', -9.1, 3.65, 1.15);
  // The dimple it was filled through.
  const dimple = g.createRadialGradient(-1.7, 0, 0, -1.7, 0, 0.75);
  dimple.addColorStop(0, '#3b3c40');
  dimple.addColorStop(0.3, '#1a1b1d');
  dimple.addColorStop(0.85, '#1d1e20');
  dimple.addColorStop(1, '#3a3b3f');
  g.fillStyle = dimple;
  g.beginPath();
  g.arc(-1.7, 0, 0.75, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = WHITE;
  g.lineWidth = 0.17;
  g.textAlign = 'center';
  const line = (...at: [number, number][]): void => {
    g.beginPath();
    at.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
  };
  const pad = (x: number, y: number): void => g.fillRect(x - 0.45, y - 0.14, 0.9, 0.28);
  const [coil, com, nc, no] = [0.9, 3.4, 5.9, 8.5];
  for (const side of [-1, 1]) {
    const [numbers, pads] = [side * 3.8, side * 2.65];
    for (const [x, pin] of [
      [coil, side < 0 ? 16 : 1],
      [com, side < 0 ? 13 : 4],
      [nc, side < 0 ? 11 : 6],
      [no, side < 0 ? 9 : 8],
    ] as const) {
      write(g, String(pin), x, numbers, 1.3);
      pad(x, pads);
    }
    line([coil, pads], [coil, side * 0.65]);
    // From the common leg over to the blade, which rests on the closed contact.
    line([com, pads], [com, side * 0.75], [7.35, side * 0.75], [6.7, side * 2.05]);
    line([nc, pads], [nc, side * 1.75], [6.5, side * 1.75]);
    line([no, pads], [no, side * 1.75], [7.7, side * 1.75], [7.95, side * 1.5]);
  }
  g.strokeRect(coil - 0.95, -0.65, 1.9, 1.3);
}

export const RELAY: ModuleModel = {
  shapes: [
    {
      name: 'box',
      material: epoxyMaterial,
      geometry: () => {
        const box = roundedBox(BOX.width, BOX.depth, BOX.corner);
        const floor = BOX.top - STEP.deep;
        return mergeGeometries([
          moulded(box, [
            [BOX.seat, 0.12],
            [BOX.seat + 0.12, 0],
            [floor, 0],
          ]),
          moulded(lid, [
            [floor, 0],
            [BOX.top - EDGE, 0],
            [BOX.top - EDGE / 3, EDGE / 3],
            [BOX.top, EDGE],
          ]),
          // Its feet, by the legs at its corners.
          ...[-1, 1].flatMap((x) => [-1, 1].map((z) => block(1.2, 0.6, 1, x * 9.3, 0.3, z * 4.3))),
        ])!;
      },
    },
    {
      name: 'print',
      material: once(() => printed(BOX.width, BOX.depth, top)),
      geometry: () => {
        // Seen from above, z runs down the picture.
        const outline = lid(EDGE + 0.02).map((p) => new THREE.Vector2(p.x, -p.y));
        const g = new THREE.ShapeGeometry(new THREE.Shape(outline)).rotateX(-Math.PI / 2);
        const [at, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
        for (let i = 0; i < uv.count; i++) uv.setXY(i, at.getX(i) / BOX.width + 0.5, 0.5 - at.getZ(i) / BOX.depth);
        return g.translate(0, BOX.top + 0.01, 0);
      },
    },
    {
      // On its back, what it's been passed for, as theirs is.
      name: 'back',
      material: once(() =>
        printed(17, 7.5, (g) => {
          g.textAlign = 'right';
          ['0.6A 125VAC', '0.6A 110VDC', '2A 30VDC'].forEach((words, i) => write(g, words, 7.7, -2.9 + i * 1.6, 1.2));
          g.textAlign = 'left';
          write(g, '2231 C1', -7.7, 2.6, 1.7);
        }),
      ),
      geometry: () => new THREE.PlaneGeometry(17, 7.5).rotateY(Math.PI).translate(0, 6.4, -BOX.depth / 2 - 0.01),
    },
    {
      name: 'legs',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          COLUMNS.flatMap((column) =>
            [-1, 1].map((side) =>
              block(0.5, HOLE_DEPTH + BOX.seat + 0.2, 0.3, legX(column), (BOX.seat + 0.2 - HOLE_DEPTH) / 2, side * ROW),
            ),
          ),
        )!,
    },
  ],
  rooms: [{ x0: -BOX.width / 2, x1: BOX.width / 2, z0: -BOX.depth / 2, z1: BOX.depth / 2, top: BOX.top }],
};
