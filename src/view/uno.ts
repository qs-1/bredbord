// The Arduino Uno R3, its parts where its maker's published drawing has them. It lies on the desk, so its heights are
// from there and not from a breadboard's top.
//
// Local frame: that of its sockets (engine/uno.ts), its USB socket to the left and its digital side at the back.

import * as THREE from 'three';
import { UNO, UNO_CORNER, UNO_HEIGHT, UNO_SOCKETS, unoPlace } from '../engine/uno';
import { canvasFont } from '../fonts';
import type { Piece } from './batcher';
import { chipBody, chipLegGeometry } from './chip-model';
import { grounded } from './grounding';
import { once, plain, type Print, type Shape } from './modules/kit';
import {
  capacitor,
  chip,
  flatChip,
  led,
  pack,
  populated,
  resistor,
  resonator,
  row,
  SILK,
  sot223,
  tantalum,
  type Smd,
} from './modules/smd';
import { boxObstacle, type Obstacle } from './routing';
import { block, cached, mergeGeometries, moulded, roundedBox, turned } from './solids';
import { canvas2d, chipTopTexture, toTexture } from './textures';

const PITCH = 2.54;
/** The top of its circuit board. */
const TOP = UNO.under + UNO.pcb;

type Place = { readonly x: number; readonly z: number };
/** A place on the drawing, mm from the board's USB end and from its digital edge, as a small part's. */
const smd = (along: number, across: number, turn = 0): [number, number, number] => {
  const { x, z } = unoPlace(along, across);
  return [x, z, turn];
};

const USB: Place = unoPlace(1.5, 15.4);
const USB_SIZE = { x: 16, y: 10.9, z: 12 };
const JACK: Place = unoPlace(5.4, 46);
const JACK_SIZE = { x: 14.4, y: 10.9, z: 9 };
/** The front of the jack stands taller than the round barrel behind it. */
const JACK_FRONT = 3.4;
const CHIP: Place = unoPlace(46.5, 37);
const CRYSTAL: Place = unoPlace(18.9, 27.1);
const RESET: Place = unoPlace(6.4, 4.1);
const CANS: readonly Place[] = [unoPlace(18.5, 44.3), unoPlace(25.6, 44.3)];
/**
 * The programming headers, only there to be seen: 2 × 3 pins, the second one turned. The first is a little further in
 * than on a real one, for SDA and SCL to have their names by them.
 */
const ICSPS = [
  { ...unoPlace(18.3, 10.2), upright: false },
  { ...unoPlace(64.8, 25.5), upright: true },
];
/** The DIP's socket and how high the chip sits in it. */
const SOCKET = { length: 35.6, width: 10, height: 4.2 };
const CHIP_SIZE = { length: 34.8, width: 6.7, seat: 0.5, body: 3.3, parting: 1.77 };

/** Its little lights, a hair over the board, and what colour each is. */
const LIGHT_AT = (along: number, across: number): THREE.Vector3 => {
  const { x, z } = unoPlace(along, across);
  return new THREE.Vector3(x, TOP + 0.3, z);
};
export const UNO_LIGHTS = {
  l: { at: LIGHT_AT(27.9, 11.3), color: 'yellow' },
  tx: { at: LIGHT_AT(27.9, 16.7), color: 'yellow' },
  rx: { at: LIGHT_AT(27.9, 19.1), color: 'yellow' },
  on: { at: LIGHT_AT(58.4, 16.7), color: 'green' },
} as const;

/** The sockets of each of its four headers, as blocks. */
const HEADERS: readonly { x: number; z: number; pins: number }[] = (() => {
  const out: { x0: number; x1: number; z: number }[] = [];
  for (const { x, z } of [...UNO_SOCKETS].sort((a, b) => a.z - b.z || a.x - b.x)) {
    const last = out.at(-1);
    if (last && last.z === z && x - last.x1 < 1.2 * PITCH) last.x1 = x;
    else out.push({ x0: x, x1: x, z });
  }
  return out.map(({ x0, x1, z }) => ({ x: (x0 + x1) / 2, z, pins: Math.round((x1 - x0) / PITCH) + 1 }));
})();

const lamp = (name: keyof typeof UNO_LIGHTS): Smd => led([UNO_LIGHTS[name].at.x, UNO_LIGHTS[name].at.z, 0], '0805');

