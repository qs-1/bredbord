// The GY-BME280: a purple board no bigger than a fingernail, with the sensor's silver can in one corner of it.

import { block, mergeGeometries } from '../solids';
import { boardRooms, PCB, pinX, plain, SPACER, type BoardSpec, type ModuleModel, type Shape } from './kit';
import { letters, pads, populated, SILK, type Smd } from './smd';

const PINS = ['SDA', 'SCL', 'GND', 'VIN'];
const HOLE = { x: 2.35, z: 8.75, across: 3.1 };

const SPEC: BoardSpec = {
  x0: -5.2,
  x1: 5.2,
  z0: -1.25,
  z1: 11.35,
  color: 'purple',
  pins: PINS,
  names: 'none',
  corner: 0.35,
  hole: HOLE.across,
  holes: [[HOLE.x, HOLE.z]],
  print(p) {
    const { g } = p;
    // The copper that's all one with ground, showing through the paint, and the gaps cut in it.
    g.save();
    g.scale(p.mm(1), p.mm(1));
    g.translate(-SPEC.x0, -SPEC.z0);
    g.fillStyle = '#8e2f86';
    g.beginPath();
    g.roundRect(-4.75, -0.8, 9.5, 11.7, 0.5);
    g.fill();
    g.strokeStyle = g.fillStyle = '#5b1f63';
    g.lineWidth = 0.22;
    g.beginPath();
    g.moveTo(-3.81, 1.2);
    g.lineTo(-3.81, 4.4);
    g.lineTo(-4.4, 5.2);
    g.lineTo(-4.4, 9.6);
    g.moveTo(-1.27, 1.2);
    g.lineTo(-1.27, 3.4);
    g.lineTo(-3.4, 5.4);
    g.lineTo(-3.4, 7.2);
    g.moveTo(3.81, 1.2);
    g.lineTo(3.81, 4.2);
    g.lineTo(0.6, 6.6);
    g.lineTo(0.6, 10.2);
    g.lineTo(-0.8, 10.7);
    g.stroke();
    for (const [i] of PINS.entries()) {
      g.beginPath();
      g.arc(pinX(i, 4), 0, 1.22, 0, Math.PI * 2);
      g.fill();
    }
    g.fillRect(-4.15, 7.05, 3.9, 3.7);
    g.beginPath();
    g.arc(HOLE.x, HOLE.z, 2.35, 0, Math.PI * 2);
    g.fill();
    // Gilt rings: one for a screw, and one round each pin.
    g.fillStyle = '#dacfa6';
    for (const [x, z, r] of [[HOLE.x, HOLE.z, 2.05], ...PINS.map((_, i) => [pinX(i, 4), 0, 0.98])]) {
      g.beginPath();
      g.arc(x, z, r, 0, Math.PI * 2);
      g.fill();
    }
    PINS.forEach((name, i) => letters(g, name, pinX(i, 4), 2.72, 1.15, SILK, Math.PI / 2));
    letters(g, 'BME/BMP280', 0, 5.05, 1.12);
    g.fillStyle = SILK;
    g.fillRect(2.35, 3.6, 0.8, 0.8);
    // The track that joins two of the three pads, for address 0x76.
    g.fillStyle = '#dacfa6';
    g.fillRect(-0.9, 6.28, 1.1, 0.28);
    g.restore();
  },
};

/** The sensor: a tin can on a chip of resin, with a hole in the top to let the air in. */
const sensor: Smd = {
  x: -2.2,
  z: 8.9,
  print(g) {
    for (const side of [-1, 1])
      for (let i = 0; i < 4; i++) {
        g.fillStyle = '#c3c7cc';
        g.fillRect(-1.2 + i * 0.65, side * 1.42 - 0.3, 0.42, 0.6);
      }
    g.fillStyle = '#babcbe';
    g.fillRect(-1.2, -1.2, 2.4, 2.4);
    letters(g, 'BME280', 0, 0.35, 0.44, '#96999c');
    g.fillStyle = '#151517';
    g.beginPath();
    g.arc(-0.65, -0.62, 0.2, 0, Math.PI * 2);
    g.fill();
  },
  build(put) {
    put.body(0x3a3d2c, block(2.5, 0.22, 2.5, 0, 0.11, 0));
    put.metal(block(2.4, 0.16, 2.4, 0, 0.3, 0), block(2.14, 0.72, 2.14, 0, 0.57, 0, 0.18));
    put.face(1.76, 1.76, 0.93);
  },
};

/** What's on the other side, which shows between the board and the breadboard: the regulator and what shifts the levels. */
const under: Shape = {
  name: 'under',
  material: plain('#26272a', 0.45),
  geometry: () =>
    mergeGeometries([
      block(2.9, 1.1, 1.5, 2.1, SPACER - 0.55, 5.2),
      block(1.3, 1, 2, -2.9, SPACER - 0.5, 5.2),
      block(1.5, 0.5, 3.2, -0.4, SPACER - 0.25, 5),
    ])!,
};

export const BME280: ModuleModel = {
  shapes: [...populated(SPEC, [sensor, pads([-0.9, 6.42], 3, 1.05, 0.72, 1.15)]), under],
  rooms: boardRooms(SPEC, SPACER + PCB + 1),
};
