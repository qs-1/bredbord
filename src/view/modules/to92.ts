// A thermometer in a TO-92, a transistor's package: a stub of black plastic, round at the back with its flat face to
// you, on three legs spread to fit a breadboard.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { canvasFont } from '../../fonts';
import { epoxyMaterial, tinMaterial } from '../materials';
import { HOLE_DEPTH, mergeGeometries, moulded } from '../solids';
import { canvas2d, speckle, toTexture } from '../textures';
import { once, type ModuleModel } from './kit';

/** The plastic: its foot and height, how round its back is, and its front, whose corners are cut off. */
const BODY = { foot: 3.4, height: 4.7, radius: 2.35, front: 1.35, corner: 0.42 };
/** The legs come out of it half as far apart as the holes are, and spread between these heights. */
const LEG = { apart: PITCH / 2, from: 2.7, to: 0.9, wide: 0.46, thick: 0.4 };

/** Its outline from above, drawn in by `inset`. */
function outline(inset: number): THREE.Vector2[] {
  const { radius, front, corner } = BODY;
  const [r, z] = [radius - inset, front - inset];
  const back = Array.from({ length: 21 }, (_, i) => {
    const a = Math.PI + (i / 20) * Math.PI;
    return new THREE.Vector2(r * Math.cos(a), r * Math.sin(a));
  });
  return [
    ...back,
    new THREE.Vector2(r, z - corner),
    new THREE.Vector2(r - corner, z),
    new THREE.Vector2(corner - r, z),
    new THREE.Vector2(-r, z - corner),
  ];
}

/** A leg going from `x` where it leaves the plastic to the hole at `hole`. */
function leg(x: number, hole: number): THREE.BufferGeometry {
  const half = LEG.wide / 2;
  const way = [
    [x, BODY.foot + 0.2],
    [x, LEG.from],
    [hole, LEG.to],
    [hole, -HOLE_DEPTH],
  ];
  const s = new THREE.Shape([
    ...way.map(([at, y]) => new THREE.Vector2(at - half, y)),
    ...way.map(([at, y]) => new THREE.Vector2(at + half, y)).reverse(),
  ]);
  return new THREE.ExtrudeGeometry(s, { depth: LEG.thick, bevelEnabled: false }).translate(0, 0, -LEG.thick / 2);
}

/** What the laser has left on its face: what it is, over when and where it was made. */
const FACE = { width: 2 * (BODY.radius - BODY.corner) - 0.12, height: BODY.height - 0.4 };
function face(lines: readonly [string, string, string]): THREE.Material {
  const px = 90;
  const [canvas, g] = canvas2d(FACE.width * px, FACE.height * px);
  g.fillStyle = '#232427';
  g.fillRect(0, 0, canvas.width, canvas.height);
  speckle(g, canvas.width, canvas.height, 700, 'rgba(255, 255, 255, 0.03)', 'rgba(0, 0, 0, 0.12)');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const [line, at, size, color] of [
    [lines[0], 0.24, 1.32, '#d3d2cd'],
    [lines[1], 0.55, 0.94, '#a5a49f'],
    [lines[2], 0.8, 0.94, '#a5a49f'],
  ] as const) {
    g.fillStyle = color;
    g.font = canvasFont('label', 500, size * px);
    g.fillText(line, canvas.width / 2, canvas.height * at);
  }
  return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.55 });
}

const top = BODY.foot + BODY.height;

export const to92 = (...lines: [string, string, string]): ModuleModel => ({
  shapes: [
    {
      name: 'legs',
      material: tinMaterial,
      geometry: () => mergeGeometries([-1, 0, 1].map((k) => leg(k * LEG.apart, k * PITCH)))!,
    },
    {
      name: 'plastic',
      material: epoxyMaterial,
      geometry: () =>
        moulded(outline, [
          [BODY.foot, 0.16],
          [BODY.foot + 0.14, 0],
          [top - 0.18, 0],
          [top - 0.05, 0.06],
          [top, 0.2],
        ]),
    },
    {
      name: 'face',
      material: once(() => face(lines)),
      geometry: () =>
        new THREE.PlaneGeometry(FACE.width, FACE.height).translate(0, (BODY.foot + top) / 2, BODY.front + 0.012),
    },
  ],
  rooms: [
    { x0: -BODY.radius, x1: BODY.radius, z0: -BODY.radius, z1: BODY.front, top, bottom: BODY.foot },
    { x0: -PITCH - 0.3, x1: PITCH + 0.3, z0: -0.3, z1: 0.3, top: BODY.foot },
  ],
});