const PARTS: readonly Smd[] = [
  ...(['l', 'tx', 'rx', 'on'] as const).map(lamp),
  // The chip that's its USB port, and the one that picks where its 5 V comes from.
  flatChip(smd(20, 18.7), { size: 5, height: 0.9, pitch: 0.5, sides: 8, pads: 0.7, marks: ['ATMEGA', '16U2-MU'] }),
  chip(smd(19.1, 33.1), {
    length: 3,
    width: 3,
    height: 1,
    span: 4.9,
    pitch: 0.65,
    legs: [row(4), row(4)],
    leg: 0.3,
    marks: ['LMV358'],
    mark: 0.6,
  }),
  sot223(smd(7.7, 36, 3), ['NCP1117', '5V']),
  chip(smd(22, 38.4, 1), {
    length: 2.9,
    width: 1.6,
    height: 1.1,
    span: 2.8,
    pitch: 0.95,
    legs: [
      [-1, 0, 1],
      [-1, 1],
    ],
    marks: ['3V3'],
    mark: 0.7,
  }),
  chip(smd(8.2, 27, 1), {
    length: 2.9,
    width: 1.3,
    height: 1,
    span: 2.5,
    pitch: 0.95,
    legs: [[-1, 1], [0]],
    leg: 0.4,
  }),
  tantalum(smd(21.8, 50.6), 'M7'),
  // The fuse in its USB's 5 V.
  capacitor(smd(4.1, 26.8, 1), '1812', undefined, '#3d5a3a'),
  pack(smd(27.9, 13.9, 1), '102'),
  pack(smd(27.9, 30.4, 1), '103'),
  pack(smd(12.8, 17.5, 1), '220'),
  pack(smd(58.4, 19.6, 1), '102'),
  // What the chip in its socket keeps time by; the crystal is the USB chip's.
  resonator(smd(41.3, 28.4)),
  resistor(smd(12.8, 12.6), '0603', '105'),
  resistor(smd(27.9, 23.2), '0603', '102'),
  capacitor(smd(12.4, 24.6), '0603'),
  capacitor(smd(16, 23.6), '0603'),
  capacitor(smd(24.8, 23.6), '0603'),
  capacitor(smd(41.4, 30.6), '0603'),
  capacitor(smd(45.8, 30.6), '0603'),
];

/** Its outline, with the end that isn't straight, and the four holes for screws. */
function outline(): THREE.Shape {
  const at = (along: number, across: number): [number, number] => {
    const { x, z } = unoPlace(along, across);
    return [x, -z];
  };
  const s = new THREE.Shape();
  s.moveTo(...at(0.6, 0));
  for (const [along, across] of [
    [64.77, 0],
    [66.04, 1.27],
    [66.04, 12.7],
    [68.58, 15.24],
    [68.58, 48.26],
    [66.04, 50.8],
    [66.04, 52.74],
    [65.44, 53.34],
    [0.6, 53.34],
    [0, 52.74],
    [0, 0.6],
  ])
    s.lineTo(...at(along, across));
  s.closePath();
  for (const [along, across] of [
    [15.24, 2.54],
    [13.97, 50.8],
    [66.04, 17.78],
    [66.04, 45.72],
  ])
    s.holes.push(
      new THREE.Path(new THREE.Path().absellipse(...at(along, across), 1.6, 1.6, 0, Math.PI * 2).getPoints(12)),
    );
  return s;
}

/** A socket's name, up the board from its header: its near end is where the header ends, whichever side that's on. */
function pinName(p: Print, words: string, x: number, z: number): void {
  const { g } = p;
  g.save();
  g.translate(p.x(x), p.z(z - Math.sign(z) * 1.75));
  g.rotate(-Math.PI / 2);
  g.fillStyle = SILK;
  g.textAlign = z < 0 ? 'right' : 'left';
  g.textBaseline = 'middle';
  g.font = canvasFont('label', 600, p.mm(1.6));
  g.fillText(words, 0, 0);
  g.restore();
}

