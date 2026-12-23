// A photoresistor: a small ceramic disc on two legs, facing up. Its top is two silver plates with a track snaking
// between them, which is what feels the light, all under a clear lacquer.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { roundCorners, tube } from '../geometry';
import { tinMaterial } from '../materials';
import { HOLE_DEPTH, mergeGeometries, moulded } from '../solids';
import { canvas2d, speckle, toTexture } from '../textures';
import { once, plain, type ModuleModel } from './kit';

/** The disc: how high it stands, where its sides turn from bare ceramic to lacquer, and how flat its front and back are. */
const BODY = { foot: 6.4, lacquer: 7.5, top: 8.5, radius: 2.55, flat: 2.15 };
/** The legs come through it this far from its middle, and show on top as two dots of solder. */
const LEG = 1.55;

/** Round, with its front and back cut flat; drawn in by `inset`. */
function outline(inset: number): THREE.Vector2[] {
  const [r, z] = [BODY.radius - inset, BODY.flat - inset];
  const half = Math.asin(z / r);
  const side = (middle: number): THREE.Vector2[] =>
    Array.from({ length: 13 }, (_, i) => {
      const a = middle - half + (i / 12) * 2 * half;
      return new THREE.Vector2(r * Math.cos(a), r * Math.sin(a));
    });
  return [...side(0), ...side(Math.PI)];
}

function leg(side: -1 | 1): THREE.BufferGeometry {
  const way = [
    [(side * PITCH) / 2, -HOLE_DEPTH],
    [(side * PITCH) / 2, 2.6],
    [side * LEG, 4.6],
    [side * LEG, BODY.foot + 0.3],
  ].map(([x, y]) => new THREE.Vector3(x, y, 0));
  return tube(roundCorners(way, 0.9, 4), 0.25, 6, false);
}

/** Its face from above, `SPAN` mm each way. */
const SPAN = 5.2;
function face(): THREE.Material {
  const px = 60;
  const [canvas, g] = canvas2d(SPAN * px, SPAN * px);
  g.scale(px, px);
  g.translate(SPAN / 2, SPAN / 2);
  // The lacquer's colour shows where the silver stops short of the edge.
  g.fillStyle = '#b5462a';
  g.fillRect(-SPAN / 2, -SPAN / 2, SPAN, SPAN);
  const shape = new Path2D();
  outline(0.2).forEach(({ x, y }, i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  shape.closePath();
  g.fillStyle = '#d6d5d0';
  g.fill(shape);
  // The track goes to and fro from the back to the front, in at one side and out at the other.
  const [across, bends] = [1.02, 7];
  const step = (2 * BODY.flat + 0.3) / bends;
  g.beginPath();
  g.moveTo(BODY.radius, -BODY.flat + 0.1);
  for (let i = 0; i < bends; i++) {
    const [way, z] = [i % 2 ? 1 : -1, (i - bends / 2 + 0.5) * step];
    const r = step / 2;
    g.lineTo(way * (across - r), z);
    if (i < bends - 1) g.arc(way * (across - r), z + r, r, -Math.PI / 2, Math.PI / 2, way < 0);
  }
  g.lineTo(-BODY.radius, BODY.flat - 0.1);
  g.lineWidth = 0.27;
  g.strokeStyle = '#a93d22';
  g.stroke();
  g.setTransform(1, 0, 0, 1, 0, 0);
  speckle(g, canvas.width, canvas.height, 500, 'rgba(255, 255, 255, 0.05)', 'rgba(0, 0, 0, 0.05)');
  return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.24, metalness: 0.08 });
}

function top(): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(new THREE.Shape(outline(0.1).map(({ x, y }) => new THREE.Vector2(x, -y))));
  const [at, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
  for (let i = 0; i < at.count; i++) uv.setXY(i, at.getX(i) / SPAN + 0.5, at.getY(i) / SPAN + 0.5);
  return g.rotateX(-Math.PI / 2).translate(0, BODY.top + 0.012, 0);
}

export const PHOTORESISTOR: ModuleModel = {
  shapes: [
    { name: 'legs', material: tinMaterial, geometry: () => mergeGeometries([leg(-1), leg(1)])! },
    {
      name: 'ceramic',
      material: () => plain('#e9e2d6', 0.55),
      geometry: () =>
        moulded(outline, [
          [BODY.foot, 0.16],
          [BODY.foot + 0.14, 0],
          [BODY.lacquer, 0],
        ]),
    },
    {
      name: 'lacquer',
      material: () => plain('#c5532f', 0.3),
      geometry: () =>
        moulded(outline, [
          [BODY.lacquer, 0],
          [BODY.top - 0.12, 0],
          [BODY.top, 0.1],
        ]),
    },
    { name: 'face', material: once(face), geometry: top },
    {
      name: 'solder',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          [-1, 1].map((side) =>
            new THREE.SphereGeometry(0.36, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2)
              .scale(1, 0.5, 1)
              .translate(side * LEG * 1.06, BODY.top, 0),
          ),
        )!,
    },
  ],
  rooms: [
    { x0: -BODY.radius, x1: BODY.radius, z0: -BODY.flat, z1: BODY.flat, top: BODY.top, bottom: BODY.foot },
    { x0: -LEG - 0.3, x1: LEG + 0.3, z0: -0.3, z1: 0.3, top: BODY.foot },
  ],
};
