// The Raspberry Pi Pico, to its maker's drawing and photo: a green board 51 × 21 mm and 1 mm thick, gold pads out to its
// edges, the RP2040 in its middle and USB over one end.
//
// Local frame: x from the USB end (pin 1) towards pin 20, pins 1–20 at +z. A real one has its pins' names underneath.
// They're on top here, so the screw holes and what's nearest the pins are up to 1 mm further in than they are on it.

import * as THREE from 'three';
import { PITCH } from '../engine/breadboard';
import { BOARDS } from '../engine/boards';
import type { Piece } from './batcher';
import { boardObstacles, boardPieces, fan, headers, pinsOf, pushButton, usbSocket, type TwoRows } from './board-kit';
import { plain, SPACER, type Print, type Shape } from './modules/kit';
import {
  capacitor,
  chip,
  flatChip,
  led,
  letters,
  populated,
  resistor,
  rounds,
  row,
  tantalum,
  tracks,
  type Smd,
} from './modules/smd';
import type { Obstacle } from './routing';
import { block, mergeGeometries } from './solids';

const [LENGTH, WIDTH, THICK] = [51, 21, 1];
export const PICO_TOP = SPACER + THICK;
export const PICO: TwoRows = { pins: 20, row: 3.5 * PITCH, half: 26.5, side: 10.5, height: PICO_TOP + 2.8 };
const PINS = pinsOf(PICO, BOARDS.pico.pins);
/** The green LED by the USB socket. */
export const PICO_LED = new THREE.Vector3(-20.6, PICO_TOP + 0.3, 4.6);
/** The three pads at the end, for a debugger: how far from the middle they are. */
const DEBUG = [-PITCH, 0, PITCH];
const GOLD = '#d9b04c';
const COPPER = { copper: '#188a50', gap: '#0c5a33' };

/** The 12 MHz crystal, in a tin can with a gold edge. */
const crystal: Smd = {
  x: 8.9,
  z: 2.2,
  turn: 1,
  print(g) {
    g.fillStyle = '#c3c7cc';
    for (const a of [-1, 1]) for (const b of [-1, 1]) g.fillRect(a * 1.3 - 0.65, b * 0.95 - 0.55, 1.3, 1.1);
    g.fillStyle = '#c9b06a';
    g.fillRect(-1.6, -1.25, 3.2, 2.5);
    g.fillStyle = '#c9c6bd';
    g.fillRect(-1.38, -1.03, 2.76, 2.06);
    letters(g, '12.000', 0, 0, 0.55, '#77746b');
  },
  build(put) {
    put.body(0xb99b4e, block(3.2, 0.75, 2.5, 0, 0.38, 0, 0.1));
    put.face(3.1, 2.4, 0.76);
  },
};

/** The coil of its power supply. */
const coil: Smd = {
  x: -14.7,
  z: -4.7,
  print(g) {
    g.fillStyle = '#c3c7cc';
    for (const side of [-1, 1]) g.fillRect(side * 1.35 - 0.35, -0.95, 0.7, 1.9);
  },
  build(put) {
    put.body(0x47484b, block(2.7, 1.3, 2, 0, 0.65, 0, 0.22));
  },
};

const PARTS: readonly Smd[] = [
  flatChip([0.5, 0, 0], {
    ...{ size: 7, height: 0.85, pitch: 0.4, sides: 14, pads: 0.5 },
    marks: ['RP2040', 'RP2-B2'],
    mark: 0.95,
  }),
  // The 2 MB of flash.
  chip([-6.4, 3.3, 1], {
    ...{ length: 2.1, width: 3, height: 0.6, span: 3.8, pitch: 0.5, leg: 0.26 },
    legs: [row(4), row(4)],
  }),
  crystal,
  pushButton([-13.6, 2.9, 0], { length: 4, width: 3.1, height: 1.5, cap: [2.9, 1.9] }),
  led([PICO_LED.x, PICO_LED.z, 1], '0603'),
  // The power supply: a chip, its coil, a capacitor each side and the diode from USB.
  flatChip([-14.7, -2.2, 0], { size: 2.5, height: 0.8, pitch: 0.5, sides: 4, pads: 0.4, marks: [] }),
  coil,
  capacitor([-17.2, -2.3, 1], '0805'),
  capacitor([-12.2, -2.3, 1], '0805'),
  tantalum([-19, -4.7, 0], ''),
  resistor([-9.3, -3.6, 0], '0603', 'R30'),
  chip([-7.2, -4.7, 1], {
    ...{ length: 1.9, width: 1.1, height: 0.8, span: 2.1, pitch: 0.65, leg: 0.3 },
    legs: [[-1, 1], [0]],
  }),
  resistor([-18.6, 1.2, 1], '0402', ''),
  resistor([-17.7, 1.2, 1], '0402', ''),
  resistor([-9.6, -4.9, 0], '0402', ''),
  capacitor([-9, 3.6, 1], '0402'),
  resistor([-7.6, 5.2, 0], '0402', ''),
  // A row of them beside the RP2040.
  ...[1.4, 0.7, 0, -0.7].map((z, i) => (i % 2 ? resistor([-4.8, z, 0], '0402', '') : capacitor([-4.8, z, 0], '0402'))),
  capacitor([-4.8, -1.6, 0], '0603'),
  capacitor([-4.8, -2.7, 0], '0603'),
  resistor([-4.8, -4.2, 0], '0402', ''),
  resistor([-4.8, -5, 0], '0402', ''),
  capacitor([-3, 4.4, 1], '0402'),
  capacitor([1.6, 4.6, 1], '0402'),
  capacitor([-2.4, -4.6, 1], '0402'),
  resistor([0, -5, 1], '0402', ''),
  resistor([0.9, -5, 1], '0402', ''),
  capacitor([5.5, 0, 0], '0402'),
  capacitor([5.5, -0.7, 0], '0402'),
  resistor([7, 1.2, 1], '0402', ''),
  capacitor([8.5, 0, 0], '0402'),
  capacitor([9.5, 4.6, 0], '0402'),
];