function print(p: Print): void {
  for (const { print: words, x, z } of UNO_SOCKETS) pinName(p, words, x, z);
  const text = (words: string, along: number, across: number, size: number, turn = 0): void => {
    const { x, z } = unoPlace(along, across);
    p.text(words, x, z, size, turn);
  };
  text('DIGITAL (PWM ~)', 47, 9.4, 1.15);
  text('POWER', 39.6, 43.7, 1.15);
  text('ANALOG IN', 57.2, 45.4, 1.15);
  text('UNO', 43, 16.4, 4);
  text('BREDBORD', 43, 22.6, 2.3);
  text('RESET', 10.9, 4.1, 0.9, -Math.PI / 2);
  text('ICSP2', 18.3, 13.8, 0.8);
  text('ICSP', 60.9, 25.5, 0.8, -Math.PI / 2);
  for (const [name, words, dx] of [
    ['l', 'L', 2.2],
    ['tx', 'TX', 2.6],
    ['rx', 'RX', 2.6],
    ['on', 'ON', -2.6],
  ] as const)
    p.text(words, UNO_LIGHTS[name].at.x + dx, UNO_LIGHTS[name].at.z, 1);
}

/** The tops of its headers, one socket of them over and over: a square hole, its sides sloping in to the metal. */
const socketTop = once(() => {
  const PX = 26;
  const size = Math.round(PITCH * PX);
  const [canvas, g] = canvas2d(size, size);
  const square = (color: string, mm: number): void => {
    g.fillStyle = color;
    g.fillRect((size - mm * PX) / 2, (size - mm * PX) / 2, mm * PX, mm * PX);
  };
  square('#2b2c2f', PITCH);
  square('#38393d', 1.5);
  square('#1a1b1d', 1.34);
  square('#0a0a0b', 0.9);
  const tex = toTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  return grounded(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 }), 'foot');
});
const headerTops = (): THREE.BufferGeometry =>
  mergeGeometries(
    HEADERS.map(({ x, z, pins }) => {
      const g = new THREE.PlaneGeometry(pins * PITCH - 0.1, 2.44)
        .rotateX(-Math.PI / 2)
        .translate(x, UNO_HEIGHT + 0.012, z);
      const uv = g.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * pins);
      return g;
    }),
  )!;

const BLACK = plain(0x2b2c2f, 0.44, 0, 'foot');
const METAL = plain(0xcfd2d7, 0.27, 1, 'foot');
const DARK = plain(0x070708, 0.8, 0, 'foot');
const RED = plain(0x9c3a2a, 0.5, 0, 'foot');
const PALE = plain(0xe4e1d8, 0.5, 0, 'foot');
const chipTop = once(() => {
  const { length, width } = CHIP_SIZE;
  const map = chipTopTexture('ATMEGA328P-PU', length - 0.6, width - 0.6);
  return grounded(new THREE.MeshStandardMaterial({ map, roughness: 0.44 }), 'foot');
});

/** Pins of a programming header, from its middle. */
const icspPins = ({ x, z, upright }: (typeof ICSPS)[number]): Place[] =>
  row(3).flatMap((i) =>
    row(2).map((k) => (upright ? { x: x + k * PITCH, z: z + i * PITCH } : { x: x + i * PITCH, z: z + k * PITCH })),
  );

/** The end of the USB socket and the jack that a plug goes in at. */
const usbEnd = USB.x - USB_SIZE.x / 2;
const jackEnd = JACK.x - JACK_SIZE.x / 2;

