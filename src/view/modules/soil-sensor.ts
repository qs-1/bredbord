// The capacitive soil sensor lying on the desk beside the breadboard: a long black board with a point, its plate under
// the paint of the part that goes in the soil, and its lead plugged into a white connector at the other end.

import * as THREE from 'three';
import { WIRE_HEX } from '../materials';
import { block } from '../solids';
import {
  endLead,
  PCB,
  turnedRooms,
  turnedShapes,
  type BoardSpec,
  type ModuleModel,
  type Print,
  type Room,
  type Shape,
} from './kit';
import { capacitor, chip, letters, populated, resistor, rounds, SILK, type Smd } from './smd';

const DESK = 1.3;
const TOP = DESK + PCB;
/** 98 × 23 mm, its last 10.6 the point. */
const BOARD = { x0: -88, x1: 10, z0: 10, z1: 33 };
const MIDDLE = (BOARD.z0 + BOARD.z1) / 2;
const POINT = BOARD.x0 + 10.6;
/** Where it's narrower, for its works to stay out of the soil, and by how much. */
const NECK = { from: BOARD.x1 - 24.6, to: BOARD.x1 - 21.4, by: 1.6 };
/** The connector: 2 mm between its pins. */
const JACK = { x: BOARD.x1 - 2.6, z: MIDDLE - 0.6, length: 7.6, width: 8, height: 4.8, pitch: 2 };
const PINS = ['GND', 'VCC', 'AOUT'];
const WIRES = [WIRE_HEX.black, WIRE_HEX.red, WIRE_HEX.yellow];
const PLATE = '#2b2e32';

const connector: Smd = {
  x: JACK.x,
  z: JACK.z,
  print: () => {},
  build(put) {
    const { length, width, height } = JACK;
    const wall = 0.7;
    const inside = height - 2 * wall;
    // Open at the end the lead goes in, where its plug shows.
    put.body(
      0xe9e6dc,
      block(length, wall, width, 0, wall / 2, 0),
      block(length, wall, width, 0, height - wall / 2, 0),
      ...[-1, 1].map((side) => block(length, height, wall, 0, height / 2, (side * (width - wall)) / 2)),
      block(wall, height, width, (wall - length) / 2, height / 2, 0),
    );
    put.body(0xf4f2ea, block(length, inside - 0.1, width - 2 * wall - 0.1, 0.6, height / 2, 0));
    put.metal(...PINS.map((_, i) => block(2.2, 0.3, 0.6, -length / 2 - 0.9, 0.17, (i - 1) * JACK.pitch)));
  },
};

const spec: BoardSpec = {
  ...BOARD,
  color: 'black',
  pins: [],
  desk: DESK,
  shape() {
    const { x0, x1, z0, z1 } = BOARD;
    const { from, to, by } = NECK;
    const s = new THREE.Shape();
    const [back, front] = [-z0, -z1];
    s.moveTo(x0, -MIDDLE);
    for (const [x, y] of [
      [POINT, back],
      [from - 1.4, back],
      [from, back - by],
      [to, back - by],
      [to + 1.4, back],
      [x1, back],
      [x1, front],
      [to + 1.4, front],
      [to, front + by],
      [from, front + by],
      [from - 1.4, front],
      [POINT, front],
    ])
      s.lineTo(x, y);
    s.closePath();
    s.holes.push(new THREE.Path().absellipse(x0 + 3.4, -MIDDLE, 0.9, 0.9, 0, Math.PI * 2));
    return s;
  },
  print(p: Print) {
    const { g } = p;
    // The plate under the paint: a tongue, and a band that goes all the way round it.
    const start = NECK.from - 4;
    g.lineCap = 'butt';
    const loop = (out: number, width: number, end: number): void => {
      g.strokeStyle = PLATE;
      g.lineWidth = p.mm(width);
      g.beginPath();
      g.moveTo(p.x(start), p.z(MIDDLE - out));
      g.lineTo(p.x(end), p.z(MIDDLE - out));
      g.arc(p.x(end), p.z(MIDDLE), p.mm(out), -Math.PI / 2, Math.PI / 2, true);
      g.lineTo(p.x(start), p.z(MIDDLE + out));
      g.stroke();
    };
    loop(8.7, 3.8, BOARD.x0 + 17.6);
    loop(1.9, 3.8, BOARD.x0 + 17.6);
    rounds(p, '#c9ccd1', 1.35, [BOARD.x0 + 3.4, MIDDLE]);
    const middle = (start + BOARD.x0 + 12) / 2;
    letters(g, 'Capacitive Soil', p.x(middle), p.z(MIDDLE - 2.9), p.mm(3), SILK);
    letters(g, 'Moisture Sensor v2.0', p.x(middle), p.z(MIDDLE + 2.9), p.mm(3), SILK);
    // As deep as it may go.
    g.fillStyle = SILK;
    g.fillRect(p.x(start + 1.6), p.z(MIDDLE - 8.4), p.mm(0.3), p.mm(16.8));
    PINS.forEach((name, i) =>
      letters(g, name, p.x(JACK.x - 7.4), p.z(JACK.z + (i - 1) * JACK.pitch), p.mm(0.95), SILK),
    );
  },
};

