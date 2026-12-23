// A 4 × 4 membrane keypad lying on the desk, and its flat cable with a plug on the end. In front of the breadboard the
// cable is folded under the pad, as people do to have it the right way up; behind, it comes straight out of its foot.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { KEYS } from '../../engine/sim/modules/keypad';
import { canvasFont } from '../../fonts';
import { grounded } from '../grounding';
import {
  leadPath,
  PLUG,
  plugRoom,
  plugs,
  turnedLive,
  turnedRooms,
  turnedShapes,
  type Lie,
  type ModuleModel,
  type Shape,
} from './kit';
import { slab, slabControls, slabPresses, slabRoom, type PressKey, type Slab } from './slab';

const KEY = { apart: 14.7, down: 14.4, half: 5.8 };
const WAYS = 8;

const pad: Slab = {
  x0: -34.5,
  x1: 34.5,
  z0: 13,
  z1: 89,
  height: 0.9,
  corner: 3.5,
  color: '#1b1b1d',
  roughness: 0.5,
  px: 13,
  print(g, w, d) {
    g.strokeStyle = '#f1f1ee';
    g.lineWidth = 0.7;
    g.beginPath();
    g.roundRect(2.6, 2.6, w - 5.2, d - 5.2, 2.6);
    g.stroke();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const { name, x, z, half } of keys) {
      g.beginPath();
      g.roundRect(x - half, z - half, half * 2, half * 2, 1.2);
      g.fillStyle = /\d/.test(name) ? '#3f83cf' : '#d8322c';
      g.fill();
      g.lineWidth = 0.55;
      g.stroke();
      g.fillStyle = '#ffffff';
      // Set large and shrunk: text of a few pixels isn't laid out well.
      g.save();
      g.translate(x, z + (name === '*' ? 1.4 : 0.35));
      g.scale(0.1, 0.1);
      g.font = canvasFont('label', 500, name === '*' ? 98 : 72);
      g.fillText(name, 0, 0);
      g.restore();
    }
  },
};
const keys: readonly PressKey[] = KEYS.map((name, k) => ({
  name,
  x: 34.5 + ((k & 3) - 1.5) * KEY.apart,
  z: 38 + ((k >> 2) - 1.5) * KEY.down,
  half: KEY.half,
}));

/** The cable: clear plastic with eight silver tracks in it, as wide as its plug and bending only up and down. */
function cable(lie: Lie, far: boolean): THREE.BufferGeometry {
  const { z0 } = pad;
  const path = new THREE.CatmullRomCurve3(
    leadPath(
      lie,
      [0, PLUG - 0.5, 0],
      far
        ? [
            [0, 2.2, z0 - 6],
            [0, 0.5, z0 - 1],
            [0, 0.5, z0 + 1],
          ]
        : [
            [0, 2.2, z0 - 7],
            [0, 0.2, z0 - 1.5],
            [0, 0.12, z0 + 3],
          ],
    ),
    false,
    'centripetal',
  ).getPoints(70);
  const across = Array.from({ length: WAYS }, (_, i) => [i * PITCH + 0.45, i * PITCH + 2.09]).flat();
  const edges = [0, ...across, WAYS * PITCH].map((x) => x - (WAYS * PITCH) / 2);
  const [clear, silver] = [new THREE.Color('#dcdcd6'), new THREE.Color('#a4a7aa')];
  const [at, colors, normals]: number[][] = [[], [], []];
  const turn = (i: number): THREE.Vector3 => {
    const along = path[Math.min(i + 1, path.length - 1)].clone().sub(path[Math.max(i - 1, 0)]);
    return new THREE.Vector3(0, along.z, -along.y).normalize();
  };
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, b, na, nb] = [path[i], path[i + 1], turn(i), turn(i + 1)];
    for (let k = 0; k + 1 < edges.length; k++) {
      const { r, g, b: blue } = k % 2 ? silver : clear;
      for (const [p, n, x] of [
        [a, na, edges[k]],
        [b, nb, edges[k]],
        [b, nb, edges[k + 1]],
        [a, na, edges[k]],
        [b, nb, edges[k + 1]],
        [a, na, edges[k + 1]],
      ] as const) {
        at.push(x, p.y, p.z);
        normals.push(n.x, n.y, n.z);
        colors.push(r, g, blue);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((at.length / 3) * 2), 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}
const cableMaterial = grounded(
  new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.15, side: THREE.DoubleSide }),
  'part',
);

const lead = (far: boolean): NonNullable<ModuleModel['lead']> => ({
  rooms: [plugRoom(WAYS)],
  shapes: (lie): Shape[] => [
    ...plugs(WAYS, WAYS),
    { name: 'leads-cable', material: cableMaterial, geometry: () => cable(lie, far) },
  ],
});

const TURNED = pad.z0 + pad.z1;
const shapes = slab(pad);
const rooms = [slabRoom(pad)];
const controls = slabControls(pad, keys);

export const KEYPAD: ModuleModel = {
  shapes,
  rooms,
  controls,
  live: () => slabPresses(pad, keys),
  lead: lead(false),
  far: {
    shapes: turnedShapes(shapes, TURNED),
    rooms: turnedRooms(rooms, TURNED),
    controls: controls.map(({ name, room }) => ({ name, room: turnedRooms([room], TURNED)[0] })),
    live: () => turnedLive(slabPresses(pad, keys), TURNED),
    lead: lead(true),
  },
};