const black = (): THREE.BufferGeometry =>
  mergeGeometries([
    ...HEADERS.map(({ x, z, pins }) => block(pins * PITCH - 0.1, UNO.header, 2.5, x, TOP + UNO.header / 2, z)),
    ...ICSPS.map(({ x, z, upright }) =>
      block(upright ? 2 * PITCH : 3 * PITCH, 2.5, upright ? 3 * PITCH : 2 * PITCH, x, TOP + 1.25, z),
    ),
    // The chip's socket: a strip under each row of legs, joined across.
    ...[-1, 1].map((side) =>
      block(SOCKET.length, SOCKET.height, 2.4, CHIP.x, TOP + SOCKET.height / 2, CHIP.z + side * 3.8),
    ),
    ...[-1, 1].map((i) =>
      new THREE.BoxGeometry(2.4, 2.4, 5.4).translate(CHIP.x + i * (SOCKET.length / 2 - 1.2), TOP + 1.2, CHIP.z),
    ),
    // The jack: its square front, and the round barrel behind it on its base.
    block(JACK_FRONT, JACK_SIZE.y, JACK_SIZE.z, jackEnd + JACK_FRONT / 2, TOP + JACK_SIZE.y / 2, JACK.z, 0.3),
    block(JACK_SIZE.x - JACK_FRONT, 6, JACK_SIZE.z, JACK.x + JACK_FRONT / 2, TOP + 3, JACK.z),
    new THREE.CylinderGeometry(4.3, 4.3, JACK_SIZE.x - JACK_FRONT, 28)
      .rotateZ(Math.PI / 2)
      .translate(JACK.x + JACK_FRONT / 2, TOP + 6, JACK.z),
    block(6.2, 3.2, 6.2, RESET.x, TOP + 1.6, RESET.z),
    ...CANS.flatMap(({ x, z }) => [
      block(6.6, 1.1, 6.6, x, TOP + 0.55, z),
      // The mark on its top, at its − side.
      new THREE.CircleGeometry(2.8, 16, Math.PI * 0.72, Math.PI * 0.56)
        .rotateX(-Math.PI / 2)
        .translate(x, TOP + 6.412, z),
    ]),
  ])!;

const metal = (): THREE.BufferGeometry =>
  mergeGeometries([
    block(USB_SIZE.x, USB_SIZE.y, USB_SIZE.z, USB.x, TOP + USB_SIZE.y / 2, USB.z, 0.4),
    moulded(roundedBox(11.3, 4.8, 2.3, 4), [
      [0, 0],
      [0.5, 0],
      [0.55, 0.45],
      [3.9, 0.5],
      [4.2, 0.8],
    ]).translate(CRYSTAL.x, TOP, CRYSTAL.z),
    ...CANS.map(({ x, z }) =>
      turned(
        [
          [3.15, 1.1],
          [3.15, 1.9],
          [2.95, 2.1],
          [3.15, 2.3],
          [3.15, 6.1],
          [2.95, 6.4],
          [0, 6.4],
        ],
        24,
      ).translate(x, TOP, z),
    ),
    block(5.9, 0.3, 5.9, RESET.x, TOP + 3.3, RESET.z),
    ...ICSPS.flatMap(icspPins).map(({ x, z }) => block(0.64, 8.5, 0.64, x, TOP + 4.25, z)),
    new THREE.CylinderGeometry(1, 1, 0.3, 14).rotateZ(Math.PI / 2).translate(jackEnd - 0.05, TOP + 6, JACK.z),
    chipLegGeometry(14, PITCH, CHIP_SIZE.width / 2, 3 * PITCH, CHIP_SIZE.parting, 0.4, true).translate(
      CHIP.x,
      TOP + SOCKET.height - 0.1,
      CHIP.z,
    ),
  ])!;

const dark = (): THREE.BufferGeometry =>
  mergeGeometries([
    // What a plug goes into: the USB socket's mouth, and the jack's.
    new THREE.BoxGeometry(0.06, 8, 8.6).translate(usbEnd - 0.02, TOP + 5.5, USB.z),
    new THREE.CylinderGeometry(3.15, 3.15, 0.06, 28).rotateZ(Math.PI / 2).translate(jackEnd - 0.02, TOP + 6, JACK.z),
  ])!;

const board = populated(
  {
    ...(() => {
      const [from, to] = [unoPlace(0, 0), unoPlace(UNO.length, UNO.width)];
      return { x0: from.x, x1: to.x, z0: from.z, z1: to.z };
    })(),
    color: 'teal',
    pins: [],
    desk: UNO.under,
    shape: outline,
    print,
  },
  PARTS,
);

const SHAPES: readonly Shape[] = [
  ...board,
  { name: 'black', material: BLACK, geometry: black },
  { name: 'header-tops', material: socketTop, geometry: headerTops },
  { name: 'metal', material: METAL, geometry: metal },
  { name: 'dark', material: DARK, geometry: dark },
  {
    name: 'tongue',
    material: PALE,
    geometry: () => new THREE.BoxGeometry(0.08, 3, 5.6).translate(usbEnd - 0.03, TOP + 5.7, USB.z),
  },
  {
    name: 'button',
    material: RED,
    geometry: () =>
      turned(
        [
          [1.7, 0],
          [1.7, 1.2],
          [1.55, 1.35],
          [0, 1.35],
        ],
        20,
      ).translate(RESET.x, TOP + 3.4, RESET.z),
  },
];