/** A gold pad out to the edge: square inside at a ground pin, round at any other. `turn` is the way out, in quarters. */
function pad(p: Print, x: number, z: number, out: number, square: boolean, turn: number): void {
  const { g } = p;
  g.save();
  g.translate(p.x(x), p.z(z));
  g.rotate((turn * Math.PI) / 2);
  g.scale(p.mm(1), p.mm(1));
  g.fillStyle = GOLD;
  g.beginPath();
  g.roundRect(-0.8, -0.8, 1.6, out + 0.9, square ? 0.1 : [0.8, 0.8, 0, 0]);
  g.fill();
  // Half a hole at the edge, where it can be soldered flat to another board.
  g.fillStyle = '#0c3b22';
  g.beginPath();
  g.arc(0, out + 0.02, 0.45, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

function print(p: Print): void {
  const { g } = p;
  fan(
    p,
    COPPER,
    PINS.filter(({ name }) => name.startsWith('GP')),
    { x: 0.5, edge: () => 3.7 },
    { from: 4.9, step: 0.42 },
  );
  // USB's two wires.
  const usb = [-0.35, 0.35].map((z): [number, number][] => [
    [-20, z],
    [-3, z],
  ]);
  tracks(p, COPPER.gap, 0.4, ...usb);
  tracks(p, COPPER.copper, 0.22, ...usb);
  for (const { name, x, z } of PINS) pad(p, x, z, WIDTH / 2 - Math.abs(z), name.includes('GND'), z > 0 ? 0 : 2);
  for (const z of DEBUG) pad(p, LENGTH / 2 - 1.6, z, 1.6, z === 0, -1);
  for (const [x, z] of HOLES) rounds(p, '#cdc98a', 1.4, [x, z]);
  for (const [x, z] of [
    [-18, 5.2],
    [19.4, -5.2],
  ] as const) {
    rounds(p, '#0f5c36', 0.8, [x, z]);
    rounds(p, GOLD, 0.42, [x, z]);
  }
  g.save();
  g.translate(p.x(0), p.z(0));
  g.scale(p.mm(1), p.mm(1));
  for (const { name, x, z } of PINS) {
    const words = name.replace('ADC_VREF', 'VREF').replace('3V3_EN', 'EN');
    // Up the board from its pad, each beginning by it.
    const end = Math.abs(x) > 23;
    const size = end ? 0.6 : 0.8;
    g.save();
    g.translate(x, z - Math.sign(z) * 0.98);
    g.rotate(-Math.PI / 2);
    letters(g, words, 0, 0, size, undefined, 0, z > 0 ? 'left' : 'right');
    g.restore();
  }
  letters(g, 'LED', PICO_LED.x + 1.35, PICO_LED.z - 1.5, 0.62, undefined, -Math.PI / 2);
  letters(g, 'BOOTSEL', -17.1, 3.1, 0.72, undefined, -Math.PI / 2);
  letters(g, 'Raspberry Pi', 16.4, -1.2, 1.15);
  letters(g, 'Pico', 16.4, 1, 2.1);
  letters(g, 'DEBUG', 22, 0, 0.72, undefined, -Math.PI / 2);
  g.restore();
}

const HOLES = [-23.5, 23.1].flatMap((x) => [-4.75, 4.75].map((z) => [x, z] as const));

const board = populated(
  {
    ...{ x0: -LENGTH / 2, x1: LENGTH / 2, z0: -WIDTH / 2, z1: WIDTH / 2 },
    color: 'leaf',
    pins: [],
    corner: 0.5,
    holes: HOLES,
    hole: 2.1,
    thick: THICK,
    print,
  },
  PARTS,
);

const SHAPES: readonly Shape[] = [
  ...board,
  ...headers(PICO, PICO_TOP),
  ...usbSocket({ x: -LENGTH / 2 - 1.3, way: -1, length: 5.6, width: 7.5, height: 2.6, top: PICO_TOP }),
  {
    // The pads' gold goes over the edge.
    name: 'edge-gold',
    material: plain(0xd9b04c, 0.35, 0.7),
    geometry: () =>
      mergeGeometries([
        ...PINS.flatMap(({ x, z }) =>
          [-1, 1].map((s) =>
            new THREE.BoxGeometry(0.38, THICK, 0.04).translate(
              x + s * 0.61,
              SPACER + THICK / 2,
              (Math.sign(z) * WIDTH) / 2,
            ),
          ),
        ),
        ...DEBUG.flatMap((z) =>
          [-1, 1].map((s) =>
            new THREE.BoxGeometry(0.04, THICK, 0.38).translate(LENGTH / 2, SPACER + THICK / 2, z + s * 0.61),
          ),
        ),
      ])!,
  },
];

export const picoPieces = (pins: readonly THREE.Vector3[]): Piece[] => boardPieces('pico', PICO, SHAPES, pins);
export const picoObstacles = (pins: readonly THREE.Vector3[]): Obstacle[] => boardObstacles(PICO, pins);
