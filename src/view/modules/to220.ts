// A power part in a TO-220: a block of black plastic on a metal tab, standing on three legs with its face to you.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { canvasFont } from '../../fonts';
import { epoxyMaterial, tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries } from '../solids';
import { canvas2d, speckle, toTexture } from '../textures';
import { once, pinX, type ModuleModel } from './kit';

/** The plastic: `front` and `back` of it along z, the legs at 0. */
const BODY = { width: 10, base: 4.4, top: 13.6, front: 1.9, back: -1.3 };
const TAB = { back: -2.6, top: 20, hole: 3.8, holeY: 17.1, notch: 1.1 };
/** Where the legs narrow, which is as deep as they go in. */
const SHOULDER = 0.7;

const tab = (): THREE.BufferGeometry => {
  const w = BODY.width / 2;
  const s = new THREE.Shape();
  // Cut in at both sides where the plastic ends, as they all are.
  s.moveTo(-w, BODY.base + 0.6)
    .lineTo(w, BODY.base + 0.6)
    .lineTo(w, BODY.top - 0.2)
    .lineTo(w - TAB.notch, BODY.top + 0.4)
    .lineTo(w - TAB.notch, BODY.top + 1.6)
    .lineTo(w, BODY.top + 2.2)
    .lineTo(w, TAB.top - 0.5)
    .lineTo(w - 0.5, TAB.top)
    .lineTo(0.5 - w, TAB.top)
    .lineTo(-w, TAB.top - 0.5)
    .lineTo(-w, BODY.top + 2.2)
    .lineTo(TAB.notch - w, BODY.top + 1.6)
    .lineTo(TAB.notch - w, BODY.top + 0.4)
    .lineTo(-w, BODY.top - 0.2);
  s.holes.push(new THREE.Path().absellipse(0, TAB.holeY, TAB.hole / 2, TAB.hole / 2, 0, Math.PI * 2));
  return new THREE.ExtrudeGeometry(s, {
    depth: BODY.back - TAB.back - 0.1,
    bevelThickness: 0.05,
    bevelSize: 0.05,
    bevelOffset: -0.05,
    bevelSegments: 1,
    curveSegments: 28,
  }).translate(0, 0, TAB.back + 0.05);
};

/** The plastic, sloping in a little to its face as a moulded part does to come out of its mould. */
const plastic = (): THREE.BufferGeometry => {
  const depth = BODY.front - BODY.back;
  const height = BODY.top - BODY.base;
  const g = new THREE.BoxGeometry(BODY.width, height, depth, 1, 1, 1);
  const at = g.getAttribute('position');
  for (let i = 0; i < at.count; i++) if (at.getZ(i) > 0) at.setXY(i, at.getX(i) * 0.95, at.getY(i) * 0.95);
  g.computeVertexNormals();
  return g.translate(0, (BODY.base + BODY.top) / 2, (BODY.front + BODY.back) / 2);
};

function face(lines: readonly string[]): THREE.Material {
  const [w, h] = [BODY.width * 0.95 - 0.4, (BODY.top - BODY.base) * 0.95 - 0.4];
  const px = 40;
  const [canvas, g] = canvas2d(w * px, h * px);
  g.fillStyle = '#1c1c1e';
  g.fillRect(0, 0, canvas.width, canvas.height);
  speckle(g, canvas.width, canvas.height, 900, 'rgba(255, 255, 255, 0.03)', 'rgba(0, 0, 0, 0.12)');
  // The dimple the mould leaves.
  g.fillStyle = '#151517';
  g.beginPath();
  g.arc(canvas.width * 0.5, canvas.height * 0.8, 0.75 * px, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#c9c8c4';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((line, i) => {
    let size = 2 * px;
    g.font = canvasFont('label', 500, size);
    size = Math.min(size, (size * canvas.width * 0.88) / g.measureText(line).width);
    g.font = canvasFont('label', 500, size);
    g.fillText(line, canvas.width / 2, canvas.height * (0.26 + 0.26 * i));
  });
  return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.55 });
}

export const to220 = (...lines: string[]): ModuleModel => ({
  shapes: [
    {
      name: 'legs',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          [0, 1, 2].flatMap((k) => [
            block(0.75, SHOULDER + HOLE_DEPTH, 0.5, pinX(k, 3), (SHOULDER - HOLE_DEPTH) / 2, 0),
            block(1.25, BODY.base - SHOULDER + 0.2, 0.5, pinX(k, 3), (BODY.base + SHOULDER + 0.2) / 2, 0),
          ]),
        )!,
    },
    { name: 'tab', material: tinMaterial, geometry: tab },
    { name: 'plastic', material: epoxyMaterial, geometry: plastic },
    {
      name: 'face',
      material: once(() => face(lines)),
      geometry: () =>
        new THREE.PlaneGeometry(BODY.width * 0.95 - 0.4, (BODY.top - BODY.base) * 0.95 - 0.4).translate(
          0,
          (BODY.base + BODY.top) / 2,
          BODY.front + 0.01,
        ),
    },
  ],
  rooms: [
    { x0: -BODY.width / 2, x1: BODY.width / 2, z0: TAB.back, z1: BODY.front, top: TAB.top, bottom: BODY.base },
    { x0: -PITCH - 0.7, x1: PITCH + 0.7, z0: -0.5, z1: 0.5, top: BODY.base },
  ],
});
