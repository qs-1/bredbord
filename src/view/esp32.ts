// The ESP32 board, a NodeMCU-32S, to the maker's drawing: a black board 48.26 × 25.4 mm with its rows 22.86 mm apart,
// the radio module over one end and USB at the other.
//
// Local frame: x from the antenna end (pin 1) towards the USB end (pin 19), pins 1–19 at +z.

import * as THREE from 'three';
import { PITCH } from '../engine/breadboard';
import { BOARDS } from '../engine/boards';
import { canvasFont } from '../fonts';
import type { Piece } from './batcher';
import { boardObstacles, boardPieces, headers, pinsOf, type TwoRows } from './board-kit';
import { epoxyMaterial } from './materials';
import { once, PCB_TOP, plain, type Shape } from './modules/kit';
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
  sot223,
  type Smd,
} from './modules/smd';
import type { Obstacle } from './routing';
import { block, mergeGeometries, roundedBox, moulded } from './solids';
import { canvas2d, speckle, toTexture } from './textures';

const LENGTH = 48.26;
const WIDTH = 25.4;
/** How far its rows of pins are from its middle, and how high the top of the board is, mm. */
export const ESP32_ROW = (9 * PITCH) / 2;
export const ESP32_TOP = PCB_TOP;
/** Its two lights, side by side: the red one is on with the power, the blue one is on GPIO 2. */
export const ESP32_LIGHTS = {
  power: new THREE.Vector3(11.1, PCB_TOP + 0.3, 7.1),
  led: new THREE.Vector3(11.1, PCB_TOP + 0.3, 4.6),
} as const;

/** The radio module: its own little board, from x0 to the antenna's end, and the can over the chip. */
const MODULE = { x0: -24, x1: 1.5, half: 9, thick: 0.8 };
const CAN = { x0: -17.3, x1: 0.4, half: 7.9, height: 2.3 };
const CAN_TOP = PCB_TOP + MODULE.thick + CAN.height;

const ESP32: TwoRows = { pins: 19, row: ESP32_ROW, half: LENGTH / 2 + 1, side: WIDTH / 2, height: CAN_TOP };
/** What's printed by each pin: on the board that's the shorter of its names. */
const names = pinsOf(ESP32, BOARDS.esp32.pins).map(({ name, x, z }) => ({ name: name.split('/')[1] ?? name, x, z }));

/** A little push button in a tin frame. */
function button(x: number, z: number): Smd {
  return {
    x,
    z,
    print(g) {
      g.fillStyle = '#c3c7cc';
      for (const side of [-1, 1]) for (const end of [-1, 1]) g.fillRect(side * 2.3 - 0.5, end * 1.05 - 0.4, 1, 0.8);
      g.fillStyle = '#c9ccd0';
      g.fillRect(-1.85, -1.5, 3.7, 3);
    },
    build(put) {
      put.metal(
        block(3.7, 1.1, 3, 0, 0.65, 0, 0.2),
        ...[-1, 1].flatMap((side) => [-1, 1].map((end) => block(0.9, 0.18, 0.6, side * 2.2, 0.09, end * 1.05))),
      );
      put.body(0x17181a, new THREE.CylinderGeometry(0.85, 0.85, 0.6, 20).translate(0, 1.45, 0));
    },
  };
}

/** The yellow block of a tantalum capacitor. */
const tantalum: Smd = {
  x: 6,
  z: 2.4,
  print(g) {
    g.fillStyle = '#c3c7cc';
    for (const side of [-1, 1]) g.fillRect(side * 2.2 - 0.7, -1.2, 1.4, 2.4);
    g.fillStyle = '#d99a1c';
    g.fillRect(-1.9, -1.4, 3.8, 2.8);
    g.fillStyle = '#9c5f12';
    g.fillRect(-1.9, -1.4, 0.7, 2.8);
    letters(g, '107J', 0.35, 0, 1, '#6d430c');
  },
  build(put) {
    put.body(0xd99a1c, block(3.8, 1.9, 2.8, 0, 1, 0, 0.14));
    put.face(3.6, 2.6, 1.95);
    put.metal(...[-1, 1].map((side) => block(0.5, 0.7, 2.2, side * 2, 0.35, 0)));
  },
};

