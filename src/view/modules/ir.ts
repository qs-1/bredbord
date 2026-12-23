// An infrared receiver standing in the breadboard, a black block with a round lens to see through, and the remote
// control it comes with, lying on the desk with its front end towards it.

import * as THREE from 'three';
import { REMOTE_KEYS } from '../../engine/sim/modules/ir';
import { canvasFont } from '../../fonts';
import { tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries } from '../solids';
import { pinX, plain, turnedLive, turnedRooms, turnedShapes, type ModuleModel, type Shape } from './kit';
import { slab, slabControls, slabPresses, slabRoom, type PressKey, type Slab } from './slab';

// ---- the receiver ----

const BODY = { foot: 4.6, width: 6, height: 7, front: 1.7, back: -1.6 };
const LENS = { radius: 2.35, y: BODY.foot + 3.9 };
const PINS = 3;

const receiver: readonly Shape[] = [
  {
    name: 'leads-legs',
    material: tinMaterial,
    geometry: () =>
      mergeGeometries(
        Array.from({ length: PINS }, (_, i) =>
          block(0.5, BODY.foot + HOLE_DEPTH + 0.4, 0.45, pinX(i, PINS), (BODY.foot + 0.4 - HOLE_DEPTH) / 2, 0),
        ),
      )!,
  },
  {
    name: 'leads-body',
    // It looks black and lets infrared through.
    material: () => plain('#1d1a22', 0.2),
    geometry: () => {
      const depth = BODY.front - BODY.back;
      const dome = new THREE.SphereGeometry(LENS.radius, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2);
      return mergeGeometries([
        block(BODY.width, BODY.height, depth, 0, BODY.foot + BODY.height / 2, (BODY.front + BODY.back) / 2, 0.3),
        dome.scale(1, 1, 0.95).translate(0, LENS.y, BODY.front - 0.05),
      ])!;
    },
  },
];

// ---- the remote ----

const [ACROSS, DOWN, FIRST] = [11.1, 10, 12.2];
const LAYOUT = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['*', '0', '#'],
  ['', 'up', ''],
  ['left', 'OK', 'right'],
  ['', 'down', ''],
];
const MIDDLE = 20.25;
const keys: readonly PressKey[] = LAYOUT.flatMap((row, r) =>
  row.flatMap((name, c) =>
    name in REMOTE_KEYS
      ? [{ name, x: MIDDLE + (c - 1) * ACROSS, z: FIRST + r * DOWN, half: r > 3 ? 4.4 : 4.15, round: true }]
      : [],
  ),
);
const ARROWS: Readonly<Record<string, number>> = { up: 0, right: 1, down: 2, left: 3 };

const remote: Slab = {
  x0: -MIDDLE,
  x1: MIDDLE,
  z0: 14,
  z1: 100,
  height: 6.8,
  corner: 5.5,
  color: '#1a1a1c',
  roughness: 0.42,
  px: 16,
  print(g, w, d) {
    // The printed sheet stuck on its face, a hair inside the edge.
    g.strokeStyle = '#2d2d30';
    g.lineWidth = 0.35;
    g.beginPath();
    g.roundRect(1.3, 1.3, w - 2.6, d - 2.6, 4.4);
    g.stroke();
    // The white cross the arrows stand on.
    g.fillStyle = '#f2f2ef';
    const [z, reach] = [FIRST + 5 * DOWN, 9.4];
    g.beginPath();
    g.roundRect(MIDDLE - 4.6, z - reach, 9.2, reach * 2, 2);
    g.roundRect(MIDDLE - reach, z - 4.6, reach * 2, 9.2, 2);
    g.fill();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const { name, x, z: at, half } of keys) {
      const red = name === '*' || name === '#' || name === 'OK';
      const disc = (r: number, color: string): void => {
        g.fillStyle = color;
        g.beginPath();
        g.arc(x, at, r, 0, Math.PI * 2);
        g.fill();
      };
      const arrow = ARROWS[name];
      disc(half, red ? '#8d1f1b' : arrow !== undefined ? '#1668a3' : '#8f9194');
      disc(half - 0.35, red ? '#d9302a' : arrow !== undefined ? '#2a95dc' : '#f4f4f1');
      g.save();
      g.translate(x, at);
      if (arrow !== undefined) {
        g.rotate((arrow * Math.PI) / 2);
        g.fillStyle = '#17171a';
        g.beginPath();
        g.moveTo(0, -1.4);
        g.lineTo(1.5, 1.1);
        g.lineTo(-1.5, 1.1);
        g.fill();
      } else {
        g.scale(0.1, 0.1);
        g.fillStyle = '#17171a';
        g.font = canvasFont('label', 600, name === 'OK' ? 34 : name === '*' ? 66 : 48);
        g.fillText(name, 0, name === '*' ? 11 : 2.5);
      }
      g.restore();
    }
  },
};
const remoteShapes: readonly Shape[] = [
  ...slab(remote),
  {
    name: 'led',
    material: () => plain('#2a2530', 0.15, 0, 'foot'),
    geometry: () =>
      new THREE.CylinderGeometry(2.3, 2.3, 1.6, 20, 1, false)
        .rotateX(Math.PI / 2)
        .translate(0, remote.height / 2, remote.z0 - 0.3),
  },
];

const TURNED = remote.z0 + remote.z1;
const rooms = [slabRoom(remote)];
const controls = slabControls(remote, keys);
const lead: NonNullable<ModuleModel['lead']> = {
  rooms: [
    {
      x0: -BODY.width / 2,
      x1: BODY.width / 2,
      z0: BODY.back,
      z1: BODY.front + LENS.radius,
      top: BODY.foot + BODY.height,
      bottom: BODY.foot,
    },
    { x0: pinX(0, PINS) - 0.3, x1: pinX(2, PINS) + 0.3, z0: -0.3, z1: 0.3, top: BODY.foot },
  ],
  shapes: () => receiver,
};

export const IR_REMOTE: ModuleModel = {
  shapes: remoteShapes,
  rooms,
  controls,
  live: () => slabPresses(remote, keys),
  lead,
  far: {
    shapes: turnedShapes(remoteShapes, TURNED),
    rooms: turnedRooms(rooms, TURNED),
    controls: controls.map(({ name, room }) => ({ name, room: turnedRooms([room], TURNED)[0] })),
    live: () => turnedLive(slabPresses(remote, keys), TURNED),
    lead,
  },
};