const [X, Z] = [BOARD.x1, BOARD.z0];
const PARTS: readonly Smd[] = [
  connector,
  chip([X - 15.3, Z + 10.4, 1], {
    length: 4.9,
    width: 3.9,
    height: 1.5,
    span: 6,
    pitch: 1.27,
    legs: [
      [-1.5, -0.5, 0.5, 1.5],
      [-1.5, -0.5, 0.5, 1.5],
    ],
    marks: ['TLC555'],
    mark: 0.8,
    dot: true,
  }),
  chip([X - 18.4, Z + 3], {
    length: 2.9,
    width: 1.3,
    height: 1,
    span: 2.4,
    pitch: 0.95,
    legs: [[-1, 1], [0]],
    marks: ['662K'],
    mark: 0.6,
  }),
  capacitor([X - 13.6, Z + 2.6], '0805'),
  capacitor([X - 13.6, Z + 5], '0603'),
  ...[4.4, 6.6].map((z) => capacitor([X - 22.6, Z + z], '0603')),
  resistor([X - 22.6, Z + 9.6], '0603', '105'),
  resistor([X - 22.6, Z + 12.2], '0603', 'T4'),
  capacitor([X - 22.4, Z + 16.6], '0805'),
  resistor([X - 18.6, Z + 16.6], '0603', '331'),
  capacitor([X - 18.6, Z + 19], '0603'),
  resistor([X - 13.2, Z + 16.6], '0603', '103'),
  resistor([X - 13.2, Z + 19], '0603', '105'),
];

const body: { shapes: Shape[]; rooms: Room[] } = {
  shapes: populated(spec, PARTS),
  rooms: [
    { ...BOARD, top: TOP + 1.6 },
    {
      x0: JACK.x - JACK.length / 2,
      x1: JACK.x + JACK.length / 2 + 0.6,
      z0: JACK.z - JACK.width / 2,
      z1: JACK.z + JACK.width / 2,
      top: TOP + JACK.height,
    },
  ],
};

/** Turned half round behind the breadboard, so that it still reads the right way up. */
const TURNED = BOARD.z0 + BOARD.z1;
const lead = (far: boolean): NonNullable<ModuleModel['lead']> =>
  endLead(
    {
      colors: WIRES,
      x: JACK.x + JACK.length / 2 + 0.6,
      y: TOP + JACK.height / 2,
      z: JACK.z,
      pitch: JACK.pitch,
      turned: TURNED,
    },
    far,
  );

export const SOIL_SENSOR: ModuleModel = {
  ...body,
  lead: lead(false),
  far: { shapes: turnedShapes(body.shapes, TURNED), rooms: turnedRooms(body.rooms, TURNED), lead: lead(true) },
};