/** SOT-23: the pair of transistors that let the computer reset it. */
const transistor = (x: number): Smd =>
  chip([x, -6.4, 0], {
    length: 2.9,
    width: 1.3,
    height: 1,
    span: 2.5,
    pitch: 0.95,
    legs: [[-1, 1], [0]],
    leg: 0.4,
    marks: ['J3Y'],
    mark: 0.7,
  });

const PARTS: readonly Smd[] = [
  button(20.7, 7.4),
  button(20.7, -7.4),
  // The USB chip.
  flatChip([14.6, 0], { size: 5, height: 0.85, pitch: 0.5, sides: 7, pads: 0.7, marks: ['SILABS', 'CP2102', '2041A'] }),
  sot223([6.2, -3.9], ['AMS1117', '3.3  0249']),
  tantalum,
  transistor(15.7),
  transistor(11.9),
  capacitor([6.7, 6.8, 0], '1206', [4.6, 2.2]),
  led([ESP32_LIGHTS.power.x, ESP32_LIGHTS.power.z, 0], '0805', [3.4, 2]),
  led([ESP32_LIGHTS.led.x, ESP32_LIGHTS.led.z, 0], '0805', [3.4, 2]),
  resistor([14.9, 7.2, 0], '0603', '102', [2.6, 1.3]),
  resistor([14.9, 5.4, 0], '0603', '471', [2.6, 1.3]),
  resistor([17.3, 4.4, 1], '0603', '471'),
  resistor([17.3, -4.4, 1], '0603', '123'),
  capacitor([10.9, -3.6, 1], '0603'),
  capacitor([10.9, 1.6, 1], '0603'),
];

const board = populated(
  {
    x0: -LENGTH / 2,
    x1: LENGTH / 2,
    z0: -WIDTH / 2,
    z1: WIDTH / 2,
    color: 'black',
    pins: [],
    corner: 1,
    print(p) {
      const pads = names.map(({ x, z }) => [x, z] as const);
      rounds(p, '#d9b964', 0.85, ...pads);
      for (const { name, x, z } of names) p.text(name, x, z - Math.sign(z) * 1.5, 0.84);
      p.text('EN', 20.7, 5.1, 0.85);
      p.text('IO0', 20.7, -5.1, 0.85);
    },
  },
  PARTS,
);

/** The aerial, a gold line back and forth, and the pads round the module's edge. */
const moduleTop = once(() => {
  const PX = 28;
  const { x0, x1, half } = MODULE;
  const [canvas, g] = canvas2d((x1 - x0) * PX, 2 * half * PX);
  g.fillStyle = '#17191c';
  g.fillRect(0, 0, canvas.width, canvas.height);
  speckle(g, canvas.width, canvas.height, 900, 'rgba(0, 0, 0, 0.2)', 'rgba(255, 255, 255, 0.05)');
  g.scale(PX, PX);
  g.translate(-x0, half);
  g.fillStyle = '#d9b964';
  for (const i of row(14))
    for (const side of [-1, 1]) g.fillRect(-7.6 + i * 1.27 - 0.42, side * (half - 0.45) - 0.45, 0.84, 0.9);
  for (const i of row(10)) g.fillRect(x1 - 0.9, i * 1.27 - 0.42, 0.9, 0.84);
  g.strokeStyle = '#d8b45a';
  g.lineWidth = 0.55;
  g.lineJoin = 'miter';
  const [far, mid, near] = [-23.5, -20.6, -18.6];
  const line = (...points: [number, number][]): void => {
    g.beginPath();
    points.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
    g.stroke();
  };
  line(
    ...([
      [near, 7.6],
      [far, 7.6],
      [far, 5.5],
      [mid, 5.5],
      [mid, 3],
      [far, 3],
      [far, 0.6],
      [mid, 0.6],
    ] as [number, number][]),
    ...([
      [mid, -1.9],
      [far, -1.9],
      [far, -6.5],
      [near, -6.5],
    ] as [number, number][]),
  );
  line([near, -4.2], [far, -4.2]);
  return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.42 });
});

