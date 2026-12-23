// The GY-521: a small blue board with an MPU-6050 in the middle of it, its regulator at the VCC end, and the way its
// axes go printed at the other.

import * as THREE from 'three';
import { boardRooms, PCB_COLORS, pinX, type BoardSpec, type ModuleModel, type Print } from './kit';
import {
  capacitor,
  chip,
  flatChip,
  lamp,
  led,
  populated,
  resistor,
  rounds,
  SILK,
  tantalum,
  TRACK,
  tracks,
} from './smd';

const PINS = ['INT', 'AD0', 'XCL', 'XDA', 'SDA', 'SCL', 'GND', 'VCC'];

/** One axis as it's printed: an arrow along it with another curling round it, and its letter by the tip. */
function axis(p: Print, letter: string, x: number, z: number, turn: number, at: readonly [number, number]): void {
  const { g } = p;
  g.save();
  g.translate(p.x(x), p.z(z));
  g.rotate(turn);
  g.scale(p.mm(1), p.mm(1));
  g.strokeStyle = g.fillStyle = SILK;
  g.lineWidth = 0.26;
  g.beginPath();
  g.moveTo(-1.05, 0);
  g.lineTo(0.75, 0);
  g.stroke();
  g.beginPath();
  g.ellipse(-0.25, 0, 0.5, 1, 0, Math.PI * 0.45, Math.PI * 1.62);
  g.stroke();
  const head = (hx: number, hz: number, way: number): void => {
    g.save();
    g.translate(hx, hz);
    g.rotate(way);
    g.beginPath();
    g.moveTo(0.62, 0);
    g.lineTo(-0.14, 0.44);
    g.lineTo(-0.14, -0.44);
    g.fill();
    g.restore();
  };
  head(0.62, 0, 0);
  head(-0.02, -0.92, 0.35);
  g.restore();
  p.text(letter, x + at[0], z + at[1], 1.05);
}

const SPEC: BoardSpec = {
  x0: -10.3,
  x1: 10.3,
  z0: -1.35,
  z1: 14.1,
  color: 'cobalt',
  pins: PINS,
  names: 'none',
  corner: 0.3,
  hole: 3.2,
  holes: [
    [-7.65, 11.65],
    [7.65, 11.65],
  ],
  print(p) {
    // Its holes have no metal round them.
    rounds(p, PCB_COLORS.cobalt, 2.4, ...SPEC.holes!);
    tracks(
      p,
      TRACK,
      0.3,
      [
        [pinX(5, 8), 0],
        [pinX(5, 8), 3.6],
        [3.8, 4.4],
      ],
      [
        [pinX(4, 8), 0],
        [pinX(4, 8), 4.4],
      ],
      [
        [pinX(2, 8), 0],
        [pinX(2, 8), 3.6],
        [-1.6, 4.6],
      ],
      [
        [pinX(3, 8), 0],
        [pinX(3, 8), 4.4],
      ],
      [
        [pinX(1, 8), 0],
        [pinX(1, 8), 4.2],
      ],
      [
        [pinX(0, 8), 0],
        [pinX(0, 8), 10.4],
        [-7.6, 9.2],
        [-2.8, 9.2],
      ],
      [
        [3.77, 10],
        [3.77, 11.6],
        [2.6, 12.6],
        [-3.4, 12.6],
        [-4.4, 11.6],
        [-4.4, 10],
      ],
      [
        [5.1, 10],
        [5.1, 13],
        [6, 13.6],
      ],
    );
    tracks(
      p,
      TRACK,
      0.9,
      [
        [pinX(7, 8), 0],
        [pinX(7, 8), 4.4],
      ],
      [
        [8.6, 7.6],
        [8.6, 8.4],
      ],
      [
        [pinX(6, 8), 0],
        [6.35, 4],
      ],
    );
    PINS.forEach((name, i) => p.text(name, pinX(i, 8), 2.72, 1.12, Math.PI / 2));
    p.text('ITG/MPU', 0.2, 13.32, 1.05);
    axis(p, 'X', -8.45, 6.5, Math.PI / 2, [-0.95, 1.05]);
    axis(p, 'Y', -7.35, 9.1, 0, [1.2, -0.95]);
  },
};

const PARTS = [
  flatChip([0, 7.1], {
    size: 4,
    height: 0.9,
    pitch: 0.5,
    sides: 6,
    pads: 0.75,
    marks: ['MPU-6050', 'D2602', 'EL 1408'],
  }),
  tantalum([0.1, 11.25], '106A'),
  // The regulator that gives the chip its 3.3 V.
  chip([8.5, 6.3], {
    length: 2.9,
    width: 1.6,
    height: 1.1,
    span: 2.8,
    pitch: 0.95,
    legs: [
      [-1, 1],
      [-1, 0, 1],
    ],
    leg: 0.4,
    marks: ['4A5D'],
    mark: 0.8,
  }),
  capacitor([8.5, 8.85], '0603'),
  ...[3.77, 5.1].flatMap((x) => [capacitor([x, 8.85, 1], '0603'), resistor([x, 5.55, 1], '0603', '222')]),
  capacitor([6.45, 5.55, 1], '0603'),
  capacitor([-3.65, 8.85, 1], '0603', undefined, '#9a6238'),
  resistor([-5.05, 8.85, 1], '0603', '102'),
  capacitor([-3.65, 5.55, 1], '0603'),
  resistor([-5.05, 5.55, 1], '0603', '472'),
  led([-6.4, 5.55, 1], '0603'),
];

/** Its top, for the wires: the tantalum capacitor's. */
const TOP = 5.7;

export const MPU6050: ModuleModel = {
  shapes: populated(SPEC, PARTS),
  rooms: boardRooms(SPEC, TOP),
  live: () =>
    lamp({
      at: new THREE.Vector3(-6.4, 4.45, 5.55),
      size: [0.84, 0.62, 0.96],
      color: 0x3df06a,
      on: (now) => !!now.state,
    }),
};