/** The chip, its notch towards the end away from USB as on a real one. */
const chipShape = (): THREE.BufferGeometry => {
  const { length, width, seat, body, parting } = CHIP_SIZE;
  return chipBody(length, width, seat, body, parting, { length: length - 0.6, width: width - 0.6 })
    .rotateY(Math.PI)
    .translate(CHIP.x, TOP + SOCKET.height - 0.1, CHIP.z);
};

/** Where it is on the desk, from where two of its sockets are: NC at one end of a side and A5 at the other. */
function frameOf(pins: readonly THREE.Vector3[]): THREE.Matrix4 {
  const [from, to] = [pins[0], pins[UNO_CORNER]];
  const m = new THREE.Matrix4().makeRotationY(Math.atan2(-(to.z - from.z), to.x - from.x));
  const nc = new THREE.Vector3(UNO_SOCKETS[0].x, 0, UNO_SOCKETS[0].z).applyMatrix4(m);
  return m.setPosition(from.x - nc.x, 0, from.z - nc.z);
}

export function unoPieces(pins: readonly THREE.Vector3[]): Piece[] {
  const matrix = frameOf(pins);
  return [
    ...SHAPES.map(({ name, geometry, material }) => ({
      key: `uno-${name}`,
      geometry: cached(`uno-${name}`, geometry),
      material: typeof material === 'function' ? material() : material,
      matrix,
    })),
    { key: 'uno-chip', geometry: cached('uno-chip', chipShape), material: [BLACK, chipTop()], matrix },
  ];
}

/** What it takes up: [middle, size along, size across, top], in its own frame. */
const ROOMS: readonly (readonly [Place, number, number, number])[] = [
  // The board itself, with the small things on it.
  [{ x: UNO.usb / 2, z: 0 }, UNO.length, UNO.width, TOP + 1],
  ...HEADERS.map(({ x, z, pins }) => [{ x, z }, pins * PITCH, 2.54, UNO_HEIGHT] as const),
  [CHIP, SOCKET.length, SOCKET.width, TOP + SOCKET.height + CHIP_SIZE.seat + CHIP_SIZE.body],
  [USB, USB_SIZE.x, USB_SIZE.z, TOP + USB_SIZE.y],
  [JACK, JACK_SIZE.x, JACK_SIZE.z, TOP + JACK_SIZE.y],
  [CRYSTAL, 11.3, 4.8, TOP + 4.2],
  [RESET, 6.4, 6.4, TOP + 4.8],
  ...CANS.map((at) => [at, 6.6, 6.6, TOP + 6.4] as const),
  ...ICSPS.map(
    (at) => [at, at.upright ? 2 * PITCH : 3 * PITCH, at.upright ? 3 * PITCH : 2 * PITCH, TOP + 8.5] as const,
  ),
];

/** The solid pieces of it, for wires to go over and nothing else to go into. It's only ever turned by quarters. */
export function unoObstacles(pins: readonly THREE.Vector3[]): Obstacle[] {
  const matrix = frameOf(pins);
  return ROOMS.map(([{ x, z }, w, d, top]) => {
    const [a, b] = [-1, 1].map((s) => new THREE.Vector3(x + (s * w) / 2, 0, z + (s * d) / 2).applyMatrix4(matrix));
    return boxObstacle(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.z, b.z), Math.max(a.z, b.z), top, 0);
  });
}

/** Where a light for each of its pins goes: on the header, between its socket and the board's edge. */
export function unoPinLights(pins: readonly THREE.Vector3[]): THREE.Vector3[] {
  const row = pins[1].clone().sub(pins[0]).normalize();
  const out = pins[0].clone().sub(pins[pins.length - 1]);
  out.addScaledVector(row, -out.dot(row)).setY(0).setLength(0.8);
  return pins.map((p, i) =>
    p
      .clone()
      .addScaledVector(out, i <= UNO_CORNER ? 1 : -1)
      .setY(UNO_HEIGHT + 0.04),
  );
}