/** The tin can's top, with what's etched in it. */
const canTop = once(() => {
  const PX = 28;
  const [w, d] = [CAN.x1 - CAN.x0, 2 * CAN.half];
  const [canvas, g] = canvas2d(w * PX, d * PX);
  g.fillStyle = '#c3c6ca';
  g.fillRect(0, 0, canvas.width, canvas.height);
  speckle(g, canvas.width, canvas.height, 2600, 'rgba(90, 94, 100, 0.12)', 'rgba(255, 255, 255, 0.16)');
  g.translate((w / 2) * PX, (d / 2) * PX);
  // It reads with the aerial at the top.
  g.rotate(-Math.PI / 2);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#7b7f85';
  for (const [text, y, size, weight] of [
    ['ESP-32S', -4, 2.5, 700],
    ['WiFi + BT SoC', 2.2, 1.5, 600],
    ['ISM 2.4G  802.11 b/g/n', 4.6, 1.15, 600],
  ] as const) {
    g.font = canvasFont('label', weight, size * PX);
    g.fillText(text, 0, y * PX);
  }
  return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.4, metalness: 0.55 });
});

const lying = (x0: number, x1: number, half: number, y: number): THREE.BufferGeometry =>
  new THREE.PlaneGeometry(x1 - x0, 2 * half).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, y, 0);

const SHAPES: readonly Shape[] = [
  ...board,
  ...headers(ESP32),
  {
    name: 'module',
    material: plain(0x17191c, 0.45),
    geometry: () =>
      block(
        MODULE.x1 - MODULE.x0,
        MODULE.thick,
        2 * MODULE.half,
        (MODULE.x0 + MODULE.x1) / 2,
        PCB_TOP + MODULE.thick / 2,
        0,
        0.05,
      ),
  },
  {
    name: 'module-top',
    material: moduleTop,
    geometry: () => lying(MODULE.x0, MODULE.x1, MODULE.half, PCB_TOP + MODULE.thick + 0.015),
  },
  {
    name: 'can',
    material: plain(0xc6c9cd, 0.34, 0.9),
    geometry: () =>
      moulded(roundedBox(CAN.x1 - CAN.x0, 2 * CAN.half, 0.8), [
        [0, 0],
        [CAN.height - 0.25, 0],
        [CAN.height, 0.25],
      ]).translate((CAN.x0 + CAN.x1) / 2, PCB_TOP + MODULE.thick, 0),
  },
  {
    name: 'can-top',
    material: canTop,
    geometry: () => lying(CAN.x0 + 0.4, CAN.x1 - 0.4, CAN.half - 0.4, CAN_TOP + 0.015),
  },
  {
    name: 'solder',
    material: plain(0xd3d6da, 0.3, 0.9),
    geometry: () =>
      mergeGeometries([
        ...row(14).flatMap((i) =>
          [-1, 1].map((side) => block(0.8, 0.5, 0.5, -7.6 + i * 1.27, PCB_TOP + 0.2, side * (MODULE.half + 0.05))),
        ),
        ...row(10).map((i) => block(0.7, 0.5, 0.8, MODULE.x1 + 0.2, PCB_TOP + 0.2, i * 1.27)),
      ])!,
  },
  {
    name: 'usb',
    material: plain(0xd2d5da, 0.24, 1),
    geometry: () =>
      moulded(roundedBox(2.6, 7.5, 0.7), [
        [0, 0.1],
        [0.1, 0],
        [5.5, 0],
        [5.6, 0.1],
      ])
        .rotateZ(-Math.PI / 2)
        .translate(19.5, PCB_TOP + 1.35, 0),
  },
  { name: 'usb-mouth', material: epoxyMaterial, geometry: () => block(0.06, 1.7, 6.6, 25.13, PCB_TOP + 1.35, 0) },
];

export const esp32Pieces = (pins: readonly THREE.Vector3[]): Piece[] => boardPieces('esp32', ESP32, SHAPES, pins);
export const esp32Obstacles = (pins: readonly THREE.Vector3[]): Obstacle[] => boardObstacles(ESP32, pins);
