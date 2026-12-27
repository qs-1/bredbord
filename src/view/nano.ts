// The Arduino Nano, to its maker's board file: a green board 43.18 × 17.78 mm, its chip turned on its corner, four
// lights and the programming header at one end and USB at the other.
//
// Local frame: x from the programming header (pin 1, TX) towards the USB end (pin 15, D12), pins 1–15 at +z. The names
// by the pins read from that side; on a real one they read from the other.

import * as THREE from 'three';
import { PITCH } from '../engine/breadboard';
import { BOARDS } from '../engine/boards';
import type { LedColor } from '../engine/parts';
import type { Piece } from './batcher';
import { boardObstacles, boardPieces, fan, headers, pinsOf, pushButton, usbSocket, type TwoRows } from './board-kit';
import { epoxyMaterial, tinMaterial } from './materials';
import { PCB_COLORS, PCB_TOP, type Print, type Shape } from './modules/kit';
import { flatChip, led, letters, populated, resonator, rounds, row, SILK, type Smd } from './modules/smd';
import type { Obstacle } from './routing';
import { block, mergeGeometries } from './solids';

const [LENGTH, WIDTH] = [43.18, 17.78];
export const NANO: TwoRows = { pins: 15, row: 3 * PITCH, half: 23.1, side: 9, height: PCB_TOP + 4.2 };
export const NANO_TOP = PCB_TOP;
const PINS = pinsOf(NANO, BOARDS.nano.pins);

/** Where something is, from the board file's x and y: that has the USB end at 0 and the TX side at the top. */
const at = (x: number, y: number, turn = 0): [number, number, number] => [LENGTH / 2 - x, y - WIDTH / 2, turn];

const light = (y: number, color: LedColor): { at: THREE.Vector3; color: LedColor } => {
  const [x, z] = at(28.956, y);
  return { at: new THREE.Vector3(x, PCB_TOP + 0.3, z), color };
};
export const NANO_LIGHTS = {
  tx: light(13.462, 'green'),
  rx: light(10.414, 'red'),
  pwr: light(7.366, 'green'),
  l: light(4.318, 'yellow'),
} as const;

const [chipX, chipZ] = at(15.494, 8.89);
const [icspX] = at(40.538, 8.89);
const ICSP = row(3).flatMap((i) => row(2).map((k) => [icspX + k * PITCH, i * PITCH] as const));

const PARTS: readonly Smd[] = [
  // The 5 mm ATmega328P, on its corner.
  flatChip([chipX, chipZ, 0.5], {
    size: 5,
    height: 0.9,
    pitch: 0.5,
    sides: 8,
    pads: 0.7,
    marks: ['ATMEGA', '328P', 'MU-TH'],
  }),
  resonator(at(20.853, 13.206, 0.5)),
  pushButton(at(24.511, 8.8, 1), { length: 4.4, width: 2.7, height: 1.6, cap: [1.5, 1.5] }),
  ...Object.values(NANO_LIGHTS).map((l) => led([l.at.x, l.at.z, 0], '0805')),
];

/** The board's copper under its paint. */
const COPPER = { copper: '#138073', gap: '#08443d' };
const VIAS: readonly (readonly [number, number])[] = [
  [-4.9, 3],
  [-4.9, -3],
  [0.9, 1.4],
  [0.9, -2.2],
  [10.6, 1.2],
  [10.6, -2.4],
  [-14.6, 5],
];
const HOLES = [-1, 1].flatMap((x) => [-1, 1].map((z) => [x * 20.35, z * 7.62] as const));

function print(p: Print): void {
  const { g } = p;
  const used = PINS.filter(({ name }) => !/GND|RST|VIN/.test(name));
  // Clear of the row of names, along by the lights and the button.
  fan(p, COPPER, used, { x: chipX, edge: (z) => Math.max(3.9 - z, 0.5) }, { from: 4.5, step: 0.5 });
  rounds(p, COPPER.gap, 0.5, ...VIAS);
  rounds(p, '#c9bfa0', 0.32, ...VIAS);
  rounds(p, '#12201d', 0.18, ...VIAS);
  // Bare board shows round the screw holes.
  rounds(p, PCB_COLORS.sea, 1.6, ...HOLES);
  rounds(p, '#b9bda6', 1, ...HOLES);
  // Silk is drawn in mm from here.
  g.save();
  g.translate(p.x(0), p.z(0));
  g.scale(p.mm(1), p.mm(1));
  for (const { name, x, z } of PINS) {
    const words = name.replace('D1/TX', 'TX1').replace('D0/RX', 'RX0').replace('AREF', 'REF');
    const up = z - Math.sign(z) * 1.72;
    if (words === 'GND') {
      // Ground is on a white tab, out to the edge.
      g.fillStyle = SILK;
      g.fillRect(x - 1.12, z > 0 ? z - 2.36 : -WIDTH / 2, 2.24, WIDTH / 2 - Math.abs(z) + 2.36);
    }
    letters(g, words, x, up, 0.84, words === 'GND' ? PCB_COLORS.sea : undefined);
    g.fillStyle = '#c9ccd1';
    // The first pin of each row has a square pad.
    if (/TX|VIN/.test(name)) g.fillRect(x - 0.85, z - 0.85, 1.7, 1.7);
    else {
      g.beginPath();
      g.arc(x, z, 0.88, 0, Math.PI * 2);
      g.fill();
    }
  }
  for (const [words, { at: spot }] of [
    ['TX', NANO_LIGHTS.tx],
    ['RX', NANO_LIGHTS.rx],
    ['ON', NANO_LIGHTS.pwr],
    ['L', NANO_LIGHTS.l],
  ] as const)
    letters(g, words, spot.x - 2.5, spot.z, 0.84);
  letters(g, 'RESET', -0.75, 0, 0.8, undefined, -Math.PI / 2);
  letters(g, 'NANO', -13.6, -0.6, 1.5);
  letters(g, 'BREDBORD', -13.6, 0.95, 0.66);
  g.restore();
}

const board = populated(
  {
    ...{ x0: -LENGTH / 2, x1: LENGTH / 2, z0: -WIDTH / 2, z1: WIDTH / 2 },
    color: 'sea',
    pins: [],
    corner: 0.6,
    holes: HOLES,
    hole: 1.65,
    print,
  },
  PARTS,
);

const SHAPES: readonly Shape[] = [
  ...board,
  ...headers(NANO),
  ...usbSocket({ x: LENGTH / 2 + 1.9, way: 1, length: 9.2, width: 7.7, height: 3.9, top: PCB_TOP }),
  {
    name: 'icsp',
    material: epoxyMaterial,
    geometry: () =>
      mergeGeometries(row(3).map((i) => block(2 * PITCH, 2.5, PITCH - 0.04, icspX, PCB_TOP + 1.25, i * PITCH, 0.4)))!,
  },
  {
    name: 'icsp-pins',
    material: tinMaterial,
    geometry: () => mergeGeometries(ICSP.map(([x, z]) => block(0.64, 6, 0.64, x, PCB_TOP + 3, z)))!,
  },
];

export const nanoPieces = (pins: readonly THREE.Vector3[]): Piece[] => boardPieces('nano', NANO, SHAPES, pins);
export const nanoObstacles = (pins: readonly THREE.Vector3[]): Obstacle[] => boardObstacles(NANO, pins);
